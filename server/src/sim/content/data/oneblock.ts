/**
 * One Block mode (sim/oneblock.ts): the phases an island's block goes through, by blocks broken.
 * Each phase: what the block turns into (weighted), the creatures that now and then come with it,
 * how often a chest comes instead (and its loot table), and the wave of monsters as it begins. Its
 * chest table also fills the reward chest put beside the block as the phase before it is finished.
 * Names are block and item names; creatures are MobType names. Checked by oneBlockProblems().
 */
import type { LootTable } from '../types.ts'

export type OneBlockPhase = {
  id: string
  name: string
  /** the panel's accent colour */
  color: string
  /** blocks broken to finish it */
  length: number
  /** what the block turns into: [block name, weight] */
  blocks: [string, number][]
  /** the first few blocks in order ('chest': a chest of its loot); the tutorial's sure start */
  opening?: string[]
  /** creatures that come with a new block now and then: [mob type, weight], and the chance per break */
  mobs?: [string, number][]
  mobChance?: number
  /** a chest instead of a block: the chance per break, and its loot table */
  chestChance: number
  chest: string
  /** monsters that come as the phase begins: [mob type, count] (a shelter helps) */
  wave?: [string, number][]
  /** the block the phase begins with (as the one before it is finished; else one of its own) */
  first?: string
  /** the words floating over the block as the phase begins: what it brings */
  tagline: string
  /**
   * the island's look in this phase (browser only): the sky and fog drawn towards `tint` by `k` (0..1),
   * flakes of colour `flakes` drifting down (snow, petals, ash, spores; `amount` 0..1), `dry`: no rain
   */
  look?: { tint: string; k: number; flakes?: string; amount?: number; dry?: boolean }
}

/**
 * A chest from the block is common, rare or epic: the chance of a rare one and of an epic one (the rest
 * are common). A common chest holds one roll of its phase's loot; a rare one two rolls and the rare
 * table on top, an epic one three rolls and the epic table (sim/oneblock.ts CHEST_ROLLS).
 */
export const ONEBLOCK_CHEST_ODDS = { rare: 0.18, epic: 0.05 }

export const ONEBLOCK_PHASES: OneBlockPhase[] = [
  {
    id: 'first',
    name: 'The Lone Block',
    color: '#c9a0ff',
    length: 25,
    // a log to start with (a crafting table, wooden tools), cobblestone for stone ones, then the first chest
    opening: ['oak_log', 'dirt', 'oak_log', 'grass_block', 'oak_log', 'oak_leaves', 'cobblestone', 'chest', 'oak_log', 'cobblestone'],
    blocks: [['grass_block', 30], ['dirt', 22], ['oak_log', 28], ['oak_leaves', 10], ['cobblestone', 12]],
    chestChance: 0,
    chest: 'oneblock/starter',
    tagline: 'Break the block! Everything begins here'
  },
  {
    id: 'grass',
    name: 'Green Meadows',
    color: '#7ed957',
    length: 120,
    blocks: [
      ['grass_block', 26], ['dirt', 18], ['oak_log', 18], ['birch_log', 10], ['oak_leaves', 8], ['birch_leaves', 4],
      ['cobblestone', 6], ['pumpkin', 3], ['melon', 3], ['hay_bale', 2], ['moss_block', 2], ['clay', 2], ['white_wool', 1]
    ],
    mobs: [['cow', 3], ['pig', 3], ['sheep', 3], ['chicken', 3], ['deer', 1], ['horse', 0.5]],
    mobChance: 1 / 14,
    chestChance: 1 / 30,
    chest: 'oneblock/grass',
    first: 'grass_block',
    tagline: 'Grass, trees and the first animals'
  },
  {
    id: 'deep',
    name: 'Underground',
    color: '#a7b0bd',
    length: 150,
    blocks: [
      ['stone', 30], ['cobblestone', 10], ['gravel', 6], ['granite', 5], ['marble', 5], ['limestone', 5], ['basalt', 4],
      ['coal_ore', 12], ['copper_ore', 7], ['iron_ore', 8], ['tin_ore', 5], ['azurite_ore', 3], ['sulfur_ore', 3],
      ['glimmer_ore', 2], ['gold_ore', 2], ['ruby_ore', 0.8], ['diamond_ore', 0.6]
    ],
    mobs: [['zombie', 3], ['skeleton', 2], ['spider', 2], ['boomer', 1]],
    mobChance: 1 / 32,
    chestChance: 1 / 35,
    chest: 'oneblock/deep',
    wave: [['zombie', 2], ['skeleton', 1], ['spider', 1]],
    first: 'stone',
    tagline: 'Stone and ore. Mind the dark',
    look: { tint: '#6f7a88', k: 0.28 }
  },
  {
    id: 'frost',
    name: 'Frozen Peaks',
    color: '#9fe3ff',
    length: 150,
    blocks: [
      ['snow_block', 20], ['packed_ice', 10], ['spruce_log', 15], ['redwood_log', 6], ['spruce_leaves', 6], ['stone', 10],
      ['cobblestone', 6], ['coal_ore', 6], ['iron_ore', 6], ['granite', 3], ['diamond_ore', 0.5]
    ],
    mobs: [['wolf', 2], ['deer', 2], ['sheep', 1], ['frost_skeleton', 1]],
    mobChance: 1 / 24,
    chestChance: 1 / 32,
    chest: 'oneblock/frost',
    wave: [['frost_skeleton', 3], ['zombie', 1]],
    first: 'snow_block',
    tagline: 'Snow, ice and the howl of wolves',
    look: { tint: '#d6ecff', k: 0.4, flakes: '#ffffff', amount: 0.45 }
  },
  {
    id: 'ocean',
    name: 'Sunken Shores',
    color: '#4fc3e8',
    length: 150,
    blocks: [
      ['sand', 25], ['gravel', 10], ['clay', 10], ['sandstone', 8], ['tidestone', 8], ['palm_log', 8], ['palm_leaves', 4],
      ['smooth_sandstone', 3], ['thirsty_moss', 2], ['tide_heart', 0.3]
    ],
    mobs: [['zombie', 1], ['chicken', 1]],
    mobChance: 1 / 40,
    chestChance: 1 / 30,
    chest: 'oneblock/ocean',
    wave: [['zombie', 4]],
    first: 'sand',
    tagline: 'Sand, clay and gifts of the tide',
    look: { tint: '#4fc3e8', k: 0.25 }
  },
  {
    id: 'grove',
    name: 'Blossom Wilds',
    color: '#f48fd1',
    length: 150,
    blocks: [
      ['jacaranda_log', 18], ['jacaranda_leaves', 8], ['palm_log', 8], ['moss_block', 10], ['melon', 8], ['pumpkin', 3],
      ['grass_block', 10], ['dirt', 8], ['mud', 2], ['maple_log', 5], ['maple_leaves', 2]
    ],
    mobs: [['cat', 2], ['chicken', 2], ['pig', 1], ['spider', 1]],
    mobChance: 1 / 18,
    chestChance: 1 / 30,
    chest: 'oneblock/grove',
    wave: [['spider', 3], ['zombie', 1]],
    first: 'jacaranda_log',
    tagline: 'Blossoms, fruit and lazy cats',
    look: { tint: '#f7a8d8', k: 0.3, flakes: '#ffb8e0', amount: 0.28 }
  },
  {
    id: 'marsh',
    name: 'Murky Marsh',
    color: '#8fbf6a',
    length: 150,
    blocks: [
      ['mud', 18], ['packed_mud', 8], ['clay', 10], ['willow_log', 15], ['willow_leaves', 6], ['moss_block', 8],
      ['mud_bricks', 4], ['dirt', 8], ['grass_block', 4]
    ],
    mobs: [['gloop', 3], ['hag', 0.4], ['chicken', 1]],
    mobChance: 1 / 20,
    chestChance: 1 / 30,
    chest: 'oneblock/marsh',
    wave: [['gloop', 3], ['hag', 1]],
    first: 'mud',
    tagline: 'Mud underfoot. Gloops about',
    look: { tint: '#7f9a62', k: 0.42, flakes: '#d4f08c', amount: 0.14 }
  },
  {
    id: 'crypt',
    name: 'Forgotten Crypt',
    color: '#b39ddb',
    length: 175,
    blocks: [
      ['mossy_cobblestone', 20], ['cobblestone', 15], ['mossy_stone_bricks', 10], ['cracked_stone_bricks', 8], ['stone_bricks', 10],
      ['chiseled_stone_bricks', 3], ['bone_block', 4], ['iron_ore', 4], ['gold_ore', 2], ['coal_ore', 4], ['diamond_ore', 0.6]
    ],
    mobs: [['zombie', 3], ['skeleton', 3], ['spider', 2]],
    mobChance: 1 / 12,
    chestChance: 1 / 18,
    chest: 'oneblock/crypt',
    wave: [['skeleton', 2], ['zombie', 2], ['spider', 1]],
    first: 'mossy_cobblestone',
    tagline: 'Old stones, old bones, rich chests',
    look: { tint: '#5e5070', k: 0.45 }
  },
  {
    id: 'sands',
    name: 'Sunscorched Sands',
    color: '#ffb74d',
    length: 175,
    blocks: [
      ['sand', 18], ['sandstone', 12], ['red_sand', 10], ['red_sandstone', 8], ['terracotta', 10], ['orange_terracotta', 5],
      ['yellow_terracotta', 4], ['red_terracotta', 4], ['brown_terracotta', 3], ['white_terracotta', 3], ['smooth_sandstone', 3],
      ['gold_ore', 6], ['ruby_ore', 0.8]
    ],
    mobs: [['mummy', 2], ['chicken', 0.5]],
    mobChance: 1 / 24,
    chestChance: 1 / 28,
    chest: 'oneblock/sands',
    wave: [['mummy', 4]],
    first: 'sandstone',
    tagline: 'Gold in the dunes. Beware the wrapped ones',
    look: { tint: '#f2c07a', k: 0.4, dry: true }
  },
  {
    id: 'cinder',
    name: 'The Cinderlands',
    color: '#ff7043',
    length: 200,
    blocks: [
      ['cinderstone', 30], ['ember_sand', 12], ['cinder_bricks', 6], ['charstalk_stem', 8], ['glowcap', 4], ['sunquartz_ore', 8],
      ['ember_moss', 4], ['obsidian', 1]
    ],
    mobs: [['ember_gloop', 2], ['ashen_husk', 2], ['cinderwisp', 1]],
    mobChance: 1 / 18,
    chestChance: 1 / 28,
    chest: 'oneblock/cinder',
    wave: [['ember_gloop', 2], ['ashen_husk', 2], ['cinderwisp', 1]],
    first: 'cinderstone',
    tagline: 'The heat rises. Treasure burns bright',
    look: { tint: '#b8482a', k: 0.55, flakes: '#c9a493', amount: 0.4, dry: true }
  },
  {
    id: 'drift',
    name: 'The Drift',
    color: '#ce93d8',
    length: 200,
    blocks: [['driftstone', 34], ['driftstone_bricks', 10], ['obsidian', 10], ['wyrm_egg', 0.15]],
    mobs: [['voidstalker', 1]],
    mobChance: 1 / 16,
    chestChance: 1 / 28,
    chest: 'oneblock/drift',
    wave: [['voidstalker', 3]],
    first: 'driftstone',
    tagline: 'The edge of everything. Something stirs',
    look: { tint: '#5a3590', k: 0.6, flakes: '#d6b4ff', amount: 0.2, dry: true }
  }
]

/** the boss stage after the last phase: the Drift's blocks while the Void Wyrm circles the island */
export const ONEBLOCK_WYRM_STAGE = {
  id: 'wyrm',
  name: 'The Wyrm Wakes',
  color: '#e040fb',
  tagline: 'The Void Wyrm circles. Bring it down!',
  look: { tint: '#6a2a8a', k: 0.65, flakes: '#e8a8ff', amount: 0.3, dry: true }
}

/** the chests' loot (rolled once, when the chest comes) */
export const ONEBLOCK_LOOT: LootTable[] = [
  {
    id: 'oneblock/starter',
    entries: [
      { item: 'oak_sapling', min: 1, max: 2 },
      { item: 'wheat_seeds', min: 2, max: 4 },
      { item: 'bread', min: 2, max: 3 },
      { item: 'water_bucket' },
      { item: 'torch', min: 2, max: 4 },
      { item: 'bone_meal', min: 2, max: 4, chance: 0.6 }
    ]
  },
  {
    id: 'oneblock/grass',
    entries: [
      { item: 'oak_sapling', min: 1, max: 2, chance: 0.5, pool: 'sapling' },
      { item: 'birch_sapling', min: 1, max: 2, chance: 0.5, pool: 'sapling' },
      { item: 'wheat_seeds', min: 2, max: 5, chance: 0.6 },
      { item: 'beetroot_seeds', min: 1, max: 3, chance: 0.35 },
      { item: 'pumpkin_seeds', min: 1, max: 2, chance: 0.25, pool: 'gourd' },
      { item: 'melon_seeds', min: 1, max: 2, chance: 0.25, pool: 'gourd' },
      { item: 'carrot', min: 1, max: 3, chance: 0.3 },
      { item: 'potato', min: 1, max: 3, chance: 0.3 },
      { item: 'bread', min: 1, max: 3, chance: 0.5 },
      { item: 'bone_meal', min: 2, max: 5, chance: 0.45 },
      { item: 'water_bucket', chance: 0.2 },
      { item: 'string', min: 1, max: 3, chance: 0.3 },
      { item: 'leather', min: 1, max: 2, chance: 0.25 },
      { item: 'torch', min: 2, max: 6, chance: 0.4 }
    ]
  },
  {
    id: 'oneblock/deep',
    entries: [
      { item: 'iron_ingot', min: 1, max: 4, chance: 0.6 },
      { item: 'coal', min: 3, max: 8, chance: 0.7 },
      { item: 'torch', min: 4, max: 10, chance: 0.6 },
      { item: 'raw_copper', min: 2, max: 5, chance: 0.4 },
      { item: 'bucket', chance: 0.3 },
      { item: 'bread', min: 1, max: 3, chance: 0.4 },
      { item: 'stone_pickaxe', chance: 0.35, pool: 'pick' },
      { item: 'iron_pickaxe', chance: 0.12, pool: 'pick', enchant: 10 },
      { item: 'diamond', chance: 0.06 }
    ]
  },
  {
    id: 'oneblock/frost',
    entries: [
      { item: 'spruce_sapling', min: 1, max: 3, chance: 0.6, pool: 'sapling' },
      { item: 'redwood_sapling', min: 1, max: 2, chance: 0.5, pool: 'sapling' },
      { item: 'cooked_venison', min: 1, max: 3, chance: 0.6 },
      { item: 'leather', min: 1, max: 3, chance: 0.4 },
      { item: 'iron_ingot', min: 1, max: 3, chance: 0.4 },
      { item: 'arrow', min: 4, max: 10, chance: 0.4 },
      { item: 'bow', chance: 0.2, enchant: 12 },
      { item: 'leather_boots', chance: 0.2, pool: 'armour' },
      { item: 'leather_helmet', chance: 0.2, pool: 'armour' }
    ]
  },
  {
    id: 'oneblock/ocean',
    entries: [
      { item: 'palm_sapling', min: 1, max: 2, chance: 0.6 },
      { item: 'reeds', min: 1, max: 3, chance: 0.5 },
      { item: 'water_bucket', chance: 0.35 },
      { item: 'coconut', min: 1, max: 3, chance: 0.5 },
      { item: 'clay_ball', min: 2, max: 6, chance: 0.4 },
      { item: 'gold_ingot', min: 1, max: 3, chance: 0.3 },
      { item: 'tidestone', min: 2, max: 6, chance: 0.3 },
      { item: 'cactus', chance: 0.2 }
    ]
  },
  {
    id: 'oneblock/grove',
    entries: [
      { item: 'jacaranda_sapling', min: 1, max: 2, chance: 0.6, pool: 'sapling' },
      { item: 'maple_sapling', min: 1, max: 2, chance: 0.4, pool: 'sapling' },
      { item: 'melon_seeds', min: 1, max: 3, chance: 0.45 },
      { item: 'pumpkin_seeds', min: 1, max: 3, chance: 0.35 },
      { item: 'blueberries', min: 2, max: 5, chance: 0.5 },
      { item: 'apple', min: 1, max: 3, chance: 0.4 },
      { item: 'bone_meal', min: 2, max: 6, chance: 0.4 },
      { item: 'string', min: 1, max: 3, chance: 0.3 }
    ]
  },
  {
    id: 'oneblock/marsh',
    entries: [
      { item: 'willow_sapling', min: 1, max: 2, chance: 0.6 },
      { item: 'gel', min: 1, max: 4, chance: 0.5 },
      { item: 'mushroom_stew', chance: 0.3 },
      { item: 'bone_meal', min: 2, max: 5, chance: 0.4 },
      { item: 'lantern', chance: 0.3 },
      { item: 'clay_ball', min: 2, max: 5, chance: 0.4 },
      { item: 'glass_bottle', min: 1, max: 3, chance: 0.3 },
      { item: 'book', chance: 0.2, enchant: 14 }
    ]
  },
  {
    id: 'oneblock/crypt',
    entries: [
      { item: 'bone', min: 2, max: 6, chance: 0.7 },
      { item: 'iron_ingot', min: 2, max: 5, chance: 0.5 },
      { item: 'gold_ingot', min: 1, max: 4, chance: 0.4 },
      { item: 'saddle', chance: 0.2 },
      { item: 'book', chance: 0.35, enchant: 20 },
      { item: 'iron_sword', chance: 0.25, pool: 'gear', enchant: 15 },
      { item: 'iron_chestplate', chance: 0.15, pool: 'gear', enchant: 15 },
      { item: 'diamond', min: 1, max: 2, chance: 0.15 },
      { item: 'gunpowder', min: 1, max: 4, chance: 0.4 }
    ]
  },
  {
    id: 'oneblock/sands',
    entries: [
      { item: 'gold_ingot', min: 2, max: 6, chance: 0.6 },
      { item: 'cactus', min: 1, max: 2, chance: 0.5 },
      { item: 'ruby', min: 1, max: 2, chance: 0.3 },
      { item: 'rotten_flesh', min: 2, max: 5, chance: 0.4 },
      { item: 'paper', min: 1, max: 3, chance: 0.3 },
      { item: 'diamond', chance: 0.12 },
      { item: 'book', chance: 0.25, enchant: 22 }
    ]
  },
  {
    id: 'oneblock/cinder',
    entries: [
      { item: 'lava_bucket', chance: 0.35 },
      { item: 'sunquartz', min: 2, max: 6, chance: 0.6 },
      { item: 'glowcap_dust', min: 2, max: 5, chance: 0.4 },
      { item: 'firethorn', min: 1, max: 3, chance: 0.4 },
      { item: 'gold_ingot', min: 2, max: 5, chance: 0.4 },
      { item: 'obsidian', min: 1, max: 3, chance: 0.3 },
      { item: 'diamond', min: 1, max: 2, chance: 0.15 },
      { item: 'diamond_pickaxe', chance: 0.06, enchant: 20 }
    ]
  },
  {
    id: 'oneblock/drift',
    entries: [
      { item: 'starfruit', min: 1, max: 3, chance: 0.6 },
      { item: 'void_pearl', min: 1, max: 2, chance: 0.4 },
      { item: 'obsidian', min: 2, max: 4, chance: 0.4 },
      { item: 'diamond', min: 1, max: 3, chance: 0.3 },
      { item: 'arrow', min: 8, max: 16, chance: 0.5 },
      { item: 'bow', chance: 0.3, enchant: 26 },
      { item: 'shield', chance: 0.25 },
      { item: 'diamond_sword', chance: 0.08, enchant: 24 }
    ]
  },
  // on top of a rare / an epic chest's rolls
  {
    id: 'oneblock/rare',
    entries: [
      { item: 'jade', min: 1, max: 3, chance: 0.7 },
      { item: 'iron_ingot', min: 2, max: 4, chance: 0.5 },
      { item: 'gold_ingot', min: 1, max: 3, chance: 0.4 },
      { item: 'bone_meal', min: 3, max: 6, chance: 0.4 },
      { item: 'gilded_apple', chance: 0.15 },
      { item: 'book', chance: 0.2, enchant: 15 }
    ]
  },
  {
    id: 'oneblock/epic',
    entries: [
      { item: 'diamond', min: 1, max: 3 },
      { item: 'jade', min: 3, max: 6 },
      { item: 'gilded_apple', min: 1, max: 2, chance: 0.5 },
      { item: 'book', chance: 0.6, enchant: 25 },
      { item: 'glimmer_dust', min: 3, max: 6, chance: 0.4 },
      { item: 'diamond_pickaxe', chance: 0.08, enchant: 25 }
    ]
  },
  {
    id: 'oneblock/victory',
    entries: [
      { item: 'diamond', min: 4, max: 8 },
      { item: 'wyrm_egg' },
      { item: 'gold_ingot', min: 6, max: 12 },
      { item: 'diamond_sword', enchant: 30 },
      { item: 'diamond_pickaxe', enchant: 30 },
      { item: 'book', enchant: 30 },
      { item: 'book', enchant: 30, chance: 0.5 }
    ]
  }
]
