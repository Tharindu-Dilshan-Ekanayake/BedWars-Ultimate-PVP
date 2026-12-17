/**
 * Boxity events in the browser: the knob values to follow (server/src/sim/knobs.ts). Multiplayer: the
 * world's server sends them (the "knobs" message, on joining and on every change). Single player: the
 * game server is asked (GET /api/knobs) as the world starts and every pollSeconds while it is open (the
 * same values every player gets; nothing secret). Offline, or with no answer: the last values heard,
 * else every knob at its default. On the title: the defaults.
 *
 * Boxity draws the events' own screens: nothing here shows anything; main.ts applies the values (the
 * look, the player's rules, the single player session's rules).
 */
import { KNOBS, KNOB_DEFAULTS, cleanEvents, cleanKnobs, type KnobValues, type KnobsMessage, type LiveEvent } from '../../../server/src/sim/knobs.ts'
import { apiBase } from '../network/api'

type Source = 'none' | 'room' | 'local'

const MIN_POLL_S = 15
const DEFAULT_POLL_S = 60
const RETRY_S = 60

let source: Source = 'none'
let roomValues: KnobValues = KNOB_DEFAULTS
let roomEvents: LiveEvent[] = []
let localValues: KnobValues = KNOB_DEFAULTS
let localEvents: LiveEvent[] = []
/** dev tooling: values that win over everything (tests, screenshots) */
let forced: KnobValues | null = null
let shown: KnobValues = KNOB_DEFAULTS
let pollTimer: ReturnType<typeof setTimeout> | null = null
let asking = false
const listeners = new Set<(v: KnobValues) => void>()

const same = (a: KnobValues, b: KnobValues) => KNOBS.every(k => a[k.key] === b[k.key])

const publish = () => {
  const next = forced ?? (source === 'room' ? roomValues : source === 'local' ? localValues : KNOB_DEFAULTS)
  if (same(next, shown)) return
  shown = next
  for (const cb of listeners) cb(shown)
}

/** single player: ask the game server, then again after its pollSeconds (only while single player lasts) */
const ask = () => {
  if (pollTimer) clearTimeout(pollTimer)
  pollTimer = null
  if (source !== 'local' || asking) return
  const again = (s: number) => {
    if (source === 'local') pollTimer = setTimeout(ask, s * 1000)
  }
  // a hidden tab asks nothing (it asks again when the time comes round)
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return again(DEFAULT_POLL_S)
  asking = true
  let next = RETRY_S
  fetch(`${apiBase()}/api/knobs`, { cache: 'no-store' })
    .then(r => (r.ok ? (r.json() as Promise<Partial<KnobsMessage>>) : null))
    .then(m => {
      if (!m || typeof m !== 'object') return
      localValues = cleanKnobs(m.knobs)
      localEvents = cleanEvents(m.events)
      const ps = Number(m.pollSeconds)
      next = Math.max(MIN_POLL_S, Number.isFinite(ps) && ps > 0 ? ps : DEFAULT_POLL_S)
      publish()
    })
    .catch(() => {
      /* offline or no server: the last values heard stay */
    })
    .finally(() => {
      asking = false
      again(next)
    })
}

export const eventKnobs = {
  /** the values to follow now */
  get values(): KnobValues {
    return shown
  },
  /** the events running now (for display only; Boxity shows them) */
  get events(): LiveEvent[] {
    return source === 'room' ? roomEvents : source === 'local' ? localEvents : []
  },
  /** called with the new values whenever they change */
  onChange(cb: (v: KnobValues) => void) {
    listeners.add(cb)
    return () => listeners.delete(cb)
  },
  /** multiplayer: the world's "knobs" message */
  fromRoom(m: unknown) {
    const msg = (m ?? {}) as Partial<KnobsMessage>
    roomValues = cleanKnobs(msg.knobs)
    roomEvents = cleanEvents(msg.events)
    publish()
  },
  /** where the values come from now (main.ts, every frame: cheap when unchanged) */
  use(next: Source) {
    if (next === source) return
    source = next
    if (next !== 'room') {
      roomValues = KNOB_DEFAULTS
      roomEvents = []
    }
    if (next === 'local') ask()
    else if (pollTimer) {
      clearTimeout(pollTimer)
      pollTimer = null
    }
    publish()
  },
  /** dev tooling: fixed values (null: back to the real ones) */
  force(values: Record<string, unknown> | null) {
    forced = values ? cleanKnobs({ ...KNOB_DEFAULTS, ...values }) : null
    publish()
  }
}
