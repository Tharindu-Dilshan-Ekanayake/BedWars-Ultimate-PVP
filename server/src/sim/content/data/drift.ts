/**
 * Content phase 12: the Drift (a realm of islands floating over the void, reached through a Drift
 * Gate made with void pearls), its Void Wyrm and heart crystals, the Ashen Revenant (raised from husk
 * skulls on ember sand), glider wings, star beacons, tide hearts, archaeology (brushes, disturbed sand
 * and gravel, relic shards and pots) and armour trims (templates at the smithing table).
 * Rules: sim/drift.ts (the realm), sim/mobs.ts (bosses), sim/session.ts (beacons, tide hearts,
 * brushing, summoning), sim/inventory.ts (the smithing table).
 */
import { B, RENDER_CROSS, RENDER_SHAPE } from '../ids.ts'
import type { BlockData, ItemData, LootTable, MobData, RecipeData } from '../types.ts'

const shaped = { render: RENDER_SHAPE, opaque: false, lightOpacity: 0 }
export const TRIMS = ['wave', 'spire', 'ember', 'vine'] as const
/** what a star beacon gives, and the pyramid levels each needs (at 4: level II) */
export const BEACON_EFFECTS = ['speed', 'haste', 'resistance', 'jump_boost', 'strength', 'regeneration'] as const
export const BEACON_NEEDS = [1, 1, 2, 2, 3, 4]
/** what a beacon's pyramid is built of */
export const BEACON_BASE = ['iron_block', 'gold_block', 'diamond_block', 'jade_block', 'ruby_block', 'azurite_block', 'copper_block', 'tin_block', 'bronze_block']
/** what a trim can be made of, and its colour */
export const TRIM_MATERIALS: Record<string, string> = {
  iron_ingot: '#d8d8e0',
  gold_ingot: '#f2c84a',
  copper_ingot: '#d8774a',
  diamond: '#6ae8e0',
  jade: '#4ad880',
  ruby: '#e0304a',
  azurite: '#3a6ae8',
  sunquartz: '#f8e8b0'
}
const cap = (s: string) => s[0].toUpperCase() + s.slice(1)

export const DRIFT_BLOCKS: BlockData[] = [
  { id: B.driftstone, name: 'driftstone', faces: Array(6).fill('driftstone'), hardness: 3, tool: 'pickaxe', requires: 'wood' },
  { id: B.driftstone_bricks, name: 'driftstone_bricks', faces: Array(6).fill('driftstone_bricks'), hardness: 3, tool: 'pickaxe', requires: 'wood' },
  { id: B.starbloom, name: 'starbloom', faces: Array(6).fill('starbloom'), render: RENDER_CROSS, opaque: false, solid: false, lightOpacity: 0, light: 6, support: 'solid', hardness: 0.4, sound: 'leaf', loot: 'drop/starbloom', category: 'misc' },
  // heart crystals: on the spires of the Drift; they heal the Wyrm while they stand (they burst when broken)
  { id: B.heart_crystal, name: 'heart_crystal', faces: Array(6).fill('heart_crystal'), opaque: false, lightOpacity: 0, light: 15, hardness: 0.3, sound: 'glass', loot: null, item: false },
  { id: B.drift_gate, name: 'drift_gate', faces: Array(6).fill('drift_gate'), light: 11, hardness: 25, tool: 'pickaxe', requires: 'iron', category: 'misc' },
  { id: B.wyrm_egg, name: 'wyrm_egg', faces: Array(6).fill('wyrm_egg'), ...shaped, shape: { kind: 'egg' as const }, light: 3, hardness: 3, category: 'misc' },
  // star beacons: the effect they give (right-click: the next one), lit when their pyramid is built and the sky open above
  ...BEACON_EFFECTS.flatMap((fx, i) =>
    [0, 1].map(lit => ({
      id: B.star_beacon + i * 2 + lit,
      name: 'star_beacon',
      faces: ['star_beacon', 'star_beacon', lit ? `star_beacon_top_${fx}` : 'star_beacon_top', 'obsidian', 'star_beacon', 'star_beacon'],
      opaque: false,
      lightOpacity: 0,
      light: lit ? 15 : 10,
      hardness: 3,
      sound: 'glass' as const,
      toggle: B.star_beacon + ((i + 1) % BEACON_EFFECTS.length) * 2 + lit,
      item: i === 0 && lit === 0,
      category: 'misc' as const
    }))
  ),
  { id: B.tide_heart, name: 'tide_heart', faces: Array(6).fill('tide_heart'), ...shaped, shape: { kind: 'heart' as const }, light: 8, hardness: 3, sound: 'glass', category: 'misc' },
  { id: B.tide_heart + 1, name: 'tide_heart', faces: Array(6).fill('tide_heart_on'), ...shaped, shape: { kind: 'heart' as const, open: true }, light: 15, hardness: 3, sound: 'glass', item: false },
  { id: B.tidestone, name: 'tidestone', faces: Array(6).fill('tidestone'), hardness: 1.5, tool: 'pickaxe', requires: 'wood' },
  // archaeology: a brush uncovers what lies in them (they drop nothing when mined)
  { id: B.disturbed_sand, name: 'disturbed_sand', faces: Array(6).fill('disturbed_sand'), hardness: 0.25, tool: 'shovel', sound: 'sand', loot: null, item: false },
  { id: B.disturbed_gravel, name: 'disturbed_gravel', faces: Array(6).fill('disturbed_gravel'), hardness: 0.25, tool: 'shovel', sound: 'sand', loot: null, item: false },
  { id: B.relic_pot, name: 'relic_pot', faces: ['relic_pot_side', 'relic_pot_side', 'relic_pot_top', 'relic_pot_top', 'relic_pot_side', 'relic_pot_side'], ...shaped, shape: { kind: 'urn' as const }, hardness: 0.3, sound: 'stone', category: 'misc' },
  { id: B.husk_skull, name: 'husk_skull', faces: ['husk_skull_side', 'husk_skull_side', 'husk_skull_top', 'husk_skull_top', 'husk_skull_face', 'husk_skull_side'], ...shaped, shape: { kind: 'skull' as const }, solid: false, hardness: 1, sound: 'stone', category: 'misc' },
  { id: B.void_glass, name: 'void_glass', faces: Array(6).fill('void_glass'), opaque: false, lightOpacity: 0, cullSame: true, hardness: 0.3, sound: 'glass', loot: null }
]

export const DRIFT_ITEMS: ItemData[] = [
  { id: 'void_pearl', name: 'Void Pearl', category: 'misc', stack: 16 },
  { id: 'starfruit', name: 'Starfruit', category: 'food', food: { hunger: 4, saturation: 2.4 } },
  { id: 'glider_wings', name: 'Glider Wings', category: 'combat', stack: 1, durability: 432, armor: { slot: 'chest', points: 0, toughness: 0 } },
  { id: 'revenant_star', name: 'Revenant Star', category: 'misc', stack: 16 },
  { id: 'brush', name: 'Brush', category: 'tools', stack: 1, durability: 64 },
  ...TRIMS.map(t => ({ id: `shard_${t}`, name: `${cap(t)} Relic Shard`, category: 'misc' as const })),
  ...TRIMS.map(t => ({ id: `trim_${t}`, name: `${cap(t)} Trim Template`, category: 'misc' as const }))
]

/** what a brush finds */
const DIG = (extra: { item: string; chance: number }[]) => [
  { item: 'shard_wave', chance: 0.18, pool: 'find' },
  { item: 'shard_spire', chance: 0.18, pool: 'find' },
  { item: 'shard_ember', chance: 0.18, pool: 'find' },
  { item: 'shard_vine', chance: 0.18, pool: 'find' },
  ...extra.map(e => ({ ...e, pool: 'find' })),
  { item: 'gold_nugget', pool: 'find' }
]
export const DRIFT_LOOT: LootTable[] = [
  { id: 'drop/starbloom', entries: [{ item: 'starfruit', min: 1, max: 2 }] },
  { id: 'mobs/voidstalker', entries: [{ item: 'void_pearl', min: 0, max: 1 }] },
  { id: 'mobs/void_wyrm', entries: [] },
  { id: 'mobs/ashen_revenant', entries: [{ item: 'revenant_star' }] },
  {
    id: 'chests/drift_tower',
    entries: [
      { item: 'glider_wings', chance: 0.3 },
      { item: 'void_pearl', min: 1, max: 3 },
      { item: 'diamond', min: 0, max: 3, chance: 0.6 },
      { item: 'jade', min: 1, max: 4 },
      { item: 'gold_ingot', min: 2, max: 6 },
      { item: 'iron_ingot', min: 3, max: 8 },
      { item: 'book', chance: 0.5, enchant: 30 },
      { item: 'diamond_sword', chance: 0.15, enchant: 25 },
      { item: 'trim_spire', chance: 0.3 },
      { item: 'starfruit', min: 2, max: 6 }
    ]
  },
  { id: 'archaeology/sand', entries: DIG([{ item: 'trim_wave', chance: 0.12 }, { item: 'trim_ember', chance: 0.12 }, { item: 'jade', chance: 0.2 }, { item: 'gold_ingot', chance: 0.2 }]) },
  { id: 'archaeology/gravel', entries: DIG([{ item: 'trim_vine', chance: 0.12 }, { item: 'trim_spire', chance: 0.06 }, { item: 'coal', chance: 0.3 }, { item: 'iron_ingot', chance: 0.2 }]) }
]

export const DRIFT_MOBS: MobData[] = [
  // a tall shadow that walks the dark (and the Drift): left alone unless hit, then it blinks away and back
  { type: 30, xp: 5, name: 'Voidstalker', hostile: true, health: 40, speed: 3.6, width: 0.6, height: 2.9, attack: 7, undead: false, neutral: true, loot: 'mobs/voidstalker', ai: 'melee',
    spawn: { dark: true, weight: 2, biomes: ['plains', 'forest', 'desert', 'snowy', 'mountains', 'meadow', 'marsh', 'autumn_forest', 'redwood_grove', 'canyon', 'glacier', 'drift'] } },
  // the Void Wyrm: circles the spires of the Drift, dives at players, breathes void fire; heart crystals heal it
  { type: 31, xp: 0, name: 'Void Wyrm', hostile: true, health: 200, speed: 9, width: 6, height: 3, attack: 10, undead: false, fireproof: true, loot: 'mobs/void_wyrm', ai: 'wyrm',
    flight: { hover: 24, damage: 9, every: 6, volley: 1, big: true, range: 72 } },
  // the Ashen Revenant: three burnt heads over a broken body; it shoots withering bolts
  { type: 32, xp: 50, name: 'Ashen Revenant', hostile: true, health: 300, speed: 3.4, width: 1.4, height: 3.4, attack: 8, undead: true, burns: false, fireproof: true, loot: 'mobs/ashen_revenant', ai: 'flyer',
    flight: { hover: 4, damage: 8, every: 2.4, volley: 3, big: true, range: 28, fx: 'wither' } }
]

export const DRIFT_RECIPES: RecipeData[] = [
  { id: 'drift_gate', type: 'shaped', pattern: ['OPO', 'PGP', 'OPO'], key: { O: 'obsidian', P: 'void_pearl', G: 'glimmer_dust' }, result: { item: 'drift_gate' }, category: 'misc' },
  { id: 'driftstone_bricks', type: 'shaped', pattern: ['SS', 'SS'], key: { S: 'driftstone' }, result: { item: 'driftstone_bricks', count: 4 } },
  { id: 'void_glass', type: 'shaped', pattern: ['GGG', 'GPG', 'GGG'], key: { G: 'glass', P: 'void_pearl' }, result: { item: 'void_glass', count: 8 } },
  { id: 'star_beacon', type: 'shaped', pattern: ['GGG', 'GSG', 'OOO'], key: { G: 'glass', S: 'revenant_star', O: 'obsidian' }, result: { item: 'star_beacon' }, category: 'misc' },
  { id: 'tidestone', type: 'shaped', pattern: ['AC', 'CA'], key: { A: 'azurite', C: 'cobblestone' }, result: { item: 'tidestone', count: 4 } },
  { id: 'tide_heart', type: 'shaped', pattern: ['TAT', 'AWA', 'TAT'], key: { T: 'tidestone', A: 'azurite_block', W: 'wail_tear' }, result: { item: 'tide_heart' }, category: 'misc' },
  { id: 'brush', type: 'shaped', pattern: ['F', 'C', 'S'], key: { F: 'feather', C: 'copper_ingot', S: 'stick' }, result: { item: 'brush' }, category: 'tools' },
  { id: 'relic_pot', type: 'shaped', pattern: [' S ', 'S S', ' S '], key: { S: '#relic_shards' }, result: { item: 'relic_pot' }, category: 'misc' },
  ...TRIMS.map(t => ({ id: `trim_${t}_copy`, type: 'shaped' as const, pattern: ['DTD', 'DCD', 'DDD'], key: { D: 'diamond', T: `trim_${t}`, C: 'cobblestone' }, result: { item: `trim_${t}`, count: 2 }, category: 'misc' as const }))
]
