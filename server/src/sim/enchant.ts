/**
 * Enchantment rules, shared by the server and the browser: which enchantments go on which items
 * (groupsOf, canEnchant, compatible), cleaning them from a message (cleanEnch) and what they do in
 * numbers (the helpers at the end, used by session.ts and the browser's controls). In a match they
 * come from the shop (the bows, the knockback stick) and the Sharp Blades upgrade.
 */
import { ENCHANT_REGISTRY, ITEM_REGISTRY, type EnchantGroup } from './content/index.ts'

/** enchantments on a stack: id -> level */
export type Ench = Record<string, number>
type Stack = { id: string; count: number; damage?: number; ench?: Ench }
export const ENCHANTED_BOOK = 'enchanted_book'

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

/** Keen Edge, Hallowed, Crawlerbane: extra melee damage (before the swing's strength) */
export const meleeBonus = (s: Stack | null | undefined, undead: boolean, crawler: boolean) => {
  const keen = enchLevel(s, 'keen')
  return (keen ? 0.5 + 0.5 * keen : 0) + (undead ? 2.5 * enchLevel(s, 'hallowed') : 0) + (crawler ? 2.5 * enchLevel(s, 'crawlerbane') : 0)
}
/** Longshot: arrow damage factor */
export const longshotFactor = (level: number) => (level > 0 ? 1 + 0.25 * (level + 1) : 1)

/** kinds of damage armour enchantments reduce */
export type DamageKind = 'melee' | 'arrow' | 'blast' | 'fire' | 'fall'
/** are all four armour pieces of one material (by its item prefix)? */
export const fullSet = (equip: readonly (Stack | null | undefined)[], prefix: string) => {
  for (let i = 0; i < 4; i++) if (!equip[i]?.id.startsWith(prefix)) return false
  return true
}
/** a full set of cinderinum: fire and lava cannot hurt or light its wearer (players' asks, 2026-12) */
export const fireproofSet = (equip: readonly (Stack | null | undefined)[]) => fullSet(equip, 'cinderinum_')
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

/** "Swiftcut III" (roman numerals to X) */
export const enchName = (e: string, level: number) => {
  const d = ENCHANT_REGISTRY.get(e)
  if (!d) return e
  return d.max === 1 ? d.name : `${d.name} ${['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'][level] ?? level}`
}
