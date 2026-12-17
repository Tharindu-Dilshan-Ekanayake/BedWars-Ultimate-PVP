/**
 * The modern world (the user, 2026-12-16): roads and city things, modern building blocks, things for
 * inside a home, park and sport things, and cars to put on the roads (placed only, not driven). All in
 * the creative inventory's Modern tab (ui/creative). Textures are painted in code (voxel/textures.ts)
 * and shared where they can be: the block atlas has room for 1024 textures.
 *
 * Shaped things are boxes given as data (BlockData.boxes, shape kind 'boxes': sim/shapes.ts), for a
 * player who looked north when placing: the thing's front faces them (south, z = 16), its back is north.
 * A car is a model of 12 blocks (2 wide, 4 long, 2 high: parts placed and taken away together); it
 * points the way the player looked, its rear left cell where they clicked.
 *
 * Block ids (fixed: saves keep them):
 *   2464 + n       cubes and simple shapes (CUBES below; road markings take 2: lying n-s, e-w)
 *   2488 + 0..15   the glass door (facing * 4 + upper * 2 + open)
 *   2504 + slot * 4 + facing   things (THINGS below; one that looks the same every way: its facing 0 only)
 *   2768 + car * 48 + facing * 12 + part   cars (CARS below)
 *   5904 + car * 48 + facing * 12 + part   painted cars (PAINTED_CARS: the white car's look, painted: ids.ts TINT_PAINT)
 */
import type { BlockData } from '../types.ts'
import { RENDER_SHAPE, TINT_PAINT } from '../ids.ts'
import { COLORS } from './building.ts'

const CUBE_BASE = 2464
const DOOR_BASE = 2488
const THING_BASE = 2504
const CAR_BASE = 2768
const CAR_IDS = 48
const PAINTED_CAR_BASE = 5904

const cube = (t: string) => [t, t, t, t, t, t]
const shaped = { render: RENDER_SHAPE, opaque: false, lightOpacity: 0 }
const stone = { hardness: 1.5, tool: 'pickaxe' as const, sound: 'stone' as const }
const metal = { hardness: 3, tool: 'pickaxe' as const, sound: 'stone' as const }
const wood = { hardness: 2, tool: 'axe' as const, sound: 'wood' as const }
const glass = { hardness: 0.4, sound: 'glass' as const, loot: null }
const soft = { hardness: 0.8, sound: 'leaf' as const }

/** faces [+x, -x, +y, -y, +z, -z] for a thing given for north (front south / +z), turned to `facing` */
const NEXT_FACE = [4, 5, 2, 3, 1, 0]
export const turnFaces = (north: string[], facing: number) => {
  const out = north.slice()
  for (let i = 0; i < 6; i++) {
    let f = i
    for (let r = 0; r < facing; r++) f = NEXT_FACE[f]
    out[f] = north[i]
  }
  return out
}
/** north faces from a front, a back, the sides, a top and a bottom */
export const facesOf = (front: string, side: string, top = side, back = side, bottom = top) => [side, side, top, bottom, front, back]

// ------------------------------------------------------------ cubes

/** [offset, name, faces (north), extra]; a road marking: [offset, name, top n-s, top e-w, side] */
const CUBES: [number, string, string[], Partial<BlockData>][] = [
  [0, 'asphalt', cube('asphalt'), stone],
  [7, 'sidewalk', cube('sidewalk'), stone],
  // dark reflective glass of office towers: opaque (a whole wall of it costs no more than stone)
  [8, 'office_window', cube('office_window'), { ...glass, hardness: 0.6 }],
  [9, 'mirror_glass', cube('mirror_glass'), { ...glass, hardness: 0.6 }],
  [10, 'steel_beam', ['steel_beam', 'steel_beam', 'steel_beam_end', 'steel_beam_end', 'steel_beam', 'steel_beam'], metal],
  [11, 'corrugated_metal', cube('corrugated_metal'), metal],
  [12, 'roof_tiles', cube('roof_tiles'), stone],
  [13, 'white_bricks', cube('white_bricks'), stone],
  [14, 'rolling_shutter', cube('rolling_shutter'), metal],
  [15, 'bath_tiles', cube('bath_tiles'), stone],
  [16, 'rubber_floor', cube('rubber_floor'), soft],
  [17, 'court_floor', cube('court_floor'), soft]
]
const MARKINGS: [number, string, string, string, string][] = [
  [1, 'road_line', 'road_line', 'road_line_x', 'asphalt'],
  [3, 'road_line_yellow', 'road_yellow', 'road_yellow_x', 'asphalt'],
  [5, 'zebra_crossing', 'zebra', 'zebra_x', 'asphalt'],
  [18, 'court_line', 'court_line', 'court_line_x', 'court_floor']
]

const cubeBlocks = (): BlockData[] => [
  ...CUBES.map(([o, name, faces, extra]): BlockData => ({ id: CUBE_BASE + o, name, faces, category: 'building', ...extra })),
  ...MARKINGS.flatMap(([o, name, ns, ew, side]): BlockData[] =>
    [ns, ew].map((top, k) => ({
      id: CUBE_BASE + o + k,
      name,
      faces: [side, side, top, side, side, side],
      ...(name === 'court_line' ? soft : stone),
      turn: { first: CUBE_BASE + o, count: 2 },
      category: 'building',
      ...(k ? { item: false } : {})
    }))
  ),
  // glass balcony railing (a pane) and a white picket fence
  { id: CUBE_BASE + 20, name: 'glass_railing', faces: cube('glass_railing'), ...shaped, shape: { kind: 'pane' }, ...glass, category: 'building' },
  { id: CUBE_BASE + 21, name: 'white_picket_fence', faces: cube('white_picket'), ...shaped, shape: { kind: 'fence' }, ...wood, category: 'building' }
]

/** the glass door: like a wooden door (two halves, opens with a click), a steel frame round clear glass */
const doorBlocks = (): BlockData[] => {
  const out: BlockData[] = []
  for (let facing = 0; facing < 4; facing++)
    for (let upper = 0; upper < 2; upper++)
      for (let open = 0; open < 2; open++) {
        const id = DOOR_BASE + facing * 4 + upper * 2 + open
        out.push({
          id,
          name: 'glass_door',
          faces: cube(upper ? 'glass_door_top' : 'glass_door_bottom'),
          ...shaped,
          ...metal,
          shape: { kind: 'door', facing, upper: upper === 1, open: open === 1 },
          toggle: open ? id - 1 : id + 1,
          partner: upper ? { dy: -1, id: id - 2 } : { dy: 1, id: id + 2 },
          ...(upper ? { item: false } : { support: 'solid' as const }),
          loot: null,
          category: 'building'
        })
      }
  return out
}

// ------------------------------------------------------------ things

type Thing = {
  slot: number
  name: string
  /** faces for north: front (south), side, top, back, bottom */
  faces: [string, string, string?, string?, string?]
  boxes: number[]
  collide?: number[]
  /** looks the same every way: one block */
  still?: boolean
  extra?: Partial<BlockData>
}
export const SOFA = [1, 0, 3, 15, 3, 14, 2, 3, 4, 14, 8, 15, 0, 3, 2, 2, 11, 15, 14, 3, 2, 16, 11, 15, 0, 3, 1, 16, 15, 4]
export const SOFA_COLLIDE = [0, 0, 1, 16, 8, 15, 0, 8, 1, 16, 15, 4]
const THINGS: Thing[] = [
  // ---- road and city
  // a traffic light: a housing with red, amber and green (put it on a lamp post)
  { slot: 0, name: 'traffic_light', faces: ['traffic_light_front', 'traffic_light_side', 'traffic_light_side'], boxes: [7, 0, 7, 9, 4, 9, 5, 4, 5, 11, 16, 11], extra: { ...metal, light: 6 } },
  // signs: a plate on a short post (on a lamp post they stand tall)
  { slot: 1, name: 'stop_sign', faces: ['stop_sign', 'metal_grey', 'metal_grey', 'stop_sign_back'], boxes: [7, 0, 6, 9, 5, 8, 2, 4, 8, 14, 16, 9], collide: [7, 0, 6, 9, 16, 9], extra: metal },
  { slot: 2, name: 'bus_stop_sign', faces: ['bus_stop_sign', 'metal_grey', 'metal_grey', 'sign_back_metal'], boxes: [7, 0, 6, 9, 5, 8, 2, 4, 8, 14, 16, 9], collide: [7, 0, 6, 9, 16, 9], extra: metal },
  // a park bench: slats on iron legs, a back on the far side
  { slot: 3, name: 'bench', faces: ['bench_side', 'bench_side', 'bench_top'], boxes: [1, 0, 6, 3, 6, 12, 13, 0, 6, 15, 6, 12, 0, 6, 5, 16, 8, 13, 0, 8, 3, 16, 15, 5], collide: [0, 0, 3, 16, 8, 13, 0, 8, 3, 16, 15, 5], extra: wood },
  { slot: 4, name: 'fire_hydrant', faces: ['hydrant', 'hydrant', 'hydrant_top'], boxes: [5, 0, 5, 11, 11, 11, 6, 11, 6, 10, 14, 10, 3, 6, 7, 13, 9, 9, 7, 6, 3, 9, 9, 13], still: true, extra: metal },
  { slot: 5, name: 'trash_bin', faces: ['bin_side', 'bin_side', 'bin_top'], boxes: [4, 0, 4, 12, 12, 12, 3, 12, 3, 13, 14, 13], still: true, extra: metal },
  { slot: 6, name: 'traffic_cone', faces: ['cone', 'cone', 'cone_top'], boxes: [2, 0, 2, 14, 1, 14, 5, 1, 5, 11, 6, 11, 6, 6, 6, 10, 11, 10, 7, 11, 7, 9, 15, 9], still: true, extra: { ...soft, solid: false } },
  { slot: 7, name: 'road_barrier', faces: ['barrier', 'barrier', 'barrier'], boxes: [0, 9, 7, 16, 13, 9, 2, 0, 5, 4, 9, 11, 12, 0, 5, 14, 9, 11], collide: [0, 0, 5, 16, 13, 11], extra: metal },
  // ---- buildings
  { slot: 8, name: 'air_conditioner', faces: ['ac_front', 'ac_side', 'ac_side'], boxes: [1, 2, 4, 15, 12, 15], extra: metal },
  { slot: 9, name: 'solar_panel', faces: ['metal_grey', 'metal_grey', 'solar_top', 'metal_grey', 'metal_grey'], boxes: [7, 0, 7, 9, 5, 9, 0, 5, 0, 16, 7, 16], still: true, extra: metal },
  // ---- inside a home
  // a sofa: a plinth, the seat cushion, two arms, the back (side by side they make a long one)
  { slot: 10, name: 'grey_sofa', faces: ['sofa_grey', 'sofa_grey', 'sofa_grey_top'], boxes: SOFA, collide: SOFA_COLLIDE, extra: { ...soft, sound: 'wood' } },
  { slot: 11, name: 'blue_sofa', faces: ['sofa_blue', 'sofa_blue', 'sofa_blue_top'], boxes: SOFA, collide: SOFA_COLLIDE, extra: { ...soft, sound: 'wood' } },
  // a flat TV on a foot (put it on a table or a counter)
  { slot: 12, name: 'television', faces: ['tv_screen', 'tv_back', 'tv_back'], boxes: [5, 0, 5, 11, 1, 11, 7, 1, 8, 9, 5, 9, 0, 5, 8, 16, 15, 9], extra: { ...metal, solid: false } },
  { slot: 13, name: 'fridge', faces: ['fridge_front', 'fridge_side', 'fridge_side'], boxes: [1, 0, 1, 15, 16, 15], extra: metal },
  { slot: 14, name: 'kitchen_counter', faces: ['counter_front', 'counter_side', 'counter_top'], boxes: [0, 1, 1, 16, 14, 15, 1, 0, 2, 15, 1, 14, 0, 14, 0, 16, 16, 16], extra: wood },
  { slot: 15, name: 'kitchen_sink', faces: ['counter_front', 'counter_side', 'sink_top'], boxes: [0, 1, 1, 16, 14, 15, 1, 0, 2, 15, 1, 14, 0, 14, 0, 16, 16, 16], extra: wood },
  { slot: 16, name: 'stove', faces: ['stove_front', 'counter_side', 'stove_top'], boxes: [0, 0, 1, 16, 16, 16], extra: metal },
  { slot: 17, name: 'toilet', faces: ['porcelain', 'porcelain', 'toilet_top'], boxes: [4, 0, 5, 12, 8, 14, 3, 8, 5, 13, 9, 15, 3, 0, 1, 13, 16, 5], collide: [3, 0, 1, 13, 9, 15, 3, 9, 1, 13, 16, 5], extra: stone },
  { slot: 18, name: 'ceiling_light', faces: ['ceiling_light', 'ceiling_light'], boxes: [3, 14, 3, 13, 16, 13], still: true, extra: { ...glass, light: 15, solid: false, support: 'ceiling' } },
  // a computer: a screen on a stand and a keyboard in front (on a desk or a table)
  { slot: 19, name: 'computer', faces: ['monitor_front', 'tv_back', 'computer_top'], boxes: [5, 0, 6, 11, 1, 10, 7, 1, 7, 9, 4, 9, 2, 4, 8, 14, 13, 9, 3, 0, 11, 13, 1, 15], extra: { ...metal, solid: false } },
  { slot: 20, name: 'wardrobe', faces: ['wardrobe_front', 'oak_planks', 'oak_planks'], boxes: [0, 0, 2, 16, 16, 16], extra: wood },
  { slot: 21, name: 'washing_machine', faces: ['washer_front', 'porcelain', 'porcelain'], boxes: [1, 0, 1, 15, 15, 15], extra: metal },
  // ---- park and sport
  // a swing: a frame across, a seat on two chains
  { slot: 22, name: 'swing', faces: ['swing_front', 'swing_side', 'swing_side'], boxes: [0, 0, 7, 2, 16, 9, 14, 0, 7, 16, 16, 9, 2, 14, 7, 14, 16, 9, 4, 5, 8, 5, 14, 9, 11, 5, 8, 12, 14, 9, 3, 4, 6, 13, 5, 11], collide: [0, 0, 7, 2, 16, 9, 14, 0, 7, 16, 16, 9], extra: metal },
  // a slide: steps down from the back to the front (several in a row make a long one)
  { slot: 23, name: 'slide', faces: ['slide', 'slide', 'slide'], boxes: [3, 0, 0, 13, 16, 4, 3, 0, 4, 13, 12, 8, 3, 0, 8, 13, 8, 12, 3, 0, 12, 13, 4, 16], extra: soft },
  { slot: 24, name: 'fountain', faces: ['fountain_side', 'fountain_side', 'fountain_top'], boxes: [0, 0, 0, 16, 2, 16, 0, 2, 0, 16, 6, 2, 0, 2, 14, 16, 6, 16, 0, 2, 2, 2, 6, 14, 14, 2, 2, 16, 6, 14, 6, 2, 6, 10, 12, 10, 4, 12, 4, 12, 14, 12], still: true, extra: stone },
  // a goal: posts and a bar in front, the net behind (side by side they make a wide one)
  { slot: 25, name: 'football_goal', faces: ['goal_net', 'goal_net', 'goal_net'], boxes: [0, 0, 14, 2, 16, 16, 14, 0, 14, 16, 16, 16, 2, 14, 14, 14, 16, 16, 0, 0, 0, 16, 16, 1, 0, 15, 1, 16, 16, 14], collide: [0, 0, 14, 2, 16, 16, 14, 0, 14, 16, 16, 16, 0, 0, 0, 16, 16, 1], extra: { ...metal, solid: true } },
  // a basketball hoop: a pole at the back, the board, an orange ring in front (on a lamp post it stands tall)
  { slot: 26, name: 'basketball_hoop', faces: ['hoop_board', 'hoop_side', 'hoop_top'], boxes: [7, 0, 1, 9, 16, 3, 2, 8, 3, 14, 16, 4, 5, 7, 4, 11, 8, 5, 5, 7, 9, 11, 8, 10, 5, 7, 5, 6, 8, 9, 10, 7, 5, 11, 8, 9], collide: [7, 0, 1, 9, 16, 3, 2, 8, 3, 14, 16, 4], extra: metal },
  { slot: 27, name: 'flower_box', faces: ['planter_side', 'planter_side', 'planter_top'], boxes: [1, 0, 1, 15, 6, 15], still: true, extra: { ...wood, cross: { texture: 'flower_box_flowers', inset: 2, y0: 4, y1: 15 } } }
]

const thingBlocks = (): BlockData[] =>
  THINGS.flatMap(t => {
    const [front, side, top = side, back = side, bottom = top] = t.faces
    const north = facesOf(front, side, top, back, bottom)
    return (t.still ? [0] : [0, 1, 2, 3]).map(
      (facing): BlockData => ({
        id: THING_BASE + t.slot * 4 + facing,
        name: t.name,
        faces: turnFaces(north, facing),
        ...shaped,
        shape: { kind: 'boxes', facing },
        boxes: t.boxes,
        ...(t.collide ? { collide: t.collide } : {}),
        category: 'misc',
        ...t.extra
      })
    )
  })

// ------------------------------------------------------------ cars

/** the cars: their paint ('police' and 'taxi' have their own roofs, windscreen or sign) */
export const CARS = ['red', 'blue', 'white', 'black', 'silver', 'green', 'taxi', 'police'] as const
/** more car colours: the white car painted (data/paint.ts: "more cars", 2026-12-16) */
export const PAINTED_CARS = ['orange', 'yellow', 'lime', 'cyan', 'light_blue', 'purple', 'magenta', 'pink'] as const

/**
 * A car in model space (1/16 block, north = its front at Z = 0): body, four wheels, the cabin; X 0..32
 * (2 cells), Y 0..32, Z 0..64 (4 cells). Police cars get a light bar on the roof, taxis a sign.
 */
const CAR_BOXES = [
  [2, 4, 1, 30, 16, 63],
  [1, 0, 3, 6, 9, 13],
  [26, 0, 3, 31, 9, 13],
  [1, 0, 51, 6, 9, 61],
  [26, 0, 51, 31, 9, 61],
  [3, 16, 18, 29, 27, 46]
]
const CAR_EXTRA: Record<string, number[][]> = {
  police: [[10, 27, 26, 22, 29, 30]],
  taxi: [[12, 27, 26, 20, 30, 30]]
}
/** the parts: (dx, dy, dz) of each cell from part 0 (the rear left cell, where the player clicks) */
const CAR_CELLS: number[] = []
for (let dz = 0; dz >= -3; dz--) for (let dx = 0; dx < 2; dx++) CAR_CELLS.push(dx, 0, dz)
for (let dz = -1; dz >= -2; dz--) for (let dx = 0; dx < 2; dx++) CAR_CELLS.push(dx, 1, dz)

/** the boxes of a car in one of its cells (cell-local, 1/16): the model's boxes cut to the cell */
const carBoxes = (car: string, dx: number, dy: number, dz: number) => {
  const out: number[] = []
  const X = dx * 16
  const Y = dy * 16
  const Z = (dz + 3) * 16
  for (const b of [...CAR_BOXES, ...(CAR_EXTRA[car] ?? [])]) {
    const x0 = Math.max(b[0], X)
    const y0 = Math.max(b[1], Y)
    const z0 = Math.max(b[2], Z)
    const x1 = Math.min(b[3], X + 16)
    const y1 = Math.min(b[4], Y + 16)
    const z1 = Math.min(b[5], Z + 16)
    if (x0 < x1 && y0 < y1 && z0 < z1) out.push(x0 - X, y0 - Y, z0 - Z, x1 - X, y1 - Y, z1 - Z)
  }
  return out
}

/** the textures of a car's cell, for north ([+x, -x, +y, -y, +z, -z]): outside faces drawn, inside ones plain paint */
const carFaces = (car: string, dx: number, dy: number, dz: number) => {
  const paint = `car_${car}_top`
  const f = [paint, paint, paint, 'car_under', paint, paint]
  if (dy === 0) {
    const side = dz === 0 || dz === -3 ? `car_${car}_wheel` : `car_${car}_door`
    f[dx === 1 ? 0 : 1] = side
    if (dz === 0) f[4] = `car_${car}_back_${dx}`
    if (dz === -3) f[5] = `car_${car}_front_${dx}`
  } else {
    f[dx === 1 ? 0 : 1] = `car_${car}_window`
    const glass = car === 'police' ? 'car_police_windscreen' : car === 'taxi' ? 'car_taxi_windscreen' : 'car_windscreen'
    if (dz === -1) f[4] = glass
    if (dz === -2) f[5] = glass
    // the light bar stands on the front roof cell (its top: red one side, blue the other)
    if (car === 'police' && dz === -2) f[2] = 'car_police_roof'
  }
  return f
}

/** the cars: [name, look (its textures), first id, paint (0: none)] */
const CAR_SETS: [string, string, number, number][] = [
  ...CARS.map((car, c): [string, string, number, number] => [car, car, CAR_BASE + c * CAR_IDS, 0]),
  ...PAINTED_CARS.map((car, c): [string, string, number, number] => [car, 'white', PAINTED_CAR_BASE + c * CAR_IDS, TINT_PAINT + COLORS.indexOf(car)])
]
const carBlocks = (): BlockData[] =>
  CAR_SETS.flatMap(([name, car, base, tint]) =>
    [0, 1, 2, 3].flatMap(facing => {
      const first = base + facing * 12
      const parts: BlockData[] = []
      for (let part = 0; part < CAR_CELLS.length / 3; part++) {
        const [dx, dy, dz] = CAR_CELLS.slice(part * 3, part * 3 + 3)
        parts.push({
          id: first + part,
          name: `${name}_car`,
          ...(tint ? { tint } : {}),
          faces: turnFaces(carFaces(car, dx, dy, dz), facing),
          ...shaped,
          shape: { kind: 'boxes', facing },
          boxes: carBoxes(car, dx, dy, dz),
          model: { first, part, cells: CAR_CELLS },
          ...metal,
          loot: null,
          category: 'misc',
          ...(part ? { item: false } : {})
        })
      }
      return parts
    })
  )

export const CITY_BLOCKS: BlockData[] = [...cubeBlocks(), ...doorBlocks(), ...thingBlocks(), ...carBlocks()]

/** the Modern tab of the creative inventory, in this order */
export const CITY_ITEMS: string[] = [
  ...CARS.map(c => `${c}_car`),
  ...PAINTED_CARS.map(c => `${c}_car`),
  'asphalt',
  'road_line',
  'road_line_yellow',
  'zebra_crossing',
  'sidewalk',
  'traffic_light',
  'stop_sign',
  'bus_stop_sign',
  'bench',
  'fire_hydrant',
  'trash_bin',
  'traffic_cone',
  'road_barrier',
  'office_window',
  'mirror_glass',
  'glass_door',
  'glass_railing',
  'steel_beam',
  'corrugated_metal',
  'roof_tiles',
  'white_bricks',
  'rolling_shutter',
  'air_conditioner',
  'solar_panel',
  'grey_sofa',
  'blue_sofa',
  'television',
  'computer',
  'fridge',
  'kitchen_counter',
  'kitchen_sink',
  'stove',
  'washing_machine',
  'wardrobe',
  'toilet',
  'bath_tiles',
  'ceiling_light',
  'swing',
  'slide',
  'fountain',
  'football_goal',
  'basketball_hoop',
  'flower_box',
  'white_picket_fence',
  'rubber_floor',
  'court_floor',
  'court_line'
]
