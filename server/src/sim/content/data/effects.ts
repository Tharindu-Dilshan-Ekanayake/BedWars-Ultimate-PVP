/**
 * Content phase 9: status effects and the potions brewed from them. Rules: sim/effects.ts (what each
 * effect does, timing) and sim/brewing.ts (the alembic). Potion items are generated from
 * POTION_TYPES by templates (content/potion-templates.ts): a drinkable and a splash one, each with
 * its long (glimmer dust) and strong (sulfur) form where the type has one.
 */
import type { EffectData, PotionType } from '../types.ts'

export const EFFECTS: EffectData[] = [
  { id: 'speed', name: 'Swiftness', color: '#6fc8f2' },
  { id: 'slowness', name: 'Sluggishness', color: '#56657a', bad: true },
  { id: 'haste', name: 'Haste', color: '#e2c84a' },
  { id: 'mining_fatigue', name: 'Weariness', color: '#5a4e26', bad: true },
  { id: 'strength', name: 'Might', color: '#c8342c' },
  { id: 'weakness', name: 'Frailty', color: '#4c534c', bad: true },
  { id: 'instant_health', name: 'Healing', color: '#f2405a', instant: true },
  { id: 'instant_damage', name: 'Harming', color: '#5a1418', bad: true, instant: true },
  { id: 'jump_boost', name: 'Leaping', color: '#3ee870' },
  { id: 'regeneration', name: 'Regeneration', color: '#d468b4' },
  { id: 'resistance', name: 'Toughness', color: '#8e5040' },
  { id: 'fire_resistance', name: 'Fire Ward', color: '#ec9a3c' },
  { id: 'water_breathing', name: 'Gills', color: '#3a64b4' },
  { id: 'invisibility', name: 'Invisibility', color: '#a4a8b8' },
  { id: 'night_vision', name: 'Night Sight', color: '#3434b8' },
  { id: 'poison', name: 'Poison', color: '#5c9c38', bad: true },
  { id: 'wither', name: 'Withering', color: '#3c302c', bad: true },
  { id: 'hunger', name: 'Hunger', color: '#64805c', bad: true },
  { id: 'absorption', name: 'Absorption', color: '#2e62b4' },
  { id: 'saturation', name: 'Saturation', color: '#f06048', instant: true },
  { id: 'levitation', name: 'Levitation', color: '#d8f8ff', bad: true },
  { id: 'slow_falling', name: 'Feather Fall', color: '#f4f2dc' },
  { id: 'darkness', name: 'Darkness', color: '#2a2622', bad: true },
  { id: 'luck', name: 'Luck', color: '#66c818' },
  // content phase 10: killing a raider captain (a raid comes to the next village); winning a raid (cheaper trades)
  { id: 'bad_omen', name: 'Ill Omen', color: '#0b6138', bad: true },
  { id: 'hero', name: 'Village Hero', color: '#44ff44' },
  // set alight (Ember, cinderwisp fire, smoulder blocks): not shown as an effect, the screen burns
  { id: 'burning', name: 'Burning', color: '#ff7a1a', bad: true, hidden: true }
]

/** reagents that change a potion's form */
export const LONG_REAGENT = 'glimmer_dust'
export const STRONG_REAGENT = 'sulfur'
export const SOUR_REAGENT = 'soured_eye'
export const SPLASH_REAGENT = 'gunpowder'
/** water bottle + this = the murky draught every brewed potion starts from */
export const BASE_REAGENT = 'firethorn'

export const POTION_TYPES: PotionType[] = [
  // brewed from the murky draught
  { id: 'swiftness', effect: 'speed', seconds: 180, long: 480, strong: 90, reagent: 'sugar' },
  { id: 'leaping', effect: 'jump_boost', seconds: 180, long: 480, strong: 90, reagent: 'gel' },
  { id: 'fire_ward', effect: 'fire_resistance', seconds: 180, long: 480, reagent: 'ember_gel' },
  { id: 'healing', effect: 'instant_health', seconds: 0, strong: 0, reagent: 'gilded_melon' },
  { id: 'poison', effect: 'poison', seconds: 45, long: 90, strong: 21, reagent: 'spider_eye' },
  { id: 'regeneration', effect: 'regeneration', seconds: 45, long: 90, strong: 22, reagent: 'wail_tear' },
  { id: 'might', effect: 'strength', seconds: 180, long: 480, strong: 90, reagent: 'wisp_powder' },
  { id: 'night_sight', effect: 'night_vision', seconds: 180, long: 480, reagent: 'gilded_carrot' },
  { id: 'gills', effect: 'water_breathing', seconds: 180, long: 480, reagent: 'reeds' },
  { id: 'feather_fall', effect: 'slow_falling', seconds: 90, long: 240, reagent: 'feather' },
  { id: 'toughness', effect: 'resistance', seconds: 60, long: 180, strong: 30, reagent: 'jade' },
  { id: 'haste', effect: 'haste', seconds: 180, long: 480, strong: 90, reagent: 'glowcap_dust' },
  // soured (soured eye) from another
  { id: 'sluggish', effect: 'slowness', seconds: 90, long: 240, strong: 20, strongAmp: 3, sour: ['swiftness', 'leaping'] },
  { id: 'harming', effect: 'instant_damage', seconds: 0, strong: 0, sour: ['healing', 'poison'] },
  { id: 'invisibility', effect: 'invisibility', seconds: 180, long: 480, sour: ['night_sight'] },
  { id: 'frailty', effect: 'weakness', seconds: 90, long: 240, sour: ['water'] },
  { id: 'weariness', effect: 'mining_fatigue', seconds: 90, long: 240, sour: ['haste'] },
  { id: 'withering', effect: 'wither', seconds: 30, long: 60, strong: 15, sour: ['regeneration'] },
  { id: 'levitation', effect: 'levitation', seconds: 8, long: 16, sour: ['feather_fall'] },
  // found in chests only
  { id: 'luck', effect: 'luck', seconds: 300, found: true }
]
