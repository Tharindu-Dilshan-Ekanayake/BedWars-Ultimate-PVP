/**
 * Every block. Mining values follow Java Edition (hardness, tool, required tier); drops are loot
 * tables (data/loot.ts; none given = the block drops itself, null = nothing). Families of variants
 * come from templates: wood types (data/woods.ts), ores in stone and basalt (data/ores.ts), crops,
 * stems, berry bushes and flowers (data/plants.ts), furnace / chest / bed facings.
 */
import {
  B,
  RENDER_CACTUS,
  RENDER_CROSS,
  RENDER_LIQUID,
  RENDER_NONE,
  RENDER_TORCH,
  TINT_GRASS,
  TINT_PLANT,
  TINT_WATER
} from '../ids.ts'
import { bedBlocks, bushBlocks, chestBlocks, column, cropBlocks, cube, flowerBlocks, furnaceBlocks, oreBlocks, stemBlocks, woodBlocks } from '../templates.ts'
import { colorBlocks, copperBlockAgeing, copperBlocks, stoneFamilyBlocks, woodShapeBlocks } from '../building-templates.ts'
import { RENDER_SHAPE } from '../ids.ts'
import type { BlockData } from '../types.ts'
import { ORES } from './ores.ts'
import { CROPS, FLOWERS } from './plants.ts'
import { WOODS } from './woods.ts'
import { WORKSHOP_BLOCKS } from './workshop.ts'
import { ENCHANTING_BLOCKS } from './enchanting.ts'
import { CINDER_BLOCKS } from './cinder.ts'
import { CIRCUIT_BLOCKS } from './circuits.ts'
import { DRIFT_BLOCKS } from './drift.ts'
import { DECOR_BLOCKS, MODERN_BLOCKS } from './decor.ts'
import { AUTUMN_BLOCKS } from './autumn.ts'
import { SKY_BLOCKS } from './skylands.ts'
import { CITY_BLOCKS } from './city.ts'
import { PAINT_BLOCKS } from './paint.ts'

const grassSides = ['grass_block_side', 'grass_block_side', 'grass_block_top', 'dirt', 'grass_block_side', 'grass_block_side']
const snowySides = ['grass_block_snow', 'grass_block_snow', 'snow', 'dirt', 'grass_block_snow', 'grass_block_snow']
/** a small plant drawn as two crossed planes */
const plant = { render: RENDER_CROSS, opaque: false, solid: false, lightOpacity: 0, hardness: 0 }

const BASE_BLOCKS: BlockData[] = [
  { id: B.air, name: 'air', faces: cube(''), render: RENDER_NONE, opaque: false, solid: false, hardness: -1, loot: null, replaceable: true, item: false, lightOpacity: 0 },
  { id: B.grass_block, name: 'grass_block', faces: grassSides, tint: TINT_GRASS, hardness: 0.6, tool: 'shovel', loot: 'drop/dirt', sound: 'grass' },
  { id: B.dirt, name: 'dirt', faces: cube('dirt'), hardness: 0.5, tool: 'shovel', sound: 'dirt' },
  { id: B.stone, name: 'stone', faces: cube('stone'), hardness: 1.5, tool: 'pickaxe', requires: 'wood', loot: 'drop/cobblestone' },
  { id: B.cobblestone, name: 'cobblestone', faces: cube('cobblestone'), hardness: 2, tool: 'pickaxe', requires: 'wood' },
  { id: B.bedrock, name: 'bedrock', faces: cube('bedrock'), hardness: -1, loot: null },
  { id: B.sand, name: 'sand', faces: cube('sand'), hardness: 0.5, tool: 'shovel', sound: 'sand' },
  // Java: gravel drops flint one time in ten
  { id: B.gravel, name: 'gravel', faces: cube('gravel'), hardness: 0.6, tool: 'shovel', loot: 'blocks/gravel', sound: 'sand' },
  { id: B.sandstone, name: 'sandstone', faces: column('sandstone', 'sandstone_top', 'sandstone_bottom'), hardness: 0.8, tool: 'pickaxe', requires: 'wood' },
  ...WOODS.flatMap(woodBlocks),
  ...ORES.flatMap(oreBlocks),
  // Java: glass drops nothing without silk touch
  { id: B.glass, name: 'glass', faces: cube('glass'), opaque: false, cullSame: true, hardness: 0.3, loot: null, sound: 'glass' },
  { id: B.quartz_block, name: 'quartz_block', faces: column('quartz_block_side', 'quartz_block_top'), hardness: 0.8, tool: 'pickaxe', requires: 'wood' },
  { id: B.diamond_block, name: 'diamond_block', faces: cube('diamond_block'), hardness: 5, tool: 'pickaxe', requires: 'iron' },
  { id: B.iron_block, name: 'iron_block', faces: cube('iron_block'), hardness: 5, tool: 'pickaxe', requires: 'stone' },
  { id: B.gold_block, name: 'gold_block', faces: cube('gold_block'), hardness: 3, tool: 'pickaxe', requires: 'iron' },
  { id: B.coal_block, name: 'coal_block', faces: cube('coal_block'), hardness: 5, tool: 'pickaxe', requires: 'wood' },
  {
    id: B.crafting_table,
    name: 'crafting_table',
    faces: ['crafting_table_side', 'crafting_table_side', 'crafting_table_top', 'oak_planks', 'crafting_table_front', 'crafting_table_front'],
    hardness: 2.5,
    tool: 'axe',
    sound: 'wood',
    category: 'misc'
  },
  ...furnaceBlocks(),
  ...chestBlocks(),
  { id: B.water, name: 'water', faces: cube('water'), render: RENDER_LIQUID, opaque: false, solid: false, cullSame: true, tint: TINT_WATER, lightOpacity: 2, hardness: -1, loot: null, liquid: 1, replaceable: true, item: false, sound: 'sand' },
  // flowing water (sim/water.ts): levels 1..7, then falling water; never an item, nothing to mine
  ...Array.from({ length: 8 }, (_, i) => ({ id: B.water_flow + i, name: 'flowing_water', faces: cube('water'), render: RENDER_LIQUID, opaque: false, solid: false, cullSame: true, tint: TINT_WATER, lightOpacity: 2, hardness: -1, loot: null, liquid: 1, replaceable: true, item: false, sound: 'sand' }) as BlockData),
  { id: B.lava, name: 'lava', faces: cube('lava'), render: RENDER_LIQUID, opaque: false, solid: false, cullSame: true, light: 15, lightOpacity: 0, hardness: -1, loot: null, liquid: 2, replaceable: true, item: false, sound: 'stone' },
  // flowing lava (sim/water.ts): levels 1..7, then falling lava; never an item
  ...Array.from({ length: 8 }, (_, i) => ({ id: B.lava_flow + i, name: 'flowing_lava', faces: cube('lava'), render: RENDER_LIQUID, opaque: false, solid: false, cullSame: true, light: 15, lightOpacity: 0, hardness: -1, loot: null, liquid: 2, replaceable: true, item: false, sound: 'stone' }) as BlockData),
  { id: B.snow_block, name: 'snow_block', faces: cube('snow'), hardness: 0.2, tool: 'shovel', sound: 'sand' },
  { id: B.snowy_grass, name: 'snowy_grass', faces: snowySides, hardness: 0.6, tool: 'shovel', loot: 'drop/dirt', item: false, sound: 'grass' },
  // cactus: on sand, a planted one grows to 3 blocks
  {
    id: B.cactus,
    name: 'cactus',
    faces: column('cactus_side', 'cactus_top', 'cactus_bottom'),
    render: RENDER_CACTUS,
    opaque: false,
    lightOpacity: 0,
    hardness: 0.4,
    support: 'sand',
    grow: { kind: 'tall', max: 3, seconds: 80 },
    sound: 'leaf'
  },
  { id: B.torch, name: 'torch', faces: cube('torch'), render: RENDER_TORCH, opaque: false, solid: false, light: 14, lightOpacity: 0, hardness: 0, support: 'solid', sound: 'wood', category: 'misc' },
  { id: B.stone_bricks, name: 'stone_bricks', faces: cube('stone_bricks'), hardness: 1.5, tool: 'pickaxe', requires: 'wood' },
  // copper ages when placed (building-templates.ts: four stages)
  { id: B.copper_block, name: 'copper_block', faces: cube('copper_block'), hardness: 3, tool: 'pickaxe', requires: 'stone', ...copperBlockAgeing },
  { id: B.ruby_block, name: 'ruby_block', faces: cube('ruby_block'), hardness: 5, tool: 'pickaxe', requires: 'iron' },
  ...bedBlocks(),
  { id: B.white_wool, name: 'white_wool', faces: cube('white_wool'), hardness: 0.8, sound: 'leaf' },
  // farming: farmland (dry / wet near water) drops dirt; plants and crops break at once
  { id: B.farmland, name: 'farmland', faces: column('dirt', 'farmland', 'dirt'), hardness: 0.6, tool: 'shovel', loot: 'drop/dirt', item: false, sound: 'dirt' },
  { id: B.farmland_wet, name: 'farmland', faces: column('dirt', 'farmland_moist', 'dirt'), hardness: 0.6, tool: 'shovel', loot: 'drop/dirt', item: false, sound: 'dirt' },
  { id: B.short_grass, name: 'short_grass', faces: cube('short_grass'), ...plant, tint: TINT_PLANT, loot: 'blocks/short_grass', replaceable: true, item: false, support: 'soil', sound: 'grass' },
  ...CROPS.flatMap(cropBlocks),

  // ---- content phase 2: rocks and ground
  { id: B.granite, name: 'granite', faces: cube('granite'), hardness: 1.5, tool: 'pickaxe', requires: 'wood' },
  { id: B.marble, name: 'marble', faces: cube('marble'), hardness: 1.5, tool: 'pickaxe', requires: 'wood' },
  { id: B.limestone, name: 'limestone', faces: cube('limestone'), hardness: 1.5, tool: 'pickaxe', requires: 'wood' },
  { id: B.basalt, name: 'basalt', faces: column('basalt', 'basalt_top'), hardness: 3, tool: 'pickaxe', requires: 'wood' },
  { id: B.clay, name: 'clay', faces: cube('clay'), hardness: 0.6, tool: 'shovel', loot: 'blocks/clay', sound: 'dirt' },
  { id: B.mud, name: 'mud', faces: cube('mud'), hardness: 0.5, tool: 'shovel', sound: 'dirt' },
  { id: B.red_sand, name: 'red_sand', faces: cube('red_sand'), hardness: 0.5, tool: 'shovel', sound: 'sand' },
  { id: B.moss_block, name: 'moss_block', faces: cube('moss_block'), hardness: 0.1, tool: 'hoe', sound: 'leaf' },
  // Thirsty Moss drinks up the poured water about it, never the sea's (sim/soak.ts), and becomes Soaked Moss
  { id: B.thirsty_moss, name: 'thirsty_moss', faces: cube('thirsty_moss'), hardness: 0.4, tool: 'hoe', sound: 'leaf' },
  { id: B.soaked_moss, name: 'soaked_moss', faces: cube('soaked_moss'), hardness: 0.4, tool: 'hoe', sound: 'dirt' },
  // ice melts into water when broken (nothing drops until enchanted tools arrive)
  { id: B.ice, name: 'ice', faces: cube('ice'), hardness: 0.5, tool: 'pickaxe', loot: null, breaksInto: B.water, sound: 'glass' },
  { id: B.packed_ice, name: 'packed_ice', faces: cube('packed_ice'), hardness: 0.5, tool: 'pickaxe', sound: 'glass' },
  { id: B.obsidian, name: 'obsidian', faces: cube('obsidian'), hardness: 50, tool: 'pickaxe', requires: 'diamond' },

  // ---- plants
  ...flowerBlocks(FLOWERS),
  // mushrooms: the sprite (icons, pots) and a cap top for their 3D model (client voxel/mesher.ts emitMushroom)
  // decoration (2026-12): ivy trails down from the underside of a block (and from more ivy); ferns grow on soil
  { id: B.ivy, name: 'ivy', faces: cube('ivy'), ...plant, support: 'ceiling', sound: 'grass', category: 'misc' },
  { id: B.fern, name: 'fern', faces: cube('fern'), ...plant, support: 'soil', sound: 'grass', category: 'misc' },
  { id: B.toadstool, name: 'toadstool', faces: column('toadstool', 'toadstool_cap', 'toadstool'), ...plant, support: 'solid', sound: 'grass', category: 'misc' },
  { id: B.button_mushroom, name: 'button_mushroom', faces: column('button_mushroom', 'button_mushroom_cap', 'button_mushroom'), ...plant, support: 'solid', sound: 'grass', category: 'misc' },
  { id: B.dry_shrub, name: 'dry_shrub', faces: cube('dry_shrub'), ...plant, loot: 'blocks/dry_shrub', replaceable: true, support: 'sand', sound: 'grass', category: 'misc' },
  ...bushBlocks('blueberry_bush', B.blueberry_bush_0, 'blueberries'),
  // reeds: beside water, a planted one grows to 3 blocks
  { id: B.reeds, name: 'reeds', faces: cube('reeds'), ...plant, support: 'reeds', grow: { kind: 'tall', max: 3, seconds: 60 }, sound: 'grass', category: 'misc' },
  { id: B.pumpkin, name: 'pumpkin', faces: column('pumpkin_side', 'pumpkin_top'), hardness: 1, tool: 'axe', sound: 'wood', category: 'food' },
  { id: B.melon, name: 'melon', faces: column('melon_side', 'melon_top'), hardness: 1, tool: 'axe', loot: 'blocks/melon', sound: 'wood', category: 'food' },
  ...stemBlocks('pumpkin', B.pumpkin_stem_0, B.pumpkin, 'pumpkin_seeds'),
  ...stemBlocks('melon', B.melon_stem_0, B.melon, 'melon_seeds'),
  // wild vegetables: where the first carrots and potatoes come from
  { id: B.wild_carrots, name: 'wild_carrots', faces: cube('carrots_stage3'), ...plant, loot: 'blocks/wild_carrots', item: false, support: 'soil', sound: 'grass' },
  { id: B.wild_potatoes, name: 'wild_potatoes', faces: cube('potatoes_stage3'), ...plant, loot: 'blocks/wild_potatoes', item: false, support: 'soil', sound: 'grass' },

  // ---- content phase 3: base blocks of the building families
  { id: B.smooth_stone, name: 'smooth_stone', faces: cube('smooth_stone'), hardness: 2, tool: 'pickaxe', requires: 'wood' },
  { id: B.mossy_cobblestone, name: 'mossy_cobblestone', faces: cube('mossy_cobblestone'), hardness: 2, tool: 'pickaxe', requires: 'wood' },
  { id: B.mossy_stone_bricks, name: 'mossy_stone_bricks', faces: cube('mossy_stone_bricks'), hardness: 1.5, tool: 'pickaxe', requires: 'wood' },
  { id: B.cracked_stone_bricks, name: 'cracked_stone_bricks', faces: cube('cracked_stone_bricks'), hardness: 1.5, tool: 'pickaxe', requires: 'wood' },
  { id: B.chiseled_stone_bricks, name: 'chiseled_stone_bricks', faces: cube('chiseled_stone_bricks'), hardness: 1.5, tool: 'pickaxe', requires: 'wood' },
  { id: B.polished_granite, name: 'polished_granite', faces: cube('polished_granite'), hardness: 1.5, tool: 'pickaxe', requires: 'wood' },
  { id: B.polished_marble, name: 'polished_marble', faces: cube('polished_marble'), hardness: 1.5, tool: 'pickaxe', requires: 'wood' },
  { id: B.polished_limestone, name: 'polished_limestone', faces: cube('polished_limestone'), hardness: 1.5, tool: 'pickaxe', requires: 'wood' },
  { id: B.polished_basalt, name: 'polished_basalt', faces: column('polished_basalt', 'polished_basalt_top'), hardness: 3, tool: 'pickaxe', requires: 'wood' },
  { id: B.basalt_bricks, name: 'basalt_bricks', faces: cube('basalt_bricks'), hardness: 3, tool: 'pickaxe', requires: 'wood' },
  { id: B.red_sandstone, name: 'red_sandstone', faces: column('red_sandstone', 'red_sandstone_top', 'red_sandstone_bottom'), hardness: 0.8, tool: 'pickaxe', requires: 'wood' },
  { id: B.smooth_sandstone, name: 'smooth_sandstone', faces: cube('sandstone_top'), hardness: 2, tool: 'pickaxe', requires: 'wood' },
  { id: B.bricks, name: 'bricks', faces: cube('bricks'), hardness: 2, tool: 'pickaxe', requires: 'wood' },
  { id: B.packed_mud, name: 'packed_mud', faces: cube('packed_mud'), hardness: 1, tool: 'pickaxe', sound: 'dirt' },
  { id: B.mud_bricks, name: 'mud_bricks', faces: cube('mud_bricks'), hardness: 1.5, tool: 'pickaxe', requires: 'wood' },
  { id: B.terracotta, name: 'terracotta', faces: cube('terracotta'), hardness: 1.25, tool: 'pickaxe', requires: 'wood' },
  { id: B.glass_pane, name: 'glass_pane', faces: cube('glass'), render: RENDER_SHAPE, opaque: false, lightOpacity: 0, shape: { kind: 'pane' }, hardness: 0.3, loot: null, sound: 'glass' },
  { id: B.stonecutter, name: 'stonecutter', faces: column('stonecutter_side', 'stonecutter_top', 'stonecutter_bottom'), hardness: 3.5, tool: 'pickaxe', requires: 'wood', category: 'misc' },
  // ---- content phase 4
  { id: B.bronze_block, name: 'bronze_block', faces: cube('bronze_block'), hardness: 5, tool: 'pickaxe', requires: 'stone' },

  { id: B.unloaded, name: 'unloaded', faces: cube(''), render: RENDER_NONE, opaque: false, solid: true, hardness: -1, loot: null, item: false, lightOpacity: 0 }
]

const BY_NAME = new Map([...BASE_BLOCKS, ...CINDER_BLOCKS, ...MODERN_BLOCKS].map(b => [b.name, b]))
export const BLOCKS: BlockData[] = [
  ...BASE_BLOCKS,
  // building families (fixed id ranges from 256: building-templates.ts)
  ...stoneFamilyBlocks(BY_NAME),
  ...WOODS.flatMap((w, slot) => woodShapeBlocks(w, slot, BY_NAME.get(`${w.id}_planks`)!)),
  ...colorBlocks(),
  ...copperBlocks(),
  // content phase 5: workstations, storage, lighting, decoration (data/workshop.ts)
  ...WORKSHOP_BLOCKS,
  ...ENCHANTING_BLOCKS,
  ...CINDER_BLOCKS,
  // content phase 11: circuits, pistons, machines, rails (data/circuits.ts)
  ...CIRCUIT_BLOCKS,
  // content phase 12: the Drift, beacons, tide hearts, archaeology (data/drift.ts)
  ...DRIFT_BLOCKS,
  ...DECOR_BLOCKS,
  ...MODERN_BLOCKS,
  // players' asks (2026-12): autumn crowns, the Skylands (data/autumn.ts, data/skylands.ts)
  ...AUTUMN_BLOCKS,
  ...SKY_BLOCKS,
  // the modern world (2026-12-16): roads, city things, a home's things, parks, cars (data/city.ts)
  ...CITY_BLOCKS,
  ...PAINT_BLOCKS,
  // BedWars TNT: breaks at a touch (picking a lit one up puts it out); only a match lights it (rooms/bedwars.ts)
  { id: B.tnt, name: 'tnt', label: 'TNT', faces: column('tnt_side', 'tnt_top', 'tnt_bottom'), hardness: 0, sound: 'grass', category: 'misc' }
]
