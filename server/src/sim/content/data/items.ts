/**
 * Items that are not blocks (block items come from data/blocks.ts, tools from data/tools.ts).
 * Food values are Java's (hunger in half drumsticks, saturation); fuel in seconds of burning.
 */
import { B } from '../ids.ts'
import type { ItemData } from '../types.ts'
import { woodFuel, woodLogs } from '../templates.ts'
import { dyeItems, woodShapeFuel } from '../building-templates.ts'
import { armorItems } from '../templates.ts'
import { ARMOR_TIERS } from './armor.ts'
import { FLOWERS } from './plants.ts'
import { WOODS } from './woods.ts'
import { WORKSHOP_ITEMS } from './workshop.ts'
import { DECOR_ITEMS } from './decor.ts'
import { ENCHANTING_ITEMS } from './enchanting.ts'
import { CINDER_ITEMS } from './cinder.ts'
import { CIRCUIT_ITEMS } from './circuits.ts'
import { DRIFT_ITEMS, TRIMS } from './drift.ts'
import { SKY_ITEMS } from './skylands.ts'
import { potionItems } from '../potion-templates.ts'

/** a backpack: 27 slots that travel inside the stack (inventory.ts) */
export const BACKPACK = 'backpack'

export const ITEMS: ItemData[] = [
  // materials
  { id: 'stick', name: 'Stick', category: 'misc', fuel: 5 },
  { id: 'coal', name: 'Coal', category: 'misc', fuel: 80 },
  { id: 'charcoal', name: 'Charcoal', category: 'misc', fuel: 80 },
  { id: 'diamond', name: 'Diamond', category: 'misc' },
  { id: 'iron_ingot', name: 'Iron Ingot', category: 'misc' },
  { id: 'gold_ingot', name: 'Gold Ingot', category: 'misc' },
  { id: 'bone', name: 'Bone', category: 'misc' },
  { id: 'gunpowder', name: 'Gunpowder', category: 'misc' },
  { id: 'raw_copper', name: 'Raw Copper', category: 'misc' },
  { id: 'copper_ingot', name: 'Copper Ingot', category: 'misc' },
  { id: 'ruby', name: 'Ruby', category: 'misc' },
  { id: 'leather', name: 'Leather', category: 'misc' },
  // a tamed horse wears it to be ridden
  { id: 'saddle', name: 'Saddle', category: 'misc', stack: 1 },
  { id: 'wheat', name: 'Wheat', category: 'misc' },
  { id: 'bone_meal', name: 'Bone Meal', category: 'misc' },
  // content phase 2: minerals (tin smelts into ingots; the rest are used by later systems)
  { id: 'raw_tin', name: 'Raw Tin', category: 'misc' },
  { id: 'tin_ingot', name: 'Tin Ingot', category: 'misc' },
  { id: 'azurite', name: 'Azurite', category: 'misc' },
  { id: 'sulfur', name: 'Sulfur', category: 'misc' },
  { id: 'glimmer_dust', name: 'Glimmer Dust', category: 'redstone' },
  { id: 'jade', name: 'Jade', category: 'misc' },
  { id: 'flint', name: 'Flint', category: 'misc' },
  { id: 'clay_ball', name: 'Clay Ball', category: 'misc' },
  // content phase 4: bronze (3 copper + 1 tin), the bow (reed string) and its arrows (leaf fletching), the shield
  { id: 'bronze_ingot', name: 'Bronze Ingot', category: 'misc' },
  { id: 'bow', name: 'Bow', category: 'combat', stack: 1, durability: 384, use: 'bow' },
  { id: 'arrow', name: 'Arrow', category: 'combat' },
  { id: 'shield', name: 'Shield', category: 'combat', stack: 1, durability: 336, use: 'shield' },
  { id: 'bowl', name: 'Bowl', category: 'misc', fuel: 5 },
  { id: 'sugar', name: 'Sugar', category: 'food' },
  // content phase 3: bricks are fired clay; dyes come from flowers, minerals and mixing
  { id: 'brick', name: 'Brick', category: 'misc' },
  ...dyeItems(),
  // items that place a block of another name
  { id: 'wheat_seeds', name: 'Wheat Seeds', category: 'misc', places: B.wheat_0 },
  { id: 'beetroot_seeds', name: 'Beetroot Seeds', category: 'misc', places: B.beetroots_0 },
  { id: 'pumpkin_seeds', name: 'Pumpkin Seeds', category: 'misc', places: B.pumpkin_stem_0 },
  { id: 'melon_seeds', name: 'Melon Seeds', category: 'misc', places: B.melon_stem_0 },
  { id: 'bed', name: 'Bed', category: 'misc', stack: 1, places: B.bed_foot_s },
  // right-click while holding it: 27 slots that travel with the item
  { id: BACKPACK, name: 'Backpack', category: 'tools', stack: 1 },
  // food (carrots, potatoes and blueberries are planted by placing them)
  { id: 'apple', name: 'Apple', category: 'food', food: { hunger: 4, saturation: 2.4 } },
  { id: 'rotten_flesh', name: 'Rotten Flesh', category: 'food', food: { hunger: 4, saturation: 0.8 }, effects: [{ id: 'hunger', seconds: 30, chance: 0.8 }] },
  { id: 'beef', name: 'Raw Beef', category: 'food', food: { hunger: 3, saturation: 1.8 } },
  { id: 'porkchop', name: 'Raw Porkchop', category: 'food', food: { hunger: 3, saturation: 1.8 } },
  { id: 'mutton', name: 'Raw Mutton', category: 'food', food: { hunger: 2, saturation: 1.2 } },
  { id: 'cooked_beef', name: 'Steak', category: 'food', food: { hunger: 8, saturation: 12.8 } },
  { id: 'cooked_porkchop', name: 'Cooked Porkchop', category: 'food', food: { hunger: 8, saturation: 12.8 } },
  { id: 'cooked_mutton', name: 'Cooked Mutton', category: 'food', food: { hunger: 6, saturation: 9.6 } },
  { id: 'bread', name: 'Bread', category: 'food', food: { hunger: 5, saturation: 6 } },
  { id: 'carrot', name: 'Carrot', category: 'food', food: { hunger: 3, saturation: 3.6 }, places: B.carrots_0 },
  { id: 'potato', name: 'Potato', category: 'food', food: { hunger: 1, saturation: 0.6 }, places: B.potatoes_0 },
  { id: 'baked_potato', name: 'Baked Potato', category: 'food', food: { hunger: 5, saturation: 6 } },
  { id: 'beetroot', name: 'Beetroot', category: 'food', food: { hunger: 1, saturation: 1.2 } },
  { id: 'melon_slice', name: 'Melon Slice', category: 'food', food: { hunger: 2, saturation: 1.2 } },
  { id: 'blueberries', name: 'Blueberries', category: 'food', food: { hunger: 2, saturation: 0.4 }, places: B.blueberry_bush_0 },
  { id: 'coconut', name: 'Coconut', category: 'food', food: { hunger: 3, saturation: 1.8 } },
  // content phase 4: cooking with the crops (stews give their bowl back)
  { id: 'mushroom_stew', name: 'Mushroom Stew', category: 'food', stack: 1, food: { hunger: 6, saturation: 7.2 }, returns: 'bowl' },
  { id: 'beetroot_soup', name: 'Beetroot Soup', category: 'food', stack: 1, food: { hunger: 6, saturation: 7.2 }, returns: 'bowl' },
  { id: 'vegetable_stew', name: 'Vegetable Stew', category: 'food', stack: 1, food: { hunger: 9, saturation: 10.8 }, returns: 'bowl' },
  { id: 'fruit_salad', name: 'Fruit Salad', category: 'food', stack: 1, food: { hunger: 7, saturation: 8.4 }, returns: 'bowl' },
  { id: 'pumpkin_pie', name: 'Pumpkin Pie', category: 'food', food: { hunger: 8, saturation: 4.8 } },
  { id: 'blueberry_muffin', name: 'Blueberry Muffin', category: 'food', food: { hunger: 4, saturation: 3.2 } },
  ...armorItems(ARMOR_TIERS),
  // content phase 5
  ...WORKSHOP_ITEMS,
  // decoration (2026-12): the coloured beds
  ...DECOR_ITEMS,
  ...ENCHANTING_ITEMS,
  ...CINDER_ITEMS,
  ...CIRCUIT_ITEMS,
  ...DRIFT_ITEMS,
  ...SKY_ITEMS,
  ...potionItems(),
  // content phase 6: what creatures give
  { id: 'feather', name: 'Feather', category: 'misc' },
  { id: 'raw_chicken', name: 'Raw Chicken', category: 'food', food: { hunger: 2, saturation: 1.2 } },
  { id: 'cooked_chicken', name: 'Cooked Chicken', category: 'food', food: { hunger: 6, saturation: 7.2 } },
  { id: 'venison', name: 'Raw Venison', category: 'food', food: { hunger: 3, saturation: 1.8 } },
  { id: 'cooked_venison', name: 'Venison Steak', category: 'food', food: { hunger: 8, saturation: 12.8 } },
  { id: 'string', name: 'String', category: 'misc' },
  { id: 'spider_eye', name: 'Spider Eye', category: 'food', food: { hunger: 2, saturation: 3.2 }, effects: [{ id: 'poison', seconds: 5 }] },
  { id: 'gel', name: 'Gel', category: 'misc' },
  { id: 'egg', name: 'Egg', category: 'food', stack: 16, use: 'throw' },
  // BedWars (sim/bedwars.ts): only its shop sells them; thrown, the match does what they do (rooms/bedwars.ts)
  // (shown as the Fireball since 2026-12-22; the id stays)
  { id: 'blast_orb', name: 'Fireball', category: 'misc', stack: 16, use: 'throw' },
  { id: 'bridge_egg', name: 'Bridge Egg', category: 'misc', stack: 16, use: 'throw' },
  { id: 'warp_pearl', name: 'Warp Pearl', category: 'misc', stack: 16, use: 'throw' },
  // (one to a slot: it carries its Gale enchantment)
  { id: 'knockback_stick', name: 'Knockback Stick', category: 'misc', stack: 1 },
  // (thrown at your feet: a wool tower with a ladder inside goes up round you)
  { id: 'popup_tower', name: 'Pop-up Tower', category: 'misc', stack: 16, use: 'throw' },
  { id: 'fried_egg', name: 'Fried Egg', category: 'food', food: { hunger: 4, saturation: 4.8 } },
  { id: 'shears', name: 'Shears', category: 'tools', stack: 1, durability: 238 }
]

/** what block items do besides being placed (burning, by item id) */
export const BLOCK_ITEM_FUEL: Record<string, number> = {
  coal_block: 800,
  crafting_table: 15,
  chest: 15,
  dry_shrub: 5,
  ...Object.assign({}, ...WOODS.map(woodFuel)),
  ...Object.assign({}, ...WOODS.map(woodShapeFuel))
}

/** "#tag" -> its items (wood tags come from the wood types) */
export const TAGS: Record<string, string[]> = {
  planks: WOODS.map(w => `${w.id}_planks`),
  logs: WOODS.flatMap(woodLogs),
  ...Object.fromEntries(WOODS.map(w => [`${w.id}_logs`, woodLogs(w)])),
  saplings: WOODS.map(w => `${w.id}_sapling`),
  leaves: [...WOODS.map(w => `${w.id}_leaves`), 'red_oak_leaves', 'golden_birch_leaves'],
  flowers: FLOWERS.map(f => f.id),
  coals: ['coal', 'charcoal'],
  // content phase 12
  relic_shards: TRIMS.map(t => `shard_${t}`)
}
