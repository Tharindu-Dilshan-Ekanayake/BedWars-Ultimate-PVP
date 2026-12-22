import {
  defineServer,
  defineRoom,
  listen,
  createRouter,
  createEndpoint
} from 'colyseus'
import { WorldRoom } from './rooms/WorldRoom.ts'
import { LOBBY_ROOM, MODES, PRIVATE_ROOM } from './sim/modes.ts'
import { statsEndpoints } from './api/stats.ts'
import { onlineEndpoints } from './api/online.ts'
import { knobEndpoints, startEvents } from './events.ts'
import { installRoomReporter } from './legion-room-reporter.ts'
import { checkContent, contentSummary } from './sim/checkContent.ts'
import {
  BLOXITY_API_URL,
  BLOXITY_ENV,
  BLOXITY_GAME_SLUG,
  BLOXITY_WEBHOOK_SECRET
} from './bloxity/env.ts'

// content is data (sim/content): every recipe, drop and item reference must resolve, or nothing starts
const contentProblems = checkContent()
if (contentProblems.length) {
  console.error(`[content] ${contentProblems.length} problem(s):\n  ${contentProblems.join('\n  ')}`)
  process.exit(1)
}
console.log(`[content] ${contentSummary()}: all references check out`)

// a promise nobody waited on failed (a token check): log it and keep every match running. Node
// would otherwise turn it into an uncaught exception, and Colyseus shuts the whole server down on those.
let rejections = 0
process.on('unhandledRejection', reason => {
  if (++rejections <= 50) console.error('[server] unhandled rejection (server keeps running):', (reason as Error)?.stack ?? reason)
})

const port = Number(process.env.PORT) || 2567

// Boxity keeps polling this; it must stay fast and never touch rooms.
const health = createEndpoint('/health', { method: 'GET' }, async () => {
  return new Response(JSON.stringify({ ok: true, env: BLOXITY_ENV }), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  })
})

/**
 * Gems purchase fulfillment webhook (server-to-server from Boxity).
 * This game sells nothing yet, so there is nothing to grant: the endpoint
 * checks the shared secret, records the transaction id and answers 2xx so
 * Gems are not refunded. When products are added, persist the grant keyed by
 * transactionId (any pod may receive it) and apply it to the player later.
 */
const seenTransactions = new Set<string>()
const webhook = createEndpoint(
  '/bloxity/webhook',
  { method: 'POST' },
  async ctx => {
    const secret = ctx.request?.headers.get('x-legion-webhook-secret') ?? ''
    if (BLOXITY_WEBHOOK_SECRET && secret !== BLOXITY_WEBHOOK_SECRET) {
      return new Response('forbidden', { status: 403 })
    }
    const body = (ctx.body ?? {}) as { transactionId?: string; sku?: string; userId?: string }
    if (typeof body.transactionId === 'string') {
      if (!seenTransactions.has(body.transactionId)) {
        seenTransactions.add(body.transactionId)
        console.log(`[bloxity] purchase ${body.transactionId}: ${body.sku} for ${body.userId}`)
      }
    }
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    })
  }
)

const server = defineServer({
  rooms: {
    // the game opens in the lobby (the user, 2026-12-17): an island with a portal for each match type
    // (sim/lobby.ts, rooms/lobby.ts); a full one: joinOrCreate opens another
    [LOBBY_ROOM]: defineRoom(WorldRoom, { mode: 'lobby' }),
    // one kind of room per match type (sim/modes.ts: Solo, Doubles, 3v3v3v3, 4v4v4v4; Doubles keeps the
    // name 'bedwars'), each the BedWars map (rooms/bedwars.ts). joinOrCreate fills one waiting for players
    // (a match running makes its room private). The room kind's options win over the client's
    ...Object.fromEntries(MODES.map(m => [m.room, defineRoom(WorldRoom, { mode: m.id })])),
    // private rooms (sim/modes.ts PRIVATE_ROOM): only ever made with create (the lobby menu's Private Room),
    // joined by code and PIN; the host picks the team size and starts the match
    [PRIVATE_ROOM]: defineRoom(WorldRoom, { mode: 'private' })
  },
  // GET /api/stats answers only when STATS_KEY is set (load tests)
  // GET /api/online: how many are playing now on this server (the menu)
  // GET /api/knobs: what Boxity's events set now
  routes: createRouter({ health, webhook, ...statsEndpoints, ...onlineEndpoints, ...knobEndpoints })
})

listen(server, port).then(() => {
  console.log(`Colyseus server listening on ws://localhost:${port}`)
  console.log(
    `[bloxity] env=${BLOXITY_ENV} api=${BLOXITY_API_URL} game=${BLOXITY_GAME_SLUG}`
  )
  // Boxity game events: declare the knobs, then follow the live values (nothing without the Boxity env)
  startEvents()
  // Boxity's Open Rooms list on the game page (no-op outside a Legion deployment)
  installRoomReporter()
})
