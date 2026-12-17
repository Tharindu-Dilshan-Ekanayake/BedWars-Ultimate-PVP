/**
 * Main-thread side of the voxel world.
 *
 * - Keeps a mirror of loaded chunk data (VoxelWorld) for physics, raycasts
 *   and the single-player simulation; edits are applied here first.
 * - Asks the worker for chunks around the camera: data out to radius + 1.5
 *   (neighbours for lighting), meshes out to radius + 0.5, drops beyond + 2.5.
 * - Chunk meshes are merged into 2 x 2 chunk regions by the worker
 *   (regions.ts): one opaque (+ one water) draw call per region, frustum
 *   culled per region. This side only turns them into meshes (uploads).
 * - Build Ground (gen GEN_GROUND): only the layout's chunks exist (sim/ground.ts chunkInLayout); the
 *   empty sky round it is never asked for, held or meshed, so a view over the whole ground costs only
 *   the ground's chunks.
 * - Multiplayer ("remote"): a chunk's edits come from the server first
 *   (requestEdits -> receiveEdits); only then is the chunk generated, so the
 *   join cost depends on the view distance, never on the world's age.
 */
import * as THREE from 'three'
import MeshWorker from './worker?worker'
import { VoxelWorld, chunkKey, chunkOf, readChunkSet } from '../../../server/src/sim/voxel.ts'
import { CHUNK } from '../../../server/src/sim/constants.ts'
import { B, OPAQUE, TARGETABLE } from '../../../server/src/sim/blocks.ts'
import { cutoutMaterial, opaqueMaterial, waterMaterial } from './material'
import type { MeshArrays } from './mesher'
import { SECTIONS, SectionCuller } from './sections'
import { REGION, applyWrite, regionKeyOf, type PatchMsg, type RegionMsg, type VertexArrays } from './regions'
import { atlasInWorker, cutoutTiles } from './atlas'
import { GEN_GROUND } from '../../../server/src/sim/gens.ts'
import { chunkInLayout } from '../../../server/src/sim/ground.ts'

/** ask the server again for chunk edits that did not arrive in this time (ms) */
const EDITS_RETRY_MS = 1500
/** a chunk's edits coming in with more changed blocks than this: the chunk is made again with them, not edited block by block */
const RESYNC_BLOCKS = 32
/** a region's meshes; keys: the chunks whose meshes are in them */
type Region = { opaque: THREE.Mesh | null; cutout: THREE.Mesh | null; water: THREE.Mesh | null; keys: number[] }
/** region updates past the first stop once a frame has spent this long on them (ms) */
const REGION_FRAME_MS = 2
/**
 * Behind the world-entering screen (nobody sees a long frame there): up to this many region updates a
 * frame, for up to this long (ms). LOW's one a frame took a slow phone ~20 frames for the land round it.
 */
const LOADING_REBUILDS = 16
const LOADING_FRAME_MS = 12
/** a region geometry's vertex arrays (shared by its solid and cutout meshes) */
const regionArrays = (g: THREE.BufferGeometry): VertexArrays => ({
  position: g.attributes.position.array as Uint16Array,
  uv: g.attributes.uvp.array as Uint16Array,
  rep: g.attributes.rep.array as Uint8Array,
  kind: g.attributes.kind.array as Uint8Array,
  color: g.attributes.tint.array as Uint8Array,
  light: g.attributes.light.array as Uint8Array
})
/** the vertex attributes of a region mesh */
const VERTEX_ATTRS = ['position', 'uvp', 'rep', 'kind', 'tint', 'light'] as const
/**
 * Upload only vertices lo .. hi of a region geometry (bufferSubData of that range; positions only when
 * they changed). A range still waiting to be uploaded is widened to take this one in, never replaced:
 * a region gets several patches before its next upload whenever it is not drawn (behind the player,
 * under rock: three uploads only what it draws) or a backlog of patches is applied in one frame.
 * Replaced, the earlier patches never reached the GPU: their chunks' new index lists then drew the old
 * vertices - holes in the ground, faces with another block's picture (a plant's on dirt, black where it
 * is see-through), wrong tints and light - until the region was next merged again.
 * Waiting: three sets `updateRange.count` back to -1 once it has sent a range (`needsUpdate` cannot be
 * read: it only has a setter, so it told nothing here before).
 */
const markRange = (g: THREE.BufferGeometry, lo: number, hi: number, positions: boolean) => {
  for (const name of VERTEX_ATTRS) {
    // (positions unchanged: a range of theirs still waiting stays as it is)
    if (name === 'position' && !positions) continue
    const attr = g.attributes[name] as THREE.BufferAttribute
    const r = attr.updateRange
    let o = lo * attr.itemSize
    let n = (hi - lo) * attr.itemSize
    if (r.count > 0) {
      const end = Math.max(o + n, r.offset + r.count)
      o = Math.min(o, r.offset)
      n = end - o
    }
    // (nothing to send: a count of 0 would make WebGL 2 send the whole rest of the array)
    if (n <= 0) continue
    r.offset = o
    r.count = n
    attr.needsUpdate = true
  }
}
/** a chunk's mesh is ready (merged into its region by the worker): its cave-culling table; empty: nothing to draw */
type MeshMsg = { type: 'mesh'; gen: number; cx: number; cz: number; vis?: Uint16Array; glows?: Uint16Array; empty?: boolean }
type DataMsg = { type: 'data'; gen: number; cx: number; cz: number; data: Uint16Array }

export type RayHit = { x: number; y: number; z: number; nx: number; ny: number; nz: number; id: number; distance: number }

const sameVis = (a: Uint16Array, b: Uint16Array) => {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

/** a region mesh draws only its sections lo..hi (none when hi < lo) */
const drawSections = (m: THREE.Mesh | null, lo: number, hi: number) => {
  if (!m) return
  if (hi < lo) {
    m.visible = false
    return
  }
  const bands = m.userData.bands as Int32Array
  m.visible = true
  m.geometry.setDrawRange(bands[lo], bands[hi + 1] - bands[lo])
}

/** the triangles a region mesh draws now (its draw range: cave culling leaves some sections out) */
const drawnTriangles = (m: THREE.Mesh | null) => {
  if (!m || !m.visible) return 0
  const g = m.geometry
  const n = g.drawRange.count === Infinity ? (g.index?.count ?? 0) : g.drawRange.count
  return n / 3
}
/** the 8 looks round the camera the busiest view is taken over (one sum each, reused) */
const LOOKS = 8
const lookSums = new Float64Array(LOOKS)
const REGION_HALF = (REGION * CHUNK) / 2
const REGION_CORNER = REGION_HALF * Math.SQRT2
/** where busiestView looks from (module-level, so its region callback is made once, not per call) */
const lookFrom = { x: 0, z: 0, reach: 0 }
const addToLooks = (region: Region, rk: number) => {
  const t = drawnTriangles(region.opaque) + drawnTriangles(region.cutout) + drawnTriangles(region.water)
  if (!t) return
  const dx = (Math.floor(rk / 65536) - 32768) * REGION * CHUNK + REGION_HALF - lookFrom.x
  const dz = ((rk % 65536) - 32768) * REGION * CHUNK + REGION_HALF - lookFrom.z
  const d = Math.hypot(dx, dz)
  // how wide the region looks from here (all round when the camera is in or by it)
  const spread = d <= REGION_CORNER ? Math.PI : Math.asin(REGION_CORNER / d)
  const a = Math.atan2(dx, dz)
  for (let k = 0; k < LOOKS; k++) {
    let off = Math.abs(a - (k * 2 * Math.PI) / LOOKS) % (2 * Math.PI)
    if (off > Math.PI) off = 2 * Math.PI - off
    if (off <= lookFrom.reach + spread) lookSums[k] += t
  }
}

export default class VoxelTerrain {
  constructor(scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    this.scene = scene
    this.camera = camera
    this.worker.onmessage = this.onWorker
    // the land's group never moves: no matrix work for it and its 40-odd region meshes each frame
    this.group.matrixAutoUpdate = false
    scene.add(this.group)
  }

  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  group = new THREE.Group()
  world = new VoxelWorld(0)
  worker = new MeshWorker()
  gen = 0
  radius = 4
  active = false
  /** called when chunk data for (cx, cz) arrives (the map draws it) */
  onChunk: ((cx: number, cz: number) => void) | null = null
  /** called after a block changed locally or from the server (the map redraws it) */
  onEdit: ((x: number, y: number, z: number) => void) | null = null
  /** multiplayer: ask the server for these chunks' edits (flat [cx, cz, ...]) */
  requestEdits: ((flat: number[]) => void) | null = null

  /** edits stream from the server per chunk (multiplayer) */
  private remote = false
  /** remote: chunks whose edits arrived */
  private known = new Set<number>()
  /** remote: chunks asked for -> when */
  private asked = new Map<number, number>()
  private retryAt = 0

  private requested = new Map<number, boolean>()
  /** chunks with a mesh -> their cave-culling table */
  private chunkVis = new Map<number, Uint16Array | undefined>()
  /** each meshed chunk's lamps (mesher.ts ChunkMesh.glows), for their glow at night (halos.ts) */
  readonly glows = new Map<number, Uint16Array>()
  /** goes up whenever a chunk's lamps change */
  glowVersion = 0
  /** meshed chunks with nothing to draw (in no region) */
  private emptyChunks = new Set<number>()
  private regions = new Map<number, Region>()
  /** region / patch messages from the worker, applied a few a frame (in order) */
  private regionQueue: (RegionMsg | PatchMsg)[] = []
  /** cave culling: on (tests turn it off to compare); what changed since it last ran */
  caveCulling = true
  private culler = new SectionCuller()
  private cullDirty = true
  /** regions changed (new meshes, new bands): their draw ranges are set again from the last search */
  private rangesDirty = true
  /** the last search: culling on, its radius */
  private cullOn = false
  private cullR = 0
  /** the camera section (and culling on / off) it last ran for */
  private cullAt = [NaN, NaN, NaN, NaN]
  private centreX = NaN
  private centreZ = NaN
  private areaDirty = true
  private hit: RayHit = { x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, id: 0, distance: 0 }

  get seed() {
    return this.world.seed
  }
  /** world generation version (1: worlds made before content phase 7) */
  get genVersion() {
    return this.world.genVersion
  }

  /**
   * Start a world: seed + existing edits (a single player save), or remote = edits stream from the
   * server. `version`: its world generation version (saved with the world; old worlds are 1).
   */
  newWorld(seed: number, edits: Iterable<[string, number]> = [], remote = false, version = 1) {
    this.clearMeshes()
    this.gen++
    this.layoutOnly = version === GEN_GROUND
    this.world = new VoxelWorld(seed, { gen: { version } })
    this.world.loadEdits(edits)
    this.remote = remote
    this.known.clear()
    this.asked.clear()
    this.requested.clear()
    // (the worker painting the atlas: it has the cutout tiles itself, by the time it reads this)
    const cut = atlasInWorker() ? undefined : cutoutTiles()
    this.worker.postMessage({ type: 'init', seed, gen: this.gen, version, cut, grass: this.showGrass, flowers: this.flowers3d, lod: this.lodChunks })
    this.centreX = this.centreZ = NaN
    this.active = true
  }

  /** Build Ground: only the layout's chunks are part of the world (the rest is empty sky, never loaded) */
  private layoutOnly = false
  /** is chunk (cx, cz) part of the world at all? */
  private exists(cx: number, cz: number) {
    return !this.layoutOnly || chunkInLayout(cx, cz)
  }

  /**
   * Build Ground: the lobby walked in before the room was joined (newWorld made it on this device, with no
   * edits) becomes the room's. Its land does not depend on the seed (sim/ground.ts generateGround), so
   * every chunk made here is the room's as generated: the land stays on screen, each chunk in use asks the
   * server for its edits and they go in as they come (applyResync: a few blocks as live edits, a build
   * made again in place). seed: the room's (the weather's).
   */
  goRemote(seed: number) {
    if (!this.active || this.remote) return
    this.world.seed = seed
    this.remote = true
    for (const key of this.requested.keys()) this.known.add(key)
    this.resync()
  }

  /** Back to the menu: forget everything. */
  stop() {
    this.active = false
    this.layoutOnly = false
    this.clearMeshes()
    this.requested.clear()
    this.remote = false
    this.known.clear()
    this.asked.clear()
    this.gen++
    this.worker.postMessage({ type: 'init', seed: 0, gen: this.gen, version: 1 })
  }

  /** chunks this far away (and further) get far meshes: flat light, merged faces, no plants (quality) */
  lodChunks = 99
  setLod(chunks: number) {
    if (chunks === this.lodChunks) return
    this.lodChunks = chunks
    this.worker.postMessage({ type: 'lod', chunks })
  }

  /** flowers as 3D models (quality MEDIUM / HIGH); changing it remeshes the loaded chunks */
  flowers3d = false
  setFlowers3d(on: boolean) {
    if (on === this.flowers3d) return
    this.flowers3d = on
    this.worker.postMessage({ type: 'flowers', on })
  }

  /** short grass drawn (quality HIGH); hidden grass is not drawn and the crosshair passes through it */
  showGrass = true
  setGrass(show: boolean) {
    if (show === this.showGrass) return
    this.showGrass = show
    this.worker.postMessage({ type: 'grass', show })
  }

  setRadius(r: number, margin = this.meshMargin) {
    if (r === this.radius && margin === this.meshMargin) return
    this.radius = r
    this.meshMargin = margin
    this.areaDirty = true
  }
  /** chunks get a mesh out to radius + meshMargin (quality preset) */
  meshMargin = 0.5
  /** region updates (uploads) per frame at most (the quality preset sets it); the player's own edits do not count */
  regionRebuilds = 8
  /**
   * set while the player's own action runs (placing, breaking, a door, a bucket): its block changes
   * skip the worker's burst delays and the upload queue, so they show the next frame
   */
  urgent = false

  // ------------------------------------------------------------ blocks

  getBlock(x: number, y: number, z: number) {
    return this.world.getBlock(x, y, z)
  }

  /** Change a block locally (mirror + worker remesh). urgent: the player's own edit (shown first) */
  setBlock(x: number, y: number, z: number, id: number, urgent = this.urgent) {
    if (this.world.getBlock(x, y, z) === id && this.world.editAt(x, y, z) === id) return
    // remote: a chunk whose edits we do not have yet gets this one in the server's reply
    if (this.remote && !this.known.has(chunkKey(Math.floor(x / CHUNK), Math.floor(z / CHUNK)))) return
    this.world.setBlock(x, y, z, id)
    this.worker.postMessage({ type: 'edit', x, y, z, id, urgent })
    this.onEdit?.(x, y, z)
  }

  /** Chunk data around (x, z) is loaded (physics and spawning can start). */
  isReady(x: number, z: number) {
    const cx = Math.floor(x / CHUNK)
    const cz = Math.floor(z / CHUNK)
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) if (this.exists(cx + dx, cz + dz) && !this.world.hasChunk(cx + dx, cz + dz)) return false
    return true
  }

  /**
   * First solid block along a ray (DDA through the voxel grid), skipping the
   * starting cell. Returns a reused object: copy it before keeping it.
   */
  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDist: number): RayHit | null {
    let x = Math.floor(ox)
    let y = Math.floor(oy)
    let z = Math.floor(oz)
    const sx = dx > 0 ? 1 : dx < 0 ? -1 : 0
    const sy = dy > 0 ? 1 : dy < 0 ? -1 : 0
    const sz = dz > 0 ? 1 : dz < 0 ? -1 : 0
    const tdx = sx ? Math.abs(1 / dx) : Infinity
    const tdy = sy ? Math.abs(1 / dy) : Infinity
    const tdz = sz ? Math.abs(1 / dz) : Infinity
    let tmx = sx > 0 ? (x + 1 - ox) * tdx : sx < 0 ? (ox - x) * tdx : Infinity
    let tmy = sy > 0 ? (y + 1 - oy) * tdy : sy < 0 ? (oy - y) * tdy : Infinity
    let tmz = sz > 0 ? (z + 1 - oz) * tdz : sz < 0 ? (oz - z) * tdz : Infinity
    let nx = 0
    let ny = 0
    let nz = 0
    let t = 0
    for (let i = 0; i < 256; i++) {
      if (tmx < tmy && tmx < tmz) {
        x += sx
        t = tmx
        tmx += tdx
        nx = -sx
        ny = 0
        nz = 0
      } else if (tmy < tmz) {
        y += sy
        t = tmy
        tmy += tdy
        nx = 0
        ny = -sy
        nz = 0
      } else {
        z += sz
        t = tmz
        tmz += tdz
        nx = 0
        ny = 0
        nz = -sz
      }
      if (t > maxDist) return null
      const id = this.world.getBlock(x, y, z)
      if (TARGETABLE[id] && (this.showGrass || id !== B.short_grass)) {
        const h = this.hit
        h.x = x
        h.y = y
        h.z = z
        h.nx = nx
        h.ny = ny
        h.nz = nz
        h.id = id
        h.distance = t
        return h
      }
    }
    return null
  }

  // ------------------------------------------------------------ chunk streaming

  /** Chunk edits from the server (packChunkSet buffer). */
  receiveEdits(buf: Uint8Array) {
    if (!this.remote) return
    readChunkSet(buf, (cx, cz, packed) => {
      const key = chunkKey(cx, cz)
      // only chunks still wanted; a repeated reply is older than the live edits applied since
      if (!this.asked.has(key) || this.known.has(key)) return
      this.asked.delete(key)
      this.known.add(key)
      if (this.resyncing.delete(key) && this.requested.has(key)) {
        this.applyResync(cx, cz, key, packed)
        return
      }
      this.world.setChunkEdits(cx, cz, packed)
      this.areaDirty = true
    })
  }

  /** multiplayer: chunks on screen whose edits are asked for again after a reconnect (resync) */
  private resyncing = new Set<number>()

  /**
   * Multiplayer, back in the same world after the connection dropped: the land stays on screen (no
   * empty sky while it streams again). Every chunk in use asks the server for its edits again; what
   * changed meanwhile goes in block by block when they come (applyResync).
   */
  resync() {
    if (!this.active || !this.remote) return
    const now = performance.now()
    for (const key of this.known) {
      // in use: asked again (until its reply it takes no live edits: they are in the reply)
      if (this.requested.has(key)) this.resyncing.add(key)
      else {
        // not in use: forgotten (asked again when it comes into range, not made from old edits)
        const [cx, cz] = chunkOf(key)
        this.world.dropChunkEdits(cx, cz)
      }
    }
    this.known.clear()
    for (const key of this.resyncing) this.asked.set(key, now)
    // every question again at once (the old connection's went unanswered)
    const flat: number[] = []
    for (const key of this.asked.keys()) {
      this.asked.set(key, now)
      const [cx, cz] = chunkOf(key)
      flat.push(cx, cz)
    }
    this.retryAt = now + EDITS_RETRY_MS
    if (flat.length) this.requestEdits?.(flat)
  }

  /**
   * A chunk's edits again after a reconnect (or for the first time: the lobby walked in before the room
   * was in, goRemote): a few blocks that changed go in as live edits would (the worker remeshes only what
   * they touch). Many (a build the chunk did not have) or an edit gone (never, unless the server lost it):
   * the chunk is made again in place from the server's list, its old mesh on screen until the new one is
   * in (no hole in the land). Not made yet: made with them.
   */
  private applyResync(cx: number, cz: number, key: number, packed: Uint8Array) {
    const old = this.world.chunkEdits.get(key)
    const fresh = new Map<number, number>()
    for (let o = 0; o + 2 < packed.length; ) {
      const hi = packed[o + 1]
      const i = packed[o] | ((hi & 0x7f) << 8)
      let id = packed[o + 2]
      if (hi & 0x80) {
        if (o + 3 >= packed.length) break
        id |= packed[o + 3] << 8
        o += 4
      } else o += 3
      fresh.set(i, id)
    }
    if (!this.world.chunks.has(key)) {
      // not made yet: forgotten and asked for anew, with its edits
      this.world.setChunkEdits(cx, cz, packed)
      this.requested.delete(key)
      this.disposeMesh(key)
      this.worker.postMessage({ type: 'drop', keys: [key] })
      this.areaDirty = true
      return
    }
    let lost = false
    if (old) for (const i of old.keys()) if (!fresh.has(i)) lost = true
    let changed = 0
    for (const [i, id] of fresh) if (old?.get(i) !== id) changed++
    if (lost || changed > RESYNC_BLOCKS) {
      this.world.setChunkEdits(cx, cz, packed)
      this.worker.postMessage({ type: 'remake', cx, cz, edits: this.world.editsOf(cx, cz) })
      return
    }
    for (const [i, id] of fresh) {
      if (old?.get(i) === id) continue
      const x = cx * CHUNK + (i & 15)
      const y = i >> 8
      const z = cz * CHUNK + ((i >> 4) & 15)
      this.world.setBlock(x, y, z, id)
      this.worker.postMessage({ type: 'edit', x, y, z, id, urgent: false })
      this.onEdit?.(x, y, z)
    }
  }

  private retryAsks() {
    const now = performance.now()
    this.retryAt = now + EDITS_RETRY_MS
    const flat: number[] = []
    for (const [key, at] of this.asked) {
      if (now - at < EDITS_RETRY_MS) continue
      this.asked.set(key, now)
      const [x, z] = chunkOf(key)
      flat.push(x, z)
    }
    if (flat.length) this.requestEdits?.(flat)
  }

  /**
   * The world-entering screen is up: region updates are not held back, here (LOADING_REBUILDS) or in
   * the worker (no REGION_GAP_MS between a region's merges)
   */
  get loading() {
    return this.loadingOn
  }
  set loading(on: boolean) {
    if (on === this.loadingOn) return
    this.loadingOn = on
    this.worker.postMessage({ type: 'loading', on })
  }
  private loadingOn = false

  /**
   * The land round (x, z), for the world-entering screen: of the chunks out to `r` from the one at
   * (x, z), how many are drawn (meshed, and that mesh in its region's meshes here; or nothing to draw),
   * and of those out to r + 1.5 (what their meshes are made from), how many are made (chunks that are not
   * part of the world, Build Ground's empty sky, are not counted). Fills and returns a reused object.
   */
  landAround(x: number, z: number, r: number) {
    const s = this.land
    s.made = s.madeAll = s.near = s.nearAll = 0
    const cx = Math.floor(x / CHUNK)
    const cz = Math.floor(z / CHUNK)
    const rm = r + 1.5
    const span = Math.ceil(rm)
    for (let dz = -span; dz <= span; dz++)
      for (let dx = -span; dx <= span; dx++) {
        const d2 = dx * dx + dz * dz
        if (d2 > rm * rm || !this.exists(cx + dx, cz + dz)) continue
        const key = chunkKey(cx + dx, cz + dz)
        s.madeAll++
        if (this.world.chunks.has(key)) s.made++
        if (d2 > r * r) continue
        s.nearAll++
        if (this.chunkVis.has(key) && (this.emptyChunks.has(key) || !!this.regions.get(regionKeyOf(cx + dx, cz + dz))?.keys.includes(key))) s.near++
      }
    return s
  }
  private land = { made: 0, madeAll: 0, near: 0, nearAll: 0 }

  update() {
    if (!this.active) return
    // a camera or view distance that is not a number would put every chunk out of range: all of them
    // dropped, the land gone for seconds while it came again (never let one bad frame do that)
    if (!Number.isFinite(this.camera.position.x) || !Number.isFinite(this.camera.position.z) || !Number.isFinite(this.radius + this.meshMargin)) return
    this.applyRegions(this.loading ? Math.max(this.regionRebuilds, LOADING_REBUILDS) : this.regionRebuilds)
    this.cull()
    if (this.remote && this.asked.size && performance.now() >= this.retryAt) this.retryAsks()
    const cx = Math.floor(this.camera.position.x / CHUNK)
    const cz = Math.floor(this.camera.position.z / CHUNK)
    if (cx === this.centreX && cz === this.centreZ && !this.areaDirty) return
    this.centreX = cx
    this.centreZ = cz
    this.areaDirty = false
    this.worker.postMessage({ type: 'centre', cx, cz })

    const R = this.radius
    const dataR2 = (R + 1.5) ** 2
    const meshR2 = (R + this.meshMargin) ** 2
    const dropR2 = (R + 2.5) ** 2
    const want: { cx: number; cz: number; mesh: boolean; edits: [number, number][] }[] = []
    const ask: number[] = []
    const now = performance.now()
    // whole chunk offsets (the radius may be fractional: LOW's triangle guard trims it by half a chunk)
    const span = Math.ceil(R + 2)
    for (let dz = -span; dz <= span; dz++)
      for (let dx = -span; dx <= span; dx++) {
        const d2 = dx * dx + dz * dz
        if (d2 > dataR2 || !this.exists(cx + dx, cz + dz)) continue
        const key = chunkKey(cx + dx, cz + dz)
        const mesh = d2 <= meshR2
        const prev = this.requested.get(key)
        if (prev === mesh) continue
        if (prev === undefined && this.remote && !this.known.has(key)) {
          // multiplayer: the chunk's edits first, then the chunk
          if (!this.asked.has(key)) {
            this.asked.set(key, now)
            ask.push(cx + dx, cz + dz)
          }
          continue
        }
        this.requested.set(key, mesh)
        want.push({ cx: cx + dx, cz: cz + dz, mesh, edits: prev === undefined ? this.world.editsOf(cx + dx, cz + dz) : [] })
        if (!mesh && prev) this.disposeMesh(key)
      }
    const drop: number[] = []
    for (const key of this.requested.keys()) {
      const [kx, kz] = chunkOf(key)
      if ((kx - cx) ** 2 + (kz - cz) ** 2 <= dropR2) continue
      drop.push(key)
    }
    for (const key of drop) {
      const [kx, kz] = chunkOf(key)
      this.requested.delete(key)
      this.world.removeChunk(kx, kz)
      this.disposeMesh(key)
    }
    if (this.remote) {
      // out of range: forget edits (asked again when we come back) and pending asks
      for (const key of this.known) {
        if (this.requested.has(key)) continue
        const [kx, kz] = chunkOf(key)
        if ((kx - cx) ** 2 + (kz - cz) ** 2 <= dropR2) continue
        this.known.delete(key)
        this.world.dropChunkEdits(kx, kz)
      }
      for (const key of this.asked.keys()) {
        const [kx, kz] = chunkOf(key)
        if ((kx - cx) ** 2 + (kz - cz) ** 2 > dropR2) this.asked.delete(key)
      }
      if (ask.length) {
        this.retryAt = now + EDITS_RETRY_MS
        this.requestEdits?.(ask)
      }
    }
    if (drop.length) this.worker.postMessage({ type: 'drop', keys: drop })
    if (want.length) this.worker.postMessage({ type: 'want', chunks: want })
  }

  /** a first launch: the atlas's block pictures painted by the worker (atlas.ts paintAtlasIdle); their pixels */
  paintAtlas = () =>
    new Promise<ArrayBuffer | null>(resolve => {
      this.atlasWaiter = resolve
      this.worker.postMessage({ type: 'atlas' })
    })
  private atlasWaiter: ((px: ArrayBuffer | null) => void) | null = null

  private onWorker = (e: MessageEvent<DataMsg | MeshMsg | RegionMsg | PatchMsg | { type: 'atlas'; px: ArrayBuffer }>) => {
    const m = e.data
    if (m.type === 'atlas') {
      this.atlasWaiter?.(m.px)
      this.atlasWaiter = null
      return
    }
    if (m.gen !== this.gen) return
    if (m.type === 'region' || m.type === 'patch') {
      const q = this.regionQueue
      // a whole region makes what is still waiting for it useless
      if (m.type === 'region') {
        let j = 0
        for (let i = 0; i < q.length; i++) if (q[i].rk !== m.rk) q[j++] = q[i]
        q.length = j
      }
      if (!m.urgent) {
        q.push(m)
        return
      }
      // the player's own edit: ahead of the queue (after earlier urgent ones), and with it whatever
      // of its region still waits, in order (an older patch applied after it would undo the block)
      let head = 0
      while (head < q.length && q[head].urgent) head++
      const own: (RegionMsg | PatchMsg)[] = []
      let j = head
      for (let i = head; i < q.length; i++) {
        const x = q[i]
        if (x.rk === m.rk) {
          x.urgent = true
          own.push(x)
        } else q[j++] = x
      }
      q.length = j
      own.push(m)
      q.splice(head, 0, ...own)
      return
    }
    const key = chunkKey(m.cx, m.cz)
    if (!this.requested.has(key)) return
    if (m.type === 'data') {
      this.world.setChunkData(m.cx, m.cz, m.data)
      this.onChunk?.(m.cx, m.cz)
    } else if (m.type === 'mesh') {
      if (!this.requested.get(key)) return
      // the search again only if what the chunk lets through changed (a block mined inside a hill
      // mostly does not: its region's draw ranges are set again when it arrives, that is all)
      const old = this.chunkVis.get(key)
      if (!this.chunkVis.has(key) || !old || !m.vis || !sameVis(old, m.vis)) this.cullDirty = true
      this.chunkVis.set(key, m.vis)
      if (m.glows) {
        this.glows.set(key, m.glows)
        this.glowVersion++
      } else if (this.glows.delete(key)) this.glowVersion++
      if (m.empty) this.emptyChunks.add(key)
      else this.emptyChunks.delete(key)
      this.regionUpdates.meshes++
    }
  }

  /**
   * A region's meshes: the solid one and, sharing the same vertices (uploaded once), the cutout one
   * (see-through tiles) with its own index list; the water mesh is built alone (no second material).
   */
  private buildMeshes(a: MeshArrays, material: THREE.Material, cutMaterial: THREE.Material | null, rx: number, rz: number, minY: number, maxY: number): [THREE.Mesh | null, THREE.Mesh | null] {
    const attrs: [string, THREE.BufferAttribute][] = [
      ['position', new THREE.BufferAttribute(a.position, 3)],
      ['uvp', new THREE.BufferAttribute(a.uv, 2)],
      ['rep', new THREE.BufferAttribute(a.rep, 2)],
      ['kind', new THREE.BufferAttribute(a.kind, 1)],
      ['tint', new THREE.BufferAttribute(a.color, 3, true)],
      ['light', new THREE.BufferAttribute(a.light, 2, true)]
    ]
    // geometry units are 1/16 block; the mesh is scaled by 1/16
    const side = REGION * CHUNK * 16
    const half = (maxY - minY) * 8 + 16
    const sphere = new THREE.Sphere(new THREE.Vector3(side / 2, (minY + maxY) * 8, side / 2), Math.sqrt((side / 2) ** 2 * 2 + half * half))
    const box = new THREE.Box3(new THREE.Vector3(0, minY * 16, 0), new THREE.Vector3(side, maxY * 16 + 16, side))
    const make = (index: Uint16Array | Uint32Array, bands: Int32Array, mat: THREE.Material) => {
      if (!index.length) return null
      const g = new THREE.BufferGeometry()
      for (const [name, attr] of attrs) g.setAttribute(name, attr)
      g.setIndex(new THREE.BufferAttribute(index, 1))
      g.boundingSphere = sphere
      g.boundingBox = box
      const mesh = new THREE.Mesh(g, mat)
      mesh.userData.bands = bands
      mesh.position.set(rx * REGION * CHUNK, 0, rz * REGION * CHUNK)
      mesh.scale.setScalar(1 / 16)
      mesh.matrixAutoUpdate = false
      mesh.updateMatrix()
      return mesh
    }
    if (!cutMaterial) {
      // one piece: the cutout list joins the main one (water has none)
      return [make(a.index, a.bands, material), null]
    }
    return [make(a.index, a.bands, material), make(a.cutIndex, a.cutBands, cutMaterial)]
  }

  private visOf = (cx: number, cz: number) => this.chunkVis.get(chunkKey(cx, cz))

  /**
   * Cave culling: when the camera enters another section or the terrain changed, find the sections it
   * can see into (sections.ts) and let each region draw only the slice of sections between the lowest
   * and the highest one seen (one draw call still; none when nothing of it can be seen).
   */
  private cull() {
    const p = this.camera.position
    // a camera inside a solid block (spectating, a moment of suffocation) sees through rock: draw everything
    const inside = OPAQUE[this.world.getBlock(Math.floor(p.x), Math.floor(p.y), Math.floor(p.z))] === 1
    // (numbers, not a string: nothing is allocated per frame)
    const sx = Math.floor(p.x / CHUNK)
    const sy = Math.floor(p.y / 16)
    const sz = Math.floor(p.z / CHUNK)
    const mode = this.caveCulling && !inside ? 1 : 0
    const k = this.cullAt
    const moved = k[0] !== sx || k[1] !== sy || k[2] !== sz || k[3] !== mode
    if (!this.cullDirty && !moved && !this.rangesDirty) return
    if (this.cullDirty || moved) {
      k[0] = sx
      k[1] = sy
      k[2] = sz
      k[3] = mode
      this.cullR = Math.ceil(this.radius + this.meshMargin) + 1
      this.cullOn = this.caveCulling && !inside && this.culler.run(p.x, p.y, p.z, this.cullR, this.visOf)
    }
    this.cullDirty = false
    this.rangesDirty = false
    const r = this.cullR
    const on = this.cullOn
    const ccx = k[0]
    const ccz = k[2]
    const side = this.culler.side
    const seen = this.culler.visible
    // (forEach and plain numbers: no little arrays per region, this runs at every section crossed)
    this.regions.forEach((region, rk) => {
      let lo = SECTIONS
      let hi = -1
      if (on) {
        const rx = Math.floor(rk / 65536) - 32768
        const rz = (rk % 65536) - 32768
        for (let dz = 0; dz < REGION; dz++)
          for (let dx = 0; dx < REGION; dx++) {
            const ox = rx * REGION + dx - ccx
            const oz = rz * REGION + dz - ccz
            // outside the searched area: drawn whole (to be safe)
            if (ox < -r || ox > r || oz < -r || oz > r) {
              lo = 0
              hi = SECTIONS - 1
              continue
            }
            const col = ((ox + r) * side + (oz + r)) * SECTIONS
            for (let s = 0; s < SECTIONS; s++)
              if (seen[col + s]) {
                if (s < lo) lo = s
                if (s > hi) hi = s
              }
          }
      } else {
        lo = 0
        hi = SECTIONS - 1
      }
      drawSections(region.opaque, lo, hi)
      drawSections(region.cutout, lo, hi)
      drawSections(region.water, lo, hi)
    })
  }

  /**
   * The triangles of the busiest way the camera could turn from (x, z): 8 looks round, each its
   * horizontal field of view (halfFov, radians) widened by half the step between looks, so whatever
   * the turn, no view holds more. A region round the camera counts in every look. The triangle guard
   * (main.ts) keeps this within the budget, not only the view of the moment: a turn towards a busy
   * build never draws past it. Called a few times a second (no allocation).
   */
  busiestView(x: number, z: number, halfFov: number) {
    lookSums.fill(0)
    lookFrom.x = x
    lookFrom.z = z
    lookFrom.reach = Math.min(Math.PI, halfFov + Math.PI / LOOKS)
    this.regions.forEach(addToLooks)
    let most = 0
    for (let k = 0; k < LOOKS; k++) if (lookSums[k] > most) most = lookSums[k]
    return most
  }

  /** a chunk lost its mesh (the worker hears it too, and updates its region) */
  private disposeMesh(key: number) {
    if (this.chunkVis.delete(key)) this.cullDirty = true
    this.emptyChunks.delete(key)
    if (this.glows.delete(key)) this.glowVersion++
  }

  private disposeRegion(rk: number) {
    const r = this.regions.get(rk)
    if (!r) return
    for (const m of [r.opaque, r.cutout, r.water]) {
      if (!m) continue
      this.group.remove(m)
      m.geometry.dispose()
    }
    this.regions.delete(rk)
  }

  /** how changed regions were brought up to date: patched in place, or merged and uploaded again */
  regionUpdates = { patched: 0, rebuilt: 0, meshes: 0 }

  /**
   * Bring up to `max` region updates from the worker in (a new region counts 1: its buffers are
   * uploaded; a patch 0.25, or 1 with new index lists); past the first one, at most ~2 ms a frame.
   */
  private applyRegions(max: number) {
    const q = this.regionQueue
    if (!q.length) return
    let n = 0
    let i = 0
    const t0 = performance.now()
    const budget = this.loading ? LOADING_FRAME_MS : REGION_FRAME_MS
    // the player's own edits first, whatever the cap; then the rest within the cap and the time
    while (i < q.length && (q[i].urgent || (n < max && (n === 0 || performance.now() - t0 <= budget)))) {
      const m = q[i++]
      n += m.type === 'region' ? this.setRegion(m) : this.patchRegion(m)
    }
    q.splice(0, i)
  }

  /** a region merged by the worker: its meshes replace the old ones */
  private setRegion(m: RegionMsg) {
    this.disposeRegion(m.rk)
    this.regionUpdates.rebuilt++
    this.rangesDirty = true
    if (!m.solid && !m.water) return 1
    const [rx, rz] = chunkOf(m.rk)
    const [opaque, cutout] = m.solid ? this.buildMeshes(m.solid, opaqueMaterial, cutoutMaterial, rx, rz, m.minY, m.maxY) : [null, null]
    const water = m.water ? this.buildMeshes(m.water, waterMaterial, null, rx, rz, m.minY, m.maxY)[0] : null
    const region: Region = { opaque, cutout, water, keys: m.keys ?? [] }
    for (const mesh of [opaque, cutout, water]) if (mesh) this.group.add(mesh)
    this.regions.set(m.rk, region)
    return 1
  }

  /**
   * Changed chunks that still fit their slots, written into the region's buffers in place: only those
   * ranges are uploaded (no new buffers). Index lists rewritten from 0 when a shape changed.
   */
  private patchRegion(m: PatchMsg) {
    const region = this.regions.get(m.rk)
    if (!region) return 0
    this.regionUpdates.patched++
    const solid = (region.opaque ?? region.cutout)?.geometry
    const water = region.water?.geometry
    if (solid && m.solid.length) {
      const out = regionArrays(solid)
      for (const w of m.solid) applyWrite(out, w)
      markRange(solid, m.lo, m.hi, m.moved)
    }
    if (water && m.water.length) {
      const out = regionArrays(water)
      for (const w of m.water) applyWrite(out, w)
      markRange(water, m.wlo, m.whi, false)
    }
    const rewrite = (mesh: THREE.Mesh | null, data: PatchMsg['index']) => {
      const attr = mesh?.geometry.index
      if (!mesh || !attr || !data) return
      ;(attr.array as Uint16Array | Uint32Array).set(data.list, 0)
      mesh.userData.bands = data.bands
      attr.updateRange.offset = 0
      attr.updateRange.count = data.bands[SECTIONS]
      attr.needsUpdate = true
    }
    if (!m.index && !m.cut) return 0.25
    rewrite(region.opaque, m.index)
    rewrite(region.cutout, m.cut)
    // the draw ranges follow the new bands
    this.rangesDirty = true
    return 1
  }

  private clearMeshes() {
    this.resyncing.clear()
    for (const rk of [...this.regions.keys()]) this.disposeRegion(rk)
    this.chunkVis.clear()
    this.emptyChunks.clear()
    this.glows.clear()
    this.glowVersion++
    this.regionQueue.length = 0
  }

  /** loaded meshes and their triangle total (perf overlay / tests) */
  /** chunks with a mesh (the title screen waits for its view) */
  get meshedChunks() {
    return this.chunkVis.size
  }

  stats() {
    let triangles = 0
    let meshes = 0
    for (const r of this.regions.values())
      for (const m of [r.opaque, r.cutout, r.water]) {
        if (!m) continue
        meshes++
        const bands = m.userData.bands as Int32Array
        triangles += (bands[SECTIONS] - bands[0]) / 3
      }
    return { chunks: this.requested.size, loaded: this.world.chunks.size, meshedChunks: this.chunkVis.size, meshes, triangles }
  }
}
