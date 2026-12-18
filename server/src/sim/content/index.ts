/**
 * Content registries, built once from the data files (content/data/*): blocks, items, tags, loot
 * tables, tool tiers. Game systems read these; nothing else lists content.
 *
 * validateContent() checks every cross reference (loot items, block drops, tool materials...) and is
 * run when the server starts.
 */
import { checkBalance } from './data/balance.ts'
import { BLOCKS } from './data/blocks.ts'
import { BACKPACK, BLOCK_ITEM_FUEL, ITEMS, TAGS } from './data/items.ts'
import { LOOT } from './data/loot.ts'
import { ORES } from './data/ores.ts'
import { CROPS, FLOWERS, NATURE } from './data/plants.ts'
import { TOOL_TIERS, TOOL_TYPES } from './data/tools.ts'
import { WOODS } from './data/woods.ts'
import { ENCHANTS } from './data/enchants.ts'
import { EFFECTS, POTION_TYPES } from './data/effects.ts'
import { toolId, toolItems } from './templates.ts'
import { BLOCK_LIMIT } from './ids.ts'
import { ARMOR_SLOTS, CATEGORIES, type ItemEffect, type ArmorSlot, type BlockData, type Category, type Ingredient, type LootTable, type ToolTier, type ToolType } from './types.ts'

export * from './ids.ts'
export * from './types.ts'
export { BACKPACK, CROPS, EFFECTS, ENCHANTS, FLOWERS, NATURE, ORES, POTION_TYPES, TOOL_TIERS, TOOL_TYPES, WOODS }

const titleCase = (id: string) =>
  id
    .split('_')
    .map(w => w[0].toUpperCase() + w.slice(1))
    .join(' ')

// ------------------------------------------------------------ blocks

/** block data by numeric id */
export const BLOCK_DATA: (BlockData | undefined)[] = []
const problems: string[] = []
for (const b of BLOCKS) {
  if (BLOCK_DATA[b.id]) problems.push(`block id ${b.id} is used twice (${BLOCK_DATA[b.id]!.name}, ${b.name})`)
  BLOCK_DATA[b.id] = b
}

// ------------------------------------------------------------ items

export type ToolInfo = { type: ToolType; tier: ToolTier; durability: number; level: number; speed: number }
export type ArmorInfo = { slot: ArmorSlot; points: number; toughness: number }

/** an item, whatever it comes from (a block, the item list or a tool tier) */
export type Item = {
  id: string
  name: string
  category: Category
  stack: 1 | 16 | 64
  food?: { hunger: number; saturation: number }
  /** seconds it burns in a furnace */
  fuel?: number
  /** the block it places */
  block?: number
  tool?: ToolInfo
  /** melee damage (half hearts); missing = a fist */
  attack?: number
  /** swings per second at full strength (tools; anything else swings like a fist) */
  attackSpeed?: number
  /** uses before it breaks (tools, armour, bows, shields) */
  durability?: number
  armor?: ArmorInfo
  use?: 'bow' | 'shield' | 'drink' | 'throw'
  /** effects it gives when drunk, thrown or eaten */
  effects?: ItemEffect[]
  /** never in a player's hands (alembic state) */
  hidden?: boolean
  /** left behind after eating (a stew's bowl) */
  returns?: string
}

export const ITEM_REGISTRY = new Map<string, Item>()
const addItem = (it: Item) => {
  if (ITEM_REGISTRY.has(it.id)) problems.push(`item ${it.id} is defined twice`)
  ITEM_REGISTRY.set(it.id, it)
}
// block items (in id order: the first block of a name is the one placed; facings share one item)
for (const b of BLOCK_DATA) {
  if (!b || b.item === false || ITEM_REGISTRY.has(b.name)) continue
  addItem({
    id: b.name,
    name: b.label ?? titleCase(b.name),
    category: b.category ?? 'building',
    stack: 64,
    block: b.id,
    ...(BLOCK_ITEM_FUEL[b.name] ? { fuel: BLOCK_ITEM_FUEL[b.name] } : {})
  })
}
for (const d of ITEMS)
  addItem({ id: d.id, name: d.name, category: d.category, stack: d.stack ?? 64, food: d.food, fuel: d.fuel, block: d.places, durability: d.durability, armor: d.armor, use: d.use, returns: d.returns, effects: d.effects, hidden: d.hidden })
for (const d of toolItems(TOOL_TIERS, TOOL_TYPES)) {
  const [tier, type] = TOOL_TIERS.flatMap(t => TOOL_TYPES.map(y => [t, y] as const)).find(([t, y]) => toolId(t, y) === d.id)!
  addItem({
    id: d.id,
    name: d.name,
    category: d.category,
    stack: 1,
    fuel: d.fuel,
    tool: { type: type.id, tier: tier.id, durability: tier.durability, level: tier.level, speed: tier.speed },
    durability: tier.durability,
    attackSpeed: type.speed,
    ...(type.attack?.[tier.id] !== undefined ? { attack: type.attack[tier.id] } : {})
  })
}

// ------------------------------------------------------------ tags, loot

export const TAG_REGISTRY = new Map<string, string[]>(Object.entries(TAGS))
/** the items an ingredient stands for ("#planks" -> every planks) */
export const resolveIngredient = (ing: Ingredient): string[] => (ing.startsWith('#') ? TAG_REGISTRY.get(ing.slice(1)) ?? [] : [ing])
/** status effects by id */
export const EFFECT_REGISTRY = new Map(EFFECTS.map(e => [e.id, e]))

export const LOOT_REGISTRY = new Map<string, LootTable>()
for (const t of LOOT) {
  if (LOOT_REGISTRY.has(t.id)) problems.push(`loot table ${t.id} is defined twice`)
  LOOT_REGISTRY.set(t.id, t)
}
/**
 * roll a loot table: each entry on its own (`chance`, then min..max); one winner per pool. An entry
 * with `enchant` comes back marked with it (sim/enchant.ts enchantFinds turns it into enchantments).
 */
export const rollLoot = (tableId: string | null | undefined, random: () => number): { id: string; count: number; enchant?: number }[] => {
  const t = tableId ? LOOT_REGISTRY.get(tableId) : undefined
  if (!t) return []
  const out: { id: string; count: number; enchant?: number }[] = []
  const pools = new Set<string>()
  for (const e of t.entries) {
    if (e.pool && pools.has(e.pool)) continue
    if (e.chance !== undefined && random() >= e.chance) continue
    if (e.pool) pools.add(e.pool)
    const min = e.min ?? 1
    const max = e.max ?? min
    const n = max > min ? min + Math.floor(random() * (max - min + 1)) : min
    if (n > 0) out.push(e.enchant ? { id: e.item, count: n, enchant: e.enchant } : { id: e.item, count: n })
  }
  return out
}

/** enchantments by id */
export const ENCHANT_REGISTRY = new Map(ENCHANTS.map(e => [e.id, e]))

// ------------------------------------------------------------ validation

/**
 * Every cross reference in the content. Returns the problems found (empty = fine); the server
 * refuses to start and the browser logs them.
 */
export const validateContent = (): string[] => {
  // content phase 13: the balance numbers make sense
  const errors = [...problems, ...checkBalance()]
  const known = (id: string) => ITEM_REGISTRY.has(id)
  const tiers = new Set(TOOL_TIERS.map(t => t.id))
  const checkIngredient = (where: string, ing: Ingredient) => {
    const items = resolveIngredient(ing)
    if (!items.length) errors.push(`${where}: "${ing}" is an unknown tag or empty`)
    for (const id of items) if (!known(id)) errors.push(`${where}: ingredient ${id} does not exist`)
  }

  for (const [tag, items] of TAG_REGISTRY) {
    if (!items.length) errors.push(`tag #${tag} is empty`)
    for (const id of items) if (!known(id)) errors.push(`tag #${tag}: ${id} does not exist`)
  }

  const SUPPORTS = new Set(['soil', 'farmland', 'sand', 'solid', 'reeds', 'wall', 'ceiling', 'embersand'])
  const woodIds = new Set(WOODS.map(w => w.id))
  for (const b of BLOCK_DATA) {
    if (!b) continue
    const where = `block ${b.name} (${b.id})`
    if (b.support && !SUPPORTS.has(b.support)) errors.push(`${where}: unknown support ${b.support}`)
    if (b.support === 'wall' && !(b.attach !== undefined && b.attach >= 0 && b.attach <= 3)) errors.push(`${where}: a wall block needs attach 0..3`)
    if (b.cross && b.render !== 8) errors.push(`${where}: crossed planes are drawn with a shape (render RENDER_SHAPE)`)
    if (b.strip !== undefined && !BLOCK_DATA[b.strip]) errors.push(`${where}: strips into block ${b.strip}, which does not exist`)
    if (b.breaksInto !== undefined && !BLOCK_DATA[b.breaksInto]) errors.push(`${where}: breaks into block ${b.breaksInto}, which does not exist`)
    if (b.harvest && (!BLOCK_DATA[b.harvest.into] || !LOOT_REGISTRY.has(b.harvest.loot))) errors.push(`${where}: bad harvest rule`)
    for (const [field, ref] of [['toggles into', b.toggle], ['merges into', b.merge], ['hardens into', b.hardensTo], ['has its other half', b.partner?.id]] as const)
      if (ref !== undefined && !BLOCK_DATA[ref]) errors.push(`${where}: ${field} block ${ref}, which does not exist`)
    // a toggle comes back round (doors: 2 states; a relay's delays: 4), or ends in a state the world releases (a pressed button)
    if (b.toggle !== undefined) {
      let at: number | undefined = b.toggle
      let steps = 1
      while (at !== undefined && at !== b.id && steps < 9) {
        at = BLOCK_DATA[at]?.toggle
        steps++
      }
      const oneWay = at === undefined && BLOCK_DATA[b.toggle]?.shape?.kind === 'button'
      if (at !== b.id && !oneWay) errors.push(`${where}: its toggle does not toggle back`)
    }
    if (b.shape && b.render !== 8) errors.push(`${where}: a shaped block needs render RENDER_SHAPE`)
    if (b.boxTiles && (b.shape?.kind !== 'boxes' || !b.boxes || b.boxTiles.length * 6 !== b.boxes.length)) errors.push(`${where}: boxTiles needs shape 'boxes' and one texture per box`)
    const g = b.grow
    if (g) {
      if (!(g.seconds > 0)) errors.push(`${where}: grow seconds must be > 0`)
      if ((g.kind === 'stage' || g.kind === 'age') && !BLOCK_DATA[g.next]) errors.push(`${where}: grows into block ${g.next}, which does not exist`)
      if (g.kind === 'fruit' && !BLOCK_DATA[g.fruit]) errors.push(`${where}: grows fruit ${g.fruit}, which does not exist`)
      if (g.kind === 'tree' && !woodIds.has(g.wood)) errors.push(`${where}: grows a tree of unknown wood ${g.wood}`)
      if (g.kind === 'tall' && !(g.max >= 2)) errors.push(`${where}: tall plants grow to 2+ blocks`)
      if (g.kind === 'stage' && g.meal && !(g.meal[0] >= 1 && g.meal[1] >= g.meal[0])) errors.push(`${where}: bad bone meal range`)
    }
    if (b.id < 0 || b.id >= BLOCK_LIMIT || !Number.isInteger(b.id)) errors.push(`${where}: id must be 0..${BLOCK_LIMIT - 1}`)
    if (b.faces.length !== 6) errors.push(`${where}: needs 6 faces`)
    if (b.requires && !tiers.has(b.requires)) errors.push(`${where}: unknown tier ${b.requires}`)
    if (b.loot && !LOOT_REGISTRY.has(b.loot)) errors.push(`${where}: loot table ${b.loot} does not exist`)
    if (b.loot === undefined && b.item === false && b.hardness !== -1 && !known(b.name)) errors.push(`${where}: drops itself but ${b.name} is not an item`)
    if (b.category && !CATEGORIES.includes(b.category)) errors.push(`${where}: unknown category ${b.category}`)
  }

  for (const it of ITEM_REGISTRY.values()) {
    const where = `item ${it.id}`
    if (!CATEGORIES.includes(it.category)) errors.push(`${where}: unknown category ${it.category}`)
    if (![1, 16, 64].includes(it.stack)) errors.push(`${where}: stack must be 1, 16 or 64`)
    if (it.block !== undefined && !BLOCK_DATA[it.block]) errors.push(`${where}: places block ${it.block}, which does not exist`)
    if (it.fuel !== undefined && !(it.fuel > 0)) errors.push(`${where}: fuel must be > 0`)
    if (it.food && !(it.food.hunger > 0 && it.food.saturation >= 0)) errors.push(`${where}: bad food values`)
    if (it.durability !== undefined && !(it.durability > 0 && it.stack === 1)) errors.push(`${where}: durability needs a stack of 1`)
    if (it.armor && (!ARMOR_SLOTS.includes(it.armor.slot) || !(it.armor.points >= 0) || it.durability === undefined)) errors.push(`${where}: bad armour values`)
    if (it.returns && !known(it.returns)) errors.push(`${where}: gives back ${it.returns}, which does not exist`)
    if ((it.use === 'bow' || it.use === 'shield') && it.durability === undefined) errors.push(`${where}: a ${it.use} needs durability`)
  }

  for (const t of TOOL_TIERS) checkIngredient(`tool tier ${t.id} material`, t.material)

  for (const t of LOOT_REGISTRY.values()) {
    for (const e of t.entries) {
      const where = `loot ${t.id}`
      if (!known(e.item)) errors.push(`${where}: ${e.item} does not exist`)
      const min = e.min ?? 1
      const max = e.max ?? min
      if (!(min >= 0 && max >= min)) errors.push(`${where}: ${e.item} count ${min}..${max}`)
      if (e.chance !== undefined && !(e.chance > 0 && e.chance <= 1)) errors.push(`${where}: ${e.item} chance must be in (0, 1]`)
      // enchanted finds: books, or things that wear out (tools, weapons, armour), one at a time
      if (e.enchant !== undefined && (!(e.enchant >= 1 && e.enchant <= 50) || (e.item !== 'book' && !ITEM_REGISTRY.get(e.item)?.durability) || (e.max ?? e.min ?? 1) > 1))
        errors.push(`${where}: ${e.item} cannot be found enchanted (a book or a single item that wears, level 1..50)`)
    }
  }

  // effects: every effect an item or a potion type gives exists
  for (const it of ITEM_REGISTRY.values()) for (const e of it.effects ?? []) if (!EFFECT_REGISTRY.has(e.id)) errors.push(`item ${it.id}: unknown effect ${e.id}`)
  for (const t of POTION_TYPES) if (!EFFECT_REGISTRY.has(t.effect)) errors.push(`potion ${t.id}: unknown effect ${t.effect}`)

  // enchantments: unique ids, sane numbers, known groups
  const GROUPS = new Set(['digger', 'shears', 'durable', 'sword', 'axe', 'bow', 'armor', 'head', 'chest', 'legs', 'feet'])
  const enchIds = new Set<string>()
  for (const e of ENCHANTS) {
    const where = `enchantment ${e.id}`
    if (enchIds.has(e.id)) errors.push(`${where} is defined twice`)
    enchIds.add(e.id)
    if (!(Number.isInteger(e.max) && e.max >= 1 && e.max <= 10)) errors.push(`${where}: max level must be 1..10`)
    if (!(e.weight > 0)) errors.push(`${where}: weight must be > 0`)
    if (!(e.cost[0] >= 1 && e.cost[1] >= 0)) errors.push(`${where}: bad cost`)
    if (!e.on.length || e.on.some(g => !GROUPS.has(g))) errors.push(`${where}: unknown item group`)
    if (e.curse && !e.treasure) errors.push(`${where}: a curse must be a treasure (never offered)`)
  }

  // wood types, ores, crops, flowers
  const BIOMES = new Set(['ocean', 'beach', 'plains', 'forest', 'desert', 'snowy', 'mountains', 'peaks', 'meadow', 'marsh', 'autumn_forest', 'redwood_grove', 'canyon', 'glacier', 'cinder_wastes', 'charwood', 'ash_dunes', 'drift'])
  for (const w of WOODS) {
    for (const id of [w.log, w.leaves, w.planks, w.strippedLog, w.wood, w.strippedWood, w.sapling]) if (!BLOCK_DATA[id]) errors.push(`wood ${w.id}: block ${id} does not exist`)
    if (!(w.height[0] >= 3 && w.height[1] >= w.height[0])) errors.push(`wood ${w.id}: bad tree height`)
  }
  for (const o of ORES) {
    const where = `ore ${o.id}`
    if (!BLOCK_DATA[o.stone] || !BLOCK_DATA[o.basalt]) errors.push(`${where}: its blocks do not exist`)
    if (!tiers.has(o.requires)) errors.push(`${where}: unknown tier ${o.requires}`)
    const g = o.gen
    if (!(g.attempts >= 0 && g.minY >= 1 && g.maxY > g.minY && g.maxY < 128 && g.size >= 1)) errors.push(`${where}: bad generation numbers`)
    for (const b of g.biomes ?? []) if (!BIOMES.has(b)) errors.push(`${where}: unknown biome ${b}`)
  }
  for (const c of CROPS) {
    if (!LOOT_REGISTRY.has(c.ripeLoot) || !LOOT_REGISTRY.has(c.unripeLoot)) errors.push(`crop ${c.id}: loot table missing`)
    for (let i = 0; i < c.stages; i++) if (BLOCK_DATA[c.base + i]?.name !== c.id) errors.push(`crop ${c.id}: stage ${i} is not its block`)
    if (![...ITEM_REGISTRY.values()].some(it => it.block === c.base)) errors.push(`crop ${c.id}: nothing plants it`)
  }
  for (const f of FLOWERS) for (const b of f.biomes) if (!BIOMES.has(b)) errors.push(`flower ${f.id}: unknown biome ${b}`)
  for (const r of NATURE.rocks) if (!BLOCK_DATA[r.block]) errors.push(`nature: rock ${r.block} does not exist`)
  return errors
}
