/**
 * Content phase 8: enchantments. Original names; each does one clear thing (sim/enchant.ts and the
 * systems it touches apply them). `on` says what an enchantment goes on (item groups, see
 * sim/enchant.ts groupsOf); enchantments sharing an `excl` group cannot go together.
 *
 * weight: how often the altar picks it (10 common, 5 uncommon, 2 rare, 1 very rare); also its anvil
 * price per level (10 -> 1, 5 -> 2, 2 -> 4, 1 -> 8; half from a book). cost: the offer level needed
 * for level 1, and how much more for each further level. treasure: never offered by the altar (found
 * in chests). curse: a grindstone cannot take it off.
 */
import type { EnchantData } from '../types.ts'

export const ENCHANTS: EnchantData[] = [
  // ---- tools
  { id: 'swiftcut', name: 'Swiftcut', max: 5, on: ['digger', 'shears'], weight: 10, cost: [1, 10], text: 'Mines faster' },
  { id: 'steadfast', name: 'Steadfast', max: 3, on: ['durable'], weight: 5, cost: [5, 8], text: 'Wears out slower' },
  { id: 'bounty', name: 'Bounty', max: 3, on: ['digger'], weight: 2, cost: [15, 9], excl: 'harvest', text: 'More from ores' },
  { id: 'featherhand', name: 'Featherhand', max: 1, on: ['digger'], weight: 1, cost: [15, 0], excl: 'harvest', text: 'Blocks drop themselves' },
  { id: 'wellspring', name: 'Wellspring', max: 1, on: ['durable'], weight: 2, cost: [25, 0], treasure: true, excl: 'supply', text: 'Experience mends it' },
  // ---- melee
  { id: 'keen', name: 'Keen Edge', max: 5, on: ['sword', 'axe'], weight: 10, cost: [1, 11], excl: 'damage', text: 'More damage' },
  { id: 'hallowed', name: 'Hallowed', max: 5, on: ['sword', 'axe'], weight: 5, cost: [5, 8], excl: 'damage', text: 'More damage to the undead' },
  { id: 'crawlerbane', name: 'Crawlerbane', max: 5, on: ['sword', 'axe'], weight: 5, cost: [5, 8], excl: 'damage', text: 'More damage to spiders and gloops' },
  { id: 'plunder', name: 'Plunder', max: 3, on: ['sword'], weight: 2, cost: [15, 9], text: 'Creatures drop more' },
  { id: 'ember', name: 'Ember', max: 2, on: ['sword'], weight: 2, cost: [10, 20], text: 'Sets the target on fire' },
  { id: 'gale', name: 'Gale', max: 2, on: ['sword'], weight: 5, cost: [5, 20], text: 'Knocks back further' },
  // ---- bow
  { id: 'longshot', name: 'Longshot', max: 5, on: ['bow'], weight: 10, cost: [1, 10], text: 'Arrows hit harder' },
  { id: 'thrust', name: 'Thrust', max: 2, on: ['bow'], weight: 2, cost: [12, 20], text: 'Arrows knock back' },
  { id: 'kindle', name: 'Kindle', max: 1, on: ['bow'], weight: 2, cost: [20, 0], text: 'Burning arrows' },
  { id: 'endless', name: 'Endless Quiver', max: 1, on: ['bow'], weight: 1, cost: [20, 0], excl: 'supply', text: 'One arrow is enough' },
  // ---- armour
  { id: 'ward', name: 'Ward', max: 4, on: ['armor'], weight: 10, cost: [1, 11], excl: 'protection', text: 'Less damage of every kind' },
  { id: 'emberward', name: 'Emberward', max: 4, on: ['armor'], weight: 5, cost: [10, 8], excl: 'protection', text: 'Less damage from fire and lava' },
  { id: 'blastward', name: 'Blastward', max: 4, on: ['armor'], weight: 2, cost: [5, 8], excl: 'protection', text: 'Less damage from blasts' },
  { id: 'arrowward', name: 'Arrowward', max: 4, on: ['armor'], weight: 5, cost: [3, 6], excl: 'protection', text: 'Less damage from arrows' },
  { id: 'soft_landing', name: 'Soft Landing', max: 4, on: ['feet'], weight: 5, cost: [5, 6], text: 'Less damage from falls' },
  { id: 'tidestride', name: 'Tidestride', max: 3, on: ['feet'], weight: 2, cost: [10, 10], text: 'Swims faster' },
  { id: 'hushstep', name: 'Hushstep', max: 3, on: ['legs'], weight: 1, cost: [25, 25], text: 'Sneaks faster' },
  { id: 'deep_breath', name: 'Deep Breath', max: 3, on: ['head'], weight: 2, cost: [10, 10], text: 'Holds breath longer' },
  { id: 'bramble', name: 'Bramble', max: 3, on: ['chest'], weight: 1, cost: [10, 20], text: 'Hurts what hits you' },
  // ---- curses (found only; a grindstone cannot remove them)
  { id: 'clinging', name: 'Curse of Clinging', max: 1, on: ['armor'], weight: 1, cost: [25, 0], treasure: true, curse: true, text: 'Cannot be taken off' },
  { id: 'fading', name: 'Curse of Fading', max: 1, on: ['durable'], weight: 1, cost: [25, 0], treasure: true, curse: true, text: 'Vanishes when you die' }
]

/** how well items take enchantments at the altar, by tool / armour tier (bows, books: 1) */
export const ENCHANTABILITY: { tools: Record<string, number>; armor: Record<string, number> } = {
  tools: { wood: 15, stone: 5, copper: 12, bronze: 11, iron: 14, ruby: 12, diamond: 10, gold: 22, skymond: 16, cinderinum: 12 },
  armor: { leather: 15, copper: 10, gold: 25, bronze: 11, iron: 9, ruby: 12, diamond: 10, skymond: 16, cinderinum: 12 }
}
