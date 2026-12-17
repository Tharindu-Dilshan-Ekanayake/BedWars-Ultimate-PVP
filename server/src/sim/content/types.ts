/**
 * The shapes of the content data (content/data/*). Content is data: blocks, items, recipes, loot
 * tables, mobs, tool tiers and wood types. Families of variants (every wood type, every tool tier)
 * come from templates (content/templates.ts), never written out one by one. Everything is
 * cross-checked when the game starts (validateContent in content/index.ts).
 */

export type ToolType = 'pickaxe' | 'axe' | 'shovel' | 'sword' | 'hoe'
export type ToolTier = 'wood' | 'gold' | 'stone' | 'copper' | 'bronze' | 'iron' | 'ruby' | 'diamond' | 'skymond' | 'cinderinum'
/** where a piece of armour is worn (the off hand is the fifth equipment slot) */
export type ArmorSlot = 'head' | 'chest' | 'legs' | 'feet'
export const ARMOR_SLOTS: ArmorSlot[] = ['head', 'chest', 'legs', 'feet']
export type SoundGroup = 'grass' | 'dirt' | 'stone' | 'wood' | 'sand' | 'leaf' | 'glass'

/** Recipe Book tabs: every item belongs to one */
export type Category = 'building' | 'tools' | 'combat' | 'food' | 'redstone' | 'misc'
export const CATEGORIES: Category[] = ['building', 'tools', 'combat', 'food', 'redstone', 'misc']

/** an ingredient: an item id, or "#tag" for any item of a tag (e.g. "#planks") */
export type Ingredient = string
export type Result = { item: string; count?: number }

export type BlockData = {
  /** numeric id, stored in chunks and saves: never changes (content/ids.ts) */
  id: number
  /** item id it is placed from; blocks sharing a name (facings) are one item */
  name: string
  /** texture per face: +x, -x, +y, -y, +z, -z */
  faces: string[]
  /** RENDER_* (default cube) */
  render?: number
  /** full cube that hides neighbour faces and blocks light (default true) */
  opaque?: boolean
  /** has collision (default true) */
  solid?: boolean
  /** hide faces between two blocks of this kind (glass, leaves, liquids) */
  cullSame?: boolean
  /** TINT_* */
  tint?: number
  /** emitted block light 0..15 */
  light?: number
  /** how much light it absorbs (default 15 when opaque, else 0) */
  lightOpacity?: number
  /** -1 = unbreakable, 0 = instant (default 1) */
  hardness?: number
  /** the tool that mines it fast */
  tool?: ToolType
  /** without a tool of this tier (or better) it drops nothing */
  requires?: ToolTier
  /** loot table id; undefined = drops itself, null = drops nothing */
  loot?: string | null
  liquid?: 0 | 1 | 2
  /** placing a block into this cell overwrites it */
  replaceable?: boolean
  sound?: SoundGroup
  /** the player can hold it as an item (default true) */
  item?: boolean
  /** RENDER_LOW: height in 1/16 block (also the collision height) */
  height?: number
  /** as an item: Recipe Book tab (default building) and name (default from the id) */
  category?: Category
  label?: string
  /** what it must stand on (else it cannot be placed and pops off when that goes) */
  support?: SupportRule
  /** support 'wall': the side (0 n, 1 e, 2 s, 3 w) of the block it hangs on */
  attach?: number
  /** RENDER_SHAPE: also two crossed planes with this texture inside the cell (a pot's plant, a campfire's flames), 1/16 units */
  cross?: { texture: string; inset: number; y0: number; y1: number }
  /** how it grows when a player planted it (growing things are always edits) */
  grow?: GrowRule
  /** an axe right-click turns it into this block (logs -> stripped logs) */
  strip?: number
  /** breaking it leaves this block instead of air (ice -> water) */
  breaksInto?: number
  /** a right-click harvests it: drops the loot table and becomes `into` (berry bushes) */
  harvest?: { into: number; loot: string }
  /** not a full cube (sim/shapes.ts): stairs, slabs, walls, fences, panes, gates, doors, trapdoors, carpets */
  shape?: { kind: ShapeKind; facing?: number; top?: boolean; upper?: boolean; open?: boolean; level?: number }
  /**
   * shape kind 'boxes' (modern world, data/city.ts): the boxes it is drawn with, 1/16 units, given for
   * facing north (shape.facing turns them); `collide`: the boxes the player bumps into (default: the same)
   */
  boxes?: number[]
  collide?: number[]
  /**
   * one texture per box of `boxes` (in their order), on all its faces, cropped to the box like `faces`:
   * a thing of several materials in one block (beds: white head board, sheets, a coloured blanket, an oak
   * frame). Without it every box takes `faces`
   */
  boxTiles?: string[]
  /**
   * one cell of a model of several blocks (cars: data/city.ts): `cells` are every part's cell (dx, dy,
   * dz, given for facing north) from part 0's, `first` the id of part 0 in this facing; the parts are
   * ids first .. first + parts - 1. Placed together from part 0, taken away together (sim/session.ts)
   */
  model?: { first: number; part: number; cells: number[] }
  /** a cube that lies the way the player looks (road markings): one of `count` ids from `first` (2: n-s, e-w; 4: n e s w) */
  turn?: { first: number; count: 2 | 4 }
  /** right-click turns it into this block (doors, gates, trapdoors open / close) */
  toggle?: number
  /** the other block of a two-block piece (a door's other half, `dy` above / below): placed with it, removed with it */
  partner?: { dy: number; id: number }
  /** a slab placed onto the other half of its kind makes this block (the double slab) */
  merge?: number
  /** touching water turns it into this block (concrete powder -> concrete) */
  hardensTo?: number
}

export type ShapeKind =
  | 'stairs'
  | 'slab'
  | 'wall'
  | 'fence'
  | 'pane'
  | 'gate'
  | 'door'
  | 'trapdoor'
  | 'carpet'
  // content phase 5
  | 'lantern'
  | 'ladder'
  | 'campfire'
  | 'composter'
  | 'cauldron'
  | 'chain'
  | 'pot'
  | 'paper'
  // content phase 8
  | 'altar'
  | 'anvil'
  | 'grindstone'
  // content phase 9
  | 'alembic'
  // content phase 11: circuits, pistons, machines, rails
  | 'wire'
  | 'rail'
  | 'lever'
  | 'button'
  | 'plate'
  | 'relay'
  | 'piston'
  | 'piston_head'
  | 'funnel'
  // content phase 12
  | 'egg'
  | 'urn'
  | 'skull'
  | 'heart'
  // decoration (2026-12)
  | 'candle'
  | 'chair'
  | 'table'
  | 'sign'
  | 'wall_sign'
  | 'painting'
  | 'banner'
  | 'table_lamp'
  | 'floor_lamp'
  | 'post'
  | 'street_lamp'
  | 'garden_lamp'
  | 'chandelier'
  | 'wall_lamp'
  // modern world (2026-12): boxes given as data (BlockData.boxes), cars as models of several blocks
  | 'boxes'

/**
 * soil = grass / dirt / farmland / moss / mud; farmland; sand = sand / red sand; solid = any solid
 * block; reeds = soil or sand with water beside it. Tall plants (grow: tall) also stand on themselves.
 * wall = a solid block on its `attach` side (wall torches, ladders); ceiling = a solid block (or a chain)
 * above (hanging lanterns).
 */
export type SupportRule = 'soil' | 'farmland' | 'sand' | 'solid' | 'reeds' | 'wall' | 'ceiling' | 'embersand'

/**
 * stage: becomes `next` (faster on wet farmland when `farmland`); tree: a sapling grows into its wood
 * type's tree; fruit: a ripe stem grows a gourd beside it; tall: grows upwards to `max` blocks.
 * `seconds` is the average time per step. Bone meal adds `meal` stages (default 2..5).
 */
export type GrowRule =
  | { kind: 'stage'; next: number; seconds: number; farmland?: boolean; meal?: [number, number] }
  | { kind: 'tree'; wood: string; seconds: number }
  | { kind: 'fruit'; fruit: number; seconds: number }
  | { kind: 'tall'; max: number; seconds: number }
  /** ages into `next` by itself (copper), no light or bone meal */
  | { kind: 'age'; next: number; seconds: number }

export type ItemData = {
  id: string
  name: string
  category: Category
  /** 64 (default), 16 or 1 */
  stack?: 1 | 16 | 64
  /** hunger points (half drumsticks) and saturation */
  food?: { hunger: number; saturation: number }
  /** seconds it burns in a furnace */
  fuel?: number
  /** block id it places (when that block has another name) */
  places?: number
  /** uses before it breaks (armour, bows, shields; tools take theirs from the tool tier) */
  durability?: number
  /** armour: the slot, armour points and toughness */
  armor?: { slot: ArmorSlot; points: number; toughness: number }
  /** what holding right-click does: draw a bow, raise a shield, drink (potions, milk), throw (splash potions) */
  use?: 'bow' | 'shield' | 'drink' | 'throw'
  /** effects it gives when drunk, thrown or eaten (chance: maybe) */
  effects?: ItemEffect[]
  /** never seen by players (brewing state kept inside an alembic) */
  hidden?: boolean
  /** what is left after eating it (a stew gives its bowl back) */
  returns?: string
}

/** an armour material: four pieces (helmet, chestplate, leggings, boots) */
export type ArmorTierData = {
  id: string
  /** item ids are `${prefix}_helmet` ... */
  prefix: string
  material: Ingredient
  /** armour points of helmet, chestplate, leggings, boots */
  points: [number, number, number, number]
  toughness: number
  /** durability = this x 11 / 16 / 15 / 13 (helmet, chest, legs, boots), Java's rule */
  durability: number
}

export type ToolTierData = {
  id: ToolTier
  /** item ids are `${prefix}_${type}` */
  prefix: string
  /** mining level: a block needing tier T drops only with level >= T's level */
  level: number
  speed: number
  durability: number
  /** what the tools are made of */
  material: Ingredient
  /** seconds its tools burn (wooden tools) */
  fuel?: number
}

export type ToolTypeData = {
  id: ToolType
  /** crafting pattern: M = the tier's material, S = stick */
  pattern: string[]
  category: Category
  /** melee damage per tier (half hearts); missing = a fist */
  attack?: Partial<Record<ToolTier, number>>
  /** swings per second at full strength (Java 1.9+: swords 1.6, axes 0.9...) */
  speed: number
}

export type WoodData = {
  id: string
  /** block ids of its log, leaves, planks, stripped log, wood (bark all round), stripped wood, sapling */
  log: number
  leaves: number
  planks: number
  strippedLog: number
  wood: number
  strippedWood: number
  sapling: number
  leavesTint: number
  /** extra leaf drops besides the sapling (e.g. apples) */
  leafExtras?: LootEntry[]
  /** tree shape (sim/trees.ts) and trunk height range */
  tree: TreeShape
  height: [number, number]
}

export type TreeShape = 'round' | 'cone' | 'wide' | 'willow' | 'palm' | 'umbrella' | 'giant'

/** where an ore generates: veins per chunk, height range, vein size, biomes (default everywhere) */
export type OreGen = { attempts: number; minY: number; maxY: number; size: number; biomes?: string[] }

/** an ore: a stone and a basalt (deep layer) variant, its drop and where it generates */
export type OreData = {
  id: string
  stone: number
  basalt: number
  requires: ToolTier
  /** loot table of both variants; none = the stone variant drops itself (the basalt one too) */
  loot?: string
  /** block light it gives off (glimmer) */
  light?: number
  gen: OreGen
  /** experience for mining it (ores that drop a gem or mineral; the others give it when smelted) */
  xp?: [number, number]
}

/** a crop: `stages` blocks from `base`; ripe / unripe loot tables; average seconds per stage */
export type CropData = { id: string; base: number; stages: number; ripeLoot: string; unripeLoot: string; seconds: number; texture: string }

/** a flower: its block id (texture = its id) and the biomes it grows wild in */
export type FlowerData = { id: string; block: number; biomes: string[] }

export type RecipeData =
  | { id: string; type: 'shaped'; pattern: string[]; key: Record<string, Ingredient>; result: Result; category?: Category }
  | { id: string; type: 'shapeless'; ingredients: Ingredient[]; result: Result; category?: Category }
  | { id: string; type: 'smelting'; input: Ingredient; result: Result; seconds?: number; category?: Category; xp?: number }
  | { id: string; type: 'stonecutting'; input: Ingredient; result: Result; category?: Category }
  /** the alembic: a bottle of `input` with `reagent` added becomes `result` */
  | { id: string; type: 'brewing'; input: Ingredient; reagent: Ingredient; result: Result; category?: Category }

/**
 * one roll: `chance` (default always), then min..max items (default 1). Entries sharing a `pool`
 * are either / or: the first that passes its chance wins (gravel: flint 10 %, else gravel).
 */
export type LootEntry = {
  item: string
  min?: number
  max?: number
  chance?: number
  pool?: string
  /** random enchantments of about this altar level (a book becomes an enchanted book; finds may be treasures or curses) */
  enchant?: number
}
export type LootTable = { id: string; entries: LootEntry[] }

export type MobData = {
  /** numeric type in the network state (MobType) */
  type: number
  /** experience for killing it (default: monsters 5, animals 2; babies none) */
  xp?: number
  name: string
  hostile: boolean
  health: number
  /** blocks per second */
  speed: number
  width: number
  height: number
  /** melee damage (half hearts) */
  attack: number
  /** undead (zombies, skeletons, mummies): burn in daylight unless `burns` says otherwise */
  undead: boolean
  loot: string
  /**
   * how it behaves: melee (walks up and hits), archer (keeps its distance and shoots), boomer (swells
   * and bursts), spider (pounces; leaves players alone in daylight unless hit), gloop (hops at its
   * target; splits when it dies), passive (wanders, flees when hit, follows its food), wolf (neutral:
   * the pack bites back; tameable)
   */
  ai: MobAI
  /** burns in daylight (default: undead) */
  burns?: boolean
  /** content phase 9: never hurt by fire or lava (and its own fire) */
  fireproof?: boolean
  /** only fights back (leaves players alone until hit) */
  neutral?: boolean
  /** its hits also give this effect */
  inflicts?: ItemEffect
  /** flyer: hovers this high over the ground and shoots fireballs (damage, seconds between volleys, shots per volley, big = a blast) */
  flight?: { hover: number; damage: number; every: number; volley: number; big?: boolean; range: number; fx?: string }
  /** content phase 10: one of a raid (patrols, waves on a village; they leave townsfolk-less worlds alone) */
  raider?: boolean
  /** spawns on its own: in the dark (monsters) or by day on its ground (animals), in these biomes */
  spawn?: MobSpawn
  /** feeding it one of these makes it ready to breed (and makes a baby grow up faster) */
  breed?: string[]
  /** a right-click with `item` tames it with this chance */
  tame?: { item: string; chance: number }
  /** dies into `count` mobs of `type` (a big gloop into small ones) */
  splits?: { type: number; count: number }
  /** lays this item every `seconds` or so (chickens' eggs) */
  lays?: { item: string; seconds: number }
  /** shears take this off it; it grows back after `regrow` seconds */
  shear?: { item: string; min: number; max: number; regrow: number }
}

export type MobAI = 'melee' | 'archer' | 'boomer' | 'spider' | 'gloop' | 'passive' | 'wolf' | 'cat' | 'flyer' | 'townsfolk' | 'hexer' | 'hag' | 'cart' | 'wyrm'
export type BiomeName =
  | 'ocean'
  | 'beach'
  | 'plains'
  | 'forest'
  | 'desert'
  | 'snowy'
  | 'mountains'
  | 'peaks'
  // content phase 9: the Cinderlands
  | 'cinder_wastes'
  | 'charwood'
  | 'ash_dunes'
  // content phase 12: the Drift
  | 'drift'
  // generation version 2 (content phase 7)
  | 'meadow'
  | 'marsh'
  | 'autumn_forest'
  | 'redwood_grove'
  | 'canyon'
  | 'glacier'
/**
 * dark: monsters (night on the surface, caves at any time, never near bright light); else animals by
 * day standing on `ground` (block names). biomes: only there (default everywhere); underground: caves
 * only. group: how many spawn together.
 */
export type MobSpawn = {
  dark: boolean
  weight: number
  biomes?: BiomeName[]
  ground?: string[]
  underground?: boolean
  /** underground mobs that also come out on the surface in these biomes (gloops in marshes) */
  surface?: BiomeName[]
  group?: [number, number]
}

/** what an enchantment can go on (sim/enchant.ts groupsOf) */
export type EnchantGroup = 'digger' | 'shears' | 'durable' | 'sword' | 'axe' | 'bow' | 'armor' | 'head' | 'chest' | 'legs' | 'feet'
/** an enchantment (content/data/enchants.ts explains the fields) */
export type EnchantData = {
  id: string
  name: string
  max: number
  on: EnchantGroup[]
  weight: number
  cost: [number, number]
  /** enchantments with the same group cannot go together */
  excl?: string
  treasure?: boolean
  curse?: boolean
  /** one line for the tooltip */
  text: string
}

/** an effect an item or a mob gives: amplifier 0 = level I; chance: given sometimes */
export type ItemEffect = { id: string; amp?: number; seconds: number; chance?: number }
/** a status effect (content/data/effects.ts) */
export type EffectData = { id: string; name: string; color: string; bad?: boolean; instant?: boolean; hidden?: boolean }
/**
 * a potion type: its effect and seconds (plain, long, strong; strong is level II unless strongAmp),
 * how it is brewed (a reagent into the murky draught, or souring other types; found: chests only)
 */
export type PotionType = {
  id: string
  effect: string
  seconds: number
  long?: number
  strong?: number
  strongAmp?: number
  reagent?: string
  sour?: string[]
  found?: boolean
}
