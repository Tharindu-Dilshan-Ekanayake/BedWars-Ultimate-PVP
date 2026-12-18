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

/** the same item, with a chance */
const seedRolls = (item: string, rolls: number, chance: number) => Array.from({ length: rolls }, () => ({ item, chance }))

export const LOOT: LootTable[] = [
  ...CINDER_LOOT,
  ...CIRCUIT_LOOT,
  ...DRIFT_LOOT,
  ...AUTUMN_LOOT,
  ...SKY_LOOT,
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
  { id: 'blocks/beetroots_ripe', entries: [{ item: 'beetroot' }, { item: 'beetroot_seeds', min: 1, max: 3 }] }
]
