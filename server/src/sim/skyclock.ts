/**
 * The sky's clock: which part of the day the world shows (sun, moon, light, day / night rules), apart
 * from the world's own time (`time`, which only runs forward: effects, cooldowns and timers count on it).
 * The sky is the world's time plus a shift. Day and night come round on their own (time.ts: 10 minutes
 * each); nobody holds or moves them by hand (the user, 2026-12-16: "make it automatic"). Only a night
 * slept through moves the sky on to the morning (skyWake). Shared by the server and the browser: the same
 * numbers give the same sky everywhere.
 */
import { DAY_LENGTH } from './constants.ts'

export type SkyClock = {
  /** sky time = world time + shift */
  shift: number
}

export const newSkyClock = (): SkyClock => ({ shift: 0 })

/**
 * the sky as stored and sent, at world time t: finite numbers only (anything else: the plain clock). A
 * room saved with the old sun / moon button's night held (`hold`) goes on from that night, and runs.
 */
export const cleanSkyClock = (v: unknown, t: number): SkyClock => {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
  if (num(o.hold) && num(t)) return { shift: o.hold - t }
  return { shift: num(o.shift) ? o.shift : 0 }
}

/** the sky time at world time t */
export const skyTimeOf = (c: SkyClock, t: number) => t + c.shift

/** sleeping through the night: straight to the morning (the day runs on) */
export const skyWake = (c: SkyClock, t: number, wakeAt: number) => {
  const from = skyTimeOf(c, t)
  let to = Math.floor(from / DAY_LENGTH) * DAY_LENGTH + wakeAt
  if (to <= from) to += DAY_LENGTH
  c.shift = to - t
}

/** the plain clock (sky = world time): nothing to store or send */
export const skyPlain = (c: SkyClock) => c.shift === 0
