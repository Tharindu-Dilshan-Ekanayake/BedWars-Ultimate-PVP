/**
 * Tool tiers x tool types: every pair is an item with a recipe (templates.ts). Gold mines what wood
 * mines but very fast (and breaks soon); copper mines what stone mines, faster and tougher; bronze
 * (3 copper + 1 tin) is tougher still; ruby mines everything (between iron and diamond).
 */
import type { ToolTierData, ToolTypeData } from '../types.ts'

export const TOOL_TIERS: ToolTierData[] = [
  { id: 'wood', prefix: 'wooden', level: 1, speed: 2, durability: 59, material: '#planks', fuel: 10 },
  { id: 'stone', prefix: 'stone', level: 2, speed: 4, durability: 131, material: 'cobblestone' },
  { id: 'copper', prefix: 'copper', level: 2, speed: 5, durability: 190, material: 'copper_ingot' },
  { id: 'iron', prefix: 'iron', level: 3, speed: 6, durability: 250, material: 'iron_ingot' },
  { id: 'ruby', prefix: 'ruby', level: 4, speed: 7, durability: 900, material: 'ruby' },
  { id: 'diamond', prefix: 'diamond', level: 4, speed: 8, durability: 1561, material: 'diamond' },
  // content phase 4 (appended: earlier items keep their order)
  { id: 'gold', prefix: 'golden', level: 1, speed: 12, durability: 32, material: 'gold_ingot' },
  { id: 'bronze', prefix: 'bronze', level: 2, speed: 6, durability: 350, material: 'bronze_ingot' },
  // players' asks (2026-12): skymond (from the Skylands: the fastest, lasts longer than diamond) and
  // cinderinum (from deep Cinderlands rock: the hardest hitting and the longest lasting of all)
  { id: 'skymond', prefix: 'skymond', level: 4, speed: 10, durability: 1900, material: 'skymond' },
  { id: 'cinderinum', prefix: 'cinderinum', level: 4, speed: 9, durability: 2400, material: 'cinderinum' }
]

/**
 * melee damage in half hearts and swings per second (Java 1.9+ values). Hoes: a little more than a fist
 * (every tool hits harder than a bare hand; at 2 swings a second a diamond hoe matches a diamond pickaxe)
 */
export const TOOL_TYPES: ToolTypeData[] = [
  { id: 'pickaxe', pattern: ['MMM', ' S ', ' S '], category: 'tools', speed: 1.2, attack: { wood: 2, gold: 2, stone: 3, copper: 3, bronze: 3.5, iron: 4, ruby: 4.5, diamond: 5, skymond: 5, cinderinum: 5.5 } },
  { id: 'axe', pattern: ['MM', 'MS', ' S'], category: 'tools', speed: 0.9, attack: { wood: 7, gold: 7, stone: 9, copper: 9, bronze: 9, iron: 9, ruby: 9, diamond: 9, skymond: 9, cinderinum: 10 } },
  { id: 'shovel', pattern: ['M', 'S', 'S'], category: 'tools', speed: 1, attack: { wood: 2.5, gold: 2.5, stone: 3.5, copper: 3.5, bronze: 4, iron: 4.5, ruby: 5, diamond: 5.5, skymond: 5.5, cinderinum: 6 } },
  { id: 'sword', pattern: ['M', 'M', 'S'], category: 'combat', speed: 1.6, attack: { wood: 4, gold: 4, stone: 5, copper: 5, bronze: 5.5, iron: 6, ruby: 6.5, diamond: 7, skymond: 7.5, cinderinum: 8 } },
  { id: 'hoe', pattern: ['MM', ' S', ' S'], category: 'tools', speed: 2, attack: { wood: 1.5, gold: 1.5, stone: 2, copper: 2, bronze: 2.5, iron: 2.5, ruby: 3, diamond: 3, skymond: 3, cinderinum: 3.5 } }
]
