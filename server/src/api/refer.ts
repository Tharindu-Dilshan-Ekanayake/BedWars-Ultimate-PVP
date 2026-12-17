/**
 * Invite a friend (sim/refer.ts): the account's friend code, entering a friend's code, and the jade
 * single player hands out (multiplayer hands it out itself when a signed-in player joins a world).
 *
 *   GET  /api/me/refer          { code, friends, earned, waiting, usedCode, reward, maxFriends }
 *   POST /api/me/refer/use      { code } -> { result: 'ok' | 'own' | 'mutual' | 'used' | 'unknown' }
 *   POST /api/me/refer/claim    -> { jade }: the jade waiting, marked handed out (the client puts it
 *                               in its single player inventory: single player is the player's own)
 *
 * All need the Boxity game token; only the account id it stands for is used.
 */
import { createEndpoint } from 'colyseus'
import { verifyGameTokenCached } from '../bloxity/auth.ts'
import { FRIEND_CODE_RE, getStore } from '../persist/index.ts'
import { FRIEND_JADE, FRIEND_MAX } from '../sim/refer.ts'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })

type Ctx = { request?: Request; body?: unknown }

// per account: 20 requests, refilled one each 3 s (a code typed wrong a few times is fine; guessing is not)
const RATE_BURST = 20
const RATE_PER_S = 1 / 3
const buckets = new Map<string, { tokens: number; at: number }>()
const allow = (key: string) => {
  const now = Date.now()
  const b = buckets.get(key) ?? { tokens: RATE_BURST, at: now }
  b.tokens = Math.min(RATE_BURST, b.tokens + ((now - b.at) / 1000) * RATE_PER_S)
  b.at = now
  if (buckets.size > 20000) buckets.clear()
  buckets.set(key, b)
  if (b.tokens < 1) return false
  b.tokens -= 1
  return true
}

/** the account key of a verified token ('legion_<account id>'), or a ready error */
const account = async (ctx: Ctx): Promise<string | Response> => {
  const header = ctx.request?.headers.get('authorization') ?? ''
  const token = header.startsWith('Bearer ') ? header.slice(7) : ''
  const verified = await verifyGameTokenCached(token)
  if (!verified) return json(401, { error: 'sign in to use this' })
  const key = `legion_${verified.accountId}`
  if (!allow(key)) return json(429, { error: 'too many requests' })
  return key
}

const failed = (what: string, e: unknown) => {
  console.warn(`[refer] ${what} failed:`, (e as Error).message)
  return json(503, { error: 'invites unavailable' })
}

const info = createEndpoint('/api/me/refer', { method: 'GET' }, async ctx => {
  const key = await account(ctx as Ctx)
  if (typeof key !== 'string') return key
  try {
    const f = await (await getStore()).friendInfo(key)
    return json(200, { code: f.code, friends: f.friends, earned: f.owed, waiting: Math.max(0, f.owed - f.paid), usedCode: f.usedCode, reward: FRIEND_JADE, maxFriends: FRIEND_MAX })
  } catch (e) {
    return failed('info', e)
  }
})

const use = createEndpoint('/api/me/refer/use', { method: 'POST' }, async ctx => {
  const key = await account(ctx as Ctx)
  if (typeof key !== 'string') return key
  const b = ((ctx as Ctx).body && typeof (ctx as Ctx).body === 'object' ? (ctx as Ctx).body : {}) as Record<string, unknown>
  // typed by a person: spaces, dashes and small letters are fine
  const code = String(b.code ?? '').toUpperCase().replace(/[\s-]/g, '')
  if (!FRIEND_CODE_RE.test(code)) return json(200, { result: 'unknown' })
  try {
    const result = await (await getStore()).friendUse(key, code, FRIEND_JADE, FRIEND_MAX)
    if (result === 'ok') console.log(`[refer] ${key} used a friend code`)
    return json(200, { result })
  } catch (e) {
    return failed('use', e)
  }
})

const claim = createEndpoint('/api/me/refer/claim', { method: 'POST' }, async ctx => {
  const key = await account(ctx as Ctx)
  if (typeof key !== 'string') return key
  try {
    return json(200, { jade: await (await getStore()).friendClaim(key) })
  } catch (e) {
    return failed('claim', e)
  }
})

export const referEndpoints = { referInfo: info, referUse: use, referClaim: claim }
