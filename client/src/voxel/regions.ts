/**
 * Render regions (2 x 2 chunks = one draw call), put together in the terrain worker.
 *
 * The worker keeps every chunk's mesh and, when chunks change, sends the game thread either a whole
 * region (its chunks' meshes joined into one set of buffers, ready to upload) or a patch (a chunk that
 * still fits its slot: just its new vertices, and the index lists again when its shape changed). The
 * game thread only uploads: joining four chunks' arrays used to cost a slow phone 8-12 ms of a frame
 * (and the garbage) each time a chunk arrived while running.
 */
import { chunkKey, chunkOf } from '../../../server/src/sim/voxel.ts'
import { CHUNK } from '../../../server/src/sim/constants.ts'
import type { MeshArrays } from './mesher'
import { SECTIONS } from './sections'

/** chunks per render region side (2 x 2 chunks = one draw call) */
export const REGION = 2
/**
 * A region brought up to date this recently (ms) waits before the next change: a circuit switching
 * remeshes its chunks one after another over several frames, and the region then takes them in one
 * merge instead of one per chunk. The player's own edits (placing, breaking, using) never wait: see
 * `urge` (building 8 blocks a second showed each block 20 - 200 ms late, in clumps, before).
 */
export const REGION_GAP_MS = 200

export const regionKeyOf = (cx: number, cz: number) => chunkKey(Math.floor(cx / REGION), Math.floor(cz / REGION))

/** a region's vertex arrays (shared by its solid and cutout meshes), in the order of `writeVertices` */
export type VertexArrays = { position: Uint16Array; uv: Uint16Array; rep: Uint8Array; kind: Uint8Array; color: Uint8Array; light: Uint8Array }

/** one chunk's new vertices for its slot from vertex `vb` (positions already shifted; null: unchanged) */
export type VertexWrite = { vb: number; position: Uint16Array | null; uv: Uint16Array; rep: Uint8Array; kind: Uint8Array; color: Uint8Array; light: Uint8Array }

/**
 * a whole region (both null: it has nothing left, remove it); urgent: the player's own edit is in it;
 * keys: the chunks whose meshes are in it (the world-entering screen waits until those round the player are)
 */
export type RegionMsg = { type: 'region'; gen: number; rk: number; solid: MeshArrays | null; water: MeshArrays | null; minY: number; maxY: number; urgent?: boolean; keys: number[] }

/**
 * Changed chunks written into a region's buffers in place: vertices lo .. hi of the solid buffers
 * (positions too when `moved`), wlo .. whi of the water; new index lists (from 0) when a shape changed.
 */
export type PatchMsg = {
  type: 'patch'
  gen: number
  rk: number
  solid: VertexWrite[]
  water: VertexWrite[]
  lo: number
  hi: number
  moved: boolean
  wlo: number
  whi: number
  index: { list: Uint16Array | Uint32Array; bands: Int32Array } | null
  cut: { list: Uint16Array | Uint32Array; bands: Int32Array } | null
  /** the player's own edit is in it: the game thread puts it first */
  urgent?: boolean
}

const sameArray = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

/**
 * Two meshes of one chunk with the same shape: the same vertices drawn as the same triangles, only
 * what is on them may differ (a wire's power colour, a lamp's tile, the light). Such a change is
 * patched into the region's buffers in place.
 */
const sameShape = (a: MeshArrays | null, b: MeshArrays | null) =>
  a === b ||
  (!!a &&
    !!b &&
    a.vertices === b.vertices &&
    a.index.length === b.index.length &&
    a.cutIndex.length === b.cutIndex.length &&
    // the worker's fingerprints (the full comparison only for meshes without one)
    (a.shape !== undefined && b.shape !== undefined
      ? a.shape === b.shape
      : sameArray(a.bands, b.bands) && sameArray(a.cutBands, b.cutBands) && sameArray(a.index, b.index) && sameArray(a.cutIndex, b.cutIndex) && sameArray(a.position, b.position)))

/** write one chunk's vertices into region buffers from vertex `vb` (positions shifted to the chunk's place) */
const writeVertices = (out: VertexArrays, a: MeshArrays, vb: number, ox: number, oz: number) => {
  const n = a.vertices
  const position = out.position
  for (let i = 0; i < n; i++) {
    position[(vb + i) * 3] = a.position[i * 3] + ox
    position[(vb + i) * 3 + 1] = a.position[i * 3 + 1]
    position[(vb + i) * 3 + 2] = a.position[i * 3 + 2] + oz
  }
  out.uv.set(a.uv, vb * 2)
  out.rep.set(a.rep, vb * 2)
  out.kind.set(a.kind, vb)
  out.color.set(a.color, vb * 3)
  out.light.set(a.light, vb * 2)
}

/** game thread: a patch's chunk vertices into the region's buffers */
export const applyWrite = (out: VertexArrays, w: VertexWrite) => {
  if (w.position) out.position.set(w.position, w.vb * 3)
  out.uv.set(w.uv, w.vb * 2)
  out.rep.set(w.rep, w.vb * 2)
  out.kind.set(w.kind, w.vb)
  out.color.set(w.color, w.vb * 3)
  out.light.set(w.light, w.vb * 2)
}

/** room to grow: a slot (or index list) of a region that changes, so a chunk's next shape still fits */
const grow = (n: number) => (n ? n + (n >> 2) + 64 : 0)

/**
 * The index lists section by section across the chunks (cave culling draws a slice of sections), each
 * chunk's indices shifted to its slot. Writes `out` from 0; returns the section bands.
 */
const sectionIndex = (parts: MeshArrays[], first: number[], which: 'index' | 'cutIndex', bandsOf: 'bands' | 'cutBands', out: Uint16Array | Uint32Array) => {
  const bands = new Int32Array(SECTIONS + 1)
  let ib = 0
  for (let s = 0; s < SECTIONS; s++) {
    bands[s] = ib
    for (let p = 0; p < parts.length; p++) {
      const a = parts[p]
      const idx = a[which]
      const b = a[bandsOf]
      const base = first[p]
      for (let j = b[s]; j < b[s + 1]; j++) out[ib++] = idx[j] + base
    }
  }
  bands[SECTIONS] = ib
  return bands
}

/**
 * Concatenate chunk mesh arrays into one region mesh (positions shifted per chunk). Each chunk gets a
 * slot of vertices; with `slack` (a region that changes) the slots and index lists have room to grow,
 * so the next change usually rewrites one chunk's slot in place (a patch).
 */
const merge = (parts: { a: MeshArrays; ox: number; oz: number }[], slack = false) => {
  const first: number[] = []
  const caps: number[] = []
  let vcap = 0
  let indices = 0
  let cutCount = 0
  for (const p of parts) {
    const cap = slack ? grow(p.a.vertices) : p.a.vertices
    first.push(vcap)
    caps.push(cap)
    vcap += cap
    indices += p.a.index.length
    cutCount += p.a.cutIndex.length
  }
  const big = vcap > 65535
  const indexOf = (n: number) => (big ? new Uint32Array(slack ? grow(n) : n) : new Uint16Array(slack ? grow(n) : n))
  const out: VertexArrays = {
    position: new Uint16Array(vcap * 3),
    uv: new Uint16Array(vcap * 2),
    rep: new Uint8Array(vcap * 2),
    kind: new Uint8Array(vcap),
    color: new Uint8Array(vcap * 3),
    light: new Uint8Array(vcap * 2)
  }
  const index = indexOf(indices)
  const cutIndex = indexOf(cutCount)
  parts.forEach(({ a, ox, oz }, i) => writeVertices(out, a, first[i], ox, oz))
  const arrays = parts.map(p => p.a)
  const bands = sectionIndex(arrays, first, 'index', 'bands', index)
  const cutBands = sectionIndex(arrays, first, 'cutIndex', 'cutBands', cutIndex)
  const merged: MeshArrays = { ...out, index, vertices: vcap, bands, cutIndex, cutBands }
  return { merged, first, caps, big }
}

const transferOf = (m: MeshArrays | null): Transferable[] =>
  m ? [m.position.buffer, m.uv.buffer, m.rep.buffer, m.kind.buffer, m.color.buffer, m.light.buffer, m.index.buffer, m.cutIndex.buffer] : []

/** a chunk's mesh as the worker keeps it */
export type ChunkMesh = { opaque: MeshArrays | null; water: MeshArrays | null; minY: number; maxY: number }
/** a chunk inside a region: its mesh and where its vertices start in the region's buffers */
type Part = { key: number; d: ChunkMesh; ox: number; oz: number; vb: number; cap: number; wb: number }
/** what the game thread's copy of a region holds (sizes the patches must fit) */
type RegionState = { parts: Part[]; solid: boolean; water: boolean; indexCap: number; cutCap: number; big: boolean; at: number }

/** worker side: the chunks' meshes and the regions made of them */
export class RegionBuilder {
  constructor(post: (msg: RegionMsg | PatchMsg, transfer: Transferable[]) => void) {
    this.post = post
  }

  private post: (msg: RegionMsg | PatchMsg, transfer: Transferable[]) => void
  private chunks = new Map<number, ChunkMesh>()
  private regions = new Map<number, RegionState>()
  private dirty = new Set<number>()
  /** regions holding the player's own edit: sent at the next flush, whatever REGION_GAP_MS says */
  private urgentRegions = new Set<number>()
  /** the message being sent is urgent */
  private sendingUrgent = false
  /**
   * behind the world-entering screen: a region goes out as soon as it changes, no REGION_GAP_MS (its
   * chunks come in one after another as the land is made; nobody sees the frames that upload them)
   */
  eager = false

  clear() {
    this.chunks.clear()
    this.regions.clear()
    this.dirty.clear()
    this.urgentRegions.clear()
  }

  /** the player changed a block in this region: no waiting for it */
  urge(rk: number) {
    this.urgentRegions.add(rk)
  }

  set(cx: number, cz: number, m: ChunkMesh) {
    this.chunks.set(chunkKey(cx, cz), m)
    this.dirty.add(regionKeyOf(cx, cz))
  }

  remove(key: number) {
    if (!this.chunks.delete(key)) return
    const [cx, cz] = chunkOf(key)
    this.dirty.add(regionKeyOf(cx, cz))
  }

  /** send the changed regions; returns when the ones waiting (REGION_GAP_MS) are due (Infinity: none) */
  flush(gen: number, now: number) {
    let wake = Infinity
    for (const rk of this.dirty) {
      const old = this.regions.get(rk)
      const urgent = this.urgentRegions.has(rk)
      if (old && !urgent && !this.eager && now - old.at < REGION_GAP_MS) {
        wake = Math.min(wake, old.at + REGION_GAP_MS)
        continue
      }
      this.dirty.delete(rk)
      this.urgentRegions.delete(rk)
      this.sendingUrgent = urgent
      const [rx, rz] = chunkOf(rk)
      if (!(old && this.patch(gen, rk, rx, rz, old, now))) this.rebuild(gen, rk, rx, rz, old, now)
      this.sendingUrgent = false
    }
    return wake
  }

  /**
   * A changed region whose chunks still fit their slots: only the changed chunks' vertices are sent
   * (circuits switching: wire colours, lamp tiles, the light on things); when a chunk's shape changed,
   * the index lists too. False: something does not fit, the region is merged again.
   */
  private patch(gen: number, rk: number, rx: number, rz: number, region: RegionState, now: number) {
    const parts = region.parts
    let i = 0
    let reindex = false
    let indices = 0
    let cutCount = 0
    // check first (nothing is sent unless all of it fits)
    for (let dz = 0; dz < REGION; dz++)
      for (let dx = 0; dx < REGION; dx++) {
        const key = chunkKey(rx * REGION + dx, rz * REGION + dz)
        const d = this.chunks.get(key)
        if (!d || (!d.opaque && !d.water)) continue
        const p = parts[i++]
        if (!p || p.key !== key) return false
        indices += d.opaque?.index.length ?? 0
        cutCount += d.opaque?.cutIndex.length ?? 0
        if (p.d === d) continue
        if (d.minY !== p.d.minY || d.maxY !== p.d.maxY || !sameShape(p.d.water, d.water)) return false
        if (sameShape(p.d.opaque, d.opaque)) continue
        if (!d.opaque || !p.d.opaque || d.opaque.vertices > p.cap || !region.solid) return false
        reindex = true
      }
    if (i !== parts.length) return false
    if (reindex && (indices > region.indexCap || cutCount > region.cutCap)) return false
    const transfer: Transferable[] = []
    const write = (a: MeshArrays, vb: number, ox: number, oz: number, positions: boolean): VertexWrite => {
      const n = a.vertices
      let position: Uint16Array | null = null
      if (positions) {
        position = new Uint16Array(n * 3)
        for (let v = 0; v < n; v++) {
          position[v * 3] = a.position[v * 3] + ox
          position[v * 3 + 1] = a.position[v * 3 + 1]
          position[v * 3 + 2] = a.position[v * 3 + 2] + oz
        }
        transfer.push(position.buffer)
      }
      // copies: the worker keeps the chunk's own arrays
      const w: VertexWrite = { vb, position, uv: a.uv.slice(), rep: a.rep.slice(), kind: a.kind.slice(), color: a.color.slice(), light: a.light.slice() }
      transfer.push(w.uv.buffer, w.rep.buffer, w.kind.buffer, w.color.buffer, w.light.buffer)
      return w
    }
    const solid: VertexWrite[] = []
    const water: VertexWrite[] = []
    let lo = Infinity
    let hi = -1
    let moved = false
    let wlo = Infinity
    let whi = -1
    for (const p of parts) {
      const d = this.chunks.get(p.key)!
      if (d === p.d) continue
      if (d.opaque && d.opaque !== p.d.opaque && region.solid) {
        const reshaped = !sameShape(p.d.opaque, d.opaque)
        solid.push(write(d.opaque, p.vb, p.ox, p.oz, reshaped))
        moved ||= reshaped
        lo = Math.min(lo, p.vb)
        hi = Math.max(hi, p.vb + d.opaque.vertices)
      }
      if (d.water && d.water !== p.d.water && region.water) {
        water.push(write(d.water, p.wb, p.ox, p.oz, false))
        wlo = Math.min(wlo, p.wb)
        whi = Math.max(whi, p.wb + d.water.vertices)
      }
      p.d = d
    }
    let index: PatchMsg['index'] = null
    let cut: PatchMsg['cut'] = null
    if (reindex) {
      const arrays = parts.map(p => p.d.opaque).filter((a): a is MeshArrays => !!a)
      const first = parts.filter(p => p.d.opaque).map(p => p.vb)
      const list = (n: number) => (region.big ? new Uint32Array(n) : new Uint16Array(n))
      if (region.indexCap) {
        const l = list(indices)
        index = { list: l, bands: sectionIndex(arrays, first, 'index', 'bands', l) }
        transfer.push(l.buffer)
      }
      if (region.cutCap) {
        const l = list(cutCount)
        cut = { list: l, bands: sectionIndex(arrays, first, 'cutIndex', 'cutBands', l) }
        transfer.push(l.buffer)
      }
    }
    if (!solid.length && !water.length && !index && !cut) return true
    region.at = now
    this.post({ type: 'patch', gen, rk, solid, water, lo, hi, moved, wlo, whi, index, cut, urgent: this.sendingUrgent }, transfer)
    return true
  }

  /** merge the region's chunks into new buffers (or tell the game thread it is gone) */
  private rebuild(gen: number, rk: number, rx: number, rz: number, old: RegionState | undefined, now: number) {
    const opaque: { a: MeshArrays; ox: number; oz: number }[] = []
    const water: { a: MeshArrays; ox: number; oz: number }[] = []
    const parts: Part[] = []
    let wb = 0
    let minY = Infinity
    let maxY = -Infinity
    for (let dz = 0; dz < REGION; dz++)
      for (let dx = 0; dx < REGION; dx++) {
        const key = chunkKey(rx * REGION + dx, rz * REGION + dz)
        const d = this.chunks.get(key)
        if (!d) continue
        const ox = dx * CHUNK * 16
        const oz = dz * CHUNK * 16
        if (d.opaque) opaque.push({ a: d.opaque, ox, oz })
        if (d.water) water.push({ a: d.water, ox, oz })
        if (d.opaque || d.water) {
          parts.push({ key, d, ox, oz, vb: 0, cap: 0, wb })
          wb += d.water?.vertices ?? 0
          minY = Math.min(minY, d.minY)
          maxY = Math.max(maxY, d.maxY)
        }
      }
    if (!opaque.length && !water.length) {
      if (!old) return
      this.regions.delete(rk)
      this.post({ type: 'region', gen, rk, solid: null, water: null, minY: 0, maxY: 0, urgent: this.sendingUrgent, keys: [] }, [])
      return
    }
    // the same chunks as before, one of them changed (circuits, building): its slots get room to grow.
    // (Not while the region fills up as chunks load: no spare memory for terrain nobody changes.)
    const changing = !!old && old.parts.length === parts.length && old.parts.every((p, i) => p.key === parts[i].key)
    const solidMerge = opaque.length ? merge(opaque, changing) : null
    if (solidMerge) {
      let j = 0
      for (const p of parts) {
        if (!p.d.opaque) continue
        p.vb = solidMerge.first[j]
        p.cap = solidMerge.caps[j++]
      }
    }
    const solid = solidMerge?.merged ?? null
    const waterMerged = water.length ? merge(water).merged : null
    this.regions.set(rk, {
      parts,
      // (the game thread makes a mesh only for a non-empty index list)
      solid: !!solid && (solid.index.length > 0 || solid.cutIndex.length > 0),
      water: !!waterMerged && waterMerged.index.length > 0,
      indexCap: solid?.index.length ?? 0,
      cutCap: solid?.cutIndex.length ?? 0,
      big: !!solidMerge?.big,
      at: now
    })
    const keys = parts.map(p => p.key)
    this.post({ type: 'region', gen, rk, solid, water: waterMerged, minY, maxY, urgent: this.sendingUrgent, keys }, [...transferOf(solid), ...transferOf(waterMerged)])
  }
}
