/**
 * Content phase 10: townsfolk and their trades. A townsperson without work takes the profession of an
 * unclaimed workstation near them; each profession trades for jade (the money of the land) on five
 * levels (novice, apprentice, journeyman, expert, master): trading earns them experience, a new level
 * unlocks the next trades. Trades run out and come back (restocking); prices climb with demand and
 * drop for a Village Hero. Rules: sim/townsfolk.ts.
 *
 * A trade: buy (and maybe buy2) for sell; uses before it runs out; xp it gives the townsperson; ench:
 * the sold item comes enchanted at about this altar level.
 */
import type { LootTable, MobData } from '../types.ts'

export type Trade = { lv: number; buy: [string, number]; buy2?: [string, number]; sell: [string, number]; uses: number; xp: number; ench?: number }
export type Profession = { id: string; name: string; job: string; color: string; trades: Trade[] }

const T = (lv: number, buy: [string, number], sell: [string, number], uses = 12, xp = 2, extra: Partial<Trade> = {}): Trade => ({ lv, buy, sell, uses, xp, ...extra })
const J = 'jade'

export const PROFESSIONS: Profession[] = [
  { id: 'farmer', name: 'Farmer', job: 'composter', color: '#c8a050', trades: [
    T(1, ['wheat', 20], [J, 1], 16), T(1, [J, 1], ['bread', 6], 16),
    T(2, ['potato', 26], [J, 1], 16, 10), T(2, [J, 1], ['pumpkin_pie', 4], 12, 5),
    T(3, ['carrot', 22], [J, 1], 16, 20), T(3, [J, 3], ['apple', 4], 16, 10),
    T(4, ['melon_slice', 24], [J, 1], 12, 30), T(4, [J, 3], ['gilded_carrot', 1], 12, 15),
    T(5, ['pumpkin', 6], [J, 1], 12, 30), T(5, [J, 6], ['gilded_melon', 3], 12, 30)
  ] },
  { id: 'butcher', name: 'Butcher', job: 'smoker', color: '#b04040', trades: [
    T(1, ['beef', 12], [J, 1], 16), T(1, [J, 1], ['cooked_porkchop', 5], 16),
    T(2, ['mutton', 7], [J, 1], 16, 10), T(2, [J, 1], ['cooked_beef', 4], 16, 5),
    T(3, ['porkchop', 7], [J, 1], 16, 20), T(3, ['coal', 15], [J, 1], 16, 10),
    T(4, ['blueberries', 10], [J, 1], 12, 30), T(4, [J, 1], ['cooked_mutton', 5], 16, 15),
    T(5, ['beetroot', 12], [J, 1], 12, 30), T(5, [J, 2], ['cooked_chicken', 6], 12, 30)
  ] },
  { id: 'armorsmith', name: 'Armorsmith', job: 'blast_furnace', color: '#8a8a96', trades: [
    T(1, ['coal', 15], [J, 1], 16), T(1, [J, 5], ['iron_helmet', 1], 12),
    T(2, ['iron_ingot', 4], [J, 1], 12, 10), T(2, [J, 9], ['iron_chestplate', 1], 12, 5),
    T(3, ['glimmer_dust', 6], [J, 1], 12, 20), T(3, [J, 7], ['iron_leggings', 1], 12, 10),
    T(4, ['ruby', 1], [J, 1], 12, 30), T(4, [J, 13], ['diamond_helmet', 1], 3, 15, { ench: 14 }),
    T(5, ['diamond', 1], [J, 2], 12, 30), T(5, [J, 18], ['diamond_chestplate', 1], 3, 30, { ench: 18 })
  ] },
  { id: 'toolsmith', name: 'Toolsmith', job: 'smithing_table', color: '#6a4a2a', trades: [
    T(1, ['coal', 15], [J, 1], 16), T(1, [J, 1], ['stone_axe', 1], 12),
    T(2, ['iron_ingot', 4], [J, 1], 12, 10), T(2, [J, 4], ['iron_shovel', 1], 12, 5),
    T(3, ['flint', 30], [J, 1], 12, 20), T(3, [J, 7], ['iron_pickaxe', 1], 3, 10, { ench: 8 }),
    T(4, ['diamond', 1], [J, 2], 12, 30), T(4, [J, 12], ['diamond_axe', 1], 3, 15, { ench: 12 }),
    T(5, ['ruby', 2], [J, 1], 12, 30), T(5, [J, 18], ['diamond_pickaxe', 1], 3, 30, { ench: 16 })
  ] },
  { id: 'weaponsmith', name: 'Weaponsmith', job: 'grindstone', color: '#4a4a5a', trades: [
    T(1, ['coal', 15], [J, 1], 16), T(1, [J, 3], ['iron_axe', 1], 12),
    T(2, ['iron_ingot', 4], [J, 1], 12, 10), T(2, [J, 4], ['iron_sword', 1], 12, 5, { ench: 6 }),
    T(3, ['flint', 24], [J, 1], 12, 20), T(3, [J, 1], ['arrow', 8], 12, 10),
    T(4, ['diamond', 1], [J, 2], 12, 30), T(4, [J, 14], ['diamond_axe', 1], 3, 15, { ench: 14 }),
    T(5, ['ruby', 2], [J, 1], 12, 30), T(5, [J, 16], ['diamond_sword', 1], 3, 30, { ench: 18 })
  ] },
  { id: 'fletcher', name: 'Fletcher', job: 'fletching_table', color: '#7a9a50', trades: [
    T(1, ['stick', 32], [J, 1], 16), T(1, [J, 1], ['arrow', 16], 16),
    T(2, ['flint', 26], [J, 1], 12, 10), T(2, [J, 2], ['bow', 1], 12, 5),
    T(3, ['string', 14], [J, 1], 16, 20), T(3, [J, 3], ['bow', 1], 3, 10, { ench: 10 }),
    T(4, ['feather', 24], [J, 1], 16, 30), T(4, [J, 1], ['potion_swiftness', 1], 12, 15),
    T(5, ['gunpowder', 8], [J, 1], 12, 30), T(5, [J, 6], ['bow', 1], 3, 30, { ench: 22 })
  ] },
  { id: 'scholar', name: 'Scholar', job: 'lectern', color: '#e0e0e8', trades: [
    T(1, ['paper', 24], [J, 1], 16), T(1, [J, 9], ['bookshelf', 1], 12),
    T(2, ['book', 4], [J, 1], 12, 10), T(2, [J, 5], ['book', 1], 6, 5, { ench: 12 }),
    T(3, ['glimmer_dust', 8], [J, 1], 12, 20), T(3, [J, 1], ['glass', 4], 12, 10),
    T(4, ['azurite', 10], [J, 1], 12, 30), T(4, [J, 10], ['book', 1], 6, 15, { ench: 20 }),
    T(5, ['sunquartz', 6], [J, 1], 12, 30), T(5, [J, 20], ['book', 1], 6, 30, { ench: 30 })
  ] },
  { id: 'herbalist', name: 'Herbalist', job: 'alembic', color: '#9a5ab8', trades: [
    T(1, ['rotten_flesh', 32], [J, 1], 16), T(1, [J, 1], ['glimmer_dust', 2], 12),
    T(2, ['gold_ingot', 3], [J, 1], 12, 10), T(2, [J, 1], ['glass_bottle', 4], 12, 5),
    T(3, ['spider_eye', 4], [J, 1], 12, 20), T(3, [J, 4], ['firethorn', 3], 12, 10),
    T(4, ['glowcap_dust', 8], [J, 1], 12, 30), T(4, [J, 3], ['potion_healing', 1], 12, 15),
    T(5, ['wail_tear', 1], [J, 2], 12, 30), T(5, [J, 5], ['potion_regeneration', 1], 12, 30)
  ] },
  { id: 'mapmaker', name: 'Mapmaker', job: 'cartography_table', color: '#d8c890', trades: [
    T(1, ['paper', 24], [J, 1], 16), T(1, [J, 4], ['lantern', 1], 12),
    T(2, ['glass', 11], [J, 1], 16, 10), T(2, [J, 2], ['paper', 12], 12, 5),
    T(3, ['jade', 1], ['glimmer_dust', 3], 12, 20), T(3, [J, 3], ['bookshelf', 1], 12, 10),
    T(4, ['azurite', 6], [J, 1], 12, 30), T(4, [J, 5], ['ember_gate', 1], 1, 15),
    T(5, ['ruby', 1], [J, 2], 12, 30), T(5, [J, 8], ['potion_night_sight_long', 1], 6, 30)
  ] },
  { id: 'provisioner', name: 'Provisioner', job: 'barrel', color: '#5a7ab0', trades: [
    T(1, ['string', 20], [J, 1], 16), T(1, [J, 1], ['torch', 12], 16),
    T(2, ['coal', 10], [J, 1], 16, 10), T(2, [J, 1], ['bread', 4], 16, 5),
    T(3, ['bone', 16], [J, 1], 16, 20), T(3, [J, 2], ['glass_bottle', 6], 12, 10),
    T(4, ['gel', 8], [J, 1], 12, 30), T(4, [J, 2], ['shears', 1], 12, 15),
    T(5, ['ember_gel', 2], [J, 1], 12, 30), T(5, [J, 6], ['gilded_apple', 1], 6, 30)
  ] },
  { id: 'tanner', name: 'Tanner', job: 'cauldron', color: '#8a5a30', trades: [
    T(1, ['leather', 6], [J, 1], 16), T(1, [J, 3], ['leather_leggings', 1], 12),
    T(2, ['flint', 26], [J, 1], 12, 10), T(2, [J, 5], ['leather_chestplate', 1], 12, 5),
    T(3, ['rotten_flesh', 24], [J, 1], 16, 20), T(3, [J, 4], ['leather_helmet', 1], 12, 10, { ench: 8 }),
    T(4, ['wisp_rod', 1], [J, 1], 12, 30), T(4, [J, 4], ['leather_boots', 1], 12, 15, { ench: 12 }),
    T(5, ['wail_tear', 1], [J, 2], 12, 30), T(5, [J, 6], ['leather', 8], 12, 30)
  ] },
  { id: 'mason', name: 'Mason', job: 'stonecutter', color: '#9a9a9a', trades: [
    T(1, ['clay_ball', 10], [J, 1], 16), T(1, [J, 1], ['bricks', 10], 16),
    T(2, ['stone', 20], [J, 1], 16, 10), T(2, [J, 1], ['stone_bricks', 4], 16, 5),
    T(3, ['granite', 16], [J, 1], 16, 20), T(3, [J, 1], ['polished_granite', 4], 16, 10),
    T(4, ['sunquartz', 12], [J, 1], 12, 30), T(4, [J, 1], ['terracotta', 4], 12, 15),
    T(5, ['obsidian', 4], [J, 1], 12, 30), T(5, [J, 1], ['quartz_block', 1], 12, 30)
  ] },
  { id: 'weaver', name: 'Weaver', job: 'loom', color: '#e8e8e8', trades: [
    T(1, ['white_wool', 18], [J, 1], 16), T(1, [J, 2], ['shears', 1], 12),
    T(2, ['white_dye', 12], [J, 1], 16, 10), T(2, [J, 1], ['white_wool', 2], 16, 5),
    T(3, ['red_dye', 12], [J, 1], 16, 20), T(3, [J, 2], ['bed', 1], 12, 10),
    T(4, ['blue_dye', 12], [J, 1], 16, 30), T(4, [J, 1], ['white_carpet', 4], 16, 15),
    T(5, ['yellow_dye', 12], [J, 1], 16, 30), T(5, [J, 3], ['paper_lantern', 2], 12, 30)
  ] }
]

/** the peddler's wares: a few of these each visit (he only sells) */
export const PEDDLER_TRADES: Trade[] = [
  T(1, [J, 1], ['oak_sapling', 1], 8, 1), T(1, [J, 1], ['maple_sapling', 1], 8, 1), T(1, [J, 1], ['jacaranda_sapling', 1], 8, 1),
  T(1, [J, 1], ['redwood_sapling', 1], 8, 1), T(1, [J, 1], ['toadstool', 2], 8, 1), T(1, [J, 1], ['reeds', 2], 8, 1),
  T(1, [J, 1], ['cactus', 2], 8, 1), T(1, [J, 1], ['blueberries', 3], 8, 1), T(1, [J, 2], ['glimmer_dust', 3], 6, 1),
  T(1, [J, 1], ['red_dye', 3], 8, 1), T(1, [J, 1], ['blue_dye', 3], 8, 1), T(1, [J, 1], ['yellow_dye', 3], 8, 1),
  T(1, [J, 3], ['moss_block', 4], 6, 1), T(1, [J, 2], ['packed_ice', 1], 6, 1), T(1, [J, 4], ['firethorn', 2], 4, 1),
  T(1, [J, 3], ['red_sand', 8], 6, 1), T(1, [J, 5], ['ember_sand', 4], 4, 1), T(1, [J, 6], ['potion_gills', 1], 2, 1)
]

/**
 * One Block: the Skyfarer's barter (a trader who lands on islands now and then: session.ts isleTraders).
 * Goods for goods, no jade: what an island piles up (dirt, cobblestone, logs, sand...) for what it lacks
 * (water as ice, lava, saplings, seeds, eggs, iron...). lv: the island's phase from which he may bring
 * it (1 Green Meadows .. 10 the Drift); each visit he brings a few (oneblock.ts skyfarerWares).
 */
export const ISLE_TRADES: Trade[] = [
  // Green Meadows on: water for a farm, things to grow, a few hens
  T(1, ['dirt', 6], ['ice', 1], 4, 1), T(1, ['dirt', 8], ['wheat_seeds', 4], 6, 1), T(1, ['oak_log', 4], ['bone_meal', 6], 6, 1),
  T(1, ['dirt', 10], ['potato', 3], 6, 1), T(1, ['dirt', 10], ['carrot', 3], 6, 1), T(1, ['oak_log', 6], ['birch_sapling', 2], 4, 1),
  T(1, ['cobblestone', 12], ['egg', 3], 4, 1),
  // Underground on: lava (with water: a stone maker), a bucket, iron
  T(2, ['cobblestone', 24], ['lava_bucket', 1], 2, 1), T(2, ['cobblestone', 10], ['bucket', 1], 2, 1),
  T(2, ['cobblestone', 16], ['iron_ingot', 2], 4, 1), T(2, ['gravel', 10], ['flint', 4], 4, 1),
  // Frozen Peaks on
  T(3, ['snow_block', 8], ['packed_ice', 2], 4, 1), T(3, ['oak_log', 8], ['spruce_sapling', 2], 4, 1), T(3, ['cobblestone', 20], ['leather', 3], 4, 1),
  // Sunken Shores on
  T(4, ['sand', 10], ['reeds', 3], 4, 1), T(4, ['clay_ball', 8], ['palm_sapling', 1], 3, 1), T(4, ['sand', 12], ['glass', 8], 4, 1),
  // Blossom Wilds on
  T(5, ['oak_log', 10], ['jacaranda_sapling', 1], 3, 1), T(5, ['dirt', 16], ['melon_seeds', 2], 4, 1),
  T(5, ['dirt', 16], ['pumpkin_seeds', 2], 4, 1), T(5, ['moss_block', 4], ['blueberries', 4], 4, 1),
  // Murky Marsh on
  T(6, ['mud', 12], ['willow_sapling', 1], 3, 1), T(6, ['cobblestone', 24], ['string', 6], 4, 1),
  // Forgotten Crypt on
  T(7, ['bone', 10], ['saddle', 1], 1, 1), T(7, ['rotten_flesh', 16], ['leather', 4], 4, 1),
  // Sunscorched Sands on
  T(8, ['sand', 16], ['cactus', 2], 4, 1), T(8, ['red_sand', 16], ['gold_ingot', 2], 4, 1),
  // the Cinderlands on
  T(9, ['cobblestone', 32], ['obsidian', 2], 3, 1), T(9, ['ember_sand', 8], ['glimmer_dust', 4], 3, 1),
  // the Drift
  T(10, ['obsidian', 4], ['diamond', 1], 2, 1), T(10, ['obsidian', 6], ['ruby', 1], 2, 1)
]

/** experience a townsperson needs for each level (2..5) */
export const LEVEL_XP = [10, 70, 150, 250]

export const TOWNSFOLK_MOBS: MobData[] = [
  // townsfolk: they wander their village, flee monsters, take the work of a workstation near them
  { type: 19, xp: 0, name: 'Townsperson', hostile: false, health: 20, speed: 2.2, width: 0.6, height: 1.9, attack: 0, undead: false, loot: 'mobs/none', ai: 'townsfolk' },
  // hollow townsfolk: the undead a zombie made of one (cure: a splash of frailty, then a gilded apple)
  { type: 20, xp: 5, name: 'Hollow Townsperson', hostile: true, health: 20, speed: 2.8, width: 0.6, height: 1.95, attack: 3, undead: true, loot: 'mobs/zombie', ai: 'melee',
    spawn: { dark: true, weight: 4, biomes: ['plains', 'meadow', 'desert', 'snowy'] } },
  // raiders (in patrols, and in raids on villages)
  { type: 21, xp: 6, name: 'Marauder', hostile: true, health: 24, speed: 3, width: 0.6, height: 1.95, attack: 4, undead: false, loot: 'mobs/marauder', ai: 'archer', raider: true },
  { type: 22, xp: 8, name: 'Brute', hostile: true, health: 26, speed: 3.3, width: 0.6, height: 1.95, attack: 8, undead: false, loot: 'mobs/brute', ai: 'melee', raider: true },
  { type: 23, xp: 10, name: 'Hexer', hostile: true, health: 24, speed: 2.8, width: 0.6, height: 1.95, attack: 0, undead: false, loot: 'mobs/hexer', ai: 'hexer', raider: true },
  { type: 24, xp: 8, name: 'Hag', hostile: true, health: 26, speed: 2.6, width: 0.6, height: 1.95, attack: 0, undead: false, loot: 'mobs/hag', ai: 'hag', raider: true },
  { type: 25, xp: 20, name: 'Tusker', hostile: true, health: 100, speed: 3.4, width: 1.8, height: 2, attack: 12, undead: false, loot: 'mobs/tusker', ai: 'melee', raider: true },
  // the peddler: wanders by now and then with a few wares, then goes
  { type: 26, xp: 0, name: 'Peddler', hostile: false, health: 20, speed: 2.4, width: 0.6, height: 1.95, attack: 0, undead: false, loot: 'mobs/none', ai: 'townsfolk' }
]

export const TOWNSFOLK_LOOT: LootTable[] = [
  { id: 'mobs/none', entries: [] },
  { id: 'mobs/marauder', entries: [{ item: 'arrow', min: 0, max: 3 }, { item: 'jade', chance: 0.3 }] },
  { id: 'mobs/brute', entries: [{ item: 'jade', chance: 0.5 }, { item: 'iron_axe', chance: 0.08 }] },
  { id: 'mobs/hexer', entries: [{ item: 'jade', min: 0, max: 2 }, { item: 'glimmer_dust', min: 1, max: 3 }, { item: 'book', chance: 0.2, enchant: 20 }] },
  { id: 'mobs/hag', entries: [{ item: 'glass_bottle', min: 0, max: 2 }, { item: 'spider_eye', chance: 0.4 }, { item: 'sugar', min: 0, max: 2 }, { item: 'glowcap_dust', chance: 0.3 }, { item: 'potion_healing', chance: 0.1 }] },
  { id: 'mobs/tusker', entries: [{ item: 'leather', min: 1, max: 4 }, { item: 'jade', min: 1, max: 3 }] }
]
