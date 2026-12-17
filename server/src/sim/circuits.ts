/**
 * Circuits (content phase 11): spark power through wire, switches, torches, relays, gauges, lamps,
 * pistons, watchers, doors, machines and rails. Plain data, shared by the server (multiplayer) and the
 * browser (single player); the session (sim/session.ts) is its host and feeds it every block change.
 *
 * Power 0..15. Sources give 15: a spark block, a lever that is on, a pressed button or plate, a lit
 * spark torch (not into the block it stands on), a detector rail with a cart on it, a watcher's pulse.
 * Wire carries power, one less per block, and powers the block under it and what it points at.
 * A solid block is "powered" when a source is fixed to it, a relay or gauge points into it, a torch
 * stands under it (strong: wire takes that power on), or wire runs onto it (weak: only machines,
 * lamps and the like take that). Things next to a powered block are powered.
 *
 *  - spark torch: lit unless the block it is fixed to is powered (an inverter); one that flickers too
 *    fast burns out for a while
 *  - relay: passes power one way after 1..4 steps (0.1 s each), always at full strength
 *  - gauge: its output is the power behind it (or how full a container behind it is), dropped to 0
 *    when the side input is stronger (subtract mode: less the side input)
 *  - lamp: lights while powered; piston: pushes up to 12 blocks (fragile ones break), a sticky one
 *    pulls one back; watcher: a short pulse out of its back when the block it looks at changes
 *  - doors, trapdoors, gates open while powered (and close again when the power that opened them goes)
 *  - launcher / dropper / crafter: act once each time power comes on; funnels move an item every
 *    0.4 s (stopped while powered); powered rails push carts (unpowered: they brake), detector rails
 *    give power while a cart is on them, activator rails throw riders off
 *
 * Only cells near a change are looked at: a change marks its neighbourhood (radius 2), each marked
 * cell's component is evaluated, a wire network is solved at once (breadth first, levels falling by 1);
 * delays go through a small scheduler. Nothing scans the world.
 */
import { BALANCE } from './content/data/balance.ts'
import { B, BLOCK_DEFS, REPLACEABLE, SOLID, SUPPORT, isContainer, isFurnace, isBed, RENDER, PARTNER_DY, TOGGLE, LIQUID } from './blocks.ts'
import { BLOCK_LIMIT, ITEM_REGISTRY } from './content/index.ts'
import { RENDER_TORCH } from './content/ids.ts'
import { KIND_CODE, SHAPE_KIND, SHAPE_OPEN, SOLID_FOR_WIRE, isWire, wireLinks } from './shapes.ts'

/** the six ways: n e s w up down */
export const DIR6: [number, number, number][] = [[0, 0, -1], [1, 0, 0], [0, 0, 1], [-1, 0, 0], [0, 1, 0], [0, -1, 0]]
export const OPP6 = [2, 3, 0, 1, 5, 4]
/** seconds per circuit step */
export const STEP = BALANCE.circuits.step

export type Stack1 = { id: string; count: number; [k: string]: unknown }
/** what the circuits need from the world (the session) */
export type CircuitHost = {
  getBlock(x: number, y: number, z: number): number
  setBlock(x: number, y: number, z: number, id: number): void
  /** a machine's own slots and how many it uses (launcher, dropper, crafter 9; funnel 5) */
  machineSlots(x: number, y: number, z: number): { key: string; slots: (Stack1 | null)[]; size: number } | null
  machineTouched(key: string): void
  /** put one item into the container at (x, y, z), coming from direction `from` (furnaces: from above = input) */
  insertInto(x: number, y: number, z: number, from: number, stack: Stack1): boolean
  /** take one item out of the container at (x, y, z) that `room` says fits (furnaces: the output) */
  extractFrom(x: number, y: number, z: number, room: (id: string) => number): Stack1 | null
  /** an item entity lying in cell (x, y, z): take it (null: none) */
  absorbItem(x: number, y: number, z: number, room: (id: string) => number): Stack1 | null
  /** throw an item out (a dropper) */
  launchItem(x: number, y: number, z: number, stack: Stack1, vx: number, vy: number, vz: number): void
  shootArrow(x: number, y: number, z: number, dx: number, dy: number, dz: number): void
  throwSplash(x: number, y: number, z: number, dx: number, dy: number, dz: number, item: string): void
  boneMeal(x: number, y: number, z: number): boolean
  craft(grid: (Stack1 | null)[]): Stack1 | null
  /** is something standing on the plate at (x, y, z)? (wood: items too) */
  pressedBy(x: number, y: number, z: number, wood: boolean): boolean
  cartOn(x: number, y: number, z: number): boolean
  /** a block broken by a piston: its drops */
  dropBlock(x: number, y: number, z: number, id: number): void
  /** something to hear (piston, click, launch) */
  sound(kind: string, x: number, y: number, z: number): void
}

// ------------------------------------------------------------ what each block is

const K = { none: 0, wire: 1, torch: 2, lever: 3, button: 4, plate: 5, block: 6, relay: 7, gauge: 8, lamp: 9, piston: 10, head: 11, watcher: 12, launcher: 13, dropper: 14, crafter: 15, funnel: 16, prail: 17, drail: 18, arail: 19, door: 20 }
export const CIRCUIT_KIND = new Uint8Array(BLOCK_LIMIT)
const range = (base: number, n: number, k: number) => {
  for (let i = 0; i < n; i++) CIRCUIT_KIND[base + i] = k
}
range(B.spark_wire_0, 16, K.wire)
CIRCUIT_KIND[B.spark_block] = K.block
range(B.spark_torch, 2, K.torch)
range(B.wall_spark_torch_n, 8, K.torch)
range(B.lever_0, 16, K.lever)
range(B.stone_button_0, 16, K.button)
range(B.wood_button_0, 16, K.button)
range(B.stone_plate, 2, K.plate)
range(B.wood_plate, 2, K.plate)
range(B.relay_0, 32, K.relay)
range(B.gauge_0, 16, K.gauge)
range(B.spark_lamp, 2, K.lamp)
range(B.piston_0, 12, K.piston)
range(B.sticky_piston_0, 12, K.piston)
range(B.piston_head_0, 12, K.head)
range(B.watcher_0, 12, K.watcher)
range(B.launcher_0, 12, K.launcher)
range(B.dropper_0, 12, K.dropper)
range(B.crafter_0, 12, K.crafter)
range(B.funnel_0, 5, K.funnel)
range(B.powered_rail_0, 12, K.prail)
range(B.detector_rail_0, 12, K.drail)
range(B.activator_rail_0, 12, K.arail)
for (const d of BLOCK_DEFS) {
  if (!d || !TOGGLE[d.id]) continue
  const k = SHAPE_KIND[d.id]
  if (k === KIND_CODE.door || k === KIND_CODE.trapdoor || k === KIND_CODE.gate) CIRCUIT_KIND[d.id] = K.door
}

const torchLit = (id: number) => id === B.spark_torch || (id >= B.wall_spark_torch_n && id < B.wall_spark_torch_n + 4)
/** the way from a torch / switch / plate to the block it is fixed to */
const attachDir = (id: number) => {
  const k = CIRCUIT_KIND[id]
  if (k === K.torch) return id <= B.spark_torch_off ? 5 : (id - B.wall_spark_torch_n) & 3
  if (k === K.lever || k === K.button) {
    const base = k === K.lever ? B.lever_0 : id >= B.wood_button_0 ? B.wood_button_0 : B.stone_button_0
    const place = (id - base) >> 1
    return place < 4 ? place : 5
  }
  if (k === K.plate || k === K.drail) return 5
  return -1
}
const plateDown = (id: number) => id === B.stone_plate + 1 || id === B.wood_plate + 1
/** facing of a 6-way block (piston, watcher, machines) */
const facing6 = (id: number, base: number) => (id - base) >> 1
const pistonBase = (id: number) => (id >= B.sticky_piston_0 ? B.sticky_piston_0 : B.piston_0)
const machineBase = (id: number) => (CIRCUIT_KIND[id] === K.launcher ? B.launcher_0 : CIRCUIT_KIND[id] === K.dropper ? B.dropper_0 : B.crafter_0)
const railBase = (id: number) => (CIRCUIT_KIND[id] === K.prail ? B.powered_rail_0 : CIRCUIT_KIND[id] === K.drail ? B.detector_rail_0 : B.activator_rail_0)

/** cells within 2 steps (the neighbourhood a change can reach in one hop through a block) */
const NEAR: [number, number, number][] = []
for (let dx = -2; dx <= 2; dx++)
  for (let dy = -2; dy <= 2; dy++)
    for (let dz = -2; dz <= 2; dz++) if (Math.abs(dx) + Math.abs(dy) + Math.abs(dz) <= 2) NEAR.push([dx, dy, dz])

/** a cell as one number (no strings in the hot paths): x and z within +-2^20, y 0..255 */
const key = (x: number, y: number, z: number) => (x + 1048576) * 536870912 + (z + 1048576) * 256 + (y & 255)
const unkey = (k: number): [number, number, number] => {
  const y = k % 256
  const zz = Math.floor(k / 256) % 2097152
  return [Math.floor(k / 536870912) - 1048576, y, zz - 1048576]
}

type Ev = { at: number; x: number; y: number; z: number; kind: string; value: number }

/**
 * Which block a circuit item places when used on a block face (normal nx, ny, nz) by a player looking
 * along (lx, ly, lz): switches and torches on the face clicked, relays and gauges pointing away,
 * pistons and machines facing the player (watchers looking away), funnels spouting into the block
 * clicked. -1: cannot go there; null: not a circuit item (the usual rules).
 */
export const circuitPlace = (item: string, nx: number, ny: number, nz: number, lx: number, ly: number, lz: number): number | null => {
  const side = ny === 0 ? [[0, -1], [1, 0], [0, 1], [-1, 0]].findIndex(([dx, dz]) => dx === -nx && dz === -nz) : -1
  const look4 = Math.abs(lx) > Math.abs(lz) ? (lx > 0 ? 1 : 3) : lz > 0 ? 2 : 0
  const look6 = ly < -0.75 ? 5 : ly > 0.75 ? 4 : look4
  const toward6 = look6 === 5 ? 4 : look6 === 4 ? 5 : (look4 + 2) & 3
  switch (item) {
    case 'spark_dust':
      return ny === 1 ? B.spark_wire_0 : -1
    case 'spark_torch':
      return ny === 1 ? B.spark_torch : side >= 0 ? B.wall_spark_torch_n + side : -1
    case 'lever':
    case 'stone_button':
    case 'wood_button': {
      const base = item === 'lever' ? B.lever_0 : item === 'stone_button' ? B.stone_button_0 : B.wood_button_0
      return ny === 1 ? base + (4 + look4) * 2 : side >= 0 ? base + side * 2 : -1
    }
    case 'relay':
      return B.relay_0 + look4 * 8
    case 'gauge':
      return B.gauge_0 + look4 * 4
    case 'piston':
      return B.piston_0 + toward6 * 2
    case 'sticky_piston':
      return B.sticky_piston_0 + toward6 * 2
    case 'watcher':
      return B.watcher_0 + look6 * 2
    case 'launcher':
      return B.launcher_0 + toward6 * 2
    case 'dropper':
      return B.dropper_0 + toward6 * 2
    case 'crafter':
      return B.crafter_0 + toward6 * 2
    case 'funnel':
      return side >= 0 ? B.funnel_0 + 1 + side : B.funnel_0
  }
  return null
}

/** most blocks a piston moves */
export const PUSH_LIMIT = BALANCE.circuits.pushLimit

export class Circuits {
  constructor(host: CircuitHost) {
    this.host = host
  }

  host: CircuitHost
  /** circuit steps so far */
  now = 0
  private acc = 0
  private dirty = new Set<number>()
  private events = new Map<string, Ev>()
  /** pressure plates, detector rails and funnels: looked at every few steps */
  plates = new Set<number>()
  detectors = new Set<number>()
  funnels = new Set<number>()
  private plateRelease = new Map<number, number>()
  private gaugeOut = new Map<number, number>()
  private openedByPower = new Set<number>()
  private torchFlips = new Map<number, number[]>()
  private burnt = new Map<number, number>()
  private solved = new Set<number>()
  /** evaluations this step (a safety limit against runaway circuits) */
  private budget = 0
  private settingWire = false

  // ------------------------------------------------------------ the host tells

  /** a block changed (any cause): its neighbourhood looks again; watchers see it */
  changed(x: number, y: number, z: number, oldId: number, newId: number) {
    // the solver setting a wire's level: it marks the surroundings itself (watchers still see it)
    if (this.settingWire) {
      for (let d = 0; d < 6; d++) {
        const w = this.host.getBlock(x + DIR6[d][0], y + DIR6[d][1], z + DIR6[d][2])
        if (CIRCUIT_KIND[w] === K.watcher && facing6(w, B.watcher_0) === OPP6[d] && !(w & 1)) this.schedule(x + DIR6[d][0], y + DIR6[d][1], z + DIR6[d][2], 'pulse', 1, 0)
      }
      return
    }
    for (const [dx, dy, dz] of NEAR) this.dirty.add(key(x + dx, y + dy, z + dz))
    const k = key(x, y, z)
    const nk = CIRCUIT_KIND[newId]
    const ok = CIRCUIT_KIND[oldId]
    this.track(k, nk)
    if (ok !== nk) this.untrack(k, ok)
    if (nk === K.button && newId & 1) this.schedule(x, y, z, 'release', newId >= B.wood_button_0 ? 15 : 10, 0)
    // a piston broken: its head goes; a head broken: its piston pulls back
    if (ok === K.piston && (oldId & 1) && nk !== K.piston) {
      const [dx, dy, dz] = DIR6[facing6(oldId, pistonBase(oldId))]
      if (CIRCUIT_KIND[this.host.getBlock(x + dx, y + dy, z + dz)] === K.head) this.host.setBlock(x + dx, y + dy, z + dz, B.air)
    }
    if (ok === K.head && nk !== K.head) {
      const [dx, dy, dz] = DIR6[facing6(oldId, B.piston_head_0)]
      const b = this.host.getBlock(x - dx, y - dy, z - dz)
      if (CIRCUIT_KIND[b] === K.piston && b & 1) this.host.setBlock(x - dx, y - dy, z - dz, b - 1)
    }
    // watchers looking at this cell
    if (oldId !== newId)
      for (let d = 0; d < 6; d++) {
        const wx = x + DIR6[d][0]
        const wy = y + DIR6[d][1]
        const wz = z + DIR6[d][2]
        const w = this.host.getBlock(wx, wy, wz)
        if (CIRCUIT_KIND[w] === K.watcher && facing6(w, B.watcher_0) === OPP6[d] && !(w & 1)) this.schedule(wx, wy, wz, 'pulse', 1, 0)
      }
  }

  private track(k: number, kind: number) {
    if (kind === K.plate) this.plates.add(k)
    else if (kind === K.drail) this.detectors.add(k)
    else if (kind === K.funnel) this.funnels.add(k)
  }
  private untrack(k: number, kind: number) {
    if (kind === K.plate) this.plates.delete(k)
    else if (kind === K.drail) this.detectors.delete(k)
    else if (kind === K.funnel) this.funnels.delete(k)
  }

  /** after loading a world: its circuit blocks (all of them edits) are found and looked at once */
  loadEdits(cells: Iterable<[number, number, number, number]>) {
    for (const [x, y, z, id] of cells) {
      const kind = CIRCUIT_KIND[id]
      if (!kind) continue
      const k = key(x, y, z)
      this.track(k, kind)
      this.dirty.add(k)
      if (kind === K.button && id & 1) this.schedule(x, y, z, 'release', 10, 0)
    }
  }

  /** a container changed (gauges behind it read how full it is) */
  containerChanged(x: number, y: number, z: number) {
    for (let d = 0; d < 6; d++) this.dirty.add(key(x + DIR6[d][0], y + DIR6[d][1], z + DIR6[d][2]))
  }

  // ------------------------------------------------------------ time

  update(dt: number) {
    this.acc = Math.min(this.acc + dt, STEP * 5)
    while (this.acc >= STEP) {
      this.acc -= STEP
      this.step()
    }
  }

  /** one circuit step: due events, polled parts, then everything marked */
  step() {
    this.now++
    this.budget = 6000
    if (this.events.size) {
      const due: Ev[] = []
      for (const [k, e] of this.events)
        if (e.at <= this.now) {
          due.push(e)
          this.events.delete(k)
        }
      for (const e of due) this.fire(e)
    }
    if (this.now % 2 === 0) {
      for (const k of this.plates) this.pollPlate(k)
      for (const k of this.detectors) this.pollDetector(k)
    }
    if (this.now % 4 === 0) for (const k of this.funnels) this.funnel(k)
    // a few rounds: what one round changes is looked at in the next
    for (let round = 0; round < 6 && this.dirty.size && this.budget > 0; round++) {
      const cells = [...this.dirty]
      this.dirty.clear()
      this.solved.clear()
      for (const k of cells) {
        if (this.budget-- <= 0) {
          this.dirty.add(k)
          continue
        }
        const [x, y, z] = unkey(k)
        this.evaluate(x, y, z)
      }
    }
  }

  private schedule(x: number, y: number, z: number, kind: string, steps: number, value: number) {
    const k = `${key(x, y, z)}|${kind}`
    if (!this.events.has(k)) this.events.set(k, { at: this.now + steps, x, y, z, kind, value })
  }

  private markAround(x: number, y: number, z: number) {
    for (const [dx, dy, dz] of NEAR) this.dirty.add(key(x + dx, y + dy, z + dz))
  }

  // ------------------------------------------------------------ power

  /** the ways wire at (x, y, z) points (where it gives power): all four when alone, a line when it joins one thing */
  private wirePoints(x: number, y: number, z: number) {
    const m = wireLinks(x, y, z, this.host.getBlock) & 15
    if (m === 0) return 15
    if (m === 1 || m === 4) return 5
    if (m === 2 || m === 8) return 10
    return m
  }

  /** power block `id` at (x, y, z) gives straight into its neighbour in direction d */
  private emit(x: number, y: number, z: number, id: number, d: number): number {
    switch (CIRCUIT_KIND[id]) {
      case K.block:
        return 15
      case K.lever:
      case K.button:
        return id & 1 ? 15 : 0
      case K.plate:
        return plateDown(id) ? 15 : 0
      case K.drail:
        return id & 1 ? 15 : 0
      case K.torch:
        return torchLit(id) && d !== attachDir(id) ? 15 : 0
      case K.wire: {
        const level = id - B.spark_wire_0
        if (!level || d === 4) return 0
        if (d === 5) return level
        return this.wirePoints(x, y, z) & (1 << d) ? level : 0
      }
      case K.relay:
        return id & 1 && d === (id - B.relay_0) >> 3 ? 15 : 0
      case K.gauge:
        return id & 1 && d === (id - B.gauge_0) >> 2 ? this.gaugeLevel(x, y, z, id) : 0
      case K.watcher:
        return id & 1 && d === OPP6[facing6(id, B.watcher_0)] ? 15 : 0
    }
    return 0
  }

  /** how strongly the solid block at (x, y, z) is powered (strongOnly: what wire takes on) */
  blockPower(x: number, y: number, z: number, strongOnly: boolean) {
    const get = this.host.getBlock
    let best = 0
    for (let d = 0; d < 6 && best < 15; d++) {
      const nx = x + DIR6[d][0]
      const ny = y + DIR6[d][1]
      const nz = z + DIR6[d][2]
      const n = get(nx, ny, nz)
      const k = CIRCUIT_KIND[n]
      if (!k) continue
      const toward = OPP6[d]
      let p = 0
      if (k === K.lever || k === K.button) p = n & 1 && attachDir(n) === toward ? 15 : 0
      else if (k === K.plate) p = plateDown(n) && d === 4 ? 15 : 0
      else if (k === K.drail) p = n & 1 && d === 4 ? 15 : 0
      else if (k === K.torch) p = torchLit(n) && d === 5 ? 15 : 0
      else if (k === K.relay || k === K.gauge || k === K.watcher) p = this.emit(nx, ny, nz, n, toward)
      else if (k === K.wire && !strongOnly) {
        const level = n - B.spark_wire_0
        if (level && (d === 4 || (d < 4 && this.wirePoints(nx, ny, nz) & (1 << toward)))) p = level
      }
      if (p > best) best = p
    }
    return best
  }

  /** the power coming into (x, y, z) from all sides (except `skip`); forWire: not from wire, only strong blocks */
  input(x: number, y: number, z: number, forWire = false, skip = -1) {
    const get = this.host.getBlock
    let best = 0
    for (let d = 0; d < 6 && best < 15; d++) {
      if (d === skip) continue
      const nx = x + DIR6[d][0]
      const ny = y + DIR6[d][1]
      const nz = z + DIR6[d][2]
      const n = get(nx, ny, nz)
      if (!(forWire && isWire(n))) best = Math.max(best, this.emit(nx, ny, nz, n, OPP6[d]))
      if (SOLID_FOR_WIRE[n]) best = Math.max(best, this.blockPower(nx, ny, nz, forWire))
    }
    return best
  }

  /** a relay's or gauge's input from behind (dir = the way it faces) */
  private backInput(x: number, y: number, z: number, f: number) {
    const b = OPP6[f]
    const bx = x + DIR6[b][0]
    const by = y + DIR6[b][1]
    const bz = z + DIR6[b][2]
    const n = this.host.getBlock(bx, by, bz)
    return Math.max(this.emit(bx, by, bz, n, f), SOLID_FOR_WIRE[n] ? this.blockPower(bx, by, bz, false) : 0)
  }

  /** a gauge's output: power behind (or a container's fullness), less / against the strongest side */
  private gaugeLevel(x: number, y: number, z: number, id: number) {
    const f = (id - B.gauge_0) >> 2
    const sub = ((id - B.gauge_0) >> 1) & 1
    const b = OPP6[f]
    const bx = x + DIR6[b][0]
    const by = y + DIR6[b][1]
    const bz = z + DIR6[b][2]
    let back = this.backInput(x, y, z, f)
    const fill = this.fullness(bx, by, bz)
    if (fill >= 0) back = Math.max(back, fill)
    let side = 0
    for (const s of [(f + 1) & 3, (f + 3) & 3]) {
      const sx = x + DIR6[s][0]
      const sz = z + DIR6[s][2]
      const n = this.host.getBlock(sx, y, sz)
      const k = CIRCUIT_KIND[n]
      if (k === K.wire || k === K.relay || k === K.gauge || k === K.block) side = Math.max(side, this.emit(sx, y, sz, n, OPP6[s]))
    }
    return sub ? Math.max(0, back - side) : back >= side ? back : 0
  }

  /** how full the container at (x, y, z) is, 0..15 (-1: not a container) */
  private fullness(x: number, y: number, z: number) {
    const id = this.host.getBlock(x, y, z)
    if (!isContainer(id) && !CIRCUIT_KIND[id]) return -1
    const m = this.host.machineSlots(x, y, z)
    if (!m) return -1
    let sum = 0
    let any = false
    for (let i = 0; i < m.size; i++) {
      const s = m.slots[i]
      if (!s) continue
      any = true
      sum += s.count / stackOf(s.id)
    }
    return any ? Math.floor(1 + (sum / m.size) * 14) : 0
  }

  // ------------------------------------------------------------ evaluating

  private evaluate(x: number, y: number, z: number) {
    const get = this.host.getBlock
    const id = get(x, y, z)
    const kind = CIRCUIT_KIND[id]
    if (!kind) return
    const k = key(x, y, z)
    switch (kind) {
      case K.wire:
        if (!this.solved.has(k)) this.solveWire(x, y, z)
        return
      case K.torch: {
        const a = attachDir(id)
        const ax = x + DIR6[a][0]
        const ay = y + DIR6[a][1]
        const az = z + DIR6[a][2]
        const want = !(SOLID_FOR_WIRE[get(ax, ay, az)] && this.blockPower(ax, ay, az, false) > 0) && (this.burnt.get(k) ?? 0) <= this.now
        if (want !== torchLit(id)) this.schedule(x, y, z, 'torch', 1, 0)
        return
      }
      case K.relay: {
        const r = id - B.relay_0
        const on = (r & 1) === 1
        const powered = this.backInput(x, y, z, r >> 3) > 0
        if (powered !== on) this.schedule(x, y, z, 'relay', ((r >> 1) & 3) + 1, powered ? 1 : 0)
        return
      }
      case K.gauge: {
        const out = this.gaugeLevel(x, y, z, id)
        if ((this.gaugeOut.get(k) ?? 0) !== out) {
          this.gaugeOut.set(k, out)
          if (out === 0) this.gaugeOut.delete(k)
          this.markAround(x, y, z)
        }
        if (out > 0 !== ((id & 1) === 1)) this.schedule(x, y, z, 'gauge', 1, 0)
        return
      }
      case K.lamp: {
        const p = this.input(x, y, z) > 0
        if (p && id === B.spark_lamp) this.host.setBlock(x, y, z, B.spark_lamp + 1)
        else if (!p && id !== B.spark_lamp) this.schedule(x, y, z, 'lampoff', 2, 0)
        return
      }
      case K.piston: {
        const f = facing6(id, pistonBase(id))
        const p = this.input(x, y, z, false, f) > 0
        const ext = (id & 1) === 1
        if (p !== ext) this.schedule(x, y, z, p ? 'push' : 'pull', 1, 0)
        return
      }
      case K.launcher:
      case K.dropper:
      case K.crafter: {
        const p = this.input(x, y, z) > 0
        const on = (id & 1) === 1
        if (p && !on) {
          this.host.setBlock(x, y, z, id + 1)
          this.schedule(x, y, z, 'fire', 2, 0)
        } else if (!p && on) this.host.setBlock(x, y, z, id - 1)
        return
      }
      case K.door: {
        const p = this.input(x, y, z) > 0
        const open = SHAPE_OPEN[id] === 1
        if (p && !open) {
          this.toggleDoor(x, y, z, id)
          this.openedByPower.add(k)
        } else if (!p && open && this.openedByPower.has(k)) {
          this.toggleDoor(x, y, z, id)
          this.openedByPower.delete(k)
        }
        return
      }
      case K.prail:
      case K.arail: {
        const p = this.railPowered(x, y, z, id)
        if (p !== ((id & 1) === 1)) this.host.setBlock(x, y, z, p ? id + 1 : id - 1)
        return
      }
    }
  }

  private toggleDoor(x: number, y: number, z: number, id: number) {
    this.host.setBlock(x, y, z, TOGGLE[id])
    const dy = PARTNER_DY[id]
    if (dy) {
      const other = this.host.getBlock(x, y + dy, z)
      if (TOGGLE[other]) this.host.setBlock(x, y + dy, z, TOGGLE[other])
    }
  }

  /** a powered / activator rail is on when powered, or joined along its line (up to 8) to one that is */
  private railPowered(x: number, y: number, z: number, id: number) {
    if (this.input(x, y, z) > 0) return true
    const base = railBase(id)
    const shape = (id - base) >> 1
    const axis = shape === 1 || shape === 2 || shape === 3 ? 1 : 0
    for (const sign of [1, -1]) {
      let cx = x
      let cy = y
      let cz = z
      for (let k = 1; k <= 8; k++) {
        cx += axis ? sign : 0
        cz += axis ? 0 : sign
        let n = this.host.getBlock(cx, cy, cz)
        if (railBase(n) !== base || CIRCUIT_KIND[n] !== CIRCUIT_KIND[id]) {
          // a rising rail: the next one up or down
          n = this.host.getBlock(cx, cy + 1, cz)
          if (CIRCUIT_KIND[n] === CIRCUIT_KIND[id]) cy++
          else {
            n = this.host.getBlock(cx, cy - 1, cz)
            if (CIRCUIT_KIND[n] === CIRCUIT_KIND[id]) cy--
            else break
          }
        }
        if (this.input(cx, cy, cz) > 0) return true
      }
    }
    return false
  }

  /**
   * Solve the wire network through (x, y, z): every connected wire's feed (what reaches it from outside
   * the wire), then levels spread out falling by one. Changed wire is set; its surroundings look again.
   */
  private solveWire(x: number, y: number, z: number) {
    const get = this.host.getBlock
    const cells: [number, number, number][] = [[x, y, z]]
    const index = new Map<number, number>([[key(x, y, z), 0]])
    const links: number[][] = [[]]
    for (let ci = 0; ci < cells.length && cells.length < 2048; ci++) {
      const [cx, cy, cz] = cells[ci]
      const openAbove = !SOLID_FOR_WIRE[get(cx, cy + 1, cz)]
      for (let d = 0; d < 4; d++) {
        const nx = cx + DIR6[d][0]
        const nz = cz + DIR6[d][2]
        const n = get(nx, cy, nz)
        const tries: [number, number, number][] = []
        if (isWire(n)) tries.push([nx, cy, nz])
        else {
          if (!SOLID_FOR_WIRE[n] && isWire(get(nx, cy - 1, nz))) tries.push([nx, cy - 1, nz])
          if (openAbove && SOLID_FOR_WIRE[n] && isWire(get(nx, cy + 1, nz))) tries.push([nx, cy + 1, nz])
        }
        for (const t of tries) {
          const tk = key(t[0], t[1], t[2])
          let ti = index.get(tk)
          if (ti === undefined) {
            ti = cells.length
            index.set(tk, ti)
            cells.push(t)
            links.push([])
          }
          links[ci].push(ti)
        }
      }
    }
    const level = new Int8Array(cells.length)
    // feeds, then the strongest spread first (levels 15 .. 1)
    const buckets: number[][] = Array.from({ length: 16 }, () => [])
    cells.forEach(([cx, cy, cz], i) => {
      this.solved.add(key(cx, cy, cz))
      const feed = this.input(cx, cy, cz, true)
      level[i] = feed
      if (feed > 0) buckets[feed].push(i)
    })
    for (let l = 15; l > 1; l--)
      for (const i of buckets[l]) {
        if (level[i] !== l) continue
        for (const j of links[i])
          if (level[j] < l - 1) {
            level[j] = l - 1
            buckets[l - 1].push(j)
          }
      }
    cells.forEach(([cx, cy, cz], i) => {
      const id = get(cx, cy, cz)
      const want = B.spark_wire_0 + level[i]
      if (id !== want) {
        this.settingWire = true
        this.host.setBlock(cx, cy, cz, want)
        this.settingWire = false
        // what is around it looks again (wire already solved stays solved this round)
        for (const [dx, dy, dz] of NEAR) {
          const k = key(cx + dx, cy + dy, cz + dz)
          if (!this.solved.has(k)) this.dirty.add(k)
        }
      }
    })
  }

  // ------------------------------------------------------------ delayed actions

  private fire(e: Ev) {
    const { x, y, z } = e
    const get = this.host.getBlock
    const id = get(x, y, z)
    const kind = CIRCUIT_KIND[id]
    const k = key(x, y, z)
    switch (e.kind) {
      case 'torch': {
        if (kind !== K.torch) return
        const a = attachDir(id)
        const ax = x + DIR6[a][0]
        const ay = y + DIR6[a][1]
        const az = z + DIR6[a][2]
        let want = !(SOLID_FOR_WIRE[get(ax, ay, az)] && this.blockPower(ax, ay, az, false) > 0) && (this.burnt.get(k) ?? 0) <= this.now
        if (want === torchLit(id)) return
        // one flickering faster than 8 times in 3 s burns out for 6 s
        const flips = (this.torchFlips.get(k) ?? []).filter(t => t > this.now - BALANCE.circuits.burnoutWindow)
        flips.push(this.now)
        this.torchFlips.set(k, flips)
        if (flips.length > BALANCE.circuits.burnoutFlips) {
          this.burnt.set(k, this.now + BALANCE.circuits.burnoutSteps)
          this.torchFlips.delete(k)
          want = false
          this.schedule(x, y, z, 'torch', BALANCE.circuits.burnoutSteps + 1, 0)
          this.host.sound('fizz', x + 0.5, y + 0.5, z + 0.5)
        }
        const wall = id >= B.wall_spark_torch_n
        const f = wall ? (id - B.wall_spark_torch_n) & 3 : 0
        this.host.setBlock(x, y, z, wall ? (want ? B.wall_spark_torch_n : B.wall_spark_torch_off_n) + f : want ? B.spark_torch : B.spark_torch_off)
        return
      }
      case 'relay': {
        if (kind !== K.relay) return
        const on = (id & 1) === 1
        if (!!e.value !== on) this.host.setBlock(x, y, z, e.value ? id + 1 : id - 1)
        this.dirty.add(k)
        return
      }
      case 'gauge': {
        if (kind !== K.gauge) return
        const want = this.gaugeLevel(x, y, z, id) > 0
        if (want !== ((id & 1) === 1)) this.host.setBlock(x, y, z, want ? id + 1 : id - 1)
        return
      }
      case 'lampoff':
        if (id === B.spark_lamp + 1 && this.input(x, y, z) === 0) this.host.setBlock(x, y, z, B.spark_lamp)
        return
      case 'release':
        if (kind === K.button && id & 1) {
          this.host.setBlock(x, y, z, id - 1)
          this.host.sound('click', x + 0.5, y + 0.5, z + 0.5)
        }
        return
      case 'pulse':
        if (kind === K.watcher && !(id & 1)) {
          this.host.setBlock(x, y, z, id + 1)
          this.schedule(x, y, z, 'unpulse', 1, 0)
        }
        return
      case 'unpulse':
        if (kind === K.watcher && id & 1) this.host.setBlock(x, y, z, id - 1)
        return
      case 'push':
      case 'pull': {
        if (kind !== K.piston) return
        const f = facing6(id, pistonBase(id))
        const p = this.input(x, y, z, false, f) > 0
        if (p && !(id & 1)) this.push(x, y, z, id, f)
        else if (!p && id & 1) this.pull(x, y, z, id, f)
        return
      }
      case 'fire':
        if (kind === K.launcher || kind === K.dropper) this.dispense(x, y, z, id, kind === K.launcher)
        else if (kind === K.crafter) this.craft(x, y, z, id)
        return
    }
  }

  // ------------------------------------------------------------ pistons

  /** can a piston move this block? (not containers, beds, doors, pistons at work, bedrock, obsidian...) */
  private movable(id: number) {
    const d = BLOCK_DEFS[id]
    if (!d || id === B.air || id === B.unloaded || d.hardness < 0 || id === B.obsidian) return false
    if (isContainer(id) || isFurnace(id) || isBed(id) || PARTNER_DY[id]) return false
    const k = CIRCUIT_KIND[id]
    if (k === K.head || (k === K.piston && id & 1) || k === K.launcher || k === K.dropper || k === K.crafter || k === K.funnel) return false
    return true
  }
  /** fragile: a piston breaks it (torches, plants, wire, switches...) */
  private fragile(id: number) {
    return !!SUPPORT[id] || !SOLID[id] || RENDER[id] === RENDER_TORCH
  }

  private push(x: number, y: number, z: number, id: number, f: number) {
    const get = this.host.getBlock
    const [dx, dy, dz] = DIR6[f]
    const line: number[] = []
    let cx = x + dx
    let cy = y + dy
    let cz = z + dz
    for (;;) {
      if (cy < 1 || cy > 126) return
      const b = get(cx, cy, cz)
      if (b === B.unloaded) return
      if (b === B.air || (REPLACEABLE[b] && !LIQUID[b]) || LIQUID[b]) break
      if (this.fragile(b) && this.movable(b)) break
      if (!this.movable(b) || line.length >= PUSH_LIMIT) return
      line.push(b)
      cx += dx
      cy += dy
      cz += dz
    }
    // the cell it all moves into: a fragile block there breaks
    const last = get(cx, cy, cz)
    if (last !== B.air && !LIQUID[last] && !REPLACEABLE[last]) this.host.dropBlock(cx, cy, cz, last)
    for (let i = line.length - 1; i >= 0; i--) this.host.setBlock(x + dx * (i + 2), y + dy * (i + 2), z + dz * (i + 2), line[i])
    this.host.setBlock(x + dx, y + dy, z + dz, B.piston_head_0 + f * 2 + (pistonBase(id) === B.sticky_piston_0 ? 1 : 0))
    this.host.setBlock(x, y, z, id + 1)
    this.host.sound('piston', x + 0.5, y + 0.5, z + 0.5)
  }

  private pull(x: number, y: number, z: number, id: number, f: number) {
    const get = this.host.getBlock
    const [dx, dy, dz] = DIR6[f]
    this.host.setBlock(x, y, z, id - 1)
    if (CIRCUIT_KIND[get(x + dx, y + dy, z + dz)] === K.head) this.host.setBlock(x + dx, y + dy, z + dz, B.air)
    if (pistonBase(id) === B.sticky_piston_0) {
      const far = get(x + 2 * dx, y + 2 * dy, z + 2 * dz)
      if (far !== B.air && this.movable(far) && !this.fragile(far) && get(x + dx, y + dy, z + dz) === B.air) {
        this.host.setBlock(x + 2 * dx, y + 2 * dy, z + 2 * dz, B.air)
        this.host.setBlock(x + dx, y + dy, z + dz, far)
      }
    }
    this.host.sound('piston', x + 0.5, y + 0.5, z + 0.5)
  }

  // ------------------------------------------------------------ machines

  /** a launcher shoots arrows, throws splash potions, pours buckets, uses bone meal; else (and a dropper) throws the item out */
  private dispense(x: number, y: number, z: number, id: number, launcher: boolean) {
    const m = this.host.machineSlots(x, y, z)
    if (!m) return
    const f = facing6(id, machineBase(id))
    const [dx, dy, dz] = DIR6[f]
    const full: number[] = []
    for (let i = 0; i < m.size; i++) if (m.slots[i]) full.push(i)
    if (!full.length) {
      this.host.sound('click', x + 0.5, y + 0.5, z + 0.5)
      return
    }
    const i = full[Math.floor(Math.random() * full.length)]
    const s = m.slots[i]!
    const fx = x + 0.5 + dx * 0.7
    const fy = y + 0.5 + dy * 0.7
    const fz = z + 0.5 + dz * 0.7
    const tx = x + dx
    const ty = y + dy
    const tz = z + dz
    const takeOne = () => {
      s.count--
      if (s.count <= 0) m.slots[i] = null
    }
    let done = false
    if (launcher) {
      const front = this.host.getBlock(tx, ty, tz)
      if (s.id === 'arrow') {
        this.host.shootArrow(fx, fy, fz, dx, dy + 0.1, dz)
        takeOne()
        done = true
      } else if (s.id.startsWith('splash_potion')) {
        this.host.throwSplash(fx, fy, fz, dx, dy + 0.1, dz, s.id)
        takeOne()
        done = true
      } else if ((s.id === 'water_bucket' || s.id === 'lava_bucket') && (front === B.air || REPLACEABLE[front])) {
        this.host.setBlock(tx, ty, tz, s.id === 'water_bucket' ? B.water : B.lava)
        m.slots[i] = { id: 'bucket', count: 1 }
        done = true
      } else if (s.id === 'bucket' && (front === B.water || front === B.lava)) {
        this.host.setBlock(tx, ty, tz, B.air)
        m.slots[i] = { id: front === B.water ? 'water_bucket' : 'lava_bucket', count: 1 }
        done = true
      } else if (s.id === 'bone_meal' && this.host.boneMeal(tx, ty, tz)) {
        takeOne()
        done = true
      }
    } else if (this.host.insertInto(tx, ty, tz, OPP6[f], { ...s, count: 1 })) {
      takeOne()
      done = true
    }
    if (!done) {
      this.host.launchItem(fx, fy, fz, { ...s, count: 1 }, dx * 3, dy * 3 + 1.5, dz * 3)
      takeOne()
    }
    this.host.machineTouched(m.key)
    this.host.sound(launcher ? 'launch' : 'click', x + 0.5, y + 0.5, z + 0.5)
  }

  /** a crafter makes its grid's recipe once; the result goes into a container in front, or out */
  private craft(x: number, y: number, z: number, id: number) {
    const m = this.host.machineSlots(x, y, z)
    if (!m) return
    const grid = m.slots.slice(0, 9)
    const out = this.host.craft(grid)
    if (!out) {
      this.host.sound('click', x + 0.5, y + 0.5, z + 0.5)
      return
    }
    for (let i = 0; i < 9; i++) {
      const s = m.slots[i]
      if (!s) continue
      s.count--
      if (s.count <= 0) m.slots[i] = null
    }
    const f = facing6(id, B.crafter_0)
    const [dx, dy, dz] = DIR6[f]
    let left = out.count
    while (left > 0 && this.host.insertInto(x + dx, y + dy, z + dz, OPP6[f], { ...out, count: 1 })) left--
    if (left > 0) this.host.launchItem(x + 0.5 + dx * 0.7, y + 0.5 + dy * 0.7, z + 0.5 + dz * 0.7, { ...out, count: left }, dx * 2, dy * 2 + 1, dz * 2)
    this.host.machineTouched(m.key)
    this.host.sound('craft', x + 0.5, y + 0.5, z + 0.5)
  }

  /** a funnel: passes one item on (down or to its side), then takes one in from above (unless powered) */
  private funnel(k: number) {
    const [x, y, z] = unkey(k)
    const id = this.host.getBlock(x, y, z)
    if (CIRCUIT_KIND[id] !== K.funnel || this.input(x, y, z) > 0) return
    const m = this.host.machineSlots(x, y, z)
    if (!m) return
    const f = id - B.funnel_0
    const out = f === 0 ? 5 : f - 1
    let changed = false
    for (let i = 0; i < m.size; i++) {
      const s = m.slots[i]
      if (!s) continue
      if (this.host.insertInto(x + DIR6[out][0], y + DIR6[out][1], z + DIR6[out][2], OPP6[out], { ...s, count: 1 })) {
        s.count--
        if (s.count <= 0) m.slots[i] = null
        changed = true
      }
      break
    }
    const room = (itemId: string) => {
      let n = 0
      for (let i = 0; i < m.size; i++) {
        const s = m.slots[i]
        if (!s) n += stackOf(itemId)
        else if (s.id === itemId && !s.ench && !s.name) n += stackOf(itemId) - s.count
      }
      return n
    }
    const above = this.host.getBlock(x, y + 1, z)
    let got: Stack1 | null = null
    if (isContainer(above) || isFurnace(above) || CIRCUIT_KIND[above]) {
      got = this.host.extractFrom(x, y + 1, z, room)
    } else got = this.host.absorbItem(x, y + 1, z, room)
    if (got) {
      let left = got.count
      for (let i = 0; i < m.size && left > 0; i++) {
        const s = m.slots[i]
        if (s && s.id === got.id && !s.ench && !s.name && !got.ench && s.count < stackOf(got.id)) {
          const n = Math.min(left, stackOf(got.id) - s.count)
          s.count += n
          left -= n
        }
      }
      for (let i = 0; i < m.size && left > 0; i++)
        if (!m.slots[i]) {
          m.slots[i] = { ...got, count: left }
          left = 0
        }
      changed = true
    }
    if (changed) this.host.machineTouched(m.key)
  }

  // ------------------------------------------------------------ polled parts

  private pollPlate(k: number) {
    const [x, y, z] = unkey(k)
    const id = this.host.getBlock(x, y, z)
    if (CIRCUIT_KIND[id] !== K.plate) return
    const wood = id >= B.wood_plate
    const pressed = this.host.pressedBy(x, y, z, wood)
    const down = plateDown(id)
    if (pressed) {
      this.plateRelease.delete(k)
      if (!down) {
        this.host.setBlock(x, y, z, id + 1)
        this.host.sound('click', x + 0.5, y + 0.1, z + 0.5)
      }
    } else if (down) {
      const at = this.plateRelease.get(k)
      if (at === undefined) this.plateRelease.set(k, this.now + 10)
      else if (this.now >= at) {
        this.plateRelease.delete(k)
        this.host.setBlock(x, y, z, id - 1)
        this.host.sound('click', x + 0.5, y + 0.1, z + 0.5)
      }
    }
  }

  private pollDetector(k: number) {
    const [x, y, z] = unkey(k)
    const id = this.host.getBlock(x, y, z)
    if (CIRCUIT_KIND[id] !== K.drail) return
    const on = this.host.cartOn(x, y, z)
    if (on !== ((id & 1) === 1)) this.host.setBlock(x, y, z, on ? id + 1 : id - 1)
  }
}

/** how many of an item stack together */
const stackOf = (id: string) => ITEM_REGISTRY.get(id)?.stack ?? 64
