/**
 * Content phase 5: workstations (smoker, blast furnace, campfire, composter, cauldron, barrel and
 * the tables villagers will work at), storage blocks, lighting (wall torches, lanterns, a glimmer
 * lamp, jack o'lanterns, paper lanterns in every colour) and decoration (ladders, bookshelves, iron
 * bars, chains, flower pots with 19 plants). Ids: content/ids.ts.
 */
import { B, RENDER_SHAPE, RENDER_TORCH } from '../ids.ts'
import { FACING_FACE, column, cube, fronted } from '../templates.ts'
import type { BlockData, ItemData } from '../types.ts'
import { COLORS } from './building.ts'
import { FLOWERS } from './plants.ts'
import { WOODS } from './woods.ts'

/** paper lantern ids: plain, then one per dye colour (offset 8 of each colour family) */
export const paperLanternId = (colour: number) => 1408 + colour * 16 + 8

/** plants that go into a flower pot (potted ids follow B.potted_first in this order) */
export const POTTABLE: string[] = [...FLOWERS.map(f => f.id), ...WOODS.map(w => `${w.id}_sapling`), 'toadstool', 'button_mushroom', 'dry_shrub']

/** a smoker or blast furnace: 4 facings, then 4 lit ones (front glows, light 13) */
const ovenBlocks = (base: number, litBase: number, name: string, tex: string, bottom: string): BlockData[] =>
  [0, 1, 2, 3].flatMap(f => [
    { id: base + f, name, faces: fronted(`${tex}_front`, `${tex}_side`, `${tex}_top`, FACING_FACE[f], bottom), hardness: 3.5, tool: 'pickaxe' as const, requires: 'wood' as const, item: f === 2, category: 'misc' as const },
    { id: litBase + f, name, faces: fronted(`${tex}_front_on`, `${tex}_side`, `${tex}_top`, FACING_FACE[f], bottom), hardness: 3.5, tool: 'pickaxe' as const, requires: 'wood' as const, light: 13, item: false }
  ])

/** see-through shapes: light passes, neighbours stay drawn */
const shaped = { render: RENDER_SHAPE, opaque: false, lightOpacity: 0 }

export const WORKSHOP_BLOCKS: BlockData[] = [
  ...ovenBlocks(B.smoker_n, B.lit_smoker_n, 'smoker', 'smoker', 'smoker_bottom'),
  ...ovenBlocks(B.blast_furnace_n, B.lit_blast_furnace_n, 'blast_furnace', 'blast_furnace', 'blast_furnace_top'),
  { id: B.barrel, name: 'barrel', faces: column('barrel_side', 'barrel_top', 'barrel_bottom'), hardness: 2.5, tool: 'axe', sound: 'wood', category: 'misc' },
  // composter: empty, filling (compost rises), ready (bone meal inside)
  ...[0, 1, 2, 3, 4, 5, 6, 7].map(level => ({
    id: B.composter_0 + level,
    name: 'composter',
    faces: ['composter_side', 'composter_side', level === 0 ? 'composter_top' : level === 7 ? 'composter_ready' : 'composter_compost', 'composter_bottom', 'composter_side', 'composter_side'],
    ...shaped,
    shape: { kind: 'composter' as const, level },
    hardness: 0.6,
    tool: 'axe' as const,
    sound: 'wood' as const,
    item: level === 0,
    category: 'misc' as const
  })),
  // cauldron: empty, then water a third, two thirds, full
  ...[0, 1, 2, 3].map(level => ({
    id: level === 0 ? B.cauldron : B.water_cauldron_1 + level - 1,
    name: 'cauldron',
    faces: ['cauldron_side', 'cauldron_side', level === 0 ? 'cauldron_top' : 'cauldron_water', 'cauldron_bottom', 'cauldron_side', 'cauldron_side'],
    ...shaped,
    shape: { kind: 'cauldron' as const, level },
    hardness: 2,
    tool: 'pickaxe' as const,
    requires: 'wood' as const,
    sound: 'stone' as const,
    item: level === 0,
    category: 'misc' as const
  })),
  // torches on walls (the torch item places them on the side of a block; they drop a torch)
  ...[0, 1, 2, 3].map(f => ({
    id: B.wall_torch_n + f,
    name: 'torch',
    faces: cube('torch'),
    render: RENDER_TORCH,
    opaque: false,
    solid: false,
    light: 14,
    lightOpacity: 0,
    hardness: 0,
    support: 'wall' as const,
    attach: f,
    sound: 'wood' as const,
    item: false
  })),
  { id: B.lantern, name: 'lantern', faces: column('lantern_side', 'lantern_top', 'lantern_bottom'), ...shaped, solid: false, light: 15, shape: { kind: 'lantern' }, support: 'solid', hardness: 3.5, tool: 'pickaxe', sound: 'stone', category: 'misc' },
  { id: B.hanging_lantern, name: 'lantern', faces: column('hanging_lantern_side', 'lantern_top', 'lantern_bottom'), ...shaped, solid: false, light: 15, shape: { kind: 'lantern', top: true }, support: 'ceiling', hardness: 3.5, tool: 'pickaxe', sound: 'stone', item: false },
  {
    id: B.campfire,
    name: 'campfire',
    faces: column('campfire_log', 'campfire_top', 'campfire_top'),
    ...shaped,
    light: 15,
    shape: { kind: 'campfire' },
    cross: { texture: 'campfire_fire', inset: 2, y0: 1, y1: 15 },
    hardness: 2,
    tool: 'axe',
    sound: 'wood',
    category: 'misc'
  },
  ...[0, 1, 2, 3].map(f => ({
    id: B.ladder_n + f,
    name: 'ladder',
    faces: cube('ladder'),
    ...shaped,
    solid: false,
    shape: { kind: 'ladder' as const, facing: f },
    support: 'wall' as const,
    attach: f,
    hardness: 0.4,
    tool: 'axe' as const,
    sound: 'wood' as const,
    item: f === 2
  })),
  { id: B.glimmer_lamp, name: 'glimmer_lamp', faces: cube('glimmer_lamp'), light: 15, hardness: 0.3, sound: 'glass' },
  ...[0, 1, 2, 3].map(f => ({
    id: B.jack_o_lantern_n + f,
    name: 'jack_o_lantern',
    faces: fronted('jack_o_lantern_front', 'pumpkin_side', 'pumpkin_top', FACING_FACE[f]),
    light: 15,
    hardness: 1,
    tool: 'axe' as const,
    sound: 'wood' as const,
    item: f === 2
  })),
  { id: B.bookshelf, name: 'bookshelf', faces: column('bookshelf', 'oak_planks'), hardness: 1.5, tool: 'axe', sound: 'wood' },
  { id: B.iron_bars, name: 'iron_bars', faces: cube('iron_bars'), ...shaped, shape: { kind: 'pane' }, hardness: 5, tool: 'pickaxe', sound: 'stone' },
  { id: B.chain, name: 'chain', faces: cube('chain'), ...shaped, solid: false, shape: { kind: 'chain' }, hardness: 5, tool: 'pickaxe', requires: 'wood', sound: 'stone', category: 'misc' },
  // storage blocks
  { id: B.hay_bale, name: 'hay_bale', faces: column('hay_bale_side', 'hay_bale_top'), hardness: 0.5, tool: 'hoe', sound: 'grass' },
  { id: B.bone_block, name: 'bone_block', faces: column('bone_block_side', 'bone_block_top'), hardness: 2, tool: 'pickaxe', requires: 'wood' },
  { id: B.tin_block, name: 'tin_block', faces: cube('tin_block'), hardness: 4, tool: 'pickaxe', requires: 'stone' },
  { id: B.azurite_block, name: 'azurite_block', faces: cube('azurite_block'), hardness: 4, tool: 'pickaxe', requires: 'stone' },
  { id: B.jade_block, name: 'jade_block', faces: cube('jade_block'), hardness: 5, tool: 'pickaxe', requires: 'iron' },
  { id: B.sulfur_block, name: 'sulfur_block', faces: cube('sulfur_block'), hardness: 2, tool: 'pickaxe', requires: 'wood' },
  // workstations for the trades to come (villagers: content phase 10)
  { id: B.cartography_table, name: 'cartography_table', faces: fronted('cartography_table_front', 'cartography_table_side', 'cartography_table_top', 4, 'spruce_planks'), hardness: 2.5, tool: 'axe', sound: 'wood', category: 'misc' },
  { id: B.fletching_table, name: 'fletching_table', faces: fronted('fletching_table_front', 'fletching_table_side', 'fletching_table_top', 4, 'birch_planks'), hardness: 2.5, tool: 'axe', sound: 'wood', category: 'misc' },
  { id: B.smithing_table, name: 'smithing_table', faces: fronted('smithing_table_front', 'smithing_table_side', 'smithing_table_top', 4, 'smithing_table_bottom'), hardness: 2.5, tool: 'axe', sound: 'wood', category: 'misc' },
  { id: B.loom, name: 'loom', faces: fronted('loom_front', 'loom_side', 'loom_top', 4, 'oak_planks'), hardness: 2.5, tool: 'axe', sound: 'wood', category: 'misc' },
  { id: B.lectern, name: 'lectern', faces: fronted('lectern_front', 'lectern_side', 'lectern_top', 4, 'oak_planks'), hardness: 2.5, tool: 'axe', sound: 'wood', category: 'misc' },
  // paper lanterns: plain and dyed (they hang in the air: no support needed)
  ...[null, ...COLORS].map((c, i) => ({
    id: c === null ? B.paper_lantern : paperLanternId(i - 1),
    name: c === null ? 'paper_lantern' : `${c}_paper_lantern`,
    faces: column(c === null ? 'paper_lantern_side' : `${c}_paper_lantern_side`, 'paper_lantern_top', 'paper_lantern_top'),
    ...shaped,
    solid: false,
    light: 15,
    shape: { kind: 'paper' as const },
    hardness: 0.3,
    sound: 'wood' as const
  })),
  // flower pots: empty, and one per plant (right-click puts a plant in / takes it out)
  { id: B.flower_pot, name: 'flower_pot', faces: column('flower_pot', 'flower_pot_top', 'flower_pot_bottom'), ...shaped, solid: false, shape: { kind: 'pot' }, hardness: 0, sound: 'stone', category: 'misc' },
  ...POTTABLE.map((plant, k) => ({
    id: B.potted_first + k,
    name: 'flower_pot',
    faces: column('flower_pot', 'flower_pot_top', 'flower_pot_bottom'),
    ...shaped,
    solid: false,
    shape: { kind: 'pot' as const },
    cross: { texture: plant, inset: 4, y0: 5, y1: 16 },
    hardness: 0,
    sound: 'stone' as const,
    item: false
  }))
]

export const WORKSHOP_ITEMS: ItemData[] = [
  { id: 'iron_nugget', name: 'Iron Nugget', category: 'misc' },
  { id: 'gold_nugget', name: 'Gold Nugget', category: 'misc' },
  { id: 'paper', name: 'Paper', category: 'misc' },
  { id: 'book', name: 'Book', category: 'misc' },
  { id: 'bucket', name: 'Bucket', category: 'tools', stack: 16 },
  { id: 'water_bucket', name: 'Water Bucket', category: 'tools', stack: 1 },
  { id: 'lava_bucket', name: 'Lava Bucket', category: 'tools', stack: 1 }
]
