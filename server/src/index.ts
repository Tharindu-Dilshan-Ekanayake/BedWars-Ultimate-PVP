import {
  defineServer,
  defineRoom,
  listen,
  createRouter,
  createEndpoint
} from 'colyseus'
import { WorldRoom } from './rooms/WorldRoom.ts'
import { menuEndpoints } from './api/menu.ts'
import { statsEndpoints } from './api/stats.ts'
import { onlineEndpoints } from './api/online.ts'
import { saveEndpoints } from './api/saves.ts'
import { referEndpoints } from './api/refer.ts'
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

// a promise nobody waited on failed (a save, a token check): log it and keep every world running. Node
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
    // 1 world = 1 room: joinOrCreate({ worldId }) joins that world's live room or opens it
    world: defineRoom(WorldRoom).filterBy(['worldId'])
  },
  // the multiplayer menu (My Worlds, Browse, rename, pin, Join Friend) reads the shared store over HTTP
  // GET /api/stats answers only when STATS_KEY is set (load tests)
  // GET /api/online (and POST /api/online/ping) is how many are playing now, for the title screen
  // /api/me/saves, /api/me/save...: single player worlds kept in the player's account (every device)
  // GET /api/knobs: what Boxity's events set now (single player follows it too)
  // /api/me/refer...: Invite a friend (the account's friend code, a friend's code entered, jade waiting)
  routes: createRouter({ health, webhook, ...menuEndpoints, ...statsEndpoints, ...onlineEndpoints, ...saveEndpoints, ...knobEndpoints, ...referEndpoints })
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
