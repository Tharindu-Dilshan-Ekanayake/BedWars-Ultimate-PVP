/**
 * Building families (content phase 3). Every list is append-only: a family's `slot` fixes its block
 * ids forever (building-templates.ts lays them out), so never reorder or reuse a slot.
 */
/** stone-like families: stairs / slab / wall made from a base block (its faces, hardness, tool) */
export type StoneFamily = { slot: number; base: string; prefix: string; stairs: boolean; slab: boolean; wall: boolean }

export const STONE_FAMILIES: StoneFamily[] = [
  { slot: 0, base: 'cobblestone', prefix: 'cobblestone', stairs: true, slab: true, wall: true },
  { slot: 1, base: 'stone', prefix: 'stone', stairs: true, slab: true, wall: false },
  { slot: 2, base: 'smooth_stone', prefix: 'smooth_stone', stairs: false, slab: true, wall: false },
  { slot: 3, base: 'stone_bricks', prefix: 'stone_brick', stairs: true, slab: true, wall: true },
  { slot: 4, base: 'mossy_stone_bricks', prefix: 'mossy_stone_brick', stairs: true, slab: true, wall: true },
  { slot: 5, base: 'mossy_cobblestone', prefix: 'mossy_cobblestone', stairs: true, slab: true, wall: true },
  { slot: 6, base: 'granite', prefix: 'granite', stairs: true, slab: true, wall: true },
  { slot: 7, base: 'polished_granite', prefix: 'polished_granite', stairs: true, slab: true, wall: false },
  { slot: 8, base: 'marble', prefix: 'marble', stairs: true, slab: true, wall: true },
  { slot: 9, base: 'polished_marble', prefix: 'polished_marble', stairs: true, slab: true, wall: false },
  { slot: 10, base: 'limestone', prefix: 'limestone', stairs: true, slab: true, wall: true },
  { slot: 11, base: 'polished_limestone', prefix: 'polished_limestone', stairs: true, slab: true, wall: false },
  { slot: 12, base: 'basalt_bricks', prefix: 'basalt_brick', stairs: true, slab: true, wall: true },
  { slot: 13, base: 'polished_basalt', prefix: 'polished_basalt', stairs: true, slab: true, wall: false },
  { slot: 14, base: 'sandstone', prefix: 'sandstone', stairs: true, slab: true, wall: true },
  { slot: 15, base: 'red_sandstone', prefix: 'red_sandstone', stairs: true, slab: true, wall: true },
  { slot: 16, base: 'smooth_sandstone', prefix: 'smooth_sandstone', stairs: true, slab: true, wall: false },
  { slot: 17, base: 'bricks', prefix: 'brick', stairs: true, slab: true, wall: true },
  { slot: 18, base: 'mud_bricks', prefix: 'mud_brick', stairs: true, slab: true, wall: true },
  { slot: 19, base: 'quartz_block', prefix: 'quartz', stairs: true, slab: true, wall: false },
  // content phase 9
  { slot: 20, base: 'cinder_bricks', prefix: 'cinder_brick', stairs: true, slab: true, wall: true },
  // decoration (2026-12): modern building (the base blocks sit at offset 12 of their own slot: data/decor.ts)
  { slot: 21, base: 'white_plaster', prefix: 'white_plaster', stairs: true, slab: true, wall: false },
  { slot: 22, base: 'concrete_panels', prefix: 'concrete_panel', stairs: true, slab: true, wall: false },
  { slot: 23, base: 'dark_metal_panels', prefix: 'dark_metal', stairs: true, slab: true, wall: false },
  { slot: 24, base: 'wood_slats', prefix: 'wood_slat', stairs: true, slab: true, wall: false },
  { slot: 25, base: 'marble_tiles', prefix: 'marble_tile', stairs: true, slab: true, wall: false },
  { slot: 26, base: 'terrazzo', prefix: 'terrazzo', stairs: true, slab: true, wall: false },
  { slot: 27, base: 'slate_tiles', prefix: 'slate_tile', stairs: true, slab: true, wall: false },
  { slot: 28, base: 'travertine', prefix: 'travertine', stairs: true, slab: true, wall: false }
]

/** the 16 colours: dye sources come from flowers, minerals and mixing (recipes in building-templates.ts) */
export const COLORS = [
  'white', 'light_gray', 'gray', 'black', 'brown', 'red', 'orange', 'yellow',
  'lime', 'green', 'cyan', 'light_blue', 'blue', 'purple', 'magenta', 'pink'
] as const
export type Color = (typeof COLORS)[number]

/** dyes from one ingredient (flowers, minerals...) */
export const DYE_SOURCES: [string, Color, number][] = [
  ['daisy', 'white', 1],
  ['bone_meal', 'white', 1],
  ['coal', 'black', 1],
  ['button_mushroom', 'brown', 1],
  ['rose', 'red', 1],
  ['beetroot', 'red', 1],
  ['marigold', 'orange', 1],
  ['buttercup', 'yellow', 1],
  ['clover', 'green', 1],
  ['bluebell', 'blue', 1],
  ['azurite', 'blue', 2],
  ['lavender', 'purple', 1],
  ['foxglove', 'pink', 1]
]
/** dyes mixed from two others (2 out) */
export const DYE_MIXES: [Color, Color, Color][] = [
  ['black', 'white', 'gray'],
  ['gray', 'white', 'light_gray'],
  ['green', 'white', 'lime'],
  ['blue', 'green', 'cyan'],
  ['blue', 'white', 'light_blue'],
  ['red', 'yellow', 'orange'],
  ['red', 'blue', 'purple'],
  ['purple', 'pink', 'magenta'],
  ['red', 'white', 'pink']
]

/** copper ages through these stages (stage 0 is the copper block from before) */
export const COPPER_STAGES = ['', 'tarnished_', 'weathered_', 'verdigris_'] as const
/** average seconds a placed copper block takes to age one stage */
export const COPPER_AGE_SECONDS = 1200
