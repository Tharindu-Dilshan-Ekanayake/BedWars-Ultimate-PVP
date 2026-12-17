/**
 * Block shapes that are not full cubes: stairs, slabs, walls, fences, panes, fence gates, doors,
 * trapdoors, carpets; lanterns, ladders, campfires, composters, cauldrons, chains, flower pots,
 * paper lanterns; the enchanting altar, anvils and grindstones. One description per shape gives the boxes it is drawn with (mesher) and the
 * boxes the player collides with (physics); walls, fences and panes connect to their neighbours.
 * Shared by the browser, the mesher worker and the server. Boxes are in 1/16 of a block, inside the
 * cell: [x0, y0, z0, x1, y1, z1].
 *
 * State per block id (content: shape): kind, facing (0 n / 1 e / 2 s / 3 w, the way the player
 * looked when placing), and flags: top (upside-down stairs, top slab, top trapdoor), upper (door's
 * upper half), open (doors, gates, trapdoors).
 */
import { BLOCK_DATA, BLOCK_LIMIT, type ShapeKind } from './content/index.ts'
import { B } from './content/ids.ts'

export const SHAPE_NONE = 0
export const KIND_CODE: Record<ShapeKind, number> = {
  stairs: 1,
  slab: 2,
  wall: 3,
  fence: 4,
  pane: 5,
  gate: 6,
  door: 7,
  trapdoor: 8,
  carpet: 9,
  // content phase 5
  lantern: 10,
  ladder: 11,
  campfire: 12,
  composter: 13,
  cauldron: 14,
  chain: 15,
  pot: 16,
  paper: 17,
  // content phase 8
  altar: 18,
  anvil: 19,
  grindstone: 20,
  // content phase 9
  alembic: 21,
  // content phase 11
  wire: 22,
  rail: 23,
  lever: 24,
  button: 25,
  plate: 26,
  relay: 27,
  piston: 28,
  piston_head: 29,
  funnel: 30,
  // content phase 12
  egg: 31,
  urn: 32,
  skull: 33,
  heart: 34,
  // decoration (2026-12)
  candle: 35,
  chair: 36,
  table: 37,
  sign: 38,
  wall_sign: 39,
  painting: 40,
  banner: 41,
  // lights and beds (2026-12)
  table_lamp: 42,
  floor_lamp: 43,
  post: 44,
  street_lamp: 45,
  garden_lamp: 46,
  chandelier: 47,
  wall_lamp: 48,
  // modern world (2026-12)
  boxes: 49
}
export const SHAPE_KIND = new Uint8Array(BLOCK_LIMIT)
export const SHAPE_FACING = new Uint8Array(BLOCK_LIMIT)
export const SHAPE_TOP = new Uint8Array(BLOCK_LIMIT)
export const SHAPE_UPPER = new Uint8Array(BLOCK_LIMIT)
export const SHAPE_OPEN = new Uint8Array(BLOCK_LIMIT)
/** fill level (composter 0..7, cauldron 0..3) */
export const SHAPE_LEVEL = new Uint8Array(BLOCK_LIMIT)
/** what fences / walls / panes join up with: a group number (fences of any wood join, and gates) */
export const CONNECT_GROUP = new Uint8Array(BLOCK_LIMIT)
export const GROUP_FENCE = 1
export const GROUP_WALL = 2
export const GROUP_PANE = 3
for (const b of BLOCK_DATA) {
  if (!b?.shape) continue
  const s = b.shape
  const kind = KIND_CODE[s.kind]
  SHAPE_KIND[b.id] = kind
  SHAPE_FACING[b.id] = s.facing ?? 0
  SHAPE_TOP[b.id] = s.top ? 1 : 0
  SHAPE_UPPER[b.id] = s.upper ? 1 : 0
  SHAPE_OPEN[b.id] = s.open ? 1 : 0
  SHAPE_LEVEL[b.id] = s.level ?? 0
  CONNECT_GROUP[b.id] = s.kind === 'fence' || s.kind === 'gate' ? GROUP_FENCE : s.kind === 'wall' ? GROUP_WALL : s.kind === 'pane' ? GROUP_PANE : 0
}

/**
 * Modern world (data/city.ts): blocks drawn with the boxes their data gives (turned once here for
 * their facing, so shapeBoxes only copies), models of several blocks (cars), cubes that lie the way the
 * player looks (road markings)
 */
const BOX_LIST: (number[] | undefined)[] = []
const COLLIDE_LIST: (number[] | undefined)[] = []
/** a model's part of each block (-1: none), the id of part 0 in its facing, the parts' cells (turned) by part 0's id */
export const MODEL_PART = new Int16Array(BLOCK_LIMIT).fill(-1)
const MODEL_FIRST = new Uint16Array(BLOCK_LIMIT)
const MODEL_CELLS = new Map<number, Int8Array>()
/** a turning cube: the first of its ids (-1: none) and how many (2 or 4) */
export const TURN_FIRST = new Int16Array(BLOCK_LIMIT).fill(-1)
export const TURN_COUNT = new Uint8Array(BLOCK_LIMIT)
/** boxes given for north turned to `facing` (as rot below: (x, z) -> (16 - z, x) per step clockwise) */
const turned = (boxes: number[], facing: number) => {
  const out: number[] = []
  for (let k = 0; k + 5 < boxes.length; k += 6) {
    let [x0, z0, x1, z1] = [boxes[k], boxes[k + 2], boxes[k + 3], boxes[k + 5]]
    for (let r = 0; r < facing; r++) [x0, z0, x1, z1] = [16 - z1, x0, 16 - z0, x1]
    out.push(x0, boxes[k + 1], z0, x1, boxes[k + 4], z1)
  }
  return out
}
for (const b of BLOCK_DATA) {
  if (!b) continue
  const f = b.shape?.facing ?? 0
  if (b.boxes) {
    BOX_LIST[b.id] = turned(b.boxes, f)
    COLLIDE_LIST[b.id] = b.collide ? turned(b.collide, f) : BOX_LIST[b.id]
  }
  if (b.model) {
    MODEL_PART[b.id] = b.model.part
    MODEL_FIRST[b.id] = b.model.first
    if (!MODEL_CELLS.has(b.model.first)) {
      // (dx, dz) turned 90 degrees clockwise per step, as the boxes are: (dx, dz) -> (-dz, dx)
      const c = b.model.cells
      const out = new Int8Array(c.length)
      for (let k = 0; k < c.length; k += 3) {
        let dx = c[k]
        let dz = c[k + 2]
        for (let r = 0; r < f; r++) [dx, dz] = [-dz, dx]
        out[k] = dx
        out[k + 1] = c[k + 1]
        out[k + 2] = dz
      }
      MODEL_CELLS.set(b.model.first, out)
    }
  }
  if (b.turn) {
    TURN_FIRST[b.id] = b.turn.first
    TURN_COUNT[b.id] = b.turn.count
  }
}
/** the id a turning cube takes when the player looks along `facing` (any other block: itself) */
export const turnedId = (id: number, facing: number) => (TURN_FIRST[id] < 0 ? id : TURN_FIRST[id] + (TURN_COUNT[id] === 2 ? facing & 1 : facing))

/** the other parts of model block `id` at (x, y, z) into `out`: x, y, z, id each (no allocation) */
export const modelParts = (id: number, x: number, y: number, z: number, out: number[]) => {
  out.length = 0
  const part = MODEL_PART[id]
  if (part < 0) return
  const first = MODEL_FIRST[id]
  const cells = MODEL_CELLS.get(first)
  if (!cells) return
  // part 0's cell, then every other part from it
  const ax = x - cells[part * 3]
  const ay = y - cells[part * 3 + 1]
  const az = z - cells[part * 3 + 2]
  for (let p = 0, k = 0; k < cells.length; p++, k += 3) if (p !== part) out.push(ax + cells[k], ay + cells[k + 1], az + cells[k + 2], first + p)
}

/** a sign (standing or on a wall): it can be written on (sim/signs.ts) */
export const isSign = (id: number) => SHAPE_KIND[id] === KIND_CODE.sign || SHAPE_KIND[id] === KIND_CODE.wall_sign

/** 2 x 2 paintings (data/decor.ts): the part of each block (0 bottom left, 1 bottom right, 2 top left, 3 top right, seen from the front); -1 = none */
export const BIG_PART = new Int8Array(BLOCK_LIMIT).fill(-1)
for (const b of BLOCK_DATA) if (b?.name.endsWith('_big_painting')) BIG_PART[b.id] = ((b.id - B.big_painting_0) >> 2) & 3

/** the other three parts of 2 x 2 painting block `id` at (x, y, z) into `out`: x, y, z, id each (no allocation) */
export const bigPaintingParts = (id: number, x: number, y: number, z: number, out: number[]) => {
  out.length = 0
  const part = BIG_PART[id]
  if (part < 0) return
  const [dx, dz] = DIRS[SHAPE_FACING[id]]
  // to the right as seen by someone facing the wall
  const rx = -dz
  const rz = dx
  const bx = x - rx * (part & 1)
  const by = y - (part >> 1)
  const bz = z - rz * (part & 1)
  const first = id - part * 4
  for (let p = 0; p < 4; p++) if (p !== part) out.push(bx + rx * (p & 1), by + (p >> 1), bz + rz * (p & 1), first + p * 4)
}

/** paintings and banners: they only hang on a wall (placed on the side clicked) */
export const WALL_ONLY = new Uint8Array(BLOCK_LIMIT)
for (const b of BLOCK_DATA) if (b?.shape && (b.shape.kind === 'painting' || b.shape.kind === 'banner' || b.shape.kind === 'wall_lamp')) WALL_ONLY[b.id] = 1

/** a family's block for a state: "name|facing|top|upper|open" -> id */
const VARIANTS = new Map<string, number>()
for (const b of BLOCK_DATA) {
  if (!b?.shape) continue
  const s = b.shape
  const key = `${b.name}|${s.facing ?? 0}|${s.top ? 1 : 0}|${s.upper ? 1 : 0}|${s.open ? 1 : 0}`
  if (!VARIANTS.has(key)) VARIANTS.set(key, b.id)
}
/** kinds that turn with the player / have a top (upper half) variant */
export const HAS_FACING = new Set([KIND_CODE.stairs, KIND_CODE.gate, KIND_CODE.door, KIND_CODE.trapdoor, KIND_CODE.anvil, KIND_CODE.grindstone, KIND_CODE.chair, KIND_CODE.boxes])
export const HAS_TOP = new Set([KIND_CODE.stairs, KIND_CODE.slab, KIND_CODE.trapdoor])
/** the block of family `name` facing `facing`, top or bottom (closed, lower half); -1 if none */
export const shapeVariant = (name: string, kind: number, facing: number, top: boolean) =>
  VARIANTS.get(`${name}|${HAS_FACING.has(kind) ? facing : 0}|${HAS_TOP.has(kind) && top ? 1 : 0}|0|0`) ??
  // (boxes that look the same every way have one facing only)
  VARIANTS.get(`${name}|0|${HAS_TOP.has(kind) && top ? 1 : 0}|0|0`) ??
  -1

/** a door's half: family `name`, facing, upper half or not (closed); -1 if none */
export const doorVariant = (name: string, facing: number, upper: boolean) => VARIANTS.get(`${name}|${facing}|0|${upper ? 1 : 0}|0`) ?? -1

/**
 * content phase 11: what spark wire joins up with: 1 = everything that gives or takes power on any
 * side (wire, torches, switches, plates, a spark block, watchers); 2 = relays and gauges (only along
 * their line)
 */
export const WIRE_LINK = new Uint8Array(BLOCK_LIMIT)
for (const b of BLOCK_DATA) {
  if (!b) continue
  if (['spark_wire', 'spark_torch', 'lever', 'stone_button', 'wood_button', 'stone_plate', 'wood_plate', 'spark_block', 'watcher', 'detector_rail'].includes(b.name)) WIRE_LINK[b.id] = 1
  if (b.name === 'relay' || b.name === 'gauge') WIRE_LINK[b.id] = 2
}
/** is this block spark wire? */
export const isWire = (id: number) => SHAPE_KIND[id] === KIND_CODE.wire

/** neighbour offsets per facing: n (-z), e (+x), s (+z), w (-x) */
export const DIRS: [number, number][] = [[0, -1], [1, 0], [0, 1], [-1, 0]]

type Get = (x: number, y: number, z: number) => number

/**
 * Which ways spark wire at (x, y, z) runs: bits 0..3 = n e s w along the ground (to what it joins,
 * or to wire one block down that side), bits 4..7 = it climbs the side of the block on that side to
 * wire one block up (only when nothing solid is over it).
 */
export const wireLinks = (x: number, y: number, z: number, get: Get) => {
  let mask = 0
  const openAbove = !SOLID_FOR_WIRE[get(x, y + 1, z)]
  for (let d = 0; d < 4; d++) {
    const nx = x + DIRS[d][0]
    const nz = z + DIRS[d][1]
    const n = get(nx, y, nz)
    const link = WIRE_LINK[n]
    if (link === 1 || (link === 2 && (SHAPE_FACING[n] & 1) === (d & 1))) mask |= 1 << d
    else if (!SOLID_FOR_WIRE[n] && isWire(get(nx, y - 1, nz))) mask |= 1 << d
    if (openAbove && SOLID_FOR_WIRE[n] && isWire(get(nx, y + 1, nz))) mask |= (1 << d) | (1 << (d + 4))
  }
  return mask
}
/** full blocks wire cannot pass (filled in by blocks.ts: solid opaque cubes) */
export const SOLID_FOR_WIRE = new Uint8Array(BLOCK_LIMIT)

/** a box for a 6-way facing (n e s w up down) given for north (front at z = 0); up / down: front at y = 16 / 0 */
const rot6 = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, facing: number, out: number[]) => {
  if (facing < 4) return rot(x0, y0, z0, x1, y1, z1, facing, out)
  // north's z becomes y: up = front at the top (z 0 -> y 16), down = front at the bottom
  if (facing === 4) out.push(x0, 16 - z1, y0, x1, 16 - z0, y1)
  else out.push(x0, z0, y0, x1, z1, y1)
}
/** full solid cubes (glass too) that fences, walls and panes also join (filled in by blocks.ts) */
export const CONNECTS_FULL = new Uint8Array(BLOCK_LIMIT)

/** which of the 4 sides (bits n e s w) a fence / wall / pane at (x, y, z) connects to */
export const connections = (id: number, x: number, y: number, z: number, get: Get) => {
  const group = CONNECT_GROUP[id]
  let mask = 0
  for (let d = 0; d < 4; d++) {
    const n = get(x + DIRS[d][0], y, z + DIRS[d][1])
    const g = CONNECT_GROUP[n]
    // gates join fences only along their wall line (sideways to their facing)
    const gateOk = SHAPE_KIND[n] !== KIND_CODE.gate || (SHAPE_FACING[n] & 1) !== (d & 1)
    if ((g === group && gateOk) || CONNECTS_FULL[n]) mask |= 1 << d
  }
  return mask
}

/** rotate a box given for facing north (0) to `facing` about the cell centre (y unchanged); no allocation */
const rot = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, facing: number, out: number[]) => {
  for (let r = 0; r < facing; r++) {
    // 90 degrees clockwise seen from above: (x, z) -> (16 - z, x)
    const nx0 = 16 - z1
    const nx1 = 16 - z0
    const nz0 = x0
    const nz1 = x1
    x0 = nx0
    x1 = nx1
    z0 = nz0
    z1 = nz1
  }
  out.push(x0, y0, z0, x1, y1, z1)
}

/**
 * Push the boxes of block `id` at (x, y, z) into `out` (6 numbers each, 1/16 units in the cell).
 * collide = the collision boxes (fences and walls are 1.5 blocks high, open gates are passable).
 */
export const shapeBoxes = (id: number, x: number, y: number, z: number, get: Get, collide: boolean, out: number[]) => {
  const kind = SHAPE_KIND[id]
  const f = SHAPE_FACING[id]
  const top = SHAPE_TOP[id] === 1
  switch (kind) {
    case 1: {
      // stairs: a slab, and a step on the half they rise towards (facing north: z 0..8)
      out.push(0, top ? 8 : 0, 0, 16, top ? 16 : 8, 16)
      rot(0, top ? 0 : 8, 0, 16, top ? 8 : 16, 8, f, out)
      return
    }
    case 2:
      out.push(0, top ? 8 : 0, 0, 16, top ? 16 : 8, 16)
      return
    case 9:
      out.push(0, 0, 0, 16, 1, 16)
      return
    case 7: {
      // door: 3 px thick on the far side; open = swung to the left side
      const open = SHAPE_OPEN[id] === 1
      if (open) rot(0, 0, 0, 3, 16, 16, f, out)
      else rot(0, 0, 0, 16, 16, 3, f, out)
      return
    }
    case 8: {
      // trapdoor: 3 px at the bottom or top; open = standing against the far side
      if (SHAPE_OPEN[id]) rot(0, 0, 0, 16, 16, 3, f, out)
      else out.push(0, top ? 13 : 0, 0, 16, top ? 16 : 3, 16)
      return
    }
    case 6: {
      // fence gate (facing north: its line runs east-west): two posts and, closed, two bars
      const h = collide ? 24 : 16
      const open = SHAPE_OPEN[id] === 1
      rot(0, 5, 7, 2, h, 9, f, out)
      rot(14, 5, 7, 16, h, 9, f, out)
      if (collide) {
        if (!open) rot(0, 5, 7, 16, h, 9, f, out)
        return
      }
      if (open) {
        // the two halves swung back
        rot(0, 6, 9, 2, 9, 15, f, out)
        rot(0, 12, 9, 2, 15, 15, f, out)
        rot(14, 6, 9, 16, 9, 15, f, out)
        rot(14, 12, 9, 16, 15, 15, f, out)
      } else {
        rot(2, 6, 7, 14, 9, 9, f, out)
        rot(2, 12, 7, 14, 15, 9, f, out)
        rot(6, 9, 7, 10, 12, 9, f, out)
      }
      return
    }
    case 4: {
      // fence: a post, two bars to each connected side
      const m = connections(id, x, y, z, get)
      const h = collide ? 24 : 16
      out.push(6, 0, 6, 10, h, 10)
      for (let d = 0; d < 4; d++) {
        if (!(m & (1 << d))) continue
        if (collide) rot(6, 0, 0, 10, h, 6, d, out)
        else {
          rot(7, 6, 0, 9, 9, 6, d, out)
          rot(7, 12, 0, 9, 15, 6, d, out)
        }
      }
      return
    }
    case 3: {
      // wall: a post (dropped where the wall runs straight through), sides 14 high
      const m = connections(id, x, y, z, get)
      const h = collide ? 24 : 16
      const straight = m === 0b0101 || m === 0b1010
      if (!straight || collide) out.push(4, 0, 4, 12, h, 12)
      for (let d = 0; d < 4; d++) if (m & (1 << d)) rot(5, 0, 0, 11, collide ? 24 : 14, straight ? 16 : 4, d, out)
      return
    }
    case 5: {
      // pane: a thin post, arms to connected sides (alone: a small cross)
      let m = connections(id, x, y, z, get)
      if (!m) m = 0b1111
      out.push(7, 0, 7, 9, 16, 9)
      for (let d = 0; d < 4; d++) if (m & (1 << d)) rot(7, 0, 0, 9, 16, 7, d, out)
      return
    }
    case 10:
      // lantern: a glass body, a cap and a handle (standing) or a chain up to the ceiling (hanging)
      if (top) {
        out.push(5, 1, 5, 11, 8, 11, 6, 8, 6, 10, 10, 10)
        out.push(7.5, 10, 7, 8.5, 16, 9, 7, 10, 7.5, 9, 16, 8.5)
      } else out.push(5, 0, 5, 11, 7, 11, 6, 7, 6, 10, 9, 10, 7, 9, 7.5, 9, 11, 8.5)
      return
    case 11:
      // ladder: flat against the wall on its side
      rot(0, 0, 0, 16, 16, 1, f, out)
      return
    case 12:
      // campfire: two logs along x, two across them, embers in the middle (collision: 7 high)
      if (collide) {
        out.push(0, 0, 0, 16, 7, 16)
        return
      }
      out.push(0, 0, 1, 16, 4, 5, 0, 0, 11, 16, 4, 15)
      out.push(1, 3, 0, 5, 7, 16, 11, 3, 0, 15, 7, 16)
      out.push(5, 0, 5, 11, 1, 11)
      return
    case 13: {
      // composter: four plank walls, a floor, the compost rising with the level (7 = full, ready)
      out.push(0, 0, 0, 16, 16, 2, 0, 0, 14, 16, 16, 16, 0, 0, 2, 2, 16, 14, 14, 0, 2, 16, 16, 14, 2, 0, 2, 14, 2, 14)
      const level = SHAPE_LEVEL[id]
      if (level > 0) out.push(2, 2, 2, 14, level === 7 ? 15 : 2 + level * 2, 14)
      return
    }
    case 14: {
      // cauldron: four short legs, walls, a floor, water a third / two thirds / full
      out.push(0, 0, 0, 4, 3, 4, 12, 0, 0, 16, 3, 4, 0, 0, 12, 4, 3, 16, 12, 0, 12, 16, 3, 16)
      out.push(0, 3, 0, 16, 16, 2, 0, 3, 14, 16, 16, 16, 0, 3, 2, 2, 16, 14, 14, 3, 2, 16, 16, 14, 2, 3, 2, 14, 4, 14)
      const level = SHAPE_LEVEL[id]
      if (level > 0) out.push(2, 4, 2, 14, level === 1 ? 9 : level === 2 ? 12 : 15, 14)
      return
    }
    case 15:
      // chain: two thin crossed strips of links
      out.push(6.5, 0, 7.5, 9.5, 16, 8.5, 7.5, 0, 6.5, 8.5, 16, 9.5)
      return
    case 16:
      // flower pot (its plant: the block's `cross`)
      out.push(5, 0, 5, 11, 6, 11)
      return
    case 17:
      // paper lantern: a round-ish paper body between two wooden caps, a cord on top
      out.push(3, 1, 3, 13, 13, 13, 5, 0, 5, 11, 1, 11, 5, 13, 5, 11, 14, 11, 7.5, 14, 7.5, 8.5, 16, 8.5)
      return
    case 18:
      // enchanting altar: a stepped basalt pedestal, a reading plate, a crystal floating above it
      if (collide) {
        out.push(0, 0, 0, 16, 12, 16)
        return
      }
      out.push(1, 0, 1, 15, 3, 15, 3, 3, 3, 13, 5, 13, 5, 5, 5, 11, 10, 11, 2, 10, 2, 14, 12, 14)
      out.push(6.5, 13, 6.5, 9.5, 16, 9.5)
      return
    case 19:
      // anvil (long side across the facing): feet, a plinth, a narrow waist, the broad face on top
      if (collide) {
        rot(0, 0, 2, 16, 16, 14, f, out)
        return
      }
      rot(1, 0, 2, 15, 2, 14, f, out)
      rot(3, 2, 4, 13, 4, 12, f, out)
      rot(5, 4, 6, 11, 10, 10, f, out)
      rot(0, 10, 3, 16, 16, 13, f, out)
      return
    case 20:
      // grindstone: the wheel (axle along the facing's side line) between two legs
      if (collide) {
        rot(1, 0, 1, 15, 16, 15, f, out)
        return
      }
      rot(5, 2, 1, 11, 16, 15, f, out)
      rot(1, 0, 6, 3, 11, 10, f, out)
      rot(13, 0, 6, 15, 11, 10, f, out)
      rot(3, 8, 7, 5, 10, 9, f, out)
      rot(11, 8, 7, 13, 10, 9, f, out)
      return
    case 21:
      // alembic: a round stone foot, a rod, three glass flasks hung around it
      if (collide) {
        out.push(1, 0, 1, 15, 14, 15)
        return
      }
      out.push(2, 0, 2, 14, 2, 14, 7, 2, 7, 9, 14, 9)
      out.push(2, 2, 6, 5, 7, 9, 11, 2, 6, 14, 7, 9, 6, 2, 11, 9, 7, 14)
      out.push(6.5, 13, 6.5, 9.5, 15, 9.5)
      return
    // ---- content phase 11
    case 22: {
      // spark wire: a dot, arms to what it joins (one way only: a straight line), strips up block sides
      let m = wireLinks(x, y, z, get)
      let ground = m & 15
      if (ground === 0) ground = 15
      else if (ground === 1 || ground === 4) ground |= 5
      else if (ground === 2 || ground === 8) ground |= 10
      m = (m & 0xf0) | ground
      out.push(5, 0, 5, 11, 0.5, 11)
      for (let d = 0; d < 4; d++) {
        if (m & (1 << d)) rot(6, 0, 0, 10, 0.5, 5, d, out)
        if (m & (1 << (d + 4))) rot(6, 0, 0, 10, 16, 0.5, d, out)
      }
      return
    }
    case 23: {
      // rail: flat on the ground; rising ones climb in 8 steps towards their high side
      const shape = SHAPE_LEVEL[id]
      if (shape < 2 || shape > 5) {
        out.push(0, 0, 0, 16, 1, 16)
        return
      }
      const toward = shape === 2 ? 1 : shape === 3 ? 3 : shape === 4 ? 0 : 2
      for (let k = 0; k < 8; k++) rot(0, 0, 14 - 2 * k, 16, 2 * k + 2, 16 - 2 * k, toward, out)
      return
    }
    case 24: {
      // lever: a stone base on the floor or a wall, a stick thrown one way or the other
      const on = SHAPE_OPEN[id] === 1
      if (top) {
        rot(5, 0, 4, 11, 3, 12, f, out)
        rot(7, 3, 7, 9, 7, 9, f, out)
        rot(7, 7, on ? 9 : 5, 9, 10, on ? 11 : 7, f, out)
      } else {
        rot(5, 4, 0, 11, 12, 3, f, out)
        rot(7, 7, 3, 9, 9, 7, f, out)
        rot(7, on ? 9 : 4, 5, 9, on ? 12 : 7, 7, f, out)
      }
      return
    }
    case 25: {
      // button: a small block on the floor or a wall, pressed in
      const t = SHAPE_OPEN[id] === 1 ? 1 : 2
      if (top) rot(5, 0, 6, 11, t, 10, f, out)
      else rot(5, 6, 0, 11, 10, t, f, out)
      return
    }
    case 26:
      // pressure plate
      out.push(1, 0, 1, 15, SHAPE_OPEN[id] ? 0.5 : 1, 15)
      return
    case 27: {
      // relay (level = delay 1..4): a slab, a torch at the back and one further forward the longer the
      // delay; gauge (level 0): two torches at the back, a small one at the front (taller: subtracting)
      out.push(0, 0, 0, 16, 2, 16)
      if (collide) return
      const delay = SHAPE_LEVEL[id]
      if (delay > 0) {
        rot(7, 2, 12, 9, 7, 14, f, out)
        const z0 = 8 - (delay - 1) * 2
        rot(7, 2, z0, 9, 7, z0 + 2, f, out)
      } else {
        rot(3, 2, 12, 5, 7, 14, f, out)
        rot(11, 2, 12, 13, 7, 14, f, out)
        rot(7, 2, 2, 9, top ? 7 : 5, 4, f, out)
      }
      return
    }
    case 28:
      // an extended piston's base: its back 12 px (the head stands in the next cell)
      rot6(0, 0, 4, 16, 16, 16, f, out)
      return
    case 29:
      // a piston head: the plate at the front, the rod back through the cell
      rot6(0, 0, 0, 16, 16, 4, f, out)
      if (!collide) rot6(6, 6, 4, 10, 10, 16, f, out)
      return
    case 30:
      // funnel: a wide top, a narrower middle, the spout down or to a side
      out.push(0, 10, 0, 16, 16, 16, 4, 4, 4, 12, 10, 12)
      if (collide) return
      if (top) out.push(6, 0, 6, 10, 4, 10)
      else rot(6, 4, 0, 10, 8, 4, f, out)
      return
    // ---- content phase 12
    case 31:
      // the wyrm's egg: rounded in steps
      if (collide) {
        out.push(4, 0, 4, 12, 14, 12)
        return
      }
      out.push(5, 0, 5, 11, 2, 11, 4, 2, 4, 12, 8, 12, 5, 8, 5, 11, 12, 11, 6, 12, 6, 10, 14, 10)
      return
    case 32:
      // a relic pot: a foot, a round belly, a neck and a lip
      if (collide) {
        out.push(2, 0, 2, 14, 14, 14)
        return
      }
      out.push(4, 0, 4, 12, 1, 12, 2, 1, 2, 14, 10, 14, 4, 10, 4, 12, 12, 12, 3, 12, 3, 13, 14, 13)
      return
    case 33:
      // a skull on the ground
      out.push(4, 0, 4, 12, 8, 12)
      return
    case 34:
      // a tide heart floating in its cell (awake: its shell opens out)
      if (SHAPE_OPEN[id]) out.push(4, 4, 4, 12, 12, 12)
      else out.push(5, 5, 5, 11, 11, 11)
      return
    case 35:
      // candle: a short wax stick (its flame: the block's `cross`)
      out.push(6, 0, 6, 10, 7, 10)
      return
    case 36:
      // chair (its back on the far side from the player who placed it): four legs, a seat, a back of two posts and two rails
      if (collide) {
        out.push(2, 0, 2, 14, 8, 14)
        rot(2, 8, 2, 14, 16, 4, f, out)
        return
      }
      out.push(2, 0, 2, 4, 6, 4, 12, 0, 2, 14, 6, 4, 2, 0, 12, 4, 6, 14, 12, 0, 12, 14, 6, 14)
      out.push(2, 6, 2, 14, 8, 14)
      rot(2, 8, 2, 4, 16, 4, f, out)
      rot(12, 8, 2, 14, 16, 4, f, out)
      rot(4, 10, 2, 12, 11, 3, f, out)
      rot(4, 13, 2, 12, 15, 3, f, out)
      return
    case 37:
      // table: a top on one turned post with a foot (tables side by side make one long table)
      if (collide) {
        out.push(0, 0, 0, 16, 16, 16)
        return
      }
      out.push(0, 13, 0, 16, 16, 16, 6, 2, 6, 10, 13, 10, 3, 0, 3, 13, 2, 13)
      return
    case 38:
      // sign on a post: the board across the player's view (its text on the side towards them)
      out.push(7, 0, 7, 9, 9, 9)
      rot(0, 9, 7, 16, 16, 9, f, out)
      return
    case 39:
      // sign on a wall: a board against the side it hangs on
      rot(0, 4, 0, 16, 12, 2, f, out)
      return
    case 40:
      // painting: flat on the wall
      rot(0, 0, 0, 16, 16, 1, f, out)
      return
    case 41:
      // banner: a rod on the wall, the cloth hanging from it (whole sixteenths: the mesher keeps no halves)
      rot(1, 14, 0, 15, 15, 2, f, out)
      rot(2, 1, 1, 14, 14, 2, f, out)
      return
    case 42:
      // table lamp: a round foot, a thin stem, a drum shade glowing from inside
      out.push(5, 0, 5, 11, 1, 11, 7, 1, 7, 9, 7, 9, 3, 7, 3, 13, 14, 13)
      return
    case 43:
      // floor lamp: a heavy foot, a tall pole, a wide shade at the top
      out.push(4, 0, 4, 12, 1, 12, 7, 1, 7, 9, 10, 9, 3, 10, 3, 13, 16, 13)
      return
    case 44:
      // lamp post: a slim iron column (posts stacked make a tall one, a street lamp on top)
      out.push(6, 0, 6, 10, 16, 10)
      return
    case 45:
      // street lamp: the post's end, a collar, a glass lantern, a broad cap
      if (collide) {
        out.push(6, 0, 6, 10, 16, 10)
        return
      }
      out.push(6, 0, 6, 10, 9, 10, 5, 9, 5, 11, 10, 11, 4, 10, 4, 12, 15, 12, 3, 15, 3, 13, 16, 13)
      return
    case 46:
      // garden lamp: a short stone bollard, a glowing band, a cap
      out.push(5, 0, 5, 11, 8, 11, 5, 8, 5, 11, 12, 11, 4, 12, 4, 12, 13, 12)
      return
    case 47:
      // chandelier: a chain from the ceiling, a hub, two crossed arms, four candles with glowing tips
      out.push(7, 12, 7, 9, 16, 9, 6, 6, 6, 10, 12, 10)
      out.push(1, 6, 7, 15, 7, 9, 7, 6, 1, 9, 7, 15)
      out.push(1, 7, 7, 3, 11, 9, 13, 7, 7, 15, 11, 9, 7, 7, 1, 9, 11, 3, 7, 7, 13, 9, 11, 15)
      return
    case 48:
      // wall lamp: a plate on the wall, a short arm, a glass globe
      rot(6, 4, 0, 10, 10, 1, f, out)
      rot(7, 6, 1, 9, 7, 4, f, out)
      rot(5, 6, 3, 11, 12, 9, f, out)
      return
    case 49: {
      // the modern world's things: their own boxes, turned already (data/city.ts)
      const list = collide ? COLLIDE_LIST[id] : BOX_LIST[id]
      if (list) for (let k = 0; k < list.length; k++) out.push(list[k])
      return
    }
  }
}
