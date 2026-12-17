/**
 * Build Ground: the game's one mode (the user, 2026-12-16, after the first version's plots). A room holds
 * ROOM_SEATS players in one world (worldgen GEN_GROUND): everyone comes into the lobby, and past its gate
 * lies one big flat build ground that the whole room builds on together. On the ground anyone may build,
 * break or use anything (the user's choice, friends and strangers alike); the lobby, the gate, the
 * borders and the land round about stay as generated. The ground is saved with the room's world
 * (W05...): a room's build is there the next time anyone opens it.
 *
 * Nothing else is there (the user, 2026-12-16: "only the lobby and the ground; take the other land away"):
 * round the layout is empty sky, the ground and the lobby float in it, and an invisible wall at the layout's
 * edge keeps players on it (client/src/control/physics.ts setLayoutWall).
 *
 *            z = GROUND_Z0  +--------------------------+
 *                           |                          |
 *                           |   the build ground       |   GROUND_SIZE x GROUND_SIZE, grass
 *                           |   (x in GROUND_X0 ..)    |
 *            z = GROUND_Z1  +-----------[gate]---------+   stone brick border, the gate arch
 *                                      | path |
 *            z = LOBBY_Z0           +--+------+--+
 *                                   |   lobby    |         smooth stone plaza, LOBBY_SPAWN in its middle
 *            z = LOBBY_Z1           +------------+
 *
 * Shared by the server (rooms/WorldRoom.ts, sim/session.ts, sim/worldgen.ts) and the browser (where
 * building is allowed, the way to the ground): no imports beyond constants.
 */
import { CHUNK } from './constants.ts'

/** players a room seats (all on the one ground) */
export const ROOM_SEATS = 8
/**
 * the hotbar a player with nothing gets on joining (new to the room): blocks to build with at once,
 * without opening the inventory first (the user, 2026-12-16). Walls, floor, bricks, windows, a door, a
 * roof, a clean wall, a light, a beam; creative, so they never run out.
 */
export const STARTER_HOTBAR = ['stone_bricks', 'oak_planks', 'bricks', 'glass', 'oak_door', 'red_tile_stairs', 'white_concrete', 'lantern', 'oak_log']
/** y of the ground's top block (grass); players stand at GROUND_Y + 1 */
export const GROUND_Y = 32
/** the build ground's side: whole chunks, and blocks (160 x 160: "make the ground a bit smaller", 2026-12-16) */
export const GROUND_CHUNKS = 10
export const GROUND_SIZE = GROUND_CHUNKS * CHUNK
/** the build ground: x in [GROUND_X0, GROUND_X0 + GROUND_SIZE), z in [GROUND_Z0, GROUND_Z1) (north of the lobby) */
export const GROUND_X0 = -GROUND_SIZE / 2
export const GROUND_Z1 = -16
export const GROUND_Z0 = GROUND_Z1 - GROUND_SIZE
/** the lobby plaza: x in [-LOBBY_HALF_X, LOBBY_HALF_X), z in [LOBBY_Z0, LOBBY_Z1) (32 x 24: "make the lobby smaller", 2026-12-16) */
export const LOBBY_HALF_X = 16
export const LOBBY_Z0 = -12
export const LOBBY_Z1 = 12
/** the path from the lobby through the gate: x in [-PATH_HALF, PATH_HALF), z in [GROUND_Z1, LOBBY_Z0) */
export const PATH_HALF = 4
/** the whole layout (ground, borders, lobby) lies within this square round (0, 0) */
export const LAYOUT_HALF = 240
/** the longest way across the layout (blocks): a corner of the ground's border to the far corner of the lobby */
export const LAYOUT_SPAN = Math.ceil(Math.hypot(GROUND_SIZE + 2, LOBBY_Z1 - (GROUND_Z0 - 1)))
/** the view (chunks) that holds the whole layout from anywhere on it (the browser's render distance) */
export const LAYOUT_VIEW_CHUNKS = Math.ceil(LAYOUT_SPAN / CHUNK) + 0.5
/**
 * The browser's climate for every Build Ground room (grass and leaf colours, rain): a room's own seed is
 * random, and the lobby is made before the room is joined (voxel/index.ts goRemote). An even green from
 * fresh to lush over the whole layout, nowhere cold (searched over the layout, 2026-12-16). The land
 * itself does not depend on any seed (generateGround).
 */
export const GROUND_LOOK_SEED = 0.13775

/** where everyone comes in (feet): the lobby's middle; the camera starts looking north, at the gate */
export const LOBBY_SPAWN = { x: 0.5, y: GROUND_Y + 1, z: 1.5 }
/** just inside the ground, past the gate (feet): where Build Ground takes a player */
export const GROUND_GATE = { x: 0.5, y: GROUND_Y + 1, z: GROUND_Z1 - 3.5 }

/** is block column (x, z) on the build ground (where blocks may change)? */
export const inGround = (x: number, z: number) => x >= GROUND_X0 && x < GROUND_X0 + GROUND_SIZE && z >= GROUND_Z0 && z < GROUND_Z1

/** is column (x, z) in the lobby plaza or on the path to the gate? */
export const inLobby = (x: number, z: number) =>
  (x >= -LOBBY_HALF_X && x < LOBBY_HALF_X && z >= LOBBY_Z0 && z < LOBBY_Z1) || (x >= -PATH_HALF && x < PATH_HALF && z >= GROUND_Z1 && z < LOBBY_Z0)

/** is column (x, z) part of the world at all: the ground with its border, the path or the lobby (else empty sky) */
export const inLayout = (x: number, z: number) =>
  (x >= GROUND_X0 - 1 && x <= GROUND_X0 + GROUND_SIZE && z >= GROUND_Z0 - 1 && z <= GROUND_Z1) || inLobby(x, z)

const overlaps = (a0: number, a1: number, b0: number, b1: number) => a0 <= b1 && b0 <= a1
/** does chunk (cx, cz) hold any of the layout? (a room saved when the ground was bigger: its edits out in
 * the sky are dropped as it loads, rooms/WorldRoom.ts) */
export const chunkInLayout = (cx: number, cz: number) => {
  const x0 = cx * CHUNK, x1 = x0 + CHUNK - 1, z0 = cz * CHUNK, z1 = z0 + CHUNK - 1
  return (overlaps(x0, x1, GROUND_X0 - 1, GROUND_X0 + GROUND_SIZE) && overlaps(z0, z1, GROUND_Z0 - 1, GROUND_Z1)) ||
    (overlaps(x0, x1, -LOBBY_HALF_X, LOBBY_HALF_X - 1) && overlaps(z0, z1, LOBBY_Z0, LOBBY_Z1 - 1)) ||
    (overlaps(x0, x1, -PATH_HALF, PATH_HALF - 1) && overlaps(z0, z1, GROUND_Z1, LOBBY_Z0 - 1))
}
