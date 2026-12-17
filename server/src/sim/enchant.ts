/**
 * Enchanting rules (content phase 8), shared by the server, the browser and tests:
 *
 *  - which enchantments go on which items (groupsOf, canEnchant, compatible);
 *  - the enchanting altar: three offers per item, from the player's enchanting seed and the
 *    bookshelves around the altar (altarOffers); an offer costs as many levels and azurite as its
 *    place (1, 2, 3) and needs the player to have its level;
 *  - the anvil: repair with the material, combine two of the same item or put a book's
 *    enchantments on, rename (single items only); each use raises the item's work count, which
 *    makes the next use dearer (anvilResult);
 *  - the grindstone: takes every enchantment but curses off, gives some experience back; two of the
 *    same item become one, a little mended (grindResult);
 *  - finds in chests (enchantFinds) and what the enchantments do in numbers (the helpers at the end,
 *    used by session.ts, mobs.ts, inventory.ts and the browser's controls).
 *
 * Offers and results depend only on the inventory (seed, items), so the browser predicts exactly
 * what the server decides.
 */
import { B, ENCHANT_REGISTRY, ENCHANTS, ITEM_REGISTRY, resolveIngredient, type EnchantData, type EnchantGroup } from './content/index.ts'
import { ENCHANTABILITY } from './content/data/enchants.ts'
import { TOOL_TIERS } from './content/data/tools.ts'
import { ARMOR_TIERS } from './content/data/armor.ts'
import { durabilityOf, maxStackOf } from './items.ts'
import { hash32, rng } from './random.ts'

/** enchantments on a stack: id -> level */
export type Ench = Record<string, number>
type Stack = { id: string; count: number; damage?: number; ench?: Ench; name?: string; work?: number; items?: unknown }

export const AZURITE = 'azurite'
export const ENCHANTED_BOOK = 'enchanted_book'
/** an anvil job this dear is refused ("too costly") */
export const MAX_ANVIL_COST = 40
/** bookshelves count up to this many */
export const MAX_SHELVES = 15
/** longest name the anvil gives */
export const NAME_LIMIT = 32

// ------------------------------------------------------------ what goes on what

const groupCache = new Map<string, Set<EnchantGroup>>()
/** the item groups of an item (content/data/enchants.ts `on`) */
export const groupsOf = (itemId: string): Set<EnchantGroup> => {
  const hit = groupCache.get(itemId)
  if (hit) return hit
  const it = ITEM_REGISTRY.get(itemId)
  const g = new Set<EnchantGroup>()
  if (it?.durability) g.add('durable')
  const type = it?.tool?.type
  if (type === 'pickaxe' || type === 'axe' || type === 'shovel' || type === 'hoe') g.add('digger')
  if (type === 'sword') g.add('sword')
  if (type === 'axe') g.add('axe')
  if (it?.use === 'bow') g.add('bow')
  if (itemId === 'shears') g.add('shears')
  if (it?.armor) {
    g.add('armor')
    g.add(it.armor.slot === 'head' ? 'head' : it.armor.slot === 'chest' ? 'chest' : it.armor.slot === 'legs' ? 'legs' : 'feet')
  }
  groupCache.set(itemId, g)
  return g
}

/** can enchantment `e` go on item `itemId`? (an enchanted book holds anything) */
export const canEnchant = (itemId: string, e: string) => {
  if (itemId === ENCHANTED_BOOK) return ENCHANT_REGISTRY.has(e)
  const d = ENCHANT_REGISTRY.get(e)
  if (!d) return false
  const g = groupsOf(itemId)
  return d.on.some(x => g.has(x))
}

/** can two enchantments sit on the same item? */
export const compatible = (a: string, b: string) => {
  if (a === b) return true
  const x = ENCHANT_REGISTRY.get(a)?.excl
  return !x || x !== ENCHANT_REGISTRY.get(b)?.excl
}

/** level of enchantment `e` on a stack (0 = none) */
export const enchLevel = (s: Stack | null | undefined, e: string) => s?.ench?.[e] ?? 0
export const isEnchanted = (s: Stack | null | undefined) => !!s?.ench && Object.keys(s.ench).length > 0

/** the table level needed for level L of an enchantment */
const minCost = (d: EnchantData, level: number) => d.cost[0] + d.cost[1] * (level - 1)
/** anvil price per level: common ones are cheap */
const priceOf = (d: EnchantData) => (d.weight >= 10 ? 1 : d.weight >= 5 ? 2 : d.weight >= 2 ? 4 : 8)

/** clean enchantments from a save or a message: known ones that fit, levels 1..max */
export const cleanEnch = (itemId: string, data: unknown): Ench | undefined => {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return undefined
  const out: Ench = {}
  for (const [e, lv] of Object.entries(data as Record<string, unknown>)) {
    const d = ENCHANT_REGISTRY.get(e)
    if (!d || typeof lv !== 'number' || !Number.isInteger(lv) || lv < 1 || !canEnchant(itemId, e)) continue
    if (Object.keys(out).some(o => !compatible(o, e))) continue
    out[e] = Math.min(lv, d.max)
  }
  return Object.keys(out).length ? out : undefined
}

/** a name from the anvil: printable, trimmed, at most NAME_LIMIT characters ('' = none) */
export const cleanName = (s: unknown) => (typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, NAME_LIMIT) : '')

// ------------------------------------------------------------ the enchanting altar

/** how well an item takes enchantments at the altar (0 = it cannot go on the altar) */
export const enchantability = (itemId: string) => {
  if (itemId === 'book') return 1
  const it = ITEM_REGISTRY.get(itemId)
  if (!it) return 0
  if (it.tool) return ENCHANTABILITY.tools[it.tool.tier] ?? 1
  if (it.armor) {
    const tier = ARMOR_TIERS.find(t => itemId.startsWith(`${t.prefix}_`))
    return (tier && ENCHANTABILITY.armor[tier.id]) || 1
  }
  if (it.use === 'bow') return 1
  return 0
}

/** enchantments the altar may pick for an item (no treasures; a book takes any) */
const altarPool = (itemId: string, treasure: boolean) =>
  ENCHANTS.filter(d => (treasure || !d.treasure) && (itemId === 'book' || d.on.some(g => groupsOf(itemId).has(g))))

/** may this stack go on the altar? one item, not enchanted yet, something can go on it */
export const altarAccepts = (s: Stack | null | undefined): s is Stack =>
  !!s && s.count === 1 && !isEnchanted(s) && enchantability(s.id) > 0 && altarPool(s.id, false).length > 0

/**
 * Pick enchantments for an item at a given altar level (Java-like: the item's enchantability nudges
 * the level, the first pick is weighted by rarity, more may follow while the level halves).
 * treasure: chest finds may also be treasures and curses.
 */
export const rollEnchants = (itemId: string, power: number, r: () => number, treasure = false): Ench => {
  const e = enchantability(itemId) || 1
  const q = Math.floor(e / 4) + 1
  let p = power + 1 + Math.floor(r() * q) + Math.floor(r() * q)
  p = Math.max(1, Math.round(p * (1 + (r() + r() - 1) * 0.15)))
  const pool = altarPool(itemId, treasure)
  const out: Ench = {}
  const pick = (budget: number) => {
    const list: [EnchantData, number][] = []
    let total = 0
    for (const d of pool) {
      if (out[d.id] || Object.keys(out).some(o => !compatible(o, d.id))) continue
      let level = 0
      for (let l = d.max; l >= 1; l--)
        if (minCost(d, l) <= budget) {
          level = l
          break
        }
      if (!level) continue
      list.push([d, level])
      total += d.weight
    }
    if (!list.length) return false
    let x = r() * total
    for (const [d, level] of list) {
      if ((x -= d.weight) > 0) continue
      out[d.id] = level
      return true
    }
    out[list[list.length - 1][0].id] = list[list.length - 1][1]
    return true
  }
  if (!pick(p)) return out
  while (r() < (p + 1) / 50) {
    p = Math.floor(p / 2)
    if (!pick(p)) break
  }
  return out
}

/** a small stable hash of a string */
const strHash = (s: string) => {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return h >>> 0
}

export type Offer = { cost: number; ench: Ench }
/**
 * The altar's three offers for the item on it: levels from the bookshelves (up to 15 count) and the
 * player's enchanting seed; null when the item cannot be enchanted. The same seed, item and
 * shelves always give the same offers (reopening does not reroll them).
 */
export const altarOffers = (seed: number, s: Stack | null | undefined, shelves: number): Offer[] | null => {
  if (!altarAccepts(s)) return null
  const n = Math.max(0, Math.min(MAX_SHELVES, Math.floor(shelves)))
  const r = rng(hash32(seed ^ strHash(s.id) ^ Math.imul(n + 1, 0x9e3779b1)))
  const top = Math.min(30, 4 + n + Math.floor(r() * (Math.floor(n / 2) + 5)))
  const costs = [Math.max(1, Math.round(top * 0.3)), Math.max(2, Math.round(top * 0.65)), Math.max(3, top)]
  return costs.map(cost => ({ cost, ench: rollEnchants(s.id, cost, r) }))
}

/**
 * Bookshelves powering an altar at (x, y, z): the ring two blocks out, at the altar's level and one
 * above, each with an open (air) block between it and the altar. At most 15 count. Server and
 * browser count the same way (the browser shows the offers before asking).
 */
export const countShelves = (get: (x: number, y: number, z: number) => number, x: number, y: number, z: number) => {
  let n = 0
  for (let dz = -2; dz <= 2; dz++)
    for (let dx = -2; dx <= 2; dx++) {
      if (Math.abs(dx) < 2 && Math.abs(dz) < 2) continue
      for (let dy = 0; dy <= 1; dy++) {
        if (get(x + dx, y + dy, z + dz) !== B.bookshelf) continue
        if (get(x + Math.trunc(dx / 2), y + dy, z + Math.trunc(dz / 2)) !== B.air) continue
        n++
      }
    }
  return Math.min(MAX_SHELVES, n)
}

/** the seed after an enchantment (new offers next time; the same on server and browser) */
export const nextSeed = (seed: number) => hash32(seed + 0x6d2b79f5) >>> 0

/** what enchanting a stack with these enchantments makes (a book becomes an enchanted book) */
export const enchanted = (s: Stack, ench: Ench): Stack => (s.id === 'book' ? { id: ENCHANTED_BOOK, count: 1, ench: { ...ench } } : { ...s, ench: { ...ench } })

// ------------------------------------------------------------ anvil

/** what repairs an item at the anvil (its tool tier's or armour's material) */
export const repairMaterials = (itemId: string): string[] => {
  const it = ITEM_REGISTRY.get(itemId)
  if (it?.tool) {
    const tier = TOOL_TIERS.find(t => t.id === it.tool!.tier)
    return tier ? resolveIngredient(tier.material) : []
  }
  if (it?.armor) {
    const tier = ARMOR_TIERS.find(t => itemId.startsWith(`${t.prefix}_`))
    return tier ? resolveIngredient(tier.material) : []
  }
  if (itemId === 'shears') return ['iron_ingot']
  if (it?.use === 'shield') return resolveIngredient('#planks')
  if (it?.use === 'bow') return ['string']
  return []
}

export type AnvilResult = {
  out: Stack
  /** levels it costs */
  cost: number
  /** how many of the right-hand stack it uses */
  uses: number
  /** too dear: the anvil refuses */
  tooCostly: boolean
}

/**
 * The anvil with `left` and `right` in its slots and `rename` typed in (undefined = keep the name):
 * repair, combine, apply a book, rename. Null when nothing would change.
 */
export const anvilResult = (left: Stack | null | undefined, right: Stack | null | undefined, rename?: string): AnvilResult | null => {
  if (!left) return null
  const out: Stack = { ...left }
  if (left.ench) out.ench = { ...left.ench }
  let cost = 0
  let uses = 0
  let changed = false
  const dur = durabilityOf(left.id)
  const lw = left.work ?? 0
  let rw = 0
  if (right) {
    const mats = repairMaterials(left.id)
    if (dur > 0 && (left.damage ?? 0) > 0 && mats.includes(right.id)) {
      // each unit of the material mends a quarter
      const per = Math.max(1, Math.floor(dur / 4))
      let dmg = left.damage ?? 0
      while (dmg > 0 && uses < right.count) {
        dmg = Math.max(0, dmg - per)
        uses++
      }
      if (dmg > 0) out.damage = dmg
      else delete out.damage
      cost += uses
      changed = true
    } else if ((right.id === left.id || right.id === ENCHANTED_BOOK) && left.count === 1 && right.count === 1) {
      const book = right.id === ENCHANTED_BOOK
      rw = right.work ?? 0
      uses = 1
      if (!book && dur > 0 && (left.damage ?? 0) > 0) {
        // two worn ones: their uses left added up, and a bit more
        const keep = dur - (left.damage ?? 0) + (dur - (right.damage ?? 0)) + Math.floor(dur * 0.12)
        const dmg = Math.max(0, dur - keep)
        if (dmg > 0) out.damage = dmg
        else delete out.damage
        cost += 2
        changed = true
      }
      for (const [e, lv] of Object.entries(right.ench ?? {})) {
        const d = ENCHANT_REGISTRY.get(e)
        if (!d || !canEnchant(left.id, e)) continue
        const has = out.ench ?? {}
        if (Object.keys(has).some(o => !compatible(o, e))) {
          cost += 1
          continue
        }
        const cur = has[e] ?? 0
        // the same level twice makes the next level up; otherwise the better one stays
        const level = cur === lv ? Math.min(d.max, lv + 1) : Math.max(cur, lv)
        if (level === cur) continue
        out.ench = { ...has, [e]: level }
        cost += Math.max(1, Math.floor((level * priceOf(d)) / (book ? 2 : 1)))
        changed = true
      }
      if (!changed) return null
    } else return null
  }
  if (rename !== undefined && maxStackOf(left.id) === 1) {
    const name = cleanName(rename)
    if (name !== (left.name ?? '')) {
      if (name) out.name = name
      else delete out.name
      cost += 1
      changed = true
    }
  }
  if (!changed) return null
  cost += 2 ** lw - 1 + (2 ** rw - 1)
  out.work = Math.max(lw, rw) + 1
  return { out, cost, uses, tooCostly: cost >= MAX_ANVIL_COST }
}

/** an anvil chips with use: this chance per job (anvil -> chipped -> damaged -> gone) */
export const ANVIL_CHIP_CHANCE = 0.12

// ------------------------------------------------------------ grindstone

export type GrindResult = {
  out: Stack
  /** experience given back: between half and all of this */
  xp: number
}

/** the experience an enchantment is worth at the grindstone (its table level) */
const worth = (e: string, level: number) => {
  const d = ENCHANT_REGISTRY.get(e)
  return d ? minCost(d, level) : 0
}

/**
 * The grindstone with one or two items: enchantments come off (curses stay) and give experience
 * back; two of the same item that wears become one, mended a little. Null when nothing would change.
 */
export const grindResult = (a: Stack | null | undefined, b: Stack | null | undefined): GrindResult | null => {
  const items = [a, b].filter((s): s is Stack => !!s)
  if (!items.length) return null
  let xp = 0
  const curses: Ench = {}
  for (const s of items)
    for (const [e, lv] of Object.entries(s.ench ?? {})) {
      if (ENCHANT_REGISTRY.get(e)?.curse) curses[e] = Math.max(curses[e] ?? 0, lv)
      else xp += worth(e, lv)
    }
  const first = items[0]
  let out: Stack
  if (items.length === 2) {
    const [x, y] = items
    const dur = durabilityOf(x.id)
    if (x.id !== y.id || x.count !== 1 || y.count !== 1 || dur <= 0) return null
    const keep = dur - (x.damage ?? 0) + (dur - (y.damage ?? 0)) + Math.floor(dur * 0.05)
    out = { id: x.id, count: 1 }
    const dmg = Math.max(0, dur - keep)
    if (dmg > 0) out.damage = dmg
  } else {
    if (xp <= 0) return null
    out = { ...first }
    delete out.ench
    delete out.work
  }
  if (first.name) out.name = first.name
  if (Object.keys(curses).length) out.ench = curses
  else if (out.id === ENCHANTED_BOOK) out = { id: 'book', count: 1 }
  return { out, xp }
}

// ------------------------------------------------------------ finds

/** loot rolled with `enchant` marks gets its enchantments (treasures and curses possible) */
export const enchantFinds = <T extends { id: string; count: number; enchant?: number }>(stacks: T[], random: () => number): Stack[] =>
  stacks.map(s => {
    if (!s.enchant) return { id: s.id, count: s.count }
    const ench = rollEnchants(s.id, s.enchant, random, true)
    if (!Object.keys(ench).length) return { id: s.id, count: s.count }
    return s.id === 'book' ? { id: ENCHANTED_BOOK, count: 1, ench } : { id: s.id, count: 1, ench }
  })

// ------------------------------------------------------------ what they do (numbers)

/** Swiftcut: added to the right tool's mining speed */
export const swiftBonus = (level: number) => (level > 0 ? level * level + 1 : 0)
/** Steadfast: the chance one point of wear is skipped (armour holds less well) */
export const steadfastSkip = (level: number, armour: boolean) => (level > 0 ? (armour ? 0.6 : 1) * (level / (level + 1)) : 0)
/** Keen Edge, Hallowed, Crawlerbane: extra melee damage (before the swing's strength) */
export const meleeBonus = (s: Stack | null | undefined, undead: boolean, crawler: boolean) => {
  const keen = enchLevel(s, 'keen')
  return (keen ? 0.5 + 0.5 * keen : 0) + (undead ? 2.5 * enchLevel(s, 'hallowed') : 0) + (crawler ? 2.5 * enchLevel(s, 'crawlerbane') : 0)
}
/** Longshot: arrow damage factor */
export const longshotFactor = (level: number) => (level > 0 ? 1 + 0.25 * (level + 1) : 1)
/** Bounty: how many times the drops of an ore (random) */
export const bountyFactor = (level: number, random: () => number) => {
  if (level <= 0) return 1
  return Math.max(1, Math.floor(random() * (level + 2)))
}

/** kinds of damage armour enchantments reduce */
export type DamageKind = 'melee' | 'arrow' | 'blast' | 'fire' | 'fall'
/** are all four armour pieces of one material (by its item prefix)? */
export const fullSet = (equip: readonly (Stack | null | undefined)[], prefix: string) => {
  for (let i = 0; i < 4; i++) if (!equip[i]?.id.startsWith(prefix)) return false
  return true
}
/** a full set of cinderinum: fire and lava cannot hurt or light its wearer (players' asks, 2026-12) */
export const fireproofSet = (equip: readonly (Stack | null | undefined)[]) => fullSet(equip, 'cinderinum_')
/** a full set of skymond: its wearer glides like glider wings and falls softly (no flying: client control) */
export const skySet = (equip: readonly (Stack | null | undefined)[]) => fullSet(equip, 'skymond_')
/**
 * The damage factor from the worn armour's protection enchantments: Ward counts for every kind,
 * the special ones double for their kind, Soft Landing triples for falls; at most 80 % off. Fire on a
 * full cinderinum set: nothing at all.
 */
export const protectionFactor = (equip: (Stack | null)[], kind: DamageKind) => {
  if (kind === 'fire' && fireproofSet(equip)) return 0
  let points = 0
  for (let i = 0; i < 4; i++) {
    const s = equip[i]
    if (!s?.ench) continue
    points += enchLevel(s, 'ward')
    if (kind === 'fire') points += 2 * enchLevel(s, 'emberward')
    if (kind === 'blast') points += 2 * enchLevel(s, 'blastward')
    if (kind === 'arrow') points += 2 * enchLevel(s, 'arrowward')
    if (kind === 'fall') points += 3 * enchLevel(s, 'soft_landing')
  }
  return 1 - Math.min(20, points) * 0.04
}
/** the highest level of an enchantment among the worn armour pieces */
export const wornLevel = (equip: (Stack | null)[], e: string) => {
  let best = 0
  for (let i = 0; i < 4; i++) best = Math.max(best, enchLevel(equip[i], e))
  return best
}
/** Bramble: the total level over the armour (each level: 15 % chance to hurt an attacker) */
export const brambleLevel = (equip: (Stack | null)[]) => {
  let n = 0
  for (let i = 0; i < 4; i++) n += enchLevel(equip[i], 'bramble')
  return n
}

/** "Swiftcut III" (roman numerals to X) */
export const enchName = (e: string, level: number) => {
  const d = ENCHANT_REGISTRY.get(e)
  if (!d) return e
  return d.max === 1 ? d.name : `${d.name} ${['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'][level] ?? level}`
}
