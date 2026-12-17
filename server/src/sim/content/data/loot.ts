/**
 * Loot tables: block drops (a block without one drops itself) and mob drops. Each entry rolls on
 * its own: `chance` (default always), then min..max items (default 1). Entries sharing a `pool` are
 * either / or. Leaf drops come from the wood types, basalt ore drops from the ores (templates.ts).
 */
import { oreLoot, woodLoot } from '../templates.ts'
import { copperLoot, stoneFamilyLoot, woodShapeLoot } from '../building-templates.ts'
import type { LootTable } from '../types.ts'
import { ORES } from './ores.ts'
import { WOODS } from './woods.ts'
import { CINDER_LOOT } from './cinder.ts'
import { CIRCUIT_LOOT } from './circuits.ts'
import { DRIFT_LOOT } from './drift.ts'
import { AUTUMN_LOOT } from './autumn.ts'
import { SKY_LOOT } from './skylands.ts'
import { ONEBLOCK_LOOT } from './oneblock.ts'
import { TOWNSFOLK_LOOT } from './townsfolk.ts'

/** the same item, with a chance */
const seedRolls = (item: string, rolls: number, chance: number) => Array.from({ length: rolls }, () => ({ item, chance }))

export const LOOT: LootTable[] = [
  ...CINDER_LOOT,
  ...CIRCUIT_LOOT,
  ...DRIFT_LOOT,
  ...AUTUMN_LOOT,
  ...SKY_LOOT,
  ...ONEBLOCK_LOOT,
  ...TOWNSFOLK_LOOT,
  // blocks
  { id: 'drop/dirt', entries: [{ item: 'dirt' }] },
  { id: 'drop/cobblestone', entries: [{ item: 'cobblestone' }] },
  { id: 'drop/coal', entries: [{ item: 'coal' }] },
  { id: 'drop/diamond', entries: [{ item: 'diamond' }] },
  { id: 'drop/raw_copper', entries: [{ item: 'raw_copper' }] },
  { id: 'drop/ruby', entries: [{ item: 'ruby' }] },
  ...WOODS.map(woodLoot),
  ...ORES.flatMap(oreLoot),
  // double slabs drop two slabs; doors drop one door from either half
  ...stoneFamilyLoot(),
  ...WOODS.flatMap(woodShapeLoot),
  ...copperLoot(),
  // Java: 1 in 8 short grass drops wheat seeds; beetroot seeds are rarer
  { id: 'blocks/short_grass', entries: [{ item: 'wheat_seeds', chance: 0.125, pool: 'seed' }, { item: 'beetroot_seeds', chance: 0.04, pool: 'seed' }] },
  // ripe wheat: 1 wheat and 0-3 seeds (three 57 % rolls, Java's average); unripe: the seed back
  { id: 'blocks/wheat_ripe', entries: [{ item: 'wheat' }, ...seedRolls('wheat_seeds', 3, 0.57)] },
  { id: 'blocks/wheat_unripe', entries: [{ item: 'wheat_seeds' }] },

  // content phase 2: ores, ground, plants, crops
  { id: 'drop/raw_tin', entries: [{ item: 'raw_tin' }] },
  { id: 'drop/jade', entries: [{ item: 'jade' }] },
  { id: 'blocks/azurite_ore', entries: [{ item: 'azurite', min: 3, max: 6 }] },
  { id: 'blocks/sulfur_ore', entries: [{ item: 'sulfur', min: 2, max: 4 }] },
  { id: 'blocks/glimmer_ore', entries: [{ item: 'glimmer_dust', min: 3, max: 5 }] },
  { id: 'blocks/gravel', entries: [{ item: 'flint', chance: 0.1, pool: 'g' }, { item: 'gravel', pool: 'g' }] },
  { id: 'blocks/clay', entries: [{ item: 'clay_ball', min: 4, max: 4 }] },
  { id: 'blocks/dry_shrub', entries: [{ item: 'stick', min: 0, max: 2 }] },
  { id: 'blocks/melon', entries: [{ item: 'melon_slice', min: 3, max: 7 }] },
  { id: 'drop/pumpkin_seeds', entries: [{ item: 'pumpkin_seeds' }] },
  { id: 'drop/melon_seeds', entries: [{ item: 'melon_seeds' }] },
  { id: 'drop/blueberries', entries: [{ item: 'blueberries' }] },
  { id: 'blocks/blueberry_bush_some', entries: [{ item: 'blueberries', min: 1, max: 2 }] },
  { id: 'blocks/blueberry_bush_ripe', entries: [{ item: 'blueberries', min: 2, max: 3 }] },
  { id: 'blocks/wild_carrots', entries: [{ item: 'carrot', min: 1, max: 2 }] },
  { id: 'blocks/wild_potatoes', entries: [{ item: 'potato', min: 1, max: 2 }] },
  { id: 'drop/carrot', entries: [{ item: 'carrot' }] },
  { id: 'drop/potato', entries: [{ item: 'potato' }] },
  { id: 'drop/beetroot_seeds', entries: [{ item: 'beetroot_seeds' }] },
  // Java: 2-5 carrots / potatoes from a ripe crop; beetroot gives 1 and some seeds back
  { id: 'blocks/carrots_ripe', entries: [{ item: 'carrot', min: 2, max: 5 }] },
  { id: 'blocks/potatoes_ripe', entries: [{ item: 'potato', min: 2, max: 5 }] },
  { id: 'blocks/beetroots_ripe', entries: [{ item: 'beetroot' }, { item: 'beetroot_seeds', min: 1, max: 3 }] },

  // mobs
  { id: 'mobs/zombie', entries: [{ item: 'rotten_flesh', min: 0, max: 2 }] },
  { id: 'mobs/skeleton', entries: [{ item: 'bone', min: 0, max: 2 }] },
  { id: 'mobs/boomer', entries: [{ item: 'gunpowder', min: 0, max: 2 }] },
  { id: 'mobs/cow', entries: [{ item: 'beef', min: 1, max: 3 }, { item: 'leather', min: 0, max: 2 }] },
  { id: 'mobs/pig', entries: [{ item: 'porkchop', min: 1, max: 3 }] },
  { id: 'mobs/sheep', entries: [{ item: 'mutton', min: 1, max: 2 }, { item: 'white_wool', min: 1, max: 1 }] },
  // content phase 6
  { id: 'mobs/chicken', entries: [{ item: 'raw_chicken' }, { item: 'feather', min: 0, max: 2 }] },
  { id: 'mobs/deer', entries: [{ item: 'venison', min: 1, max: 3 }, { item: 'leather', min: 0, max: 1 }] },
  { id: 'mobs/wolf', entries: [{ item: 'bone', min: 0, max: 1, chance: 0.2 }] },
  { id: 'mobs/cat', entries: [{ item: 'string', min: 0, max: 2 }] },
  { id: 'mobs/horse', entries: [{ item: 'leather', min: 0, max: 2 }] },
  { id: 'mobs/spider', entries: [{ item: 'string', min: 0, max: 2 }, { item: 'spider_eye', chance: 0.33 }] },
  { id: 'mobs/gloop', entries: [{ item: 'gel', min: 0, max: 1, chance: 0.5 }] },
  { id: 'mobs/small_gloop', entries: [{ item: 'gel', min: 0, max: 2 }] },
  { id: 'mobs/mummy', entries: [{ item: 'rotten_flesh', min: 0, max: 2 }, { item: 'paper', chance: 0.25 }] },
  { id: 'mobs/frost_skeleton', entries: [{ item: 'bone', min: 0, max: 2 }, { item: 'arrow', min: 0, max: 2 }] },

  // content phase 7: what the structures' chests hold (rolled once, when a chest is first opened)
  {
    id: 'chests/watchtower',
    entries: [
      { item: 'bread', min: 1, max: 3, chance: 0.7 },
      { item: 'arrow', min: 2, max: 8, chance: 0.6 },
      { item: 'iron_ingot', min: 1, max: 3, chance: 0.6 },
      { item: 'coal', min: 2, max: 6, chance: 0.6 },
      { item: 'torch', min: 2, max: 6, chance: 0.5 },
      { item: 'apple', min: 1, max: 3, chance: 0.4 },
      { item: 'bow', chance: 0.2, enchant: 12 },
      { item: 'iron_helmet', chance: 0.1, pool: 'armour' },
      { item: 'iron_boots', chance: 0.1, pool: 'armour' },
      { item: 'ruby', min: 1, max: 2, chance: 0.1 }
    ]
  },
  {
    id: 'chests/camp',
    entries: [
      { item: 'cooked_venison', min: 1, max: 3, chance: 0.6 },
      { item: 'bread', min: 1, max: 2, chance: 0.6 },
      { item: 'string', min: 1, max: 3, chance: 0.45 },
      { item: 'oak_sapling', min: 1, max: 3, chance: 0.45 },
      { item: 'apple', min: 1, max: 2, chance: 0.45 },
      { item: 'coal', min: 1, max: 4, chance: 0.5 },
      { item: 'leather', min: 1, max: 3, chance: 0.3 },
      { item: 'saddle', chance: 0.15 },
      { item: 'stone_axe', chance: 0.3, pool: 'axe' },
      { item: 'iron_axe', chance: 0.12, pool: 'axe' },
      { item: 'mushroom_stew', chance: 0.2 }
    ]
  },
  {
    id: 'chests/shrine',
    entries: [
      { item: 'gold_ingot', min: 2, max: 5, chance: 0.75 },
      { item: 'bone', min: 2, max: 6, chance: 0.6 },
      { item: 'rotten_flesh', min: 2, max: 5, chance: 0.5 },
      { item: 'paper', min: 1, max: 3, chance: 0.5 },
      { item: 'gunpowder', min: 1, max: 3, chance: 0.45 },
      { item: 'ruby', min: 1, max: 3, chance: 0.4 },
      { item: 'diamond', min: 1, max: 2, chance: 0.15 },
      { item: 'golden_helmet', chance: 0.12, pool: 'gold_armour', enchant: 18 },
      { item: 'golden_boots', chance: 0.12, pool: 'gold_armour', enchant: 18 },
      { item: 'book', chance: 0.3, enchant: 24 }
    ]
  },
  {
    id: 'chests/stilt_hut',
    entries: [
      { item: 'toadstool', min: 1, max: 3, chance: 0.6 },
      { item: 'button_mushroom', min: 1, max: 3, chance: 0.6 },
      { item: 'gel', min: 1, max: 3, chance: 0.55 },
      { item: 'bone_meal', min: 2, max: 5, chance: 0.5 },
      { item: 'string', min: 1, max: 3, chance: 0.4 },
      { item: 'glimmer_dust', min: 1, max: 4, chance: 0.4 },
      { item: 'mushroom_stew', chance: 0.3 },
      { item: 'bowl', min: 1, max: 2, chance: 0.3 }
    ]
  },
  {
    id: 'chests/snow_hut',
    entries: [
      { item: 'cooked_venison', min: 1, max: 3, chance: 0.7 },
      { item: 'leather', min: 1, max: 3, chance: 0.6 },
      { item: 'coal', min: 2, max: 6, chance: 0.6 },
      { item: 'torch', min: 2, max: 5, chance: 0.5 },
      { item: 'string', min: 1, max: 3, chance: 0.4 },
      { item: 'iron_ingot', min: 1, max: 3, chance: 0.45 },
      { item: 'leather_chestplate', chance: 0.25, pool: 'leather', enchant: 8 },
      { item: 'leather_boots', chance: 0.25, pool: 'leather', enchant: 8 }
    ]
  },
  {
    id: 'chests/vault',
    entries: [
      { item: 'iron_ingot', min: 1, max: 5, chance: 0.7 },
      { item: 'bread', min: 1, max: 3, chance: 0.5 },
      { item: 'bone', min: 1, max: 5, chance: 0.5 },
      { item: 'gold_ingot', min: 1, max: 3, chance: 0.4 },
      { item: 'gunpowder', min: 1, max: 4, chance: 0.4 },
      { item: 'string', min: 1, max: 4, chance: 0.4 },
      { item: 'book', min: 1, max: 2, chance: 0.3 },
      { item: 'book', chance: 0.25, enchant: 30 },
      { item: 'glimmer_dust', min: 2, max: 6, chance: 0.3 },
      { item: 'bucket', chance: 0.25 },
      { item: 'bronze_ingot', min: 1, max: 3, chance: 0.2 },
      { item: 'ruby', chance: 0.2 },
      { item: 'diamond', min: 1, max: 2, chance: 0.15 },
      { item: 'iron_pickaxe', chance: 0.12, enchant: 16 }
    ]
  }
]
