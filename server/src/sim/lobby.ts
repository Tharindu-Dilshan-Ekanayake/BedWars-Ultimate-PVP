/**
 * The lobby (the user, 2026-12-17): where the game opens. A small round island floats over the void with
 * four portals round its plaza, one for each match type (sim/modes.ts); walking into one takes the player
 * to a match of that type. A sign before each portal says how many are playing it and waiting for it
 * (the lobby room writes them: rooms/lobby.ts). Nothing here can be broken or built, and nobody is hurt.
 *
 *                         Solo (north)
 *                             |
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
/** the island's radius (blocks) */
const RADIUS = 14.5
/** from the middle to each portal (blocks) */
const PORTAL_DIST = 11
/** the lobby's chunks: every block column with |x|, |z| < LOBBY_HALF (only these are generated or loaded) */
export const LOBBY_HALF = 20
/** a fall below this (feet) brings the player back to the plaza, unhurt */
export const LOBBY_VOID_Y = LOBBY_Y - 24
/** everyone in the lobby sees all of it (blocks), and in chunks (the browser's view) */
export const LOBBY_VIEW = 64
export const LOBBY_VIEW_CHUNKS = Math.ceil(LOBBY_VIEW / CHUNK) + 0.5

type Spot = { x: number; y: number; z: number }
/** where players come in (feet): the middle of the plaza */
export const LOBBY_SPAWN: Spot = { x: 0.5, y: LOBBY_Y + 1, z: 0.5 }

/** a portal: its middle cell, the way out from the plaza (unit, along x or z) and its right hand */
export type Portal = { mode: number; cx: number; cz: number; fx: number; fz: number; rx: number; rz: number; frame: number; sign: Spot }
/** each portal's way out from the plaza, in MODES' order: north, east, south, west */
const WAYS: readonly [number, number][] = [[0, -1], [1, 0], [0, 1], [-1, 0]]
/** the dye of each portal's frame (the team colour its mode shows) */
const DYES = ['red', 'blue', 'lime', 'yellow']

/** the portals, in MODES' order */
export const PORTALS: readonly Portal[] = MODES.map((_, i) => {
  const [fx, fz] = WAYS[i]
  const rx = -fz
  const rz = fx
  return {
    mode: i,
    cx: fx * PORTAL_DIST,
    cz: fz * PORTAL_DIST,
    fx,
    fz,
    rx,
    rz,
    frame: blockId(`${DYES[i]}_concrete`),
    // two blocks before the portal, beside the path (its writing turned to the plaza)
    sign: { x: fx * (PORTAL_DIST - 2) + rx * 2, y: LOBBY_Y + 1, z: fz * (PORTAL_DIST - 2) + rz * 2 }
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
const LOG = B.oak_log
const LEAVES = B.oak_leaves
const SMOOTH = blockId('smooth_stone')
const BRICKS = blockId('stone_bricks')
const LANTERN = blockId('lantern')
const SIGN = B.sign_0

const COL_Y0 = LOBBY_Y - 12
const COL_H = LOBBY_Y + 9 - COL_Y0
const col = new Uint16Array(COL_H)
const put = (y: number, id: number) => (col[y - COL_Y0] = id)

/** the trees on the diagonals */
const TREE_AT = 8

/** fill `col` with column (x, z) of the lobby; false: nothing there (all air) */
const fillColumn = (x: number, z: number) => {
  col.fill(AIR)
  const r = Math.hypot(x + 0.5, z + 0.5)
  if (r > RADIUS) return false
  const ax = Math.abs(x)
  const az = Math.abs(z)
  // the top: grass, the plaza and the paths to the portals in smooth stone
  const plaza = ax <= 3 && az <= 3
  const path = (ax <= 1 && az <= PORTAL_DIST) || (az <= 1 && ax <= PORTAL_DIST)
  put(LOBBY_Y, plaza || path ? SMOOTH : GRASS)
  // underneath: deeper towards the middle (a floating island's cone)
  const depth = 2 + Math.floor((RADIUS - r) * 0.7)
  for (let k = 1; k <= depth; k++) put(LOBBY_Y - k, k <= 2 ? DIRT : k === depth ? COBBLE : STONE)
  // lamp posts at the plaza's corners
  if (ax === 3 && az === 3) {
    put(LOBBY_Y + 1, BRICKS)
    put(LOBBY_Y + 2, BRICKS)
    put(LOBBY_Y + 3, LANTERN)
  }
  // a small tree on each diagonal
  const tx = ax - TREE_AT
  const tz = az - TREE_AT
  if (Math.abs(tx) <= 2 && Math.abs(tz) <= 2) {
    const trunk = tx === 0 && tz === 0
    if (trunk) for (let y = LOBBY_Y + 1; y <= LOBBY_Y + 4; y++) put(y, LOG)
    const corner = Math.abs(tx) === 2 && Math.abs(tz) === 2
    for (let y = LOBBY_Y + 3; y <= LOBBY_Y + 6; y++) {
      if (trunk && y <= LOBBY_Y + 4) continue
      const wide = y <= LOBBY_Y + 4
      if ((wide && !corner) || (!wide && Math.abs(tx) <= 1 && Math.abs(tz) <= 1 && !(y === LOBBY_Y + 6 && Math.abs(tx) + Math.abs(tz) === 2))) put(y, LEAVES)
    }
  }
  // the portals: a frame in the mode's colour round an opening (the browser draws its veil), lanterns on top
  for (const p of PORTALS) {
    const dx = x - p.cx
    const dz = z - p.cz
    if (dx * p.fx + dz * p.fz !== 0) continue
    const u = dx * p.rx + dz * p.rz
    if (Math.abs(u) > PORTAL_HALF_W + 1) continue
    const top = LOBBY_Y + 1 + PORTAL_H
    if (Math.abs(u) <= PORTAL_HALF_W) put(LOBBY_Y, p.frame)
    else for (let y = LOBBY_Y + 1; y < top; y++) put(y, p.frame)
    put(top, p.frame)
    if (Math.abs(u) === PORTAL_HALF_W + 1) put(top + 1, LANTERN)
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
