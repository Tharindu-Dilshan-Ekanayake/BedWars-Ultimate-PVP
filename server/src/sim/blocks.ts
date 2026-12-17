/**
 * Block system shared by the server, the browser and the mesher worker: lookup tables, mining rules
 * and block state helpers, built from the content registry (content/: blocks, loot tables, tool
 * tiers). Ids are stored in Uint16Array chunks (0 = air). Mining values follow Java Edition.
 */
import { BLOCK_DATA, ITEM_REGISTRY, RENDER_CUBE, RENDER_NONE, TINT_NONE, LOOT_REGISTRY, TOOL_TIERS as TIER_DATA, TOOL_TYPES, WOODS, ORES, rollLoot } from './content/index.ts'
import type { GrowRule, SoundGroup, SupportRule, ToolTier, ToolType } from './content/index.ts'
import { B, BLOCK_LIMIT } from './content/ids.ts'
import { CONNECTS_FULL, SOLID_FOR_WIRE, DIRS, KIND_CODE, SHAPE_KIND, SHAPE_LEVEL } from './shapes.ts'
import { POTTABLE } from './content/data/workshop.ts'
import type { FurnaceKind } from './furnace.ts'

export {
  B,
  BLOCK_LIMIT,
  RENDER_NONE,
  RENDER_CUBE,
  RENDER_LIQUID,
  RENDER_TORCH,
  RENDER_CACTUS,
  RENDER_CROSS,
  RENDER_CROP,
  RENDER_LOW,
  RENDER_SHAPE,
  TINT_NONE,
  TINT_GRASS,
  TINT_FOLIAGE,
  TINT_BIRCH,
  TINT_SPRUCE,
  TINT_WATER,
  TINT_PLANT
} from './content/ids.ts'
export type { ToolType, ToolTier, SoundGroup } from './content/types.ts'
export type Drop = { id: string; count: number; chance?: number }

export type BlockDef = {
  id: number
  /** item id it drops / is placed from */
  name: string
  /** texture per face: +x, -x, +y, -y, +z, -z */
  faces: string[]
  render: number
  /** full cube that hides neighbour faces and blocks light */
  opaque: boolean
  /** has collision */
  solid: boolean
  /** hide faces between two blocks of this kind (glass, leaves, liquids) */
  cullSame: boolean
  tint: number
  /** emitted block light 0..15 */
  light: number
  /** how much light it absorbs (15 = all) */
  lightOpacity: number
  /** -1 = unbreakable, 0 = instant */
  hardness: number
  tool?: ToolType
  requires?: ToolTier
  /** what it drops (from its loot table; rolled by blockDrops) */
  drops: Drop[]
  liquid: 0 | 1 | 2
  /** placing a block into this cell overwrites it */
  replaceable: boolean
  sound: SoundGroup
  /** blocks the player can hold as an item */
  item: boolean
  /** RENDER_LOW: height in 1/16 block (also the collision height) */
  height?: number
}

/** every block with its defaults filled in, by id */
export const BLOCK_DEFS: BlockDef[] = []
for (const b of BLOCK_DATA) {
  if (!b) continue
  const drops: Drop[] =
    b.loot === undefined
      ? [{ id: b.name, count: 1 }]
      : b.loot === null
        ? []
        : (LOOT_REGISTRY.get(b.loot)?.entries ?? []).map(e => ({ id: e.item, count: e.min ?? 1, ...(e.chance !== undefined ? { chance: e.chance } : {}) }))
  BLOCK_DEFS[b.id] = {
    id: b.id,
    name: b.name,
    faces: b.faces,
    render: b.render ?? RENDER_CUBE,
    opaque: b.opaque ?? true,
    solid: b.solid ?? true,
    cullSame: b.cullSame ?? false,
    tint: b.tint ?? TINT_NONE,
    light: b.light ?? 0,
    lightOpacity: b.lightOpacity ?? ((b.opaque ?? true) ? 15 : 0),
    hardness: b.hardness ?? 1,
    tool: b.tool,
    requires: b.requires,
    drops,
    liquid: b.liquid ?? 0,
    replaceable: b.replaceable ?? false,
    sound: b.sound ?? 'stone',
    item: b.item ?? true,
    height: b.height
  }
}
void RENDER_NONE

// ------------------------------------------------------------ lookup tables

export const OPAQUE = new Uint8Array(BLOCK_LIMIT)
export const SOLID = new Uint8Array(BLOCK_LIMIT)
export const RENDER = new Uint8Array(BLOCK_LIMIT)
export const CULL_SAME = new Uint8Array(BLOCK_LIMIT)
export const TINT = new Uint8Array(BLOCK_LIMIT)
export const LIGHT_EMIT = new Uint8Array(BLOCK_LIMIT)
export const LIGHT_OPACITY = new Uint8Array(BLOCK_LIMIT)
export const LIQUID = new Uint8Array(BLOCK_LIMIT)
export const REPLACEABLE = new Uint8Array(BLOCK_LIMIT)
/** blocks the crosshair can select (not air, liquids or unloaded) */
export const TARGETABLE = new Uint8Array(BLOCK_LIMIT)
/** RENDER_LOW height in 1/16 (16 = full) */
export const LOW_HEIGHT = new Uint8Array(BLOCK_LIMIT).fill(16)
/** top of the collision box for solid blocks (1 = full block, beds 9/16) */
export const COLLIDE_TOP = new Float32Array(BLOCK_LIMIT).fill(1)

/** texture names in atlas order; FACE_TILES[id * 6 + face] = tile index */
export const TEXTURE_NAMES: string[] = []
/** a texture's tile, made the first time it is asked for (a map: thousands of blocks, a thousand textures) */
const TEXTURE_TILE = new Map<string, number>()
const tileOf = (t: string) => {
  let i = TEXTURE_TILE.get(t)
  if (i === undefined) {
    i = TEXTURE_NAMES.length
    TEXTURE_NAMES.push(t)
    TEXTURE_TILE.set(t, i)
  }
  return i
}
export const FACE_TILES = new Int16Array(BLOCK_LIMIT * 6).fill(-1)
/** shapes with crossed planes inside (a pot's plant, a campfire's flames): tile index (-1 none), inset, y0, y1 */
export const CROSS_TILE = new Int16Array(BLOCK_LIMIT).fill(-1)
export const CROSS_BOX = new Uint8Array(BLOCK_LIMIT * 3)

for (const d of BLOCK_DEFS) {
  if (!d) continue
  OPAQUE[d.id] = d.opaque ? 1 : 0
  SOLID[d.id] = d.solid ? 1 : 0
  RENDER[d.id] = d.render
  CULL_SAME[d.id] = d.cullSame ? 1 : 0
  TINT[d.id] = d.tint
  LIGHT_EMIT[d.id] = d.light
  LIGHT_OPACITY[d.id] = d.lightOpacity
  LIQUID[d.id] = d.liquid
  REPLACEABLE[d.id] = d.replaceable ? 1 : 0
  TARGETABLE[d.id] = d.render !== RENDER_NONE && d.liquid === 0 ? 1 : 0
  if (d.height) {
    LOW_HEIGHT[d.id] = d.height
    COLLIDE_TOP[d.id] = d.height / 16
  }
  for (let f = 0; f < 6; f++) {
    const t = d.faces[f]
    if (!t) continue
    FACE_TILES[d.id * 6 + f] = tileOf(t)
  }
}

/** blocks drawn with a texture per box (BlockData.boxTiles: beds): each box's tile, in the order of their boxes */
export const BOX_TILES: (Int16Array | undefined)[] = []
for (const b of BLOCK_DATA) if (b?.boxTiles) BOX_TILES[b.id] = Int16Array.from(b.boxTiles, tileOf)

for (const b of BLOCK_DATA) {
  if (!b?.cross) continue
  CROSS_TILE[b.id] = tileOf(b.cross.texture)
  CROSS_BOX[b.id * 3] = b.cross.inset
  CROSS_BOX[b.id * 3 + 1] = b.cross.y0
  CROSS_BOX[b.id * 3 + 2] = b.cross.y1
}

export const getBlock = (id: number): BlockDef | undefined => BLOCK_DEFS[id]

// ------------------------------------------------------------ furnaces (furnace, smoker, blast furnace), campfires

/** each furnace kind's first id: 4 facings (n e s w), then the same 4 lit */
const FURNACE_KINDS: [number, FurnaceKind][] = [
  [B.furnace_n, 'furnace'],
  [B.smoker_n, 'smoker'],
  [B.blast_furnace_n, 'blast']
]
/** a furnace block's kind's first id (-1 = not a furnace) */
export const FURNACE_BASE = new Int16Array(BLOCK_LIMIT).fill(-1)
const FURNACE_KIND_OF: (FurnaceKind | undefined)[] = []
for (const [base, kind] of FURNACE_KINDS)
  for (let i = 0; i < 8; i++) {
    FURNACE_BASE[base + i] = base
    FURNACE_KIND_OF[base + i] = kind
  }
export const isFurnace = (id: number) => FURNACE_BASE[id] >= 0
export const isLitFurnace = (id: number) => FURNACE_BASE[id] >= 0 && id - FURNACE_BASE[id] >= 4
export const isCampfire = (id: number) => id === B.campfire
/** what a block smelts like: furnace, smoker, blast furnace, campfire (null = none of them) */
export const furnaceKindOf = (id: number): FurnaceKind | null => (id === B.campfire ? 'campfire' : FURNACE_KIND_OF[id] ?? null)
export const isChest = (id: number) => id >= B.chest_n && id <= B.chest_w
/** chest id whose front faces the player (dx, dz = horizontal look direction) */
export const chestFacing = (dx: number, dz: number) => furnaceFacing(dx, dz, B.chest_n)
/** chests and barrels: 27 slots each (chests.ts), opened the same way */
/** content phase 11: launchers, droppers, funnels and crafters hold items too */
export const isMachine = (id: number) => (id >= B.launcher_0 && id < B.funnel_0 + 5) || (id >= B.crafter_0 && id < B.crafter_0 + 12)
export const isContainer = (id: number) => isAnyChest(id) || id === B.barrel || id === B.alembic || id === B.alembic + 1 || isMachine(id)
/** slots a container uses: chests and barrels 27, launchers / droppers / crafters 9, funnels 5 */
export const containerSize = (id: number) => (id >= B.funnel_0 && id < B.funnel_0 + 5 ? 5 : isMachine(id) ? 9 : 27)
export const isWallTorch = (id: number) => id >= B.wall_torch_n && id < B.wall_torch_n + 4
export const isLadder = (id: number) => SHAPE_KIND[id] === KIND_CODE.ladder

// ------------------------------------------------------------ composters, flower pots

export const isComposter = (id: number) => id >= B.composter_0 && id <= B.composter_ready
/** chance (0..1) that an item raises a composter's level (Java's values) */
export const COMPOST: Record<string, number> = {}
for (const [chance, ids] of [
  [0.3, ['wheat_seeds', 'beetroot_seeds', 'melon_seeds', 'pumpkin_seeds', 'short_grass', 'blueberries', 'dry_shrub', ...WOODS.map(w => `${w.id}_leaves`), ...WOODS.map(w => `${w.id}_sapling`)]],
  [0.5, ['melon_slice', 'cactus', 'reeds']],
  [0.65, ['apple', 'beetroot', 'carrot', 'potato', 'wheat', 'pumpkin', 'melon', 'toadstool', 'button_mushroom', 'coconut', ...POTTABLE.slice(0, 8)]],
  [0.85, ['baked_potato', 'bread', 'hay_bale', 'blueberry_muffin']],
  [1, ['pumpkin_pie']]
] as [number, string[]][])
  for (const id of ids) if (ITEM_REGISTRY.has(id)) COMPOST[id] = chance
/** a flower pot with a plant in it: plant item per potted block id, potted block id per plant item */
export const POT_PLANT: (string | undefined)[] = []
export const POTTED = new Map<string, number>()
POTTABLE.forEach((item, k) => {
  POT_PLANT[B.potted_first + k] = item
  POTTED.set(item, B.potted_first + k)
})
export const isFlowerPot = (id: number) => id === B.flower_pot || POT_PLANT[id] !== undefined

/** what a bucket does at a cell: the block it leaves there and what the bucket becomes (null = nothing) */
export const bucketUse = (held: string | null | undefined, here: number): { block: number; into: string } | null => {
  const full = B.water_cauldron_1 + 2
  if (held === 'bucket') {
    if (here === B.water) return { block: B.air, into: 'water_bucket' }
    if (here === B.lava) return { block: B.air, into: 'lava_bucket' }
    if (here === full) return { block: B.cauldron, into: 'water_bucket' }
    // Soaked Moss squeezed out into the bucket (soak.ts): thirsty again
    if (here === B.soaked_moss) return { block: B.thirsty_moss, into: 'water_bucket' }
    return null
  }
  // content phase 9: a glass bottle fills from water (the water stays) or a cauldron (a third goes)
  if (held === 'glass_bottle') {
    if (here === B.water) return { block: B.water, into: 'water_bottle' }
    if (here >= B.water_cauldron_1 && here <= full) return { block: here === B.water_cauldron_1 ? B.cauldron : here - 1, into: 'water_bottle' }
    return null
  }
  if (held === 'water_bucket' && (here === B.cauldron || (here >= B.water_cauldron_1 && here < full))) return { block: full, into: 'bucket' }
  if ((held === 'water_bucket' || held === 'lava_bucket') && REPLACEABLE[here] && (!LIQUID[here] || (here >= B.water_flow && here <= B.water_flow + 7) || (here >= B.lava_flow && here <= B.lava_flow + 7))) return { block: held === 'water_bucket' ? B.water : B.lava, into: 'bucket' }
  return null
}

/** blocks an item places besides its own block: other facings, lit-free furnace kinds, wall torches, ladders, hanging lanterns */
export const PLACE_VARIANT = new Uint8Array(BLOCK_LIMIT)
for (const [base] of FURNACE_KINDS) for (let f = 0; f < 4; f++) PLACE_VARIANT[base + f] = 1
for (let f = 0; f < 4; f++) {
  PLACE_VARIANT[B.jack_o_lantern_n + f] = 1
  PLACE_VARIANT[B.wall_torch_n + f] = 1
  PLACE_VARIANT[B.ladder_n + f] = 1
}
PLACE_VARIANT[B.hanging_lantern] = 1
// content phase 11: every placement of the circuit parts (switches on walls or floors, wall torches, facings)
for (let i = 0; i < 8; i++) {
  PLACE_VARIANT[B.lever_0 + i * 2] = 1
  PLACE_VARIANT[B.stone_button_0 + i * 2] = 1
  PLACE_VARIANT[B.wood_button_0 + i * 2] = 1
}
for (let f = 0; f < 4; f++) {
  PLACE_VARIANT[B.wall_spark_torch_n + f] = 1
  PLACE_VARIANT[B.relay_0 + f * 8] = 1
  PLACE_VARIANT[B.gauge_0 + f * 4] = 1
}
for (let f = 0; f < 6; f++) for (const base of [B.piston_0, B.sticky_piston_0, B.watcher_0, B.launcher_0, B.dropper_0, B.crafter_0]) PLACE_VARIANT[base + f * 2] = 1
for (let f = 0; f < 5; f++) PLACE_VARIANT[B.funnel_0 + f] = 1
// decoration (2026-12): signs (standing or on a wall), paintings and banners on every side
for (let f = 0; f < 4; f++) {
  PLACE_VARIANT[B.sign_0 + f] = 1
  PLACE_VARIANT[B.wall_sign_n + f] = 1
  for (let d = 0; d < 8; d++) PLACE_VARIANT[B.painting_0 + d * 4 + f] = 1
  for (let c = 0; c < 16; c++) PLACE_VARIANT[B.banner_0 + c * 4 + f] = 1
}
for (let i = 0; i < 64; i++) PLACE_VARIANT[B.big_painting_0 + i] = 1
// modern world (2026-12): road markings lie the way the player looks (data/city.ts)
for (const b of BLOCK_DATA) if (b?.turn) PLACE_VARIANT[b.id] = 1
// lights (2026-12): a wall lamp on any side
for (let f = 0; f < 4; f++) PLACE_VARIANT[B.wall_lamp_n + f] = 1

// ------------------------------------------------------------ chests, beds, crops (block state helpers)

/** single chest or either double half */
export const isAnyChest = (id: number) => id >= B.chest_n && id <= B.chest_r_w
export const isDoubleChest = (id: number) => id >= B.chest_l_n && id <= B.chest_r_w
/** facing 0..3 (n, e, s, w) of any chest block */
export const chestFacingOf = (id: number) => (id - B.chest_n) % 4
/** the viewer's right per facing (n, e, s, w), as [dx, dz] */
export const CHEST_RIGHT: [number, number][] = [[-1, 0], [0, -1], [1, 0], [0, 1]]
/** where the other half of a double chest is (null for a single chest) */
export const chestPartner = (id: number, x: number, z: number): [number, number] | null => {
  if (!isDoubleChest(id)) return null
  const [rx, rz] = CHEST_RIGHT[chestFacingOf(id)]
  return id < B.chest_r_n ? [x + rx, z + rz] : [x - rx, z - rz]
}

/** every bed block (the red bed and the coloured ones, data/decor.ts): 1 foot, 2 head; its facing */
const BED_PART = new Uint8Array(BLOCK_LIMIT)
const BED_FACING = new Uint8Array(BLOCK_LIMIT)
for (let f = 0; f < 4; f++) {
  BED_PART[B.bed_foot_n + f] = 1
  BED_PART[B.bed_head_n + f] = 2
  BED_FACING[B.bed_foot_n + f] = BED_FACING[B.bed_head_n + f] = f
}
for (let id = B.color_bed_0; id < B.color_bed_0 + 64; id++) {
  if (!BLOCK_DATA[id]?.name.endsWith('_bed')) continue
  BED_PART[id] = (id - B.color_bed_0) & 4 ? 2 : 1
  BED_FACING[id] = (id - B.color_bed_0) & 3
}
export const isBed = (id: number) => BED_PART[id] !== 0
export const isBedHead = (id: number) => BED_PART[id] === 2
/** the foot half of bed `id` (any half, any facing) facing `facing`; the head is always 4 on from its foot */
export const bedFoot = (id: number, facing: number) => id - BED_FACING[id] - (BED_PART[id] === 2 ? 4 : 0) + facing
/** direction from foot to head per facing (n, e, s, w) */
export const FACING_DIR: [number, number][] = [[0, -1], [1, 0], [0, 1], [-1, 0]]
/** the other half of a bed */
export const bedPartner = (id: number, x: number, z: number): [number, number] => {
  const [dx, dz] = FACING_DIR[BED_FACING[id]]
  return isBedHead(id) ? [x - dx, z - dz] : [x + dx, z + dz]
}
/** facing 0..3 from a look direction (the head goes the way the player looks) */
export const lookFacing = (dx: number, dz: number) => (Math.abs(dx) > Math.abs(dz) ? (dx > 0 ? 1 : 3) : dz > 0 ? 2 : 0)

export const isFarmland = (id: number) => id === B.farmland || id === B.farmland_wet
/** blocks a hoe turns into farmland (with air above) */
export const TILLABLE = new Uint8Array(BLOCK_LIMIT)
TILLABLE[B.grass_block] = 1
TILLABLE[B.dirt] = 1
/** the lit / unlit variant of a furnace (any kind) with the same facing */
export const furnaceVariant = (id: number, lit: boolean) => {
  const base = FURNACE_BASE[id]
  if (base < 0) return id
  return base + (lit ? 4 : 0) + ((id - base) % 4)
}
/** the facing block (from `base`: n e s w) whose front faces the player (dx, dz = horizontal look direction) */
export const furnaceFacing = (dx: number, dz: number, base: number = B.furnace_n) => {
  if (Math.abs(dx) > Math.abs(dz)) return base + (dx > 0 ? 3 : 1)
  return base + (dz > 0 ? 0 : 2)
}

/** item id -> block id it places (furnace places the south-facing variant; callers re-orient) */
export const ITEM_TO_BLOCK = new Map<string, number>()
for (const it of ITEM_REGISTRY.values()) if (it.block !== undefined) ITEM_TO_BLOCK.set(it.id, it.block)

// ------------------------------------------------------------ tools and mining

export type ToolInfo = { type: ToolType; tier: ToolTier; durability: number }
/** tool tiers (content/data/tools.ts), weakest first */
export const TOOL_TIERS: ToolTier[] = TIER_DATA.map(t => t.id)
const TIER_LEVEL = Object.fromEntries(TIER_DATA.map(t => [t.id, t.level])) as Record<ToolTier, number>
export const TIER_SPEED = Object.fromEntries(TIER_DATA.map(t => [t.id, t.speed])) as Record<ToolTier, number>

/** every tool item: its type, tier and durability */
export const TOOLS: Record<string, ToolInfo> = {}
for (const tier of TIER_DATA)
  for (const type of TOOL_TYPES) TOOLS[`${tier.prefix}_${type.id}`] = { type: type.id, tier: tier.id, durability: tier.durability }

/** Can this held item harvest the block (get its drops)? */
export const canHarvest = (id: number, toolItem: string | null | undefined) => {
  const d = BLOCK_DEFS[id]
  if (!d || d.hardness < 0) return false
  if (!d.requires) return true
  const t = toolItem ? TOOLS[toolItem] : undefined
  return !!t && t.type === d.tool && TIER_LEVEL[t.tier] >= TIER_LEVEL[d.requires]
}

/**
 * Seconds to break the block with the held item (Java formula). swift: the tool's Swiftcut level
 * (the right tool only: level squared plus one added to its speed).
 */
export const breakSeconds = (id: number, toolItem: string | null | undefined, swift = 0) => {
  const d = BLOCK_DEFS[id]
  if (!d || d.hardness < 0) return Infinity
  if (d.hardness === 0) return 0
  const t = toolItem ? TOOLS[toolItem] : undefined
  const right = !!t && t.type === d.tool
  const speed = right ? TIER_SPEED[t.tier] + (swift > 0 ? swift * swift + 1 : 0) : 1
  return (d.hardness * (canHarvest(id, toolItem) ? 1.5 : 5)) / speed
}

/** ore blocks (stone and basalt variants): Bounty multiplies their drops */
export const ORE_BLOCK = new Uint8Array(BLOCK_LIMIT)
/** experience for mining an ore block (gems and minerals; metal ores give theirs when smelted) */
export const ORE_XP: ([number, number] | undefined)[] = []
for (const o of ORES) {
  ORE_BLOCK[o.stone] = ORE_BLOCK[o.basalt] = 1
  if (o.xp) ORE_XP[o.stone] = ORE_XP[o.basalt] = o.xp
}
// the realms' gems (data/cinder.ts, data/skylands.ts)
for (const id of [B.cinderinum_ore, B.skymond_ore]) {
  ORE_BLOCK[id] = 1
  ORE_XP[id] = [4, 8]
}
/** Featherhand: the item a block drops as itself (blocks with a loot table whose own item places them) */
const selfDrop = (id: number) => {
  const name = BLOCK_DEFS[id]?.name
  return name && ITEM_REGISTRY.get(name)?.block !== undefined ? name : null
}

/**
 * What breaking the block drops with this tool (its loot table; none = the block itself).
 * ench: the tool's Bounty level (ores drop up to level + 1 times as much) and Featherhand (blocks
 * drop themselves: stone, ores, glass, leaves, grass...).
 */
export const blockDrops = (id: number, toolItem: string | null | undefined, random: () => number, ench?: { bounty?: number; gentle?: boolean }) => {
  const d = BLOCK_DEFS[id]
  if (!d || !canHarvest(id, toolItem)) return []
  const loot = BLOCK_DATA[id]?.loot
  if (loot === undefined) return [{ id: d.name, count: 1 }]
  if (ench?.gentle) {
    const self = selfDrop(id)
    if (self) return [{ id: self, count: 1 }]
  }
  const out = rollLoot(loot, random)
  if (ench?.bounty && ORE_BLOCK[id]) {
    const times = Math.max(1, Math.floor(random() * (ench.bounty + 2)))
    for (const s of out) s.count *= times
  }
  return out
}

// ------------------------------------------------------------ plants, growth, right-click actions

export type BlockGetter = (x: number, y: number, z: number) => number

/** per block id, from the content data (content/types.ts explains each rule) */
export const SUPPORT: (SupportRule | undefined)[] = []
/** support 'wall': the side (0 n, 1 e, 2 s, 3 w) the block hangs on */
export const ATTACH = new Int8Array(BLOCK_LIMIT).fill(-1)
export const GROW: (GrowRule | undefined)[] = []
export const HARVEST: ({ into: number; loot: string } | undefined)[] = []
/** an axe turns it into this block (0 = cannot be stripped) */
export const STRIP = new Uint16Array(BLOCK_LIMIT)
/** breaking it leaves this block (-1 = air / water as usual) */
export const BREAKS_INTO = new Int16Array(BLOCK_LIMIT).fill(-1)
for (const b of BLOCK_DATA) {
  if (!b) continue
  SUPPORT[b.id] = b.support
  if (b.attach !== undefined) ATTACH[b.id] = b.attach
  GROW[b.id] = b.grow
  HARVEST[b.id] = b.harvest
  if (b.strip !== undefined) STRIP[b.id] = b.strip
  if (b.breaksInto !== undefined) BREAKS_INTO[b.id] = b.breaksInto
}
/** right-click turns it into (doors, gates, trapdoors: 0 = no); a door's other half; slab merging; concrete */
export const TOGGLE = new Uint16Array(BLOCK_LIMIT)
export const PARTNER_DY = new Int8Array(BLOCK_LIMIT)
export const PARTNER_ID = new Uint16Array(BLOCK_LIMIT)
export const MERGE = new Uint16Array(BLOCK_LIMIT)
export const HARDENS = new Uint16Array(BLOCK_LIMIT)
for (const b of BLOCK_DATA) {
  if (!b) continue
  if (b.toggle !== undefined) TOGGLE[b.id] = b.toggle
  if (b.partner) {
    PARTNER_DY[b.id] = b.partner.dy
    PARTNER_ID[b.id] = b.partner.id
  }
  if (b.merge !== undefined) MERGE[b.id] = b.merge
  if (b.hardensTo !== undefined) HARDENS[b.id] = b.hardensTo
}
// fences, walls and panes join full solid cubes (glass too)
for (const d of BLOCK_DEFS) if (d && d.render === RENDER_CUBE && d.solid && d.id !== B.unloaded) CONNECTS_FULL[d.id] = 1
// spark wire runs over, not through, full solid blocks
for (const d of BLOCK_DEFS) if (d && d.render === RENDER_CUBE && d.solid && d.opaque && d.id !== B.unloaded) SOLID_FOR_WIRE[d.id] = 1

/** leaves of every wood type, and the log-like blocks that keep them alive */
export const LEAVES = new Uint8Array(BLOCK_LIMIT)
export const LOGS = new Uint8Array(BLOCK_LIMIT)
for (const w of WOODS) {
  LEAVES[w.leaves] = 1
  for (const id of [w.log, w.wood, w.strippedLog, w.strippedWood]) LOGS[id] = 1
}
// autumn crowns (data/autumn.ts) are leaves too
LEAVES[B.red_oak_leaves] = LEAVES[B.golden_birch_leaves] = 1
/** what plants root in: grass, dirt, farmland, moss, mud, snowy grass; and sand */
export const SOIL = new Uint8Array(BLOCK_LIMIT)
for (const id of [B.grass_block, B.dirt, B.farmland, B.farmland_wet, B.moss_block, B.mud, B.snowy_grass]) SOIL[id] = 1
export const SANDY = new Uint8Array(BLOCK_LIMIT)
SANDY[B.sand] = 1
SANDY[B.red_sand] = 1

/** crops and stems: they grow on farmland (and pop off when it is trampled) */
export const isCrop = (id: number) => SUPPORT[id] === 'farmland'

const waterBeside = (x: number, y: number, z: number, get: BlockGetter) =>
  get(x + 1, y, z) === B.water || get(x - 1, y, z) === B.water || get(x, y, z + 1) === B.water || get(x, y, z - 1) === B.water

/** Can block `id` stand at (x, y, z)? (what is below it, by its support rule; tall plants stack) */
export const canStand = (id: number, x: number, y: number, z: number, get: BlockGetter) => {
  const rule = SUPPORT[id]
  if (!rule) return true
  const below = get(x, y - 1, z)
  if (GROW[id]?.kind === 'tall' && below === id) return true
  if (rule === 'soil') return SOIL[below] === 1
  if (rule === 'farmland') return isFarmland(below)
  if (rule === 'sand') return SANDY[below] === 1
  if (rule === 'solid') return SOLID[below] === 1
  if (rule === 'wall') {
    const a = ATTACH[id]
    return a >= 0 && SOLID[get(x + DIRS[a][0], y, z + DIRS[a][1])] === 1
  }
  if (rule === 'ceiling') {
    const above = get(x, y + 1, z)
    // ivy also hangs from more ivy, so it trails down in long strands
    return SOLID[above] === 1 || above === B.chain || (id === B.ivy && above === B.ivy)
  }
  if (rule === 'embersand') return below === B.ember_sand
  return (SOIL[below] === 1 || SANDY[below] === 1) && waterBeside(x, y - 1, z, get)
}

/** bone meal works on growing plants, saplings and grass (flowers spring up) */
export const canBoneMeal = (id: number) => {
  const g = GROW[id]
  return (!!g && (g.kind === 'stage' || g.kind === 'tree')) || id === B.grass_block
}

export type UseAction = 'till' | 'meal' | 'strip' | 'harvest' | 'toggle' | 'compost' | 'pot' | 'brush'
/**
 * What a right-click on block `id` at (x, y, z) does with the held item, or null. The browser uses it
 * to predict, the world (session.ts) to decide: doors / gates / trapdoors open and close, bone meal
 * grows, berries are picked, an axe strips logs (and scrapes aged copper back), a hoe tills grass /
 * dirt with air above. A composter takes compostable items (and gives bone meal when ready); a
 * flower pot takes a plant (and gives it back).
 */
export const useAction = (id: number, heldId: string | null | undefined, x: number, y: number, z: number, get: BlockGetter): UseAction | null => {
  const tool = heldId ? TOOLS[heldId] : undefined
  // content phase 12: a brush uncovers what lies in disturbed sand and gravel
  if (heldId === 'brush' && (id === B.disturbed_sand || id === B.disturbed_gravel)) return 'brush'
  if (TOGGLE[id]) return 'toggle'
  if (heldId === 'bone_meal' && canBoneMeal(id) && (id !== B.grass_block || get(x, y + 1, z) === B.air)) return 'meal'
  if (HARVEST[id]) return 'harvest'
  if (tool?.type === 'axe' && STRIP[id]) return 'strip'
  if (tool?.type === 'hoe' && TILLABLE[id] && get(x, y + 1, z) === B.air) return 'till'
  if (isComposter(id) && (id === B.composter_ready || (heldId && COMPOST[heldId]))) return 'compost'
  if (id === B.flower_pot ? !!heldId && POTTED.has(heldId) : POT_PLANT[id] !== undefined) return 'pot'
  return null
}
void SHAPE_LEVEL
