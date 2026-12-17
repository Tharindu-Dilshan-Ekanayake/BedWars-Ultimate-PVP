/**
 * Chunk mesher (runs in the worker, pure TypeScript so it can be tested in Node).
 *
 * - Only faces next to air / see-through blocks are emitted (face culling).
 * - Sky light and block light (torches, lava, lit furnaces) are flood-filled
 *   over the chunk plus an 8-block apron from its neighbours, then sampled
 *   per vertex (smooth lighting) together with ambient occlusion.
 * - Greedy meshing: full-cube faces whose four corners have the same light and
 *   AO are merged with their neighbours of the same block, tile, tint, light
 *   and AO into one bigger quad (the texture repeats per block: `rep`, how
 *   many blocks the quad spans along the texture's u and v; the shader wraps
 *   inside the tile). Faces with uneven light or AO are drawn one by one, so
 *   lighting looks exactly the same.
 * - Output is compact: Uint16 positions (1/16 block units, chunk-local),
 *   Uint16 atlas UVs (1/16 texel units), Uint8 colour (tint x shade x AO),
 *   Uint8 light (sky, block) and Uint8 rep (0 for single faces).
 */
import { SECTIONS } from './sections'
import {
  ATTACH,
  B,
  CROSS_BOX,
  CROSS_TILE,
  CULL_SAME,
  FACE_TILES,
  BOX_TILES,
  LIGHT_EMIT,
  LIGHT_OPACITY,
  OPAQUE,
  RENDER,
  RENDER_CACTUS,
  RENDER_CROP,
  RENDER_CROSS,
  RENDER_CUBE,
  RENDER_LOW,
  RENDER_SHAPE,
  LOW_HEIGHT,
  RENDER_LIQUID,
  LIQUID,
  RENDER_NONE,
  RENDER_TORCH,
  TINT,
  TINT_BIRCH,
  TINT_FOLIAGE,
  TINT_GRASS,
  TINT_PLANT,
  TINT_SPRUCE,
  TINT_WATER
} from '../../../server/src/sim/blocks.ts'
import { PAINT_RGB, TINT_PAINT } from '../../../server/src/sim/content/ids.ts'
import { CHUNK, HEIGHT } from '../../../server/src/sim/constants.ts'
import { climate } from '../../../server/src/sim/worldgen.ts'
import { DIRS, shapeBoxes } from '../../../server/src/sim/shapes.ts'
import { isWater, liquidTop } from '../../../server/src/sim/water.ts'
import { GLOW_Y } from './glows'

import { ATLAS_TILES } from './atlasTiles'
export { ATLAS_TILES }
const TILE = 256 // one tile in packed uv units (16 texels * 16)
const INSET = 2 // keep uvs 1/8 texel inside the tile (no bleeding)

const APRON = 8
const RX = CHUNK + 2 * APRON
const RZ = CHUNK + 2 * APRON
const LAYER = RX * RZ
const MAX_RY = HEIGHT + 2
const REGION_SIZE = LAYER * MAX_RY

export type MeshArrays = {
  position: Uint16Array
  uv: Uint16Array
  /** greedy quads: blocks spanned along the texture's u, v (0 = a single face) */
  rep: Uint8Array
  /** what the vertex belongs to: 0 a block, 1 a plant (grass, flowers, saplings, crops: thinned out with distance) */
  kind: Uint8Array
  /** cave culling: the index buffer runs section by section, bottom up; section s is bands[s] .. bands[s + 1] */
  bands: Int32Array
  /** the cutout quads (see-through tiles: leaves, plants, glass...), section by section like index / bands */
  cutIndex: Uint16Array | Uint32Array
  cutBands: Int32Array
  color: Uint8Array
  light: Uint8Array
  index: Uint16Array | Uint32Array
  vertices: number
  /**
   * A fingerprint of the shape (positions, index lists, bands; 53 bits), set by the mesh worker: two
   * meshes of a chunk with the same one draw the same triangles, only colours / tiles / light differ.
   */
  shape?: number
}

/** 53-bit fingerprint of a mesh's shape (two 32-bit hashes, FNV-1a and a multiply-rotate one) */
export const shapeOf = (a: MeshArrays) => {
  let h1 = 0x811c9dc5
  let h2 = 0x9e3779b9 ^ a.vertices
  const mix = (arr: ArrayLike<number>) => {
    h1 = Math.imul(h1 ^ arr.length, 16777619)
    h2 = Math.imul(h2 ^ arr.length, 0x85ebca6b)
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i]
      h1 = Math.imul(h1 ^ v, 16777619)
      h2 = Math.imul((h2 << 13) | (h2 >>> 19), 5) + 0xe6546b64 + v
    }
  }
  mix(a.position)
  mix(a.index)
  mix(a.cutIndex)
  mix(a.bands)
  mix(a.cutBands)
  return (h1 >>> 0) * 2097152 + ((h2 >>> 0) & 0x1fffff)
}
/** glows: the chunk's lamps (halos.ts), 4 numbers each: x, y, z in the chunk and the block */
export type ChunkMesh = { opaque: MeshArrays | null; water: MeshArrays | null; minY: number; maxY: number; glows?: Uint16Array }

// ------------------------------------------------------------ face tables
// face order: +x, -x, +y, -y, +z, -z ; corners BL, BR, TR, TL seen from outside
const FACE_N = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1]
]
const FACE_SHADE = [0.6, 0.6, 1.0, 0.5, 0.8, 0.8]
const FACE_CORNERS = [
  [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]],
  [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]],
  [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]],
  [[1, 0, 1], [0, 0, 1], [0, 0, 0], [1, 0, 0]],
  [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]],
  [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]]
]
const AXIS_STRIDE = [1, LAYER, RX] // x, y, z in region index space
const AO_CURVE = [1.0, 0.78, 0.62, 0.48]

// region offsets per face: front cell, and per corner the two side cells + diagonal
const FRONT = new Int32Array(6)
const SIDE1 = new Int32Array(24)
const SIDE2 = new Int32Array(24)
for (let f = 0; f < 6; f++) {
  const n = FACE_N[f]
  FRONT[f] = n[0] * AXIS_STRIDE[0] + n[1] * AXIS_STRIDE[1] + n[2] * AXIS_STRIDE[2]
  const normalAxis = n[0] !== 0 ? 0 : n[1] !== 0 ? 1 : 2
  const axes = [0, 1, 2].filter(a => a !== normalAxis)
  for (let k = 0; k < 4; k++) {
    const c = FACE_CORNERS[f][k]
    SIDE1[f * 4 + k] = (c[axes[0]] ? 1 : -1) * AXIS_STRIDE[axes[0]]
    SIDE2[f * 4 + k] = (c[axes[1]] ? 1 : -1) * AXIS_STRIDE[axes[1]]
  }
}

// ------------------------------------------------------------ tints

const hex = (h: number) => [(h >> 16) & 255, (h >> 8) & 255, h & 255]
const GRASS_DRY = hex(0x98be4c)
const GRASS_MID = hex(0x7cc84e)
const GRASS_LUSH = hex(0x5cc848)
const GRASS_COLD = hex(0x74b896)
const FOLIAGE_DRY = hex(0x84b034)
const FOLIAGE_MID = hex(0x5cb02a)
const FOLIAGE_LUSH = hex(0x3eaa2c)
const FOLIAGE_COLD = hex(0x4e9c78)
const BIRCH = hex(0x80a755)
const SPRUCE = hex(0x619961)
const WATER = hex(0x3f76e4)
const WHITE = [255, 255, 255]

const smooth = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
const mix3 = (a: number[], b: number[], t: number, out: number[]) => {
  out[0] = a[0] + (b[0] - a[0]) * t
  out[1] = a[1] + (b[1] - a[1]) * t
  out[2] = a[2] + (b[2] - a[2]) * t
  return out
}
const tmpA = [0, 0, 0]
const tmpB = [0, 0, 0]
const climateTint = (dry: number[], mid: number[], lush: number[], cold: number[], t: number, m: number, out: Uint8Array, at: number) => {
  mix3(dry, mid, smooth(-0.12, 0.12, m), tmpA)
  mix3(tmpA, lush, smooth(0.05, 0.3, m), tmpB)
  mix3(tmpB, cold, smooth(-0.08, -0.28, t), tmpA)
  out[at] = tmpA[0]
  out[at + 1] = tmpA[1]
  out[at + 2] = tmpA[2]
}

// ------------------------------------------------------------ scratch

const region = new Uint16Array(REGION_SIZE)
const sky = new Uint8Array(REGION_SIZE)
const blk = new Uint8Array(REGION_SIZE)
const QUEUE = 1 << 19
const queue = new Int32Array(QUEUE)
const grassTint = new Uint8Array(CHUNK * CHUNK * 3)
const foliageTint = new Uint8Array(CHUNK * CHUNK * 3)

class Builder {
  constructor(maxFaces: number) {
    this.max = maxFaces
    this.pos = new Uint16Array(maxFaces * 12)
    this.uv = new Uint16Array(maxFaces * 8)
    this.rep = new Uint8Array(maxFaces * 8)
    this.kind = new Uint8Array(maxFaces * 4)
    this.qband = new Uint8Array(maxFaces)
    this.col = new Uint8Array(maxFaces * 12)
    this.lit = new Uint8Array(maxFaces * 8)
    this.idx = new Uint32Array(maxFaces * 6)
  }
  max: number
  pos: Uint16Array
  uv: Uint16Array
  rep: Uint8Array
  kind: Uint8Array
  col: Uint8Array
  lit: Uint8Array
  idx: Uint32Array
  /** each quad's section (its lowest corner's 16-block band) */
  qband: Uint8Array
  v = 0
  i = 0
  minY = 1e9
  maxY = -1
  reset() {
    this.v = 0
    this.i = 0
    this.minY = 1e9
    this.maxY = -1
  }
  vertex(x: number, y: number, z: number, u: number, w: number, r: number, g: number, b: number, s: number, l: number, ru = 0, rv = 0, kind = 0) {
    const v = this.v++
    this.kind[v] = kind
    this.pos[v * 3] = x
    this.pos[v * 3 + 1] = y
    this.pos[v * 3 + 2] = z
    this.uv[v * 2] = u
    this.uv[v * 2 + 1] = w
    this.rep[v * 2] = ru
    this.rep[v * 2 + 1] = rv
    this.col[v * 3] = r
    this.col[v * 3 + 1] = g
    this.col[v * 3 + 2] = b
    this.lit[v * 2] = s
    this.lit[v * 2 + 1] = l
    if (y < this.minY) this.minY = y
    if (y > this.maxY) this.maxY = y
  }
  quad(flip: boolean) {
    const b = this.v - 4
    const i = this.i
    let lowY = this.pos[b * 3 + 1]
    for (let k = 1; k < 4; k++) lowY = Math.min(lowY, this.pos[(b + k) * 3 + 1])
    this.qband[i / 6] = Math.min(SECTIONS - 1, lowY >> 8)
    if (flip) {
      this.idx[i] = b + 1
      this.idx[i + 1] = b + 2
      this.idx[i + 2] = b + 3
      this.idx[i + 3] = b + 1
      this.idx[i + 4] = b + 3
      this.idx[i + 5] = b
    } else {
      this.idx[i] = b
      this.idx[i + 1] = b + 1
      this.idx[i + 2] = b + 2
      this.idx[i + 3] = b
      this.idx[i + 4] = b + 2
      this.idx[i + 5] = b + 3
    }
    this.i += 6
  }
  full() {
    return this.v + 4 > this.max * 4
  }
  /** split solid / cutout quads (the opaque builder); water stays in one piece */
  split = false

  /** a quad's tile is see-through (from its first corner's uv: 256 units per tile) */
  private cut(q: number) {
    if (!this.split) return false
    const v = this.idx[q * 6]
    return CUT[(this.uv[v * 2] >> 8) + (this.uv[v * 2 + 1] >> 8) * ATLAS_TILES] === 1
  }

  /** the index buffer of the quads that are (or are not) cutout, section by section (a counting sort) */
  private sorted(cut: boolean, big: boolean): [Uint16Array | Uint32Array, Int32Array] {
    const quads = this.i / 6
    const bands = new Int32Array(SECTIONS + 1)
    for (let q = 0; q < quads; q++) if (this.cut(q) === cut) bands[this.qband[q] + 1] += 6
    for (let s = 0; s < SECTIONS; s++) bands[s + 1] += bands[s]
    const index = big ? new Uint32Array(bands[SECTIONS]) : new Uint16Array(bands[SECTIONS])
    const at = bands.slice(0, SECTIONS)
    for (let q = 0; q < quads; q++) {
      if (this.cut(q) !== cut) continue
      const o = at[this.qband[q]]
      for (let k = 0; k < 6; k++) index[o + k] = this.idx[q * 6 + k]
      at[this.qband[q]] += 6
    }
    return [index, bands]
  }

  output(): MeshArrays | null {
    if (this.v === 0) return null
    const n = this.v
    const [index, bands] = this.sorted(false, n > 65535)
    const [cutIndex, cutBands] = this.sorted(true, n > 65535)
    return {
      bands,
      cutIndex,
      cutBands,
      position: this.pos.slice(0, n * 3),
      uv: this.uv.slice(0, n * 2),
      rep: this.rep.slice(0, n * 2),
      kind: this.kind.slice(0, n),
      color: this.col.slice(0, n * 3),
      light: this.lit.slice(0, n * 2),
      index,
      vertices: n
    }
  }
}

const opaqueOut = new Builder(65536)
opaqueOut.split = true
const waterOut = new Builder(16384)
/** the lamps found while meshing a chunk (near chunks only: far ones are past the halos' reach) */
const GLOWS_MAX = 1024
const glowOut = new Uint16Array(GLOWS_MAX * 4)
let glowN = 0

/**
 * far chunk (LOD): flat light (no smooth light or corner shading), so nearly every block face is the
 * same at its four corners and merges with its neighbours (greedy), tints rounded for the same reason,
 * and no plants (they are past the preset's plant distance, shrunk to nothing anyway)
 */
let far = false

/** this chunk draws its flowers as 3D models (MEDIUM / HIGH, near the player: worker.ts wants3d) */
let flowers3d = false

/** short grass left out of the meshes (quality LOW / MEDIUM: the worker's 'grass' message) */
let hideGrass = false
export const setHideGrass = (hide: boolean) => {
  hideGrass = hide
}

/** see-through tiles (the main thread works them out from the atlas: setCutoutTiles) */
const CUT = new Uint8Array(ATLAS_TILES * ATLAS_TILES)
export const setCutoutTiles = (tiles: Uint8Array) => CUT.set(tiles.subarray(0, CUT.length))

// ------------------------------------------------------------ lighting

const propagate = (light: Uint8Array, head: number, tail: number, ry: number) => {
  const limit = LAYER * ry
  while (head !== tail) {
    const i = queue[head]
    head = (head + 1) & (QUEUE - 1)
    const L = light[i]
    if (L <= 1) continue
    const y = (i / LAYER) | 0
    const rem = i - y * LAYER
    const rz = (rem / RX) | 0
    const rx = rem - rz * RX
    for (let d = 0; d < 6; d++) {
      let n: number
      if (d === 0) { if (rx + 1 >= RX) continue; n = i + 1 }
      else if (d === 1) { if (rx === 0) continue; n = i - 1 }
      else if (d === 2) { if (rz + 1 >= RZ) continue; n = i + RX }
      else if (d === 3) { if (rz === 0) continue; n = i - RX }
      else if (d === 4) { if (y + 1 >= ry) continue; n = i + LAYER }
      else { if (y === 0) continue; n = i - LAYER }
      if (n >= limit) continue
      const id = region[n]
      if (OPAQUE[id]) continue
      const nl = L - 1 - LIGHT_OPACITY[id]
      if (nl > light[n]) {
        light[n] = nl
        queue[tail] = n
        tail = (tail + 1) & (QUEUE - 1)
      }
    }
  }
}

// ------------------------------------------------------------ main entry

/**
 * Mesh chunk (cx, cz). `neighbour(dx, dz)` returns chunk data for dx, dz in -1..1
 * (undefined -> treated as air).
 */
export const meshChunk = (seed: number, cx: number, cz: number, neighbour: (dx: number, dz: number) => Uint16Array | undefined, lodFar = false, flowers = false): ChunkMesh => {
  far = lodFar
  flowers3d = flowers && !lodFar
  const centre = neighbour(0, 0)
  if (!centre) return { opaque: null, water: null, minY: 0, maxY: 0 }

  // y range of the centre chunk and of the whole region
  let cMin = HEIGHT
  let cMax = -1
  for (let i = 0; i < centre.length; i++) {
    if (centre[i] !== B.air) {
      const y = i >> 8
      if (y < cMin) cMin = y
      if (y > cMax) cMax = y
    }
  }
  if (cMax < 0) return { opaque: null, water: null, minY: 0, maxY: 0 }

  const chunks: (Uint16Array | undefined)[] = []
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) chunks.push(neighbour(dx, dz))

  // region top: highest non-air block among the region columns
  let rMax = cMax
  for (let rz = 0; rz < RZ; rz++)
    for (let rx = 0; rx < RX; rx++) {
      const ox = rx - APRON
      const oz = rz - APRON
      const dx = ox < 0 ? -1 : ox >= CHUNK ? 1 : 0
      const dz = oz < 0 ? -1 : oz >= CHUNK ? 1 : 0
      const data = chunks[(dz + 1) * 3 + dx + 1]
      if (!data) continue
      const col = ((oz - dz * CHUNK) << 4) | (ox - dx * CHUNK)
      for (let y = HEIGHT - 1; y > rMax; y--) if (data[(y << 8) | col] !== B.air) { rMax = y; break }
    }
  const RY = Math.min(MAX_RY, rMax + 3)

  // 1. copy blocks into the region
  for (let rz = 0; rz < RZ; rz++)
    for (let rx = 0; rx < RX; rx++) {
      const ox = rx - APRON
      const oz = rz - APRON
      const dx = ox < 0 ? -1 : ox >= CHUNK ? 1 : 0
      const dz = oz < 0 ? -1 : oz >= CHUNK ? 1 : 0
      const data = chunks[(dz + 1) * 3 + dx + 1]
      const col = ((oz - dz * CHUNK) << 4) | (ox - dx * CHUNK)
      const base = rz * RX + rx
      for (let y = 0; y < RY; y++) region[y * LAYER + base] = data && y < HEIGHT ? data[(y << 8) | col] : B.air
    }

  // 2. sky light: straight down, then flood fill sideways / into caves
  for (let c = 0; c < LAYER; c++) {
    let L = 15
    for (let y = RY - 1; y >= 0; y--) {
      const i = y * LAYER + c
      const id = region[i]
      if (OPAQUE[id]) L = 0
      else if (L > 0) L = Math.max(0, L - LIGHT_OPACITY[id])
      sky[i] = L
      blk[i] = 0
    }
  }
  let tail = 0
  const regionCells = LAYER * RY
  for (let i = 0; i < regionCells; i++) {
    const L = sky[i]
    if (L < 2) continue
    if (OPAQUE[region[i]]) continue
    const y = (i / LAYER) | 0
    const rem = i - y * LAYER
    const rz = (rem / RX) | 0
    const rx = rem - rz * RX
    const want = L - 1
    if (
      (rx + 1 < RX && sky[i + 1] < want && !OPAQUE[region[i + 1]]) ||
      (rx > 0 && sky[i - 1] < want && !OPAQUE[region[i - 1]]) ||
      (rz + 1 < RZ && sky[i + RX] < want && !OPAQUE[region[i + RX]]) ||
      (rz > 0 && sky[i - RX] < want && !OPAQUE[region[i - RX]]) ||
      (y > 0 && sky[i - LAYER] < want && !OPAQUE[region[i - LAYER]])
    ) {
      queue[tail] = i
      tail = (tail + 1) & (QUEUE - 1)
    }
  }
  propagate(sky, 0, tail, RY)

  // 3. block light from emitters
  tail = 0
  for (let i = 0; i < regionCells; i++) {
    const e = LIGHT_EMIT[region[i]]
    if (e > 0) {
      blk[i] = e
      queue[tail] = i
      tail = (tail + 1) & (QUEUE - 1)
    }
  }
  if (tail > 0) propagate(blk, 0, tail, RY)

  // 4. tints per column
  for (let lz = 0; lz < CHUNK; lz++)
    for (let lx = 0; lx < CHUNK; lx++) {
      const { t, m } = climate(seed, cx * CHUNK + lx, cz * CHUNK + lz)
      const at = (lz * CHUNK + lx) * 3
      climateTint(GRASS_DRY, GRASS_MID, GRASS_LUSH, GRASS_COLD, t, m, grassTint, at)
      climateTint(FOLIAGE_DRY, FOLIAGE_MID, FOLIAGE_LUSH, FOLIAGE_COLD, t, m, foliageTint, at)
    }

  // 5. faces
  opaqueOut.reset()
  waterOut.reset()
  glowN = 0
  const top = Math.min(cMax, HEIGHT - 1)
  for (let y = cMin; y <= top; y++)
    for (let lz = 0; lz < CHUNK; lz++)
      for (let lx = 0; lx < CHUNK; lx++) {
        const ri = y * LAYER + (lz + APRON) * RX + (lx + APRON)
        const id = region[ri]
        const render = RENDER[id]
        if (render === RENDER_NONE) continue
        if (GLOW_Y[id] && !far && glowN < GLOWS_MAX * 4) {
          glowOut[glowN++] = lx
          glowOut[glowN++] = y
          glowOut[glowN++] = lz
          glowOut[glowN++] = id
        }
        if (render === RENDER_CUBE) emitCube(id, ri, lx, y, lz, regionCells)
        else if (render === RENDER_LIQUID) emitLiquid(id, ri, lx, y, lz, regionCells)
        else if (render === RENDER_TORCH) emitTorch(id, ri, lx, y, lz)
        else if (render === RENDER_CACTUS) emitCactus(id, ri, lx, y, lz, regionCells)
        else if (render === RENDER_LOW) emitLow(id, ri, lx, y, lz, regionCells)
        else if (render === RENDER_CROSS || render === RENDER_CROP) {
          if (far || (hideGrass && id === B.short_grass)) continue
          if (MUSHROOMS[id]) emitMushroom(MUSHROOMS[id], id, ri, lx, y, lz)
          else if (flowers3d && FLOWER_MODELS[id]) emitFlower(FLOWER_MODELS[id], id, ri, lx, y, lz)
          else emitPlant(id, ri, lx, y, lz, render === RENDER_CROP)
        }
        else if (render === RENDER_SHAPE) emitShape(id, ri, lx, y, lz, regionCells)
      }
  // the even faces, merged
  emitGreedy(cMin, top)

  const minY = Math.min(opaqueOut.minY, waterOut.minY) / 16
  const maxY = Math.max(opaqueOut.maxY, waterOut.maxY) / 16
  return { opaque: opaqueOut.output(), water: waterOut.output(), minY: Math.floor(minY), maxY: Math.ceil(maxY), ...(glowN ? { glows: glowOut.slice(0, glowN) } : {}) }
}

// ------------------------------------------------------------ emitters

const cellAt = (i: number, cells: number) => (i < 0 ? B.bedrock : i >= cells ? B.air : region[i])
const skyAt = (i: number, cells: number) => (i < 0 ? 0 : i >= cells ? 15 : sky[i])
const blkAt = (i: number, cells: number) => (i < 0 || i >= cells ? 0 : blk[i])

const tileU = (tile: number) => (tile % ATLAS_TILES) * TILE
const tileV = (tile: number) => Math.floor(tile / ATLAS_TILES) * TILE

const tintFor = (id: number, face: number, lx: number, lz: number, out: number[]) => {
  const t = TINT[id]
  const at = (lz * CHUNK + lx) * 3
  if (t === TINT_GRASS || t === TINT_PLANT) {
    if (t === TINT_GRASS && face !== 2) return WHITE
    out[0] = grassTint[at]
    out[1] = grassTint[at + 1]
    out[2] = grassTint[at + 2]
    return out
  }
  if (t === TINT_FOLIAGE) {
    out[0] = foliageTint[at]
    out[1] = foliageTint[at + 1]
    out[2] = foliageTint[at + 2]
    return out
  }
  if (t === TINT_BIRCH) return BIRCH
  if (t === TINT_SPRUCE) return SPRUCE
  if (t === TINT_WATER) return WATER
  // paint (data/paint.ts): the light texture times the colour
  if (t >= TINT_PAINT) {
    const k = (t - TINT_PAINT) * 3
    out[0] = PAINT_RGB[k]
    out[1] = PAINT_RGB[k + 1]
    out[2] = PAINT_RGB[k + 2]
    return out
  }
  return WHITE
}
const tintTmp = [0, 0, 0]
const occ = [0, 0, 0, 0]
const vSky = [0, 0, 0, 0]
const vBlk = [0, 0, 0, 0]

/** far chunks: the light in front of the face on all 4 corners, no corner shading */
const flatCorners = (f: number, ri: number, cells: number) => {
  const F = ri + FRONT[f]
  // light in steps of 3 levels (of 15): faces under trees and overhangs merge too
  const s = Math.round(skyAt(F, cells) / 3) * 51
  const b = Math.round(blkAt(F, cells) / 3) * 51
  for (let k = 0; k < 4; k++) {
    occ[k] = 0
    vSky[k] = s
    vBlk[k] = b
  }
}

/** smooth light + AO for the 4 corners of face f of the block at ri */
const sampleCorners = (f: number, ri: number, cells: number, ao: boolean) => {
  const F = ri + FRONT[f]
  const fs = skyAt(F, cells)
  const fb = blkAt(F, cells)
  for (let k = 0; k < 4; k++) {
    const o1 = SIDE1[f * 4 + k]
    const o2 = SIDE2[f * 4 + k]
    const s1 = F + o1
    const s2 = F + o2
    const sc = F + o1 + o2
    const a1 = OPAQUE[cellAt(s1, cells)]
    const a2 = OPAQUE[cellAt(s2, cells)]
    const ac = OPAQUE[cellAt(sc, cells)]
    occ[k] = ao ? (a1 && a2 ? 3 : a1 + a2 + ac) : 0
    let ss = fs
    let sb = fb
    let n = 1
    if (!a1) { ss += skyAt(s1, cells); sb += blkAt(s1, cells); n++ }
    if (!a2) { ss += skyAt(s2, cells); sb += blkAt(s2, cells); n++ }
    if (!ac && !(a1 && a2)) { ss += skyAt(sc, cells); sb += blkAt(sc, cells); n++ }
    vSky[k] = Math.round((ss / n) * 17)
    vBlk[k] = Math.round((sb / n) * 17)
  }
}

const emitFace = (out: Builder, id: number, f: number, lx: number, y: number, lz: number, tint: number[], yTop = 16, inset = 0, cropTop = false, kind = 0) => {
  if (out.full()) return
  const tile = FACE_TILES[id * 6 + f]
  const u0 = tileU(tile) + INSET
  const u1 = tileU(tile) + TILE - INSET
  // low boxes: side textures show their bottom rows (cropped, not squashed)
  const v0 = tileV(tile) + INSET + (cropTop && f !== 2 && f !== 3 ? (16 - yTop) * 16 : 0)
  const v1 = tileV(tile) + TILE - INSET
  const shade = FACE_SHADE[f]
  const corners = FACE_CORNERS[f]
  const bx = lx * 16
  const by = y * 16
  const bz = lz * 16
  for (let k = 0; k < 4; k++) {
    const c = corners[k]
    const a = AO_CURVE[occ[k]] * shade
    let px = c[0] * 16
    let pz = c[2] * 16
    // cactus: sides pulled in by 1/16
    if (inset) {
      if (f === 0) px = 16 - inset
      else if (f === 1) px = inset
      else if (f === 4) pz = 16 - inset
      else if (f === 5) pz = inset
    }
    out.vertex(
      bx + px,
      by + (c[1] ? yTop : 0),
      bz + pz,
      k === 0 || k === 3 ? u0 : u1,
      k >= 2 ? v0 : v1,
      tint[0] * a,
      tint[1] * a,
      tint[2] * a,
      vSky[k],
      vBlk[k],
      0,
      0,
      kind
    )
  }
  out.quad(occ[0] + occ[2] > occ[1] + occ[3])
}

const emitCube = (id: number, ri: number, lx: number, y: number, lz: number, cells: number) => {
  const cull = CULL_SAME[id]
  for (let f = 0; f < 6; f++) {
    const n = cellAt(ri + FRONT[f], cells)
    if (OPAQUE[n]) continue
    if (cull && n === id) continue
    if (far) flatCorners(f, ri, cells)
    else sampleCorners(f, ri, cells, true)
    // a block giving the strongest light (lamps, glimmer lamps, jack o'lanterns) glows: its own faces at
    // full block light, no corner shading (furnaces, 13, keep the light around them)
    if (LIGHT_EMIT[id] >= 15) for (let k = 0; k < 4; k++) {
      vBlk[k] = 255
      occ[k] = 0
    }
    const tint = tintFor(id, f, lx, lz, tintTmp)
    // even light and AO on all four corners: merged later (greedy); otherwise drawn now
    if (occ[0] === occ[1] && occ[0] === occ[2] && occ[0] === occ[3] && vSky[0] === vSky[1] && vSky[0] === vSky[2] && vSky[0] === vSky[3] && vBlk[0] === vBlk[1] && vBlk[0] === vBlk[2] && vBlk[0] === vBlk[3]) {
      const g = f * GVOL + y * 256 + lz * 16 + lx
      gKey[g] = ((id + 1) & 0x1fff) | (vSky[0] << 13) | (vBlk[0] << 21) | (occ[0] << 29)
      gTint[g] = far
        ? (Math.min(255, Math.round(tint[0] / 6) * 6) << 16) | (Math.min(255, Math.round(tint[1] / 6) * 6) << 8) | Math.min(255, Math.round(tint[2] / 6) * 6)
        : (Math.round(tint[0]) << 16) | (Math.round(tint[1]) << 8) | Math.round(tint[2])
      continue
    }
    emitFace(opaqueOut, id, f, lx, y, lz, tint)
  }
}

// ------------------------------------------------------------ greedy meshing

/** per face direction and chunk cell: the face's key (block, light, AO; 0 = none) and its tint */
const GVOL = CHUNK * CHUNK * HEIGHT
const gKey = new Int32Array(6 * GVOL)
const gTint = new Int32Array(6 * GVOL)
/** the face's normal axis (0 x, 1 y, 2 z) and its two in-plane axes */
const G_AXES: [number, number, number][] = [[0, 2, 1], [0, 2, 1], [1, 0, 2], [1, 0, 2], [2, 0, 1], [2, 0, 1]]
const gCell = [0, 0, 0]
const gIndex = (c: number[]) => c[1] * 256 + c[2] * 16 + c[0]
const gPos = [0, 0, 0]
/** the tallest merged quad (vertical cliff faces) */
const G_MAX_SPAN = 64

const emitGreedy = (yMin: number, yMax: number) => {
  for (let f = 0; f < 6; f++) {
    const [n, a, b] = G_AXES[f]
    const lo = [0, yMin, 0]
    const hi = [CHUNK - 1, yMax, CHUNK - 1]
    const base = f * GVOL
    const shade = FACE_SHADE[f]
    const corners = FACE_CORNERS[f]
    // texture u runs where corners 0 and 1 differ, v where corners 1 and 2 differ
    const uAxis = corners[0][0] !== corners[1][0] ? 0 : corners[0][1] !== corners[1][1] ? 1 : 2
    const vAxis = corners[1][0] !== corners[2][0] ? 0 : corners[1][1] !== corners[2][1] ? 1 : 2
    for (let s = lo[n]; s <= hi[n]; s++) {
      gCell[n] = s
      for (let j = lo[b]; j <= hi[b]; j++)
        for (let i = lo[a]; i <= hi[a]; i++) {
          gCell[a] = i
          gCell[b] = j
          const g0 = base + gIndex(gCell)
          const key = gKey[g0]
          if (!key) continue
          const tint = gTint[g0]
          // as wide as the same face goes, then as tall as whole rows match
          let w = 1
          for (; i + w <= hi[a]; w++) {
            if (a === 1 && (i + w) % 16 === 0) break
            gCell[a] = i + w
            const g = base + gIndex(gCell)
            if (gKey[g] !== key || gTint[g] !== tint) break
          }
          let h = 1
          for (; j + h <= hi[b] && h < G_MAX_SPAN; h++) {
            if (b === 1 && (j + h) % 16 === 0) break
            gCell[b] = j + h
            let row = true
            for (let k = 0; k < w && row; k++) {
              gCell[a] = i + k
              const g = base + gIndex(gCell)
              row = gKey[g] === key && gTint[g] === tint
            }
            if (!row) break
          }
          for (let dj = 0; dj < h; dj++)
            for (let di = 0; di < w; di++) {
              gCell[a] = i + di
              gCell[b] = j + dj
              gKey[base + gIndex(gCell)] = 0
            }
          gCell[a] = i
          gCell[b] = j
          const id = (key & 0x1fff) - 1
          const water = id === B.water
          const out = water ? waterOut : opaqueOut
          if (out.full()) continue
          const sky = (key >>> 13) & 0xff
          const blk = (key >>> 21) & 0xff
          const ao = AO_CURVE[(key >>> 29) & 3] * shade
          const tile = FACE_TILES[id * 6 + f]
          const u0 = tileU(tile) + INSET
          const v0 = tileV(tile) + INSET
          const r = ((tint >> 16) & 0xff) * ao
          const gg = ((tint >> 8) & 0xff) * ao
          const bb = (tint & 0xff) * ao
          const ext = [0, 0, 0]
          ext[a] = w
          ext[b] = h
          for (let k = 0; k < 4; k++) {
            const c = corners[k]
            for (let ax = 0; ax < 3; ax++) gPos[ax] = ax === n ? (s + c[ax]) * 16 - (water ? 2 : 0) : (gCell[ax] + c[ax] * ext[ax]) * 16
            out.vertex(gPos[0], gPos[1], gPos[2], u0, v0, r, gg, bb, sky, blk, k === 0 || k === 3 ? 0 : ext[uAxis], k >= 2 ? 0 : ext[vAxis])
          }
          out.quad(false)
        }
    }
  }
}

const emitCactus = (id: number, ri: number, lx: number, y: number, lz: number, cells: number) => {
  for (let f = 0; f < 6; f++) {
    if (f === 2 || f === 3) {
      const n = cellAt(ri + FRONT[f], cells)
      if (OPAQUE[n] || n === id) continue
    }
    sampleCorners(f, ri, cells, false)
    emitFace(opaqueOut, id, f, lx, y, lz, WHITE, 16, f === 2 || f === 3 ? 0 : 1)
  }
}

// low box (beds): sides cropped to its height; faces against an opaque block or a box of the same
// height (the other half of the bed) are hidden
const emitLow = (id: number, ri: number, lx: number, y: number, lz: number, cells: number) => {
  const h = LOW_HEIGHT[id]
  for (let f = 0; f < 6; f++) {
    if (f !== 2) {
      const n = cellAt(ri + FRONT[f], cells)
      if (OPAQUE[n] || (f !== 3 && RENDER[n] === RENDER_LOW && LOW_HEIGHT[n] === h)) continue
    }
    sampleCorners(f, ri, cells, f !== 2)
    // the top sits inside the block: light it from the block itself
    if (f === 2) {
      const sk = Math.round(sky[ri] * 17)
      const bl = Math.round(blk[ri] * 17)
      for (let k = 0; k < 4; k++) {
        vSky[k] = Math.max(vSky[k], sk)
        vBlk[k] = Math.max(vBlk[k], bl)
      }
    }
    emitFace(opaqueOut, id, f, lx, y, lz, WHITE, h, 0, true)
  }
}

// ------------------------------------------------------------ shaped blocks (stairs, slabs, walls, fences, panes, gates, doors...)

const shapeBuf: number[] = []
let shapeCells = 0
/** block at chunk-local (x, y, z) from the region (for fence / wall / pane connections) */
const regionGet = (x: number, y: number, z: number) => {
  if (x < -APRON || x >= CHUNK + APRON || z < -APRON || z >= CHUNK + APRON) return B.air
  return cellAt(y * LAYER + (z + APRON) * RX + (x + APRON), shapeCells)
}
/**
 * Every box of the shape (sim/shapes.ts) with its faces' textures cropped to the box. A face on the
 * cell's edge is hidden behind an opaque neighbour; light from the cell (edge faces: the brighter of
 * the cell and the neighbour). The material is double sided, so the winding does not matter.
 */
const emitShape = (id: number, ri: number, lx: number, y: number, lz: number, cells: number) => {
  shapeCells = cells
  shapeBuf.length = 0
  shapeBoxes(id, lx, y, lz, regionGet, false, shapeBuf)
  const bx = lx * 16
  const by = y * 16
  const bz = lz * 16
  const cs = sky[ri]
  const cb = blk[ri]
  // things of several materials (beds): a texture per box
  const boxTiles = BOX_TILES[id]
  for (let k = 0; k < shapeBuf.length; k += 6) {
    const x0 = shapeBuf[k]
    const y0 = shapeBuf[k + 1]
    const z0 = shapeBuf[k + 2]
    const x1 = shapeBuf[k + 3]
    const y1 = shapeBuf[k + 4]
    const z1 = shapeBuf[k + 5]
    for (let f = 0; f < 6; f++) {
      const onEdge = f === 0 ? x1 >= 16 : f === 1 ? x0 <= 0 : f === 2 ? y1 >= 16 : f === 3 ? y0 <= 0 : f === 4 ? z1 >= 16 : z0 <= 0
      let s = cs
      let l = cb
      if (onEdge) {
        const n = ri + FRONT[f]
        if (OPAQUE[cellAt(n, cells)]) continue
        s = Math.max(s, skyAt(n, cells))
        l = Math.max(l, blkAt(n, cells))
      }
      if (opaqueOut.full()) return
      const tile = boxTiles ? boxTiles[k / 6] : FACE_TILES[id * 6 + f]
      const tu = tileU(tile)
      const tv = tileV(tile)
      const tint = tintFor(id, f, lx, lz, tintTmp)
      const shade = FACE_SHADE[f]
      const r = tint[0] * shade
      const g = tint[1] * shade
      const b = tint[2] * shade
      const sl = Math.round(s * 17)
      const bl = Math.round(l * 17)
      const corners = FACE_CORNERS[f]
      for (let c = 0; c < 4; c++) {
        const [cx, cy, cz] = corners[c]
        const px = cx ? x1 : x0
        const py = cy ? y1 : y0
        const pz = cz ? z1 : z0
        // texture axes per face (see FACE_CORNERS: corners seen from outside)
        const u = f === 0 ? 16 - pz : f === 1 ? pz : f === 2 || f === 4 ? px : 16 - px
        const v = f === 2 || f === 3 ? pz : 16 - py
        const uu = Math.min(TILE - INSET, Math.max(INSET, u * 16))
        const vv = Math.min(TILE - INSET, Math.max(INSET, v * 16))
        opaqueOut.vertex(bx + px, by + py, bz + pz, tu + uu, tv + vv, r, g, b, sl, bl)
      }
      opaqueOut.quad(false)
    }
  }
  // a pot's plant, a campfire's flames: two crossed planes inside the cell (the texture squeezed in)
  const ct = CROSS_TILE[id]
  if (ct >= 0) {
    const inset = CROSS_BOX[id * 3]
    const y0 = by + CROSS_BOX[id * 3 + 1]
    const y1 = by + CROSS_BOX[id * 3 + 2]
    const u0 = tileU(ct) + INSET
    const u1 = tileU(ct) + TILE - INSET
    const v0 = tileV(ct) + INSET
    const v1 = tileV(ct) + TILE - INSET
    const sl = Math.round(cs * 17)
    const bl = Math.round(cb * 17)
    const a = inset
    const e = 16 - inset
    for (let k = 0; k < 2; k++) {
      if (opaqueOut.full()) return
      const za = k === 0 ? a : e
      const zb = k === 0 ? e : a
      opaqueOut.vertex(bx + a, y0, bz + za, u0, v1, 230, 230, 230, sl, bl)
      opaqueOut.vertex(bx + e, y0, bz + zb, u1, v1, 230, 230, 230, sl, bl)
      opaqueOut.vertex(bx + e, y1, bz + zb, u1, v0, 230, 230, 230, sl, bl)
      opaqueOut.vertex(bx + a, y1, bz + za, u0, v0, 230, 230, 230, sl, bl)
      opaqueOut.quad(false)
    }
  }
}

// plants (X of two planes) and crops (# of four planes), lit by their own cell; the material is double sided
const PLANT_PLANES: number[][] = [
  // x0, z0, x1, z1 in 1/16
  [0.7, 0.7, 15.3, 15.3],
  [0.7, 15.3, 15.3, 0.7]
]
const CROP_PLANES: number[][] = [
  [4, 0, 4, 16],
  [12, 0, 12, 16],
  [0, 4, 16, 4],
  [0, 12, 16, 12]
]
const emitPlant = (id: number, ri: number, lx: number, y: number, lz: number, crop: boolean) => {
  const tile = FACE_TILES[id * 6]
  const u0 = tileU(tile) + INSET
  const u1 = tileU(tile) + TILE - INSET
  const v0 = tileV(tile) + INSET
  const v1 = tileV(tile) + TILE - INSET
  const s = Math.round(sky[ri] * 17)
  const l = Math.round(blk[ri] * 17)
  const tint = tintFor(id, 0, lx, lz, tintTmp)
  const c0 = tint[0] * 0.9
  const c1 = tint[1] * 0.9
  const c2 = tint[2] * 0.9
  const bx = lx * 16
  const by = y * 16
  const bz = lz * 16
  for (const [x0, z0, x1, z1] of crop ? CROP_PLANES : PLANT_PLANES) {
    if (opaqueOut.full()) return
    opaqueOut.vertex(bx + x0, by, bz + z0, u0, v1, c0, c1, c2, s, l, 0, 0, 1)
    opaqueOut.vertex(bx + x1, by, bz + z1, u1, v1, c0, c1, c2, s, l, 0, 0, 1)
    opaqueOut.vertex(bx + x1, by + 16, bz + z1, u1, v0, c0, c1, c2, s, l, 0, 0, 1)
    opaqueOut.vertex(bx + x0, by + 16, bz + z0, u0, v0, c0, c1, c2, s, l, 0, 0, 1)
    opaqueOut.quad(false)
  }
}

const emitLiquid = (id: number, ri: number, lx: number, y: number, lz: number, cells: number) => {
  const water = isWater(id)
  const out = water ? waterOut : opaqueOut
  // water or lava: sources 14 px, flowing lower by level, full under more of the same (sim/water.ts)
  const kind = LIQUID[id]
  const yTop = liquidTop(id, LIQUID[cellAt(ri + LAYER, cells)] === kind)
  for (let f = 0; f < 6; f++) {
    const n = cellAt(ri + FRONT[f], cells)
    if (OPAQUE[n]) continue
    if (LIQUID[n] === kind) {
      // against the same liquid: no face, except a side above a lower neighbour's surface
      if (f === 2 || f === 3) continue
      if (liquidTop(n, LIQUID[cellAt(ri + FRONT[f] + LAYER, cells)] === kind) >= yTop) continue
    }
    if (far) flatCorners(f, ri, cells)
    else sampleCorners(f, ri, cells, false)
    const tint = tintFor(id, f, lx, lz, tintTmp)
    // the surface of still water (2 px under the block top), even light: merged later (greedy) - a sea
    // was 2 triangles a block
    if (id === B.water && f === 2 && vSky[0] === vSky[1] && vSky[0] === vSky[2] && vSky[0] === vSky[3] && vBlk[0] === vBlk[1] && vBlk[0] === vBlk[2] && vBlk[0] === vBlk[3]) {
      const g = f * GVOL + y * 256 + lz * 16 + lx
      gKey[g] = ((id + 1) & 0x1fff) | (vSky[0] << 13) | (vBlk[0] << 21)
      gTint[g] = (Math.round(tint[0]) << 16) | (Math.round(tint[1]) << 8) | Math.round(tint[2])
      continue
    }
    emitFace(out, id, f, lx, y, lz, tint, yTop)
  }
}

// torch: a 2 x 10 x 2 px stick in the middle of the cell, lit by its own light. A wall torch stands
// with its foot against the wall (raised 3.5 px) and leans out: its top 4 px further from the wall.
/**
 * Mushrooms in 3D: a stem and a two-step cap (boxes in 1/16 block). Sides and the stem take their
 * pixels from the sprite (the stem's and the cap's rows: `uv` in sprite pixels), the cap tops from
 * the block's top tile (toadstool_cap...), the cap's underside from the pale stem. 8 or 9 quads a
 * mushroom instead of 2; they are rare.
 */
type Box = { box: number[]; uv: number[]; top: boolean; bottom: boolean }
type Mushroom = Box[]
const MUSHROOMS: (Mushroom | undefined)[] = []
MUSHROOMS[B.toadstool] = [
  { box: [7, 0, 7, 9, 8, 9], uv: [7, 9, 9, 16], top: false, bottom: false },
  { box: [4, 8, 4, 12, 11, 12], uv: [4, 6, 12, 9], top: true, bottom: true },
  { box: [5, 11, 5, 11, 12, 11], uv: [5, 6, 11, 7], top: true, bottom: false }
]
MUSHROOMS[B.button_mushroom] = [
  { box: [7, 0, 7, 9, 5, 9], uv: [7, 11, 9, 16], top: false, bottom: false },
  { box: [5, 5, 5, 11, 7, 11], uv: [5, 9, 11, 11], top: true, bottom: true },
  { box: [6, 7, 6, 10, 8, 10], uv: [6, 9, 10, 10], top: true, bottom: false }
]
const emitMushroom = (model: Mushroom, id: number, ri: number, lx: number, y: number, lz: number) => {
  const side = FACE_TILES[id * 6]
  const capTop = FACE_TILES[id * 6 + 2]
  const s = Math.round(sky[ri] * 17)
  const l = Math.round(blk[ri] * 17)
  const bx = lx * 16
  const by = y * 16
  const bz = lz * 16
  const stem = model[0].uv
  for (const part of model) {
    const [x0, y0, z0, x1, y1, z1] = part.box
    for (let f = 0; f < 6; f++) {
      if ((f === 2 && !part.top) || (f === 3 && !part.bottom)) continue
      if (opaqueOut.full()) return
      // texture rect (texels in the tile): the cap top's own tile, the underside from the stem, sides from the sprite
      let tile = side
      let u0: number, v0: number, u1: number, v1: number
      if (f === 2) {
        tile = capTop
        u0 = x0
        u1 = x1
        v0 = z0
        v1 = z1
      } else if (f === 3) {
        u0 = stem[0]
        u1 = stem[2]
        v0 = stem[1] + 1
        v1 = stem[1] + 3
      } else {
        u0 = part.uv[0]
        v0 = part.uv[1]
        u1 = part.uv[2]
        v1 = part.uv[3]
      }
      const tu = tileU(tile)
      const tv = tileV(tile)
      const c255 = 255 * FACE_SHADE[f]
      const corners = FACE_CORNERS[f]
      for (let k = 0; k < 4; k++) {
        const c = corners[k]
        const uu = tu + Math.min(TILE - INSET, Math.max(INSET, (k === 0 || k === 3 ? u0 : u1) * 16))
        const vv = tv + Math.min(TILE - INSET, Math.max(INSET, (k >= 2 ? v0 : v1) * 16))
        opaqueOut.vertex(bx + (c[0] ? x1 : x0), by + (c[1] ? y1 : y0), bz + (c[2] ? z1 : z0), uu, vv, c255, c255, c255, s, l)
      }
      opaqueOut.quad(false)
    }
  }
}

/**
 * Flowers in 3D (MEDIUM / HIGH): each one a few boxes (1/16 block) after its picture: a stem, a leaf
 * blade, petals or bells. Colours come from the 'flower_parts' swatch tile (the block's bottom
 * face, textures.ts): `side` / `top` are swatch numbers. Bottoms are left out (the ground or the
 * part above hides them) unless `under`. Plant vertices (kind 1): past the plant distance they
 * shrink away like the flat ones. 14-30 quads a flower instead of 2; only near the player (worker.ts FLOWER_NEAR).
 */
type Part = { box: number[]; side: number; top?: number; noTop?: boolean; under?: boolean }
const S = { stem: 0, leaf: 1, red: 2, redDark: 3, orange: 4, orangeDark: 5, yellow: 6, pink: 7, blue: 8, purple: 9, white: 10, gold: 11, fox: 12, clover: 13, lavStem: 14, foxDark: 15 }
const stemPart = (h: number, x = 7.5, z = 7.5): Part => ({ box: [x, 0, z, x + 1, h, z + 1], side: S.stem, noTop: true })
const leafPart = (y: number): Part => ({ box: [5, y, 7.5, 11, y + 0.8, 8.5], side: S.leaf })
const FLOWER_MODELS: (Part[] | undefined)[] = []
FLOWER_MODELS[B.rose] = [
  stemPart(8),
  leafPart(3),
  { box: [6, 8, 6, 10, 11.5, 10], side: S.red, top: S.redDark, under: true },
  { box: [7, 11.5, 7, 9, 12.5, 9], side: S.red, top: S.redDark }
]
FLOWER_MODELS[B.rose + 1] = [
  stemPart(7),
  leafPart(3.5),
  // a round-ish head: two crossed layers and the dark middle
  { box: [5, 7, 6.5, 11, 9, 9.5], side: S.orange, under: true },
  { box: [6.5, 7, 5, 9.5, 9, 11], side: S.orange, under: true },
  { box: [6.75, 9, 6.75, 9.25, 9.8, 9.25], side: S.orangeDark }
]
FLOWER_MODELS[B.rose + 2] = [
  stemPart(8),
  stemPart(6, 10, 9),
  { box: [6, 8, 6, 9.5, 9.5, 9.5], side: S.yellow, under: true },
  { box: [9.25, 6, 8.25, 11.75, 7.2, 10.75], side: S.yellow, under: true }
]
FLOWER_MODELS[B.rose + 3] = [
  { box: [4, 0, 4, 7, 0.8, 7], side: S.clover },
  { box: [9, 0, 9.5, 12, 0.8, 12.5], side: S.clover },
  { box: [8.5, 0, 3.5, 11, 0.8, 6], side: S.clover },
  stemPart(6),
  { box: [6.5, 6, 6.5, 9.5, 8.8, 9.5], side: S.pink, under: true }
]
FLOWER_MODELS[B.rose + 4] = [
  stemPart(9, 6.5),
  { box: [6.5, 9, 7.5, 13, 10, 8.5], side: S.stem, under: true },
  { box: [8.5, 7, 7.25, 10, 9, 8.75], side: S.blue, noTop: true, under: true },
  { box: [11.5, 6.5, 7.25, 13, 9, 8.75], side: S.blue, noTop: true, under: true }
]
FLOWER_MODELS[B.rose + 5] = ([
  [5, 6, 11],
  [8, 9, 13],
  [10.5, 6.5, 10]
] as const).flatMap(([x, z, top]): Part[] => [
  { box: [x, 0, z, x + 1, top - 6, z + 1], side: S.lavStem, noTop: true },
  { box: [x - 0.5, top - 6, z - 0.5, x + 1.5, top, z + 1.5], side: S.purple, under: true }
])
FLOWER_MODELS[B.rose + 6] = [
  stemPart(7),
  leafPart(3),
  { box: [4.5, 7, 6.75, 11.5, 7.8, 9.25], side: S.white, under: true },
  { box: [6.75, 7, 4.5, 9.25, 7.8, 11.5], side: S.white, under: true },
  { box: [6.75, 7.8, 6.75, 9.25, 8.4, 9.25], side: S.gold }
]
FLOWER_MODELS[B.rose + 7] = [
  stemPart(14),
  leafPart(2.5),
  { box: [8.5, 10, 7, 10.5, 12, 9], side: S.fox, under: true },
  { box: [5.5, 8, 7, 7.5, 10, 9], side: S.fox, under: true },
  { box: [8.5, 6, 7, 10.5, 8, 9], side: S.foxDark, under: true },
  { box: [7, 14, 7, 9, 15.5, 9], side: S.fox }
]
const emitFlower = (parts: Part[], id: number, ri: number, lx: number, y: number, lz: number) => {
  const tile = FACE_TILES[id * 6 + 3]
  const tu = tileU(tile)
  const tv = tileV(tile)
  const s = Math.round(sky[ri] * 17)
  const l = Math.round(blk[ri] * 17)
  const bx = lx * 16
  const by = y * 16
  const bz = lz * 16
  for (const part of parts) {
    const [x0, y0, z0, x1, y1, z1] = part.box
    for (let f = 0; f < 6; f++) {
      if ((f === 3 && !part.under) || (f === 2 && part.noTop)) continue
      if (opaqueOut.full()) return
      // the part's 4 x 4 px swatch (its pixel noise shows)
      const sw = f === 2 ? (part.top ?? part.side) : part.side
      const u0 = tu + ((sw & 3) * 4 + 0.25) * 16
      const v0 = tv + ((sw >> 2) * 4 + 0.25) * 16
      const c255 = 255 * FACE_SHADE[f]
      const corners = FACE_CORNERS[f]
      for (let k = 0; k < 4; k++) {
        const c = corners[k]
        opaqueOut.vertex(bx + (c[0] ? x1 : x0), by + (c[1] ? y1 : y0), bz + (c[2] ? z1 : z0), k === 0 || k === 3 ? u0 : u0 + 56, k >= 2 ? v0 : v0 + 56, c255, c255, c255, s, l, 0, 0, 1)
      }
      opaqueOut.quad(false)
    }
  }
}

const emitTorch = (id: number, ri: number, lx: number, y: number, lz: number) => {
  const wall = ATTACH[id]
  const wx = wall >= 0 ? DIRS[wall][0] : 0
  const wz = wall >= 0 ? DIRS[wall][1] : 0
  const lift = wall >= 0 ? 3.5 : 0
  const tile = FACE_TILES[id * 6]
  const tu = tileU(tile)
  const tv = tileV(tile)
  const s = Math.round(sky[ri] * 17)
  const l = Math.round(blk[ri] * 17)
  const bx = lx * 16
  const by = y * 16
  const bz = lz * 16
  for (let f = 0; f < 6; f++) {
    if (opaqueOut.full()) return
    const shade = FACE_SHADE[f]
    const corners = FACE_CORNERS[f]
    // uv sub-rect (texels): sides x 7..9 y 6..16, top y 6..8, bottom y 14..16
    const ty0 = f === 2 ? 6 : f === 3 ? 14 : 6
    const ty1 = f === 2 ? 8 : 16
    const u0 = tu + 7 * 16
    const u1 = tu + 9 * 16
    const v0 = tv + ty0 * 16
    const v1 = tv + ty1 * 16
    const c255 = 255 * shade
    for (let k = 0; k < 4; k++) {
      const c = corners[k]
      // shift towards the wall: 6 px at the foot, 2 px at the top
      const shift = wall >= 0 ? (c[1] ? 2 : 6) : 0
      opaqueOut.vertex(bx + (c[0] ? 9 : 7) + wx * shift, by + (c[1] ? 10 : 0) + lift, bz + (c[2] ? 9 : 7) + wz * shift, k === 0 || k === 3 ? u0 : u1, k >= 2 ? v0 : v1, c255, c255, c255, s, l)
    }
    opaqueOut.quad(false)
  }
}
