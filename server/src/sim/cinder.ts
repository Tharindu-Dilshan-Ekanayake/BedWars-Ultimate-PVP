/**
 * The Cinderlands (content phase 9): a realm of caverns under a bedrock sky, its floor a sea of lava.
 * It lives in a far band of the same world (x from 393 216 on; the overworld never reaches it on
 * foot), so chunks, edits, saving, streaming and the creatures need nothing new: an Ember Gate maps
 * a position 8 : 1 between the two (toCinder / toWorld). Shared by the server, the browser and the
 * mesher worker.
 *
 * Three regions (2D noise): Ember Wastes (cinderstone, smoulder near the lava, glowcaps hanging from
 * the ceiling), Charwood (ember moss, giant charstalk fungi glowing with ember caps, sprouts) and Ash
 * Dunes (deep ember sand, basalt pillars). Sunquartz ore in the rock. Now and then a Cinder Keep: a
 * walled cinder brick court with corner towers, a firethorn garden and a chest (chests/cinder_keep).
 */
import { perlin } from './noise.ts'
import { B } from './blocks.ts'
import { CHUNK, HEIGHT } from './constants.ts'
import { hash3, hash32, rng } from './random.ts'
import { KIND_CODE, shapeVariant } from './shapes.ts'

/** the first x of the Cinderlands band (chunk 24 576) */
export const CINDER_MIN_X = 393_216
/** where the overworld's origin lands in the Cinderlands */
export const CINDER_X0 = 400_000
/** the lava sea's surface */
export const CINDER_LAVA = 31
/** cinderinum lies at this height or below, in about this share of the buried rock (a few per chunk) */
const CINDER_DEEP = 40
const CINDERINUM_ODDS = 0.00035

export const isCinder = (x: number) => x >= CINDER_MIN_X
export const isCinderChunk = (cx: number) => cx * CHUNK >= CINDER_MIN_X
/** an overworld position in the Cinderlands (1 : 8) */
export const toCinder = (x: number, z: number): [number, number] => [CINDER_X0 + Math.floor(x / 8), Math.floor(z / 8)]
/** a Cinderlands position in the overworld (8 : 1) */
export const toWorld = (x: number, z: number): [number, number] => [(x - CINDER_X0) * 8 + 4, z * 8 + 4]

export type CinderRegion = 0 | 1 | 2
export const CINDER_REGION_NAMES = ['cinder_wastes', 'charwood', 'ash_dunes'] as const

/** a seed's noise offsets for the realm */
const offsets = (seed: number) => {
  const si = hash32(Math.floor(seed * 4294967296)) | 0
  const o = new Float64Array(8)
  for (let i = 0; i < 8; i++) o[i] = (hash32(si + Math.imul(i + 101, 0x9e3779b9)) / 4294967296) * 256 + 0.29
  return { si, o }
}
let cachedSeed = NaN
let cached = offsets(0)
const ctx = (seed: number) => {
  if (seed !== cachedSeed) {
    cachedSeed = seed
    cached = offsets(seed)
  }
  return cached
}

/** the region at (x, z) */
export const cinderRegion = (seed: number, x: number, z: number): CinderRegion => {
  const { o } = ctx(seed)
  const a = perlin(x / 140, z / 140, o[0])
  const b = perlin(x / 110 + 40, z / 110, o[1])
  return a > 0.12 ? 1 : b > 0.15 ? 2 : 0
}

const index = (lx: number, y: number, lz: number) => (y << 8) | (lz << 4) | lx
const GRID = 4
const GY = HEIGHT / GRID + 1
/** cavern density on a 4-block grid, interpolated (scratch: no allocation per chunk) */
const field = new Float32Array(5 * GY * 5)

/** is (x, y, z) rock? large caverns in the middle heights, solid towards the floor and the sky */
const threshold = (y: number) => 0.18 - 0.9 * Math.max(0, (34 - y) / 22) - 1.1 * Math.max(0, (y - 98) / 22)
const THRESHOLD = Float32Array.from({ length: HEIGHT }, (_, y) => threshold(y))
const column = new Float32Array(GY + 1)

/** generate a Cinderlands chunk */
export const generateCinder = (seed: number, cx: number, cz: number, out: Uint16Array) => {
  const { si, o } = ctx(seed)
  out.fill(B.air)
  const ox = cx * CHUNK
  const oz = cz * CHUNK
  for (let gx = 0; gx <= 4; gx++)
    for (let gz = 0; gz <= 4; gz++)
      for (let gy = 0; gy < GY; gy++) {
        const x = ox + gx * GRID
        const z = oz + gz * GRID
        const y = gy * GRID
        field[(gx * 5 + gz) * GY + gy] = perlin(x / 46 + o[2], y / 28, z / 46) + 0.35 * perlin(x / 15, y / 11 + o[3], z / 15)
      }
  const r = rng(hash3(si, cx, cz, 9100))
  for (let lx = 0; lx < CHUNK; lx++)
    for (let lz = 0; lz < CHUNK; lz++) {
      const gx = lx >> 2
      const gz = lz >> 2
      const fx = (lx & 3) / GRID
      const fz = (lz & 3) / GRID
      // this column's density at each grid height (bilinear between the 4 grid columns around it)
      const a0 = (gx * 5 + gz) * GY
      const a1 = ((gx + 1) * 5 + gz) * GY
      const b0 = (gx * 5 + gz + 1) * GY
      const b1 = ((gx + 1) * 5 + gz + 1) * GY
      for (let gy = 0; gy < GY; gy++) {
        const p = field[a0 + gy] + (field[a1 + gy] - field[a0 + gy]) * fx
        const q = field[b0 + gy] + (field[b1 + gy] - field[b0 + gy]) * fx
        column[gy] = p + (q - p) * fz
      }
      for (let y = 0; y < HEIGHT; y++) {
        let id: number
        if (y === 0 || y === HEIGHT - 1) id = B.bedrock
        else if ((y <= 3 && r() < 0.75 - y * 0.22) || (y >= HEIGHT - 4 && r() < 0.75 - (HEIGHT - 1 - y) * 0.22)) id = B.bedrock
        else {
          const gy = y >> 2
          const n = column[gy] + (column[gy + 1] - column[gy]) * ((y & 3) / GRID)
          id = n > THRESHOLD[y] ? B.cinderstone : y <= CINDER_LAVA ? B.lava : B.air
        }
        out[index(lx, y, lz)] = id
      }
    }
  decorate(out, seed, cx, cz)
  for (const k of keepsNear(seed, cx, cz)) buildKeep(out, cx, cz, k)
  return out
}

/** surfaces by region, ores, glowcaps, plants and fungi (each chunk's own random stream) */
const decorate = (out: Uint16Array, seed: number, cx: number, cz: number) => {
  const { si, o } = ctx(seed)
  const r = rng(hash3(si, cx, cz, 9200))
  const ox = cx * CHUNK
  const oz = cz * CHUNK
  for (let lx = 0; lx < CHUNK; lx++)
    for (let lz = 0; lz < CHUNK; lz++) {
      const x = ox + lx
      const z = oz + lz
      const region = cinderRegion(seed, x, z)
      const sandy = perlin(x / 9, z / 9, o[4]) > 0.3
      for (let y = 2; y < HEIGHT - 2; y++) {
        const i = index(lx, y, lz)
        if (out[i] !== B.cinderstone) continue
        const above = out[index(lx, y + 1, lz)]
        const below = out[index(lx, y - 1, lz)]
        const roll = r()
        if (above === B.air) {
          // a floor
          if (region === 1) out[i] = B.ember_moss
          else if (region === 2 || sandy) {
            out[i] = B.ember_sand
            if (out[index(lx, y - 1, lz)] === B.cinderstone) out[index(lx, y - 1, lz)] = B.ember_sand
          }
          if (y <= CINDER_LAVA + 2 && roll < 0.25) out[i] = B.smoulder_block
          // plants on top
          if (y + 1 < HEIGHT - 2) {
            const p = r()
            if (region === 1 && p < 0.12) out[index(lx, y + 1, lz)] = B.ember_sprout
            else if (region === 0 && p < 0.015) out[index(lx, y + 1, lz)] = B.ember_sprout
          }
        } else if (below === B.air && region !== 2 && roll < (region === 0 ? 0.05 : 0.02)) {
          // a glowcap cluster hangs from the ceiling
          const len = 1 + Math.floor(r() * 3)
          for (let k = 0; k <= len && y - k > CINDER_LAVA + 2; k++) {
            const j = index(lx, y - k, lz)
            if (k > 0 && out[j] !== B.air) break
            out[j] = B.glowcap
          }
        } else if (roll < 0.012) out[i] = B.sunquartz_ore
        // players' asks (2026-12): cinderinum, now and then deep in the rock (its own hash: the chunk's
        // random stream above stays as it was, so the land players have seen stays as it was)
        else if (y <= CINDER_DEEP && (hash3(si, x * 131 + y, z, 9210) >>> 0) / 4294967296 < CINDERINUM_ODDS) out[i] = B.cinderinum_ore
      }
    }
  // charwood fungi and ash dune pillars
  const tries = 6
  for (let t = 0; t < tries; t++) {
    const lx = 2 + Math.floor(r() * 12)
    const lz = 2 + Math.floor(r() * 12)
    const region = cinderRegion(seed, ox + lx, oz + lz)
    if (region === 0) continue
    // the highest floor at this column under 100
    for (let y = 98; y > CINDER_LAVA + 2; y--) {
      const g = out[index(lx, y, lz)]
      if ((region === 1 && g === B.ember_moss) || (region === 2 && g === B.ember_sand)) {
        if (out[index(lx, y + 1, lz)] !== B.air && out[index(lx, y + 1, lz)] !== B.ember_sprout) break
        if (region === 1) fungus(out, lx, y + 1, lz, 4 + Math.floor(r() * 4))
        else if (t < 2) pillar(out, lx, y + 1, lz)
        break
      }
    }
  }
}

/** a charstalk: a stem, a glowing cap a little wider than its top */
const fungus = (out: Uint16Array, lx: number, y0: number, lz: number, h: number) => {
  if (y0 + h + 2 >= HEIGHT - 2) return
  for (let k = 0; k < h; k++) {
    const i = index(lx, y0 + k, lz)
    if (out[i] !== B.air && out[i] !== B.ember_sprout) return
    out[i] = B.charstalk_stem
  }
  const top = y0 + h
  for (let dy = 0; dy <= 1; dy++) {
    const rad = dy === 0 ? 2 : 1
    for (let dx = -rad; dx <= rad; dx++)
      for (let dz = -rad; dz <= rad; dz++) {
        if (rad === 2 && Math.abs(dx) === 2 && Math.abs(dz) === 2) continue
        const x = lx + dx
        const z = lz + dz
        if (x < 0 || x >= CHUNK || z < 0 || z >= CHUNK) continue
        const i = index(x, top + dy, z)
        if (out[i] === B.air) out[i] = B.ember_cap
      }
  }
  // the cap's rim hangs down a little
  for (const [dx, dz] of [[2, 0], [-2, 0], [0, 2], [0, -2]]) {
    const x = lx + dx
    const z = lz + dz
    if (x >= 0 && x < CHUNK && z >= 0 && z < CHUNK && out[index(x, top - 1, z)] === B.air) out[index(x, top - 1, z)] = B.ember_cap
  }
}

/** a basalt pillar up to the rock above */
const pillar = (out: Uint16Array, lx: number, y0: number, lz: number) => {
  for (let y = y0; y < HEIGHT - 2; y++) {
    const i = index(lx, y, lz)
    if (out[i] !== B.air) break
    out[i] = B.basalt
  }
}

// ------------------------------------------------------------ Cinder Keeps

export type Keep = { x: number; z: number; seed: number }
const keepCache = new Map<string, Keep[]>()

/** the keep whose court is in chunk (cx, cz), if any (it stays inside its chunk) */
export const chunkKeeps = (seed: number, cx: number, cz: number): Keep[] => {
  const key = `${seed}:${cx}:${cz}`
  const hit = keepCache.get(key)
  if (hit) return hit
  const { si } = ctx(seed)
  const r = rng(hash3(si, cx, cz, 9300))
  const found: Keep[] = []
  if (r() < 0.05) {
    found.push({ x: cx * CHUNK + 8, z: cz * CHUNK + 8, seed: Math.floor(r() * 4294967296) >>> 0 })
  }
  if (keepCache.size > 1024) keepCache.clear()
  keepCache.set(key, found)
  return found
}
const keepsNear = (seed: number, cx: number, cz: number) => chunkKeeps(seed, cx, cz)

const KEEP_R = 5
/** the keep's chest (x, z; it stands on the court floor) */
export const keepChest = (k: Keep) => ({ x: k.x + 3, z: k.z - 3 })

/** build a keep into the chunk (it lies wholly inside its own chunk) */
const buildKeep = (out: Uint16Array, cx: number, cz: number, keep: Keep) => {
  const ox = cx * CHUNK
  const oz = cz * CHUNK
  // on the highest cavern floor under 84 at the court's middle (none: no keep here)
  let y0 = -1
  for (let y = 84; y > 38; y--) {
    const g = out[index(keep.x - ox, y, keep.z - oz)]
    if (g !== B.air && g !== B.lava && g !== B.ember_sprout && out[index(keep.x - ox, y + 1, keep.z - oz)] === B.air && out[index(keep.x - ox, y + 2, keep.z - oz)] === B.air) {
      y0 = y
      break
    }
  }
  if (y0 < 0) return
  const k = { ...keep, y: y0 }
  const r = rng(k.seed)
  const wall = shapeVariant('cinder_brick_wall', KIND_CODE.wall, 0, false)
  const put = (x: number, y: number, z: number, id: number) => {
    const lx = x - ox
    const lz = z - oz
    if (lx < 0 || lx >= CHUNK || lz < 0 || lz >= CHUNK || y < 1 || y >= HEIGHT - 1) return
    out[index(lx, y, lz)] = id
  }
  for (let dx = -KEEP_R; dx <= KEEP_R; dx++)
    for (let dz = -KEEP_R; dz <= KEEP_R; dz++) {
      const x = k.x + dx
      const z = k.z + dz
      // a solid foundation down to the rock, the court floor, open air inside
      for (let y = k.y - 1; y > k.y - 12; y--) {
        const lx = x - ox
        const lz = z - oz
        const cur = out[index(lx, y, lz)]
        if (cur === B.cinderstone || cur === B.ember_sand || cur === B.ember_moss || cur === B.bedrock) break
        put(x, y, z, B.cinder_bricks)
      }
      put(x, k.y, z, B.cinder_bricks)
      const edge = Math.abs(dx) === KEEP_R || Math.abs(dz) === KEEP_R
      const corner = Math.abs(dx) >= KEEP_R - 1 && Math.abs(dz) >= KEEP_R - 1
      for (let y = 1; y <= 7; y++) {
        let id: number = B.air
        if (corner && Math.abs(dx) === KEEP_R && Math.abs(dz) === KEEP_R) id = y <= 6 ? B.cinder_bricks : wall
        else if (edge && y <= 3) id = (dx === 0 || dz === 0) && y <= 2 ? B.air : y === 3 && r() < 0.35 ? (wall > 0 ? wall : B.cinder_bricks) : B.cinder_bricks
        put(x, k.y + y, z, id)
      }
    }
  // the firethorn garden: ember sand with ripe firethorn
  for (let dx = -3; dx <= -1; dx++)
    for (let dz = 1; dz <= 3; dz++) {
      put(k.x + dx, k.y, k.z + dz, B.ember_sand)
      put(k.x + dx, k.y + 1, k.z + dz, B.firethorn_0 + 2 + (r() < 0.6 ? 1 : 0))
    }
  // glowcaps on the towers, the chest
  for (const [dx, dz] of [[KEEP_R, KEEP_R], [-KEEP_R, KEEP_R], [KEEP_R, -KEEP_R], [-KEEP_R, -KEEP_R]]) put(k.x + dx, k.y + 7, k.z + dz, B.glowcap)
  const c = keepChest(k)
  put(c.x, k.y + 1, c.z, B.chest_n + 2)
}

/** the loot table of a Cinder Keep's chest at (x, y, z), or null */
export const cinderLootAt = (seed: number, x: number, y: number, z: number) => {
  const cx = Math.floor(x / CHUNK)
  const cz = Math.floor(z / CHUNK)
  for (const k of chunkKeeps(seed, cx, cz)) {
    const c = keepChest(k)
    // only a generated chest asks (a placed one is always an edit): x and z are enough
    if (c.x === x && c.z === z && y > 0) return 'chests/cinder_keep'
  }
  return null
}

/**
 * A safe place to stand in the Cinderlands near (x, z): two blocks of air over solid ground that is
 * not lava, searched outwards; `get` reads the world (generating as needed).
 */
export const findCinderSpot = (get: (x: number, y: number, z: number) => number, x0: number, z0: number, solid: (id: number) => boolean) => {
  for (let rad = 0; rad <= 48; rad += 3) {
    const steps = rad === 0 ? 1 : Math.ceil((2 * Math.PI * rad) / 3)
    for (let s = 0; s < steps; s++) {
      const a = (s / steps) * Math.PI * 2
      const x = Math.round(x0 + Math.cos(a) * rad)
      const z = Math.round(z0 + Math.sin(a) * rad)
      for (let y = 40; y < 100; y++) {
        const g = get(x, y - 1, z)
        if (solid(g) && g !== B.smoulder_block && get(x, y, z) === B.air && get(x, y + 1, z) === B.air && get(x, y + 2, z) === B.air) return { x, y, z }
      }
    }
  }
  return null
}
