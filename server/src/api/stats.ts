/**
 * Server load numbers for load tests (GET /api/stats). Off unless STATS_KEY is set, and then
 * only for requests carrying it (header x-stats-key); everyone else gets a 404.
 *
 * Each call answers for the time since the previous call:
 *   cpuPercent        this process (100 = one full core)
 *   rssMB, heapUsedMB memory now
 *   eventLoopDelayMs  how late timers ran (p50 / p99 / max): everything the process does, not only ticks
 *   rooms             per world room: players, simulation tick times (avg / p95 / max), mobs, items, chunks
 */
import { createEndpoint } from 'colyseus'
import { monitorEventLoopDelay } from 'node:perf_hooks'

const KEY = process.env.STATS_KEY || ''
export const statsEnabled = KEY.length > 0

export type RoomStats = {
  worldId: string
  players: number
  tick: { avg: number; p95: number; max: number; samples: number }
  mobs: number
  items: number
  chunks: number
  edits: number
}
/** live world rooms (registered by WorldRoom while statsEnabled) */
export const roomStats = new Map<string, () => RoomStats>()

const loop = statsEnabled ? monitorEventLoopDelay({ resolution: 10 }) : null
loop?.enable()
let lastCpu = process.cpuUsage()
let lastAt = performance.now()
const mb = (n: number) => Math.round((n / 1048576) * 10) / 10
const ms = (ns: number) => Math.round((ns / 1e6) * 100) / 100

const stats = createEndpoint('/api/stats', { method: 'GET' }, async ctx => {
  if (!statsEnabled || ctx.request?.headers.get('x-stats-key') !== KEY) return new Response('not found', { status: 404 })
  const now = performance.now()
  const cpu = process.cpuUsage(lastCpu)
  const wallUs = (now - lastAt) * 1000
  lastCpu = process.cpuUsage()
  lastAt = now
  const mem = process.memoryUsage()
  const body = {
    cpuPercent: wallUs > 0 ? Math.round(((cpu.user + cpu.system) / wallUs) * 1000) / 10 : 0,
    rssMB: mb(mem.rss),
    heapUsedMB: mb(mem.heapUsed),
    eventLoopDelayMs: loop ? { p50: ms(loop.percentile(50)), p99: ms(loop.percentile(99)), max: ms(loop.max) } : null,
    rooms: [...roomStats.values()].map(f => f())
  }
  loop?.reset()
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })
})

export const statsEndpoints = { stats }
