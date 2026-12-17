/**
 * Ores: each has a stone and a basalt variant (the deep layer, see sim/worldgen.ts), what it drops and
 * where it generates (veins per chunk, height range, vein size, biomes). The world generator places
 * them in this order, each with its own random stream: append new ores at the end so existing worlds
 * keep every vein they had.
 */
import { B } from '../ids.ts'
import type { OreData } from '../types.ts'

export const ORES: OreData[] = [
  { id: 'coal', stone: B.coal_ore, basalt: B.basalt_coal_ore, requires: 'wood', loot: 'drop/coal', xp: [0, 2], gen: { attempts: 16, minY: 5, maxY: 90, size: 9 } },
  { id: 'iron', stone: B.iron_ore, basalt: B.basalt_iron_ore, requires: 'stone', gen: { attempts: 11, minY: 4, maxY: 50, size: 7 } },
  { id: 'gold', stone: B.gold_ore, basalt: B.basalt_gold_ore, requires: 'iron', gen: { attempts: 2, minY: 4, maxY: 28, size: 6 } },
  { id: 'diamond', stone: B.diamond_ore, basalt: B.basalt_diamond_ore, requires: 'iron', loot: 'drop/diamond', xp: [3, 7], gen: { attempts: 1, minY: 2, maxY: 15, size: 5 } },
  { id: 'copper', stone: B.copper_ore, basalt: B.basalt_copper_ore, requires: 'stone', loot: 'drop/raw_copper', gen: { attempts: 9, minY: 8, maxY: 70, size: 8 } },
  { id: 'ruby', stone: B.ruby_ore, basalt: B.basalt_ruby_ore, requires: 'iron', loot: 'drop/ruby', xp: [3, 7], gen: { attempts: 1, minY: 2, maxY: 22, size: 7 } },
  // content phase 2
  // tin: common, shallow; smelts into tin ingots
  { id: 'tin', stone: B.tin_ore, basalt: B.basalt_tin_ore, requires: 'stone', loot: 'drop/raw_tin', gen: { attempts: 8, minY: 10, maxY: 64, size: 7 } },
  // azurite: a deep blue mineral, several per block
  { id: 'azurite', stone: B.azurite_ore, basalt: B.basalt_azurite_ore, requires: 'stone', loot: 'blocks/azurite_ore', xp: [2, 5], gen: { attempts: 2, minY: 4, maxY: 32, size: 6 } },
  // sulfur: deep, near the lava, easy to mine
  { id: 'sulfur', stone: B.sulfur_ore, basalt: B.basalt_sulfur_ore, requires: 'wood', loot: 'blocks/sulfur_ore', xp: [0, 2], gen: { attempts: 5, minY: 2, maxY: 28, size: 7 } },
  // glimmer: glowing crystals at the very bottom; glimmer dust powers machines in a later phase
  { id: 'glimmer', stone: B.glimmer_ore, basalt: B.basalt_glimmer_ore, requires: 'iron', loot: 'blocks/glimmer_ore', light: 4, xp: [1, 5], gen: { attempts: 4, minY: 2, maxY: 16, size: 7 } },
  // jade: only inside mountains, small veins
  { id: 'jade', stone: B.jade_ore, basalt: B.basalt_jade_ore, requires: 'iron', loot: 'drop/jade', xp: [3, 7], gen: { attempts: 3, minY: 20, maxY: 100, size: 3, biomes: ['mountains', 'peaks'] } }
]
