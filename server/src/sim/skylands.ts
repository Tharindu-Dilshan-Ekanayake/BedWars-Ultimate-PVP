/**
 * The Skylands (players' asks, 2026-12): green islands floating in full daylight over a sea of
 * clouds. Like the Cinderlands and the Drift it lives in a far band of the same world (x below
 * -393 216; never reached on foot), so chunks, edits, saving and streaming need nothing new; a Sky
 * Gate takes players there and back. Shared by the server, the browser and the mesher worker.
 *
 *  - the first island (around SKY_X0, SKY_Z0): a skystone plaza in its middle; travellers arrive on
 *    its southern side.
 *  - outer islands (one per 40-block cell or none): grass over dirt over pale skystone that holds
 *    skymond; oaks and birches (some golden), skyblooms; now and then a shrine with a chest.
 *  - clouds: a broken layer far below the islands (soft to land on: client control) and a few high up.
 *
 * Everything here is new land in every generation version, so it may still change before players
 * come to know it; once released, keep it as it is (worlds remember only their edits).
 */
import { perlin } from './noise.ts'
import { B } from './content/ids.ts'
import { CHUNK, HEIGHT } from './constants.ts'
import { hash3, rng } from './random.ts'
import { WOODS } from './content/data/woods.ts'
import { buildTree } from './trees.ts'

/** the band's edge: everything west of it is the Skylands */
export const SKY_MAX_X = -393_216
export const SKY_X0 = -400_000
export const SKY_Z0 = 0
/** the first island's top */
export const SKY_TOP = 72
const MAIN_R = 34
const CELL = 40
/** the low cloud sea, and the few high clouds */
const CLOUD_Y = 40
const HIGH_CLOUD_Y = 104

export const isSky = (x: number) => x < SKY_MAX_X
export const isSkyChunk = (cx: number) => cx * CHUNK < SKY_MAX_X

const index = (lx: number, y: number, lz: number) => (y << 8) | (lz << 4) | lx
const seedInt = (seed: number) => Math.floor(seed * 4294967296) >>> 0
const OAK = WOODS.find(w => w.id === 'oak')!
const BIRCH = WOODS.find(w => w.id === 'birch')!
const GOLDEN_BIRCH = { ...BIRCH, leaves: B.golden_birch_leaves }

type Island = { x: number; z: number; y: number; r: number; shrine: boolean; seed: number }
const islandCache = new Map<string, Island | null>()
/** the outer island of a cell, or null (never near the first island, never over the band's edge) */
const cellIsland = (seed: number, gx: number, gz: number): Island | null => {
  const k = `${seed}:${gx}:${gz}`
  const hit = islandCache.get(k)
  if (hit !== undefined) return hit
  const r = rng(hash3(seedInt(seed), gx, gz, 9800))
  let isl: Island | null = null
  const x = gx * CELL + 10 + Math.floor(r() * (CELL - 20))
  const z = gz * CELL + 10 + Math.floor(r() * (CELL - 20))
  const rad = 6 + Math.floor(r() * 12)
  const y = 56 + Math.floor(r() * 32)
  const shrineRoll = r()
  const s = Math.floor(r() * 4294967296) >>> 0
  if (r() < 0.72 && Math.hypot(x - SKY_X0, z - SKY_Z0) > MAIN_R + 30 && x + rad < SKY_MAX_X - 8) isl = { x, z, y, r: rad, shrine: rad >= 12 && shrineRoll < 0.35, seed: s }
  if (islandCache.size > 2048) islandCache.clear()
  islandCache.set(k, isl)
  return isl
}

/** an island's surface: how far in (0 centre .. 1 rim, >= 1 off it), and its top */
const shape = (isl: Island, x: number, z: number, so: number) => {
  const d = Math.hypot(x - isl.x, z - isl.z) / (isl.r + perlin(x / 7, z / 7, so + (isl.seed % 97)) * 2)
  return { d, top: isl.y + Math.round(perlin(x / 11, z / 11, so + 7) * 1.5) }
}

/** a shrine's chest (in the middle of its floor) */
const shrineChest = (i: Island, so: number) => ({ x: i.x, y: shape(i, i.x, i.z, so).top + 1, z: i.z })

const so0 = (seed: number) => (seedInt(seed) % 1000) + 0.61

export const generateSkylands = (seed: number, cx: number, cz: number, out: Uint16Array) => {
  out.fill(B.air)
  const ox = cx * CHUNK
  const oz = cz * CHUNK
  const so = so0(seed)
  const put = (x: number, y: number, z: number, id: number) => {
    const lx = x - ox
    const lz = z - oz
    if (lx < 0 || lx >= CHUNK || lz < 0 || lz >= CHUNK || y < 1 || y >= HEIGHT - 1) return
    out[index(lx, y, lz)] = id
  }
  /** a tree block: only into air (the trunk may replace leaves), as natural trees do */
  const treeSet = (x: number, y: number, z: number, id: number, overwrite: boolean) => {
    const lx = x - ox
    const lz = z - oz
    if (lx < 0 || lx >= CHUNK || lz < 0 || lz >= CHUNK || y < 1 || y >= HEIGHT - 1) return
    const i = index(lx, y, lz)
    const cur = out[i]
    if (cur === B.air || cur === B.short_grass || cur === B.skybloom || (overwrite && (cur === OAK.leaves || cur === BIRCH.leaves || cur === B.golden_birch_leaves))) out[i] = id
  }
  /** a column of island: grass, three of dirt, then skystone down to its tip (skymond here and there) */
  const column = (lx: number, lz: number, x: number, z: number, top: number, depth: number, salt: number) => {
    for (let y = Math.max(1, top - depth); y <= Math.min(HEIGHT - 2, top); y++) {
      const down = top - y
      let id: number = down === 0 ? B.grass_block : down <= 3 ? B.dirt : B.skystone
      if (id === B.skystone && (hash3(salt, x, z, y) >>> 0) / 4294967296 < 0.014) id = B.skymond_ore
      out[index(lx, y, lz)] = id
    }
  }

  // clouds: a broken sea far below, a few up high (never inside an island: the islands come after)
  for (let lz = 0; lz < CHUNK; lz++)
    for (let lx = 0; lx < CHUNK; lx++) {
      const x = ox + lx
      const z = oz + lz
      const n = perlin(x / 34, z / 34, so + 11)
      if (n > 0.3) {
        out[index(lx, CLOUD_Y, lz)] = B.cloud_block
        if (n > 0.42) out[index(lx, CLOUD_Y + 1, lz)] = B.cloud_block
      }
      if (perlin(x / 22, z / 22, so + 23) > 0.5) out[index(lx, HIGH_CLOUD_Y, lz)] = B.cloud_block
    }

  // the first island, a plaza of skystone bricks in its middle
  const mainSalt = seedInt(seed) ^ 0x5c1a
  if (Math.abs(ox + 8 - SKY_X0) < MAIN_R + 16 && Math.abs(oz + 8 - SKY_Z0) < MAIN_R + 16) {
    for (let lz = 0; lz < CHUNK; lz++)
      for (let lx = 0; lx < CHUNK; lx++) {
        const x = ox + lx
        const z = oz + lz
        const d = Math.hypot(x - SKY_X0, z - SKY_Z0) / (MAIN_R + perlin(x / 17, z / 17, so) * 5)
        if (d >= 1) continue
        const flat = Math.abs(x - SKY_X0) <= 4 && Math.abs(z - SKY_Z0) <= 4
        const top = flat ? SKY_TOP : SKY_TOP + Math.round(perlin(x / 19, z / 19, so + 3) * 2)
        const depth = Math.round((1 - d * d) * 22 + perlin(x / 9, z / 9, so + 5) * 3) + 3
        column(lx, lz, x, z, top, depth, mainSalt)
        if (flat) out[index(lx, top, lz)] = B.skystone_bricks
        else if (d < 0.9) {
          const h = (hash3(mainSalt, x, z, 9801) >>> 0) / 4294967296
          if (h < 0.03) out[index(lx, top + 1, lz)] = B.skybloom
          else if (h < 0.2) out[index(lx, top + 1, lz)] = B.short_grass
        }
      }
    // four pillars round the plaza
    for (const [px, pz] of [[-4, -4], [4, -4], [-4, 4], [4, 4]]) for (let dy = 1; dy <= 3; dy++) put(SKY_X0 + px, SKY_TOP + dy, SKY_Z0 + pz, B.skystone_bricks)
    // a few trees round the rim
    const r = rng(mainSalt)
    for (let k = 0; k < 7; k++) {
      const a = r() * Math.PI * 2
      const dist = 12 + r() * 14
      const x = SKY_X0 + Math.round(Math.cos(a) * dist)
      const z = SKY_Z0 + Math.round(Math.sin(a) * dist)
      const wood = k % 3 === 2 ? GOLDEN_BIRCH : k % 3 === 1 ? BIRCH : OAK
      const height = wood.height[0] + Math.floor(r() * (wood.height[1] - wood.height[0] + 1))
      const ts = Math.floor(r() * 4294967296) >>> 0
      const top = SKY_TOP + Math.round(perlin(x / 19, z / 19, so + 3) * 2)
      if (Math.abs(x - (ox + 8)) <= 12 && Math.abs(z - (oz + 8)) <= 12) buildTree(wood, x, top + 1, z, height, ts, treeSet)
    }
  }

  // outer islands (an island never reaches more than 17 + 2 blocks from its cell's inside: neighbours cover it)
  const g0x = Math.floor((ox - 20) / CELL)
  const g1x = Math.floor((ox + CHUNK + 20) / CELL)
  const g0z = Math.floor((oz - 20) / CELL)
  const g1z = Math.floor((oz + CHUNK + 20) / CELL)
  for (let gx = g0x; gx <= g1x; gx++)
    for (let gz = g0z; gz <= g1z; gz++) {
      const isl = cellIsland(seed, gx, gz)
      if (!isl) continue
      for (let lz = 0; lz < CHUNK; lz++)
        for (let lx = 0; lx < CHUNK; lx++) {
          const x = ox + lx
          const z = oz + lz
          const { d, top } = shape(isl, x, z, so)
          if (d >= 1) continue
          const depth = Math.round((1 - d * d) * isl.r * 0.9) + 3
          column(lx, lz, x, z, top, depth, isl.seed)
        }
      // a shrine: a floor of bricks, four pillars, a roof, a chest in the middle
      if (isl.shrine) {
        const c = shrineChest(isl, so)
        for (let dx = -2; dx <= 2; dx++)
          for (let dz = -2; dz <= 2; dz++) {
            put(c.x + dx, c.y - 1, c.z + dz, B.skystone_bricks)
            for (let dy = 0; dy <= 3; dy++) put(c.x + dx, c.y + dy, c.z + dz, Math.abs(dx) === 2 && Math.abs(dz) === 2 ? B.skystone_bricks : B.air)
            put(c.x + dx, c.y + 4, c.z + dz, B.skystone_bricks)
          }
        put(c.x, c.y, c.z, B.chest_n + 2)
      }
      // trees (fewer on small islands; never on a shrine)
      const r = rng(isl.seed ^ 0x7ee5)
      const count = Math.floor(isl.r / 5)
      for (let k = 0; k < count; k++) {
        const a = r() * Math.PI * 2
        const dist = r() * isl.r * 0.6
        const x = isl.x + Math.round(Math.cos(a) * dist)
        const z = isl.z + Math.round(Math.sin(a) * dist)
        const pick = r()
        const wood = pick < 0.5 ? OAK : pick < 0.8 ? BIRCH : GOLDEN_BIRCH
        const height = wood.height[0] + Math.floor(r() * (wood.height[1] - wood.height[0] + 1))
        const ts = Math.floor(r() * 4294967296) >>> 0
        if (isl.shrine && Math.abs(x - isl.x) <= 4 && Math.abs(z - isl.z) <= 4) continue
        const { d, top } = shape(isl, x, z, so)
        if (d >= 0.8 || Math.abs(x - (ox + 8)) > 12 || Math.abs(z - (oz + 8)) > 12) continue
        buildTree(wood, x, top + 1, z, height, ts, treeSet)
      }
      // grass and skyblooms on the open tops
      for (let lz = 0; lz < CHUNK; lz++)
        for (let lx = 0; lx < CHUNK; lx++) {
          const x = ox + lx
          const z = oz + lz
          const { d, top } = shape(isl, x, z, so)
          if (d >= 0.9 || top + 1 >= HEIGHT - 1 || out[index(lx, top, lz)] !== B.grass_block || out[index(lx, top + 1, lz)] !== B.air) continue
          const h = (hash3(isl.seed, x, z, 9802) >>> 0) / 4294967296
          if (h < 0.03) out[index(lx, top + 1, lz)] = B.skybloom
          else if (h < 0.18) out[index(lx, top + 1, lz)] = B.short_grass
        }
    }
}

/** the loot table of a shrine's chest at (x, y, z), or null */
export const skyLootAt = (seed: number, x: number, y: number, z: number) => {
  const gx = Math.floor(x / CELL)
  const gz = Math.floor(z / CELL)
  const so = so0(seed)
  for (let dx = -1; dx <= 1; dx++)
    for (let dz = -1; dz <= 1; dz++) {
      const isl = cellIsland(seed, gx + dx, gz + dz)
      if (!isl?.shrine) continue
      const c = shrineChest(isl, so)
      if (c.x === x && c.y === y && c.z === z) return 'chests/sky_shrine'
    }
  return null
}

/** where a traveller lands: the first island's southern side (two blocks of air over solid ground) */
export const skyArrival = (get: (x: number, y: number, z: number) => number, solid: (id: number) => boolean) => {
  for (let k = 0; k < 45; k++) {
    const x = SKY_X0 + (k % 9) - 4
    const z = SKY_Z0 + 8 + Math.floor(k / 9) * 2
    for (let y = SKY_TOP + 8; y > SKY_TOP - 8; y--)
      if (solid(get(x, y - 1, z)) && get(x, y, z) === B.air && get(x, y + 1, z) === B.air) return { x, y, z }
  }
  return null
}
