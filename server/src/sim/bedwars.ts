/**
 * BedWars (the user, 2026-12-17): four teams, each on a floating island with a bed, a generator and a
 * shop, round a middle island over the void. While a team's bed stands its players come back after
 * dying; once it is broken a death is final. The last team with anyone left wins.
 *
 *                         Red (north)
 *                             |
 *            diamond      [island]      diamond
 *                             |
 *   Yellow (west) [isl] -- [middle: jade] -- [isl] Green (east)
 *                             |
 *            diamond      [island]      diamond
 *                             |
 *                         Blue (south)
 *
 * Solo 8 and Doubles 8 (2026-12-22) play eight teams: two islands on each side (BwLayout below).
 *
 * Every island floats in the void (a fall is death). A glass room high over the middle is where players
 * wait for a match. The map is the same in every room (no seed): this module makes it, column by column,
 * and says what may be broken (only blocks players put down, and the other teams' beds) and built.
 *
 * Shared by the server (rooms/WorldRoom.ts, rooms/bedwars.ts, sim/worldgen.ts) and the browser (the
 * map's chunks, what may be broken or built, the shop's list).
 */
import { B, bedFoot, FACING_DIR, isBed } from './blocks.ts'
import { CHUNK } from './constants.ts'
import { BLOCK_DATA } from './content/index.ts'

/** fewest players a match starts with without bots (BW_BOTS=0; the seats: the match type's, sim/modes.ts) */
export const BW_MIN_PLAYERS = 2
/** a match not full this long after its first player came in gets bots in the empty seats (s; rooms/bots.ts) */
export const BOT_WAIT_SECONDS = 30
/** y of the islands' top blocks (players stand at BW_Y + 1) */
export const BW_Y = 40
/** y of the waiting room's glass floor */
export const WAIT_Y = 72
/** from the middle to each team island's middle (blocks) */
export const ISLAND_DIST = 40
/** the diamond islands' middles: (±DIAMOND_AT, ±DIAMOND_AT) */
export const DIAMOND_AT = 26
/** the middle island's size (an octagon this far from its middle along x and z) */
const MIDDLE_R = 12

/**
 * The map's layout (the user, 2026-12-22): four team islands (Solo, Doubles, 3v3v3v3, 4v4v4v4), or eight
 * (Solo 8, Doubles 8: sim/modes.ts). Eight are two on each side, side by side and facing the middle, so
 * every team is as far from it as the others; the middle island is bigger (every lane lands on it, a road
 * round it joins them) and the diamond islands sit out in the corners between the pairs. Bridges are as
 * long as with four. Every room's layout is in its world's generation options (`layout`), as its map is.
 */
export type BwLayout = 4 | 8
export const bwLayout = (n: unknown): BwLayout => (Number(n) === 8 ? 8 : 4)
/** eight islands: how far each pair's islands are from the middle, and either side of the map's axis */
const ISLAND_DIST_8 = 38
const PAIR_SIDE_8 = 13
const DIAMOND_AT_8 = 30
const MIDDLE_R_8 = 16
/** the map's chunks: every block column with |x|, |z| < MAP_HALF (only these are generated or loaded) */
export const MAP_HALF = 64
/** players build within |x|, |z| <= BUILD_HALF and BUILD_MIN_Y <= y <= BUILD_MAX_Y */
export const BUILD_HALF = 62
export const BUILD_MIN_Y = BW_Y - 12
export const BUILD_MAX_Y = BW_Y + 22
/** below this (feet) a player is lost in the void */
export const VOID_Y = BW_Y - 30
/** every player sees the whole map: the longest way across it (blocks) and in chunks (the browser's view) */
export const BW_VIEW = Math.ceil(Math.SQRT2 * MAP_HALF * 2) + 8
export const BW_VIEW_CHUNKS = Math.ceil(BW_VIEW / CHUNK) + 0.5
/** the look of grass and leaves (the map has no seed of its own) */
export const BW_LOOK_SEED = 0.13775

const blockId = (name: string) => {
  const d = BLOCK_DATA.find(b => b?.name === name)
  if (!d) throw new Error(`[bedwars] no block named ${name}`)
  return d.id
}

// ------------------------------------------------------------ teams

export type TeamId = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8
/** a team as players see it: the same in every layout */
export type TeamLook = {
  id: TeamId
  name: string
  /** the team's colour on screen */
  css: string
  /** the dye of its wool, glass and clay */
  dye: string
  bedBlock: number
  concrete: number
}
/** a team on the map: its look and its island (where depends on the layout) */
export type TeamDef = TeamLook & {
  /** its island's middle, and the way to the middle of the map (unit, along x or z) */
  cx: number
  cz: number
  fx: number
  fz: number
  /** its island's right hand (looking towards the middle) */
  rx: number
  rz: number
  /** facing (0..3: n e s w) of the way to the middle */
  facing: number
}
const look = (id: TeamId, name: string, css: string, dye: string, bed: string): TeamLook => ({ id, name, css, dye, bedBlock: blockId(bed), concrete: blockId(`${dye}_concrete`) })
/** every team (index id - 1), in the order players are shared out: the first four play in both layouts */
export const TEAM_LOOKS: readonly TeamLook[] = [
  look(1, 'Red', '#ff5a5a', 'red', 'bed'),
  look(2, 'Blue', '#5a8cff', 'blue', 'blue_bed'),
  look(3, 'Green', '#5ae05a', 'lime', 'lime_bed'),
  look(4, 'Yellow', '#ffd23c', 'yellow', 'yellow_bed'),
  look(5, 'Aqua', '#5ee0ff', 'light_blue', 'light_blue_bed'),
  look(6, 'Pink', '#ff7ac8', 'pink', 'pink_bed'),
  look(7, 'Orange', '#ff9a3c', 'orange', 'orange_bed'),
  look(8, 'Purple', '#b07cff', 'purple', 'purple_bed')
]
/** a team's look (name, colour, dye) by its id; undefined: none */
export const teamDef = (id: number): TeamLook | undefined => TEAM_LOOKS[id - 1]
const place = (id: TeamId, cx: number, cz: number, fx: number, fz: number): TeamDef => ({
  ...TEAM_LOOKS[id - 1],
  cx,
  cz,
  fx,
  fz,
  rx: -fz,
  rz: fx,
  facing: FACING_DIR.findIndex(([dx, dz]) => dx === fx && dz === fz)
})
/** four islands, one on each side (two teams first: Red and Blue face each other) */
const TEAMS_4: readonly TeamDef[] = [place(1, 0, -ISLAND_DIST, 0, 1), place(2, 0, ISLAND_DIST, 0, -1), place(3, ISLAND_DIST, 0, -1, 0), place(4, -ISLAND_DIST, 0, 1, 0)]
/** eight islands, two on each side; each team faces the next one in the list across the middle (1-2, 3-4, ...) */
const D8 = ISLAND_DIST_8
const S8 = PAIR_SIDE_8
const TEAMS_8: readonly TeamDef[] = [
  place(1, -S8, -D8, 0, 1),
  place(2, S8, D8, 0, -1),
  place(3, D8, -S8, -1, 0),
  place(4, -D8, S8, 1, 0),
  place(5, S8, -D8, 0, 1),
  place(6, -S8, D8, 0, -1),
  place(7, D8, S8, -1, 0),
  place(8, -D8, -S8, 1, 0)
]
/** the teams of a layout, in the order players are shared out */
export const bwTeams = (layout: BwLayout): readonly TeamDef[] => (layout === 8 ? TEAMS_8 : TEAMS_4)
/** team `id`'s island in a layout; undefined: no such team there */
export const teamAt = (id: number, layout: BwLayout): TeamDef | undefined => bwTeams(layout)[id - 1]

type Spot = { x: number; y: number; z: number }
/** a team island's block (u: right, v: towards the middle) */
const at = (t: TeamDef, u: number, v: number) => ({ x: t.cx + t.rx * u + t.fx * v, z: t.cz + t.rz * u + t.fz * v })
/** a team island's block by (u, v) as above (the bots find their way by it: rooms/bots.ts) */
export const islandCell = at

/** where a team's players (re)spawn (feet), and the yaw that looks to the middle */
export const teamSpawn = (t: TeamDef): Spot => {
  const p = at(t, 0, -2)
  return { x: p.x + 0.5, y: BW_Y + 1, z: p.z + 0.5 }
}
export const teamYaw = (t: TeamDef) => Math.atan2(-t.fx, -t.fz)
/** a team's bed: its foot and head blocks (y = BW_Y + 1) */
export const teamBed = (t: TeamDef) => ({ foot: at(t, 0, 3), head: at(t, 0, 4), y: BW_Y + 1 })
/** a team's shop stand (the lectern): right-click it, or stand near it, to buy */
export const teamShop = (t: TeamDef): Spot => ({ ...at(t, -4, -2), y: BW_Y + 1 })
/** a team's chest (across the spawn pad from the shop): only the team opens it while it is in the match */
export const teamChest = (t: TeamDef): Spot => ({ ...at(t, 4, -2), y: BW_Y + 1 })
/** a team's generator: iron and gold pile up here (feet level) */
export const teamGen = (t: TeamDef): Spot => {
  const p = at(t, 0, -6)
  return { x: p.x + 0.5, y: BW_Y + 1, z: p.z + 0.5 }
}
/** the diamond generators (one on each diagonal island: further out with eight islands) and the jade ones (on the middle island) */
const diamondGens = (at: number): readonly Spot[] => [-1, 1].flatMap(sx => [-1, 1].map(sz => ({ x: sx * at + 0.5, y: BW_Y + 1, z: sz * at + 0.5 })))
const DIAMOND_GENS_4 = diamondGens(DIAMOND_AT)
const DIAMOND_GENS_8 = diamondGens(DIAMOND_AT_8)
export const bwDiamondGens = (layout: BwLayout) => (layout === 8 ? DIAMOND_GENS_8 : DIAMOND_GENS_4)
export const JADE_GENS: readonly Spot[] = [-3, 3].map(x => ({ x: x + 0.5, y: BW_Y + 1, z: 0.5 }))
/** where players wait for a match (feet) */
export const WAIT_SPOT: Spot = { x: 0.5, y: WAIT_Y + 1, z: 0.5 }
/** where an eliminated player watches from (feet: high over the middle, flying) */
export const SPECTATE_SPOT: Spot = { x: 0.5, y: BW_Y + 24, z: 20.5 }

/** how far from its shop stand a player may buy (blocks, sideways) */
export const SHOP_REACH = 6
export const nearShop = (t: TeamDef, x: number, z: number) => {
  const s = teamShop(t)
  return Math.abs(x - (s.x + 0.5)) <= SHOP_REACH && Math.abs(z - (s.z + 0.5)) <= SHOP_REACH
}

// ------------------------------------------------------------ the map, column by column

const AIR = B.air
const GRASS = B.grass_block
const DIRT = B.dirt
const STONE = B.stone
const COBBLE = B.cobblestone
const MOSSY_COBBLE = blockId('mossy_cobblestone')
const SMOOTH = blockId('smooth_stone')
const BRICKS = blockId('stone_bricks')
const MOSSY = blockId('mossy_stone_bricks')
const CRACKED = blockId('cracked_stone_bricks')
const CHISELED = blockId('chiseled_stone_bricks')
const GLASS = blockId('glass')
const LANTERN = B.lantern
const HANGING_LANTERN = B.hanging_lantern
const IRON_BLOCK = blockId('iron_block')
const DIAMOND_BLOCK = blockId('diamond_block')
const JADE_BLOCK = blockId('jade_block')
const LECTERN = blockId('lectern')
// the middle hall's timber: oak posts, dark beams, pale panels, a clay-brick roof
const LOG = B.oak_log
const PLANKS = B.oak_planks
const BEAM = B.spruce_planks
const RIDGE = B.stripped_spruce_log
const PANEL = blockId('polished_limestone')
const ROOF = blockId('bricks')
const LEAVES = B.oak_leaves
/** a ladder hanging on the block to its north (+1 e, +2 s, +3 w: the side it hangs on) */
const LADDER = B.ladder_n
const TUFT = B.short_grass
const FERN = B.fern
const ROSE = B.rose
const DRY_SHRUB = B.dry_shrub
const GUMDROP = B.button_mushroom
const CACTUS = blockId('cactus')
const SNOW = blockId('snow_block')
const JACK = B.jack_o_lantern_n
const CANDY_LAMP = blockId('pink_glow_lamp')
/** the maps' plants: they break, and a block may be put in their place (bwPlaced) */
const PLANTS = new Set<number>([TUFT, FERN, ROSE, DRY_SHRUB, GUMDROP])

// ------------------------------------------------------------ the maps (the user, 2026-12-22)

/**
 * What a map is made of. Every map has the same islands, ways and spots (the bots, the rules and the
 * generators depend on them): only the blocks and the decorations off the ways change.
 */
type Theme = {
  name: string
  /** its colour on screen (the board, the new map's title) */
  css: string
  /** the land's top, and (rate in 100) cells of other blocks in it */
  top: number
  specks: readonly number[]
  speckRate: number
  /** under the top, deeper in, and the underside's point (most, some) */
  soil: number
  deep: number
  rubble: readonly [number, number]
  /** the cliffs round the edges (most, some, a few); strata: in bands by height instead */
  cliff: readonly [number, number, number]
  strata?: readonly number[]
  /** the middle island's paths (as the cliffs) */
  path: readonly [number, number, number]
  /** the generators' pads; the diamond islands' carved pad and pillars (bottom, middle; the carved block on top) */
  pad: number
  carved: number
  pillar: readonly [number, number]
  /** what grows on the top (most, some, a few) and how much of the usual */
  plants: readonly [number, number, number]
  plantScale: number
  /** the middle hall: its posts (striped by height), upper floor, beams, ridge, panels, roof, windows, ground floor */
  post: readonly [number, number]
  planks: number
  beam: number
  ridge: number
  panel: number
  roof: number
  glass: number
  floor: number
  /** the trees on the floating rocks */
  trunk: number
  leaves: number
  /** the team corner posts' middle block (0: the team's colour) */
  stripe: number
  /** what stands on each team island beside the bed, off every way across it */
  deco: '' | 'lollipop' | 'snowman' | 'cactus'
}

const blk = blockId
/** the maps, by number (the room's `map`; a new one at random for every match: rooms/bedwars.ts) */
const THEMES: readonly Theme[] = [
  {
    name: 'Sky Gardens',
    css: '#8fe37a',
    top: GRASS,
    specks: [],
    speckRate: 0,
    soil: DIRT,
    deep: STONE,
    rubble: [COBBLE, MOSSY_COBBLE],
    cliff: [BRICKS, MOSSY, CRACKED],
    path: [BRICKS, MOSSY, CRACKED],
    pad: SMOOTH,
    carved: CHISELED,
    pillar: [BRICKS, BRICKS],
    plants: [TUFT, FERN, ROSE],
    plantScale: 1,
    post: [LOG, LOG],
    planks: PLANKS,
    beam: BEAM,
    ridge: RIDGE,
    panel: PANEL,
    roof: ROOF,
    glass: GLASS,
    floor: BRICKS,
    trunk: LOG,
    leaves: LEAVES,
    stripe: 0,
    deco: ''
  },
  // frosting on chocolate cake over clouds: candy-striped posts, lollipops, gumdrops, sprinkles
  {
    name: 'Candy Clouds',
    css: '#ff8fd0',
    top: blk('pink_concrete'),
    specks: [blk('white_concrete'), blk('magenta_concrete'), blk('light_blue_concrete'), blk('orange_concrete')],
    speckRate: 9,
    soil: blk('white_concrete'),
    deep: blk('brown_terracotta'),
    rubble: [blk('cloud_block'), blk('cloud_block')],
    cliff: [blk('brown_terracotta'), blk('brown_concrete'), blk('white_concrete')],
    strata: [blk('brown_terracotta'), blk('brown_terracotta'), blk('white_concrete'), blk('brown_concrete'), blk('brown_concrete'), blk('pink_terracotta')],
    path: [blk('white_concrete'), blk('white_terracotta'), blk('white_concrete')],
    pad: blk('white_concrete'),
    carved: blk('magenta_concrete'),
    pillar: [blk('white_concrete'), blk('pink_concrete')],
    plants: [AIR, GUMDROP, AIR],
    plantScale: 1,
    post: [blk('white_concrete'), blk('pink_concrete')],
    planks: blk('brown_terracotta'),
    beam: blk('brown_concrete'),
    ridge: blk('pink_concrete'),
    panel: blk('white_concrete'),
    roof: blk('brown_concrete'),
    glass: blk('pink_stained_glass'),
    floor: blk('white_terracotta'),
    trunk: blk('white_concrete'),
    leaves: blk('pink_concrete'),
    stripe: blk('white_concrete'),
    deco: 'lollipop'
  },
  // snow on packed ice: a spruce lodge in the middle, snowmen watching the beds
  {
    name: 'Frost Peaks',
    css: '#a8e6ff',
    top: B.snowy_grass,
    specks: [SNOW],
    speckRate: 18,
    soil: DIRT,
    deep: STONE,
    rubble: [STONE, blk('packed_ice')],
    cliff: [blk('packed_ice'), SNOW, STONE],
    path: [blk('packed_ice'), blk('packed_ice'), SNOW],
    pad: SMOOTH,
    carved: blk('quartz_block'),
    pillar: [blk('packed_ice'), blk('packed_ice')],
    plants: [AIR, FERN, AIR],
    plantScale: 1,
    post: [B.spruce_log, B.spruce_log],
    planks: B.spruce_planks,
    beam: B.stripped_spruce_log,
    ridge: SNOW,
    panel: blk('white_plaster'),
    roof: SNOW,
    glass: blk('light_blue_stained_glass'),
    floor: blk('packed_ice'),
    trunk: B.spruce_log,
    leaves: B.spruce_leaves,
    stripe: 0,
    deco: 'snowman'
  },
  // sand on banded clay: a palm-wood market hall, cacti and dry shrubs
  {
    name: 'Desert Ruins',
    css: '#ffc46b',
    top: B.sand,
    specks: [B.red_sand],
    speckRate: 7,
    soil: blk('sandstone'),
    deep: blk('sandstone'),
    rubble: [blk('terracotta'), blk('red_sandstone')],
    cliff: [blk('sandstone'), blk('red_sandstone'), blk('smooth_sandstone')],
    strata: [blk('sandstone'), blk('sandstone'), blk('orange_terracotta'), blk('terracotta'), blk('red_sandstone'), blk('smooth_sandstone')],
    path: [blk('smooth_sandstone'), blk('sandstone'), blk('red_sandstone')],
    pad: blk('smooth_sandstone'),
    carved: blk('red_sandstone'),
    pillar: [blk('sandstone'), blk('sandstone')],
    plants: [DRY_SHRUB, AIR, DRY_SHRUB],
    plantScale: 0.3,
    post: [B.palm_log, B.palm_log],
    planks: B.palm_planks,
    beam: B.stripped_palm_log,
    ridge: blk('smooth_sandstone'),
    panel: blk('sandstone'),
    roof: blk('orange_terracotta'),
    glass: blk('orange_stained_glass'),
    floor: blk('smooth_sandstone'),
    trunk: B.palm_log,
    leaves: B.palm_leaves,
    stripe: 0,
    deco: 'cactus'
  }
]
/** the maps' names, by number */
export const BW_MAPS: readonly string[] = THEMES.map(t => t.name)
export const BW_MAP_CSS: readonly string[] = THEMES.map(t => t.css)
export const bwMapName = (map: number) => BW_MAPS[map] ?? BW_MAPS[0]
/** a map at random, not `not` when there is another (a new one for every match) */
export const bwRandomMap = (not = -1) => {
  const n = BW_MAPS.length
  if (not < 0 || not >= n || n < 2) return Math.floor(Math.random() * n)
  const m = Math.floor(Math.random() * (n - 1))
  return m >= not ? m + 1 : m
}

/** the map being made (fillColumn sets it; everything below runs synchronously inside it) */
let T: Theme = THEMES[0]

/** the column's blocks from COL_Y0 up (everything else is air) */
const COL_Y0 = BW_Y - 12
const COL_H = WAIT_Y + 6 - COL_Y0
const col = new Uint16Array(COL_H)
const put = (y: number, block: number) => (col[y - COL_Y0] = block)

/** a fixed number 0..99 for a cell: the map's variety, the same on the server and in every browser */
const cellHash = (x: number, y: number, z: number) => {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 1274126177)
  h = Math.imul(h ^ (h >>> 13), 1103515245)
  return ((h ^ (h >>> 16)) >>> 0) % 100
}
/** a cliff block: the map's cliff stone, some of the second kind, a few of the third (or its bands) */
const cliff = (x: number, y: number, z: number) => {
  const h = cellHash(x, y, z)
  const s = T.strata
  if (s) return h < 8 ? T.cliff[1] : s[((y % s.length) + s.length) % s.length]
  return h < 22 ? T.cliff[1] : h < 34 ? T.cliff[2] : T.cliff[0]
}
/** a path block on the middle island (as a cliff block) */
const path = (x: number, y: number, z: number) => {
  const h = cellHash(x, y, z)
  return h < 22 ? T.path[1] : h < 34 ? T.path[2] : T.path[0]
}
/** the land's top block at (x, z): the map's top, now and then a speck of another */
const landTop = (x: number, z: number) => {
  if (!T.speckRate) return T.top
  const h = cellHash(x, 3, z)
  return h < T.speckRate ? T.specks[h % T.specks.length] : T.top
}
/** what grows on a top cell: the map's commonest plant (rate in 100, scaled for the map), now and then
 *  another, else nothing; nothing on a speck */
const plantAt = (x: number, z: number, rate: number, top: number) => {
  if (top !== T.top) return AIR
  const h = cellHash(x, 7, z)
  const r = rate * T.plantScale
  return h < r ? T.plants[0] : h < r + 3 ? T.plants[1] : h < r + 5 ? T.plants[2] : AIR
}
/** the deep underside's stone (most, some) */
const rubble = (x: number, y: number, z: number) => (cellHash(x, y, z) < 30 ? T.rubble[1] : T.rubble[0])

/** a team island's outline, `k` blocks in from its edge (k = 0: the top; the island narrows downwards) */
const inIsle = (u: number, v: number, k: number) => Math.abs(u) <= 6 - k && v >= -7 + k && v <= 6 - k && !(k === 0 && Math.abs(u) === 6 && (v === -7 || v === 6))

/** a team island's decoration (the map's), on the top at y, beside the bed and off every way across the island */
const decoration = (t: TeamDef, y: number) => {
  if (T.deco === 'lollipop') {
    put(y + 1, T.trunk)
    put(y + 2, T.trunk)
    put(y + 3, CANDY_LAMP)
  } else if (T.deco === 'snowman') {
    put(y + 1, SNOW)
    put(y + 2, SNOW)
    // (its face to the team's spawn)
    put(y + 3, JACK + ((t.facing + 2) % 4))
  } else if (T.deco === 'cactus') {
    put(y + 1, CACTUS)
    put(y + 2, CACTUS)
  }
}

/** a team island's two small trees (the map's), at the back corners either side of the generator: (TREE_U, TREE_V), a plus of leaves round the top */
const TREE_U = 3
const TREE_V = -6

const teamColumn = (t: TeamDef, u: number, v: number, x: number, z: number) => {
  if (!inIsle(u, v, 0)) return false
  const y = BW_Y
  const au = Math.abs(u)
  const deco = T.deco !== '' && au === 5 && v === 1
  const rim = !inIsle(u, v, 1)
  // the top: the land, edged with the map's path stone; paths from the spawn pad to the bed, the generator,
  // the shop and the chest; the spawn pad in the team's colour; the generator's pad
  let top = deco ? T.top : landTop(x, z)
  if (rim || (u === 0 && v >= 0 && v <= 2) || (u === 0 && v === -4) || (au >= 2 && au <= 3 && v === -2)) top = path(x, y, z)
  if (au <= 1 && v >= -3 && v <= -1) top = t.concrete
  if (au <= 1 && v >= -7 && v <= -5) top = u === 0 && v === -6 ? IRON_BLOCK : T.pad
  put(y, top)
  // the sides: a cliff round the edge, earth inside; under it the island narrows to a point
  for (let d = 1; d <= 3; d++) put(y - d, rim ? cliff(x, y - d, z) : d < 3 ? T.soil : T.deep)
  for (let k = 1; k <= 6; k++) {
    if (!inIsle(u, v, k)) break
    const yy = y - 3 - k
    put(yy, k >= 5 ? rubble(x, yy, z) : k <= 2 && !inIsle(u, v, k + 1) ? cliff(x, yy, z) : T.deep)
  }
  // posts in the team's colour at the corners, lanterns on top
  if (au === 5 && (v === -6 || v === 5)) {
    put(y + 1, t.concrete)
    put(y + 2, T.stripe || t.concrete)
    put(y + 3, LANTERN)
    return true
  }
  if (deco) {
    decoration(t, y)
    return true
  }
  // the trees: a trunk three high, leaves over it and round its top (above a player's head)
  const td = Math.abs(au - TREE_U) + Math.abs(v - TREE_V)
  if (td === 0) {
    for (let h = 1; h <= 3; h++) put(y + h, T.trunk)
    put(y + 4, T.leaves)
    put(y + 5, T.leaves)
    return true
  }
  if (td === 1) {
    put(y + 3, T.leaves)
    put(y + 4, T.leaves)
    return true
  }
  // the shop stand, and the team's chest across the spawn pad (its front to the pad)
  if (u === -4 && v === -2) put(y + 1, LECTERN)
  else if (u === 4 && v === -2) put(y + 1, B.chest_n + Math.max(0, FACING_DIR.findIndex(([dx, dz]) => dx === -t.rx && dz === -t.rz)))
  // the bed: its head towards the middle
  else if (u === 0 && (v === 3 || v === 4)) {
    const foot = bedFoot(t.bedBlock, t.facing)
    put(y + 1, v === 3 ? foot : foot + 4)
  }
  // plants, off the pads, round the bed, the shop and the chest
  else if (au >= 2 && !(au === 2 && v >= 1) && !(au >= 3 && au <= 5 && v >= -3 && v <= -1)) put(y + 1, plantAt(x, z, 16, top))
  return true
}

/** a diamond island: `r` blocks round its middle, the corners cut */
const inDiamond = (ax: number, az: number, r: number) => ax <= r && az <= r && ax + az <= r + 2
const diamondColumn = (dx: number, dz: number, x: number, z: number) => {
  const ax = Math.abs(dx)
  const az = Math.abs(dz)
  if (!inDiamond(ax, az, 4)) return false
  // the generator on a carved pad, the land round it, a cliff under the edge
  const top = ax <= 1 && az <= 1 ? (ax === 0 && az === 0 ? DIAMOND_BLOCK : T.carved) : landTop(x, z)
  put(BW_Y, top)
  const rim = !inDiamond(ax, az, 3)
  put(BW_Y - 1, rim ? cliff(x, BW_Y - 1, z) : T.soil)
  put(BW_Y - 2, rim ? cliff(x, BW_Y - 2, z) : T.soil)
  for (let k = 1; k <= 4; k++) {
    if (!inDiamond(ax, az, 4 - k)) break
    const yy = BW_Y - 2 - k
    put(yy, k === 4 ? rubble(x, yy, z) : k === 1 && !inDiamond(ax, az, 2) ? cliff(x, yy, z) : T.deep)
  }
  // four pillars round the generator, lanterns on top
  if (ax === 2 && az === 2) {
    put(BW_Y + 1, T.pillar[0])
    put(BW_Y + 2, T.pillar[1])
    put(BW_Y + 3, T.carved)
    put(BW_Y + 4, LANTERN)
  } else if (ax > 1 || az > 1) put(BW_Y + 1, plantAt(x, z, 14, top))
  return true
}

/** the middle island: an octagon `r` across from its middle */
const inMiddle = (ax: number, az: number, r: number) => ax <= r && az <= r && ax + az <= r * 1.42
/** the hall over the jade generators: its walls' half-lengths, and its upper floor */
const HALL_X = 7
const HALL_Z = 5
const HALL_FLOOR = BW_Y + 6

/**
 * The middle's hall: open on every side below (the jade generators under it), an upper floor up two
 * ladders, timber walls with a band of windows and a doorway at each end, a steep roof along x.
 */
const hallColumn = (x: number, z: number, ax: number, az: number) => {
  const F = HALL_FLOOR
  const inside = ax <= HALL_X && az <= HALL_Z
  const endWall = ax === HALL_X && az <= HALL_Z
  const sideWall = az === HALL_Z && ax <= HALL_X
  const ladder = x === 0 && az === HALL_Z - 1
  // the pillars below: the corners and the middle of each long side
  if (sideWall && (ax === 0 || ax === HALL_X)) for (let y = BW_Y + 1; y < F; y++) put(y, T.post[y & 1])
  // the ladders up, on the middle pillars
  if (ladder) for (let y = BW_Y + 1; y <= F + 1; y++) put(y, LADDER + (z < 0 ? 0 : 2))
  else if (inside) put(F, endWall || sideWall ? T.beam : T.planks)
  // lanterns: hung under the floor, standing in the upper room's corners
  if (az === 0 && (ax === 0 || ax === 5)) put(F - 1, HANGING_LANTERN)
  if (ax === HALL_X - 1 && az === HALL_Z - 1) put(F + 1, LANTERN)
  // the upper walls: posts, panels, a band of windows; a doorway in each end
  if (endWall || sideWall)
    for (let y = F + 1; y <= F + 3; y++) {
      let b = T.panel
      if ((sideWall && (ax === 0 || ax === 4 || ax === HALL_X)) || (endWall && az === HALL_Z)) b = T.post[y & 1]
      else if (endWall && az <= 1) b = y <= F + 2 ? AIR : T.beam
      else if (y === F + 2 && (sideWall || az >= 3)) b = T.glass
      put(y, b)
    }
  // the top beams
  if (endWall || sideWall) put(F + 4, T.beam)
  // the roof: a row a step up and in on each side, the ridge over the middle; the ends filled in under it
  if (ax <= HALL_X + 1) {
    const h = 6 - az
    if (h >= 0) put(F + 4 + h, h === 6 ? T.ridge : T.roof)
    if (ax === HALL_X) for (let k = 1; k < h; k++) put(F + 4 + k, k === 2 && az === 0 ? T.glass : T.panel)
  }
}

/** on the eight-island road (one side of it: |a| = ring) or a spoke along a = 0 out to it */
const onRing = (a: number, b: number, ring: number) => Math.abs(a - ring) <= 1 || (a <= 1 && b <= ring)
/**
 * The middle island, `R` across from its middle (MIDDLE_R; eight islands: MIDDLE_R_8). Its paths: out to the
 * four sides (four islands), or a road round the hall that every lane lands on (eight: `ring` from the middle).
 */
const middleColumn = (x: number, z: number, R: number, ring: number) => {
  const ax = Math.abs(x)
  const az = Math.abs(z)
  if (!inMiddle(ax, az, R)) return false
  const hall = ax <= HALL_X && az <= HALL_Z
  // eight: the road's four sides, joined across the corners, and four spokes in to the hall
  const onPath = !hall && (ring ? onRing(ax, az, ring) || onRing(az, ax, ring) || (ax >= 9 && az >= 9 && Math.abs(ax + az - ring - 8) <= 1) : ax <= 1 || az <= 1)
  // the top: the land; the paths; the hall's floor with the jade generators' pads
  let top = landTop(x, z)
  if (hall) top = az <= 1 && ax >= 2 && ax <= 4 ? (az === 0 && ax === 3 ? JADE_BLOCK : T.pad) : T.floor
  else if (onPath) top = path(x, BW_Y, z)
  put(BW_Y, top)
  // the sides: a cliff; under it the island narrows to a point (as deep for a bigger one)
  const rim = !inMiddle(ax, az, R - 1)
  for (let d = 1; d <= 3; d++) put(BW_Y - d, rim ? cliff(x, BW_Y - d, z) : d < 3 ? T.soil : T.deep)
  const step = 1.35 * (R / MIDDLE_R)
  for (let j = 1; j <= 8; j++) {
    const r = R - 1 - j * step
    if (!inMiddle(ax, az, r)) break
    const yy = BW_Y - 3 - j
    put(yy, j >= 7 ? rubble(x, yy, z) : j <= 2 && !inMiddle(ax, az, r - 1) ? cliff(x, yy, z) : T.deep)
  }
  if (ax <= HALL_X + 1 && az <= HALL_Z + 1) hallColumn(x, z, ax, az)
  else if (!hall && !onPath) put(BW_Y + 1, plantAt(x, z, 12, top))
  return true
}

/** rocks floating high between the islands, off the ways players bridge (some with a tree); each layout its own */
type Rock = { x: number; z: number; y: number; r: number; tree: boolean }
const ROCKS_8: readonly Rock[] = [
  // out between each side's two islands, and over the gaps between the lanes
  { x: 0, z: -47, y: BW_Y + 14, r: 3, tree: true },
  { x: 47, z: 0, y: BW_Y + 12, r: 3, tree: true },
  { x: 0, z: 47, y: BW_Y + 15, r: 3, tree: true },
  { x: -47, z: 0, y: BW_Y + 13, r: 3, tree: true },
  { x: 0, z: -24, y: BW_Y + 12, r: 2, tree: false },
  { x: 24, z: 0, y: BW_Y + 13, r: 2, tree: false },
  { x: 0, z: 24, y: BW_Y + 12, r: 2, tree: false },
  { x: -24, z: 0, y: BW_Y + 13, r: 2, tree: false },
  { x: 41, z: -41, y: BW_Y + 10, r: 2, tree: false },
  { x: 41, z: 41, y: BW_Y + 11, r: 2, tree: false },
  { x: -41, z: 41, y: BW_Y + 10, r: 2, tree: false },
  { x: -41, z: -41, y: BW_Y + 11, r: 2, tree: false }
]
const ROCKS_4: readonly Rock[] = [
  { x: 14, z: -44, y: BW_Y + 14, r: 3, tree: true },
  { x: 44, z: 14, y: BW_Y + 12, r: 3, tree: true },
  { x: -14, z: 44, y: BW_Y + 15, r: 3, tree: true },
  { x: -44, z: -14, y: BW_Y + 13, r: 3, tree: true },
  { x: -13, z: -47, y: BW_Y + 10, r: 2, tree: false },
  { x: 47, z: -13, y: BW_Y + 11, r: 2, tree: false },
  { x: 13, z: 47, y: BW_Y + 10, r: 2, tree: false },
  { x: -47, z: 13, y: BW_Y + 11, r: 2, tree: false },
  { x: 17, z: 7, y: BW_Y + 12, r: 2, tree: false },
  { x: -7, z: 17, y: BW_Y + 13, r: 2, tree: false },
  { x: -17, z: -7, y: BW_Y + 12, r: 2, tree: false },
  { x: 7, z: -17, y: BW_Y + 13, r: 2, tree: false }
]
const rockColumn = (x: number, z: number, rocks: readonly Rock[]) => {
  let any = false
  for (const k of rocks) {
    const dx = x - k.x
    const dz = z - k.z
    const d2 = dx * dx + dz * dz
    if (d2 > k.r * k.r + 1) continue
    any = true
    // the land on top, earth, then stone to a rough point
    put(k.y, T.top)
    const depth = 1 + Math.round((k.r + 0.5 - Math.sqrt(d2)) * 1.5)
    for (let i = 1; i <= depth; i++) put(k.y - i, i === 1 ? T.soil : cellHash(x, k.y - i, z) < 25 ? T.rubble[1] : T.deep)
    const ax = Math.abs(dx)
    const az = Math.abs(dz)
    if (k.tree && ax + az <= 2) {
      // a small tree in the middle (the map's: oak, spruce, palm, a cotton-candy lollipop)
      if (ax + az === 0) {
        for (let y = k.y + 1; y <= k.y + 3; y++) put(y, T.trunk)
        put(k.y + 4, T.leaves)
        put(k.y + 5, T.leaves)
      } else {
        put(k.y + 3, T.leaves)
        if (ax + az === 1) put(k.y + 4, T.leaves)
      }
    } else put(k.y + 1, plantAt(x, z, 24, T.top))
  }
  return any
}

/** the waiting room's floor: a ring of the eight teams' colours (an eighth each), a white star in the middle */
const WAIT_RING = TEAM_LOOKS.map(t => blockId(`${t.dye}_stained_glass`))
const WAIT_STAR = blockId('white_stained_glass')
/**
 * The waiting room, high over the middle (players drop into it from the sky): a glass floor (the map shows
 * through it) with the teams' ring and a star, glass walls round it, a pillar with a lantern on each corner
 */
const waitColumn = (x: number, z: number) => {
  const ax = Math.abs(x)
  const az = Math.abs(z)
  if (ax > 7 || az > 7) return false
  const ring = Math.max(ax, az)
  // (the eighth of the ring a cell is in, counted round from the east, whole numbers only: the same everywhere)
  const eighth = z < 0 ? (x >= 0 ? (ax > az ? 0 : 1) : az > ax ? 2 : 3) : x < 0 ? (ax > az ? 4 : 5) : az > ax ? 6 : 7
  const star = ring <= 3 && (ax === 0 || az === 0 || (ax === az && ring <= 2))
  put(WAIT_Y, ring === 5 ? WAIT_RING[eighth] : star ? WAIT_STAR : GLASS)
  if (ax === 7 && az === 7) {
    for (let y = WAIT_Y + 1; y <= WAIT_Y + 3; y++) put(y, T.pillar[y & 1])
    put(WAIT_Y + 4, LANTERN)
  } else if (ring === 7) for (let y = WAIT_Y + 1; y <= WAIT_Y + 3; y++) put(y, GLASS)
  return true
}

/** fill `col` with column (x, z) of map `map` in `layout`; false: nothing there (all air) */
const fillColumn = (x: number, z: number, map: number, layout: BwLayout) => {
  col.fill(AIR)
  if (Math.abs(x) >= MAP_HALF || Math.abs(z) >= MAP_HALF) return false
  T = THEMES[map] ?? THEMES[0]
  const eight = layout === 8
  let any = waitColumn(x, z)
  any = (eight ? middleColumn(x, z, MIDDLE_R_8, PAIR_SIDE_8) : middleColumn(x, z, MIDDLE_R, 0)) || any
  for (const t of bwTeams(layout)) {
    const dx = x - t.cx
    const dz = z - t.cz
    if (Math.abs(dx) > 7 || Math.abs(dz) > 7) continue
    any = teamColumn(t, dx * t.rx + dz * t.rz, dx * t.fx + dz * t.fz, x, z) || any
  }
  const da = eight ? DIAMOND_AT_8 : DIAMOND_AT
  const ddx = x - Math.sign(x) * da
  const ddz = z - Math.sign(z) * da
  if (x !== 0 && z !== 0) any = diamondColumn(ddx, ddz, x, z) || any
  any = rockColumn(x, z, eight ? ROCKS_8 : ROCKS_4) || any
  return any
}

/** map `map`'s block at (x, y, z) in `layout` as made (before anyone built or broke anything) */
export const bwBlock = (x: number, y: number, z: number, map: number, layout: BwLayout) => {
  if (y < COL_Y0 || y >= COL_Y0 + COL_H) return AIR
  return fillColumn(x, z, map, layout) ? col[y - COL_Y0] : AIR
}

/** generate chunk (cx, cz) of map `map` in `layout` into `out` (index(lx, y, lz) gives the cell) */
export const generateBedwars = (cx: number, cz: number, out: Uint16Array, index: (lx: number, y: number, lz: number) => number, map = 0, layout: BwLayout = 4) => {
  out.fill(AIR)
  if (!bwChunkUsed(cx, cz)) return
  for (let lz = 0; lz < CHUNK; lz++)
    for (let lx = 0; lx < CHUNK; lx++) {
      if (!fillColumn(cx * CHUNK + lx, cz * CHUNK + lz, map, layout)) continue
      for (let k = 0; k < COL_H; k++) if (col[k] !== AIR) out[index(lx, COL_Y0 + k, lz)] = col[k]
    }
}

/** is chunk (cx, cz) part of the map? (the rest is void: never generated, loaded or drawn) */
export const bwChunkUsed = (cx: number, cz: number) => {
  const x0 = cx * CHUNK
  const z0 = cz * CHUNK
  return x0 + CHUNK > -MAP_HALF && x0 < MAP_HALF && z0 + CHUNK > -MAP_HALF && z0 < MAP_HALF
}

// ------------------------------------------------------------ rules

const genSpots = (layout: BwLayout): readonly Spot[] => [...bwTeams(layout).map(teamGen), ...bwDiamondGens(layout), ...JADE_GENS]
const GEN_SPOTS_4 = genSpots(4)
const GEN_SPOTS_8 = genSpots(8)
/** would a block at (x, y, z) cover a generator (its cell or the ones round it, two high)? */
const onGenerator = (x: number, y: number, z: number, layout: BwLayout) => {
  for (const g of layout === 8 ? GEN_SPOTS_8 : GEN_SPOTS_4) if (Math.abs(x - Math.floor(g.x)) <= 1 && Math.abs(z - Math.floor(g.z)) <= 1 && y >= g.y && y <= g.y + 1) return true
  return false
}

/** may a block be put at (x, y, z) in `layout`? Inside the build area, never on a generator or in the waiting room */
export const bwMayPlace = (x: number, y: number, z: number, layout: BwLayout) =>
  Math.abs(x) <= BUILD_HALF && Math.abs(z) <= BUILD_HALF && y >= BUILD_MIN_Y && y <= BUILD_MAX_Y && !onGenerator(x, y, z, layout)

/**
 * May the block at (x, y, z) of map `map` in `layout` be broken: one a player put there, or one of the map's
 * plants (a block may be put in a plant's place too, and broken again). The rest of the map stays.
 */
export const bwPlaced = (x: number, y: number, z: number, map: number, layout: BwLayout) => {
  const m = bwBlock(x, y, z, map, layout)
  return m === AIR || PLANTS.has(m)
}

/** blocks a blast orb does not break (glass of any colour, obsidian, beds; the map's blocks never break anyway) */
const BLAST_PROOF = new Set<number>([GLASS, blockId('obsidian'), ...TEAM_LOOKS.map(t => blockId(`${t.dye}_stained_glass`))])
export const bwBlastProof = (id: number) => BLAST_PROOF.has(id) || isBed(id)

/** the team whose chest is at (x, y, z) in `layout` (0: none) */
export const bwChestTeam = (x: number, y: number, z: number, layout: BwLayout): number => {
  if (y !== BW_Y + 1) return 0
  for (const t of bwTeams(layout)) {
    const c = teamChest(t)
    if (x === c.x && z === c.z) return t.id
  }
  return 0
}

/** the team whose bed is (or was) at (x, y, z) in `layout` (0: none) */
export const bwBedTeam = (x: number, y: number, z: number, layout: BwLayout): number => {
  if (y !== BW_Y + 1) return 0
  for (const t of bwTeams(layout)) {
    const b = teamBed(t)
    if ((x === b.foot.x && z === b.foot.z) || (x === b.head.x && z === b.head.z)) return t.id
  }
  return 0
}

// ------------------------------------------------------------ the shop

/** what things cost: the generators' iron and gold, the diamond and jade islands' gems */
export type Currency = 'iron_ingot' | 'gold_ingot' | 'diamond' | 'jade'
export const CURRENCIES: readonly Currency[] = ['iron_ingot', 'gold_ingot', 'diamond', 'jade']
export const CURRENCY_NAME: Record<Currency, string> = { iron_ingot: 'Iron', gold_ingot: 'Gold', diamond: 'Diamond', jade: 'Jade' }
export const CURRENCY_CSS: Record<Currency, string> = { iron_ingot: '#e8e8e8', gold_ingot: '#ffcc33', diamond: '#5ee8e8', jade: '#4cd964' }

export type ShopTab = 'blocks' | 'combat' | 'tools' | 'utility' | 'upgrades'
export const SHOP_TABS: readonly { id: ShopTab; name: string }[] = [
  { id: 'blocks', name: 'Blocks' },
  { id: 'combat', name: 'Combat' },
  { id: 'tools', name: 'Tools' },
  { id: 'utility', name: 'Utility' },
  { id: 'upgrades', name: 'Upgrades' }
]
/** kept for good (armour, shears) or upgraded in steps (swords, pickaxes, axes) */
export type ShopKind = 'sword' | 'armor' | 'pickaxe' | 'axe' | 'shears'
export type ShopEntry = {
  name: string
  /** the item given ('{c}': the team's dye) */
  item: string
  count: number
  cost: Currency
  price: number
  tab: ShopTab
  kind?: ShopKind
  /** swords 1-3, armour 1-3, pickaxes and axes 1-4: the step this buys */
  tier?: number
  /** enchantments the item comes with (the knockback stick, the better bows) */
  ench?: Record<string, number>
  /** a line under its name in the shop */
  note?: string
}
export const SWORDS = ['wooden_sword', 'stone_sword', 'iron_sword', 'diamond_sword'] as const
/** the leggings' and boots' metal per armour tier (the helmet and chestplate are always leather) */
export const ARMOR_METAL = ['leather', 'copper', 'iron', 'diamond'] as const
export const PICKAXES = ['', 'wooden_pickaxe', 'stone_pickaxe', 'iron_pickaxe', 'diamond_pickaxe'] as const
export const AXES = ['', 'wooden_axe', 'stone_axe', 'iron_axe', 'diamond_axe'] as const

export const SHOP: readonly ShopEntry[] = [
  { name: 'Wool', item: '{c}_wool', count: 16, cost: 'iron_ingot', price: 4, tab: 'blocks' },
  { name: 'Hard Clay', item: '{c}_terracotta', count: 16, cost: 'iron_ingot', price: 12, tab: 'blocks' },
  { name: 'Tough Glass', item: '{c}_stained_glass', count: 4, cost: 'iron_ingot', price: 12, tab: 'blocks' },
  { name: 'Sandstone', item: 'sandstone', count: 12, cost: 'iron_ingot', price: 24, tab: 'blocks' },
  { name: 'Oak Planks', item: 'oak_planks', count: 16, cost: 'gold_ingot', price: 4, tab: 'blocks' },
  { name: 'Ladder', item: 'ladder', count: 8, cost: 'iron_ingot', price: 4, tab: 'blocks' },
  { name: 'Obsidian', item: 'obsidian', count: 4, cost: 'jade', price: 4, tab: 'blocks' },
  { name: 'Stone Sword', item: 'stone_sword', count: 1, cost: 'iron_ingot', price: 10, tab: 'combat', kind: 'sword', tier: 1 },
  { name: 'Iron Sword', item: 'iron_sword', count: 1, cost: 'gold_ingot', price: 7, tab: 'combat', kind: 'sword', tier: 2 },
  { name: 'Diamond Sword', item: 'diamond_sword', count: 1, cost: 'jade', price: 4, tab: 'combat', kind: 'sword', tier: 3 },
  { name: 'Copper Armour', item: 'copper_boots', count: 1, cost: 'iron_ingot', price: 30, tab: 'combat', kind: 'armor', tier: 1 },
  { name: 'Iron Armour', item: 'iron_boots', count: 1, cost: 'gold_ingot', price: 12, tab: 'combat', kind: 'armor', tier: 2 },
  { name: 'Diamond Armour', item: 'diamond_boots', count: 1, cost: 'jade', price: 6, tab: 'combat', kind: 'armor', tier: 3 },
  { name: 'Knockback Stick', item: 'knockback_stick', count: 1, cost: 'gold_ingot', price: 5, tab: 'combat', ench: { gale: 1 }, note: 'Knocks enemies far' },
  { name: 'Bow', item: 'bow', count: 1, cost: 'gold_ingot', price: 12, tab: 'combat' },
  { name: 'Power Bow', item: 'bow', count: 1, cost: 'gold_ingot', price: 24, tab: 'combat', ench: { longshot: 1 }, note: 'Arrows hit harder' },
  { name: 'Punch Bow', item: 'bow', count: 1, cost: 'jade', price: 6, tab: 'combat', ench: { longshot: 1, thrust: 1 }, note: 'Harder, and knocks back' },
  { name: 'Arrows', item: 'arrow', count: 8, cost: 'gold_ingot', price: 2, tab: 'combat' },
  { name: 'Shears', item: 'shears', count: 1, cost: 'iron_ingot', price: 20, tab: 'tools', kind: 'shears' },
  { name: 'Wooden Pickaxe', item: 'wooden_pickaxe', count: 1, cost: 'iron_ingot', price: 10, tab: 'tools', kind: 'pickaxe', tier: 1 },
  { name: 'Stone Pickaxe', item: 'stone_pickaxe', count: 1, cost: 'iron_ingot', price: 10, tab: 'tools', kind: 'pickaxe', tier: 2 },
  { name: 'Iron Pickaxe', item: 'iron_pickaxe', count: 1, cost: 'gold_ingot', price: 3, tab: 'tools', kind: 'pickaxe', tier: 3 },
  { name: 'Diamond Pickaxe', item: 'diamond_pickaxe', count: 1, cost: 'gold_ingot', price: 6, tab: 'tools', kind: 'pickaxe', tier: 4 },
  { name: 'Wooden Axe', item: 'wooden_axe', count: 1, cost: 'iron_ingot', price: 10, tab: 'tools', kind: 'axe', tier: 1 },
  { name: 'Stone Axe', item: 'stone_axe', count: 1, cost: 'iron_ingot', price: 10, tab: 'tools', kind: 'axe', tier: 2 },
  { name: 'Iron Axe', item: 'iron_axe', count: 1, cost: 'gold_ingot', price: 3, tab: 'tools', kind: 'axe', tier: 3 },
  { name: 'Diamond Axe', item: 'diamond_axe', count: 1, cost: 'gold_ingot', price: 6, tab: 'tools', kind: 'axe', tier: 4 },
  { name: 'Gilded Apple', item: 'gilded_apple', count: 1, cost: 'gold_ingot', price: 3, tab: 'utility', note: 'Golden hearts and fast healing' },
  { name: 'Bread', item: 'bread', count: 4, cost: 'iron_ingot', price: 4, tab: 'utility', note: 'Eat to heal 2.5 hearts' },
  { name: 'Speed Potion', item: 'potion_swiftness', count: 1, cost: 'jade', price: 1, tab: 'utility' },
  { name: 'Jump Potion', item: 'potion_leaping', count: 1, cost: 'jade', price: 1, tab: 'utility' },
  { name: 'Invisibility', item: 'potion_invisibility', count: 1, cost: 'jade', price: 2, tab: 'utility' },
  { name: 'Fireball', item: 'blast_orb', count: 1, cost: 'iron_ingot', price: 40, tab: 'utility', note: 'Throw: explodes, breaks blocks, launches players' },
  { name: 'Bridge Egg', item: 'bridge_egg', count: 1, cost: 'jade', price: 1, tab: 'utility', note: 'Throw: lays a wool bridge' },
  { name: 'Warp Pearl', item: 'warp_pearl', count: 1, cost: 'jade', price: 4, tab: 'utility', note: 'Throw: you land where it lands' },
  { name: 'TNT', item: 'tnt', count: 1, cost: 'gold_ingot', price: 8, tab: 'utility', note: 'Place it: blows up after a moment' },
  { name: 'Pop-up Tower', item: 'popup_tower', count: 1, cost: 'iron_ingot', price: 24, tab: 'utility', note: 'Throw: a wool tower goes up round you' }
]
/** a fireball (item blast_orb): how fast it flies (blocks/s) and how far at most; what it breaks and hurts round where it bursts */
export const ORB_SPEED = 22
export const ORB_RANGE = 48
export const BLAST_BREAK = 2.6
export const BLAST_HURT = 4
/** half hearts at the middle of a blast (less with distance; the thrower takes a quarter) */
export const BLAST_DAMAGE = 9
/** a bridge egg's bridge: how long (blocks) and how fast it is laid (blocks/s) */
export const BRIDGE_LENGTH = 30
export const BRIDGE_SPEED = 24
/** placed TNT: how long it burns (s) before it blows up (breaking it first puts it out), what it breaks and
 *  hurts round it (blocks) and the half hearts at its middle; another TNT it reaches goes off this soon after (s) */
export const TNT_FUSE = 2.5
export const TNT_BREAK = 3.2
export const TNT_HURT = 5
export const TNT_DAMAGE = 12
export const TNT_CHAIN = 0.15
/** a pop-up tower goes up this fast (blocks/s) */
export const TOWER_SPEED = 60
/** a pop-up tower's cells round the thrower's feet (x, y up, z; ladder: the climb up the middle), bottom up:
 *  walls round the thrower 5 high, a ladder up the middle to a 5 x 5 floor with a hole in it, a parapet
 *  round that floor and a merlon on each corner */
export type TowerCell = { dx: number; dy: number; dz: number; ladder: boolean }
export const TOWER_CELLS: readonly TowerCell[] = (() => {
  const cells: TowerCell[] = []
  for (let dy = 0; dy <= 7; dy++) {
    for (let dz = -2; dz <= 2; dz++)
      for (let dx = -2; dx <= 2; dx++) {
        const ring = Math.max(Math.abs(dx), Math.abs(dz))
        const middle = dx === 0 && dz === 0
        const wall = dy <= 4 && ring === 1
        const floor = dy === 5 && !middle
        const parapet = dy === 6 && ring === 2
        const merlon = dy === 7 && Math.abs(dx) === 2 && Math.abs(dz) === 2
        if (wall || floor || parapet || merlon) cells.push({ dx, dy, dz, ladder: false })
      }
    // (after the walls of its layer: a ladder needs its wall)
    if (dy <= 5) cells.push({ dx: 0, dy, dz: 0, ladder: true })
  }
  return cells
})()
/** the item a shop entry gives a team's player (wool, clay and glass in the team's colour) */
export const shopItem = (e: ShopEntry, team: number) => e.item.replace('{c}', teamDef(team)?.dye ?? 'white')

// ------------------------------------------------------------ team upgrades (bought with diamonds, for the whole team)

export type UpgradeId = 'sharp' | 'armor' | 'haste' | 'forge' | 'heal' | 'trap'
export type TeamUpgrades = { sharp: number; armor: number; haste: number; forge: number; heal: number; trap: number }
export const newUpgrades = (): TeamUpgrades => ({ sharp: 0, armor: 0, haste: 0, forge: 0, heal: 0, trap: 0 })
export type UpgradeDef = {
  id: UpgradeId
  name: string
  /** what each level does (the trap: one line, bought up to `prices.length` times, used up when it goes off) */
  levels: readonly string[]
  /** diamonds for each level (the trap: for the 1st, 2nd, 3rd waiting) */
  prices: readonly number[]
  /** the icon shown on its card */
  icon: string
}
export const UPGRADE_COST: Currency = 'diamond'
export const UPGRADES: readonly UpgradeDef[] = [
  { id: 'sharp', name: 'Sharp Blades', levels: ['Keen Edge I on every sword and axe'], prices: [4], icon: 'iron_sword' },
  { id: 'armor', name: 'Armour Plating', levels: ['Ward I on all armour', 'Ward II on all armour', 'Ward III on all armour', 'Ward IV on all armour'], prices: [2, 4, 8, 16], icon: 'iron_chestplate' },
  { id: 'haste', name: 'Fast Hands', levels: ['Haste I: break blocks faster', 'Haste II: break blocks much faster'], prices: [2, 4], icon: 'golden_pickaxe' },
  { id: 'forge', name: 'Island Forge', levels: ['+50% iron and gold', '+100% iron and gold', 'Jade from your generator', '+200% iron and gold'], prices: [2, 4, 6, 8], icon: 'furnace' },
  { id: 'heal', name: 'Healing Pool', levels: ['Regeneration while on your island'], prices: [1], icon: 'potion_regeneration' },
  { id: 'trap', name: 'Alarm Trap', levels: ['The next enemy on your island is slowed and your team is warned'], prices: [1, 2, 4], icon: 'string' }
]
/** the price of an upgrade's next level for a team (-1: all bought; the trap: 3 waiting) */
export const upgradePrice = (d: UpgradeDef, u: TeamUpgrades) => (u[d.id] < d.prices.length ? d.prices[u[d.id]] : -1)
/** the island forge: iron and gold made this much faster per level; from level 3 jade too (s between) */
export const FORGE_RATE = [1, 1.5, 2, 2, 3] as const
export const FORGE_JADE_EVERY = 40
/** the healing pool and the alarm trap reach this far from the island's middle (blocks, sideways) */
export const HOME_REACH = 10

/** what a player keeps between deaths, and has bought so far (the shop shows the next step) */
export type Gear = { sword: number; armor: number; pickaxe: number; axe: number; shears: boolean }
export const newGear = (): Gear => ({ sword: 0, armor: 0, pickaxe: 0, axe: 0, shears: false })
/** may this entry be bought with this gear? ('' yes, else why not) */
export const shopRefusal = (e: ShopEntry, g: Gear): string => {
  if (e.kind === 'sword' && (e.tier ?? 0) <= g.sword) return 'You have a better sword'
  if (e.kind === 'armor' && (e.tier ?? 0) <= g.armor) return 'You have this armour already'
  if (e.kind === 'shears' && g.shears) return 'You have shears already'
  if (e.kind === 'pickaxe' && (e.tier ?? 0) !== g.pickaxe + 1) return (e.tier ?? 0) <= g.pickaxe ? 'You have this already' : 'Buy the one before first'
  if (e.kind === 'axe' && (e.tier ?? 0) !== g.axe + 1) return (e.tier ?? 0) <= g.axe ? 'You have this already' : 'Buy the one before first'
  return ''
}

// ------------------------------------------------------------ timings

/** a match starts this long after enough players are in (s); sooner once the room is full */
export const START_SECONDS = 20
export const START_FULL_SECONDS = 8
/** after a death with the bed still standing (s) */
export const RESPAWN_SECONDS = 5
/** the winners are shown this long before the next match is set up (s) */
export const END_SECONDS = 10
/** the generators: how often each makes one (s) and how many pile up at most */
export const IRON_EVERY = 1.2
export const IRON_MAX = 32
export const GOLD_EVERY = 7
export const GOLD_MAX = 8
export const DIAMOND_EVERY = [30, 22, 15] as const
export const DIAMOND_MAX = 4
export const JADE_EVERY = [60, 40] as const
export const JADE_MAX = 2
/** what happens when in a match (s from its start) */
export const BW_EVENTS = [
  { at: 360, id: 'diamond2', name: 'Diamond II' },
  { at: 540, id: 'jade2', name: 'Jade II' },
  { at: 720, id: 'diamond3', name: 'Diamond III' },
  { at: 900, id: 'beds', name: 'Beds Break' },
  { at: 1200, id: 'end', name: 'Game Over' }
] as const

// ------------------------------------------------------------ what the server tells the browser

export type BwPhase = 'waiting' | 'starting' | 'playing' | 'ended'
export type BwTeamView = { id: number; bed: boolean; alive: number; size: number }
/** a player in the match's list (Tab): name, team, kills, final kills, beds broken, out */
export type BwPlayerView = { n: string; t: number; k: number; f: number; b: number; out: boolean; me?: boolean }
/** the match as one player sees it ('bw' message, k: 'state') */
export type BwState = {
  k: 'state'
  phase: BwPhase
  /** seconds left in this phase (waiting: to the start with bots in the empty seats, -1 before anyone is in or with bots off; starting: to the start; ended: to the next match); -1 none */
  left: number
  /** players in the room (bots too), and how many a match needs (1 with bots on: the bots fill the rest) / seats */
  n: number
  need: number
  max: number
  /** the match type's name (sim/modes.ts) */
  mode: string
  teams: BwTeamView[]
  /** the player's own team (0: none yet) and whether they are out (watching) */
  team: number
  out: boolean
  /** the next event and seconds to it ('' none) */
  next: string
  nextIn: number
  gear: Gear
  /** the player's team's upgrades */
  up: TeamUpgrades
  /** everyone in the room (the list, the end screen) */
  players: BwPlayerView[]
  /** the diamond and jade generators: level (1..) and seconds to the next one */
  dl: number
  dIn: number
  jl: number
  jIn: number
  /** the winning team when ended (0: none) */
  winner: number
  /** the map being played (BW_MAPS) and its layout (4 or 8 islands) */
  map: number
  layout: number
  /** a private room (sim/modes.ts): what its waiting room shows; absent in a public match */
  priv?: BwPrivate
}
/** a private room as its players see it (they all came in with its PIN) */
export type BwPrivate = {
  code: string
  pin: string
  /** players per team and teams (4 or 8) the host picked, and whether bots fill the teams at the start */
  team: number
  teams: number
  bots: boolean
  /** the map the host picked (-1: a new one at random for every match) */
  map: number
  /** is this player the host (picks the settings, starts the match)? and the host's name */
  host: boolean
  hostName: string
}
export type BwMessage =
  | BwState
  | { k: 'title'; t: string; s?: string; c?: string; ms?: number }
  | { k: 'feed'; text: string; c?: string }
  | { k: 'dead'; left: number; final: boolean }
  | { k: 'respawn' | 'start' | 'reset' | 'spectate' | 'warp'; x: number; y: number; z: number; yaw?: number }
  | { k: 'buy'; ok: boolean; msg: string }
  | { k: 'sound'; s: BwSound }
  /** another map or layout: the browser makes the world new */
  | { k: 'map'; map: number; layout: number }
  /** a funny moment to draw where it happened (the browser: near the player only); c: the team's colour */
  | { k: 'fx'; f: BwFx; x: number; y: number; z: number; c?: string }
  /** the match is over: back to the lobby */
  | { k: 'lobby' }
/** a player poofed (died), a final kill (confetti), a bed broke (feathers) */
export type BwFx = 'poof' | 'final' | 'bed'
export type BwSound = 'bed' | 'win' | 'lose' | 'kill' | 'tick' | 'start' | 'alarm' | 'boom' | 'upgrade' | 'warp' | 'throw' | 'fuse' | 'build'
