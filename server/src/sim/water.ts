/**
 * Flowing water and lava.
 *
 * Water sources (`B.water`: seas, lakes, a poured bucket) spread into the open cells around them as
 * flowing water, one block every quarter second: level 7 next to a source, one less each block out
 * (7 blocks in all), falling straight down wherever it can (falling water, full height, spreads again
 * where it lands). Flowing water spreads sideways only from where it cannot fall. Take the source away
 * and the flow dries up the same way. A cell between two water sources with ground (or a source) under
 * it becomes a source itself (a 2 x 1 pool refills a bucket forever). Lava does the same, slower (one
 * block a second) and shorter (2 levels a block: 3 blocks out), and never makes new sources. Plants in
 * the way are washed away / burnt.
 *
 * Where they meet, it is always stone:
 * - water touching lava (a source or flowing, beside or above it): the lava turns to stone
 * - both flowing into the same cell: stone (a water and lava channel is an endless stone generator)
 * - lava falling onto water: stone
 *
 * Only changes start it: the worldgen seas and lava lakes are all sources and never move. Each change
 * queues the cell and its neighbours; a step looks at what was queued (at most MAX_STEP cells, the rest
 * wait). Server and single player run the same code (GameSession).
 */
import { B, LIQUID, REPLACEABLE, SOLID } from './blocks.ts'
import { HEIGHT } from './constants.ts'

/** falling water / lava */
export const WATER_FALL = B.water_flow + 7
export const LAVA_FALL = B.lava_flow + 7
/** seconds between steps (Java water: 5 ticks) */
const STEP_TIME = 0.25
/** lava moves every this many steps (Java: 30 ticks a spread) */
const LAVA_EVERY = 4
/** cells looked at per step at most (the rest wait for the next one) */
const MAX_STEP = 600

type Liquid = { src: number; flow: number; fall: number; drop: number; sources: boolean }
const WATER: Liquid = { src: B.water, flow: B.water_flow, fall: WATER_FALL, drop: 1, sources: true }
const LAVA: Liquid = { src: B.lava, flow: B.lava_flow, fall: LAVA_FALL, drop: 2, sources: false }

const isOf = (L: Liquid, id: number) => id === L.src || (id >= L.flow && id <= L.fall)
const flowingOf = (L: Liquid, id: number) => id >= L.flow && id <= L.fall
const levelOf = (L: Liquid, id: number) => (id === L.src || id === L.fall ? 8 : id >= L.flow && id < L.fall ? id - L.flow + 1 : 0)

/** any water: a source, flowing or falling */
export const isWater = (id: number) => isOf(WATER, id)
/** flowing or falling water (not a source) */
export const isFlowing = (id: number) => flowingOf(WATER, id)
/** any lava: a source, flowing or falling */
export const isLava = (id: number) => isOf(LAVA, id)
/** how strong the water in a cell is: a source or falling water 8, flowing 1..7, anything else 0 */
export const waterLevel = (id: number) => levelOf(WATER, id)

/**
 * The height of a liquid cell's surface in sixteenths: a source 14, flowing 2 to 12 by its level, any
 * liquid with the same liquid above it 16 (a full column)
 */
export const liquidTop = (id: number, sameAbove: boolean) => {
  if (sameAbove) return 16
  const L = isLava(id) ? LAVA : WATER
  if (id === L.src || id === L.fall) return 14
  return Math.max(2, Math.round((14 * (levelOf(L, id) + 1)) / 9))
}
/** (the water name of liquidTop) */
export const waterTop = liquidTop

type Get = { getBlock(x: number, y: number, z: number): number }
type Grid = Get & { isLoaded(x: number, z: number): boolean }

/** a plant or the like that liquid washes away / burns (not a solid, not a liquid) */
const washable = (id: number) => REPLACEABLE[id] === 1 && !SOLID[id] && !LIQUID[id]
/** a liquid may run into it: air, its own flowing kind, or a plant */
const openFor = (L: Liquid, id: number) => id === B.air || flowingOf(L, id) || washable(id)
/** liquid that lands on it stops falling and spreads: anything it can't run into (its own source too) */
const holds = (L: Liquid, id: number) => !openFor(L, id) || id === L.src

const SIDES = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1]
] as const

/** what liquid L would make of the open cell (x, y, z): its flowing / falling / source block, or 0 */
const reach = (L: Liquid, w: Get, x: number, y: number, z: number) => {
  let sources = 0
  let best = 0
  for (const [dx, dz] of SIDES) {
    const n = w.getBlock(x + dx, y, z + dz)
    if (n === L.src) {
      sources++
      best = 8 - L.drop
    } else if (flowingOf(L, n) && holds(L, w.getBlock(x + dx, y - 1, z + dz))) {
      // flowing liquid spreads sideways only where it cannot fall
      best = Math.max(best, levelOf(L, n) - L.drop)
    }
  }
  // between two sources, on ground: a new source (water only)
  if (L.sources && sources >= 2 && holds(L, w.getBlock(x, y - 1, z))) return L.src
  if (isOf(L, w.getBlock(x, y + 1, z))) return L.fall
  return best >= 1 ? L.flow + best - 1 : 0
}

/** water beside or above (not below) a cell */
const waterTouches = (w: Get, x: number, y: number, z: number) => {
  if (isWater(w.getBlock(x, y + 1, z))) return true
  for (const [dx, dz] of SIDES) if (isWater(w.getBlock(x + dx, y, z + dz))) return true
  return false
}

/**
 * What a cell should be now (its own block when no liquid touches it). `lava` false leaves lava's
 * own spreading out (it moves on its slower steps); where water and lava meet always counts.
 */
export const liquidWants = (w: Get, x: number, y: number, z: number, lava = true): number => {
  const cur = w.getBlock(x, y, z)
  // lava that water touches hardens to stone
  if (isLava(cur) && waterTouches(w, x, y, z)) return B.stone
  // lava falling onto water: stone
  if (isWater(cur) && isLava(w.getBlock(x, y + 1, z))) return B.stone
  if (cur === B.water || cur === B.lava) return cur
  const open = cur === B.air || isFlowing(cur) || flowingOf(LAVA, cur) || washable(cur)
  if (!open) return cur
  const water = reach(WATER, w, x, y, z)
  const hot = reach(LAVA, w, x, y, z)
  // both flowing into one cell: stone; but beside a lava source the water runs in (and the source
  // then turns to stone)
  if (water && hot) {
    for (const [dx, dz] of SIDES) if (w.getBlock(x + dx, y, z + dz) === B.lava) return water
    return B.stone
  }
  if (water) return water
  if (hot) return lava ? hot : cur
  // nothing feeds it: a flow dries up (lava only on its own steps)
  if (isFlowing(cur)) return B.air
  if (flowingOf(LAVA, cur)) return lava ? B.air : cur
  return cur
}
/** (the water name of liquidWants: what water and lava make of a cell right now) */
export const waterWants = (w: Get, x: number, y: number, z: number) => liquidWants(w, x, y, z, false)

/**
 * The way flowing water pushes what is in it at (x, y, z): towards lower water and drops, (0, 0)
 * in still water or none. Unit length (callers scale it).
 */
export const waterPush = (get: (x: number, y: number, z: number) => number, x: number, y: number, z: number): [number, number] => {
  const id = get(x, y, z)
  if (!isFlowing(id) || id === WATER_FALL) return [0, 0]
  const level = waterLevel(id)
  let px = 0
  let pz = 0
  for (const [dx, dz] of SIDES) {
    const n = get(x + dx, y, z + dz)
    let diff = 0
    // down the levels; hardest towards a drop; towards open ground as much as the level
    if (isWater(n)) diff = level - waterLevel(n)
    else if (openFor(WATER, n)) diff = openFor(WATER, get(x + dx, y - 1, z + dz)) || isWater(get(x + dx, y - 1, z + dz)) ? 8 : level
    if (diff <= 0) continue
    px += dx * diff
    pz += dz * diff
  }
  const len = Math.hypot(px, pz)
  return len > 0 ? [px / len, pz / len] : [0, 0]
}

/** the queue of cells to look at, and the step timer */
export class WaterFlow {
  private queue = new Set<string>()
  private timer = 0
  private steps = 0

  constructor(
    private readonly world: Grid,
    private readonly set: (x: number, y: number, z: number, id: number) => void
  ) {}

  /** a block changed: look at it and around it when water or lava is anywhere near */
  changed(x: number, y: number, z: number, old: number, id: number) {
    const w = this.world
    let near = LIQUID[old] > 0 || LIQUID[id] > 0
    for (let d = 0; d < 6 && !near; d++)
      near = LIQUID[w.getBlock(x + (d === 0 ? 1 : d === 1 ? -1 : 0), y + (d === 2 ? 1 : d === 3 ? -1 : 0), z + (d === 4 ? 1 : d === 5 ? -1 : 0))] > 0
    if (!near) return
    this.add(x, y, z)
    this.add(x + 1, y, z)
    this.add(x - 1, y, z)
    this.add(x, y + 1, z)
    this.add(x, y - 1, z)
    this.add(x, y, z + 1)
    this.add(x, y, z - 1)
  }

  private add(x: number, y: number, z: number) {
    if (y < 1 || y >= HEIGHT) return
    this.queue.add(`${x},${y},${z}`)
  }

  /** cells waiting (tests) */
  get pending() {
    return this.queue.size
  }

  tick(dt: number) {
    if (!this.queue.size) {
      this.timer = 0
      return
    }
    this.timer += dt
    if (this.timer < STEP_TIME) return
    this.timer = 0
    const lavaStep = this.steps++ % LAVA_EVERY === 0
    // this step's cells (changes now queue for the next step: one block per step)
    const cells: string[] = []
    for (const k of this.queue) {
      cells.push(k)
      if (cells.length >= MAX_STEP) break
    }
    for (const k of cells) this.queue.delete(k)
    const changes: [number, number, number, number][] = []
    const later: string[] = []
    for (const k of cells) {
      const [x, y, z] = k.split(',').map(Number)
      if (!this.world.isLoaded(x, z)) continue
      const cur = this.world.getBlock(x, y, z)
      const want = liquidWants(this.world, x, y, z, lavaStep)
      if (want !== cur) changes.push([x, y, z, want])
      // lava wanted to move: look again on its step
      else if (!lavaStep && liquidWants(this.world, x, y, z, true) !== cur) later.push(k)
    }
    for (const k of later) this.queue.add(k)
    // all of a step's cells are judged on the same world, then changed
    for (const [x, y, z, id] of changes) this.set(x, y, z, id)
  }
}
