/**
 * Every recipe: shaped (pattern + key, anywhere in the grid, mirrored too), shapeless, smelting
 * (furnace) and stonecutting. Ingredients are item ids or "#tags" (data/items.ts). The first
 * matching recipe wins, so the order below matters only for patterns that could overlap (none do:
 * validateContent checks).
 */
import { storageRecipes, toolRecipes, woodRecipes, woodSmelting } from '../templates.ts'
import { colorRecipes, copperRecipes, stoneFamilyRecipes, woodShapeRecipes } from '../building-templates.ts'
import { armorRecipes } from '../templates.ts'
import { ARMOR_TIERS } from './armor.ts'
import type { RecipeData } from '../types.ts'
import { TOOL_TIERS, TOOL_TYPES } from './tools.ts'
import { WOODS } from './woods.ts'
import { WORKSHOP_RECIPES } from './workshop.ts'
import { ENCHANTING_RECIPES } from './enchanting.ts'
import { CINDER_RECIPES } from './cinder.ts'
import { CIRCUIT_RECIPES } from './circuits.ts'
import { DRIFT_RECIPES } from './drift.ts'
import { SKY_RECIPES } from './skylands.ts'
import { DECOR_RECIPES } from './decor.ts'
import { brewingRecipes } from '../potion-templates.ts'

export const RECIPES: RecipeData[] = [
  ...WOODS.flatMap(woodRecipes),
  { id: 'stick', type: 'shaped', pattern: ['P', 'P'], key: { P: '#planks' }, result: { item: 'stick', count: 4 } },
  { id: 'crafting_table', type: 'shaped', pattern: ['PP', 'PP'], key: { P: '#planks' }, result: { item: 'crafting_table' } },
  { id: 'furnace', type: 'shaped', pattern: ['CCC', 'C C', 'CCC'], key: { C: 'cobblestone' }, result: { item: 'furnace' } },
  { id: 'chest', type: 'shaped', pattern: ['PPP', 'P P', 'PPP'], key: { P: '#planks' }, result: { item: 'chest' } },
  { id: 'torch', type: 'shaped', pattern: ['C', 'S'], key: { C: '#coals', S: 'stick' }, result: { item: 'torch', count: 4 } },
  { id: 'sandstone', type: 'shaped', pattern: ['SS', 'SS'], key: { S: 'sand' }, result: { item: 'sandstone' } },
  { id: 'stone_bricks', type: 'shaped', pattern: ['SS', 'SS'], key: { S: 'stone' }, result: { item: 'stone_bricks', count: 4 } },
  ...storageRecipes('iron_ingot', 'iron_block'),
  ...storageRecipes('gold_ingot', 'gold_block'),
  ...storageRecipes('diamond', 'diamond_block'),
  ...storageRecipes('coal', 'coal_block'),
  ...storageRecipes('copper_ingot', 'copper_block'),
  ...storageRecipes('ruby', 'ruby_block'),
  // beds, farming
  // the red bed takes red wool (white wool makes the white bed: data/decor.ts)
  { id: 'bed', type: 'shaped', pattern: ['WWW', 'PPP'], key: { W: 'red_wool', P: '#planks' }, result: { item: 'bed' } },
  { id: 'bread', type: 'shaped', pattern: ['WWW'], key: { W: 'wheat' }, result: { item: 'bread' } },
  { id: 'bone_meal', type: 'shapeless', ingredients: ['bone'], result: { item: 'bone_meal', count: 3 } },
  // content phase 2: clay, gourds (seeds from the fruit, 9 slices make a melon)
  { id: 'clay', type: 'shaped', pattern: ['CC', 'CC'], key: { C: 'clay_ball' }, result: { item: 'clay' } },
  { id: 'pumpkin_seeds', type: 'shapeless', ingredients: ['pumpkin'], result: { item: 'pumpkin_seeds', count: 4 } },
  { id: 'melon_seeds', type: 'shapeless', ingredients: ['melon_slice'], result: { item: 'melon_seeds' } },
  { id: 'melon', type: 'shaped', pattern: ['MMM', 'MMM', 'MMM'], key: { M: 'melon_slice' }, result: { item: 'melon' } },
  // backpack: leather from cows, a copper buckle
  { id: 'backpack', type: 'shaped', pattern: ['LCL', 'L L', 'LLL'], key: { L: 'leather', C: 'copper_ingot' }, result: { item: 'backpack' } },
  ...toolRecipes(TOOL_TIERS, TOOL_TYPES),

  // furnace (10 s each unless a recipe says otherwise)
  { id: 'iron_ingot_from_smelting', type: 'smelting', input: 'iron_ore', result: { item: 'iron_ingot' } },
  { id: 'copper_ingot_from_smelting', type: 'smelting', input: 'raw_copper', result: { item: 'copper_ingot' } },
  { id: 'gold_ingot_from_smelting', type: 'smelting', input: 'gold_ore', result: { item: 'gold_ingot' } },
  { id: 'glass', type: 'smelting', input: 'sand', result: { item: 'glass' } },
  { id: 'glass_from_red_sand', type: 'smelting', input: 'red_sand', result: { item: 'glass' } },
  { id: 'tin_ingot_from_smelting', type: 'smelting', input: 'raw_tin', result: { item: 'tin_ingot' } },
  { id: 'baked_potato', type: 'smelting', input: 'potato', result: { item: 'baked_potato' } },
  { id: 'stone_from_smelting', type: 'smelting', input: 'cobblestone', result: { item: 'stone' } },
  ...WOODS.flatMap(woodSmelting),
  { id: 'cooked_beef', type: 'smelting', input: 'beef', result: { item: 'cooked_beef' } },
  { id: 'cooked_porkchop', type: 'smelting', input: 'porkchop', result: { item: 'cooked_porkchop' } },
  { id: 'cooked_mutton', type: 'smelting', input: 'mutton', result: { item: 'cooked_mutton' } },

  // stonecutter: 1 stone -> 1 stone bricks (and the shapes of every family below)
  { id: 'stone_bricks_from_stonecutting', type: 'stonecutting', input: 'stone', result: { item: 'stone_bricks' } },

  // ---- content phase 3: base blocks of the building families
  { id: 'stonecutter', type: 'shaped', pattern: [' I ', 'SSS'], key: { I: 'iron_ingot', S: 'stone' }, result: { item: 'stonecutter' } },
  { id: 'smooth_stone', type: 'smelting', input: 'stone', result: { item: 'smooth_stone' } },
  { id: 'cracked_stone_bricks', type: 'smelting', input: 'stone_bricks', result: { item: 'cracked_stone_bricks' } },
  { id: 'smooth_sandstone', type: 'smelting', input: 'sandstone', result: { item: 'smooth_sandstone' } },
  { id: 'brick', type: 'smelting', input: 'clay_ball', result: { item: 'brick' } },
  { id: 'bricks', type: 'shaped', pattern: ['BB', 'BB'], key: { B: 'brick' }, result: { item: 'bricks' } },
  { id: 'mossy_cobblestone', type: 'shapeless', ingredients: ['cobblestone', 'moss_block'], result: { item: 'mossy_cobblestone' } },
  { id: 'mossy_stone_bricks', type: 'shapeless', ingredients: ['stone_bricks', 'moss_block'], result: { item: 'mossy_stone_bricks' } },
  { id: 'ivy', type: 'shapeless', ingredients: ['moss_block', 'string'], result: { item: 'ivy', count: 4 } },
  { id: 'fern', type: 'shapeless', ingredients: ['moss_block', 'bone_meal'], result: { item: 'fern', count: 3 } },
  // Thirsty Moss (sim/soak.ts): a moss block dried in a furnace; a soaked one dries out again
  { id: 'thirsty_moss', type: 'smelting', input: 'moss_block', result: { item: 'thirsty_moss' } },
  { id: 'thirsty_moss_from_soaked', type: 'smelting', input: 'soaked_moss', result: { item: 'thirsty_moss' } },
  { id: 'chiseled_stone_bricks', type: 'shaped', pattern: ['S', 'S'], key: { S: 'stone_brick_slab' }, result: { item: 'chiseled_stone_bricks' } },
  { id: 'chiseled_stone_bricks_from_cutting', type: 'stonecutting', input: 'stone', result: { item: 'chiseled_stone_bricks' } },
  { id: 'packed_mud', type: 'shapeless', ingredients: ['mud', 'wheat'], result: { item: 'packed_mud' } },
  // packed ice from the peaks and glaciers loosens into clear ice (the sea no longer freezes over)
  { id: 'ice', type: 'shapeless', ingredients: ['packed_ice'], result: { item: 'ice', count: 2 } },
  { id: 'mud_bricks', type: 'shaped', pattern: ['PP', 'PP'], key: { P: 'packed_mud' }, result: { item: 'mud_bricks', count: 4 } },
  { id: 'red_sandstone', type: 'shaped', pattern: ['SS', 'SS'], key: { S: 'red_sand' }, result: { item: 'red_sandstone' } },
  ...(['granite', 'marble', 'limestone', 'basalt'] as const).flatMap((r): RecipeData[] => [
    { id: `polished_${r}`, type: 'shaped', pattern: ['RR', 'RR'], key: { R: r }, result: { item: `polished_${r}`, count: 4 } },
    { id: `polished_${r}_from_cutting`, type: 'stonecutting', input: r, result: { item: `polished_${r}` } }
  ]),
  { id: 'basalt_bricks', type: 'shaped', pattern: ['PP', 'PP'], key: { P: 'polished_basalt' }, result: { item: 'basalt_bricks', count: 4 } },
  { id: 'basalt_bricks_from_cutting', type: 'stonecutting', input: 'polished_basalt', result: { item: 'basalt_bricks' } },
  // every family's stairs / slabs / walls, wood shapes, colours, copper
  ...stoneFamilyRecipes(),
  ...WOODS.flatMap(woodShapeRecipes),
  ...colorRecipes(),
  ...copperRecipes(),

  // ---- content phase 4: bronze, weapons, armour, food
  { id: 'bronze_ingot', type: 'shapeless', ingredients: ['copper_ingot', 'copper_ingot', 'copper_ingot', 'tin_ingot'], result: { item: 'bronze_ingot', count: 4 } },
  ...storageRecipes('bronze_ingot', 'bronze_block'),
  { id: 'bow', type: 'shaped', pattern: [' SR', 'S R', ' SR'], key: { S: 'stick', R: 'reeds' }, result: { item: 'bow' } },
  { id: 'arrow', type: 'shaped', pattern: ['F', 'S', 'L'], key: { F: 'flint', S: 'stick', L: '#leaves' }, result: { item: 'arrow', count: 4 } },
  { id: 'shield', type: 'shaped', pattern: ['PIP', 'PPP', ' P '], key: { P: '#planks', I: 'iron_ingot' }, result: { item: 'shield' } },
  ...armorRecipes(ARMOR_TIERS),
  { id: 'bowl', type: 'shaped', pattern: ['P P', ' P '], key: { P: '#planks' }, result: { item: 'bowl', count: 4 } },
  { id: 'sugar', type: 'shapeless', ingredients: ['reeds'], result: { item: 'sugar' } },
  { id: 'mushroom_stew', type: 'shapeless', ingredients: ['toadstool', 'button_mushroom', 'bowl'], result: { item: 'mushroom_stew' } },
  { id: 'beetroot_soup', type: 'shapeless', ingredients: ['beetroot', 'beetroot', 'beetroot', 'beetroot', 'beetroot', 'beetroot', 'bowl'], result: { item: 'beetroot_soup' } },
  { id: 'vegetable_stew', type: 'shapeless', ingredients: ['carrot', 'baked_potato', 'button_mushroom', 'bowl'], result: { item: 'vegetable_stew' } },
  { id: 'fruit_salad', type: 'shapeless', ingredients: ['apple', 'melon_slice', 'blueberries', 'bowl'], result: { item: 'fruit_salad' } },
  { id: 'pumpkin_pie', type: 'shapeless', ingredients: ['pumpkin', 'sugar', 'wheat'], result: { item: 'pumpkin_pie' } },
  { id: 'blueberry_muffin', type: 'shapeless', ingredients: ['wheat', 'blueberries', 'sugar'], result: { item: 'blueberry_muffin', count: 2 } },
  // content phase 5
  ...WORKSHOP_RECIPES,
  ...ENCHANTING_RECIPES,
  ...CINDER_RECIPES,
  ...CIRCUIT_RECIPES,
  ...DRIFT_RECIPES,
  ...SKY_RECIPES,
  ...DECOR_RECIPES,
  ...brewingRecipes(),
  // content phase 6
  { id: 'shears', type: 'shaped', pattern: [' I', 'I '], key: { I: 'iron_ingot' }, result: { item: 'shears' }, category: 'tools' },
  // a saddle: a leather seat over an iron-ringed girth
  { id: 'saddle', type: 'shaped', pattern: ['LLL', 'LIL'], key: { L: 'leather', I: 'iron_ingot' }, result: { item: 'saddle' }, category: 'tools' },
  { id: 'white_wool_from_string', type: 'shaped', pattern: ['SS', 'SS'], key: { S: 'string' }, result: { item: 'white_wool' } },
  { id: 'arrow_with_feather', type: 'shaped', pattern: ['F', 'S', 'E'], key: { F: 'flint', S: 'stick', E: 'feather' }, result: { item: 'arrow', count: 4 }, category: 'combat' },
  { id: 'cooked_chicken', type: 'smelting', input: 'raw_chicken', result: { item: 'cooked_chicken' } },
  { id: 'cooked_venison', type: 'smelting', input: 'venison', result: { item: 'cooked_venison' } },
  { id: 'fried_egg', type: 'smelting', input: 'egg', result: { item: 'fried_egg' } }
]
