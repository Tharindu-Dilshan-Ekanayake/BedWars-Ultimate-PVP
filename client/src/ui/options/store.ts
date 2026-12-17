/**
 * The player's options (the Options screen, ui/options), kept on this device (localStorage
 * `mc-options`). The graphics quality (`mc-graphics`, bloxity/quality.ts) and the touch actions
 * (`mc-touch-actions`, ui/joystick) keep their own keys. Boxity's own settings (volumes, show FPS,
 * camera sensitivity) arrive as `from: 'boxity'` changes and are not sent back.
 */
import { presetOf, type Quality } from '../../bloxity/quality'

export type Particles = 'all' | 'fewer' | 'off'

export type Options = {
  /** field of view (degrees) */
  fov: number
  /** render distance in chunks for each graphics level (defaults and tops: quality.ts) */
  distLow: number
  distMedium: number
  distHigh: number
  clouds: boolean
  particles: Particles
  /** hotbar, hearts and hunger size (1 = as designed; small screens still shrink it to fit) */
  gui: number
  showFps: boolean
  /** volumes 0..100 */
  master: number
  music: number
  sfx: number
  /** mouse / touch look speed, percent */
  sensitivity: number
  invert: boolean
  /** the hand bobs while walking */
  bobbing: boolean
  /** sprinting and fast flight widen the view a little */
  speedFov: boolean
  nameTags: boolean
  bubbles: boolean
  /** Survival's "Next goal" box (the player may leave it off, or skip a goal) */
  goals: boolean
  /** world chat (T): shown and usable */
  chat: boolean
}

export const DEFAULTS: Options = {
  fov: 70,
  distLow: presetOf('LOW').renderDistance,
  distMedium: presetOf('MEDIUM').renderDistance,
  distHigh: presetOf('HIGH').renderDistance,
  clouds: true,
  particles: 'all',
  gui: 1,
  showFps: false,
  master: 80,
  music: 80,
  sfx: 100,
  sensitivity: 100,
  invert: false,
  bobbing: true,
  speedFov: true,
  nameTags: true,
  bubbles: true,
  goals: true,
  chat: true
}

/** what each number may be (min, max) */
export const RANGES = {
  fov: [50, 110],
  distLow: [2, presetOf('LOW').maxDistance],
  distMedium: [2, presetOf('MEDIUM').maxDistance],
  distHigh: [2, presetOf('HIGH').maxDistance],
  gui: [0.6, 1.25],
  master: [0, 100],
  music: [0, 100],
  sfx: [0, 100],
  sensitivity: [10, 300]
} as const

/** the option that holds a graphics level's render distance */
export const DIST_KEY = { LOW: 'distLow', MEDIUM: 'distMedium', HIGH: 'distHigh' } as const satisfies Record<Quality, keyof Options>

export type OptionKey = keyof Options
export type ChangeSource = 'player' | 'boxity'
type Listener = (o: Options, changed: OptionKey[], from: ChangeSource) => void

const KEY = 'mc-options'

const clean = (raw: unknown): Options => {
  const o: Options = { ...DEFAULTS }
  if (!raw || typeof raw !== 'object') return o
  const r = raw as Record<string, unknown>
  for (const k of Object.keys(DEFAULTS) as OptionKey[]) {
    const v = r[k]
    const d = DEFAULTS[k]
    if (typeof d === 'number' && typeof v === 'number' && Number.isFinite(v)) {
      const [lo, hi] = RANGES[k as keyof typeof RANGES]
      ;(o as Record<string, unknown>)[k] = Math.max(lo, Math.min(hi, v))
    } else if (typeof d === 'boolean' && typeof v === 'boolean') (o as Record<string, unknown>)[k] = v
    else if (k === 'particles' && (v === 'all' || v === 'fewer' || v === 'off')) o.particles = v
  }
  return o
}

/** saved options older than this get the changed defaults (see load) */
const VERSION = 2
const VERSION_KEY = 'mc-options-v'

const load = (): Options => {
  try {
    const o = clean(JSON.parse(localStorage.getItem(KEY) ?? 'null'))
    // version 2 (2026-12): LOW's view went from 5 chunks to 4 by default; a saved 5 was the old default
    if (Number(localStorage.getItem(VERSION_KEY) ?? 1) < VERSION) {
      if (o.distLow === 5) o.distLow = DEFAULTS.distLow
      localStorage.setItem(KEY, JSON.stringify(o))
      localStorage.setItem(VERSION_KEY, String(VERSION))
    }
    return o
  } catch {
    return { ...DEFAULTS }
  }
}

let current = load()
const listeners = new Set<Listener>()

export const options = {
  get: (): Readonly<Options> => current,

  /** change some options (only real changes are announced and saved) */
  set(patch: Partial<Options>, from: ChangeSource = 'player') {
    const next = clean({ ...current, ...patch })
    const changed = (Object.keys(patch) as OptionKey[]).filter(k => next[k] !== current[k])
    if (!changed.length) return
    current = next
    try {
      localStorage.setItem(KEY, JSON.stringify(current))
    } catch {
      // storage blocked: for this visit only
    }
    for (const l of listeners) l(current, changed, from)
  },

  /** back to the defaults (some options, or all) */
  reset(keys: OptionKey[] = Object.keys(DEFAULTS) as OptionKey[]) {
    const patch: Partial<Options> = {}
    for (const k of keys) (patch as Record<string, unknown>)[k] = DEFAULTS[k]
    this.set(patch)
  },

  onChange(fn: Listener) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  }
}
