/**
 * HTTP endpoints for the multiplayer menu (Boxity: <id>.host.bloxity.io is for HTTP API calls;
 * the game socket always goes through the matchmaker). Any pod answers: everything is read from
 * the shared store. CORS and OPTIONS come from Colyseus's router.
 *
 *   GET  /api/worlds/browse            active worlds (played in the last 14 days), most online first
 *   GET  /api/worlds/info?ids=W01,W05  these worlds (public details)
 *   GET  /api/me/worlds                the player's worlds with their private name / pin   (token)
 *   POST /api/me/world                 { worldId, nickname?, pinned? } change those           (token)
 *   GET  /api/rooms/worlds?ids=a,b     the world each live room runs (Join Friend)           (token)
 *   GET  /api/quickplay?exclude=W05    the busiest active world with a free public seat and no queue,
 *                                      or { create: true } when every active world is full
 *   POST /api/quickplay/oneblock       { guestKey?, home?, exclude? } One Block's: first the world with the
 *                                      player's island (the account's, token optional; else this browser
 *                                      guest's; else `home`), then as Quick Play (a POST: the guest secret
 *                                      rides in the body, never in an address)
 *   POST /api/queue                    { worldId, invite? } wait for a seat / still waiting: position,
 *                                      wait estimate, and a seat offer when it is the player's turn (token)
 *   POST /api/queue/leave              { worldId } stop waiting                               (token)
 *   POST /api/worlds/reserve           { publicName, mode, difficulty } a new private server: its address (W12-7KQ) now,
 *                                      before anyone plays; its first room loads it  (token optional)
 *
 * The token is the Boxity game token (Authorization: Bearer ...), verified with Boxity; only the
 * account id it returns is used. The invite code is only ever sent to the world's creator.
 */
import { createEndpoint } from 'colyseus'
import { deviceGuestKey, verifyGameTokenCached } from '../bloxity/auth.ts'
import { DEFAULT_WORLD, getStore, newInviteCode, worldDifficultyOf, worldModeOf, WORLD_ID_RE, type PlayerWorldPatch, type WorldSummary } from '../persist/index.ts'
import { GEN_GROUND, GEN_LATEST, GEN_VOID } from '../sim/worldgen.ts'
import { ROOM_SEATS } from '../sim/ground.ts'
import { START_TIME } from '../sim/time.ts'
import {
  ACTIVE_MS,
  MAX_ONLINE,
  PUBLIC_SEATS,
  QUEUE_OFFER_MS,
  estimateWait,
  isMember,
  planOffers,
  queueOrder
} from '../rooms/seats.ts'
const BROWSE_LIMIT = 50
/** active worlds read for Browse (sorted by online here; busy worlds are always recently active) */
const BROWSE_SCAN = 200
const BROWSE_CACHE_MS = 3000
const MY_WORLDS_LIMIT = 100
const MAX_IDS = 20
const ROOM_ID_RE = /^[A-Za-z0-9_-]{1,40}$/
const MAX_NICKNAME = 32
// per account: 30 requests, refilled 3 per second
const RATE_BURST = 30
const RATE_PER_S = 3

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })

type Ctx = { request?: Request; body?: unknown }

const queryList = (ctx: Ctx, name: string) => {
  try {
    const v = new URL(ctx.request?.url ?? '', 'http://x').searchParams.get(name) ?? ''
    return v.split(',').map(s => s.trim()).filter(Boolean)
  } catch {
    return []
  }
}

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

/** the player key ('legion_<account id>') of a verified token, or a ready error response */
const account = async (ctx: Ctx): Promise<string | Response> => {
  const header = ctx.request?.headers.get('authorization') ?? ''
  const token = header.startsWith('Bearer ') ? header.slice(7) : ''
  const verified = await verifyGameTokenCached(token)
  if (!verified) return json(401, { error: 'sign in to use this' })
  const key = `legion_${verified.accountId}`
  if (!allow(key)) return json(429, { error: 'too many requests' })
  return key
}

/** the public view of a world */
const publicWorld = (w: WorldSummary) => ({ worldId: w.worldId, publicName: w.publicName, online: w.online, mode: w.mode, difficulty: w.difficulty })

/** a nickname as stored ('' = none): no control characters or markup, 32 characters at most */
const cleanNickname = (v: unknown) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, MAX_NICKNAME) : '')

let browseCache: { at: number; body: unknown } | null = null

const browse = createEndpoint('/api/worlds/browse', { method: 'GET' }, async () => {
  if (browseCache && Date.now() - browseCache.at < BROWSE_CACHE_MS) return json(200, browseCache.body)
  try {
    const store = await getStore()
    // private servers are never listed
    const worlds = (await store.activeWorlds(Date.now() - ACTIVE_MS, BROWSE_SCAN))
      .filter(w => !w.private)
      .sort((a, b) => b.online - a.online || b.lastActiveAt - a.lastActiveAt)
      .slice(0, BROWSE_LIMIT)
      .map(publicWorld)
    const body = { maxOnline: MAX_ONLINE, publicSeats: PUBLIC_SEATS, worlds }
    browseCache = { at: Date.now(), body }
    return json(200, body)
  } catch (e) {
    console.warn('[menu] browse failed:', (e as Error).message)
    return json(503, { error: 'worlds unavailable' })
  }
})

const info = createEndpoint('/api/worlds/info', { method: 'GET' }, async ctx => {
  const ids = [...new Set(queryList(ctx as Ctx, 'ids'))].filter(id => WORLD_ID_RE.test(id)).slice(0, MAX_IDS)
  if (!ids.length) return json(200, { maxOnline: MAX_ONLINE, publicSeats: PUBLIC_SEATS, worlds: [] })
  try {
    const store = await getStore()
    return json(200, { maxOnline: MAX_ONLINE, publicSeats: PUBLIC_SEATS, worlds: (await store.worldSummaries(ids)).map(publicWorld) })
  } catch (e) {
    console.warn('[menu] info failed:', (e as Error).message)
    return json(503, { error: 'worlds unavailable' })
  }
})

const myWorlds = createEndpoint('/api/me/worlds', { method: 'GET' }, async ctx => {
  const key = await account(ctx as Ctx)
  if (typeof key !== 'string') return key
  try {
    const store = await getStore()
    const entries = await store.playerWorlds(key, MY_WORLDS_LIMIT)
    const summaries = new Map((await store.worldSummaries(entries.map(e => e.worldId))).map(w => [w.worldId, w]))
    const worlds = entries
      .filter(e => summaries.has(e.worldId))
      .map(e => {
        const w = summaries.get(e.worldId)!
        return {
          ...publicWorld(w),
          nickname: e.nickname,
          pinned: e.pinned,
          lastPlayed: e.lastPlayed,
          lastVisited: e.lastVisited,
          playtime: e.playtime,
          member: isMember({ member: e.member, playtime: e.playtime }, key, w.creator),
          inactive: w.lastActiveAt < Date.now() - ACTIVE_MS,
          ...(w.private ? { private: true } : {}),
          // the creator shares this code; joining with it is how invites work
          ...(w.creator === key && w.inviteCode ? { invite: `${w.worldId}-${w.inviteCode}` } : {})
        }
      })
      // pinned first, then by last played
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.lastPlayed - a.lastPlayed)
    return json(200, { maxOnline: MAX_ONLINE, publicSeats: PUBLIC_SEATS, worlds })
  } catch (e) {
    console.warn('[menu] my worlds failed:', (e as Error).message)
    return json(503, { error: 'worlds unavailable' })
  }
})

const updateMyWorld = createEndpoint('/api/me/world', { method: 'POST' }, async ctx => {
  const key = await account(ctx as Ctx)
  if (typeof key !== 'string') return key
  const body = ((ctx as Ctx).body ?? {}) as { worldId?: unknown; nickname?: unknown; pinned?: unknown }
  const worldId = typeof body.worldId === 'string' && WORLD_ID_RE.test(body.worldId) ? body.worldId : ''
  if (!worldId) return json(400, { error: 'no such world' })
  const patch: PlayerWorldPatch = {}
  if (body.nickname !== undefined) patch.nickname = cleanNickname(body.nickname)
  if (typeof body.pinned === 'boolean') patch.pinned = body.pinned
  if (patch.nickname === undefined && patch.pinned === undefined) return json(400, { error: 'nothing to change' })
  try {
    const store = await getStore()
    const entry = await store.setPlayerWorld(worldId, key, patch)
    // only worlds the player has played can be renamed or pinned
    if (!entry) return json(404, { error: 'you have not played this world' })
    return json(200, { ok: true, entry })
  } catch (e) {
    console.warn('[menu] update failed:', (e as Error).message)
    return json(503, { error: 'worlds unavailable' })
  }
})

const roomWorlds = createEndpoint('/api/rooms/worlds', { method: 'GET' }, async ctx => {
  const key = await account(ctx as Ctx)
  if (typeof key !== 'string') return key
  const ids = [...new Set(queryList(ctx as Ctx, 'ids'))].filter(id => ROOM_ID_RE.test(id)).slice(0, MAX_IDS)
  if (!ids.length) return json(200, { maxOnline: MAX_ONLINE, publicSeats: PUBLIC_SEATS, rooms: [] })
  try {
    const store = await getStore()
    const map = await store.worldsOfRooms(ids)
    return json(200, { maxOnline: MAX_ONLINE, publicSeats: PUBLIC_SEATS, rooms: [...map].map(([roomId, w]) => ({ roomId, ...publicWorld(w) })) })
  } catch (e) {
    console.warn('[menu] room lookup failed:', (e as Error).message)
    return json(503, { error: 'worlds unavailable' })
  }
})

/** the player key of a valid token, else null (for endpoints anyone may use that do more for a signed-in player) */
const maybeAccount = async (ctx: Ctx): Promise<string | null> => {
  const header = ctx.request?.headers.get('authorization') ?? ''
  const token = header.startsWith('Bearer ') ? header.slice(7) : ''
  if (!token) return null
  const verified = await verifyGameTokenCached(token).catch(() => null)
  const key = verified ? `legion_${verified.accountId}` : null
  return key && allow(key) ? key : null
}

type MenuStore = Awaited<ReturnType<typeof getStore>>

/**
 * One Block's Quick Join: the world with the player's island, the One Block world played last under the
 * first of `keys` that has one (the account's, then this browser guest's); else `hint`, the One Block world
 * this browser remembers. Never a private or excluded one; null: none.
 */
const oneBlockHome = async (store: MenuStore, keys: (string | null)[], hint: string | undefined, exclude: Set<string>) => {
  for (const key of keys) {
    if (!key) continue
    const entries = (await store.playerWorlds(key, MY_WORLDS_LIMIT)).filter(e => !exclude.has(e.worldId))
    if (!entries.length) continue
    const worlds = new Map((await store.worldSummaries(entries.map(e => e.worldId))).map(w => [w.worldId, w]))
    const last = entries.filter(e => worlds.get(e.worldId)?.mode === 'oneblock' && !worlds.get(e.worldId)?.private).sort((a, b) => b.lastPlayed - a.lastPlayed)[0]
    if (last) return worlds.get(last.worldId)!
  }
  if (hint && WORLD_ID_RE.test(hint) && !exclude.has(hint)) {
    const [w] = await store.worldSummaries([hint])
    if (w && w.mode === 'oneblock' && !w.private) return w
  }
  return null
}

/** Quick Play's pick: the busiest active world of `mode` with a free public seat and no queue, or { create: true } */
const busiest = async (store: MenuStore, mode: ReturnType<typeof worldModeOf>, exclude: Set<string>) => {
  const now = Date.now()
  // Build Ground: ROOM_SEATS seats a room (all on the one ground), none reserved
  const seats = mode === 'plots' ? ROOM_SEATS : PUBLIC_SEATS
  const max = mode === 'plots' ? ROOM_SEATS : MAX_ONLINE
  // active worlds with a free public seat; a world with a queue is full for newcomers
  const open = (await store.activeWorlds(now - ACTIVE_MS, BROWSE_SCAN)).filter(w => !w.private && w.mode === mode && !exclude.has(w.worldId) && w.online < seats)
  const queues = open.length ? await store.queueCounts(open.map(w => w.worldId), now) : new Map<string, number>()
  const pick = open.filter(w => !queues.get(w.worldId)).sort((a, b) => b.online - a.online || b.lastActiveAt - a.lastActiveAt)[0]
  return pick ? { maxOnline: max, publicSeats: seats, ...publicWorld(pick) } : { maxOnline: max, publicSeats: seats, create: true as const }
}

const quickPlay = createEndpoint('/api/quickplay', { method: 'GET' }, async ctx => {
  const exclude = new Set(queryList(ctx as Ctx, 'exclude'))
  // Build Ground is the game's one mode (the user, 2026-12-16): only its rooms, whatever an old page asks for
  const mode = worldModeOf('plots')
  try {
    return json(200, await busiest(await getStore(), mode, exclude))
  } catch (e) {
    console.warn('[menu] quick play failed:', (e as Error).message)
    return json(503, { error: 'worlds unavailable' })
  }
})

/**
 * One Block's Quick Join (played online only): back to the player's island, busy or not (a home there
 * takes a reserved seat); else as Quick Play. A POST, so the browser's guest secret stays out of addresses.
 */
const quickPlayOneBlock = createEndpoint('/api/quickplay/oneblock', { method: 'POST' }, async ctx => {
  const body = ((ctx as Ctx).body ?? {}) as { exclude?: unknown; home?: unknown; guestKey?: unknown }
  const exclude = new Set((Array.isArray(body.exclude) ? body.exclude : []).filter((id): id is string => typeof id === 'string' && WORLD_ID_RE.test(id)).slice(0, MAX_IDS))
  try {
    const store = await getStore()
    const guest = deviceGuestKey(body.guestKey)
    const home = await oneBlockHome(store, [await maybeAccount(ctx as Ctx), guest && allow(guest) ? guest : null], typeof body.home === 'string' ? body.home : undefined, exclude)
    if (home) return json(200, { maxOnline: MAX_ONLINE, publicSeats: PUBLIC_SEATS, ...publicWorld(home), home: true })
    return json(200, await busiest(store, 'oneblock', exclude))
  } catch (e) {
    console.warn('[menu] One Block quick play failed:', (e as Error).message)
    return json(503, { error: 'worlds unavailable' })
  }
})

const queueJoin = createEndpoint('/api/queue', { method: 'POST' }, async ctx => {
  const key = await account(ctx as Ctx)
  if (typeof key !== 'string') return key
  const body = ((ctx as Ctx).body ?? {}) as { worldId?: unknown; invite?: unknown }
  const worldId = typeof body.worldId === 'string' && WORLD_ID_RE.test(body.worldId) ? body.worldId : ''
  if (!worldId) return json(400, { error: 'no such world' })
  try {
    const store = await getStore()
    const [w] = await store.worldSummaries([worldId])
    if (!w) return json(404, { error: 'no such world' })
    const now = Date.now()
    const invite = typeof body.invite === 'string' ? body.invite.toUpperCase().replace(/[^A-Z0-9]/g, '') : ''
    const member = isMember(await store.loadPlayer(worldId, key), key, w.creator) || (!!invite && invite === w.inviteCode)
    // a private server queues only its members and people with its address
    if (w.private && !member) return json(403, { error: 'private' })
    if (w.lastActiveAt < now - ACTIVE_MS && !member) return json(403, { error: 'inactive' })
    await store.queueTouch(worldId, key, member, now)
    const entries = await store.queueActive(worldId, now)
    // seats freed since the last look go to the next players in order (held QUEUE_OFFER_MS)
    for (const k of planOffers(entries, w.online, now)) {
      await store.queueOffer(worldId, k, now + QUEUE_OFFER_MS)
      const e = entries.find(x => x.key === k)
      if (e) e.offerUntil = now + QUEUE_OFFER_MS
    }
    const ordered = [...entries].sort(queueOrder)
    const index = ordered.findIndex(e => e.key === key)
    // their offer ran out before they came: the place is gone
    if (index < 0) return json(200, { worldId, missed: true })
    const offerUntil = ordered[index].offerUntil > now ? ordered[index].offerUntil : 0
    return json(200, {
      worldId,
      publicName: w.publicName,
      position: index + 1,
      waiting: ordered.length,
      member,
      online: w.online,
      maxOnline: MAX_ONLINE,
      publicSeats: PUBLIC_SEATS,
      offerUntil,
      offerSeconds: offerUntil ? Math.ceil((offerUntil - now) / 1000) : 0,
      etaMinutes: offerUntil ? 0 : estimateWait(index + 1, w.leaves, now)
    })
  } catch (e) {
    console.warn('[menu] queue failed:', (e as Error).message)
    return json(503, { error: 'queue unavailable' })
  }
})

const queueLeave = createEndpoint('/api/queue/leave', { method: 'POST' }, async ctx => {
  const key = await account(ctx as Ctx)
  if (typeof key !== 'string') return key
  const body = ((ctx as Ctx).body ?? {}) as { worldId?: unknown }
  const worldId = typeof body.worldId === 'string' && WORLD_ID_RE.test(body.worldId) ? body.worldId : ''
  if (!worldId) return json(400, { error: 'no such world' })
  try {
    await (await getStore()).queueRemove(worldId, key)
    return json(200, { ok: true })
  } catch (e) {
    console.warn('[menu] queue leave failed:', (e as Error).message)
    return json(503, { error: 'queue unavailable' })
  }
})

// private servers made per minute: per account / address (guests), and for the whole server
const RESERVE_PER_MIN = 3
const RESERVE_ALL_PER_MIN = 120
const reserveLog = new Map<string, number[]>()
const reserveAllowed = (who: string) => {
  const now = Date.now()
  const recent = (key: string) => (reserveLog.get(key) ?? []).filter(t => now - t < 60_000)
  const mine = recent(who)
  const all = recent('*')
  if (mine.length >= RESERVE_PER_MIN || all.length >= RESERVE_ALL_PER_MIN) return false
  if (reserveLog.size > 20000) reserveLog.clear()
  reserveLog.set(who, [...mine, now])
  reserveLog.set('*', [...all, now])
  return true
}

/**
 * A new private server, saved now so its address can be shown (and shared) before it starts.
 * Signed in: the account is its creator (sees the address in Your Private Servers). A guest gets
 * the address only here and joins with it like everyone else.
 */
const reserve = createEndpoint('/api/worlds/reserve', { method: 'POST' }, async ctx => {
  const req = (ctx as Ctx).request
  const header = req?.headers.get('authorization') ?? ''
  let key: string | null = null
  if (header.startsWith('Bearer ')) {
    const k = await account(ctx as Ctx)
    if (typeof k !== 'string') return k
    key = k
  }
  const who = key ?? `ip:${(req?.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || req?.headers.get('x-real-ip') || 'local'}`
  if (!reserveAllowed(who)) return json(429, { error: 'too many new servers: try again in a minute' })
  const body = ((ctx as Ctx).body ?? {}) as { publicName?: unknown; mode?: unknown; difficulty?: unknown }
  const name = cleanNickname(body.publicName) || 'Private Server'
  const mode = worldModeOf(body.mode)
  // chosen once, here, by whoever makes the server; nothing changes it later
  const difficulty = worldDifficultyOf(mode, body.difficulty)
  try {
    const store = await getStore()
    const now = Date.now()
    const inviteCode = newInviteCode()
    for (let tries = 0; tries < 50; tries++) {
      const id = await store.nextWorldId()
      // never the default world; an id in use (made by a room meanwhile) is skipped
      if (id === DEFAULT_WORLD || (await store.leaseHolder(id))) continue
      const ok = await store.createWorldRecord(id, {
        seed: Math.random(),
        // One Block: the void (its islands are made as players come)
        gen: mode === 'oneblock' ? GEN_VOID : mode === 'plots' ? GEN_GROUND : GEN_LATEST,
        time: START_TIME,
        furnaces: [],
        mobs: [],
        updatedAt: now,
        version: 2,
        publicName: name,
        creator: key,
        createdAt: now,
        lastActiveAt: now,
        inviteCode,
        private: true,
        mode,
        difficulty
      })
      if (ok) return json(200, { worldId: id, invite: `${id}-${inviteCode}`, publicName: name })
    }
    return json(503, { error: 'no free world id' })
  } catch (e) {
    console.warn('[menu] reserve failed:', (e as Error).message)
    return json(503, { error: 'worlds unavailable' })
  }
})

export const menuEndpoints = { browse, info, myWorlds, updateMyWorld, roomWorlds, quickPlay, quickPlayOneBlock, queueJoin, queueLeave, reserve }
