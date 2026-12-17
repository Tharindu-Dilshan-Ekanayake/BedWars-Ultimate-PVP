/**
 * Player body vs the blocks: an axis-aligned box (0.6 x 1.8) moved one axis at a time (Y, X, Z like
 * Java) in small sub-steps so it never tunnels, against the collision boxes of nearby blocks: full
 * cubes, low blocks (beds) and shaped blocks (sim/shapes.ts: stairs, slabs, fences and walls 1.5
 * high, doors, panes...). Unloaded chunks count as solid, so the player cannot fall out of the world.
 * The player steps up onto anything up to 0.6 high (a slab, a stair, a bed) like Java.
 * One Block's safe edge (ghostCell) holds the body up one block out past a floor's edge over the void.
 * Build Ground's layout wall (setLayoutWall): every column outside the lobby and the ground is a wall from
 * the bottom of the world to the top, so nobody walks or flies off the floating layout. In the local
 * lobby (no room yet) the ground is a wall too: the path ends at its edge.
 * No allocation per frame: the box list is reused.
 */
import { B, COLLIDE_TOP, LIQUID, SOLID } from '../../../server/src/sim/blocks.ts'
import { PLAYER_HALF_WIDTH, PLAYER_HEIGHT } from '../../../server/src/sim/constants.ts'
import { SHAPE_KIND, shapeBoxes } from '../../../server/src/sim/shapes.ts'
import { inGround, inLayout } from '../../../server/src/sim/ground.ts'

/**
 * Build Ground: the columns outside its layout (sim/ground.ts inLayout) are walls (set when a world
 * starts); lobbyOnly: the ground's too (the local lobby: its builds are not in until the room is)
 */
let layoutWall = false
let groundWall = false
export const setLayoutWall = (on: boolean, lobbyOnly = false) => {
  layoutWall = on
  groundWall = on && lobbyOnly
}

export type BlockSource = { getBlock(x: number, y: number, z: number): number }

export type Body = {
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  onGround: boolean
  hitWall: boolean
  hitCeiling: boolean
}

const HW = PLAYER_HALF_WIDTH
const H = PLAYER_HEIGHT
const EPS = 1e-3
/** Java: players walk up anything this high without jumping */
const STEP = 0.6

/**
 * One Block's safe edge (the user, 2026-12-08: one step past the platform's edge dropped players into
 * the void, and building outwards was no fun). Over a drop of 3 blocks or more, an open cell right
 * beside a block's open top (any of the 8 round it) holds the body up as if a block were there: a ring
 * one block wide round every floor, so building out over the void never ends in a fall. Only ever a
 * floor met from above (never a wall or a ceiling), never two blocks out, never for creatures.
 * moveBody's `ghost` turns it on (a One Block world, on foot).
 */
export const ghostCell = (w: BlockSource, x: number, y: number, z: number) => {
  const here = w.getBlock(x, y, z)
  if (SOLID[here] || LIQUID[here] || SOLID[w.getBlock(x, y - 1, z)] || SOLID[w.getBlock(x, y - 2, z)]) return false
  for (let dz = -1; dz <= 1; dz++)
    for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dz) continue
      const id = w.getBlock(x + dx, y, z + dz)
      if (SOLID[id] && id !== B.unloaded && !SOLID[w.getBlock(x + dx, y + 1, z + dz)]) return true
    }
  return false
}

/** a safe-edge cell (ghostCell) with its top at level `top` under the body's footprint at (x, z)? */
const ghostUnder = (w: BlockSource, x: number, top: number, z: number) => {
  for (let cz = Math.floor(z - HW + EPS); cz <= Math.floor(z + HW - EPS); cz++)
    for (let cx = Math.floor(x - HW + EPS); cx <= Math.floor(x + HW - EPS); cx++) if (ghostCell(w, cx, top - 1, cz)) return true
  return false
}

/**
 * world-space collision boxes near the body: x0 y0 z0 x1 y1 z1 each, the first `nb` numbers (a typed
 * array kept for good: emptying a plain array with length = 0 dropped its storage, and the next push
 * made a new one, at every collision check of every frame)
 */
let boxes = new Float64Array(6 * 256)
let nb = 0
const addBox = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => {
  if (nb + 6 > boxes.length) {
    const grown = new Float64Array(boxes.length * 2)
    grown.set(boxes)
    boxes = grown
  }
  boxes[nb] = x0
  boxes[nb + 1] = y0
  boxes[nb + 2] = z0
  boxes[nb + 3] = x1
  boxes[nb + 4] = y1
  boxes[nb + 5] = z1
  nb += 6
}
const cellBoxes: number[] = []
let source: BlockSource | null = null
const getFromSource = (x: number, y: number, z: number) => source!.getBlock(x, y, z)

/** collect the collision boxes of every solid cell touching the region (fences reach 0.5 above their cell) */
const collect = (w: BlockSource, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => {
  nb = 0
  source = w
  const cx0 = Math.floor(x0)
  const cx1 = Math.floor(x1)
  const cy0 = Math.floor(y0) - 1
  const cy1 = Math.floor(y1)
  const cz0 = Math.floor(z0)
  const cz1 = Math.floor(z1)
  for (let by = cy0; by <= cy1; by++)
    for (let bz = cz0; bz <= cz1; bz++)
      for (let bx = cx0; bx <= cx1; bx++) {
        if (layoutWall && (!inLayout(bx, bz) || (groundWall && inGround(bx, bz)))) {
          if (by >= cy0 + 1) addBox(bx, by, bz, bx + 1, by + 1, bz + 1)
          continue
        }
        const id = w.getBlock(bx, by, bz)
        if (!SOLID[id]) continue
        if (SHAPE_KIND[id]) {
          cellBoxes.length = 0
          shapeBoxes(id, bx, by, bz, getFromSource, true, cellBoxes)
          for (let k = 0; k < cellBoxes.length; k += 6)
            addBox(bx + cellBoxes[k] / 16, by + cellBoxes[k + 1] / 16, bz + cellBoxes[k + 2] / 16, bx + cellBoxes[k + 3] / 16, by + cellBoxes[k + 4] / 16, bz + cellBoxes[k + 5] / 16)
        } else if (by >= cy0 + 1) addBox(bx, by, bz, bx + 1, by + COLLIDE_TOP[id], bz + 1)
      }
}

/**
 * any collision box overlapping the body box with feet at (x, y, z)? `inset` shrinks the body first:
 * a body brushing a wall overlaps it by a rounding error, which is not being stuck in it
 */
export const boxBlocked = (w: BlockSource, x: number, y: number, z: number, inset = 0) => {
  collect(w, x - HW, y, z - HW, x + HW, y + H, z + HW)
  const e = EPS + inset
  for (let k = 0; k < nb; k += 6) {
    if (boxes[k] >= x + HW - e || boxes[k + 3] <= x - HW + e) continue
    if (boxes[k + 2] >= z + HW - e || boxes[k + 5] <= z - HW + e) continue
    if (boxes[k + 1] >= y + H - e || boxes[k + 4] <= y + e) continue
    return true
  }
  return false
}

/**
 * What the body with feet at (x, y, z) stands on, for its footsteps: of the collision boxes whose top
 * is at the feet (within `slack`), the block under most of the body (at a ledge, the one holding it up,
 * not the air under its middle; a carpet, not the floor below it; a fence's top). 0: nothing (in the air).
 */
export const supportBlock = (w: BlockSource, x: number, y: number, z: number, slack = 0.06) => {
  source = w
  let best = 0
  let most = 0
  const by0 = Math.floor(y - slack) - 1
  const by1 = Math.floor(y + slack)
  for (let by = by0; by <= by1; by++)
    for (let bz = Math.floor(z - HW); bz <= Math.floor(z + HW); bz++)
      for (let bx = Math.floor(x - HW); bx <= Math.floor(x + HW); bx++) {
        const id = w.getBlock(bx, by, bz)
        if (!SOLID[id]) continue
        if (SHAPE_KIND[id]) {
          cellBoxes.length = 0
          shapeBoxes(id, bx, by, bz, getFromSource, true, cellBoxes)
          for (let k = 0; k < cellBoxes.length; k += 6) {
            const top = by + cellBoxes[k + 4] / 16
            if (top < y - slack || top > y + slack) continue
            const ox = Math.min(bx + cellBoxes[k + 3] / 16, x + HW) - Math.max(bx + cellBoxes[k] / 16, x - HW)
            const oz = Math.min(bz + cellBoxes[k + 5] / 16, z + HW) - Math.max(bz + cellBoxes[k + 2] / 16, z - HW)
            if (ox > 0 && oz > 0 && ox * oz > most) {
              most = ox * oz
              best = id
            }
          }
        } else {
          const top = by + COLLIDE_TOP[id]
          if (top < y - slack || top > y + slack) continue
          const ox = Math.min(bx + 1, x + HW) - Math.max(bx, x - HW)
          const oz = Math.min(bz + 1, z + HW) - Math.max(bz, z - HW)
          if (ox > 0 && oz > 0 && ox * oz > most) {
            most = ox * oz
            best = id
          }
        }
      }
  return best
}

/** something to stand on directly under the box? (sneak edge check; `ghost`: One Block's safe edge counts) */
export const hasSupport = (w: BlockSource, x: number, y: number, z: number, ghost = false) => {
  collect(w, x - HW, y - 0.1, z - HW, x + HW, y, z + HW)
  for (let k = 0; k < nb; k += 6) {
    if (boxes[k] >= x + HW - EPS || boxes[k + 3] <= x - HW + EPS) continue
    if (boxes[k + 2] >= z + HW - EPS || boxes[k + 5] <= z - HW + EPS) continue
    if (boxes[k + 4] >= y - 0.06 && boxes[k + 1] < y - EPS) return true
  }
  const top = Math.floor(y + EPS)
  return ghost && y - top <= 0.06 && ghostUnder(w, x, top, z)
}

const moveY = (w: BlockSource, b: Body, dy: number, ghost: boolean) => {
  if (dy === 0) return
  collect(w, b.x - HW, Math.min(b.y, b.y + dy), b.z - HW, b.x + HW, Math.max(b.y + H, b.y + H + dy), b.z + HW)
  let d = dy
  for (let k = 0; k < nb; k += 6) {
    if (boxes[k] >= b.x + HW - EPS || boxes[k + 3] <= b.x - HW + EPS) continue
    if (boxes[k + 2] >= b.z + HW - EPS || boxes[k + 5] <= b.z - HW + EPS) continue
    if (d < 0 && boxes[k + 4] <= b.y + EPS) d = Math.max(d, boxes[k + 4] - b.y)
    else if (d > 0 && boxes[k + 1] >= b.y + H - EPS) d = Math.min(d, boxes[k + 1] - (b.y + H) - EPS)
  }
  // One Block's safe edge: a level crossed on the way down, over a ring cell, holds the body there
  if (ghost && d < 0) {
    const top = Math.floor(b.y + EPS)
    if (top > b.y + d && ghostUnder(w, b.x, top, b.z)) d = top - b.y
  }
  b.y += d
  if (d !== dy) {
    if (dy < 0) b.onGround = true
    else b.hitCeiling = true
    b.vy = 0
  }
}

/**
 * Move along x (axis 0) or z (axis 2). Blocked by a box no higher than STEP above the feet, the body
 * steps up onto it when there is room (only from the ground).
 */
const moveFlat = (w: BlockSource, b: Body, delta: number, axis: 0 | 2, canStep: boolean) => {
  if (delta === 0) return
  const px = axis === 0 ? b.x : b.z
  const qx = axis === 0 ? b.z : b.x
  const lo = axis === 0 ? 0 : 2
  const qlo = axis === 0 ? 2 : 0
  if (axis === 0) collect(w, Math.min(b.x, b.x + delta) - HW, b.y, b.z - HW, Math.max(b.x, b.x + delta) + HW, b.y + H, b.z + HW)
  else collect(w, b.x - HW, b.y, Math.min(b.z, b.z + delta) - HW, b.x + HW, b.y + H, Math.max(b.z, b.z + delta) + HW)
  let d = delta
  let top = -Infinity
  for (let k = 0; k < nb; k += 6) {
    if (boxes[k + qlo] >= qx + HW - EPS || boxes[k + qlo + 3] <= qx - HW + EPS) continue
    if (boxes[k + 1] >= b.y + H - EPS || boxes[k + 4] <= b.y + EPS) continue
    // how far the body may go before touching this box (boxes behind it do not matter)
    let lim: number
    if (delta > 0 && boxes[k + lo] >= px + HW - EPS) lim = boxes[k + lo] - (px + HW) - EPS
    else if (delta < 0 && boxes[k + lo + 3] <= px - HW + EPS) lim = boxes[k + lo + 3] - (px - HW) + EPS
    else continue
    // farther than this move: not in the way. Signed, not by size: a body already touching the box
    // (closer than EPS) gets a limit against the move, which backs it off to EPS; comparing sizes let
    // it slip into the wall, and once inside, walls are not seen any more (stuck, then pushed out)
    if (delta > 0 ? lim >= delta : lim <= delta) continue
    // the highest box in the way decides whether the body can step up
    if (boxes[k + 4] > top) top = boxes[k + 4]
    if (delta > 0 ? lim < d : lim > d) d = lim
  }
  if (d === delta) {
    if (axis === 0) b.x += d
    else b.z += d
    return
  }
  // a low obstacle (slab, stair, bed): step up onto it when there is room
  if (canStep && top - b.y <= STEP && top > b.y) {
    const nx = axis === 0 ? b.x + delta : b.x
    const nz = axis === 0 ? b.z : b.z + delta
    if (!boxBlocked(w, nx, top, nz)) {
      b.x = nx
      b.z = nz
      b.y = top
      return
    }
  }
  if (axis === 0) {
    b.x += d
    b.vx = 0
  } else {
    b.z += d
    b.vz = 0
  }
  b.hitWall = true
}

/**
 * Move the body by its velocity for dt seconds. `sneakEdges` keeps a
 * sneaking player from walking off a ledge (Java behaviour). `climbing` (on a ladder): the body steps up
 * as from the ground, so the top rung lifts it onto the floor the ladder leads to. `ghost`: One Block's
 * safe edge holds the body up (ghostCell).
 */
export const moveBody = (w: BlockSource, b: Body, dt: number, sneakEdges: boolean, climbing = false, ghost = false) => {
  const dx = b.vx * dt
  const dy = b.vy * dt
  const dz = b.vz * dt
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) / 0.35))
  const wasGround = b.onGround
  b.onGround = false
  b.hitWall = false
  b.hitCeiling = false
  for (let i = 0; i < steps; i++) {
    moveY(w, b, dy / steps, ghost)
    const sx = dx / steps
    const sz = dz / steps
    if (sneakEdges && wasGround) {
      // only move along an axis if there is still ground under the box afterwards
      if (sx && hasSupport(w, b.x + sx, b.y, b.z, ghost)) moveFlat(w, b, sx, 0, true)
      else if (sx) b.vx = 0
      if (sz && hasSupport(w, b.x, b.y, b.z + sz, ghost)) moveFlat(w, b, sz, 2, true)
      else if (sz) b.vz = 0
    } else {
      // stepping up only from the ground (Java), never mid-jump; and off a ladder (the climb alone leaves
      // the body a hair under the floor it leads to: it bobbed there and never got off)
      moveFlat(w, b, sx, 0, wasGround || b.onGround || climbing)
      moveFlat(w, b, sz, 2, wasGround || b.onGround || climbing)
    }
  }
}

/** liquid (1 water, 2 lava, 0 none) in the cell at a point */
export const liquidAt = (w: BlockSource, x: number, y: number, z: number) => LIQUID[w.getBlock(Math.floor(x), Math.floor(y), Math.floor(z))]

/** any cactus touching the box (Java: 1 damage per hit) */
export const touchingCactus = (w: BlockSource, x: number, y: number, z: number) => {
  const pad = 0.07
  const x0 = Math.floor(x - HW - pad)
  const x1 = Math.floor(x + HW + pad)
  const z0 = Math.floor(z - HW - pad)
  const z1 = Math.floor(z + HW + pad)
  const y0 = Math.floor(y - 0.01)
  const y1 = Math.floor(y + H)
  for (let by = y0; by <= y1; by++) for (let bz = z0; bz <= z1; bz++) for (let bx = x0; bx <= x1; bx++) if (w.getBlock(bx, by, bz) === B.cactus) return true
  return false
}
