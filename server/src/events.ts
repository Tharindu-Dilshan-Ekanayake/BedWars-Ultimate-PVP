/**
 * Boxity game events: this server declares the game's knobs (sim/knobs.ts) and follows the values
 * Boxity sets while its events run. Boxity plans the events and draws all their screens; the game only
 * applies the values.
 *
 *   POST {BLOXITY_API_URL}/v1/game-events/hosted/{BLOXITY_GAME_ID}/declare   { gameSlug?, knobs: [all] }
 *        -> { active, rejected }   retried every 30 s until it goes through (never after 401 / 403)
 *   GET  {BLOXITY_API_URL}/v1/game-events/hosted/{BLOXITY_GAME_ID}/active[?gameSlug=]
 *        -> { version, knobs, events, pollSeconds }   asked again after pollSeconds (at least 15)
 *
 * Configuration comes from the environment only (no host written here): BLOXITY_API_URL,
 * BLOXITY_GAME_ID, BLOXITY_REPORT_TOKEN, and BLOXITY_GAME_SLUG when set. With any of the first three
 * missing (local development) nothing is sent and every knob stays at its default.
 *
 * Every world's players are sent knobValues() and liveEvents() as they join and whenever they change
 * (WorldRoom: the "knobs" message); single player asks GET /api/knobs.
 */
import { createEndpoint } from 'colyseus'
import { KNOBS, KNOB_DEFAULTS, cleanEvents, cleanKnobs, knobNumber, rewardInto, type KnobValue, type KnobValues, type KnobsMessage, type LiveEvent } from './sim/knobs.ts'

const DECLARE_RETRY_MS = 30_000
const MIN_POLL_S = 15
const DEFAULT_POLL_S = 60
const FAILED_POLL_S = 60
const REQUEST_TIMEOUT_MS = 10_000

const env = (name: string) => (process.env[name] ?? '').trim()

let values: KnobValues = { ...KNOB_DEFAULTS }
let events: LiveEvent[] = []
let version: unknown = null
let pollSeconds = DEFAULT_POLL_S
const listeners = new Set<() => void>()
let started = false

/** a knob's value now (its default when no event turns it) */
export const knob = (key: string): KnobValue | undefined => values[key]
/** every knob's value now (a copy) */
export const knobValues = (): KnobValues => ({ ...values })
/** the events running now (for display) */
export const liveEvents = (): LiveEvent[] => events.map(e => ({ ...e }))
/** called after the values change; returns the way to stop listening */
export const onKnobsChange = (cb: () => void) => {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}
/**
 * A reward earned in play: adds max(base, round(base x knob(field + 'Multiplier'))) to target[field]
 * and returns what it added. Never for a purchase.
 */
export const reward = (target: Record<string, unknown>, field: string, base: number) => rewardInto(values, target, field, base)
/** a number knob (default 1 if missing) */
export const knobNum = (key: string) => knobNumber(values, key)
/** the message players are sent (and single player is answered) */
export const knobsMessage = (): KnobsMessage => ({ knobs: knobValues(), events: liveEvents(), pollSeconds })

/** single player asks the game server what the events set (no token, nothing secret: the same values every player gets) */
const knobsEndpoint = createEndpoint('/api/knobs', { method: 'GET' }, async () => {
  return new Response(JSON.stringify(knobsMessage()), {
    status: 200,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
  })
})
export const knobEndpoints = { knobsEndpoint }

const call = async (url: string, token: string, init: { method: 'GET' | 'POST'; body?: unknown }) => {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), REQUEST_TIMEOUT_MS)
  try {
    return await fetch(url, {
      method: init.method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json' },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: ctl.signal
    })
  } finally {
    clearTimeout(timer)
  }
}

const same = (a: KnobValues, b: KnobValues) => KNOBS.every(k => a[k.key] === b[k.key])

/** applies a poll answer; tells the listeners when anything changed */
const apply = (body: Record<string, unknown>) => {
  const nextValues = cleanKnobs(body.knobs)
  const nextEvents = cleanEvents(body.events)
  const changed = body.version !== version || !same(values, nextValues) || JSON.stringify(nextEvents) !== JSON.stringify(events)
  version = body.version
  if (!changed) return
  values = nextValues
  events = nextEvents
  const turned = KNOBS.filter(k => values[k.key] !== k.default).map(k => `${k.key}=${values[k.key]}`)
  console.log(`[events] version ${String(version)}: ${events.length ? events.map(e => `${e.emoji} ${e.name}`.trim()).join(', ') : 'no live event'}${turned.length ? ` (${turned.join(', ')})` : ''}`)
  for (const cb of listeners) {
    try {
      cb()
    } catch (e) {
      console.error('[events] a listener failed:', (e as Error).message)
    }
  }
}

/** starts declaring and polling (once; does nothing without the Boxity environment) */
export const startEvents = () => {
  if (started) return
  started = true
  const api = env('BLOXITY_API_URL').replace(/\/+$/, '')
  const gameId = env('BLOXITY_GAME_ID')
  const token = env('BLOXITY_REPORT_TOKEN')
  const slug = env('BLOXITY_GAME_SLUG')
  if (!api || !gameId || !token) {
    console.log('[events] Boxity events off (BLOXITY_API_URL, BLOXITY_GAME_ID or BLOXITY_REPORT_TOKEN not set): every knob at its default')
    return
  }
  const base = `${api}/v1/game-events/hosted/${encodeURIComponent(gameId)}`
  const activeUrl = `${base}/active${slug ? `?gameSlug=${encodeURIComponent(slug)}` : ''}`

  const declare = async () => {
    try {
      const res = await call(`${base}/declare`, token, { method: 'POST', body: { ...(slug ? { gameSlug: slug } : {}), knobs: KNOBS } })
      if (res.status === 401 || res.status === 403) {
        console.error(`[events] declare refused (${res.status}): check BLOXITY_REPORT_TOKEN; not retrying`)
        return
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const body = (await res.json().catch(() => ({}))) as { active?: unknown; rejected?: unknown }
      const active = Array.isArray(body.active) ? body.active : []
      const rejected = Array.isArray(body.rejected) ? body.rejected : []
      console.log(`[events] knobs declared: ${active.length} active${rejected.length ? `, ${rejected.length} rejected` : ', none rejected'}`)
      for (const r of rejected) {
        const o = (r ?? {}) as { key?: unknown; reason?: unknown }
        console.warn(`[events] knob rejected: ${String(o.key)}: ${String(o.reason)}`)
      }
    } catch (e) {
      console.warn(`[events] declare failed (${(e as Error).message}); again in ${DECLARE_RETRY_MS / 1000} s`)
      setTimeout(() => void declare(), DECLARE_RETRY_MS).unref?.()
    }
  }

  const poll = async () => {
    let next = FAILED_POLL_S
    try {
      const res = await call(activeUrl, token, { method: 'GET' })
      if (res.status === 401 || res.status === 403) {
        console.error(`[events] live values refused (${res.status}): check BLOXITY_REPORT_TOKEN; not asking again`)
        return
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const body = (await res.json()) as Record<string, unknown>
      const ps = Number(body.pollSeconds)
      pollSeconds = Math.max(MIN_POLL_S, Number.isFinite(ps) && ps > 0 ? ps : DEFAULT_POLL_S)
      next = pollSeconds
      apply(body)
    } catch (e) {
      console.warn(`[events] live values not read (${(e as Error).message}); again in ${FAILED_POLL_S} s`)
    }
    setTimeout(() => void poll(), next * 1000).unref?.()
  }

  void declare()
  void poll()
}

/** tests: set values as if Boxity had sent them (never used by the game) */
export const __setKnobsForTest = (body: Record<string, unknown>) => apply(body)
