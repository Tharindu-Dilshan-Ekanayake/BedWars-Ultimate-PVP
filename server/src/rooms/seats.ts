/**
 * Seats, membership and the queue: the rules shared by the world room (who may come in) and the
 * menu API (Quick Play, queue position, seat offers). All settings can be changed with env vars.
 *
 * - MAX_ONLINE players online per world; RESERVED_SEATS of them are kept for the world's members,
 *   the rest (PUBLIC_SEATS) are open to anyone. Capacity counts online players only.
 * - Member: played MEMBER_SECONDS in the world, joined with the creator's invite code, or made it.
 * - A full world has a queue: members first, then whoever came first. When a seat frees up the
 *   next player gets an offer held for QUEUE_OFFER_MS; they join themselves (matchmaker, world id).
 * - Worlds nobody played in for ACTIVE_MS are inactive: not in Browse or Quick Play, members only.
 */
import type { PlayerRecord } from '../persist/index.ts'
export { QUEUE_STALE_MS } from '../persist/types.ts'

const envInt = (name: string, fallback: number, lo: number, hi: number) => {
  const raw = process.env[name]
  const v = raw === undefined || raw === '' ? NaN : Number(raw)
  return Math.min(hi, Math.max(lo, Math.round(Number.isFinite(v) ? v : fallback)))
}

/** max ONLINE players per world */
export const MAX_ONLINE = envInt('WORLD_MAX_ONLINE', 25, 2, 100)
/** seats only the world's members can take */
export const RESERVED_SEATS = envInt('WORLD_RESERVED_SEATS', 5, 0, MAX_ONLINE - 1)
/** seats anyone can take */
export const PUBLIC_SEATS = MAX_ONLINE - RESERVED_SEATS
/** playtime that makes a player a member of a world */
export const MEMBER_SECONDS = envInt('WORLD_MEMBER_HOURS', 2, 0, 1000) * 3600
/** no players for this long: the world is inactive */
export const ACTIVE_MS = envInt('WORLD_INACTIVE_DAYS', 14, 1, 3650) * 24 * 3600 * 1000
/** no input for this long: the player is kicked to free the seat */
export const AFK_MS = envInt('WORLD_AFK_SECONDS', 600, 5, 86400) * 1000
/** a seat offered to the next player in the queue is held this long */
export const QUEUE_OFFER_MS = envInt('WORLD_QUEUE_OFFER_SECONDS', 30, 3, 600) * 1000

export const isMember = (rec: Pick<PlayerRecord, 'member' | 'playtime'> | null | undefined, key: string | null, creator: string | null | undefined) =>
  !!key && (key === creator || rec?.member === true || (rec?.playtime ?? 0) >= MEMBER_SECONDS)

/** the seats a player may take: members also the reserved ones; `cap`: a world with that many seats, none reserved (Build Ground) */
export const seatLimit = (member: boolean, cap?: number) => (cap !== undefined ? cap : member ? MAX_ONLINE : PUBLIC_SEATS)

export type Waiting = { key: string; member: boolean; since: number; offerUntil: number }

/** queue order: members first, then whoever came first */
export const queueOrder = (a: Waiting, b: Waiting) => Number(b.member) - Number(a.member) || a.since - b.since

/**
 * The queued players to offer a seat now: walking the queue in order, people online and offers
 * still held take seats; the next player gets one while one they may use is free.
 */
export const planOffers = (entries: Waiting[], online: number, now: number) => {
  let taken = online + entries.filter(e => e.offerUntil > now).length
  const out: string[] = []
  for (const e of [...entries].sort(queueOrder)) {
    if (e.offerUntil > now) continue
    if (taken < seatLimit(e.member)) {
      out.push(e.key)
      taken++
    }
  }
  return out
}

/**
 * May this player take a seat now? `online` counts the players already in (and joins already let
 * in). Seats held for offered players count as taken; without an offer, a queued player who goes
 * first (any member, or anyone when this player is not a member) is let in before them.
 */
export const mayTakeSeat = (key: string | null, member: boolean, online: number, entries: Waiting[], now: number, cap?: number) => {
  const held = entries.filter(e => e.key !== key && e.offerUntil > now).length
  if (online + held >= seatLimit(member, cap)) return false
  const mine = key ? entries.find(e => e.key === key) : undefined
  if (mine && mine.offerUntil > now) return true
  return !entries.some(e => e.key !== key && e.offerUntil <= now && (e.member || !member))
}

/** minutes until a seat for the player at this queue position, from how often players left lately */
export const estimateWait = (position: number, leaves: number[], now: number) => {
  const recent = leaves.filter(t => now - t < 3600_000).sort((a, b) => a - b)
  if (recent.length < 2) return null
  const interval = (now - recent[0]) / recent.length
  return Math.min(120, Math.max(1, Math.ceil((position * interval) / 60000)))
}
