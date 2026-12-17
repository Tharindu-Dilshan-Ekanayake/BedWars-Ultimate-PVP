/**
 * Mobs; `type` is the number sent in the network state (sim/mobs.ts). Stats follow Java where a
 * creature has a Java cousin; the boomer (a swollen puffball that bursts), the deer, the gloop (a
 * jelly cube that splits in two) and the frost skeleton are this game's own.
 */
import type { MobData } from '../types.ts'
import { TOWNSFOLK_MOBS } from './townsfolk.ts'
import { CIRCUIT_MOBS } from './circuits.ts'
import { DRIFT_MOBS } from './drift.ts'

const MEATS = ['beef', 'cooked_beef', 'porkchop', 'cooked_porkchop', 'mutton', 'cooked_mutton', 'raw_chicken', 'cooked_chicken', 'venison', 'cooked_venison', 'rotten_flesh']
const SEEDS = ['wheat_seeds', 'beetroot_seeds', 'melon_seeds', 'pumpkin_seeds']

export const MOBS: MobData[] = [
  // ---- monsters
  { type: 0, name: 'Zombie', hostile: true, health: 20, speed: 3, width: 0.6, height: 1.95, attack: 3, undead: true, loot: 'mobs/zombie', ai: 'melee',
    spawn: { dark: true, weight: 40, biomes: ['ocean', 'beach', 'plains', 'forest', 'snowy', 'mountains', 'peaks', 'meadow', 'marsh', 'autumn_forest', 'redwood_grove', 'glacier'] } },
  { type: 1, name: 'Skeleton', hostile: true, health: 20, speed: 3.2, width: 0.6, height: 1.99, attack: 2, undead: true, loot: 'mobs/skeleton', ai: 'archer',
    spawn: { dark: true, weight: 30, biomes: ['ocean', 'beach', 'plains', 'forest', 'desert', 'mountains', 'meadow', 'marsh', 'autumn_forest', 'redwood_grove', 'canyon'] } },
  { type: 2, name: 'Boomer', hostile: true, health: 20, speed: 3.3, width: 0.7, height: 1.6, attack: 0, undead: false, loot: 'mobs/boomer', ai: 'boomer',
    spawn: { dark: true, weight: 18 } },
  { type: 9, name: 'Spider', hostile: true, health: 16, speed: 3.6, width: 1.3, height: 0.9, attack: 2, undead: false, loot: 'mobs/spider', ai: 'spider',
    spawn: { dark: true, weight: 25 } },
  { type: 10, xp: 4, name: 'Gloop', hostile: true, health: 16, speed: 2.6, width: 1.5, height: 1.5, attack: 3, undead: false, loot: 'mobs/gloop', ai: 'gloop',
    splits: { type: 11, count: 2 }, spawn: { dark: true, weight: 14, underground: true, surface: ['marsh'] } },
  { type: 11, xp: 1, name: 'Small Gloop', hostile: true, health: 4, speed: 2.8, width: 0.6, height: 0.6, attack: 1, undead: false, loot: 'mobs/small_gloop', ai: 'gloop' },
  { type: 12, name: 'Mummy', hostile: true, health: 20, speed: 2.9, width: 0.6, height: 1.95, attack: 3, undead: true, burns: false, loot: 'mobs/mummy', ai: 'melee',
    spawn: { dark: true, weight: 60, biomes: ['desert', 'canyon'] } },
  { type: 13, name: 'Frost Skeleton', hostile: true, health: 20, speed: 3.2, width: 0.6, height: 1.99, attack: 2, undead: true, loot: 'mobs/frost_skeleton', ai: 'archer',
    spawn: { dark: true, weight: 45, biomes: ['snowy', 'peaks', 'glacier'] } },
  // ---- content phase 9: the Cinderlands (fireproof; they never burn)
  // cinderwisp: a hovering fire spirit; volleys of three fireballs; drops wisp rods
  { type: 14, xp: 10, name: 'Cinderwisp', hostile: true, health: 20, speed: 2.6, width: 0.7, height: 1.7, attack: 0, undead: false, fireproof: true, loot: 'mobs/cinderwisp', ai: 'flyer',
    flight: { hover: 2.5, damage: 5, every: 4, volley: 3, range: 16 },
    spawn: { dark: true, weight: 22, biomes: ['cinder_wastes', 'charwood'], group: [1, 2] } },
  // wailer: a huge drifting jelly high in the caverns; one big fireball that bursts; its wail darkens the eyes
  { type: 15, xp: 5, name: 'Wailer', hostile: true, health: 10, speed: 2.2, width: 2.6, height: 2.6, attack: 0, undead: false, fireproof: true, loot: 'mobs/wailer', ai: 'flyer',
    flight: { hover: 7, damage: 9, every: 5, volley: 1, big: true, range: 28 },
    spawn: { dark: true, weight: 10, biomes: ['cinder_wastes', 'ash_dunes'] } },
  // ember gloop: a hot jelly cube (it splits; its touch burns)
  { type: 16, xp: 4, name: 'Ember Gloop', hostile: true, health: 16, speed: 2.6, width: 1.5, height: 1.5, attack: 4, undead: false, fireproof: true, loot: 'mobs/ember_gloop', ai: 'gloop',
    splits: { type: 17, count: 2 }, inflicts: { id: 'burning', seconds: 3 },
    spawn: { dark: true, weight: 22, biomes: ['ash_dunes', 'cinder_wastes'] } },
  { type: 17, xp: 1, name: 'Small Ember Gloop', hostile: true, health: 4, speed: 2.8, width: 0.6, height: 0.6, attack: 2, undead: false, fireproof: true, loot: 'mobs/small_ember_gloop', ai: 'gloop',
    inflicts: { id: 'burning', seconds: 2 } },
  // ashen husk: a shambling burnt figure; leaves players alone until one hits a husk (then the pack comes); its touch starves
  { type: 18, name: 'Ashen Husk', hostile: true, health: 20, speed: 2.8, width: 0.6, height: 1.95, attack: 4, undead: true, burns: false, fireproof: true, neutral: true, loot: 'mobs/ashen_husk', ai: 'melee',
    inflicts: { id: 'hunger', seconds: 8 },
    spawn: { dark: true, weight: 40, biomes: ['cinder_wastes', 'charwood', 'ash_dunes'], group: [2, 4] } },
  // ---- animals
  { type: 3, name: 'Cow', hostile: false, health: 10, speed: 2, width: 0.9, height: 1.4, attack: 0, undead: false, loot: 'mobs/cow', ai: 'passive', breed: ['wheat'],
    spawn: { dark: false, weight: 10, ground: ['grass_block'], biomes: ['plains', 'forest', 'mountains', 'meadow', 'autumn_forest'], group: [2, 4] } },
  { type: 4, name: 'Pig', hostile: false, health: 10, speed: 2.2, width: 0.9, height: 0.9, attack: 0, undead: false, loot: 'mobs/pig', ai: 'passive', breed: ['carrot', 'potato', 'beetroot'],
    spawn: { dark: false, weight: 10, ground: ['grass_block'], biomes: ['plains', 'forest', 'meadow', 'marsh', 'autumn_forest'], group: [2, 3] } },
  { type: 5, name: 'Sheep', hostile: false, health: 8, speed: 2.2, width: 0.9, height: 1.3, attack: 0, undead: false, loot: 'mobs/sheep', ai: 'passive', breed: ['wheat'],
    shear: { item: 'white_wool', min: 1, max: 3, regrow: 120 },
    spawn: { dark: false, weight: 12, ground: ['grass_block'], biomes: ['plains', 'forest', 'mountains', 'meadow'], group: [2, 4] } },
  { type: 6, xp: 1, name: 'Chicken', hostile: false, health: 4, speed: 2, width: 0.4, height: 0.7, attack: 0, undead: false, loot: 'mobs/chicken', ai: 'passive', breed: SEEDS,
    lays: { item: 'egg', seconds: 420 }, spawn: { dark: false, weight: 10, ground: ['grass_block'], biomes: ['plains', 'forest', 'meadow', 'marsh'], group: [2, 4] } },
  { type: 7, name: 'Deer', hostile: false, health: 10, speed: 3.4, width: 0.8, height: 1.5, attack: 0, undead: false, loot: 'mobs/deer', ai: 'passive', breed: ['apple', 'blueberries'],
    spawn: { dark: false, weight: 8, ground: ['grass_block', 'snowy_grass', 'moss_block'], biomes: ['forest', 'snowy', 'mountains', 'autumn_forest', 'redwood_grove'], group: [2, 3] } },
  { type: 8, name: 'Wolf', hostile: false, health: 8, speed: 3.6, width: 0.6, height: 0.85, attack: 4, undead: false, loot: 'mobs/wolf', ai: 'wolf', breed: MEATS,
    tame: { item: 'bone', chance: 1 / 3 }, spawn: { dark: false, weight: 4, ground: ['grass_block', 'snowy_grass', 'moss_block', 'snow_block'], biomes: ['forest', 'snowy', 'redwood_grove', 'glacier'], group: [2, 4] } },
  // cat: shy, slips about the grass (a player holding raw chicken draws one closer); raw chicken tames one (by
  // chance); a tamed one follows its owner or sits, and boomers will not come near it
  { type: 34, name: 'Cat', hostile: false, health: 10, speed: 3.2, width: 0.5, height: 0.7, attack: 0, undead: false, loot: 'mobs/cat', ai: 'cat', breed: ['raw_chicken', 'cooked_chicken'],
    tame: { item: 'raw_chicken', chance: 1 / 3 }, spawn: { dark: false, weight: 3, ground: ['grass_block'], biomes: ['plains', 'forest', 'meadow'], group: [1, 2] } },
  // horse: herds on open grass in eight coats; apples tame one (by chance), a saddle on a tamed one and it is ridden
  { type: 33, name: 'Horse', hostile: false, health: 22, speed: 2.6, width: 1.3, height: 1.6, attack: 0, undead: false, loot: 'mobs/horse', ai: 'passive', breed: ['wheat', 'sugar', 'gilded_apple'],
    tame: { item: 'apple', chance: 1 / 3 }, spawn: { dark: false, weight: 6, ground: ['grass_block'], biomes: ['plains', 'meadow'], group: [2, 5] } },
  // content phase 10: townsfolk, raiders, the peddler
  ...TOWNSFOLK_MOBS,
  // content phase 11: carts
  ...CIRCUIT_MOBS,
  // content phase 12: the voidstalker, the Void Wyrm, the Ashen Revenant
  ...DRIFT_MOBS
]
