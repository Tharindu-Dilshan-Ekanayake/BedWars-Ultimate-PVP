/**
 * Event knobs (Boxity game events): the dials Boxity may turn while one of its events runs. The game
 * server declares them (server/src/events.ts), Boxity plans the events and sets the values, every world
 * follows them: the server's rules (rewards, spawns, crops, falling stars), the browser's look (sky, fog,
 * light, weather, the hour shown) and the player's rules (speed, jumps, gravity, mining, falls).
 *
 * Shared by the server and the browser (single player runs the same session with the values the game
 * server gives it). Untouched knobs sit at their defaults: the game exactly as it is without an event.
 *
 * KEYS ARE PERMANENT: Boxity keeps every event built on them. Change a label or a description freely;
 * never rename or drop a key. Every value in a range must work (tested at both ends).
 */

export type KnobKind = 'multiplier' | 'number' | 'color' | 'choice' | 'toggle'
export type KnobGroup = 'reward' | 'look' | 'rules' | 'spawn' | 'content'
export type KnobValue = number | string | boolean

export type KnobDef = {
  key: string
  kind: KnobKind
  group: KnobGroup
  /** a standard meaning Boxity knows (left out for a knob only this game has) */
  role?: string
  label: string
  describe: string
  min?: number
  max?: number
  step?: number
  default: KnobValue
  choices?: string[]
  tags: string[]
  /** players are told of it while an event turns it */
  visible: boolean
}

/** what falls from the sky for an event (`none`: the world's own weather) */
export const EVENT_WEATHER = ['none', 'snow', 'rain', 'leaves', 'confetti', 'petals', 'embers'] as const
export type EventWeather = (typeof EVENT_WEATHER)[number]
/** the hour the sky shows (`day`: the normal cycle; the others hold the sky there, the clock goes on) */
export const EVENT_HOURS = ['day', 'sunset', 'night'] as const
export type EventHour = (typeof EVENT_HOURS)[number]

export const KNOBS: KnobDef[] = [
  // ---- rewards (every one goes through reward() / rewardAmount(); nothing bought is ever multiplied)
  {
    key: 'xpMultiplier', kind: 'multiplier', group: 'reward', role: 'xp', label: 'XP',
    describe: 'Experience from orbs is multiplied', min: 1, max: 3, step: 0.5, default: 1,
    tags: ['generous', 'any', 'weekend', 'christmas', 'new_year'], visible: true
  },
  {
    key: 'jadeMultiplier', kind: 'multiplier', group: 'reward', label: 'Jade from jobs',
    describe: 'Jade paid for townsfolk jobs is multiplied (trades stay the same)', min: 1, max: 3, step: 0.5, default: 1,
    tags: ['generous', 'weekend', 'christmas'], visible: true
  },
  // ---- the look (the browser)
  {
    key: 'skyColor', kind: 'color', group: 'look', role: 'skyColor', label: 'Sky colour',
    describe: 'Daytime sky colour (night still darkens it)', default: '#76b6f2',
    tags: ['festive', 'any', 'christmas', 'winter', 'halloween'], visible: false
  },
  {
    key: 'fogColor', kind: 'color', group: 'look', role: 'fogColor', label: 'Fog colour',
    describe: 'Colour of the distant haze', default: '#9ccdf6',
    tags: ['spooky', 'any', 'halloween'], visible: false
  },
  {
    key: 'lightTint', kind: 'color', group: 'look', role: 'lightTint', label: 'Light tint',
    describe: 'Colour of the sunlight on the land', default: '#ffffff',
    tags: ['cozy', 'any', 'christmas', 'autumn'], visible: false
  },
  {
    key: 'fogDensity', kind: 'number', group: 'look', role: 'fogDensity', label: 'Fog',
    describe: 'Extra fog: 0 none, 1 thick (about 20 blocks)', min: 0, max: 1, step: 0.1, default: 0,
    tags: ['spooky', 'halloween', 'autumn'], visible: false
  },
  {
    key: 'lightIntensity', kind: 'number', group: 'look', role: 'lightIntensity', label: 'Brightness',
    describe: 'How bright the daylight is', min: 0.4, max: 1.4, step: 0.1, default: 1,
    tags: ['spooky', 'any', 'halloween'], visible: false
  },
  {
    key: 'weather', kind: 'choice', group: 'look', role: 'weather', label: 'Weather',
    describe: "What falls from the sky; none keeps the world's own weather", choices: [...EVENT_WEATHER], default: 'none',
    tags: ['festive', 'winter', 'christmas', 'new_year', 'autumn', 'spring', 'valentines', 'diwali'], visible: false
  },
  {
    key: 'timeOfDay', kind: 'choice', group: 'look', role: 'timeOfDay', label: 'Time of day',
    describe: 'day keeps the normal cycle; sunset or night hold the sky at that hour', choices: [...EVENT_HOURS], default: 'day',
    tags: ['cozy', 'spooky', 'halloween', 'christmas'], visible: false
  },
  // ---- the player's rules (the browser moves the player; the server has no movement check to widen)
  {
    key: 'moveSpeed', kind: 'number', group: 'rules', role: 'moveSpeed', label: 'Run speed',
    describe: 'How fast players walk and run', min: 0.8, max: 1.5, step: 0.1, default: 1,
    tags: ['chaotic', 'easier', 'any'], visible: true
  },
  {
    key: 'jumpPower', kind: 'number', group: 'rules', role: 'jumpPower', label: 'Jump power',
    describe: 'How high players jump', min: 0.8, max: 1.5, step: 0.1, default: 1,
    tags: ['chaotic', 'any'], visible: true
  },
  {
    key: 'gravity', kind: 'number', group: 'rules', role: 'gravity', label: 'Gravity',
    describe: 'Lower = floatier jumps and slower falls (fall damage scales with it)', min: 0.5, max: 1, step: 0.1, default: 1,
    tags: ['chaotic', 'summer'], visible: true
  },
  {
    key: 'miningSpeed', kind: 'number', group: 'rules', label: 'Mining speed',
    describe: 'Blocks break this many times faster', min: 1, max: 2, step: 0.25, default: 1,
    tags: ['easier', 'weekend'], visible: true
  },
  {
    key: 'cropGrowth', kind: 'multiplier', group: 'rules', label: 'Crop growth',
    describe: 'Crops, saplings and plants grow this many times faster', min: 1, max: 3, step: 0.5, default: 1,
    tags: ['generous', 'cozy', 'autumn', 'thanksgiving', 'spring'], visible: true
  },
  {
    key: 'fallDamage', kind: 'number', group: 'rules', label: 'Fall damage',
    describe: 'Share of the usual harm from falls (0 = none)', min: 0, max: 1, step: 0.25, default: 1,
    tags: ['easier', 'cozy', 'any'], visible: true
  },
  // ---- creatures (the session's spawn caps)
  {
    key: 'monsterSpawns', kind: 'number', group: 'spawn', label: 'Monsters',
    describe: 'How many monsters roam at night, times the usual (none in Peaceful)', min: 0.5, max: 2, step: 0.25, default: 1,
    tags: ['harder', 'spooky', 'halloween'], visible: true
  },
  {
    key: 'animalSpawns', kind: 'number', group: 'spawn', label: 'Animals',
    describe: 'How many wild animals wander, times the usual', min: 1, max: 2, step: 0.25, default: 1,
    tags: ['cozy', 'spring', 'easter'], visible: true
  },
  // ---- content
  {
    key: 'starFalls', kind: 'number', group: 'content', label: 'Falling stars',
    describe: 'Falling stars (a chest for the first to reach it) come this many times as often', min: 1, max: 4, step: 1, default: 1,
    tags: ['festive', 'generous', 'christmas', 'new_year'], visible: true
  }
]

export type KnobValues = Record<string, KnobValue>

const BY_KEY = new Map(KNOBS.map(k => [k.key, k]))
const COLOR_RE = /^#[0-9a-f]{6}$/

/** every knob at its default (the game with no event) */
export const KNOB_DEFAULTS: Readonly<KnobValues> = Object.freeze(Object.fromEntries(KNOBS.map(k => [k.key, k.default])))

/** one value as the game may use it: a wrong type, an unknown choice or a missing value is the default; numbers are kept in range */
export const cleanKnob = (def: KnobDef, v: unknown): KnobValue => {
  switch (def.kind) {
    case 'multiplier':
    case 'number': {
      const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
      if (!Number.isFinite(n)) return def.default
      return Math.min(def.max ?? n, Math.max(def.min ?? n, n))
    }
    case 'color': {
      const s = typeof v === 'string' ? v.trim().toLowerCase() : ''
      return COLOR_RE.test(s) ? s : def.default
    }
    case 'choice':
      return typeof v === 'string' && def.choices?.includes(v) ? v : def.default
    case 'toggle':
      return typeof v === 'boolean' ? v : def.default
  }
}

/** the values Boxity (or the game server, for single player) sent, made safe: every declared key, each falling back to its default */
export const cleanKnobs = (raw: unknown): KnobValues => {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const out: KnobValues = {}
  for (const def of KNOBS) out[def.key] = cleanKnob(def, src[def.key])
  return out
}

/** a number knob's value (its default if the key is unknown or not a number) */
export const knobNumber = (values: KnobValues, key: string): number => {
  const v = values[key]
  if (typeof v === 'number') return v
  const d = BY_KEY.get(key)?.default
  return typeof d === 'number' ? d : 1
}

/** a choice or colour knob's value */
export const knobString = (values: KnobValues, key: string): string => {
  const v = values[key]
  if (typeof v === 'string') return v
  const d = BY_KEY.get(key)?.default
  return typeof d === 'string' ? d : ''
}

/** is this knob away from its default (an event turned it)? */
export const knobTurned = (values: KnobValues, key: string) => values[key] !== BY_KEY.get(key)?.default

/**
 * A reward earned in play, with the event's multiplier (`<field>Multiplier`): at least the base, never
 * less. Every reward goes through here (or reward()); a purchase never does.
 */
export const rewardAmount = (values: KnobValues, field: string, base: number) => {
  if (!(base > 0)) return base
  return Math.max(base, Math.round(base * knobNumber(values, `${field}Multiplier`)))
}

/** adds a reward to target[field] (rewardAmount) and returns what it added */
export const rewardInto = (values: KnobValues, target: Record<string, unknown>, field: string, base: number) => {
  const add = rewardAmount(values, field, base)
  target[field] = (typeof target[field] === 'number' ? (target[field] as number) : 0) + add
  return add
}

/** a live event as Boxity names it (for display only: Boxity draws the event's own screens) */
export type LiveEvent = { id: string; name: string; emoji: string; endsAt: string | number | null }

export const cleanEvents = (raw: unknown): LiveEvent[] => {
  if (!Array.isArray(raw)) return []
  const out: LiveEvent[] = []
  for (const e of raw.slice(0, 16)) {
    if (!e || typeof e !== 'object') continue
    const o = e as Record<string, unknown>
    out.push({
      id: String(o.id ?? '').slice(0, 80),
      name: String(o.name ?? '').slice(0, 80),
      emoji: String(o.emoji ?? '').slice(0, 16),
      endsAt: typeof o.endsAt === 'string' || typeof o.endsAt === 'number' ? o.endsAt : null
    })
  }
  return out
}

/** what the game server sends a world's players (the "knobs" message) and single player asks for (/api/knobs) */
export type KnobsMessage = { knobs: KnobValues; events: LiveEvent[]; pollSeconds?: number }
