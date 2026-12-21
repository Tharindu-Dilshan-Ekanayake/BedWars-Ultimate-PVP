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

export type TeamId = 1 | 2 | 3 | 4
export type TeamDef = {
  id: TeamId
  name: string
  /** the team's colour on screen */
  css: string
  /** the dye of its wool, glass and clay */
  dye: string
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
  bedBlock: number
  concrete: number
}
const team = (id: TeamId, name: string, css: string, dye: string, bed: string, cx: number, cz: number, fx: number, fz: number): TeamDef => ({
  id,
  name,
  css,
  dye,
  cx,
  cz,
  fx,
  fz,
  rx: -fz,
  rz: fx,
  facing: FACING_DIR.findIndex(([dx, dz]) => dx === fx && dz === fz),
  bedBlock: blockId(bed),
  concrete: blockId(`${dye}_concrete`)
})
/** the four teams, in the order players are shared out (two teams first: Red and Blue face each other) */
export const TEAMS: readonly TeamDef[] = [
  team(1, 'Red', '#ff5a5a', 'red', 'bed', 0, -ISLAND_DIST, 0, 1),
  team(2, 'Blue', '#5a8cff', 'blue', 'blue_bed', 0, ISLAND_DIST, 0, -1),
  team(3, 'Green', '#5ae05a', 'lime', 'lime_bed', ISLAND_DIST, 0, -1, 0),
  team(4, 'Yellow', '#ffd23c', 'yellow', 'yellow_bed', -ISLAND_DIST, 0, 1, 0)
]
export const teamDef = (id: number): TeamDef | undefined => TEAMS[id - 1]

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
/** the diamond generators (one on each diagonal island) and the jade ones (on the middle island) */
export const DIAMOND_GENS: readonly Spot[] = [-1, 1].flatMap(sx => [-1, 1].map(sz => ({ x: sx * DIAMOND_AT + 0.5, y: BW_Y + 1, z: sz * DIAMOND_AT + 0.5 })))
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
/** the map's plants: they break, and a block may be put in their place (bwPlaced) */
const PLANTS = new Set<number>([TUFT, FERN, ROSE])

/** the column's blocks from COL_Y0 up (everything else is air) */
const COL_Y0 = BW_Y - 12
const COL_H = WAIT_Y + 6 - COL_Y0
const col = new Uint16Array(COL_H)
const put = (y: number, id: number) => (col[y - COL_Y0] = id)

/** a fixed number 0..99 for a cell: the map's variety, the same on the server and in every browser */
const cellHash = (x: number, y: number, z: number) => {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 1274126177)
  h = Math.imul(h ^ (h >>> 13), 1103515245)
  return ((h ^ (h >>> 16)) >>> 0) % 100
}
/** a cliff block: stone bricks, some mossy, a few cracked */
const cliff = (x: number, y: number, z: number) => {
  const h = cellHash(x, y, z)
  return h < 22 ? MOSSY : h < 34 ? CRACKED : BRICKS
}
/** what grows on a grass cell: a tuft (rate in 100), now and then a fern or a rose, else nothing */
const plantAt = (x: number, z: number, rate: number) => {
  const h = cellHash(x, 7, z)
  return h < rate ? TUFT : h < rate + 3 ? FERN : h < rate + 5 ? ROSE : AIR
}
/** the deep underside's stone: cobble, some of it mossy */
const rubble = (x: number, y: number, z: number) => (cellHash(x, y, z) < 30 ? MOSSY_COBBLE : COBBLE)

/** a team island's outline, `k` blocks in from its edge (k = 0: the top; the island narrows downwards) */
const inIsle = (u: number, v: number, k: number) => Math.abs(u) <= 6 - k && v >= -7 + k && v <= 6 - k && !(k === 0 && Math.abs(u) === 6 && (v === -7 || v === 6))

const teamColumn = (t: TeamDef, u: number, v: number, x: number, z: number) => {
  if (!inIsle(u, v, 0)) return false
  const y = BW_Y
  const au = Math.abs(u)
  // the top: grass; the spawn pad in the team's colour; the generator's pad
  let top: number = GRASS
  if (au <= 1 && v >= -3 && v <= -1) top = t.concrete
  if (au <= 1 && v >= -7 && v <= -5) top = u === 0 && v === -6 ? IRON_BLOCK : SMOOTH
  put(y, top)
  // the sides: a stone-brick cliff round the edge, earth inside; under it the island narrows to a point
  const rim = !inIsle(u, v, 1)
  for (let d = 1; d <= 3; d++) put(y - d, rim ? cliff(x, y - d, z) : d < 3 ? DIRT : STONE)
  for (let k = 1; k <= 6; k++) {
    if (!inIsle(u, v, k)) break
    const yy = y - 3 - k
    put(yy, k >= 5 ? rubble(x, yy, z) : k <= 2 && !inIsle(u, v, k + 1) ? cliff(x, yy, z) : STONE)
  }
  // posts in the team's colour at the corners, lanterns on top
  if (au === 5 && (v === -6 || v === 5)) {
    put(y + 1, t.concrete)
    put(y + 2, t.concrete)
    put(y + 3, LANTERN)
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
  // grass and a few flowers, off the pads, round the bed, the shop and the chest
  else if (au >= 2 && !(au === 2 && v >= 1) && !(au >= 3 && au <= 5 && v >= -3 && v <= -1)) put(y + 1, plantAt(x, z, 16))
  return true
}

/** a diamond island: `r` blocks round its middle, the corners cut */
const inDiamond = (ax: number, az: number, r: number) => ax <= r && az <= r && ax + az <= r + 2
const diamondColumn = (dx: number, dz: number, x: number, z: number) => {
  const ax = Math.abs(dx)
  const az = Math.abs(dz)
  if (!inDiamond(ax, az, 4)) return false
  // the generator on a carved pad, grass round it, a cliff of stone bricks under the edge
  put(BW_Y, ax <= 1 && az <= 1 ? (ax === 0 && az === 0 ? DIAMOND_BLOCK : CHISELED) : GRASS)
  const rim = !inDiamond(ax, az, 3)
  put(BW_Y - 1, rim ? cliff(x, BW_Y - 1, z) : DIRT)
  put(BW_Y - 2, rim ? cliff(x, BW_Y - 2, z) : DIRT)
  for (let k = 1; k <= 4; k++) {
    if (!inDiamond(ax, az, 4 - k)) break
    const yy = BW_Y - 2 - k
    put(yy, k === 4 ? rubble(x, yy, z) : k === 1 && !inDiamond(ax, az, 2) ? cliff(x, yy, z) : STONE)
  }
  // four pillars round the generator, lanterns on top
  if (ax === 2 && az === 2) {
    put(BW_Y + 1, BRICKS)
    put(BW_Y + 2, BRICKS)
    put(BW_Y + 3, CHISELED)
    put(BW_Y + 4, LANTERN)
  } else if (ax > 1 || az > 1) put(BW_Y + 1, plantAt(x, z, 14))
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
  if (sideWall && (ax === 0 || ax === HALL_X)) for (let y = BW_Y + 1; y < F; y++) put(y, LOG)
  // the ladders up, on the middle pillars
  if (ladder) for (let y = BW_Y + 1; y <= F + 1; y++) put(y, LADDER + (z < 0 ? 0 : 2))
  else if (inside) put(F, endWall || sideWall ? BEAM : PLANKS)
  // lanterns: hung under the floor, standing in the upper room's corners
  if (az === 0 && (ax === 0 || ax === 5)) put(F - 1, HANGING_LANTERN)
  if (ax === HALL_X - 1 && az === HALL_Z - 1) put(F + 1, LANTERN)
  // the upper walls: posts, pale panels, a band of windows; a doorway in each end
  if (endWall || sideWall)
    for (let y = F + 1; y <= F + 3; y++) {
      let b = PANEL
      if ((sideWall && (ax === 0 || ax === 4 || ax === HALL_X)) || (endWall && az === HALL_Z)) b = LOG
      else if (endWall && az <= 1) b = y <= F + 2 ? AIR : BEAM
      else if (y === F + 2 && (sideWall || az >= 3)) b = GLASS
      put(y, b)
    }
  // the top beams
  if (endWall || sideWall) put(F + 4, BEAM)
  // the roof: a row a step up and in on each side, the ridge over the middle; the ends filled in under it
  if (ax <= HALL_X + 1) {
    const h = 6 - az
    if (h >= 0) put(F + 4 + h, h === 6 ? RIDGE : ROOF)
    if (ax === HALL_X) for (let k = 1; k < h; k++) put(F + 4 + k, k === 2 && az === 0 ? GLASS : PANEL)
  }
}

const middleColumn = (x: number, z: number) => {
  const ax = Math.abs(x)
  const az = Math.abs(z)
  if (!inMiddle(ax, az, 12)) return false
  const hall = ax <= HALL_X && az <= HALL_Z
  const path = !hall && (ax <= 1 || az <= 1)
  // the top: grass; stone paths out to the four sides; the hall's floor with the jade generators' pads
  let top: number = GRASS
  if (hall) top = az <= 1 && ax >= 2 && ax <= 4 ? (az === 0 && ax === 3 ? JADE_BLOCK : SMOOTH) : BRICKS
  else if (path) top = cliff(x, BW_Y, z)
  put(BW_Y, top)
  // the sides: a stone-brick cliff; under it the island narrows to a point
  const rim = !inMiddle(ax, az, 11)
  for (let d = 1; d <= 3; d++) put(BW_Y - d, rim ? cliff(x, BW_Y - d, z) : d < 3 ? DIRT : STONE)
  for (let j = 1; j <= 8; j++) {
    const r = 11 - j * 1.35
    if (!inMiddle(ax, az, r)) break
    const yy = BW_Y - 3 - j
    put(yy, j >= 7 ? rubble(x, yy, z) : j <= 2 && !inMiddle(ax, az, r - 1) ? cliff(x, yy, z) : STONE)
  }
  if (ax <= HALL_X + 1 && az <= HALL_Z + 1) hallColumn(x, z, ax, az)
  else if (top === GRASS) put(BW_Y + 1, plantAt(x, z, 12))
  return true
}

/** rocks floating high between the islands, off the ways players bridge (some with a tree) */
type Rock = { x: number; z: number; y: number; r: number; tree: boolean }
const ROCKS: readonly Rock[] = [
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
const rockColumn = (x: number, z: number) => {
  let any = false
  for (const k of ROCKS) {
    const dx = x - k.x
    const dz = z - k.z
    const d2 = dx * dx + dz * dz
    if (d2 > k.r * k.r + 1) continue
    any = true
    // grass on top, earth, then stone to a rough point
    put(k.y, GRASS)
    const depth = 1 + Math.round((k.r + 0.5 - Math.sqrt(d2)) * 1.5)
    for (let i = 1; i <= depth; i++) put(k.y - i, i === 1 ? DIRT : cellHash(x, k.y - i, z) < 25 ? MOSSY_COBBLE : STONE)
    const ax = Math.abs(dx)
    const az = Math.abs(dz)
    if (k.tree && ax + az <= 2) {
      // a small oak in the middle
      if (ax + az === 0) {
        for (let y = k.y + 1; y <= k.y + 3; y++) put(y, LOG)
        put(k.y + 4, LEAVES)
        put(k.y + 5, LEAVES)
      } else {
        put(k.y + 3, LEAVES)
        if (ax + az === 1) put(k.y + 4, LEAVES)
      }
    } else put(k.y + 1, plantAt(x, z, 24))
  }
  return any
}

/** the waiting room: a glass floor with glass walls round it, high over the middle */
const waitColumn = (x: number, z: number) => {
  const ax = Math.abs(x)
  const az = Math.abs(z)
  if (ax > 7 || az > 7) return false
  put(WAIT_Y, GLASS)
  if (ax === 7 || az === 7) for (let y = WAIT_Y + 1; y <= WAIT_Y + 3; y++) put(y, GLASS)
  return true
}

/** fill `col` with column (x, z) of the map; false: nothing there (all air) */
const fillColumn = (x: number, z: number) => {
  col.fill(AIR)
  if (Math.abs(x) >= MAP_HALF || Math.abs(z) >= MAP_HALF) return false
  let any = waitColumn(x, z)
  any = middleColumn(x, z) || any
  for (const t of TEAMS) {
    const dx = x - t.cx
    const dz = z - t.cz
    if (Math.abs(dx) > 7 || Math.abs(dz) > 7) continue
    any = teamColumn(t, dx * t.rx + dz * t.rz, dx * t.fx + dz * t.fz, x, z) || any
  }
  const ddx = x - Math.sign(x) * DIAMOND_AT
  const ddz = z - Math.sign(z) * DIAMOND_AT
  if (x !== 0 && z !== 0) any = diamondColumn(ddx, ddz, x, z) || any
  any = rockColumn(x, z) || any
  return any
}

/** the map's block at (x, y, z) as made (before anyone built or broke anything) */
export const bwBlock = (x: number, y: number, z: number) => {
  if (y < COL_Y0 || y >= COL_Y0 + COL_H) return AIR
  return fillColumn(x, z) ? col[y - COL_Y0] : AIR
}

/** generate chunk (cx, cz) of the map into `out` (index(lx, y, lz) gives the cell) */
export const generateBedwars = (cx: number, cz: number, out: Uint16Array, index: (lx: number, y: number, lz: number) => number) => {
  out.fill(AIR)
  if (!bwChunkUsed(cx, cz)) return
  for (let lz = 0; lz < CHUNK; lz++)
    for (let lx = 0; lx < CHUNK; lx++) {
      if (!fillColumn(cx * CHUNK + lx, cz * CHUNK + lz)) continue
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

const GEN_SPOTS: readonly Spot[] = [...TEAMS.map(teamGen), ...DIAMOND_GENS, ...JADE_GENS]
/** would a block at (x, y, z) cover a generator (its cell or the ones round it, two high)? */
const onGenerator = (x: number, y: number, z: number) => {
  for (const g of GEN_SPOTS) if (Math.abs(x - Math.floor(g.x)) <= 1 && Math.abs(z - Math.floor(g.z)) <= 1 && y >= g.y && y <= g.y + 1) return true
  return false
}

/** may a block be put at (x, y, z)? Inside the build area, never on a generator or in the waiting room */
export const bwMayPlace = (x: number, y: number, z: number) =>
  Math.abs(x) <= BUILD_HALF && Math.abs(z) <= BUILD_HALF && y >= BUILD_MIN_Y && y <= BUILD_MAX_Y && !onGenerator(x, y, z)

/**
 * May the block at (x, y, z) be broken: one a player put there, or one of the map's plants (a block may be
 * put in a plant's place too, and broken again). The rest of the map stays.
 */
export const bwPlaced = (x: number, y: number, z: number) => {
  const m = bwBlock(x, y, z)
  return m === AIR || PLANTS.has(m)
}

/** blocks a blast orb does not break (glass of any colour, obsidian, beds; the map's blocks never break anyway) */
const BLAST_PROOF = new Set<number>([GLASS, blockId('obsidian'), ...TEAMS.map(t => blockId(`${t.dye}_stained_glass`))])
export const bwBlastProof = (id: number) => BLAST_PROOF.has(id) || isBed(id)

/** the team whose chest is at (x, y, z) (0: none) */
export const bwChestTeam = (x: number, y: number, z: number): number => {
  if (y !== BW_Y + 1) return 0
  for (const t of TEAMS) {
    const c = teamChest(t)
    if (x === c.x && z === c.z) return t.id
  }
  return 0
}

/** the team whose bed is (or was) at (x, y, z) (0: none) */
export const bwBedTeam = (x: number, y: number, z: number): number => {
  if (y !== BW_Y + 1) return 0
  for (const t of TEAMS) {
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
  { name: 'Blast Orb', item: 'blast_orb', count: 1, cost: 'iron_ingot', price: 40, tab: 'utility', note: 'Throw: bursts, breaks blocks' },
  { name: 'Bridge Egg', item: 'bridge_egg', count: 1, cost: 'jade', price: 1, tab: 'utility', note: 'Throw: lays a wool bridge' },
  { name: 'Warp Pearl', item: 'warp_pearl', count: 1, cost: 'jade', price: 4, tab: 'utility', note: 'Throw: you land where it lands' },
  { name: 'TNT', item: 'tnt', count: 1, cost: 'gold_ingot', price: 8, tab: 'utility', note: 'Place it: blows up after a moment' },
  { name: 'Pop-up Tower', item: 'popup_tower', count: 1, cost: 'iron_ingot', price: 24, tab: 'utility', note: 'Throw: a wool tower goes up round you' }
]
/** a blast orb: how fast it flies (blocks/s) and how far at most; what it breaks and hurts round where it bursts */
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
}
export type BwMessage =
  | BwState
  | { k: 'title'; t: string; s?: string; c?: string; ms?: number }
  | { k: 'feed'; text: string; c?: string }
  | { k: 'dead'; left: number; final: boolean }
  | { k: 'respawn' | 'start' | 'reset' | 'spectate' | 'warp'; x: number; y: number; z: number; yaw?: number }
  | { k: 'buy'; ok: boolean; msg: string }
  | { k: 'sound'; s: BwSound }
  /** the match is over: back to the lobby */
  | { k: 'lobby' }
export type BwSound = 'bed' | 'win' | 'lose' | 'kill' | 'tick' | 'start' | 'alarm' | 'boom' | 'upgrade' | 'warp' | 'throw' | 'fuse' | 'build'
