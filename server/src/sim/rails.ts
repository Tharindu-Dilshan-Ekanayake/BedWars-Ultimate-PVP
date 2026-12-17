/**
 * Rails (content phase 11): which way each rail shape runs, how a placed rail joins its neighbours
 * (straight, rising, curved), and how a cart follows the track (sim/mobs.ts). Shared by the server,
 * the browser and the mesher.
 *
 * Shapes: 0 n-s, 1 e-w, 2 rising to the east, 3 rising to the west, 4 rising to the north, 5 rising
 * to the south, 6..9 curves s-e, s-w, n-w, n-e. Powered, detector and activator rails have the first
 * six only (no curves).
 */
import { B } from './blocks.ts'
import { BLOCK_LIMIT } from './content/index.ts'

/** n e s w steps */
const D4: [number, number][] = [[0, -1], [1, 0], [0, 1], [-1, 0]]
/** the two ways each shape runs (4-way directions), and the rising end (-1: flat) */
export const RAIL_ENDS: [number, number][] = [[0, 2], [1, 3], [1, 3], [1, 3], [0, 2], [0, 2], [2, 1], [2, 3], [0, 3], [0, 1]]
export const RAIL_RISE = [-1, -1, 1, 3, 0, 2, -1, -1, -1, -1]

/** per block id: its rail family base (0 = not a rail) and how its shape is stored */
export const RAIL_BASE = new Uint16Array(BLOCK_LIMIT)
export const RAIL_SHAPE = new Int8Array(BLOCK_LIMIT).fill(-1)
for (let s = 0; s < 10; s++) {
  RAIL_BASE[B.rail_0 + s] = B.rail_0
  RAIL_SHAPE[B.rail_0 + s] = s
}
for (const base of [B.powered_rail_0, B.detector_rail_0, B.activator_rail_0])
  for (let s = 0; s < 6; s++)
    for (let on = 0; on < 2; on++) {
      RAIL_BASE[base + s * 2 + on] = base
      RAIL_SHAPE[base + s * 2 + on] = s
    }
export const isRail = (id: number) => RAIL_BASE[id] !== 0
/** the block of the same rail family (and on state) with another shape */
export const railWithShape = (id: number, shape: number) => {
  const base = RAIL_BASE[id]
  if (base === B.rail_0) return base + shape
  return base + shape * 2 + (id & 1)
}

type Get = (x: number, y: number, z: number) => number
type SetBlock = (x: number, y: number, z: number, id: number) => void

/** the rail a track step from (x, y, z) towards d meets: same level, one up or one down (null: none) */
export const railToward = (x: number, y: number, z: number, d: number, get: Get): [number, number, number] | null => {
  const nx = x + D4[d][0]
  const nz = z + D4[d][1]
  for (const ny of [y, y + 1, y - 1]) if (isRail(get(nx, ny, nz))) return [nx, ny, nz]
  return null
}

/** does the rail at (x, y, z) run towards d? */
const runsToward = (id: number, d: number) => {
  const s = RAIL_SHAPE[id]
  return s >= 0 && (RAIL_ENDS[s][0] === d || RAIL_ENDS[s][1] === d)
}

/** how many of its ends join a rail */
const joined = (x: number, y: number, z: number, get: Get) => {
  const id = get(x, y, z)
  let n = 0
  for (const d of RAIL_ENDS[RAIL_SHAPE[id]]) {
    const t = railToward(x, y, z, d, get)
    if (t && runsToward(get(t[0], t[1], t[2]), (d + 2) & 3)) n++
  }
  return n
}

/** the shape running towards a and b (b = -1: straight along a), rising where the next rail is a block up */
const shapeFor = (a: number, b: number, upA: boolean, upB: boolean, curves: boolean) => {
  if (b < 0 || b === ((a + 2) & 3)) {
    const ew = a === 1 || a === 3
    if (upA) return ew ? (a === 1 ? 2 : 3) : a === 0 ? 4 : 5
    if (b >= 0 && upB) return ew ? (b === 1 ? 2 : 3) : b === 0 ? 4 : 5
    return ew ? 1 : 0
  }
  if (!curves) return a === 1 || a === 3 ? 1 : 0
  const has = (x: number) => a === x || b === x
  if (has(2) && has(1)) return 6
  if (has(2) && has(3)) return 7
  if (has(0) && has(3)) return 8
  return 9
}

/**
 * A rail placed at (x, y, z): it joins neighbours that have a free end (or already point at it),
 * straight first, then curved (plain rails only); they turn to meet it. `look` (0..3): the way the
 * player faced, for a rail with no neighbours.
 */
export const shapeRail = (x: number, y: number, z: number, look: number, get: Get, set: SetBlock) => {
  const id = get(x, y, z)
  if (!isRail(id)) return
  const curves = RAIL_BASE[id] === B.rail_0
  const near: { d: number; up: boolean; at: [number, number, number] }[] = []
  for (let d = 0; d < 4; d++) {
    const t = railToward(x, y, z, d, get)
    if (!t) continue
    const nid = get(t[0], t[1], t[2])
    // a neighbour joins when it points here, or has an end free
    if (runsToward(nid, (d + 2) & 3) || joined(t[0], t[1], t[2], get) < 2) near.push({ d, up: t[1] > y, at: t })
  }
  let shape: number
  if (near.length === 0) shape = look === 1 || look === 3 ? 1 : 0
  else if (near.length === 1) shape = shapeFor(near[0].d, -1, near[0].up, false, curves)
  else {
    // a straight pair first, else the first two
    let a = near[0]
    let b = near[1]
    for (const p of near) for (const q of near) if (q.d === ((p.d + 2) & 3)) {
      a = p
      b = q
    }
    if (!curves && b.d !== ((a.d + 2) & 3)) b = a
    shape = shapeFor(a.d, a === b ? -1 : b.d, a.up, b.up, curves)
  }
  if (railWithShape(id, shape) !== id) set(x, y, z, railWithShape(id, shape))
  // the neighbours it joined turn to meet it (only through a free end)
  for (const n of near) {
    const [nx, ny, nz] = n.at
    const nid = get(nx, ny, nz)
    const back = (n.d + 2) & 3
    if (runsToward(nid, back)) continue
    const s = RAIL_SHAPE[nid]
    const ends = RAIL_ENDS[s]
    // keep the end of the neighbour that is joined, swing the other one round to here
    let keep = -1
    for (const e of ends) {
      const t = railToward(nx, ny, nz, e, get)
      if (t && runsToward(get(t[0], t[1], t[2]), (e + 2) & 3)) keep = e
    }
    const nCurves = RAIL_BASE[nid] === B.rail_0
    const upBack = y > ny
    const ns = keep < 0 ? shapeFor(back, -1, upBack, false, nCurves) : shapeFor(back, keep, upBack, false, nCurves)
    if (railWithShape(nid, ns) !== nid) set(nx, ny, nz, railWithShape(nid, ns))
  }
}
