import { createHash } from 'node:crypto'
import { BLOXITY_API_URL, BLOXITY_GAME_SLUG } from './env.ts'

/** What the server knows about a connected player after verification. */
export type VerifiedPlayer = {
  /** 'legion_<accountId>' for a verified account, 'guest_<sessionId>' otherwise */
  playerId: string
  /** Boxity account id (token sub) or null for guests */
  accountId: string | null
  username: string
  displayName: string
  guest: boolean
  /** Boxity guest ids this browser played as before signing in (progress carry-over) */
  carriedFrom: string[]
}

type VerifyResponse = {
  valid?: boolean
  user?: { _id?: string; username?: string; displayName?: string }
  carriedFrom?: string[]
}

const VERIFY_TIMEOUT_MS = 8000

/**
 * Verify a Boxity game token with the platform. The server trusts ONLY the
 * user returned here; a missing or refused token makes the player a guest
 * with an id the SERVER makes. Never decode the token locally.
 */
export const verifyGameToken = async (
  token: unknown
): Promise<{ accountId: string; username: string; displayName: string; carriedFrom: string[] } | null> => {
  if (typeof token !== 'string' || !token || token.length > 4096) return null
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), VERIFY_TIMEOUT_MS)
  try {
    const res = await fetch(`${BLOXITY_API_URL}/v1/auth/game-token/verify`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ gameSlug: BLOXITY_GAME_SLUG }),
      signal: ctrl.signal
    })
    if (!res.ok) return null
    const data = (await res.json().catch(() => null)) as VerifyResponse | null
    const id = data?.user?._id
    if (!data?.valid || typeof id !== 'string' || !id) return null
    const username = safeName(data.user?.username) || `player_${id.slice(-6)}`
    return {
      accountId: id,
      username,
      displayName: safeName(data.user?.displayName) || username,
      carriedFrom: Array.isArray(data.carriedFrom)
        ? data.carriedFrom.filter(v => typeof v === 'string').slice(0, 5)
        : []
    }
  } catch (e) {
    console.warn('[bloxity] token verify failed:', (e as Error).message)
    return null
  } finally {
    clearTimeout(timer)
  }
}

/** Display-only names: letters, digits, _ . - and spaces, max 24 chars. */
export const safeName = (v: unknown): string =>
  typeof v === 'string'
    ? v.replace(/[^\w .\-]/g, '').trim().slice(0, 24)
    : ''

/** Guest identity the SERVER makes; never from a client-sent id. */
export const guestPlayer = (sessionId: string, guestName: unknown): VerifiedPlayer => {
  const name = safeName(guestName) || `Guest ${sessionId.slice(0, 4)}`
  return {
    playerId: `guest_${sessionId}`,
    accountId: null,
    username: name,
    displayName: name,
    guest: true,
    carriedFrom: []
  }
}

/** a guest secret: made once by the player's browser and kept there (client bloxity/index.ts guestKey) */
const GUEST_SECRET_RE = /^[A-Za-z0-9_-]{32,64}$/

/**
 * The progress key of a guest whose browser keeps a guest secret: their inventory, island and place come
 * back on their next visit from that browser, as an account's do. Only a hash of the secret is used (the
 * key is kept in saves and shown to others as an island's owner), so it never lets anyone else play as
 * them. null: no secret (that guest's progress lasts one visit).
 */
export const deviceGuestKey = (secret: unknown): string | null =>
  typeof secret === 'string' && GUEST_SECRET_RE.test(secret)
    ? `guest_${createHash('sha256').update(`minebuild-guest:${secret}`).digest('hex').slice(0, 32)}`
    : null

/**
 * verifyGameToken for menu requests (My Worlds, rename, pin): a verified token is remembered for
 * a minute, so a menu refreshing every few seconds does not ask Boxity each time. Room joins
 * always verify (verifyGameToken).
 */
const TOKEN_CACHE_MS = 60_000
const TOKEN_CACHE_MAX = 5000
const tokenCache = new Map<string, { at: number; account: Awaited<ReturnType<typeof verifyGameToken>> }>()
export const verifyGameTokenCached = async (token: unknown) => {
  if (typeof token !== 'string' || !token) return null
  const hit = tokenCache.get(token)
  if (hit && Date.now() - hit.at < TOKEN_CACHE_MS) return hit.account
  const account = await verifyGameToken(token)
  // only good answers are kept: a refused token is asked again (it may be a fresh sign-in)
  if (account) {
    if (tokenCache.size >= TOKEN_CACHE_MAX) tokenCache.delete(tokenCache.keys().next().value as string)
    tokenCache.set(token, { at: Date.now(), account })
  }
  return account
}
