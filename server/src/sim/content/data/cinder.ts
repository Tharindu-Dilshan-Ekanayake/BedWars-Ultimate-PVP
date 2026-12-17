/**
 * Content phase 9: the Cinderlands (a realm of red rock, ash and fire under a stone sky, reached
 * through an Ember Gate) and brewing. Blocks of the realm, its plants and ores, cinder bricks, the
 * gate, the alembic (the brewing stand), the ingredients and what is made of them. Ids: content/ids.ts
 * (1847 on); cinder brick shapes are stone family 20 (data/building.ts). The realm itself:
 * sim/cinder.ts; brewing: sim/brewing.ts; potions: data/effects.ts.
 */
import { B, RENDER_CROP, RENDER_CROSS, RENDER_SHAPE } from '../ids.ts'
import { column, cube, storageRecipes } from '../templates.ts'
import type { BlockData, ItemData, LootTable, RecipeData } from '../types.ts'

const plant = { render: RENDER_CROSS, opaque: false, solid: false, lightOpacity: 0, hardness: 0 }

export const CINDER_BLOCKS: BlockData[] = [
  { id: B.cinderstone, name: 'cinderstone', faces: cube('cinderstone'), hardness: 0.4, tool: 'pickaxe', requires: 'wood', sound: 'stone' },
  { id: B.ember_sand, name: 'ember_sand', faces: cube('ember_sand'), hardness: 0.5, tool: 'shovel', sound: 'sand' },
  // smoulder block: glowing hot rock; standing on it burns (unless sneaking or fire-warded)
  { id: B.smoulder_block, name: 'smoulder_block', faces: cube('smoulder_block'), hardness: 0.5, tool: 'pickaxe', requires: 'wood', light: 3, sound: 'stone' },
  { id: B.glowcap, name: 'glowcap', faces: cube('glowcap'), hardness: 0.3, light: 15, loot: 'blocks/glowcap', sound: 'glass' },
  { id: B.sunquartz_ore, name: 'sunquartz_ore', faces: cube('sunquartz_ore'), hardness: 3, tool: 'pickaxe', requires: 'wood', loot: 'drop/sunquartz', sound: 'stone' },
  { id: B.ember_moss, name: 'ember_moss', faces: column('ember_moss_side', 'ember_moss_top', 'cinderstone'), hardness: 0.4, tool: 'pickaxe', requires: 'wood', loot: 'drop/cinderstone', sound: 'stone' },
  // charstalk: a giant fire fungus (a stem, a glowing cap)
  { id: B.charstalk_stem, name: 'charstalk_stem', faces: column('charstalk_stem', 'charstalk_stem_top', 'charstalk_stem_top'), hardness: 2, tool: 'axe', sound: 'wood', category: 'building' },
  { id: B.ember_cap, name: 'ember_cap', faces: cube('ember_cap'), hardness: 1, tool: 'axe', light: 8, sound: 'wood' },
  { id: B.charstalk_planks, name: 'charstalk_planks', faces: cube('charstalk_planks'), hardness: 2, tool: 'axe', sound: 'wood' },
  { id: B.ember_sprout, name: 'ember_sprout', faces: cube('ember_sprout'), ...plant, light: 4, support: 'solid', sound: 'grass', category: 'misc' },
  // firethorn: the brewing root, grows on ember sand in the dark
  ...[0, 1, 2, 3].map(stage => ({
    id: B.firethorn_0 + stage,
    name: 'firethorn',
    faces: cube(`firethorn_stage${stage}`),
    render: RENDER_CROP,
    opaque: false,
    solid: false,
    lightOpacity: 0,
    hardness: 0,
    loot: stage === 3 ? 'blocks/firethorn_ripe' : 'drop/firethorn',
    item: false,
    support: 'embersand' as const,
    ...(stage < 3 ? { grow: { kind: 'stage' as const, next: B.firethorn_0 + stage + 1, seconds: 70 } } : {}),
    sound: 'grass' as const
  })),
  { id: B.cinder_bricks, name: 'cinder_bricks', faces: cube('cinder_bricks'), hardness: 2, tool: 'pickaxe', requires: 'wood', sound: 'stone' },
  { id: B.sunquartz_block, name: 'sunquartz_block', faces: cube('sunquartz_block'), hardness: 0.8, tool: 'pickaxe', requires: 'wood', sound: 'stone' },
  // players' asks (2026-12): cinderinum, a black-orange gem deep in the rock (a diamond pickaxe or better)
  { id: B.cinderinum_ore, name: 'cinderinum_ore', faces: cube('cinderinum_ore'), hardness: 5, tool: 'pickaxe', requires: 'diamond', light: 4, loot: 'drop/cinderinum', sound: 'stone' },
  { id: B.cinderinum_block, name: 'cinderinum_block', faces: cube('cinderinum_block'), hardness: 6, tool: 'pickaxe', requires: 'diamond', light: 6, sound: 'stone' },
  // the Ember Gate: right-click to cross between the world and the Cinderlands (8 : 1)
  { id: B.ember_gate, name: 'ember_gate', faces: column('ember_gate', 'ember_gate_top', 'ember_gate_top'), hardness: 25, tool: 'pickaxe', requires: 'diamond', light: 11, sound: 'stone', category: 'misc' },
  // the alembic (brewing stand): idle, then bubbling while it brews
  ...[0, 1].map(on => ({
    id: B.alembic + on,
    name: 'alembic',
    faces: column('alembic_side', on ? 'alembic_top_on' : 'alembic_top', 'alembic_bottom'),
    render: RENDER_SHAPE,
    opaque: false,
    lightOpacity: 0,
    shape: { kind: 'alembic' as const },
    hardness: 0.5,
    tool: 'pickaxe' as const,
    light: on ? 6 : 1,
    sound: 'glass' as const,
    item: on === 0,
    category: 'misc' as const
  }))
]

const GILDED = (inner: string, out: string, gold = 'gold_nugget'): RecipeData => ({ id: out, type: 'shaped', pattern: ['GGG', 'GIG', 'GGG'], key: { G: gold, I: inner }, result: { item: out } })

export const CINDER_ITEMS: ItemData[] = [
  { id: 'wisp_rod', name: 'Wisp Rod', category: 'misc', fuel: 120 },
  { id: 'wisp_powder', name: 'Wisp Powder', category: 'misc' },
  { id: 'wail_tear', name: 'Wail Tear', category: 'misc' },
  { id: 'ember_gel', name: 'Ember Gel', category: 'misc' },
  { id: 'glowcap_dust', name: 'Glowcap Dust', category: 'misc' },
  { id: 'sunquartz', name: 'Sunquartz', category: 'misc' },
  { id: 'cinderinum', name: 'Cinderinum', category: 'misc' },
  { id: 'firethorn', name: 'Firethorn', category: 'misc', places: B.firethorn_0 },
  { id: 'cinder_brick', name: 'Cinder Brick', category: 'misc' },
  { id: 'glass_bottle', name: 'Glass Bottle', category: 'misc', stack: 16 },
  { id: 'water_bottle', name: 'Water Bottle', category: 'misc', stack: 1, use: 'drink', returns: 'glass_bottle' },
  { id: 'murky_draught', name: 'Murky Draught', category: 'misc', stack: 1, use: 'drink', returns: 'glass_bottle' },
  { id: 'soured_eye', name: 'Soured Eye', category: 'misc' },
  { id: 'gilded_melon', name: 'Gilded Melon', category: 'misc' },
  { id: 'gilded_carrot', name: 'Gilded Carrot', category: 'food', food: { hunger: 6, saturation: 14.4 } },
  { id: 'gilded_apple', name: 'Gilded Apple', category: 'food', food: { hunger: 4, saturation: 9.6 }, effects: [{ id: 'absorption', amp: 0, seconds: 120 }, { id: 'regeneration', amp: 1, seconds: 5 }] },
  { id: 'milk_bucket', name: 'Milk Bucket', category: 'misc', stack: 1, use: 'drink', returns: 'bucket' },
  // brewing state inside an alembic (never in a player's hands): fuel charges left, seconds of brewing left
  { id: 'alembic_charge', name: 'Alembic Charge', category: 'misc', hidden: true },
  { id: 'alembic_timer', name: 'Alembic Timer', category: 'misc', hidden: true }
]

export const CINDER_RECIPES: RecipeData[] = [
  { id: 'glass_bottle', type: 'shaped', pattern: ['G G', ' G '], key: { G: 'glass' }, result: { item: 'glass_bottle', count: 3 } },
  { id: 'wisp_powder', type: 'shapeless', ingredients: ['wisp_rod'], result: { item: 'wisp_powder', count: 2 } },
  { id: 'soured_eye', type: 'shapeless', ingredients: ['spider_eye', 'toadstool', 'sugar'], result: { item: 'soured_eye' } },
  GILDED('melon_slice', 'gilded_melon'),
  GILDED('carrot', 'gilded_carrot'),
  GILDED('apple', 'gilded_apple', 'gold_ingot'),
  { id: 'alembic', type: 'shaped', pattern: [' R ', 'G G', 'CCC'], key: { R: 'wisp_rod', G: 'glass', C: 'cinderstone' }, result: { item: 'alembic' }, category: 'misc' },
  { id: 'cinder_bricks', type: 'shaped', pattern: ['BB', 'BB'], key: { B: 'cinder_brick' }, result: { item: 'cinder_bricks' } },
  { id: 'charstalk_planks', type: 'shapeless', ingredients: ['charstalk_stem'], result: { item: 'charstalk_planks', count: 4 } },
  { id: 'sunquartz_block', type: 'shaped', pattern: ['QQ', 'QQ'], key: { Q: 'sunquartz' }, result: { item: 'sunquartz_block' } },
  ...storageRecipes('cinderinum', 'cinderinum_block'),
  { id: 'ember_gate', type: 'shaped', pattern: ['OGO', 'GRG', 'OGO'], key: { O: 'obsidian', G: 'glimmer_dust', R: 'ruby' }, result: { item: 'ember_gate' }, category: 'misc' },
  { id: 'cinder_brick_from_smelting', type: 'smelting', input: 'cinderstone', result: { item: 'cinder_brick' }, xp: 0.1 },
  { id: 'sunquartz_from_smelting', type: 'smelting', input: 'sunquartz_ore', result: { item: 'sunquartz' }, xp: 0.2 }
]

export const CINDER_LOOT: LootTable[] = [
  { id: 'blocks/glowcap', entries: [{ item: 'glowcap_dust', min: 2, max: 4 }] },
  { id: 'drop/sunquartz', entries: [{ item: 'sunquartz' }] },
  { id: 'drop/cinderinum', entries: [{ item: 'cinderinum' }] },
  { id: 'drop/cinderstone', entries: [{ item: 'cinderstone' }] },
  { id: 'drop/firethorn', entries: [{ item: 'firethorn' }] },
  { id: 'blocks/firethorn_ripe', entries: [{ item: 'firethorn', min: 2, max: 4 }] },
  { id: 'mobs/cinderwisp', entries: [{ item: 'wisp_rod', min: 0, max: 1 }] },
  { id: 'mobs/wailer', entries: [{ item: 'wail_tear', min: 0, max: 1 }, { item: 'gunpowder', min: 0, max: 2 }] },
  { id: 'mobs/ember_gloop', entries: [{ item: 'ember_gel', min: 0, max: 1 }] },
  { id: 'mobs/small_ember_gloop', entries: [{ item: 'ember_gel', chance: 0.25 }] },
  { id: 'mobs/ashen_husk', entries: [{ item: 'rotten_flesh', min: 0, max: 2 }, { item: 'gold_nugget', min: 0, max: 2 }, { item: 'husk_skull', chance: 0.04 }] },
  {
    id: 'chests/cinder_keep',
    entries: [
      { item: 'gold_ingot', min: 2, max: 6, chance: 0.7 },
      { item: 'firethorn', min: 3, max: 7, chance: 0.8 },
      { item: 'wisp_rod', min: 1, max: 2, chance: 0.4 },
      { item: 'obsidian', min: 2, max: 4, chance: 0.35 },
      { item: 'glimmer_dust', min: 2, max: 6, chance: 0.4 },
      { item: 'sunquartz', min: 2, max: 6, chance: 0.5 },
      { item: 'glass_bottle', min: 2, max: 4, chance: 0.4 },
      { item: 'gilded_apple', chance: 0.15 },
      { item: 'diamond', chance: 0.15 },
      { item: 'cinderinum', chance: 0.08 },
      { item: 'book', chance: 0.25, enchant: 26 },
      { item: 'potion_luck', chance: 0.1 }
    ]
  }
]
