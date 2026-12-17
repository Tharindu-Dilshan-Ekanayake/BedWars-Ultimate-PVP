/**
 * Deterministic world generation shared by the server (mob simulation,
 * validation) and the browser worker (rendering). Same seed -> same world.
 *
 * Height from layered Perlin noise, biomes from temperature / humidity,
 * spaghetti + cheese caves sampled on a 4-block grid and interpolated,
 * ore veins and trees placed per chunk from a hashed RNG. Trees from the
 * 8 neighbouring chunks are evaluated too, so trees cross chunk borders.
 *
 * Saved worlds keep only player edits, so generation must stay stable: every
 * feature has its own random stream, and new features are added after the
 * old ones (content phase 2: basalt deep layer, rock blobs, new ores, ground
 * patches, new tree types, flowers and plants; amounts in content/data).
 */
import { perlin } from './noise.ts'
import { B, BLOCK_LIMIT, SOLID } from './blocks.ts'
import { CHUNK, HEIGHT, LAVA_LEVEL, SEA_LEVEL } from './constants.ts'
import { BLOCK_DATA, FLOWERS, NATURE, ORES as ORE_DATA, WOODS } from './content/index.ts'
import { hash32, hash3, rng } from './random.ts'
import { buildCactus, buildTree } from './trees.ts'
import { colorId } from './content/building-templates.ts'
import { cinderLootAt, cinderRegion, generateCinder, isCinder, isCinderChunk } from './cinder.ts'
import { driftLootAt, generateDrift, isDrift, isDriftChunk } from './drift.ts'
import { generateSkylands, isSky, isSkyChunk, skyLootAt } from './skylands.ts'
import { buildStructure, STRUCTURES_IN, STRUCTURE_REACH, WOOD_IN, type Structure, type StructureKind } from './structures.ts'
import { VILLAGE_CELL, VILLAGE_RADIUS, buildPart, nearVillagePart, onPath, partFoundation, planVillage, type Village } from './villages.ts'
import { GROUND_SIZE, GROUND_X0, GROUND_Y, GROUND_Z0, GROUND_Z1, LOBBY_HALF_X, LOBBY_SPAWN, LOBBY_Z0, LOBBY_Z1, PATH_HALF, inGround, inLayout, inLobby } from './ground.ts'
import { lobbyFloor, lobbyProps } from './lobby.ts'

export { hash32, hash3, rng } from './random.ts'

export const BIOME = {
  ocean: 0,
  beach: 1,
  plains: 2,
  forest: 3,
  desert: 4,
  snowy: 5,
  mountains: 6,
  peaks: 7,
  // content phase 7 (generation version 2): finer biomes inside the ones above (same terrain)
  meadow: 8,
  marsh: 9,
  autumn_forest: 10,
  redwood_grove: 11,
  canyon: 12,
  glacier: 13,
  // content phase 9: the Cinderlands' regions (sim/cinder.ts)
  cinder_wastes: 14,
  charwood: 15,
  ash_dunes: 16,
  // content phase 12: the Drift (sim/drift.ts)
  drift: 17
} as const
export type BiomeId = (typeof BIOME)[keyof typeof BIOME]
export const BIOME_NAMES = ['ocean', 'beach', 'plains', 'forest', 'desert', 'snowy', 'mountains', 'peaks', 'meadow', 'marsh', 'autumn_forest', 'redwood_grove', 'canyon', 'glacier', 'cinder_wastes', 'charwood', 'ash_dunes', 'drift']

import { GEN_GROUND, GEN_VOID, isMadeWorld } from './gens.ts'
// (the generation versions: gens.ts)
export { GEN_LATEST, GEN_GROUND, GEN_VOID, isMadeWorld } from './gens.ts'
/** y of an island's own block in a void world (players stand on it at VOID_ISLE_Y + 1) */
export const VOID_ISLE_Y = 63

// ------------------------------------------------------------ seed context

export type Ctx = { seed: number; si: number; o: Float64Array }
let lastCtx: Ctx | null = null

const ctx = (seed: number): Ctx => {
  if (lastCtx && lastCtx.seed === seed) return lastCtx
  const si = Math.floor(seed * 4294967296) >>> 0
  // (each offset depends only on its index: more of them never change the first 16)
  const o = new Float64Array(24)
  // fractional offsets in [0, 256): each picks an independent slice of the periodic noise
  for (let i = 0; i < 24; i++) o[i] = (hash32(si + Math.imul(i + 1, 0x9e3779b9)) / 4294967296) * 256 + 0.37
  lastCtx = { seed, si, o }
  return lastCtx
}

const fbm2 = (x: number, z: number, off: number, octaves: number) => {
  let sum = 0
  let amp = 1
  let freq = 1
  let norm = 0
  for (let i = 0; i < octaves; i++) {
    sum += perlin(x * freq, z * freq, off + i * 17.31) * amp
    norm += amp
    amp *= 0.5
    freq *= 2
  }
  return sum / norm
}

const smoothstep = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

// ------------------------------------------------------------ height and biome

/** surface height (y of the top solid block) of a column */
export const terrainHeight = (seed: number, x: number, z: number) => {
  const c = ctx(seed)
  const cont = fbm2(x / 360, z / 360, c.o[0], 3)
  const hills = fbm2(x / 80, z / 80, c.o[1], 4)
  const ridge = 1 - Math.abs(fbm2(x / 170, z / 170, c.o[2], 3)) * 2
  const land = smoothstep(-0.1, 0.12, cont)
  let h = SEA_LEVEL + 4 + cont * 36
  h += hills * (3 + 11 * land)
  const mountains = smoothstep(0.1, 0.4, cont + hills * 0.35)
  h += Math.max(0, ridge - 0.3) * 72 * mountains
  h += perlin(x / 13, z / 13, c.o[3]) * 1.4
  return Math.max(4, Math.min(HEIGHT - 24, Math.floor(h)))
}

/** temperature and humidity, both roughly in [-0.5, 0.5] */
export const climate = (seed: number, x: number, z: number) => {
  const c = ctx(seed)
  return {
    t: fbm2(x / 620, z / 620, c.o[4], 2),
    m: fbm2(x / 500, z / 500, c.o[5], 2)
  }
}

export const biomeOf = (h: number, t: number, m: number): BiomeId => {
  if (h < SEA_LEVEL) return BIOME.ocean
  if (h <= SEA_LEVEL + 1) return t < -0.2 ? BIOME.snowy : BIOME.beach
  if (h >= SEA_LEVEL + 36) return BIOME.peaks
  if (h >= SEA_LEVEL + 21) return t < -0.12 ? BIOME.snowy : BIOME.mountains
  if (t > 0.1 && m < 0.02) return BIOME.desert
  if (t < -0.17) return BIOME.snowy
  if (m > 0.05) return BIOME.forest
  return BIOME.plains
}

/**
 * Generation version 2: the finer biome inside a biome (never changes the terrain's height): wet
 * low plains and forests become marshes, the wetter plains meadows, warm forests autumn forests and
 * cold ones redwood groves, hot dry mountains canyons, the coldest snowy lands glaciers.
 */
export const refineBiome = (b: BiomeId, h: number, t: number, m: number): BiomeId => {
  if ((b === BIOME.plains || b === BIOME.forest) && h <= SEA_LEVEL + 4 && m > 0.1) return BIOME.marsh
  if (b === BIOME.plains && m > -0.06) return BIOME.meadow
  if (b === BIOME.forest) return t > 0.08 ? BIOME.autumn_forest : t < -0.08 ? BIOME.redwood_grove : b
  if (b === BIOME.mountains && t > 0.1 && m < 0.05) return BIOME.canyon
  if (b === BIOME.snowy && t < -0.28 && h > SEA_LEVEL + 1) return BIOME.glacier
  return b
}

/** the biome a finer biome refines (what older generation code sees) */
export const BIOME_BASE: BiomeId[] = [0, 1, 2, 3, 4, 5, 6, 7, BIOME.plains, BIOME.plains, BIOME.forest, BIOME.forest, BIOME.mountains, BIOME.snowy, BIOME.cinder_wastes, BIOME.charwood, BIOME.ash_dunes, BIOME.drift]

export const biomeAt = (seed: number, x: number, z: number, gen = 1) => {
  // the void has no land, Build Ground's is all one meadow-green ground: plains weather and tints everywhere
  if (isMadeWorld(gen)) return BIOME.plains as BiomeId
  if (isCinder(x)) return (BIOME.cinder_wastes + cinderRegion(seed, x, z)) as BiomeId
  if (isDrift(z)) return BIOME.drift as BiomeId
  // the Skylands: meadow grass, weather and creatures (sim/skylands.ts)
  if (isSky(x)) return BIOME.meadow as BiomeId
  const h = terrainHeight(seed, x, z)
  const { t, m } = climate(seed, x, z)
  const b = biomeOf(h, t, m)
  return gen >= 2 ? refineBiome(b, h, t, m) : b
}

// ------------------------------------------------------------ caves

const GRID = 4
const GRID_Y = HEIGHT / GRID + 1

/** three noise fields at a grid point (world coords, multiples of GRID) */
const caveFields = (c: Ctx, x: number, y: number, z: number, out: Float32Array, at: number) => {
  out[at] = perlin(x / 30 + c.o[6], y / 19, z / 30)
  out[at + 1] = perlin(x / 30, y / 19 + c.o[7], z / 30 + c.o[8])
  out[at + 2] = perlin(x / 52 + c.o[9], y / 26, z / 52 + c.o[10])
}

/** shared carve rule, so chunk generation and point queries always agree */
const carveRule = (a: number, b: number, cheese: number, y: number, h: number) => {
  if (y < 1) return false
  const underwater = h <= SEA_LEVEL + 1
  if (underwater && y > h - 6) return false
  // tunnels thin out near the surface so only some break through
  const nearSurface = y > h - 5
  const tunnel = a * a + b * b < (nearSurface ? 0.0026 : 0.0048)
  // big caverns deep down only
  const cheeseLimit = 0.44 + Math.max(0, y - 14) * 0.03
  return tunnel || (y < 26 && cheese > cheeseLimit)
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t

/** interpolate one field from a corner block of 8 samples (stride 3) */
const tri = (s: Float32Array, i000: number, i100: number, i010: number, i110: number, i001: number, i101: number, i011: number, i111: number, fx: number, fy: number, fz: number) =>
  lerp(
    lerp(lerp(s[i000], s[i100], fx), lerp(s[i010], s[i110], fx), fy),
    lerp(lerp(s[i001], s[i101], fx), lerp(s[i011], s[i111], fx), fy),
    fz
  )

const pointSamples = new Float32Array(8 * 3)

/** Is (x, y, z) carved by a cave? Point query matching generateChunk exactly. */
export const isCarved = (seed: number, x: number, y: number, z: number, h = terrainHeight(seed, x, z)) => {
  const c = ctx(seed)
  const gx = Math.floor(x / GRID) * GRID
  const gy = Math.floor(y / GRID) * GRID
  const gz = Math.floor(z / GRID) * GRID
  let n = 0
  for (let dz = 0; dz <= 1; dz++)
    for (let dy = 0; dy <= 1; dy++)
      for (let dx = 0; dx <= 1; dx++) caveFields(c, gx + dx * GRID, gy + dy * GRID, gz + dz * GRID, pointSamples, 3 * n++)
  const fx = (x - gx) / GRID
  const fy = (y - gy) / GRID
  const fz = (z - gz) / GRID
  // sample order: index = dz*4 + dy*2 + dx
  const f = (k: number) => tri(pointSamples, k, 3 + k, 6 + k, 9 + k, 12 + k, 15 + k, 18 + k, 21 + k, fx, fy, fz)
  return carveRule(f(0), f(1), f(2), y, h)
}

// ------------------------------------------------------------ ores

/** ores from the content data, in data order: each has its own random stream (salt 300 + index) */
const ORES = ORE_DATA.map(o => ({ id: o.stone, ...o.gen, biomes: o.gen.biomes ? new Set(o.gen.biomes.map(n => BIOME_NAMES.indexOf(n))) : null }))
/** stone ore -> its basalt variant (the deep layer) */
const BASALT_OF = new Uint16Array(BLOCK_LIMIT)
for (const o of ORE_DATA) BASALT_OF[o.stone] = o.basalt
BASALT_OF[B.stone] = B.basalt

// ------------------------------------------------------------ trees

/** kind: 0 oak, 1 birch, 2 spruce (= WOODS index), 3 cactus; extra trees: 10 + WOODS index */
export type Tree = { x: number; z: number; ground: number; kind: number; height: number }
const KIND_OAK = 0
const KIND_BIRCH = 1
const KIND_SPRUCE = 2
const KIND_CACTUS = 3
const KIND_EXTRA = 10
const WOOD_INDEX = Object.fromEntries(WOODS.map((w, i) => [w.id, i]))

/** tree attempts per chunk by the biome at the chunk centre */
const TREE_ATTEMPTS = [0, 0, 1, 8, 2, 3, 2, 0]

const treeCache = new Map<string, Tree[]>()

/** Trees whose trunk stands in chunk (cx, cz). Deterministic, cached. */
export const chunkTrees = (seed: number, cx: number, cz: number): Tree[] => {
  const key = `${seed}:${cx}:${cz}`
  const hit = treeCache.get(key)
  if (hit) return hit
  const trees = computeTrees(seed, cx, cz)
  if (treeCache.size > 1024) treeCache.clear()
  treeCache.set(key, trees)
  return trees
}

const computeTrees = (seed: number, cx: number, cz: number): Tree[] => {
  const c = ctx(seed)
  const r = rng(hash3(c.si, cx, cz, 7771))
  const centre = biomeAt(seed, cx * CHUNK + 8, cz * CHUNK + 8)
  let attempts = TREE_ATTEMPTS[centre]
  // plains: sometimes none, sometimes a small group
  if (centre === BIOME.plains) attempts = r() < 0.55 ? 0 : 1 + Math.floor(r() * 2)
  const trees: Tree[] = []
  for (let i = 0; i < attempts; i++) {
    const x = cx * CHUNK + 2 + Math.floor(r() * 12)
    const z = cz * CHUNK + 2 + Math.floor(r() * 12)
    const roll = r()
    const hRoll = r()
    const ground = terrainHeight(seed, x, z)
    if (ground <= SEA_LEVEL) continue
    const { t, m } = climate(seed, x, z)
    const biome = biomeOf(ground, t, m)
    let kind: number
    if (biome === BIOME.desert) kind = KIND_CACTUS
    else if (biome === BIOME.snowy || (biome === BIOME.mountains && t < 0)) kind = KIND_SPRUCE
    else if (biome === BIOME.forest) kind = roll < 0.3 ? KIND_BIRCH : KIND_OAK
    else if (biome === BIOME.plains || biome === BIOME.mountains) kind = KIND_OAK
    else continue
    // a cave mouth under the trunk: no tree
    if (isCarved(seed, x, ground, z, ground)) continue
    const height =
      kind === KIND_CACTUS ? 1 + Math.floor(hRoll * 3) : kind === KIND_SPRUCE ? 6 + Math.floor(hRoll * 4) : kind === KIND_BIRCH ? 5 + Math.floor(hRoll * 3) : 4 + Math.floor(hRoll * 3)
    trees.push({ x, z, ground, kind, height })
  }
  return trees
}

const extraCache = new Map<string, Tree[]>()

/**
 * Trees of the new wood types whose trunk stands in chunk (cx, cz): palms on beaches, maples and
 * willows in forests, jacarandas and willows on plains, redwoods in cold forests. Own random stream;
 * never on top of an older tree.
 */
export const chunkExtraTrees = (seed: number, cx: number, cz: number): Tree[] => {
  const key = `${seed}:${cx}:${cz}`
  const hit = extraCache.get(key)
  if (hit) return hit
  const c = ctx(seed)
  const r = rng(hash3(c.si, cx, cz, 7772))
  const centre = biomeAt(seed, cx * CHUNK + 8, cz * CHUNK + 8)
  const want: string[] = []
  if (centre === BIOME.beach && r() < NATURE.palms) want.push('palm')
  if (centre === BIOME.forest) for (let i = 0; i < NATURE.forestExtras; i++) want.push('maple')
  if (centre === BIOME.plains && r() < NATURE.plainsExtras) want.push('jacaranda')
  if (centre === BIOME.snowy || centre === BIOME.mountains) if (r() < NATURE.redwoods) want.push('redwood')
  const old = chunkTrees(seed, cx, cz)
  const trees: Tree[] = []
  for (let wood of want) {
    const x = cx * CHUNK + 2 + Math.floor(r() * 12)
    const z = cz * CHUNK + 2 + Math.floor(r() * 12)
    const hRoll = r()
    const ground = terrainHeight(seed, x, z)
    if (ground <= SEA_LEVEL) continue
    const { t, m } = climate(seed, x, z)
    const biome = biomeOf(ground, t, m)
    // low and wet: willows instead of maples / jacarandas
    if ((wood === 'maple' || wood === 'jacaranda') && ground <= SEA_LEVEL + 3) wood = 'willow'
    if (wood === 'jacaranda' && t < -0.02) continue
    const fits =
      (wood === 'palm' && biome === BIOME.beach) ||
      ((wood === 'maple' || wood === 'willow') && (biome === BIOME.forest || biome === BIOME.plains)) ||
      (wood === 'jacaranda' && biome === BIOME.plains) ||
      (wood === 'redwood' && (biome === BIOME.snowy || (biome === BIOME.mountains && t < 0)))
    if (!fits) continue
    if (old.some(o => Math.abs(o.x - x) <= 2 && Math.abs(o.z - z) <= 2) || trees.some(o => Math.abs(o.x - x) <= 3 && Math.abs(o.z - z) <= 3)) continue
    if (isCarved(seed, x, ground, z, ground)) continue
    const w = WOODS[WOOD_INDEX[wood]]
    const height = w.height[0] + Math.floor(hRoll * (w.height[1] - w.height[0] + 1))
    if (ground + height + 4 >= HEIGHT) continue
    trees.push({ x, z, ground, kind: KIND_EXTRA + WOOD_INDEX[wood], height })
  }
  if (extraCache.size > 1024) extraCache.clear()
  extraCache.set(key, trees)
  return trees
}

const index = (lx: number, y: number, lz: number) => (y << 8) | (lz << 4) | lx

/** autumn crowns (generation 5): oaks and birches of the autumn forest */
const AUTUMN_OAK = { ...WOODS[KIND_OAK], leaves: B.red_oak_leaves }
const AUTUMN_BIRCH = { ...WOODS[KIND_BIRCH], leaves: B.golden_birch_leaves }
/** does a tree stand in the autumn forest? (trees come from the caches: each is looked at once) */
const autumnTrees = new WeakMap<Tree, boolean>()
const inAutumn = (seed: number, t: Tree) => {
  let v = autumnTrees.get(t)
  if (v === undefined) autumnTrees.set(t, (v = biomeAt(seed, t.x, t.z, 2) === BIOME.autumn_forest))
  return v
}
/**
 * write a tree into the chunk where its blocks fall inside it; `fall` (generation 5: the seed) gives
 * the oaks and birches standing in the autumn forest their autumn crowns
 */
const placeTree = (out: Uint16Array, cx: number, cz: number, t: Tree, si: number, fall?: number) => {
  const ox = cx * CHUNK
  const oz = cz * CHUNK
  const set = (x: number, y: number, z: number, id: number, overwrite: boolean) => {
    const lx = x - ox
    const lz = z - oz
    if (lx < 0 || lx >= CHUNK || lz < 0 || lz >= CHUNK || y < 0 || y >= HEIGHT) return
    const i = index(lx, y, lz)
    if (overwrite ? out[i] === B.air || LEAVES_ID[out[i]] === 1 : out[i] === B.air) out[i] = id
  }
  const base = t.ground + 1
  if (t.kind === KIND_CACTUS) return buildCactus(t.x, base, t.z, t.height, set)
  let wood = WOODS[t.kind >= KIND_EXTRA ? t.kind - KIND_EXTRA : t.kind]
  if (fall !== undefined && (wood.id === 'oak' || wood.id === 'birch') && inAutumn(fall, t)) wood = wood.id === 'oak' ? AUTUMN_OAK : AUTUMN_BIRCH
  buildTree(wood, t.x, base, t.z, t.height, si, set)
}
const LEAVES_ID = new Uint8Array(BLOCK_LIMIT)
for (const w of WOODS) LEAVES_ID[w.leaves] = 1
LEAVES_ID[B.red_oak_leaves] = LEAVES_ID[B.golden_birch_leaves] = 1

// ------------------------------------------------------------ chunk generation

const heights = new Int16Array(CHUNK * CHUNK)
const biomes = new Uint8Array(CHUNK * CHUNK)
const temps = new Float32Array(CHUNK * CHUNK)
const humid = new Float32Array(CHUNK * CHUNK)
const caveGrid = new Float32Array(5 * 5 * GRID_Y * 3)

// ------------------------------------------------------------ the Build Ground (GEN_GROUND, ground.ts)

const GROUND_X1 = GROUND_X0 + GROUND_SIZE
/** is (x, z) on the path's opening through the border (the gate)? */
const inGate = (x: number, z: number) => z === GROUND_Z1 && x >= -PATH_HALF && x < PATH_HALF
/** the gate's two pillars stand on the border either side of the path */
const PILLAR_X = [-PATH_HALF - 1, PATH_HALF]
/** lamp posts ("x,z") along the ground's border every 32 blocks (lit at night; the lobby's: sim/lobby.ts) */
const GROUND_LAMPS = new Set<string>()
for (let x = GROUND_X0 + 16; x < GROUND_X1; x += 32)
  for (const z of [GROUND_Z0 - 1, GROUND_Z1]) if (!(z === GROUND_Z1 && Math.abs(x) <= PATH_HALF + 2)) GROUND_LAMPS.add(`${x},${z}`)
for (let z = GROUND_Z0 + 16; z < GROUND_Z1; z += 32) for (const x of [GROUND_X0 - 1, GROUND_X1]) GROUND_LAMPS.add(`${x},${z}`)
for (const x of [GROUND_X0 - 1, GROUND_X1]) for (const z of [GROUND_Z0 - 1, GROUND_Z1]) GROUND_LAMPS.add(`${x},${z}`)

/** the path from the lobby to the gate: paved as the lobby's walk */
const PATH_PAVING = BLOCK_DATA.find(b => b?.name === 'travertine')!.id
/** the top block at column (x, z) (y = GROUND_Y) */
const groundTop = (x: number, z: number): number => {
  // the build ground: grass
  if (inGround(x, z)) return B.grass_block
  // its border, one block wide and flush with the ground: stone bricks, the path through the gate
  if (x >= GROUND_X0 - 1 && x <= GROUND_X1 && z >= GROUND_Z0 - 1 && z <= GROUND_Z1) return inGate(x, z) ? B.smooth_stone : B.stone_bricks
  if (inLobby(x, z)) {
    // the plaza's kerb (open where the path leaves it) and the path's kerbs; the path paved as the walk
    if (z >= LOBBY_Z0) {
      const kerb = x === -LOBBY_HALF_X || x === LOBBY_HALF_X - 1 || z === LOBBY_Z1 - 1 || (z === LOBBY_Z0 && (x < -PATH_HALF || x >= PATH_HALF))
      if (kerb) return B.stone_bricks
    } else return x === -PATH_HALF || x === PATH_HALF - 1 ? B.stone_bricks : PATH_PAVING
    // the town square (sim/lobby.ts): a marble star, gardens, benches, the boards
    return lobbyFloor(x, z)
  }
  return B.air
}

/**
 * The Build Ground: under the layout (the ground with its border, the path, the lobby) bedrock, stone,
 * dirt and the top block, the lamps and the gate's arch; everywhere else nothing (the layout floats in
 * the sky: the user, 2026-12-16, "only the lobby and the ground")
 */
const generateGround = (cx: number, cz: number, out: Uint16Array) => {
  out.fill(B.air)
  const ox = cx * CHUNK
  const oz = cz * CHUNK
  const y0 = GROUND_Y
  for (let lz = 0; lz < CHUNK; lz++)
    for (let lx = 0; lx < CHUNK; lx++) {
      const x = ox + lx
      const z = oz + lz
      if (!inLayout(x, z)) continue
      out[index(lx, 0, lz)] = B.bedrock
      for (let y = 1; y < y0 - 3; y++) out[index(lx, y, lz)] = B.stone
      for (let y = y0 - 3; y < y0; y++) out[index(lx, y, lz)] = B.dirt
      out[index(lx, y0, lz)] = groundTop(x, z)
      if (GROUND_LAMPS.has(`${x},${z}`)) {
        out[index(lx, y0 + 1, lz)] = B.lamp_post
        out[index(lx, y0 + 2, lz)] = B.lamp_post
        out[index(lx, y0 + 3, lz)] = B.street_lamp
      }
      // the gate: two pillars and a lintel over the path, lanterns on top and hanging under it
      if (z === GROUND_Z1 && x >= PILLAR_X[0] && x <= PILLAR_X[1]) {
        const pillar = x === PILLAR_X[0] || x === PILLAR_X[1]
        if (pillar) {
          for (let y = y0 + 1; y <= y0 + 5; y++) out[index(lx, y, lz)] = B.chiseled_stone_bricks
          out[index(lx, y0 + 7, lz)] = B.lantern
        } else if (x === -2 || x === 1) out[index(lx, y0 + 5, lz)] = B.hanging_lantern
        out[index(lx, y0 + 6, lz)] = B.stone_bricks
      }
    }
  // the lobby's benches, trees, hedges, flowers and boards
  lobbyProps(cx, cz, out, index)
}

/** version: the world's generation version (1 = before content phase 7; see GEN_LATEST) */
export type GenOptions = { ores?: boolean; caves?: boolean; trees?: boolean; version?: number }
/** the finer biome per column (generation version 2) */
const fine = new Uint8Array(CHUNK * CHUNK)

/** Generate chunk (cx, cz) into `out` (CHUNK * CHUNK * HEIGHT, index = y<<8 | z<<4 | x). */
export const generateChunk = (seed: number, cx: number, cz: number, out: Uint16Array, opts: GenOptions = {}) => {
  // One Block: nothing anywhere (its islands are edits)
  if (opts.version === GEN_VOID) {
    out.fill(B.air)
    return
  }
  // the Build Ground: the flat ground with its lobby (every chunk, the far bands too)
  if (opts.version === GEN_GROUND) return generateGround(cx, cz, out)
  // the far band is the Cinderlands (every generation version: never reachable on foot before)
  if (isCinderChunk(cx)) return generateCinder(seed, cx, cz, out)
  // content phase 12: the far z band is the Drift (every generation version: never reachable on foot before)
  if (isDriftChunk(cz)) return generateDrift(seed, cx, cz, out)
  // players' asks (2026-12): the far west band is the Skylands (every generation version: never reachable on foot before)
  if (isSkyChunk(cx)) return generateSkylands(seed, cx, cz, out)
  const c = ctx(seed)
  const ores = opts.ores !== false
  const caves = opts.caves !== false
  const trees = opts.trees !== false
  const v2 = (opts.version ?? 1) >= 2
  const v3 = (opts.version ?? 1) >= 3
  const v4 = (opts.version ?? 1) >= 4
  const fall = (opts.version ?? 1) >= 5 ? seed : undefined
  out.fill(B.air)
  const ox = cx * CHUNK
  const oz = cz * CHUNK

  // 1. heights and biomes
  let maxH = 0
  for (let lz = 0; lz < CHUNK; lz++)
    for (let lx = 0; lx < CHUNK; lx++) {
      const x = ox + lx
      const z = oz + lz
      const h = terrainHeight(seed, x, z)
      const { t, m } = climate(seed, x, z)
      heights[lz * CHUNK + lx] = h
      biomes[lz * CHUNK + lx] = biomeOf(h, t, m)
      fine[lz * CHUNK + lx] = v2 ? refineBiome(biomes[lz * CHUNK + lx] as BiomeId, h, t, m) : biomes[lz * CHUNK + lx]
      temps[lz * CHUNK + lx] = t
      humid[lz * CHUNK + lx] = m
      if (h > maxH) maxH = h
    }

  // 2. cave grid (5 x 5 x gy samples covering the chunk)
  const gyCount = Math.min(GRID_Y, Math.ceil((maxH + 1) / GRID) + 1)
  if (caves) {
    let n = 0
    for (let gz = 0; gz < 5; gz++)
      for (let gy = 0; gy < gyCount; gy++)
        for (let gx = 0; gx < 5; gx++) {
          caveFields(c, ox + gx * GRID, gy * GRID, oz + gz * GRID, caveGrid, n)
          n += 3
        }
  }
  const gIndex = (gx: number, gy: number, gz: number) => ((gz * gyCount + gy) * 5 + gx) * 3

  // 3. columns
  for (let lz = 0; lz < CHUNK; lz++)
    for (let lx = 0; lx < CHUNK; lx++) {
      const col = lz * CHUNK + lx
      const h = heights[col]
      const biome = biomes[col]
      const x = ox + lx
      const z = oz + lz
      const colHash = hash3(c.si, x, z, 1)

      // layers
      let top: number = B.grass_block
      let filler: number = B.dirt
      let fillerDepth = 3
      let deep: number = B.stone
      let deepDepth = 0
      if (biome === BIOME.desert) {
        top = B.sand
        filler = B.sand
        fillerDepth = 3
        deep = B.sandstone
        deepDepth = 3
      } else if (biome === BIOME.beach) {
        top = B.sand
        filler = B.sand
        fillerDepth = 3
      } else if (biome === BIOME.ocean) {
        const gravelNoise = perlin(x / 9, z / 9, c.o[11])
        top = gravelNoise > 0.25 ? B.gravel : h < SEA_LEVEL - 8 ? B.gravel : B.sand
        filler = top === B.gravel ? B.gravel : B.sand
        fillerDepth = 3
      } else if (biome === BIOME.snowy) {
        top = h <= SEA_LEVEL + 1 ? B.sand : B.snowy_grass
      } else if (biome === BIOME.mountains) {
        top = h > SEA_LEVEL + 27 ? B.stone : B.grass_block
        if (top === B.stone) fillerDepth = 0
      } else if (biome === BIOME.peaks) {
        top = h > SEA_LEVEL + 42 ? B.snow_block : B.stone
        filler = B.stone
        fillerDepth = 0
      }

      // bedrock: y 0 solid, a bumpy layer above
      out[index(lx, 0, lz)] = B.bedrock
      if ((colHash & 3) !== 0) out[index(lx, 1, lz)] = B.bedrock
      if ((colHash & 12) === 0) out[index(lx, 2, lz)] = B.bedrock

      for (let y = 1; y <= h; y++) {
        const i = index(lx, y, lz)
        if (out[i] === B.bedrock) continue
        const depth = h - y
        out[i] = depth === 0 ? top : depth <= fillerDepth ? filler : depth <= fillerDepth + deepDepth ? deep : B.stone
      }
      // water up to sea level
      for (let y = h + 1; y <= SEA_LEVEL; y++) out[index(lx, y, lz)] = B.water

      // caves
      if (caves) {
        const gx = lx >> 2
        const gz = lz >> 2
        const fx = (lx & 3) / GRID
        const fz = (lz & 3) / GRID
        for (let y = 1; y <= h; y++) {
          const i = index(lx, y, lz)
          if (out[i] === B.bedrock) continue
          const gy = y >> 2
          const fy = (y & 3) / GRID
          const i000 = gIndex(gx, gy, gz)
          const i100 = gIndex(gx + 1, gy, gz)
          const i010 = gIndex(gx, gy + 1, gz)
          const i110 = gIndex(gx + 1, gy + 1, gz)
          const i001 = gIndex(gx, gy, gz + 1)
          const i101 = gIndex(gx + 1, gy, gz + 1)
          const i011 = gIndex(gx, gy + 1, gz + 1)
          const i111 = gIndex(gx + 1, gy + 1, gz + 1)
          const a = tri(caveGrid, i000, i100, i010, i110, i001, i101, i011, i111, fx, fy, fz)
          const b = tri(caveGrid, i000 + 1, i100 + 1, i010 + 1, i110 + 1, i001 + 1, i101 + 1, i011 + 1, i111 + 1, fx, fy, fz)
          const ch = tri(caveGrid, i000 + 2, i100 + 2, i010 + 2, i110 + 2, i001 + 2, i101 + 2, i011 + 2, i111 + 2, fx, fy, fz)
          if (carveRule(a, b, ch, y, h)) out[i] = y <= LAVA_LEVEL ? B.lava : B.air
        }
      }
    }

  // 4. ore veins (replace stone only, clipped to the chunk)
  if (ores) {
    for (let k = 0; k < ORES.length; k++) {
      const ore = ORES[k]
      const r = rng(hash3(c.si, cx, cz, 300 + k))
      for (let a = 0; a < ore.attempts; a++) {
        const vx = r() * CHUNK
        const vy = ore.minY + r() * (ore.maxY - ore.minY)
        const vz = r() * CHUNK
        // ores limited to some biomes (jade: mountains) look at the vein's column
        const allowed = !ore.biomes || ore.biomes.has(biomes[Math.floor(vz) * CHUNK + Math.floor(vx)])
        for (let s = 0; s < ore.size; s++) {
          const px = Math.floor(vx + (r() - 0.5) * 3)
          const py = Math.floor(vy + (r() - 0.5) * 2)
          const pz = Math.floor(vz + (r() - 0.5) * 3)
          if (px < 0 || px >= CHUNK || pz < 0 || pz >= CHUNK || py < 1 || py >= HEIGHT) continue
          const i = index(px, py, pz)
          if (allowed && out[i] === B.stone) out[i] = ore.id
        }
      }
    }
  }

  // 4b. the deep layer: stone (and its ores) below a wavy line become basalt
  for (let lz = 0; lz < CHUNK; lz++)
    for (let lx = 0; lx < CHUNK; lx++) {
      const top = Math.min(heights[lz * CHUNK + lx], NATURE.basaltTop + Math.round(perlin((ox + lx) / 40, (oz + lz) / 40, c.o[12]) * NATURE.basaltWave))
      for (let y = 1; y <= top; y++) {
        const i = index(lx, y, lz)
        const to = BASALT_OF[out[i]]
        if (to) out[i] = to
      }
    }

  // 4c. granite / marble / limestone blobs in stone (blobs of the 8 neighbours too: no flat cuts)
  if (ores) {
    for (let k = 0; k < NATURE.rocks.length; k++) {
      const rock = NATURE.rocks[k]
      for (let dz = -1; dz <= 1; dz++)
        for (let dx = -1; dx <= 1; dx++) {
          const r = rng(hash3(c.si, cx + dx, cz + dz, 400 + k))
          for (let a = 0; a < rock.attempts; a++) {
            const bx = (dx * CHUNK) + r() * CHUNK
            const by = rock.minY + r() * (rock.maxY - rock.minY)
            const bz = (dz * CHUNK) + r() * CHUNK
            const rad = rock.radius * (0.7 + r() * 0.5)
            const rr = rad * rad
            for (let y = Math.max(1, Math.floor(by - rad)); y <= Math.min(HEIGHT - 1, Math.ceil(by + rad)); y++)
              for (let z = Math.max(0, Math.floor(bz - rad)); z <= Math.min(CHUNK - 1, Math.ceil(bz + rad)); z++)
                for (let x = Math.max(0, Math.floor(bx - rad)); x <= Math.min(CHUNK - 1, Math.ceil(bx + rad)); x++) {
                  const ddx = x + 0.5 - bx
                  const ddy = (y + 0.5 - by) * 1.3
                  const ddz = z + 0.5 - bz
                  if (ddx * ddx + ddy * ddy + ddz * ddz > rr) continue
                  const i = index(x, y, z)
                  if (out[i] === B.stone) out[i] = rock.block
                }
          }
        }
    }
  }

  // 4d. ground patches from noise (no random stream): red sand, clay, mud, moss, packed ice, obsidian
  for (let lz = 0; lz < CHUNK; lz++)
    for (let lx = 0; lx < CHUNK; lx++) {
      const col = lz * CHUNK + lx
      const h = heights[col]
      const biome = biomes[col]
      const x = ox + lx
      const z = oz + lz
      const top = index(lx, h, lz)
      if (biome === BIOME.desert && perlin(x / 48, z / 48, c.o[13]) > NATURE.redSand) {
        for (let y = h; y >= Math.max(1, h - 3); y--) if (out[index(lx, y, lz)] === B.sand) out[index(lx, y, lz)] = B.red_sand
      } else if ((biome === BIOME.ocean || biome === BIOME.beach) && h < SEA_LEVEL && h >= SEA_LEVEL - 6 && perlin(x / 14, z / 14, c.o[13] + 2.1) > NATURE.clay) {
        for (let y = h; y >= h - 1; y--) {
          const b = out[index(lx, y, lz)]
          if (b === B.sand || b === B.gravel) out[index(lx, y, lz)] = B.clay
        }
      } else if ((biome === BIOME.plains || biome === BIOME.forest) && h <= SEA_LEVEL + 2 && humid[col] > 0.08 && perlin(x / 20, z / 20, c.o[13] + 4.3) > NATURE.mud) {
        if (out[top] === B.grass_block) out[top] = B.mud
        if (out[index(lx, h - 1, lz)] === B.dirt) out[index(lx, h - 1, lz)] = B.mud
      } else if (biome === BIOME.forest && out[top] === B.grass_block && perlin(x / 10, z / 10, c.o[13] + 6.7) > NATURE.moss) {
        out[top] = B.moss_block
      } else if (biome === BIOME.peaks && out[top] === B.snow_block && perlin(x / 12, z / 12, c.o[13] + 8.9) > NATURE.packedIce) {
        out[top] = B.packed_ice
      }
      // (the sea never freezes over: the cold seas stay open water, in every generation version)
      // the open top of a lava pool cooled into obsidian here and there
      if (caves && LAVA_LEVEL + 1 < HEIGHT) {
        const i = index(lx, LAVA_LEVEL, lz)
        if (out[i] === B.lava && out[index(lx, LAVA_LEVEL + 1, lz)] === B.air && perlin(x / 6, z / 6, c.o[15]) > NATURE.obsidian) out[i] = B.obsidian
      }
    }

  // 4e. (version 2) the finer biomes' ground: canyon bands, glacier ice, marsh mud and ponds, grove moss
  if (v2) refineSurface(out, seed, c, ox, oz)

  // 5. trees and cacti from this chunk and its 8 neighbours
  if (trees) {
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++) {
        const list = chunkTrees(seed, cx + dx, cz + dz)
        for (const t of v2 ? keptTrees(seed, cx + dx, cz + dz, 0, list, v3) : list) placeTree(out, cx, cz, t, c.si, fall)
      }
    // the new wood types, after all older trees
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++) {
        const list = chunkExtraTrees(seed, cx + dx, cz + dz)
        for (const t of v2 ? keptTrees(seed, cx + dx, cz + dz, 1, list, v3) : list) placeTree(out, cx, cz, t, c.si, fall)
      }
    // (version 2) the finer biomes' own trees: maples, redwoods, willows, jacarandas
    if (v2)
      for (let dz = -1; dz <= 1; dz++)
        for (let dx = -1; dx <= 1; dx++) for (const t of keptTrees(seed, cx + dx, cz + dz, 2, chunkBiomeTrees(seed, cx + dx, cz + dz), v3)) placeTree(out, cx, cz, t, c.si, fall)
  }

  // 6. short grass on open grass (breaking it can give wheat seeds); its own random
  //    stream and placed last, so everything generated before stays exactly as it was
  if (trees) {
    const r = rng(hash3(c.si, cx, cz, 700))
    for (let lz = 0; lz < CHUNK; lz++)
      for (let lx = 0; lx < CHUNK; lx++) {
        const roll = r()
        const biome = biomes[lz * CHUNK + lx]
        if (roll >= (biome === BIOME.plains ? 0.2 : biome === BIOME.forest ? 0.1 : 0)) continue
        const h = heights[lz * CHUNK + lx]
        if (h + 1 >= HEIGHT || out[index(lx, h, lz)] !== B.grass_block || out[index(lx, h + 1, lz)] !== B.air) continue
        out[index(lx, h + 1, lz)] = B.short_grass
      }
    placePlants(out, seed, c, cx, cz)
    // (version 2) the finer biomes' plants, then the structures over everything
    if (v2) placeBiomePlants(out, c, cx, cz)
  }
  if (v2) placeStructures(out, seed, cx, cz, v3)
  // (version 3) villages over everything
  if (v3) placeVillage(out, seed, cx, cz)
  // (version 4) archaeology: dig sites, and disturbed sand round desert shrines and wells
  if (v4) placeDigs(out, seed, cx, cz)
  return out
}

// ------------------------------------------------------------ generation version 2: finer biomes, structures

/** canyon walls: bands of terracotta in these colours, by height */
const CANYON_BANDS = [B.terracotta, ...[6, 7, 0, 6, 4, 5, 1, 7].map(i => colorId(i, 4))]

/** the finer biomes' ground (noise only, no random stream) */
const refineSurface = (out: Uint16Array, seed: number, c: Ctx, ox: number, oz: number) => {
  const heightAt = (lx: number, lz: number) => (lx >= 0 && lx < CHUNK && lz >= 0 && lz < CHUNK ? heights[lz * CHUNK + lx] : terrainHeight(seed, ox + lx, oz + lz))
  for (let lz = 0; lz < CHUNK; lz++)
    for (let lx = 0; lx < CHUNK; lx++) {
      const col = lz * CHUNK + lx
      const b = fine[col]
      if (b < BIOME.meadow) continue
      const h = heights[col]
      const x = ox + lx
      const z = oz + lz
      const top = index(lx, h, lz)
      if (b === BIOME.canyon) {
        const wave = perlin(x / 40, z / 40, c.o[16]) * 3
        // a slope or cliff edge shows its bands; red sand settles only on the flats
        const steep = heightAt(lx - 1, lz) < h - 1 || heightAt(lx + 1, lz) < h - 1 || heightAt(lx, lz - 1) < h - 1 || heightAt(lx, lz + 1) < h - 1
        const sand = steep ? 0 : 2
        for (let y = h; y > Math.max(2, h - 30); y--) {
          const i = index(lx, y, lz)
          const id = out[i]
          if (id !== B.grass_block && id !== B.dirt && id !== B.stone && id !== B.snow_block && id !== B.gravel) continue
          out[i] = h - y < sand ? B.red_sand : CANYON_BANDS[Math.floor((y + wave) / 2) % CANYON_BANDS.length]
        }
      } else if (b === BIOME.glacier) {
        // snowfields with sheets of old blue ice
        if (out[top] !== B.air && out[top] !== B.water) out[top] = perlin(x / 13, z / 13, c.o[17] + 4.1) > 0.22 ? B.packed_ice : B.snow_block
        for (let y = h - 1; y >= h - 3; y--) if (out[index(lx, y, lz)] === B.dirt) out[index(lx, y, lz)] = B.packed_ice
      } else if (b === BIOME.marsh) {
        if (out[top] !== B.grass_block) continue
        if (h <= SEA_LEVEL + 3 && perlin(x / 11, z / 11, c.o[18]) > 0.28) {
          // a shallow pond on mud
          out[top] = B.water
          out[index(lx, h - 1, lz)] = B.mud
        } else if (perlin(x / 7, z / 7, c.o[17]) > 0.1) out[top] = B.mud
      } else if (b === BIOME.redwood_grove) {
        if (out[top] === B.grass_block && perlin(x / 6, z / 6, c.o[19]) > 0.05) out[top] = B.moss_block
      }
    }
}

const biomeTreeCache = new Map<string, Tree[]>()
/** trees of the finer biomes whose trunk stands in chunk (cx, cz) (version 2; own random stream) */
const chunkBiomeTrees = (seed: number, cx: number, cz: number): Tree[] => {
  const key = `${seed}:${cx}:${cz}`
  const hit = biomeTreeCache.get(key)
  if (hit) return hit
  const c = ctx(seed)
  const r = rng(hash3(c.si, cx, cz, 7800))
  const centre = biomeAt(seed, cx * CHUNK + 8, cz * CHUNK + 8, 2)
  const want: string[] =
    centre === BIOME.autumn_forest ? ['maple', 'maple', 'maple', 'birch'] : centre === BIOME.redwood_grove ? ['redwood', 'redwood', 'spruce'] : centre === BIOME.marsh ? ['willow', 'willow'] : centre === BIOME.meadow && r() < 0.5 ? ['jacaranda'] : []
  const older = [...chunkTrees(seed, cx, cz), ...chunkExtraTrees(seed, cx, cz)]
  const trees: Tree[] = []
  for (const wood of want) {
    const x = cx * CHUNK + 2 + Math.floor(r() * 12)
    const z = cz * CHUNK + 2 + Math.floor(r() * 12)
    const hRoll = r()
    const ground = terrainHeight(seed, x, z)
    if (ground <= SEA_LEVEL) continue
    if (biomeAt(seed, x, z, 2) !== centre) continue
    if ([...older, ...trees].some(o => Math.abs(o.x - x) <= 3 && Math.abs(o.z - z) <= 3)) continue
    if (isCarved(seed, x, ground, z, ground)) continue
    if (wood === 'birch' || wood === 'spruce') {
      const kind = wood === 'birch' ? KIND_BIRCH : KIND_SPRUCE
      trees.push({ x, z, ground, kind, height: kind === KIND_SPRUCE ? 7 + Math.floor(hRoll * 4) : 5 + Math.floor(hRoll * 3) })
      continue
    }
    const w = WOODS[WOOD_INDEX[wood]]
    const height = w.height[0] + Math.floor(hRoll * (w.height[1] - w.height[0] + 1))
    if (ground + height + 4 >= HEIGHT) continue
    trees.push({ x, z, ground, kind: KIND_EXTRA + WOOD_INDEX[wood], height })
  }
  if (biomeTreeCache.size > 1024) biomeTreeCache.clear()
  biomeTreeCache.set(key, trees)
  return trees
}

const ALL_FLOWERS = FLOWERS.map(f => f.block)
/** the finer biomes' plants on free ground (version 2; own random stream) */
const placeBiomePlants = (out: Uint16Array, c: Ctx, cx: number, cz: number) => {
  const r = rng(hash3(c.si, cx, cz, 7801))
  for (let lz = 0; lz < CHUNK; lz++)
    for (let lx = 0; lx < CHUNK; lx++) {
      const roll = r()
      const pick = r()
      const col = lz * CHUNK + lx
      const b = fine[col]
      if (b < BIOME.meadow) continue
      const h = heights[col]
      if (h + 4 >= HEIGHT) continue
      const at = index(lx, h + 1, lz)
      if (out[at] !== B.air) continue
      const ground = out[index(lx, h, lz)]
      const soil = ground === B.grass_block || ground === B.moss_block || ground === B.mud
      if (b === BIOME.meadow && ground === B.grass_block) {
        if (roll < 0.16) out[at] = ALL_FLOWERS[Math.floor(pick * ALL_FLOWERS.length)]
        else if (roll < 0.3) out[at] = B.short_grass
      } else if (b === BIOME.marsh && soil) {
        const wet = (lx > 0 && out[index(lx - 1, h, lz)] === B.water) || (lx < CHUNK - 1 && out[index(lx + 1, h, lz)] === B.water) || (lz > 0 && out[index(lx, h, lz - 1)] === B.water) || (lz < CHUNK - 1 && out[index(lx, h, lz + 1)] === B.water)
        if (wet && roll < 0.35) {
          const tall = 1 + Math.floor(pick * 3)
          for (let k = 1; k <= tall && out[index(lx, h + k, lz)] === B.air; k++) out[index(lx, h + k, lz)] = B.reeds
        } else if (roll < 0.06) out[at] = pick < 0.5 ? B.toadstool : B.button_mushroom
        else if (roll < 0.3 && ground === B.grass_block) out[at] = B.short_grass
      } else if (b === BIOME.redwood_grove && soil) {
        if (roll < 0.03) out[at] = B.blueberry_bush_0 + 3
        else if (roll < 0.07) out[at] = pick < 0.5 ? B.toadstool : B.button_mushroom
        else if (roll < 0.17 && ground === B.grass_block) out[at] = B.short_grass
      } else if (b === BIOME.autumn_forest && ground === B.grass_block) {
        if (roll < 0.01) out[at] = B.pumpkin
        else if (roll < 0.03) out[at] = pick < 0.5 ? B.toadstool : B.button_mushroom
        else if (roll < 0.15) out[at] = B.short_grass
      } else if (b === BIOME.glacier && (ground === B.snow_block || ground === B.packed_ice)) {
        // now and then a spike of packed ice with a lower collar around it
        if (roll < 0.004 && h + 9 < HEIGHT) {
          const tall = 3 + Math.floor(pick * 6)
          for (let k = 1; k <= tall; k++) out[index(lx, h + k, lz)] = B.packed_ice
          for (const [ax, az] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const nx = lx + ax
            const nz = lz + az
            if (nx < 0 || nx >= CHUNK || nz < 0 || nz >= CHUNK || Math.abs(heights[nz * CHUNK + nx] - h) > 1) continue
            const nh = heights[nz * CHUNK + nx]
            for (let k = 1; k <= 1 + Math.floor(tall / 3); k++) if (out[index(nx, nh + k, nz)] === B.air) out[index(nx, nh + k, nz)] = B.packed_ice
          }
        }
      } else if (b === BIOME.canyon && ground === B.red_sand) {
        if (roll < 0.025) out[at] = B.dry_shrub
        else if (roll < 0.033) for (let k = 1; k <= 1 + Math.floor(pick * 3); k++) out[index(lx, h + k, lz)] = B.cactus
      }
    }
}

const structureCache = new Map<string, Structure[]>()
/**
 * Structures whose origin is in chunk (cx, cz) (version 2): now and then one that fits the biome on
 * flat, dry ground; rarely a vault deep underground. Own random stream; origins stay far enough
 * inside the chunk that a structure never leaves it.
 */
export const chunkStructures = (seed: number, cx: number, cz: number): Structure[] => {
  const key = `${seed}:${cx}:${cz}`
  const hit = structureCache.get(key)
  if (hit) return hit
  const c = ctx(seed)
  const r = rng(hash3(c.si, cx, cz, 7900))
  const found: Structure[] = []
  const surfaceRoll = r()
  const lx = 4 + Math.floor(r() * 8)
  const lz = 4 + Math.floor(r() * 8)
  const rot = Math.floor(r() * 4)
  const sseed = Math.floor(r() * 4294967296) >>> 0
  const pick = r()
  if (surfaceRoll < 0.075) {
    const x = cx * CHUNK + lx
    const z = cz * CHUNK + lz
    const biome = BIOME_NAMES[biomeAt(seed, x, z, 2)]
    const list = STRUCTURES_IN[biome]
    if (list) {
      const total = list.reduce((a, [, w]) => a + w, 0)
      let p = pick * total
      let kind: StructureKind = list[0][0]
      for (const [k, w] of list) if ((p -= w) <= 0) {
        kind = k
        break
      }
      const reach = STRUCTURE_REACH[kind]
      const h0 = terrainHeight(seed, x, z)
      let ok = h0 > SEA_LEVEL + (kind === 'stilt_hut' ? 0 : 1) && !isCarved(seed, x, h0, z, h0)
      for (const [dx, dz] of [[-reach, -reach], [reach, -reach], [-reach, reach], [reach, reach]])
        if (Math.abs(terrainHeight(seed, x + dx, z + dz) - h0) > (kind === 'stilt_hut' ? 3 : 2)) ok = false
      if (ok) found.push({ kind, x, y: h0 + 1, z, rot, seed: sseed, wood: WOOD_IN[biome] ?? 0 })
    }
  }
  const vaultRoll = r()
  const vx = cx * CHUNK + 4 + Math.floor(r() * 8)
  const vz = cz * CHUNK + 4 + Math.floor(r() * 8)
  const vy = 10 + Math.floor(r() * 18)
  if (vaultRoll < 0.05 && biomeAt(seed, vx, vz) !== BIOME.ocean && terrainHeight(seed, vx, vz) > vy + 10 && !found.length)
    found.push({ kind: 'vault', x: vx, y: vy, z: vz, rot: 0, seed: sseed ^ 0x5bd1e995, wood: 0 })
  if (structureCache.size > 1024) structureCache.clear()
  structureCache.set(key, found)
  return found
}

/**
 * Is (x, z) within `margin` blocks of a surface structure's reach? Structures never leave their
 * origin chunk, so the chunk of (x, z) and its 8 neighbours hold every one that could be near.
 */
const nearStructure = (seed: number, x: number, z: number, margin: number) => {
  const cx = Math.floor(x / CHUNK)
  const cz = Math.floor(z / CHUNK)
  for (let dz = -1; dz <= 1; dz++)
    for (let dx = -1; dx <= 1; dx++)
      for (const s of chunkStructures(seed, cx + dx, cz + dz)) {
        if (s.kind === 'vault') continue
        const r = STRUCTURE_REACH[s.kind] + margin
        if (Math.abs(x - s.x) <= r && Math.abs(z - s.z) <= r) return true
      }
  return false
}
/** a tree (or cactus) whose trunk is this close to a structure is left out: no canopy over a roof */
const treeBlocked = (seed: number, t: Tree, v3: boolean) => nearStructure(seed, t.x, t.z, 4) || (v3 && nearVillage(seed, t.x, t.z, 3))

const keptCache = new Map<string, Tree[]>()
/**
 * (version 2) which trees of a pass in chunk (cx, cz) still grow: none where a structure stands; of
 * the older passes' trees (pass 0, 1) only a few on glaciers (open ice) and fewer in marshes (ponds
 * and reeds between willows). Cached per chunk and pass.
 */
const keptTrees = (seed: number, cx: number, cz: number, pass: number, list: Tree[], v3 = false): Tree[] => {
  const key = `${seed}:${cx}:${cz}:${pass}:${v3 ? 3 : 2}`
  const hit = keptCache.get(key)
  if (hit) return hit
  const si = ctx(seed).si
  const out = list.filter(t => {
    if (treeBlocked(seed, t, v3)) return false
    if (pass === 2) return true
    // only cold (glacier) or wet (marsh) ground thins trees: the climate rules most out cheaply
    const cl = climate(seed, t.x, t.z)
    if (cl.t >= -0.28 && cl.m <= 0.1) return true
    const b = biomeAt(seed, t.x, t.z, 2)
    const keep = (hash3(si, t.x, t.z, 7802) >>> 0) / 4294967296
    if (b === BIOME.glacier) return keep < 0.1
    if (b === BIOME.marsh) return keep < 0.35
    return true
  })
  if (keptCache.size > 3072) keptCache.clear()
  keptCache.set(key, out)
  return out
}

/** what fills the ground under a structure's floor where the land dips */
const FOUNDATION: Record<StructureKind, number> = { well: B.cobblestone, watchtower: B.cobblestone, camp: B.dirt, shrine: B.sandstone, stilt_hut: B.dirt, snow_hut: B.snow_block, vault: B.cobblestone }

const placeStructures = (out: Uint16Array, seed: number, cx: number, cz: number, v3 = false) => {
  const ox = cx * CHUNK
  const oz = cz * CHUNK
  for (let dz = -1; dz <= 1; dz++)
    for (let dx = -1; dx <= 1; dx++)
      for (const s of chunkStructures(seed, cx + dx, cz + dz)) {
        // (version 3) a village takes the place of anything in its way
        if (v3 && s.kind !== 'vault' && nearVillage(seed, s.x, s.z, STRUCTURE_REACH[s.kind] + 2)) continue
        const floor: number[] = []
        buildStructure(s, (x, y, z, id) => {
          if (y === s.y - 1) floor.push(x, z)
          const lx = x - ox
          const lz = z - oz
          if (lx < 0 || lx >= CHUNK || lz < 0 || lz >= CHUNK || y < 1 || y >= HEIGHT) return
          out[index(lx, y, lz)] = id
        })
        if (s.kind === 'vault') continue
        // a foundation down to the ground where the land dips under the floor
        for (let k = 0; k < floor.length; k += 2) {
          const lx = floor[k] - ox
          const lz = floor[k + 1] - oz
          if (lx < 0 || lx >= CHUNK || lz < 0 || lz >= CHUNK) continue
          const h = terrainHeight(seed, floor[k], floor[k + 1])
          for (let y = s.y - 2; y > h && y > 0; y--) out[index(lx, y, lz)] = FOUNDATION[s.kind]
        }
      }
}

/** the loot table of a generated chest at (x, y, z) (null: not a structure's chest) */
export const structureLootAt = (seed: number, gen: number, x: number, y: number, z: number): string | null => {
  if (isMadeWorld(gen)) return null
  if (isCinder(x)) return cinderLootAt(seed, x, y, z)
  if (isDrift(z)) return driftLootAt(seed, x, y, z)
  if (isSky(x)) return skyLootAt(seed, x, y, z)
  if (gen < 2) return null
  const cx = Math.floor(x / CHUNK)
  const cz = Math.floor(z / CHUNK)
  for (let dz = -1; dz <= 1; dz++)
    for (let dx = -1; dx <= 1; dx++)
      for (const s of chunkStructures(seed, cx + dx, cz + dz))
        for (const ch of buildStructure(s, null)) if (ch.x === x && ch.y === y && ch.z === z) return ch.table
  return null
}

/** flower kinds that grow in each biome (the older passes see only the first 8 biomes) */
const FLOWERS_IN = BIOME_NAMES.map(name => FLOWERS.filter(f => f.biomes.includes(name as never)).map(f => f.block))

/**
 * 7. flowers (in patches of one kind), mushrooms, dry shrubs, ripe berry bushes, reeds by the water,
 * pumpkins, melons and wild vegetables. Own random stream, placed last on free ground.
 */
const placePlants = (out: Uint16Array, seed: number, c: Ctx, cx: number, cz: number) => {
  const r = rng(hash3(c.si, cx, cz, 701))
  const ox = cx * CHUNK
  const oz = cz * CHUNK
  const heightAt = (lx: number, lz: number) => (lx >= 0 && lx < CHUNK && lz >= 0 && lz < CHUNK ? heights[lz * CHUNK + lx] : terrainHeight(seed, ox + lx, oz + lz))
  for (let lz = 0; lz < CHUNK; lz++)
    for (let lx = 0; lx < CHUNK; lx++) {
      const roll = r()
      const pick = r()
      const col = lz * CHUNK + lx
      const h = heights[col]
      if (h + 3 >= HEIGHT) continue
      const at = index(lx, h + 1, lz)
      if (out[at] !== B.air) continue
      const ground = out[index(lx, h, lz)]
      const biome = biomes[col]
      const x = ox + lx
      const z = oz + lz
      const grass = ground === B.grass_block
      // reeds: land at sea level with water beside it
      if (h === SEA_LEVEL && (grass || ground === B.sand || ground === B.dirt || ground === B.mud || ground === B.red_sand)) {
        const wet = heightAt(lx + 1, lz) < SEA_LEVEL || heightAt(lx - 1, lz) < SEA_LEVEL || heightAt(lx, lz + 1) < SEA_LEVEL || heightAt(lx, lz - 1) < SEA_LEVEL
        if (wet && roll < NATURE.reeds) {
          const tall = 1 + Math.floor(pick * 3)
          for (let k = 1; k <= tall && out[index(lx, h + k, lz)] === B.air; k++) out[index(lx, h + k, lz)] = B.reeds
          continue
        }
      }
      if (grass && FLOWERS_IN[biome].length && perlin(x / 12, z / 12, c.o[14]) > NATURE.flowerPatches) {
        if (roll < NATURE.flowerDensity) {
          // one kind per patch: chosen from slow noise
          const kinds = FLOWERS_IN[biome]
          const k = Math.floor((perlin(x / 40, z / 40, c.o[14] + 5.5) * 0.5 + 0.5) * kinds.length * 1.999) % kinds.length
          out[at] = kinds[Math.max(0, k)]
        }
        continue
      }
      let p = roll
      if (grass && biome === BIOME.forest) {
        if (p < NATURE.mushrooms) {
          out[at] = pick < 0.5 ? B.toadstool : B.button_mushroom
          continue
        }
        p -= NATURE.mushrooms
      }
      if ((ground === B.sand || ground === B.red_sand) && biome === BIOME.desert) {
        if (p < NATURE.dryShrubs) out[at] = B.dry_shrub
        continue
      }
      if ((grass || ground === B.snowy_grass) && (biome === BIOME.forest || biome === BIOME.snowy)) {
        if (p < NATURE.berryBushes) {
          out[at] = B.blueberry_bush_0 + 3
          continue
        }
        p -= NATURE.berryBushes
      }
      if (!grass || (biome !== BIOME.plains && biome !== BIOME.forest)) continue
      if (p < NATURE.pumpkins) out[at] = B.pumpkin
      else if ((p -= NATURE.pumpkins) < NATURE.melons) {
        if (temps[col] > 0.05) out[at] = B.melon
      } else if ((p -= NATURE.melons) < NATURE.wildCarrots) {
        if (biome === BIOME.plains) out[at] = B.wild_carrots
      } else if ((p -= NATURE.wildCarrots) < NATURE.wildPotatoes) {
        if (biome === BIOME.plains) out[at] = B.wild_potatoes
      }
    }
}

/** A dry, open land column near (x0, z0) to spawn on. */
export const findSpawn = (seed: number, x0 = 0, z0 = 0, gen = 1) => {
  if (gen === GEN_VOID) return { x: x0 + 0.5, y: VOID_ISLE_Y + 1, z: z0 + 0.5 }
  if (gen === GEN_GROUND) return { ...LOBBY_SPAWN }
  for (let r = 0; r <= 512; r += 4) {
    const steps = r === 0 ? 1 : Math.ceil((2 * Math.PI * r) / 4)
    for (let s = 0; s < steps; s++) {
      const a = (s / steps) * Math.PI * 2
      const x = Math.round(x0 + Math.cos(a) * r)
      const z = Math.round(z0 + Math.sin(a) * r)
      const h = terrainHeight(seed, x, z)
      if (h <= SEA_LEVEL + 1 || h > SEA_LEVEL + 24) continue
      const b = biomeAt(seed, x, z)
      if (b === BIOME.ocean || b === BIOME.peaks) continue
      if (isCarved(seed, x, h, z, h) || isCarved(seed, x, h - 1, z, h)) continue
      // never inside a structure (version 2)
      if (gen >= 2 && nearStructure(seed, x, z, 1)) continue
      return { x: x + 0.5, y: h + 1, z: z + 0.5 }
    }
  }
  return { x: x0 + 0.5, y: terrainHeight(seed, x0, z0) + 1, z: z0 + 0.5 }
}

/** biomes a world's spawn may be in: green land, not desert, snow, marsh or bare stone */
const GREEN = new Set<number>([BIOME.plains, BIOME.meadow, BIOME.forest, BIOME.autumn_forest, BIOME.redwood_grove])
const greenAt = (seed: number, x: number, z: number, gen: number) => GREEN.has(biomeAt(seed, x, z, gen))

/** green woods thick with trees: where a world's players would rather start */
const WOODLAND = new Set<number>([BIOME.forest, BIOME.redwood_grove])

/** trunks within `r` blocks of (x, z), and whether one stands within 2 (no spawning in a trunk) */
const treesAround = (seed: number, x: number, z: number, r: number) => {
  let n = 0
  let close = false
  for (let cx = Math.floor((x - r) / CHUNK); cx <= Math.floor((x + r) / CHUNK); cx++)
    for (let cz = Math.floor((z - r) / CHUNK); cz <= Math.floor((z + r) / CHUNK); cz++)
      for (const list of [chunkTrees(seed, cx, cz), chunkExtraTrees(seed, cx, cz)])
        for (const t of list) {
          const d = Math.max(Math.abs(t.x - x), Math.abs(t.z - z))
          if (d <= 2) close = true
          if (d <= r) n++
        }
  return { n, close }
}

/** a dry, open, green spot at (x, z) or null; `woods`: in thick green woodland with trees all round */
export const spawnSpot = (seed: number, x: number, z: number, gen: number, woods: boolean) => {
  if (isMadeWorld(gen)) return null
  const b = biomeAt(seed, x, z, gen)
  if (woods ? !WOODLAND.has(b) : !GREEN.has(b)) return null
  const h = terrainHeight(seed, x, z)
  if (h <= SEA_LEVEL + 1 || h > SEA_LEVEL + 24) return null
  // open, level ground: not a pit or a ledge (the land within 3 blocks within 1 of this height)
  for (let dx = -3; dx <= 3; dx += 1) for (let dz = -3; dz <= 3; dz += 1) if (Math.abs(terrainHeight(seed, x + dx, z + dz) - h) > 1) return null
  if (!greenAt(seed, x + 12, z, gen) || !greenAt(seed, x - 12, z, gen) || !greenAt(seed, x, z + 12, gen) || !greenAt(seed, x, z - 12, gen)) return null
  if (isCarved(seed, x, h, z, h) || isCarved(seed, x, h - 1, z, h)) return null
  if (gen >= 2 && nearStructure(seed, x, z, 1)) return null
  if (woods) {
    const t = treesAround(seed, x, z, 10)
    if (t.close || t.n < 6) return null
  }
  return { x: x + 0.5, y: h + 1, z: z + 0.5 }
}

/**
 * Where a world's players start (and respawn without a bed): the nearest spot to (0, 0) in green
 * woods thick with trees (forest or redwood grove, at least 6 trunks within 10 blocks, none in the
 * way), so a new player's first view is a lush green wood, never sand or snow. No such wood within
 * 640 blocks: the nearest green land (plains, meadow, forest) with green all round; then the nearest
 * dry land as before. Worked out from the seed each time, the same on the server and in the browser.
 */
export const findWorldSpawn = (seed: number, gen = 1) => {
  // One Block: on the first island's block
  if (gen === GEN_VOID) return { x: 0.5, y: VOID_ISLE_Y + 1, z: 0.5 }
  // Build Ground: the middle of the lobby
  if (gen === GEN_GROUND) return { ...LOBBY_SPAWN }
  for (const [woods, far] of [[true, 640], [false, 768]] as const)
    for (let r = 0; r <= far; r += 8) {
      const steps = r === 0 ? 1 : Math.ceil((2 * Math.PI * r) / 8)
      for (let s = 0; s < steps; s++) {
        const a = (s / steps) * Math.PI * 2
        const spot = spawnSpot(seed, Math.round(Math.cos(a) * r), Math.round(Math.sin(a) * r), gen, woods)
        if (spot) return spot
      }
    }
  return findSpawn(seed, 0, 0, gen)
}

// ------------------------------------------------------------ generation version 3: villages

const villageCache = new Map<string, Village | null>()
/** the village of cell (gx, gz) (version 3), or null; cached */
export const villageInCell = (seed: number, gx: number, gz: number): Village | null => {
  const key = `${seed}:${gx}:${gz}`
  const hit = villageCache.get(key)
  if (hit !== undefined) return hit
  const c = ctx(seed)
  // never in the Cinderlands' band
  const v = isCinder(gx * VILLAGE_CELL) || isCinder((gx + 1) * VILLAGE_CELL - 1) || isDrift((gz + 1) * VILLAGE_CELL - 1) || isSky(gx * VILLAGE_CELL)
    ? null
    : planVillage(
        {
          si: c.si,
          height: (x, z) => terrainHeight(seed, x, z),
          biome: (x, z) => BIOME_NAMES[biomeAt(seed, x, z, 2)],
          dry: (x, z) => {
            const h = terrainHeight(seed, x, z)
            return h > SEA_LEVEL && !isCarved(seed, x, h, z, h)
          }
        },
        gx,
        gz
      )
  if (villageCache.size > 256) villageCache.clear()
  villageCache.set(key, v)
  return v
}
/** the village whose cell holds (x, z) (version 3), or null */
export const villageAt = (seed: number, x: number, z: number) => villageInCell(seed, Math.floor(x / VILLAGE_CELL), Math.floor(z / VILLAGE_CELL))
/** is (x, z) near a village building or path? */
const nearVillage = (seed: number, x: number, z: number, margin: number) => {
  const v = villageAt(seed, x, z)
  return !!v && nearVillagePart(v, x, z, margin)
}

/** gravel paths (on the ground as it lies), then the buildings, each on its own levelled floor */
const placeVillage = (out: Uint16Array, seed: number, cx: number, cz: number) => {
  const ox = cx * CHUNK
  const oz = cz * CHUNK
  const v = villageAt(seed, ox, oz)
  if (!v) return
  if (ox + CHUNK <= v.x - VILLAGE_RADIUS || ox > v.x + VILLAGE_RADIUS || oz + CHUNK <= v.z - VILLAGE_RADIUS || oz > v.z + VILLAGE_RADIUS) return
  for (let lz = 0; lz < CHUNK; lz++)
    for (let lx = 0; lx < CHUNK; lx++) {
      if (!onPath(v, ox + lx, oz + lz)) continue
      const h = terrainHeight(seed, ox + lx, oz + lz)
      const top = out[index(lx, h, lz)]
      if (top === B.air || top === B.water || h + 1 >= HEIGHT) continue
      out[index(lx, h, lz)] = B.gravel
      if (!SOLID[out[index(lx, h + 1, lz)]]) out[index(lx, h + 1, lz)] = B.air
    }
  const floor: number[] = []
  for (const p of v.parts) {
    floor.length = 0
    buildPart(
      v,
      p,
      (x, y, z, id) => {
        const lx = x - ox
        const lz = z - oz
        if (lx < 0 || lx >= CHUNK || lz < 0 || lz >= CHUNK || y < 1 || y >= HEIGHT || id < 0) return
        out[index(lx, y, lz)] = id
      },
      floor
    )
    const base = partFoundation(v, p)
    for (let k = 0; k < floor.length; k += 2) {
      const lx = floor[k] - ox
      const lz = floor[k + 1] - oz
      if (lx < 0 || lx >= CHUNK || lz < 0 || lz >= CHUNK) continue
      const h = terrainHeight(seed, floor[k], floor[k + 1])
      for (let y = p.y - 2; y > h && y > 0; y--) out[index(lx, y, lz)] = base
    }
  }
}

// ------------------------------------------------------------ generation version 4: archaeology

const DIG_BIOMES = new Set<number>([BIOME.desert, BIOME.beach, BIOME.plains, BIOME.meadow, BIOME.canyon, BIOME.forest, BIOME.autumn_forest])
/**
 * (version 4) Now and then a dig site: a small patch of gravel (or the sand as it is) over the land
 * with a few disturbed blocks in it; under desert shrines and round wells, a few disturbed sand blocks.
 * Its own random stream, after everything else.
 */
const placeDigs = (out: Uint16Array, seed: number, cx: number, cz: number) => {
  const c = ctx(seed)
  const r = rng(hash3(c.si, cx, cz, 9900))
  const ox = cx * CHUNK
  const oz = cz * CHUNK
  const topAt = (lx: number, lz: number) => {
    for (let y = HEIGHT - 2; y > 1; y--) {
      const id = out[index(lx, y, lz)]
      if (id !== B.air && SOLID[id]) return y
      if (id !== B.air && !SOLID[id] && id !== B.short_grass) return -1
    }
    return -1
  }
  if (r() < 0.07) {
    const lx0 = 5 + Math.floor(r() * 6)
    const lz0 = 5 + Math.floor(r() * 6)
    const biome = biomeAt(seed, ox + lx0, oz + lz0, 2)
    if (DIG_BIOMES.has(biome)) {
      for (let dx = -2; dx <= 2; dx++)
        for (let dz = -2; dz <= 2; dz++) {
          if (Math.abs(dx) + Math.abs(dz) > 3) continue
          const lx = lx0 + dx
          const lz = lz0 + dz
          const y = topAt(lx, lz)
          if (y < SEA_LEVEL) continue
          const top = out[index(lx, y, lz)]
          const sandy = top === B.sand || top === B.red_sand
          if (!sandy && top !== B.grass_block && top !== B.dirt && top !== B.snowy_grass) continue
          if (out[index(lx, y + 1, lz)] === B.short_grass) out[index(lx, y + 1, lz)] = B.air
          const roll = r()
          if (sandy) out[index(lx, roll < 0.35 ? y : y - 1, lz)] = roll < 0.6 ? B.disturbed_sand : top
          else {
            out[index(lx, y, lz)] = B.gravel
            if (roll < 0.4) out[index(lx, y - 1, lz)] = B.disturbed_gravel
          }
        }
    }
  }
  for (const st of chunkStructures(seed, cx, cz)) {
    if (st.kind !== 'shrine' && st.kind !== 'well') continue
    for (let k = 0; k < 4; k++) {
      const lx = st.x - ox + Math.floor(r() * 7) - 3
      const lz = st.z - oz + Math.floor(r() * 7) - 3
      if (lx < 0 || lx >= CHUNK || lz < 0 || lz >= CHUNK) continue
      for (let y = st.y - 1; y > st.y - 5 && y > 1; y--)
        if (out[index(lx, y, lz)] === B.sand || out[index(lx, y, lz)] === B.sandstone) {
          out[index(lx, y, lz)] = B.disturbed_sand
          break
        }
    }
  }
}
