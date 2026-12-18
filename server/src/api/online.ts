/**
 * How many people are playing right now, for the menu ("N playing now").
 *
 *   GET /api/online   { online }   players connected to this server's match rooms
 *
 * Counted from the rooms themselves (the matchmaker's listing, cached a few seconds): nothing is stored.
 */
import { createEndpoint, matchMaker } from 'colyseus'

const COUNT_CACHE_MS = 5000
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })
let cached = { at: 0, n: 0 }

const online = createEndpoint('/api/online', { method: 'GET' }, async () => {
  const now = Date.now()
  if (now - cached.at > COUNT_CACHE_MS) {
    try {
      const rooms = await matchMaker.query({})
      cached = { at: now, n: rooms.reduce((n, r) => n + (r.clients ?? 0), 0) }
    } catch {
      return json(200, { online: null })
    }
  }
  return json(200, { online: cached.n })
})

export const onlineEndpoints = { online }
