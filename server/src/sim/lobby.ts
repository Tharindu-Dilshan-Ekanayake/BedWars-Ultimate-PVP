/**
 * The lobby (the user, 2026-12-17): where the game opens. A small round island floats over the void with
 * portals round its plaza, one for each match type (sim/modes.ts); walking into one takes the player
 * to a match of that type. A sign before each portal says how many are playing it and waiting for it
 * (the lobby room writes them: rooms/lobby.ts). Nothing here can be broken or built, and nobody is hurt.
 *
 *          Solo 8         Solo (north)        Doubles 8
 *                    \        |        /
 *      4v4v4v4 (west) --- [plaza] --- Doubles (east)
 *                             |
 *                       3v3v3v3 (south)
 *
 * Shared by the server (rooms/WorldRoom.ts, rooms/lobby.ts, sim/worldgen.ts) and the browser (the land,
 * the portals' veils and labels, walking into a portal).
 */
import { B, FACING_DIR } from './blocks.ts'
import { CHUNK } from './constants.ts'
import { BLOCK_DATA } from './content/index.ts'
import { MODES } from './modes.ts'

const blockId = (name: string) => {
  const d = BLOCK_DATA.find(b => b?.name === name)
  if (!d) throw new Error(`[lobby] no block named ${name}`)
  return d.id
}

/** y of the island's top blocks (players stand at LOBBY_Y + 1) */
export const LOBBY_Y = 40
/** the island's radius (blocks; its edge wanders a block or two either side) */
const RADIUS = 17
/** from the middle to each portal (blocks) */
const PORTAL_DIST = 13
/**
 * the lobby's chunks: every block column with |x|, |z| < LOBBY_HALF (only these are generated or loaded:
 * the island and the little ones round it; 4 x 4 chunks)
 */
export const LOBBY_HALF = 32
/** a fall below this (feet) brings the player back to the plaza, unhurt */
export const LOBBY_VOID_Y = LOBBY_Y - 24
/**
 * everyone in the lobby sees all of it (blocks), and in chunks (the browser's view: its fog lies past the
 * little islands, also from the lobby menu's camera out over the void, ui/index.ts)
 */
export const LOBBY_VIEW = 80
export const LOBBY_VIEW_CHUNKS = Math.ceil(LOBBY_VIEW / CHUNK) + 0.5

type Spot = { x: number; y: number; z: number }
/** where players come in (feet): on the plaza, south of the monument in its middle (the whole bed in view) */
export const LOBBY_SPAWN: Spot = { x: 0.5, y: LOBBY_Y + 1, z: 7.5 }

/**
 * a portal: its middle cell, the way out from the plaza (unit, along x or z) and its right hand; its
 * blocks in its mode's colour (the threshold, the glowing frame, the line of tiles to it)
 */
export type Portal = { mode: number; cx: number; cz: number; fx: number; fz: number; rx: number; rz: number; frame: number; glow: number; tile: number; sign: Spot }
/**
 * each portal's middle cell and its way out from the plaza (unit, along x or z), in MODES' order: north, east,
 * south, west; then the eight-team types (2026-12-22) either side of Solo, out past the plaza's north corners
 */
const SPOTS: readonly [number, number, number, number][] = [
  [0, -PORTAL_DIST, 0, -1],
  [PORTAL_DIST, 0, 1, 0],
  [0, PORTAL_DIST, 0, 1],
  [-PORTAL_DIST, 0, -1, 0],
  [-8, -9, 0, -1],
  [8, -9, 0, -1]
]
/** the dye of each portal's frame (the team colour its mode shows) */
const DYES = ['red', 'blue', 'lime', 'yellow', 'light_blue', 'orange']

/** the portals, in MODES' order */
export const PORTALS: readonly Portal[] = MODES.map((_, i) => {
  const [cx, cz, fx, fz] = SPOTS[i]
  const rx = -fz
  const rz = fx
  return {
    mode: i,
    cx,
    cz,
    fx,
    fz,
    rx,
    rz,
    frame: blockId(`${DYES[i]}_concrete`),
    glow: blockId(`${DYES[i]}_glow_lamp`),
    tile: blockId(`${DYES[i]}_tiles`),
    // two blocks before the portal, beside the path (its writing turned to the plaza)
    sign: { x: cx - fx * 2 + rx * 2, y: LOBBY_Y + 1, z: cz - fz * 2 + rz * 2 }
  }
})
/** the opening's height (blocks, from LOBBY_Y + 1) and half width */
export const PORTAL_H = 3
export const PORTAL_HALF_W = 1

/**
 * Which portal are feet at (x, y, z) in? (MODES' index; -1: none.) Pure arithmetic: called every frame
 * while in the lobby.
 */
export const lobbyPortalAt = (x: number, y: number, z: number) => {
  if (y < LOBBY_Y + 0.9 || y >= LOBBY_Y + 1 + PORTAL_H) return -1
  const bx = Math.floor(x)
  const bz = Math.floor(z)
  for (let i = 0; i < PORTALS.length; i++) {
    const p = PORTALS[i]
    const dx = bx - p.cx
    const dz = bz - p.cz
    if (dx * p.fx + dz * p.fz === 0 && Math.abs(dx * p.rx + dz * p.rz) <= PORTAL_HALF_W) return i
  }
  return -1
}

// ------------------------------------------------------------ the island, column by column

const AIR = B.air
const GRASS = B.grass_block
const DIRT = B.dirt
const STONE = B.stone
const COBBLE = B.cobblestone
const MOSSY = blockId('mossy_cobblestone')
const MOSS = blockId('moss_block')
const SIGN = B.sign_0
const LANTERN = blockId('lantern')
const MARBLE = blockId('polished_marble')
const MARBLE_TILES = blockId('marble_tiles')
const BASALT = blockId('polished_basalt')
const GOLD = blockId('gold_block')
const FENCE = blockId('spruce_fence')
const PLANKS = blockId('spruce_planks')
const PILLOW = blockId('white_quilted_wool')
const BLANKET = blockId('red_quilted_wool')
const BUSH = B.oak_leaves
const WATER = B.water
const TUFT = blockId('short_grass')
const FLOWERS = ['rose', 'marigold', 'buttercup', 'bluebell', 'lavender', 'daisy', 'foxglove'].map(blockId)
/** under the island, where its rock shows (iron most often, a diamond now and then) */
const ORES = ['iron_ore', 'iron_ore', 'copper_ore', 'gold_ore', 'diamond_ore', 'jade_ore'].map(blockId)
/** the two kinds of tree: jacaranda (purple in bloom), maple (red) */
const TREES = [
  { log: blockId('jacaranda_log'), leaves: blockId('jacaranda_leaves') },
  { log: blockId('maple_log'), leaves: blockId('maple_leaves') }
]

/** the column's cells, from COL_Y0 (deep enough for the island's cone, high enough for its trees and arches) */
const COL_Y0 = LOBBY_Y - 20
const COL_H = LOBBY_Y + 16 - COL_Y0
const col = new Uint16Array(COL_H)
const put = (y: number, id: number) => (col[y - COL_Y0] = id)
const top = (y: number) => col[y - COL_Y0]

/** the same 0..1 for the same cell and salt (flowers, ores, ragged edges: the lobby looks the same every time) */
const hash = (x: number, z: number, salt: number) => {
  let h = (Math.imul(x, 374761393) + Math.imul(z, 668265263) + Math.imul(salt, 1442695041)) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/**
 * the plaza round the monument (radius, blocks), its pool and the pool's rim (the water never flows:
 * sim/water.ts moves only what changed), the trees on the southern diagonals (blocks out along x and z; the
 * northern ones made room for the eight-team portals)
 */
const PLAZA = 8.2
const POOL = 4.4
const POOL_RIM = 5.5
const TREE_AT = 10
/** the island's edge at angle (x, z) from the middle: it wanders, never a plain circle */
const edgeAt = (x: number, z: number) => {
  const a = Math.atan2(z, x)
  return RADIUS + 1.4 * Math.sin(3 * a + 1.1) + 0.8 * Math.sin(7 * a + 2.3)
}
/** which way from the middle is (x, z): MODES' (and PORTALS') order, north, east, south, west */
const wayOf = (x: number, z: number) => (Math.abs(z) >= Math.abs(x) ? (z < 0 ? 0 : 2) : x > 0 ? 1 : 3)
/** the portal off the four ways (index into PORTALS) whose path (x, z) is on, from the plaza to it; -1: none */
const sidePath = (x: number, z: number) => {
  for (let i = 4; i < PORTALS.length; i++) {
    const p = PORTALS[i]
    if (Math.abs(x - p.cx) <= 1 && z > p.cz && z < 0) return i
  }
  return -1
}

/** grass with a flower (chance) or a tuft on it, at y */
const plant = (x: number, z: number, y: number, flowers: number) => {
  const h = hash(x, z, 5)
  if (h < flowers) put(y + 1, FLOWERS[Math.floor(hash(x, z, 6) * FLOWERS.length)])
  else if (h < flowers + 0.12) put(y + 1, TUFT)
}

/**
 * The little islands round the lobby (seen from it, out of reach: none lies below its edge), each with a
 * tree and a lamp in a team's colour, and bare rocks further off. All inside the lobby's chunks (|x|, |z| < 32).
 */
type Isle = { x: number; z: number; top: number; r: number; tree: number; team: number }
const ISLES: readonly Isle[] = [
  { x: 24, z: -20, top: LOBBY_Y + 5, r: 4.4, tree: 1, team: 1 },
  { x: -23, z: -22, top: LOBBY_Y - 2, r: 4.2, tree: 0, team: 0 },
  { x: -21, z: 23, top: LOBBY_Y + 7, r: 4.6, tree: 1, team: 3 },
  { x: 22, z: 23, top: LOBBY_Y + 1, r: 4, tree: 0, team: 2 }
]
const ROCKS: readonly { x: number; z: number; top: number; r: number }[] = [
  { x: 1, z: -29, top: LOBBY_Y - 6, r: 1.9 },
  { x: 29, z: 3, top: LOBBY_Y + 9, r: 1.7 },
  { x: -29, z: -3, top: LOBBY_Y + 3, r: 2 },
  { x: 4, z: 29, top: LOBBY_Y - 4, r: 1.8 }
]

/** an island's rock under (x, z) at y: dirt, stone with ores where it shows, mossy at the tip */
const underside = (x: number, z: number, y: number, depth: number) => {
  for (let k = 1; k <= depth; k++) {
    let id: number = k <= 2 ? DIRT : STONE
    if (k > 2 && k < depth && hash(x * 7 + k, z * 5 - k, 2) < 0.08) id = ORES[Math.floor(hash(x, z + k, 3) * ORES.length)]
    if (k === depth && depth > 2) id = hash(x, z, 4) < 0.45 ? MOSSY : COBBLE
    put(y - k, id)
  }
}

/** a little island's column (false: not on it) */
const fillIsle = (x: number, z: number, s: Isle) => {
  const tx = x - s.x
  const tz = z - s.z
  const d = Math.hypot(tx, tz)
  // its tree's crown may reach past the grass
  const crown = Math.abs(tx) <= 2 && Math.abs(tz) <= 2
  if (d > s.r && !crown) return false
  if (d <= s.r) {
    put(s.top, GRASS)
    underside(x, z, s.top, 1 + Math.floor((s.r - d) * 1.5 + hash(x, z, 1) * 1.4))
    plant(x, z, s.top, 0.22)
    // a lamp in the team's colour
    if (tx === 2 && tz === 1) {
      put(s.top + 1, FENCE)
      put(s.top + 2, PORTALS[s.team].glow)
    }
  }
  const t = TREES[s.tree]
  if (tx === 0 && tz === 0) for (let y = s.top + 1; y <= s.top + 4; y++) put(y, t.log)
  if (crown)
    for (let y = s.top + 3; y <= s.top + 6; y++) {
      const dy = y - (s.top + 4.6)
      if ((tx * tx + tz * tz) / 4.4 + (dy * dy) / 2.6 <= 1 && !(tx === 0 && tz === 0 && y <= s.top + 4) && hash(x + y, z, 7) > 0.12) put(y, t.leaves)
    }
  return true
}

/** fill \`col\` with column (x, z) of the lobby; false: nothing there (all air) */
const fillColumn = (x: number, z: number) => {
  col.fill(AIR)
  for (const s of ISLES) if (Math.abs(x - s.x) <= 6 && Math.abs(z - s.z) <= 6) return fillIsle(x, z, s)
  for (const s of ROCKS) {
    const d = Math.hypot(x - s.x, z - s.z)
    if (d > s.r) continue
    put(s.top, hash(x, z, 8) < 0.6 ? MOSS : STONE)
    underside(x, z, s.top, 1 + Math.floor((s.r - d) * 1.8 + hash(x, z, 1)))
    return true
  }
  const r = Math.hypot(x, z)
  const edge = edgeAt(x, z)
  const ax = Math.abs(x)
  const az = Math.abs(z)
  // a tree on each southern diagonal: jacaranda on one, maple on the other (its crown may reach past the edge)
  const tx = ax - TREE_AT
  const tz = az - TREE_AT
  const inCrown = z > 0 && Math.abs(tx) <= 3 && Math.abs(tz) <= 3
  if (r > edge && !inCrown) return false
  const way = wayOf(x, z)
  if (r <= edge) {
    // the top: the plaza in marble (its rim in tiles), the paths to the portals with a line in each one's
    // colour down the middle (the plaza's too, from the monument out), grass round them
    const plaza = r <= PLAZA
    const side = sidePath(x, z)
    const path = (ax <= 1 && az <= PORTAL_DIST) || (az <= 1 && ax <= PORTAL_DIST) || side >= 0
    const line = side >= 0 ? x === PORTALS[side].cx : (x === 0 || z === 0) && r > POOL_RIM
    // (the pool is sunk into the floor, level with it so it shows from the plaza: its water, and the plinth in
    // it, stand where the floor would; a ring of tiles round it)
    const sunk = r <= POOL
    put(LOBBY_Y, sunk ? (ax <= 3 && az <= 2 ? BASALT : WATER) : line && (plaza || path) ? PORTALS[side >= 0 ? side : way].tile : plaza ? (r > PLAZA - 1 || r <= POOL_RIM ? MARBLE_TILES : MARBLE) : path ? MARBLE : GRASS)
    // underneath: deeper towards the middle (a floating island's cone, ragged at its tip)
    underside(x, z, LOBBY_Y, 2 + Math.floor((edge - r) * 0.85 + hash(x, z, 1) * 1.6))
    if (sunk) put(LOBBY_Y - 1, MARBLE) // the pool's floor, seen through the water
    if (!plaza && !path) {
      // a ring of low hedges round the plaza (gaps to walk through), flowers and tufts on the grass
      if (r >= PLAZA + 1 && r <= PLAZA + 2 && ax > 2 && az > 2 && hash(x, z, 9) > 0.22) put(LOBBY_Y + 1, BUSH)
      else if (r > PLAZA + 0.8) plant(x, z, LOBBY_Y, inCrown ? 0.32 : 0.09)
    }
    // the monument: a great bed on a dark plinth in a sunken pool, its head to the west (from the spawn, south
    // of it, its side shows: headboard, pillow, blanket, the blanket's top just over the eyes so it reads as a
    // bed and the portals show past it), lamps in the four teams' colours at the plinth's corners
    if (ax <= 3 && az <= 2) {
      const corner = ax === 3 && az === 2
      if (corner) {
        put(LOBBY_Y + 1, GOLD)
        put(LOBBY_Y + 2, PORTALS[z < 0 ? (x < 0 ? 0 : 1) : x > 0 ? 2 : 3].glow)
      }
      if (az <= 1) {
        if (x === -3) for (let y = LOBBY_Y + 1; y <= LOBBY_Y + 3; y++) put(y, PLANKS)
        else if (x === 3) put(LOBBY_Y + 1, PLANKS)
        else {
          put(LOBBY_Y + 1, PLANKS)
          put(LOBBY_Y + 2, x === -2 ? PILLOW : BLANKET)
        }
        if (x === -3 && z === 0) put(LOBBY_Y + 4, GOLD)
      }
    }
    // lamp posts round the plaza, two by each diagonal
    if ((ax === 4 && az === 6) || (ax === 6 && az === 4)) {
      put(LOBBY_Y + 1, BASALT)
      put(LOBBY_Y + 2, FENCE)
      put(LOBBY_Y + 3, FENCE)
      put(LOBBY_Y + 4, LANTERN)
    }
  }
  if (inCrown) {
    const t = TREES[(x > 0) === (z > 0) ? 0 : 1]
    if (tx === 0 && tz === 0) for (let y = LOBBY_Y + 1; y <= LOBBY_Y + 5; y++) put(y, t.log)
    for (let y = LOBBY_Y + 3; y <= LOBBY_Y + 8; y++) {
      const dy = y - (LOBBY_Y + 5.6)
      const inside = (tx * tx + tz * tz) / 8.4 + (dy * dy) / 5.2 <= 1
      if (inside && !(tx === 0 && tz === 0 && y <= LOBBY_Y + 5) && top(y) === AIR && hash(x + y * 3, z, 7) > 0.1) put(y, t.leaves)
    }
  }
  // the portals: an arch of marble round a frame in the mode's colour with glowing tops (the browser
  // draws the veil in the opening), a gold keystone and lanterns on top
  for (const p of PORTALS) {
    const dx = x - p.cx
    const dz = z - p.cz
    if (dx * p.fx + dz * p.fz !== 0) continue
    const u = Math.abs(dx * p.rx + dz * p.rz)
    if (u > PORTAL_HALF_W + 2) continue
    const lintel = LOBBY_Y + 1 + PORTAL_H
    if (u <= PORTAL_HALF_W) {
      put(LOBBY_Y, p.frame)
      put(lintel, p.frame)
      put(lintel + 1, MARBLE)
      if (u === 0) put(lintel + 2, GOLD)
    } else if (u === PORTAL_HALF_W + 1) {
      for (let y = LOBBY_Y + 1; y < lintel; y++) put(y, p.frame)
      put(lintel, p.glow)
      put(lintel + 1, MARBLE)
    } else {
      for (let y = LOBBY_Y; y <= lintel + 1; y++) put(y, MARBLE)
      put(lintel + 2, LANTERN)
    }
  }
  // the signs (their writing faces the plaza: a standing sign shows it against its facing)
  for (const p of PORTALS)
    if (x === p.sign.x && z === p.sign.z) put(p.sign.y, SIGN + FACING_DIR.findIndex(([fx, fz]) => fx === p.fx && fz === p.fz))
  return true
}

/** generate chunk (cx, cz) of the lobby into `out` (index(lx, y, lz) gives the cell) */
export const generateLobby = (cx: number, cz: number, out: Uint16Array, index: (lx: number, y: number, lz: number) => number) => {
  out.fill(AIR)
  if (!lobbyChunkUsed(cx, cz)) return
  for (let lz = 0; lz < CHUNK; lz++)
    for (let lx = 0; lx < CHUNK; lx++) {
      if (!fillColumn(cx * CHUNK + lx, cz * CHUNK + lz)) continue
      for (let k = 0; k < COL_H; k++) if (col[k] !== AIR) out[index(lx, COL_Y0 + k, lz)] = col[k]
    }
}

/** is chunk (cx, cz) part of the lobby? (the rest is void: never generated, loaded or drawn) */
export const lobbyChunkUsed = (cx: number, cz: number) => {
  const x0 = cx * CHUNK
  const z0 = cz * CHUNK
  return x0 + CHUNK > -LOBBY_HALF && x0 < LOBBY_HALF && z0 + CHUNK > -LOBBY_HALF && z0 < LOBBY_HALF
}

/** the sign before portal `i`: its key in the room state ("x,y,z") */
export const portalSignKey = (i: number) => {
  const s = PORTALS[i].sign
  return `${s.x},${s.y},${s.z}`
}
