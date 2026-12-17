/**
 * Templates: one description -> a whole family of blocks / items / recipes. New wood types, tool
 * tiers or storage blocks are one line of data each (content/data/*), never copied by hand.
 */
import { B, RENDER_SHAPE, RENDER_CROP, RENDER_CROSS } from './ids.ts'
import type { ArmorTierData, BlockData, Category, CropData, FlowerData, ItemData, LootTable, OreData, RecipeData, ToolTierData, ToolTypeData, WoodData } from './types.ts'

export const cube = (t: string) => [t, t, t, t, t, t]
export const column = (side: string, top: string, bottom = top) => [side, side, top, bottom, side, side]
/** furnace-like: front on one face (face index 0..5), rest side, top / bottom */
export const fronted = (front: string, side: string, top: string, frontFace: number, bottom = top) => {
  const f = [side, side, top, bottom, side, side]
  f[frontFace] = front
  return f
}
/** facing n / e / s / w -> the face index its front is on (-z, +x, +z, -x) */
export const FACING_FACE = [5, 0, 4, 1]
/** the face on the other side: +x <-> -x, +y <-> -y, +z <-> -z */
export const OPPOSITE_FACE = [1, 0, 3, 2, 5, 4]

// ------------------------------------------------------------ wood

/** average seconds a planted sapling takes to grow into a tree */
export const SAPLING_SECONDS = 240

/**
 * a wood type's seven blocks: log, stripped log, wood (bark on every face), stripped wood, leaves,
 * planks, sapling. An axe strips logs and wood; leaves drop saplings (and extras such as apples).
 */
export const woodBlocks = (w: WoodData): BlockData[] => [
  { id: w.log, name: `${w.id}_log`, faces: column(`${w.id}_log`, `${w.id}_log_top`), hardness: 2, tool: 'axe', sound: 'wood', strip: w.strippedLog },
  {
    id: w.leaves,
    name: `${w.id}_leaves`,
    faces: cube(`${w.id}_leaves`),
    opaque: false,
    cullSame: true,
    tint: w.leavesTint,
    lightOpacity: 1,
    hardness: 0.2,
    loot: `blocks/${w.id}_leaves`,
    sound: 'leaf'
  },
  { id: w.planks, name: `${w.id}_planks`, faces: cube(`${w.id}_planks`), hardness: 2, tool: 'axe', sound: 'wood' },
  { id: w.strippedLog, name: `stripped_${w.id}_log`, faces: column(`stripped_${w.id}_log`, `stripped_${w.id}_log_top`), hardness: 2, tool: 'axe', sound: 'wood' },
  { id: w.wood, name: `${w.id}_wood`, faces: cube(`${w.id}_log`), hardness: 2, tool: 'axe', sound: 'wood', strip: w.strippedWood },
  { id: w.strippedWood, name: `stripped_${w.id}_wood`, faces: cube(`stripped_${w.id}_log`), hardness: 2, tool: 'axe', sound: 'wood' },
  {
    id: w.sapling,
    name: `${w.id}_sapling`,
    faces: cube(`${w.id}_sapling`),
    render: RENDER_CROSS,
    opaque: false,
    solid: false,
    lightOpacity: 0,
    hardness: 0,
    support: 'soil',
    grow: { kind: 'tree', wood: w.id, seconds: SAPLING_SECONDS },
    sound: 'grass',
    category: 'misc'
  }
]
/** the four log-like blocks of a wood type (they all make planks) */
export const woodLogs = (w: WoodData) => [`${w.id}_log`, `${w.id}_wood`, `stripped_${w.id}_log`, `stripped_${w.id}_wood`]
export const woodFuel = (w: WoodData): Record<string, number> => ({
  ...Object.fromEntries(woodLogs(w).map(id => [id, 15])),
  [`${w.id}_planks`]: 15,
  [`${w.id}_sapling`]: 5
})
export const woodRecipes = (w: WoodData): RecipeData[] => [
  { id: `${w.id}_planks`, type: 'shapeless', ingredients: [`#${w.id}_logs`], result: { item: `${w.id}_planks`, count: 4 } },
  { id: `${w.id}_wood`, type: 'shaped', pattern: ['LL', 'LL'], key: { L: `${w.id}_log` }, result: { item: `${w.id}_wood`, count: 3 } },
  { id: `stripped_${w.id}_wood`, type: 'shaped', pattern: ['LL', 'LL'], key: { L: `stripped_${w.id}_log` }, result: { item: `stripped_${w.id}_wood`, count: 3 } }
]
export const woodSmelting = (w: WoodData): RecipeData[] => [
  { id: `charcoal_from_${w.id}_log`, type: 'smelting', input: `#${w.id}_logs`, result: { item: 'charcoal' }, category: 'misc' }
]
/** leaves: a sapling now and then (Java: 5 %), plus the wood type's extras */
export const SAPLING_CHANCE = 0.05
export const woodLoot = (w: WoodData): LootTable => ({
  id: `blocks/${w.id}_leaves`,
  entries: [{ item: `${w.id}_sapling`, chance: SAPLING_CHANCE }, ...(w.leafExtras ?? [])]
})

// ------------------------------------------------------------ ores

/** an ore in stone and in basalt (the deep layer: harder); the basalt one drops what the stone one does */
export const oreBlocks = (o: OreData): BlockData[] => [
  { id: o.stone, name: `${o.id}_ore`, faces: cube(`${o.id}_ore`), hardness: 3, tool: 'pickaxe', requires: o.requires, loot: o.loot, ...(o.light ? { light: o.light } : {}) },
  {
    id: o.basalt,
    name: `basalt_${o.id}_ore`,
    faces: cube(`basalt_${o.id}_ore`),
    hardness: 4.5,
    tool: 'pickaxe',
    requires: o.requires,
    loot: o.loot ?? `drop/${o.id}_ore`,
    ...(o.light ? { light: o.light } : {})
  }
]
/** the loot table a basalt ore needs when the stone ore drops itself */
export const oreLoot = (o: OreData): LootTable[] => (o.loot ? [] : [{ id: `drop/${o.id}_ore`, entries: [{ item: `${o.id}_ore` }] }])

// ------------------------------------------------------------ plants

/** a crop's growth stages: each grows into the next on farmland (needs light); ripe drops its harvest */
export const cropBlocks = (c: CropData): BlockData[] =>
  Array.from({ length: c.stages }, (_, stage) => ({
    id: c.base + stage,
    name: c.id,
    faces: cube(`${c.texture}${stage}`),
    render: RENDER_CROP,
    opaque: false,
    solid: false,
    lightOpacity: 0,
    hardness: 0,
    loot: stage === c.stages - 1 ? c.ripeLoot : c.unripeLoot,
    item: false,
    support: 'farmland' as const,
    ...(stage < c.stages - 1 ? { grow: { kind: 'stage' as const, next: c.base + stage + 1, seconds: c.seconds, farmland: true } } : {}),
    sound: 'grass' as const
  }))

/** a gourd stem: 4 stages on farmland; the ripe one grows its gourd on a free block beside it */
export const stemBlocks = (id: string, base: number, fruit: number, seeds: string): BlockData[] =>
  [0, 1, 2, 3].map(stage => ({
    id: base + stage,
    name: `${id}_stem`,
    faces: cube(`stem_stage${stage}`),
    render: RENDER_CROSS,
    opaque: false,
    solid: false,
    lightOpacity: 0,
    hardness: 0,
    loot: `drop/${seeds}`,
    item: false,
    support: 'farmland' as const,
    grow:
      stage < 3
        ? { kind: 'stage' as const, next: base + stage + 1, seconds: 50, farmland: true, meal: [1, 2] as [number, number] }
        : { kind: 'fruit' as const, fruit, seconds: 60 },
    sound: 'grass' as const
  }))

/** a berry bush: 4 stages on soil; stage 2 and 3 can be picked (right-click) and drop back to stage 1 */
export const bushBlocks = (id: string, base: number, berries: string): BlockData[] =>
  [0, 1, 2, 3].map(stage => ({
    id: base + stage,
    name: id,
    faces: cube(`${id}_stage${stage}`),
    render: RENDER_CROSS,
    opaque: false,
    solid: false,
    lightOpacity: 0,
    hardness: 0,
    loot: stage >= 2 ? `blocks/${id}_ripe` : `drop/${berries}`,
    item: false,
    support: 'soil' as const,
    ...(stage < 3 ? { grow: { kind: 'stage' as const, next: base + stage + 1, seconds: 70, meal: [1, 1] as [number, number] } } : {}),
    ...(stage >= 2 ? { harvest: { into: base + 1, loot: stage === 3 ? `blocks/${id}_ripe` : `blocks/${id}_some` } } : {}),
    sound: 'leaf' as const
  }))

/** flowers: break at once, stand on soil, drop themselves */
export const flowerBlocks = (flowers: FlowerData[]): BlockData[] =>
  flowers.map(f => ({
    id: f.block,
    name: f.id,
    // the sprite (icons, pots, LOW) and, as the unused bottom face, the colour swatches of the 3D flowers
    faces: column(f.id, f.id, 'flower_parts'),
    render: RENDER_CROSS,
    opaque: false,
    solid: false,
    lightOpacity: 0,
    hardness: 0,
    support: 'soil' as const,
    sound: 'grass' as const,
    category: 'misc' as const
  }))

// ------------------------------------------------------------ tools

export const toolId = (tier: ToolTierData, type: ToolTypeData) => `${tier.prefix}_${type.id}`
const titleCase = (id: string) =>
  id
    .split('_')
    .map(w => w[0].toUpperCase() + w.slice(1))
    .join(' ')

/** every tier x type: an item (stack 1) */
export const toolItems = (tiers: ToolTierData[], types: ToolTypeData[]): ItemData[] =>
  tiers.flatMap(tier =>
    types.map(type => ({
      id: toolId(tier, type),
      name: titleCase(toolId(tier, type)),
      category: type.category,
      stack: 1 as const,
      ...(tier.fuel ? { fuel: tier.fuel } : {})
    }))
  )

/** every tier x type: its crafting recipe (the type's pattern with the tier's material) */
export const toolRecipes = (tiers: ToolTierData[], types: ToolTypeData[]): RecipeData[] =>
  tiers.flatMap(tier =>
    types.map(type => ({
      id: toolId(tier, type),
      type: 'shaped' as const,
      pattern: type.pattern,
      key: { M: tier.material, S: 'stick' },
      result: { item: toolId(tier, type) }
    }))
  )

// ------------------------------------------------------------ armour

const PIECES = [
  { part: 'helmet', slot: 'head' as const, base: 11, pattern: ['MMM', 'M M'] },
  { part: 'chestplate', slot: 'chest' as const, base: 16, pattern: ['M M', 'MMM', 'MMM'] },
  { part: 'leggings', slot: 'legs' as const, base: 15, pattern: ['MMM', 'M M', 'M M'] },
  { part: 'boots', slot: 'feet' as const, base: 13, pattern: ['M M', 'M M'] }
]
/** four pieces per armour material, with their points, toughness and durability */
export const armorItems = (tiers: ArmorTierData[]): ItemData[] =>
  tiers.flatMap(t =>
    PIECES.map((p, i) => ({
      id: `${t.prefix}_${p.part}`,
      name: titleCase(`${t.prefix}_${p.part}`),
      category: 'combat' as const,
      stack: 1 as const,
      durability: p.base * t.durability,
      armor: { slot: p.slot, points: t.points[i], toughness: t.toughness }
    }))
  )
export const armorRecipes = (tiers: ArmorTierData[]): RecipeData[] =>
  tiers.flatMap(t => PIECES.map(p => ({ id: `${t.prefix}_${p.part}`, type: 'shaped' as const, pattern: p.pattern, key: { M: t.material }, result: { item: `${t.prefix}_${p.part}` } })))

// ------------------------------------------------------------ storage blocks (9 <-> 1)

export const storageRecipes = (item: string, block: string, category: Category = 'building'): RecipeData[] => [
  { id: block, type: 'shaped', pattern: ['MMM', 'MMM', 'MMM'], key: { M: item }, result: { item: block }, category },
  { id: `${item}_from_${block}`, type: 'shapeless', ingredients: [block], result: { item, count: 9 } }
]

// ------------------------------------------------------------ facing families

/** furnaces: one id per facing, lit variants glow (light 13); only the south one is the item */
export const furnaceBlocks = (): BlockData[] =>
  [0, 1, 2, 3].flatMap(f => [
    { id: B.furnace_n + f, name: 'furnace', faces: fronted('furnace_front', 'furnace_side', 'furnace_top', FACING_FACE[f]), hardness: 3.5, tool: 'pickaxe' as const, requires: 'wood' as const, item: f === 2, category: 'misc' as const },
    { id: B.lit_furnace_n + f, name: 'furnace', faces: fronted('furnace_front_on', 'furnace_side', 'furnace_top', FACING_FACE[f]), hardness: 3.5, tool: 'pickaxe' as const, requires: 'wood' as const, light: 13, item: false }
  ])

/**
 * Double chest tops per facing [left half, right half]: each half has no border on its inner edge
 * (towards the other half). The top texture's up is north; the viewer's right for facing n / e / s / w
 * is -x / -z / +x / +z.
 */
const CHEST_TOPS: [string, string][] = [
  ['chest_top_xn', 'chest_top_xp'],
  ['chest_top_zn', 'chest_top_zp'],
  ['chest_top_xp', 'chest_top_xn'],
  ['chest_top_zp', 'chest_top_zn']
]
/** chests (27 slots) per facing, then the double chest halves; the south single chest is the item */
export const chestBlocks = (): BlockData[] => [
  ...[0, 1, 2, 3].map(f => ({
    id: B.chest_n + f,
    name: 'chest',
    faces: fronted('chest_front', 'chest_side', 'chest_top', FACING_FACE[f]),
    hardness: 2.5,
    tool: 'axe' as const,
    item: f === 2,
    sound: 'wood' as const,
    category: 'misc' as const
  })),
  ...[0, 1, 2, 3].flatMap(f => {
    const [topL, topR] = CHEST_TOPS[f]
    return ([['l', topL], ['r', topR]] as const).map(([half, top]) => {
      const faces = ['chest_side', 'chest_side', top, top, 'chest_side', 'chest_side']
      faces[FACING_FACE[f]] = `chest_front_${half}`
      faces[OPPOSITE_FACE[FACING_FACE[f]]] = `chest_back_${half}`
      return { id: (half === 'l' ? B.chest_l_n : B.chest_r_n) + f, name: 'chest', faces, hardness: 2.5, tool: 'axe' as const, item: false, sound: 'wood' as const }
    })
  })
]

/*
 * A bed (the user, 2026-12-16, from a photo): a tall white head board, white sheets, two pillows and a
 * blanket in the bed's colour, an oak frame, and an oak foot board with corner posts, a top rail and two
 * dark bands. Two blocks: boxes in 1/16 for a bed whose head points north (the head half's board at
 * z 0, the foot half's board at z 16), turned by shape.facing; each box its own texture (boxTiles), all
 * textures other blocks use already. The mattress is as high as the old low-box bed (9/16) for walking
 * and jumping on it; the head board stops the player too.
 */
const BED_HEAD_BOXES = [
  0, 0, 0, 16, 16, 3, // head board
  0, 2, 3, 16, 5, 16, // frame
  1, 5, 3, 15, 9, 9, // sheet (the rest of the mattress lies under the blanket)
  0, 5, 8, 16, 10, 16, // blanket
  2, 9, 3, 7, 11, 7, // pillows
  9, 9, 3, 14, 11, 7
]
const BED_FOOT_BOXES = [
  0, 2, 0, 16, 5, 13, // frame
  0, 5, 0, 16, 10, 13, // blanket
  0, 0, 13, 16, 12, 15, // foot board
  0, 12, 12, 16, 13, 16, // its top rail
  0, 0, 13, 2, 13, 16, // corner posts
  14, 0, 13, 16, 13, 16,
  2, 2, 15, 14, 3, 16, // two dark bands across it
  2, 8, 15, 14, 9, 16
]
const BED_HEAD_COLLIDE = [0, 0, 0, 16, 9, 16, 0, 0, 0, 16, 16, 3]
const BED_FOOT_COLLIDE = [0, 0, 0, 16, 9, 16]
/** one half of a bed facing `facing` (the head the way the player looked), its blanket and pillows' textures */
export const bedHalf = (id: number, name: string, part: 'foot' | 'head', facing: number, blanket: string, pillow: string): BlockData => {
  const head = part === 'head'
  return {
    id,
    name,
    // (what break particles show: the blanket)
    faces: new Array(6).fill(blanket),
    render: RENDER_SHAPE,
    shape: { kind: 'boxes', facing },
    boxes: head ? BED_HEAD_BOXES : BED_FOOT_BOXES,
    collide: head ? BED_HEAD_COLLIDE : BED_FOOT_COLLIDE,
    boxTiles: head
      ? ['white_concrete', 'oak_planks', 'white_wool', blanket, pillow, pillow]
      : ['oak_planks', blanket, 'oak_planks', 'oak_planks', 'oak_planks', 'oak_planks', 'gray_concrete', 'gray_concrete'],
    opaque: false,
    lightOpacity: 0,
    hardness: 0.2,
    loot: null,
    item: false,
    sound: 'wood'
  }
}

/** the red bed: two blocks per facing; breaking either half drops one bed (session.ts) */
export const bedBlocks = (): BlockData[] =>
  [0, 1, 2, 3].flatMap(f => (['foot', 'head'] as const).map(part => bedHalf((part === 'foot' ? B.bed_foot_n : B.bed_head_n) + f, 'bed', part, f, 'red_wool', 'red_wool')))
