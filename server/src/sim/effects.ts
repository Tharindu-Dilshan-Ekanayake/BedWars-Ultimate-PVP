/**
 * Status effects (content phase 9), shared by the server, the browser and tests. A player's effects
 * live in their inventory (`effects`: id -> amplifier and the world time they end), so they are
 * saved, sent to the owner with the inventory, and decided by the server in multiplayer. What they
 * do:
 *
 *  - the server: Might / Frailty (melee damage), Toughness (damage taken), Invisibility (monsters
 *    ignore the player), Fire Ward (fireballs), Luck (more chest loot);
 *  - the browser, which simulates the player's own body and health: Swiftness / Sluggishness (walking),
 *    Leaping, Haste / Weariness (mining), Regeneration, Poison, Withering, Hunger, Absorption,
 *    Healing / Harming (at once), Saturation, Fire Ward (lava, burning), Gills (air), Night Sight,
 *    Darkness, Levitation, Feather Fall, Burning.
 *
 * The numbers follow the classic rules (level I = amplifier 0).
 */
import { EFFECT_REGISTRY, type ItemEffect } from './content/index.ts'

export type Effects = Record<string, { a: number; t: number }>

/** level of an effect at world time `now` (0 = none) */
export const effectLevel = (fx: Effects | undefined, id: string, now: number) => {
  const e = fx?.[id]
  return e && e.t > now ? e.a + 1 : 0
}

/** give an effect: a stronger one replaces a weaker one; the same level lasts the longer of the two */
export const addEffect = (fx: Effects, id: string, amp: number, seconds: number, now: number) => {
  const d = EFFECT_REGISTRY.get(id)
  if (!d || d.instant || seconds <= 0) return false
  const cur = fx[id]
  const until = now + seconds
  if (!cur || cur.t <= now || amp > cur.a || (amp === cur.a && until > cur.t)) {
    fx[id] = { a: Math.max(0, Math.min(9, Math.floor(amp))), t: until }
    return true
  }
  return false
}

/** drop effects that ran out; true when something went */
export const pruneEffects = (fx: Effects, now: number) => {
  let changed = false
  for (const id in fx)
    if (fx[id].t <= now) {
      delete fx[id]
      changed = true
    }
  return changed
}

/** clean effects from a save or a message */
export const cleanEffects = (data: unknown): Effects => {
  const out: Effects = {}
  if (!data || typeof data !== 'object' || Array.isArray(data)) return out
  for (const [id, v] of Object.entries(data as Record<string, unknown>)) {
    const e = v as { a?: unknown; t?: unknown }
    if (!EFFECT_REGISTRY.has(id) || typeof e?.a !== 'number' || typeof e?.t !== 'number' || !Number.isFinite(e.t)) continue
    out[id] = { a: Math.max(0, Math.min(9, Math.floor(e.a))), t: e.t }
  }
  return out
}

/** the effects to show (not hidden ones), strongest first */
export const shownEffects = (fx: Effects | undefined, now: number) =>
  Object.entries(fx ?? {})
    .filter(([id, e]) => e.t > now && !EFFECT_REGISTRY.get(id)?.hidden)
    .map(([id, e]) => ({ id, level: e.a + 1, left: e.t - now }))
    .sort((a, b) => b.left - a.left)

/** give the lasting effects of an item / mob list; returns the instant ones (healing, harming, saturation) */
export const applyEffects = (fx: Effects, list: ItemEffect[] | undefined, now: number, random: () => number = Math.random, scale = 1) => {
  const instant: { id: string; amp: number; scale: number }[] = []
  for (const e of list ?? []) {
    if (e.chance !== undefined && random() >= e.chance) continue
    const d = EFFECT_REGISTRY.get(e.id)
    if (!d) continue
    if (d.instant) instant.push({ id: e.id, amp: e.amp ?? 0, scale })
    else addEffect(fx, e.id, e.amp ?? 0, e.seconds * scale, now)
  }
  return instant
}

// ------------------------------------------------------------ numbers

/** walking speed factor: Swiftness +20 % a level, Sluggishness -15 % a level */
export const speedFactor = (fx: Effects | undefined, now: number) =>
  (1 + 0.2 * effectLevel(fx, 'speed', now)) * Math.max(0.1, 1 - 0.15 * effectLevel(fx, 'slowness', now))
/** Leaping: extra jump speed (blocks per second) */
export const jumpBonus = (fx: Effects | undefined, now: number) => 1.4 * effectLevel(fx, 'jump_boost', now)
/** mining speed factor: Haste +20 % a level, Weariness x 0.3 a level */
export const miningFactor = (fx: Effects | undefined, now: number) =>
  (1 + 0.2 * effectLevel(fx, 'haste', now)) * Math.pow(0.3, Math.min(4, effectLevel(fx, 'mining_fatigue', now)))
/** melee damage added: Might +3 a level, Frailty -4 a level */
export const meleeEffectBonus = (fx: Effects | undefined, now: number) => 3 * effectLevel(fx, 'strength', now) - 4 * effectLevel(fx, 'weakness', now)
/** damage factor from Toughness: 20 % less a level */
export const resistanceFactor = (fx: Effects | undefined, now: number) => Math.max(0, 1 - 0.2 * effectLevel(fx, 'resistance', now))
/** Healing at once: 4 x 2^amp health (Harming: 6 x 2^amp damage); the undead take them the other way round */
export const instantAmount = (id: string, amp: number) => (id === 'instant_health' ? 4 : 6) * 2 ** amp
/** seconds between regeneration / poison / withering ticks */
export const tickSeconds = (id: string, level: number) => {
  const base = id === 'regeneration' ? 2.5 : id === 'poison' ? 1.25 : 2
  return base / 2 ** Math.max(0, level - 1)
}
/** Absorption: extra health (golden hearts) */
export const absorptionHealth = (level: number) => 4 * level
