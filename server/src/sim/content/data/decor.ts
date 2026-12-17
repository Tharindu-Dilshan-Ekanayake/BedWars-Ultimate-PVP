/**
 * Decoration (2026-12): chairs and tables in every wood, signs (standing or on a wall, with text the
 * player writes: sim/signs.ts), paintings, and banners in every colour.
 *
 * Block ids:
 *   chair / table: in their wood's slot (WOOD_BASE + slot * 64): chair 52-55 (facing), table 56
 *   sign:          2180 + facing (standing), 2184 + side (on a wall)
 *   painting:      2192 + design * 4 + side
 *   banner:        2224 + colour * 4 + side
 *   2 x 2 painting: 2288 + design * 16 + part * 4 + side (part 0 bottom left, 1 bottom right, 2 top left, 3 top right)
 *   lights:        table lamp 2352 + colour slot (LAMP_COLORS); floor lamp 2368, lamp post 2369, street lamp 2370,
 *                  garden lamp 2371, chandelier 2372, wall lamp 2376 + side
 *   coloured beds: 2384 + colour slot (BED_COLORS) * 8 + (head 4) + facing (the red bed keeps its old ids)
 * A wall block's side is the side of the block it hangs on (0 n, 1 e, 2 s, 3 w), like ladders.
 */
import { B, RENDER_SHAPE } from '../ids.ts'
import type { BlockData, ItemData, RecipeData } from '../types.ts'
import { bedHalf } from '../templates.ts'
import { COLORS } from './building.ts'
import { STONE_BASE } from '../building-templates.ts'
import { WOODS } from './woods.ts'

/** table lamp shades */
export const LAMP_COLORS = ['white', 'red', 'orange', 'yellow', 'lime', 'light_blue', 'pink', 'purple'] as const
/** blankets of the coloured beds (the plain red bed is the first bed: `bed`) */
export const BED_COLORS = ['white', 'orange', 'yellow', 'lime', 'light_blue', 'blue', 'pink', 'purple'] as const
export const colorBedId = (slot: number, head: boolean, facing: number) => B.color_bed_0 + slot * 8 + (head ? 4 : 0) + facing
const title = (id: string) => id.split('_').map(w => w[0].toUpperCase() + w.slice(1)).join(' ')

const WOOD_BASE = 768
const cube = (t: string) => [t, t, t, t, t, t]
const shaped = { render: RENDER_SHAPE, opaque: false, lightOpacity: 0 }
const SIDES = [0, 1, 2, 3]

/** the paintings (original pictures, textures in the browser's textures.ts) and the dye in each recipe */
export const PAINTINGS: [string, string][] = [
  ['sunset_sea', 'orange_dye'],
  ['mountain_lake', 'light_blue_dye'],
  ['flower_vase', 'pink_dye'],
  ['night_sky', 'blue_dye'],
  ['green_hills', 'lime_dye'],
  ['sailboat', 'white_dye'],
  ['cottage', 'red_dye'],
  ['shapes', 'purple_dye']
]

/** the 2 x 2 paintings and the dye in each recipe */
export const BIG_PAINTINGS: [string, string][] = [
  ['lighthouse', 'yellow_dye'],
  ['forest_river', 'green_dye'],
  ['castle', 'gray_dye'],
  ['aurora', 'cyan_dye']
]

export const chairId = (slot: number, facing: number) => WOOD_BASE + slot * 64 + 52 + facing
export const tableId = (slot: number) => WOOD_BASE + slot * 64 + 56

export const DECOR_BLOCKS: BlockData[] = [
  // chairs (they face the player who places them) and tables, of planks
  ...WOODS.flatMap((w, slot): BlockData[] => {
    const wood = { faces: cube(`${w.id}_planks`), ...shaped, hardness: 2, tool: 'axe' as const, sound: 'wood' as const, category: 'misc' as const }
    return [
      ...SIDES.map(f => ({ id: chairId(slot, f), name: `${w.id}_chair`, ...wood, shape: { kind: 'chair' as const, facing: f } })),
      { id: tableId(slot), name: `${w.id}_table`, ...wood, shape: { kind: 'table' as const } }
    ]
  }),
  // signs: on a post (turned to face the player) or flat on a wall
  ...SIDES.map(f => ({
    id: B.sign_0 + f,
    name: 'sign',
    faces: cube('sign'),
    ...shaped,
    solid: false,
    shape: { kind: 'sign' as const, facing: f },
    support: 'solid' as const,
    hardness: 1,
    tool: 'axe' as const,
    sound: 'wood' as const,
    category: 'misc' as const,
    item: f === 0
  })),
  ...SIDES.map(f => ({
    id: B.wall_sign_n + f,
    name: 'sign',
    faces: cube('sign'),
    ...shaped,
    solid: false,
    shape: { kind: 'wall_sign' as const, facing: f },
    support: 'wall' as const,
    attach: f,
    hardness: 1,
    tool: 'axe' as const,
    sound: 'wood' as const,
    item: false
  })),
  // paintings: a framed picture flat on a wall
  ...PAINTINGS.flatMap(([p], d) =>
    SIDES.map(f => ({
      id: B.painting_0 + d * 4 + f,
      name: `${p}_painting`,
      faces: cube(`${p}_painting`),
      ...shaped,
      solid: false,
      shape: { kind: 'painting' as const, facing: f },
      support: 'wall' as const,
      attach: f,
      hardness: 0.5,
      sound: 'wood' as const,
      category: 'misc' as const,
      item: f === 2
    }))
  ),
  // 2 x 2 paintings: four blocks, each a quarter of the picture (placed and taken down together: sim/session.ts)
  ...BIG_PAINTINGS.flatMap(([p], d) =>
    [0, 1, 2, 3].flatMap(part =>
      SIDES.map(f => ({
        id: B.big_painting_0 + d * 16 + part * 4 + f,
        name: `${p}_big_painting`,
        faces: cube(`${p}_big_painting_${part}`),
        ...shaped,
        solid: false,
        shape: { kind: 'painting' as const, facing: f },
        support: 'wall' as const,
        attach: f,
        hardness: 0.5,
        sound: 'wood' as const,
        category: 'misc' as const,
        item: part === 0 && f === 2
      }))
    )
  ),
  // lights: all of them glow (block light), none of them blocks the way except the posts
  ...LAMP_COLORS.map((c, i) => ({
    id: B.table_lamp_0 + i,
    name: `${c}_table_lamp`,
    faces: [`${c}_table_lamp_side`, `${c}_table_lamp_side`, `${c}_table_lamp_top`, `${c}_table_lamp_top`, `${c}_table_lamp_side`, `${c}_table_lamp_side`],
    ...shaped,
    solid: false,
    shape: { kind: 'table_lamp' as const },
    light: 13,
    support: 'solid' as const,
    hardness: 0.3,
    sound: 'glass' as const,
    category: 'misc' as const
  })),
  {
    id: B.floor_lamp,
    name: 'floor_lamp',
    faces: ['floor_lamp_side', 'floor_lamp_side', 'floor_lamp_top', 'floor_lamp_top', 'floor_lamp_side', 'floor_lamp_side'],
    ...shaped,
    solid: false,
    shape: { kind: 'floor_lamp' as const },
    light: 14,
    support: 'solid' as const,
    hardness: 0.5,
    sound: 'wood' as const,
    category: 'misc' as const
  },
  { id: B.lamp_post, name: 'lamp_post', faces: ['lamp_post', 'lamp_post', 'lamp_post_top', 'lamp_post_top', 'lamp_post', 'lamp_post'], ...shaped, shape: { kind: 'post' as const }, hardness: 3, tool: 'pickaxe' as const, sound: 'stone' as const, category: 'misc' as const },
  {
    id: B.street_lamp,
    name: 'street_lamp',
    faces: ['street_lamp_side', 'street_lamp_side', 'street_lamp_top', 'street_lamp_bottom', 'street_lamp_side', 'street_lamp_side'],
    ...shaped,
    shape: { kind: 'street_lamp' as const },
    light: 15,
    hardness: 3,
    tool: 'pickaxe' as const,
    sound: 'stone' as const,
    category: 'misc' as const
  },
  {
    id: B.garden_lamp,
    name: 'garden_lamp',
    faces: ['garden_lamp_side', 'garden_lamp_side', 'garden_lamp_top', 'garden_lamp_top', 'garden_lamp_side', 'garden_lamp_side'],
    ...shaped,
    solid: false,
    shape: { kind: 'garden_lamp' as const },
    light: 12,
    support: 'solid' as const,
    hardness: 1,
    tool: 'pickaxe' as const,
    sound: 'stone' as const,
    category: 'misc' as const
  },
  {
    id: B.chandelier,
    name: 'chandelier',
    faces: ['chandelier_side', 'chandelier_side', 'chandelier_top', 'chandelier_top', 'chandelier_side', 'chandelier_side'],
    ...shaped,
    solid: false,
    shape: { kind: 'chandelier' as const },
    light: 15,
    support: 'ceiling' as const,
    hardness: 0.5,
    sound: 'stone' as const,
    category: 'misc' as const
  },
  ...SIDES.map(f => ({
    id: B.wall_lamp_n + f,
    name: 'wall_lamp',
    faces: ['wall_lamp_side', 'wall_lamp_side', 'wall_lamp_top', 'wall_lamp_top', 'wall_lamp_side', 'wall_lamp_side'],
    ...shaped,
    solid: false,
    shape: { kind: 'wall_lamp' as const, facing: f },
    light: 14,
    support: 'wall' as const,
    attach: f,
    hardness: 0.5,
    sound: 'glass' as const,
    category: 'misc' as const,
    item: f === 2
  })),
  // coloured beds: like the red one (two halves, the head the way the player looked), another blanket
  ...BED_COLORS.flatMap((c, slot) =>
    SIDES.flatMap(f =>
      // (a white blanket is quilted: plain white wool would not show on the white sheets)
      (['foot', 'head'] as const).map(part => bedHalf(colorBedId(slot, part === 'head', f), `${c}_bed`, part, f, c === 'white' ? 'white_quilted_wool' : `${c}_wool`, `${c}_wool`))
    )
  ),
  // banners: a cloth hanging from a rod on a wall
  ...COLORS.flatMap((c, i) =>
    SIDES.map(f => ({
      id: B.banner_0 + i * 4 + f,
      name: `${c}_banner`,
      faces: cube(`${c}_banner`),
      ...shaped,
      solid: false,
      shape: { kind: 'banner' as const, facing: f },
      support: 'wall' as const,
      attach: f,
      hardness: 1,
      sound: 'leaf' as const,
      category: 'misc' as const,
      item: f === 2
    }))
  )
]

/**
 * Modern building: smooth plaster, concrete panels, dark metal cladding, wood slats, big marble tiles,
 * terrazzo, slate tiles, travertine (each with stairs and a slab: data/building.ts STONE_FAMILIES slots
 * 21-28, the block itself at offset 12 of its slot), and black-framed glass with its pane (slot 29).
 */
const modernId = (slot: number, offset = 12) => STONE_BASE + slot * 16 + offset
const stone = (hardness: number) => ({ hardness, tool: 'pickaxe' as const, requires: 'wood' as const })
export const MODERN_BLOCKS: BlockData[] = [
  { id: modernId(21), name: 'white_plaster', faces: cube('white_plaster'), ...stone(1.2) },
  { id: modernId(22), name: 'concrete_panels', faces: cube('concrete_panels'), ...stone(1.8) },
  { id: modernId(23), name: 'dark_metal_panels', faces: cube('dark_metal_panels'), ...stone(3) },
  { id: modernId(24), name: 'wood_slats', faces: cube('wood_slats'), hardness: 2, tool: 'axe', sound: 'wood' },
  { id: modernId(25), name: 'marble_tiles', faces: cube('marble_tiles'), ...stone(1.5) },
  { id: modernId(26), name: 'terrazzo', faces: cube('terrazzo'), ...stone(1.5) },
  { id: modernId(27), name: 'slate_tiles', faces: cube('slate_tiles'), ...stone(1.8) },
  { id: modernId(28), name: 'travertine', faces: cube('travertine'), ...stone(1.5) },
  { id: modernId(29), name: 'framed_glass', faces: cube('framed_glass'), opaque: false, cullSame: true, hardness: 0.4, loot: null, sound: 'glass' },
  { id: modernId(29, 13), name: 'framed_glass_pane', faces: cube('framed_glass'), ...shaped, shape: { kind: 'pane' }, hardness: 0.4, loot: null, sound: 'glass' }
]
export const MODERN_RECIPES: RecipeData[] = [
  { id: 'white_plaster', type: 'shaped', pattern: ['SB', 'BS'], key: { S: 'sand', B: 'bone_meal' }, result: { item: 'white_plaster', count: 4 }, category: 'building' },
  { id: 'concrete_panels', type: 'shaped', pattern: ['CS', 'SC'], key: { C: 'light_gray_concrete', S: 'smooth_stone' }, result: { item: 'concrete_panels', count: 4 }, category: 'building' },
  { id: 'dark_metal_panels', type: 'shaped', pattern: ['C', 'I', 'C'], key: { C: 'black_concrete', I: 'iron_ingot' }, result: { item: 'dark_metal_panels', count: 3 }, category: 'building' },
  { id: 'wood_slats', type: 'shaped', pattern: ['SSS', 'PPP'], key: { S: 'stick', P: '#planks' }, result: { item: 'wood_slats', count: 4 }, category: 'building' },
  { id: 'marble_tiles', type: 'shaped', pattern: ['MM', 'MM'], key: { M: 'polished_marble' }, result: { item: 'marble_tiles', count: 4 }, category: 'building' },
  { id: 'terrazzo', type: 'shapeless', ingredients: ['marble', 'granite', 'limestone', 'gravel'], result: { item: 'terrazzo', count: 4 }, category: 'building' },
  { id: 'slate_tiles', type: 'shaped', pattern: ['BG', 'GB'], key: { B: 'polished_basalt', G: 'gravel' }, result: { item: 'slate_tiles', count: 4 }, category: 'building' },
  { id: 'travertine', type: 'shaped', pattern: ['LL', 'LL'], key: { L: 'polished_limestone' }, result: { item: 'travertine', count: 4 }, category: 'building' },
  { id: 'framed_glass', type: 'shaped', pattern: ['GGG', 'GNG', 'GGG'], key: { G: 'glass', N: 'iron_nugget' }, result: { item: 'framed_glass', count: 8 }, category: 'building' },
  { id: 'framed_glass_pane', type: 'shaped', pattern: ['GGG', 'GGG'], key: { G: 'framed_glass' }, result: { item: 'framed_glass_pane', count: 16 }, category: 'building' }
]

/** the coloured beds are items that place their foot half (like the red bed) */
export const DECOR_ITEMS: ItemData[] = BED_COLORS.map((c, slot) => ({ id: `${c}_bed`, name: `${title(c)} Bed`, category: 'misc' as const, stack: 1 as const, places: colorBedId(slot, false, 2) }))

export const DECOR_RECIPES: RecipeData[] = [
  ...MODERN_RECIPES,
  ...WOODS.flatMap((w): RecipeData[] => {
    const P = `${w.id}_planks`
    return [
      { id: `${w.id}_chair`, type: 'shaped', pattern: ['P  ', 'PPP', 'S S'], key: { P, S: 'stick' }, result: { item: `${w.id}_chair`, count: 2 }, category: 'misc' },
      { id: `${w.id}_table`, type: 'shaped', pattern: ['PPP', 'S S'], key: { P, S: 'stick' }, result: { item: `${w.id}_table` }, category: 'misc' }
    ]
  }),
  { id: 'sign', type: 'shaped', pattern: ['PPP', 'PPP', ' S '], key: { P: '#planks', S: 'stick' }, result: { item: 'sign', count: 3 }, category: 'misc' },
  ...PAINTINGS.map(([p, dye]): RecipeData => ({ id: `${p}_painting`, type: 'shapeless', ingredients: ['paper', 'stick', dye], result: { item: `${p}_painting` }, category: 'misc' })),
  ...BIG_PAINTINGS.map(([p, dye]): RecipeData => ({ id: `${p}_big_painting`, type: 'shapeless', ingredients: ['paper', 'paper', 'paper', 'stick', 'stick', dye], result: { item: `${p}_big_painting` }, category: 'misc' })),
  ...COLORS.map((c): RecipeData => ({ id: `${c}_banner`, type: 'shaped', pattern: ['WWW', 'WWW', ' S '], key: { W: `${c}_wool`, S: 'stick' }, result: { item: `${c}_banner` }, category: 'misc' })),
  // lights
  ...LAMP_COLORS.map((c): RecipeData => ({ id: `${c}_table_lamp`, type: 'shaped', pattern: ['W', 'T', 'I'], key: { W: `${c}_wool`, T: 'torch', I: 'iron_ingot' }, result: { item: `${c}_table_lamp` }, category: 'misc' })),
  { id: 'floor_lamp', type: 'shaped', pattern: ['WTW', ' S ', ' I '], key: { W: 'white_wool', T: 'torch', S: 'stick', I: 'iron_ingot' }, result: { item: 'floor_lamp' }, category: 'misc' },
  { id: 'lamp_post', type: 'shaped', pattern: ['I', 'I', 'I'], key: { I: 'iron_ingot' }, result: { item: 'lamp_post', count: 6 }, category: 'misc' },
  { id: 'street_lamp', type: 'shaped', pattern: ['III', 'GTG', ' I '], key: { I: 'iron_ingot', G: 'glass', T: 'torch' }, result: { item: 'street_lamp' }, category: 'misc' },
  { id: 'garden_lamp', type: 'shaped', pattern: ['G', 'T', 'C'], key: { G: 'glass', T: 'torch', C: 'cobblestone' }, result: { item: 'garden_lamp', count: 2 }, category: 'misc' },
  { id: 'chandelier', type: 'shaped', pattern: [' C ', 'WGW'], key: { C: 'chain', W: 'white_candle', G: 'gold_ingot' }, result: { item: 'chandelier' }, category: 'misc' },
  { id: 'wall_lamp', type: 'shapeless', ingredients: ['iron_ingot', 'glass', 'torch'], result: { item: 'wall_lamp', count: 2 }, category: 'misc' },
  // coloured beds: that wool on planks (the red bed takes white wool: recipes.ts)
  ...BED_COLORS.map((c): RecipeData => ({ id: `${c}_bed`, type: 'shaped', pattern: ['WWW', 'PPP'], key: { W: `${c}_wool`, P: '#planks' }, result: { item: `${c}_bed` }, category: 'misc' }))
]
