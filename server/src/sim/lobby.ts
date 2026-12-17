/**
 * The lobby (the user, 2026-12-16: "make the lobby beautiful", then "big boards with banners like BUILD
 * YOUR OWN THING; take the needless things out", then "more beautiful: take the pond out of the middle",
 * then "make the lobby smaller": 32 x 24 blocks; then "light the lobby well at night", and no walk out into
 * the empty sky):
 * the square everyone comes into, built by the world's generator (sim/worldgen.ts generateGround) and
 * never changed by players. The middle is open: nothing stands between the spawn and the gate.
 *
 *              the gate, a big board over it ("BUILD YOUR OWN THING"), the Build Ground beyond
 *   +-----------------+--------------------+-----------------+
 *   | garden:         | flower beds either | garden:         |
 *   |  a board on the |  side of the walk  |  a board on the |
 *   |  kerb, a hedged |   a marble star,   |  kerb, a hedged |
 *   |  flower bed     |   * spawn on it    |  flower bed     |
 *   +-----------------+--------------------+-----------------+
 *   |  garden: corner trees, flower beds, the walk down the middle to a seat   |
 *   +--------------------------------------------------------+
 *
 * The two sides mirror each other (x -> -1 - x). The boards are blocks here (posts and a panel); the
 * browser paints each board's picture over its panel (client/src/lobby/boards.ts, LOBBY_BOARDS).
 * Everything is listed once at start (a few hundred blocks) by chunk, so generating a chunk only copies
 * its own.
 */
import { BLOCK_DATA, FLOWERS } from './content/index.ts'
import { B } from './content/ids.ts'
import { CHUNK } from './constants.ts'
import { GROUND_Y, GROUND_Z1, LOBBY_HALF_X, LOBBY_SPAWN, LOBBY_Z0, LOBBY_Z1, PATH_HALF } from './ground.ts'

const Y = GROUND_Y
/**
 * the block of `name` as a player looking along `facing` (0 n, 1 e, 2 s, 3 w) would place it (a thing's
 * front faces back at them); things that look the same every way have one block
 */
const block = (name: string, facing = 0) => {
  let any = -1
  for (const b of BLOCK_DATA) {
    if (!b || b.name !== name) continue
    // a cube that lies the way the player looks (road markings): n-s, e-w (n e s w for 4)
    if (b.turn) return b.turn.first + (b.turn.count === 2 ? facing & 1 : facing)
    if (any < 0) any = b.id
    const s = b.shape
    if ((s?.facing ?? 0) === facing && !s?.upper && !s?.top && !s?.open && (b.model?.part ?? 0) === 0) return b.id
  }
  if (any < 0) throw new Error(`lobby: no block ${name}`)
  return any
}
/** a thing whose front faces north / east / south / west */
const FRONT_E = 3
const FRONT_S = 0
const FRONT_W = 1
const FRONT_N = 2

const SIDEWALK = block('sidewalk')
const TRAVERTINE = block('travertine')
const MARBLE_TILES = block('marble_tiles')
const STAR_RING = block('polished_basalt')
const STAR_LONG = block('polished_granite')
const STAR_SHORT = block('smooth_sandstone')
/** the star's middle (the spawn's 2 x 2): a light in the floor, so the square is lit at night */
const STAR_LIGHT = block('white_glow_lamp')
const HEDGE = B.oak_leaves
const POST = block('steel_beam')
const PANEL = block('white_concrete')
const flower = (id: string) => FLOWERS.find(f => f.id === id)!.block
/** flower colours for the beds, in the order their stripes repeat */
const BED_COLOURS = ['rose', 'buttercup', 'lavender', 'daisy', 'marigold', 'bluebell'].map(flower)

/** the zones (inclusive), inside the plaza's kerb */
const WEST = { x0: -LOBBY_HALF_X + 1, x1: -9, z0: LOBBY_Z0 + 1, z1: 7 }
const GARDEN_Z0 = 8
/** the flower beds either side of the walk to the gate (west one; the east mirrors it) */
const AVENUE = { x0: -6, x1: -4, z0: -10, z1: -7 }
type Area = { x0: number; x1: number; z0: number; z1: number }
const inside = (a: Area, x: number, z: number) => x >= a.x0 && x <= a.x1 && z >= a.z0 && z <= a.z1
/** the sides mirror each other: x on the west side for x on either */
const west = (x: number) => (x < 0 ? x : -1 - x)
/** the walk down the middle (spawn to the gate, spawn to the garden) */
const walk = (x: number) => x >= -2 && x <= 1
/**
 * the marble star in the floor round the spawn: its middle on a block corner (on the mirror line, by the
 * spawn: every point two blocks wide), its outer ring
 */
const STAR_X = 0
const STAR_Z = Math.floor(LOBBY_SPAWN.z)
const STAR_R = 6.1
/** the star's block at column (x, z) (0: outside it): a dark ring, eight points (the long ones north, east, south, west) on white tiles */
const star = (x: number, z: number) => {
  const dx = x + 0.5 - STAR_X
  const dz = z + 0.5 - STAR_Z
  const d = Math.hypot(dx, dz)
  if (d > STAR_R) return 0
  if (d > STAR_R - 1) return STAR_RING
  if (d <= 1.2) return STAR_LIGHT
  const step = Math.PI / 4
  const a = Math.atan2(dz, dx)
  const k = Math.round(a / step)
  const long = k % 2 === 0
  const len = long ? 5 : 4.4
  // how far the cell is from the point's middle line, against the point's width there (narrowing to its tip)
  if (d <= len && Math.abs(a - k * step) * d < (long ? 2 : 1.9) * (1 - d / (len + 0.8))) return long ? STAR_LONG : STAR_SHORT
  return MARBLE_TILES
}

/** the lobby's top block at column (x, z) (the kerbs and the path's are the caller's) */
export const lobbyFloor = (x: number, z: number): number => {
  // the side gardens and the garden along the south kerb: grass (the walk through the south one)
  if (inside(WEST, west(x), z)) return B.grass_block
  if (z >= GARDEN_Z0) return walk(x) ? TRAVERTINE : B.grass_block
  // the beds along the walk to the gate, the star where everyone comes in
  if (inside(AVENUE, west(x), z)) return B.grass_block
  const s = star(x, z)
  if (s) return s
  if (walk(x)) return TRAVERTINE
  return SIDEWALK
}

/** the lamp posts round the lobby ("x,z"): lit at night (the kerb's, four round the star, two at the walk's end) */
export const LOBBY_LAMPS: [number, number][] = [
  [-8, -10],
  [7, -10],
  [-8, 7],
  [7, 7],
  [-10, -6],
  [9, -6],
  [-10, 5],
  [9, 5],
  [-5, -4],
  [4, -4],
  [-5, 5],
  [4, 5],
  [-3, 10],
  [2, 10]
]

/**
 * The big boards: a panel of blocks w x h, one block thick, its lowest corner block at (x, y, z), along x
 * when its pictures face north / south, along z when they face east / west. faces: [the way a picture
 * faces (0 n, 1 e, 2 s, 3 w), which picture]; the browser draws them (client/src/lobby/boards.ts).
 */
export type LobbyBoard = { x: number; y: number; z: number; w: number; h: number; faces: [number, number][] }
export const LOBBY_BOARDS: LobbyBoard[] = [
  // over the gate, on the ground's border: the lobby side, and the ground's side
  { x: -10, y: Y + 9, z: GROUND_Z1, w: 20, h: 5, faces: [[2, 0], [0, 3]] },
  // on the side kerbs, looking at the square
  { x: -LOBBY_HALF_X, y: Y + 3, z: -10, w: 16, h: 4, faces: [[1, 1]] },
  { x: LOBBY_HALF_X - 1, y: Y + 3, z: -10, w: 16, h: 4, faces: [[3, 2]] }
]

/** every block the lobby puts above its floor, by chunk ("cx,cz": x, y, z, id each) */
const PROPS = new Map<string, number[]>()
const put = (x: number, y: number, z: number, id: number) => {
  const key = `${Math.floor(x / CHUNK)},${Math.floor(z / CHUNK)}`
  let list = PROPS.get(key)
  if (!list) PROPS.set(key, (list = []))
  list.push(x, y, z, id)
}
const taken = new Set<string>()
const thing = (x: number, z: number, name: string, facing = 0, y = Y + 1) => {
  taken.add(`${x},${z}`)
  put(x, y, z, block(name, facing))
}
/** a round tree (oak or birch): a trunk of 5, a crown above */
const tree = (x: number, z: number, birch: boolean) => {
  const log = birch ? B.birch_log : B.oak_log
  const leaves = birch ? B.birch_leaves : B.oak_leaves
  for (let h = 1; h <= 5; h++) put(x, Y + h, z, log)
  for (let dx = -2; dx <= 2; dx++)
    for (let dz = -2; dz <= 2; dz++) {
      const ax = Math.abs(dx)
      const az = Math.abs(dz)
      if (dx === 0 && dz === 0) continue
      if (!(ax === 2 && az === 2)) {
        put(x + dx, Y + 4, z + dz, leaves)
        put(x + dx, Y + 5, z + dz, leaves)
      }
      if (ax + az <= 1) put(x + dx, Y + 6, z + dz, leaves)
    }
  put(x, Y + 6, z, leaves)
  put(x, Y + 7, z, leaves)
  for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) taken.add(`${x + dx},${z + dz}`)
}
/** a flower bed: stripes of colour (along x or z), one flower a cell */
const bed = (a: Area, alongX: boolean, shift = 0) => {
  for (let x = a.x0; x <= a.x1; x++)
    for (let z = a.z0; z <= a.z1; z++) {
      taken.add(`${x},${z}`)
      put(x, Y + 1, z, BED_COLOURS[(((alongX ? x : z) + shift) % BED_COLOURS.length + BED_COLOURS.length) % BED_COLOURS.length])
    }
}
/** both sides: `fn` gets x on the west side and its mirror on the east */
const mirrored = (fn: (x: number, east: boolean) => void) => {
  fn(0, false)
  fn(0, true)
}
const mx = (x: number, east: boolean) => (east ? -1 - x : x)

// ---- the middle: open from the spawn to the gate; low flower beds along the walk (nothing tall: the
// gate and its board stay in view), a few benches either side of the star looking at it
mirrored((_, east) => {
  bed({ x0: Math.min(mx(AVENUE.x0, east), mx(AVENUE.x1, east)), x1: Math.max(mx(AVENUE.x0, east), mx(AVENUE.x1, east)), z0: AVENUE.z0, z1: AVENUE.z1 }, false, east ? 3 : 0)
})
for (const z of [1, 2]) {
  thing(-8, z, 'bench', FRONT_E)
  thing(7, z, 'bench', FRONT_W)
}

// ---- the boards: steel posts at both ends and a beam over the top, a white panel (the picture's)
for (const b of LOBBY_BOARDS) {
  const alongX = b.faces[0][0] % 2 === 0
  const at = (i: number) => (alongX ? [b.x + i, b.z] : [b.x, b.z + i])
  for (let i = 0; i < b.w; i++)
    for (let h = 0; h < b.h; h++) {
      const [x, z] = at(i)
      put(x, b.y + h, z, PANEL)
    }
  for (let i = -1; i <= b.w; i++) {
    const [x, z] = at(i)
    put(x, b.y + b.h, z, POST)
    if (i === -1 || i === b.w) {
      taken.add(`${x},${z}`)
      for (let y = Y + 1; y < b.y + b.h; y++) put(x, y, z, POST)
    }
  }
}

// ---- the side gardens: a flower bed under the board, a hedged bed in the lawn, a tree at the north end
mirrored((_, east) => {
  bed({ x0: Math.min(mx(-15, east), mx(-14, east)), x1: Math.max(mx(-15, east), mx(-14, east)), z0: -9, z1: 4 }, false)
  const box = { x0: Math.min(mx(-12, east), mx(-9, east)), x1: Math.max(mx(-12, east), mx(-9, east)), z0: -3, z1: 2 }
  const inner = { x0: box.x0 + 1, x1: box.x1 - 1, z0: box.z0 + 1, z1: box.z1 - 1 }
  for (let x = box.x0; x <= box.x1; x++)
    for (let z = box.z0; z <= box.z1; z++) {
      taken.add(`${x},${z}`)
      if (!inside(inner, x, z)) put(x, Y + 1, z, HEDGE)
      else put(x, Y + 1, z, (x + z) & 1 ? flower('rose') : flower('daisy'))
    }
  tree(mx(-11, east), -9, east)
})

// ---- the garden along the south kerb: a tree in each corner, flower beds, benches looking at it; the
// walk ends at a seat looking back up the square to the gate (the hedge closed behind it: nothing but sky there)
tree(-13, 9, false)
tree(12, 9, true)
for (const x of [-6, -5, 4, 5]) thing(x, 7, 'bench', FRONT_S)
for (const x of [-1, 0]) thing(x, LOBBY_Z1 - 2, 'bench', FRONT_N)
mirrored((_, east) => {
  bed({ x0: Math.min(mx(-9, east), mx(-4, east)), x1: Math.max(mx(-9, east), mx(-4, east)), z0: 8, z1: 10 }, true, east ? 3 : 0)
})

// ---- lamps (posts 2 high, the lamp on top)
for (const [x, z] of LOBBY_LAMPS) {
  taken.add(`${x},${z}`)
  put(x, Y + 1, z, B.lamp_post)
  put(x, Y + 2, z, B.lamp_post)
  put(x, Y + 3, z, B.street_lamp)
}

// ---- hedges on the plaza's kerb (open only at the path to the gate)
for (let x = -LOBBY_HALF_X; x < LOBBY_HALF_X; x++)
  for (let z = LOBBY_Z0; z < LOBBY_Z1; z++) {
    const kerb = x === -LOBBY_HALF_X || x === LOBBY_HALF_X - 1 || z === LOBBY_Z1 - 1 || (z === LOBBY_Z0 && (x < -PATH_HALF || x >= PATH_HALF))
    if (kerb) {
      if (taken.has(`${x},${z}`)) continue
      taken.add(`${x},${z}`)
      put(x, Y + 1, z, HEDGE)
    }
  }

/** put the lobby's blocks of chunk (cx, cz) into `out` (index = y << 8 | z << 4 | x) */
export const lobbyProps = (cx: number, cz: number, out: Uint16Array, index: (x: number, y: number, z: number) => number) => {
  const list = PROPS.get(`${cx},${cz}`)
  if (!list) return
  for (let k = 0; k < list.length; k += 4) out[index(list[k] - cx * CHUNK, list[k + 1], list[k + 2] - cz * CHUNK)] = list[k + 3]
}
