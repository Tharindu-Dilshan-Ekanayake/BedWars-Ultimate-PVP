/**
 * Single player worlds kept in the player's account, so My World shows the same worlds on every
 * device signed in to it (a new laptop, a phone, a browser whose data was cleared). A world is the
 * game's backup file (client/src/saves/format.ts), gzipped by the client: the server keeps it and
 * hands it back to the same account, and never reads it. A bigger one comes in pieces (the hosting
 * takes about 1 MB a request at most), kept in the shared store, so any pod can take any piece.
 *
 *   GET  /api/me/saves                        the account's worlds: meta, size, updatedAt (deleted ones marked)
 *   GET  /api/me/save?id=w...                 one: meta, updatedAt, gz, size, upload, parts (data too when one piece)
 *   GET  /api/me/save/part?id=&upload=&n=     a piece of it: { data }
 *   POST /api/me/save/part                    { id, upload, n, data } a piece of an upload
 *   POST /api/me/save                         { id, upload, base, device, meta, gz, size, parts, data? } put the
 *                                             upload in place: { updatedAt }. 409 conflict: another device wrote
 *                                             the world since `base` (nothing changes); 409 full: MAX_SAVES
 *                                             worlds already; 409 missing: a piece never came; 413: too big
 *   POST /api/me/save/rename                  { id, name }: { updatedAt }
 *   POST /api/me/save/delete                  { id, device }
 *
 * All need the Boxity game token (only the account id it stands for is used). Data travels as
 * base64: the router reads request bodies as text.
 */
import { createEndpoint } from 'colyseus'
import { verifyGameTokenCached } from '../bloxity/auth.ts'
import { getStore, SAVE_ID_RE, SAVE_TOKEN_RE, worldDifficultyOf, worldModeOf, type AccountSaveMeta } from '../persist/index.ts'

/** worlds an account keeps (deleted ones do not count) */
export const MAX_SAVES = 50
/** a world's data at most (as stored: gzipped) */
export const MAX_SAVE_BYTES = 12 * 1024 * 1024
/** a piece at most, as sent (base64): well under the hosting's request limit */
export const PART_CHARS = 512 * 1024
const MAX_PARTS = Math.ceil(MAX_SAVE_BYTES / ((PART_CHARS / 4) * 3))
const MAX_THUMB = 96 * 1024
const MAX_NAME = 32
// per account: 80 requests, refilled 5 a second (the biggest world is 32 pieces)
const RATE_BURST = 80
const RATE_PER_S = 5

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })

type Ctx = { request?: Request; body?: unknown }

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

/** the account key of a verified token ('legion_<account id>', as for every account record), or a ready error */
const account = async (ctx: Ctx): Promise<string | Response> => {
  const header = ctx.request?.headers.get('authorization') ?? ''
  const token = header.startsWith('Bearer ') ? header.slice(7) : ''
  const verified = await verifyGameTokenCached(token)
  if (!verified) return json(401, { error: 'sign in to use this' })
  const key = `legion_${verified.accountId}`
  if (!allow(key)) return json(429, { error: 'too many requests' })
  return key
}

const query = (ctx: Ctx) => {
  try {
    return new URL(ctx.request?.url ?? '', 'http://x').searchParams
  } catch {
    return new URLSearchParams()
  }
}
const body = (ctx: Ctx) => ((ctx.body && typeof ctx.body === 'object' ? ctx.body : {}) as Record<string, unknown>)
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
/** a world name as the game shows it: no control characters or markup, 32 characters at most */
const cleanName = (v: unknown) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, MAX_NAME) : '')

/** what the list shows of a world, from what the client sent (null: not a world) */
const cleanMeta = (v: unknown): AccountSaveMeta | null => {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  if (!num(o.seed)) return null
  const mode = worldModeOf(o.mode)
  const thumb =
    typeof o.thumb === 'string' && o.thumb.length <= MAX_THUMB && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(o.thumb) ? o.thumb : ''
  return {
    name: cleanName(o.name) || 'World',
    mode,
    difficulty: worldDifficultyOf(mode, o.difficulty),
    seed: o.seed,
    created: num(o.created) ? o.created : 0,
    lastPlayed: num(o.lastPlayed) ? o.lastPlayed : 0,
    playTime: num(o.playTime) && o.playTime >= 0 ? o.playTime : 0,
    thumb
  }
}

/** base64 that makes one piece, as bytes (null: not one) */
const pieceOf = (v: unknown) => {
  if (typeof v !== 'string' || !v.length || v.length > PART_CHARS || !/^[A-Za-z0-9+/]+={0,2}$/.test(v)) return null
  return new Uint8Array(Buffer.from(v, 'base64'))
}
const base64 = (u: Uint8Array) => Buffer.from(u.buffer, u.byteOffset, u.byteLength).toString('base64')

const failed = (what: string, e: unknown) => {
  console.warn(`[saves] ${what} failed:`, (e as Error).message)
  return json(503, { error: 'saves unavailable' })
}

const list = createEndpoint('/api/me/saves', { method: 'GET' }, async ctx => {
  const key = await account(ctx as Ctx)
  if (typeof key !== 'string') return key
  try {
    const store = await getStore()
    return json(200, { maxSaves: MAX_SAVES, maxBytes: MAX_SAVE_BYTES, partChars: PART_CHARS, saves: await store.accountSaves(key) })
  } catch (e) {
    return failed('list', e)
  }
})

const get = createEndpoint('/api/me/save', { method: 'GET' }, async ctx => {
  const key = await account(ctx as Ctx)
  if (typeof key !== 'string') return key
  const id = query(ctx as Ctx).get('id') ?? ''
  if (!SAVE_ID_RE.test(id)) return json(400, { error: 'bad id' })
  try {
    const store = await getStore()
    const s = await store.loadAccountSave(key, id)
    if (!s) return json(404, { error: 'no such world' })
    // one piece (most worlds): it comes along, one request in all
    const one = s.parts === 1 ? (s.data ?? (await store.loadSavePart(key, id, s.upload, 0))) : null
    return json(200, { id, meta: s.meta, updatedAt: s.updatedAt, dataAt: s.dataAt, gz: s.gz, size: s.size, upload: s.upload, parts: s.parts, ...(one ? { data: base64(one) } : {}) })
  } catch (e) {
    return failed('load', e)
  }
})

const getPart = createEndpoint('/api/me/save/part', { method: 'GET' }, async ctx => {
  const key = await account(ctx as Ctx)
  if (typeof key !== 'string') return key
  const q = query(ctx as Ctx)
  const id = q.get('id') ?? ''
  const upload = q.get('upload') ?? ''
  const n = Number(q.get('n'))
  if (!SAVE_ID_RE.test(id) || !SAVE_TOKEN_RE.test(upload) || !Number.isInteger(n) || n < 0 || n >= MAX_PARTS) return json(400, { error: 'bad piece' })
  try {
    const data = await (await getStore()).loadSavePart(key, id, upload, n)
    return data ? json(200, { data: base64(data) }) : json(404, { error: 'no such piece' })
  } catch (e) {
    return failed('piece', e)
  }
})

const putPart = createEndpoint('/api/me/save/part', { method: 'POST' }, async ctx => {
  const key = await account(ctx as Ctx)
  if (typeof key !== 'string') return key
  const b = body(ctx as Ctx)
  const id = String(b.id ?? '')
  const upload = String(b.upload ?? '')
  const n = Number(b.n)
  if (!SAVE_ID_RE.test(id) || !SAVE_TOKEN_RE.test(upload) || !Number.isInteger(n) || n < 0 || n >= MAX_PARTS) return json(400, { error: 'bad piece' })
  const data = pieceOf(b.data)
  if (!data) return json(413, { error: 'too big' })
  try {
    await (await getStore()).putSavePart(key, id, upload, n, data, Date.now())
    return json(200, { ok: true })
  } catch (e) {
    return failed('piece upload', e)
  }
})

const put = createEndpoint('/api/me/save', { method: 'POST' }, async ctx => {
  const key = await account(ctx as Ctx)
  if (typeof key !== 'string') return key
  const b = body(ctx as Ctx)
  const id = String(b.id ?? '')
  const upload = String(b.upload ?? '')
  const device = String(b.device ?? '')
  const meta = cleanMeta(b.meta)
  const parts = Number(b.parts)
  const size = Number(b.size)
  if (!SAVE_ID_RE.test(id) || !SAVE_TOKEN_RE.test(upload) || !SAVE_TOKEN_RE.test(device) || !meta || !num(b.base) || b.base < 0) return json(400, { error: 'bad world' })
  if (!Number.isInteger(parts) || parts < 1 || !Number.isInteger(size) || size < 1) return json(400, { error: 'bad world' })
  if (parts > MAX_PARTS || size > MAX_SAVE_BYTES) return json(413, { error: 'too big', maxBytes: MAX_SAVE_BYTES })
  // the one piece may come along (most worlds: one request in all)
  const data = b.data === undefined ? undefined : pieceOf(b.data)
  if (data === null || (data && (parts !== 1 || data.byteLength !== size))) return json(400, { error: 'bad world' })
  try {
    const store = await getStore()
    const all = await store.accountSaves(key)
    const live = all.filter(s => !s.deleted)
    if (!live.some(s => s.id === id) && live.length >= MAX_SAVES) return json(409, { error: 'full', maxSaves: MAX_SAVES })
    const r = await store.putAccountSave(key, id, b.base, { meta, device, gz: b.gz === true, size, upload, parts, ...(data ? { data } : {}) }, Date.now())
    if (r === 'conflict' || r === 'missing') return json(409, { error: r })
    return json(200, { ok: true, updatedAt: r })
  } catch (e) {
    return failed('upload', e)
  }
})

const rename = createEndpoint('/api/me/save/rename', { method: 'POST' }, async ctx => {
  const key = await account(ctx as Ctx)
  if (typeof key !== 'string') return key
  const b = body(ctx as Ctx)
  const id = String(b.id ?? '')
  const name = cleanName(b.name)
  if (!SAVE_ID_RE.test(id) || !name) return json(400, { error: 'bad name' })
  try {
    const updatedAt = await (await getStore()).renameAccountSave(key, id, name, Date.now())
    return updatedAt === null ? json(404, { error: 'no such world' }) : json(200, { ok: true, updatedAt })
  } catch (e) {
    return failed('rename', e)
  }
})

const remove = createEndpoint('/api/me/save/delete', { method: 'POST' }, async ctx => {
  const key = await account(ctx as Ctx)
  if (typeof key !== 'string') return key
  const b = body(ctx as Ctx)
  const id = String(b.id ?? '')
  const device = String(b.device ?? '')
  if (!SAVE_ID_RE.test(id) || !SAVE_TOKEN_RE.test(device)) return json(400, { error: 'bad id' })
  try {
    await (await getStore()).deleteAccountSave(key, id, device, Date.now())
    return json(200, { ok: true })
  } catch (e) {
    return failed('delete', e)
  }
})

export const saveEndpoints = { savesList: list, saveGet: get, saveGetPart: getPart, savePutPart: putPart, savePut: put, saveRename: rename, saveDelete: remove }
