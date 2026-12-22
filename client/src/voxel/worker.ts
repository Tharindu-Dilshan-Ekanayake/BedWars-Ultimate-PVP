/**
 * Terrain worker: generates chunk data (shared world generator), builds chunk meshes (mesher.ts) and
 * joins them into render regions (regions.ts) off the main thread.
 *
 * Main -> worker: init {seed, gen, version, cut, grass, lod}, centre {cx, cz},
 *   want {chunks: [{cx, cz, mesh, edits}]}, drop {keys}, edit {x, y, z, id, urgent}, grass {show}, flowers {on}, lod {chunks},
 *   remake {cx, cz, edits} (a chunk made again in place with all its edits)
 *   (urgent: the player's own edit - remeshed first, no burst delay, its region sent at once)
 * Worker -> main: data {cx, cz, data}, mesh {cx, cz, vis} (a chunk's mesh is ready: its cave-culling
 *   table), region / patch (regions.ts)
 */
import { chunkInMap, generateChunk, lookSeedOf, type GenOptions } from '../../../server/src/sim/worldgen.ts'
import { CHUNK_VOLUME, chunkKey, blockIndex } from '../../../server/src/sim/voxel.ts'
import { CHUNK } from '../../../server/src/sim/constants.ts'
import { meshChunk, setCutoutTiles, setHideGrass, shapeOf } from './mesher'
import { atlasPixels, cutoutOf, paintAllSteps } from './atlasPaint'
import { sectionVisibility } from './sections'
import { RegionBuilder, regionKeyOf } from './regions'

type Want = { cx: number; cz: number; mesh: boolean }
type Msg =
  | { type: 'init'; seed: number; gen: number; version: number; map?: number; layout?: number; cut?: Uint8Array; grass?: boolean; flowers?: boolean; lod?: number }
  | { type: 'grass'; show: boolean }
  | { type: 'flowers'; on: boolean }
  | { type: 'lod'; chunks: number }
  | { type: 'centre'; cx: number; cz: number }
  | { type: 'want'; chunks: { cx: number; cz: number; mesh: boolean; edits: [number, number][] }[] }
  | { type: 'drop'; keys: number[] }
  | { type: 'edit'; x: number; y: number; z: number; id: number; urgent?: boolean }
  /** the world-entering screen is up / gone: regions go out as soon as they change (no REGION_GAP_MS) */
  | { type: 'loading'; on: boolean }
  /** a first launch: paint the atlas's block pictures (answered with their pixels) */
  | { type: 'atlas' }
  /** a chunk made again with these edits (all of them): the room's builds over the lobby walked in before it was joined, or edits lost over a reconnect */
  | { type: 'remake'; cx: number; cz: number; edits: [number, number][] }

const APRON = 8
let seed = 0
let gen = 0
/** world generation options: its generation version (1: worlds made before content phase 7) */
let genOptions: GenOptions = { version: 1 }
/** Build Ground: only the layout's chunks exist (main thread: voxel/index.ts) */
/** made worlds with a map (Build Ground, BedWars): only its chunks exist (null: every chunk), and the look of its grass */
let inMap: ((cx: number, cz: number) => boolean) | null = null
let lookSeed: number | null = null
const data = new Map<number, Uint16Array>()
const wanted = new Map<number, Want>()
const meshed = new Set<number>()
const dirty = new Set<number>()
/**
 * A chunk remeshed this recently (ms) waits before it is remeshed again for an edit: circuits change
 * blocks every step (0.1 s: wires, then lamps, torches...), and each remesh costs a region merge here
 * and an upload on the game thread. The first edit still shows at once; the rest of a burst comes in one.
 */
const REMESH_GAP_MS = 150
const lastMeshed = new Map<number, number>()
let wakeTimer: ReturnType<typeof setTimeout> | 0 = 0
const pendingEdits = new Map<number, [number, number][]>()
/**
 * chunks to remesh for the player's own edit (placing, breaking, using a door): first, without the
 * REMESH_GAP_MS wait, and their regions sent at once (the gaps are for circuits and flowing water)
 */
const urgentChunks = new Set<number>()
/** an urgent chunk was just meshed: send its region now, not at the end of the time slice */
let urgentMeshed = false
let centreX = 0
let centreZ = 0
let scheduled = false
/**
 * far meshes (LOD, mesher.ts) from this many chunks away (the quality preset). A chunk turns far at
 * lod + 1 chunks and near again under lod: walking to and fro over a chunk border remeshes nothing.
 */
let lod = 99
const farChunks = new Set<number>()
const wantsFar = (key: number, w: Want) => {
  const d = dist(w)
  if (!meshed.has(key)) return d >= lod * lod
  return farChunks.has(key) ? d >= lod * lod : d >= (lod + 1) * (lod + 1)
}
/**
 * 3D flowers (quality MEDIUM / HIGH) only within FLOWER_NEAR chunks: past that they look the same
 * flat, and a hilly view on HIGH at 8 chunks went from 246k to 286k triangles with every flower 3D.
 * The same give as the far meshes: 3D under FLOWER_NEAR, flat again from FLOWER_NEAR + 1.
 */
const FLOWER_NEAR = 3
let flowersOn = false
const flowerChunks = new Set<number>()
const wants3d = (key: number, w: Want) => {
  if (!flowersOn) return false
  const d = dist(w)
  if (!meshed.has(key) || !flowerChunks.has(key)) return d < FLOWER_NEAR * FLOWER_NEAR
  return d < (FLOWER_NEAR + 1) * (FLOWER_NEAR + 1)
}
/** the player moved / the preset changed: chunks crossing a line are meshed again */
const recheckFar = () => {
  for (const key of meshed) {
    const w = wanted.get(key)
    if (w && (wantsFar(key, w) !== farChunks.has(key) || wants3d(key, w) !== flowerChunks.has(key))) dirty.add(key)
  }
}

const post = (msg: unknown, transfer: Transferable[] = []) =>
  (self as unknown as { postMessage(m: unknown, t: Transferable[]): void }).postMessage(msg, transfer)
const regions = new RegionBuilder(post)
let regionTimer: ReturnType<typeof setTimeout> | 0 = 0

self.onmessage = (e: MessageEvent<Msg>) => {
  const m = e.data
  if (m.type === 'init') {
    if (m.cut) setCutoutTiles(m.cut)
    if (m.grass !== undefined) setHideGrass(!m.grass)
    if (m.flowers !== undefined) flowersOn = m.flowers
    if (m.lod !== undefined) lod = m.lod
    farChunks.clear()
    flowerChunks.clear()
    seed = m.seed
    gen = m.gen
    genOptions = { version: m.version || 1, map: m.map || 0, layout: m.layout || 4 }
    inMap = chunkInMap(genOptions.version)
    lookSeed = lookSeedOf(genOptions.version)
    data.clear()
    wanted.clear()
    meshed.clear()
    dirty.clear()
    lastMeshed.clear()
    pendingEdits.clear()
    regions.clear()
  } else if (m.type === 'centre') {
    centreX = m.cx
    centreZ = m.cz
    recheckFar()
  } else if (m.type === 'want') {
    for (const c of m.chunks) {
      const key = chunkKey(c.cx, c.cz)
      const prev = wanted.get(key)
      wanted.set(key, { cx: c.cx, cz: c.cz, mesh: c.mesh })
      if (!prev && c.edits.length) pendingEdits.set(key, c.edits)
      if (!c.mesh) {
        meshed.delete(key)
        regions.remove(key)
      }
    }
  } else if (m.type === 'drop') {
    for (const key of m.keys) {
      data.delete(key)
      wanted.delete(key)
      meshed.delete(key)
      dirty.delete(key)
      lastMeshed.delete(key)
      pendingEdits.delete(key)
      urgentChunks.delete(key)
      farChunks.delete(key)
      flowerChunks.delete(key)
      regions.remove(key)
    }
  } else if (m.type === 'edit') {
    applyEdit(m.x, m.y, m.z, m.id, !!m.urgent)
  } else if (m.type === 'grass') {
    // the quality preset changed: every chunk already meshed is meshed again (nearest first)
    setHideGrass(!m.show)
    for (const key of meshed) dirty.add(key)
  } else if (m.type === 'flowers') {
    flowersOn = m.on
    recheckFar()
  } else if (m.type === 'lod') {
    lod = m.chunks
    recheckFar()
  } else if (m.type === 'loading') {
    regions.eager = m.on
  } else if (m.type === 'atlas') {
    // the block pictures, painted here off the page's thread (atlasPaint.ts; asked for at boot, before any
    // world: the page sends no cutout tiles while this runs, the mesher takes them from here)
    paintAllSteps()
    setCutoutTiles(cutoutOf(atlasPixels))
    const px = atlasPixels.slice()
    post({ type: 'atlas', px: px.buffer }, [px.buffer])
  } else if (m.type === 'remake') {
    // made now (its data goes to the game thread at once), then it and its neighbours meshed again (light
    // and faces cross the edges): their old meshes stay on screen until then. Not made yet: made with them
    const key = chunkKey(m.cx, m.cz)
    const w = wanted.get(key)
    if (w) {
      pendingEdits.set(key, m.edits)
      if (data.has(key)) {
        generate(key, w)
        for (let dz = -1; dz <= 1; dz++)
          for (let dx = -1; dx <= 1; dx++) {
            const k = chunkKey(m.cx + dx, m.cz + dz)
            if (meshed.has(k)) dirty.add(k)
          }
      }
    }
  }
  schedule()
}

const applyEdit = (x: number, y: number, z: number, id: number, urgent: boolean) => {
  const cx = Math.floor(x / CHUNK)
  const cz = Math.floor(z / CHUNK)
  const key = chunkKey(cx, cz)
  const lx = x - cx * CHUNK
  const lz = z - cz * CHUNK
  const i = blockIndex(lx, y, lz)
  const d = data.get(key)
  if (d) d[i] = id
  else if (wanted.has(key)) {
    const list = pendingEdits.get(key) ?? []
    list.push([i, id])
    pendingEdits.set(key, list)
  }
  // remesh every meshed chunk whose light / face region contains the edit
  const xs = [0, lx < APRON ? -1 : 1]
  const zs = [0, lz < APRON ? -1 : 1]
  for (const dz of zs)
    for (const dx of xs) {
      const k = chunkKey(cx + dx, cz + dz)
      if (!meshed.has(k)) continue
      dirty.add(k)
      if (urgent) urgentChunks.add(k)
    }
}

const schedule = () => {
  if (scheduled) return
  scheduled = true
  setTimeout(work, 0)
}

const dist = (w: Want) => (w.cx - centreX) ** 2 + (w.cz - centreZ) ** 2

/** a neighbour that is not part of the world (Build Ground: outside the layout, never loaded) is empty sky: ready */
const neighboursReady = (cx: number, cz: number) => {
  for (let dz = -1; dz <= 1; dz++)
    for (let dx = -1; dx <= 1; dx++) if (!data.has(chunkKey(cx + dx, cz + dz)) && (!inMap || inMap(cx + dx, cz + dz))) return false
  return true
}

const generate = (key: number, w: Want) => {
  const d = new Uint16Array(CHUNK_VOLUME)
  generateChunk(seed, w.cx, w.cz, d, genOptions)
  const edits = pendingEdits.get(key)
  if (edits) {
    for (const [i, id] of edits) d[i] = id
    pendingEdits.delete(key)
  }
  data.set(key, d)
  const copy = d.slice()
  post({ type: 'data', gen, cx: w.cx, cz: w.cz, data: copy }, [copy.buffer])
}

const mesh = (key: number, w: Want) => {
  const isFar = wantsFar(key, w)
  const flowers = !isFar && wants3d(key, w)
  const r = meshChunk(lookSeed ?? seed, w.cx, w.cz, (dx, dz) => data.get(chunkKey(w.cx + dx, w.cz + dz)), isFar, flowers)
  // (the game thread compares shapes by this: a circuit's colour / light change is patched in place)
  if (r.opaque) r.opaque.shape = shapeOf(r.opaque)
  if (r.water) r.water.shape = shapeOf(r.water)
  if (isFar) farChunks.add(key)
  else farChunks.delete(key)
  if (flowers) flowerChunks.add(key)
  else flowerChunks.delete(key)
  meshed.add(key)
  dirty.delete(key)
  lastMeshed.set(key, performance.now())
  if (urgentChunks.delete(key)) {
    regions.urge(regionKeyOf(w.cx, w.cz))
    urgentMeshed = true
  }
  // kept here: its region is merged from it (at the end of this time slice)
  regions.set(w.cx, w.cz, { opaque: r.opaque, water: r.water, minY: r.minY, maxY: r.maxY })
  // cave culling: which faces of each section connect (from the chunk's blocks, edits included)
  const d = data.get(key)
  const vis = d ? sectionVisibility(d) : undefined
  // empty: nothing to draw (the sky over the void, a chunk of air): it is in no region, and still done
  // (and its lamps, for their glow at night: halos.ts)
  const glows = r.glows
  post({ type: 'mesh', gen, cx: w.cx, cz: w.cz, vis, glows, empty: !r.opaque && !r.water }, vis && glows ? [vis.buffer, glows.buffer] : vis ? [vis.buffer] : glows ? [glows.buffer] : [])
}

/** one unit of work, closest chunks first: remesh edits > generate > mesh */
const step = () => {
  let best: [number, Want] | null = null
  let bestD = Infinity
  const now = performance.now()
  let wake = Infinity
  for (const key of dirty) {
    const w = wanted.get(key)
    if (!w || !w.mesh) {
      dirty.delete(key)
      urgentChunks.delete(key)
      continue
    }
    // the player's own edit: before anything else, never held back
    const urgent = urgentChunks.has(key)
    // remeshed a moment ago: later (one remesh for the rest of the burst)
    const last = lastMeshed.get(key)
    if (!urgent && last !== undefined && now - last < REMESH_GAP_MS) {
      wake = Math.min(wake, last + REMESH_GAP_MS)
      continue
    }
    const d = urgent ? -1 : dist(w)
    if (d < bestD) {
      bestD = d
      best = [key, w]
    }
  }
  if (wake < Infinity && !wakeTimer)
    wakeTimer = setTimeout(() => {
      wakeTimer = 0
      schedule()
    }, wake - now + 1)
  if (best) {
    mesh(best[0], best[1])
    return true
  }
  // the closest chunk still to be made
  let make: [number, Want] | null = null
  let makeD = Infinity
  for (const [key, w] of wanted) {
    if (data.has(key)) continue
    const d = dist(w)
    if (d < makeD) {
      makeD = d
      make = [key, w]
    }
  }
  // the closest chunk ready to mesh, when it is no further away than that: the land near the player is
  // drawn as soon as the chunks it is made from are in, then the land further out (all the chunks out
  // to the view distance and beyond used to be made first: a new world's first view came 0.7 s after the
  // player's own ground on a fast computer, the player standing in an empty sky meanwhile)
  for (const [key, w] of wanted) {
    if (!w.mesh || meshed.has(key)) continue
    const d = dist(w)
    if (d >= bestD || d > makeD || !neighboursReady(w.cx, w.cz)) continue
    bestD = d
    best = [key, w]
  }
  if (best) {
    mesh(best[0], best[1])
    return true
  }
  if (make) {
    generate(make[0], make[1])
    return true
  }
  return false
}

const work = () => {
  scheduled = false
  const t0 = performance.now()
  let more = true
  // time slice so new messages (edits, moves) are handled quickly
  while (more && performance.now() - t0 < 12) {
    more = step()
    // the player's block goes out now (a slow phone's next chunk can take tens of ms)
    if (urgentMeshed && !urgentChunks.size) {
      urgentMeshed = false
      flushRegions()
    }
  }
  flushRegions()
  if (more) schedule()
}

/** the changed regions out to the game thread; the ones updated a moment ago when their time comes */
const flushRegions = () => {
  const now = performance.now()
  const wake = regions.flush(gen, now)
  if (wake < Infinity && !regionTimer)
    regionTimer = setTimeout(() => {
      regionTimer = 0
      flushRegions()
    }, wake - now + 1)
}
