/**
 * The player's options (the Options screen, ui/options), kept on this device (localStorage
 * `mc-options`). The graphics quality (`mc-graphics`, bloxity/quality.ts) and the touch actions
 * (`mc-touch-actions`, ui/joystick) keep their own keys. Boxity's own settings (volumes, show FPS,
 * camera sensitivity) arrive as `from: 'boxity'` changes and are not sent back.
 */
export type Particles = 'all' | 'fewer' | 'off'

export type Options = {
  /** field of view (degrees) */
  fov: number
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
  /** world chat (T): shown and usable */
  chat: boolean
}

export const DEFAULTS: Options = {
  fov: 70,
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
  chat: true
}

/** what each number may be (min, max) */
export const RANGES = {
  fov: [50, 110],
  gui: [0.6, 1.25],
  master: [0, 100],
  music: [0, 100],
  sfx: [0, 100],
  sensitivity: [10, 300]
} as const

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

const load = (): Options => {
  try {
    return clean(JSON.parse(localStorage.getItem(KEY) ?? 'null'))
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
