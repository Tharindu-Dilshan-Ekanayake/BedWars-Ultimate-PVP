/**
 * Day / night cycle shared by the server (mob spawning, burning, sleeping) and the browser (sky, light,
 * birdsong and crickets). time = seconds since the world started; 0 = the start of sunrise. One day
 * (DAY_LENGTH, 20 minutes): 10 minutes of day and 10 of night (the user, 2026-12-16), each counted from
 * the sun on the horizon (half way through sunrise / sunset):
 *
 *   sunrise  0:00 -  0:45   (45 s: night to day)
 *   day      0:45 - 10:00   (9 minutes 15 s of full daylight)
 *   sunset  10:00 - 10:45   (45 s: day to night)
 *   night   10:45 - 20:00   (9 minutes 15 s)
 *
 * The sun crosses the horizon half way through sunrise and sunset. Nothing here jumps or bends
 * suddenly:
 * - daylight eases in and out (smootherstep: it starts and stops with no speed and no acceleration);
 * - the twilight glow swells from TWILIGHT_MARGIN s before a sunrise / sunset and fades out as long
 *   after it;
 * - the sun has a day speed and a night speed (the same while day and night are as long), and a change
 *   between them eases over SPEED_EASE s either side of the horizon, so it never visibly speeds up or
 *   brakes as it rises or sets;
 * - the moon and the stars keep one calm pace of their own (moonAngle).
 */
import { DAY_LENGTH } from './constants.ts'

export const SUNRISE_SECONDS = 45
export const SUNSET_SECONDS = 45
/** the sun is up as long as it is down: half a day from horizon to horizon */
export const NIGHT_SECONDS = DAY_LENGTH / 2 - SUNSET_SECONDS / 2 - SUNRISE_SECONDS / 2
/** day: the rest */
export const DAY_SECONDS = DAY_LENGTH - SUNRISE_SECONDS - SUNSET_SECONDS - NIGHT_SECONDS
/** when the sunset starts and ends (seconds into the day) */
const SUNSET_START = SUNRISE_SECONDS + DAY_SECONDS
const SUNSET_END = SUNSET_START + SUNSET_SECONDS
/** the sun on the horizon (seconds into the day): rising half way through sunrise, setting half way through sunset */
export const SUN_RISES = SUNRISE_SECONDS / 2
export const SUN_SETS = SUNSET_START + SUNSET_SECONDS / 2
/** the middle of the night (seconds into the day): the moon is highest then */
export const MIDNIGHT = ((SUN_SETS + SUN_RISES + DAY_LENGTH) / 2) % DAY_LENGTH
/** the sun is up (horizon to horizon) this long, down the rest (s) */
const SUN_UP = SUN_SETS - SUN_RISES
const SUN_DOWN = DAY_LENGTH - SUN_UP
/** the twilight glow starts this long before a sunrise / sunset begins and lasts this long after it ends (s) */
const TWILIGHT_MARGIN = 30
/** the sun changes speed (slow by day, fast by night) over this long either side of the horizon (s; under half the night, so the two eases never meet) */
const SPEED_EASE = Math.min(90, SUN_DOWN * 0.45, SUN_UP * 0.45)

/** seconds into the current day, 0 .. DAY_LENGTH */
export const timeOfDay = (time: number) => ((time % DAY_LENGTH) + DAY_LENGTH) % DAY_LENGTH

/** smootherstep, 0..1 (clamped): flat at both ends, its speed and its acceleration 0 there */
export const smoother = (u: number) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * u * (u * (u * 6 - 15) + 10))
/** a smooth hump: 1 at x = 0, easing down to 0 at |x| = 1 (and 0 beyond) */
export const hump = (x: number) => smoother(1 - Math.abs(x))

/** seconds from time of day t to the nearest time `at` comes round (either way) */
const away = (t: number, at: number) => {
  const x = Math.abs(t - at) % DAY_LENGTH
  return Math.min(x, DAY_LENGTH - x)
}

// The sun's angle: up for SUN_UP s (the dawn horizon to the dusk horizon), down for the rest. Its speed
// eases from the night speed to the day speed (smootherstep) over SPEED_EASE s each side of a horizon;
// the straight runs between are shifted SHIFT radians so that the sun is still on the horizon exactly at
// SUN_RISES and SUN_SETS (and noon / midnight half way between). Worked out once here: a frame costs a
// few multiplies.
/** how far the eased sun is ahead of the straight run at the horizon, per rad/s of change (2 SPEED_EASE x the area under smootherstep from 0 to 1/2) */
const EASE_LAG = 2 * SPEED_EASE * 0.078125
const SHIFT = (EASE_LAG * Math.PI * (1 / SUN_DOWN - 1 / SUN_UP)) / (1 - 2 * EASE_LAG * (1 / SUN_DOWN + 1 / SUN_UP))
const DAY_SPEED = (Math.PI - 2 * SHIFT) / SUN_UP
const NIGHT_SPEED = (Math.PI + 2 * SHIFT) / SUN_DOWN
/** the area under smootherstep from 0 to u */
const smootherArea = (u: number) => u * u * u * u * (u * (u - 3) + 2.5)
/** inside the ease round a horizon (s seconds from it, -SPEED_EASE..SPEED_EASE): the angle, on the horizon (`at`) at s = 0, going from speed a to speed b */
const eased = (at: number, s: number, a: number, b: number) =>
  at + a * s + (b - a) * (2 * SPEED_EASE * smootherArea((s + SPEED_EASE) / (2 * SPEED_EASE)) - EASE_LAG)

/** the sun's angle, radians 0 .. 2 PI: 0 on the horizon at dawn, PI / 2 noon, PI on the horizon at dusk, 3 PI / 2 midnight */
const sunAngle = (time: number) => {
  const c = (timeOfDay(time) - SUN_RISES + DAY_LENGTH) % DAY_LENGTH
  if (c < SPEED_EASE) return eased(0, c, NIGHT_SPEED, DAY_SPEED)
  if (c <= SUN_UP - SPEED_EASE) return SHIFT + DAY_SPEED * c
  if (c < SUN_UP + SPEED_EASE) return eased(Math.PI, c - SUN_UP, DAY_SPEED, NIGHT_SPEED)
  if (c <= DAY_LENGTH - SPEED_EASE) return Math.PI - SHIFT + NIGHT_SPEED * (c - SUN_UP)
  return eased(Math.PI * 2, c - DAY_LENGTH, NIGHT_SPEED, DAY_SPEED)
}

/** 0..1 through the sun's circle: 0 the sun on the horizon at dawn, 0.25 noon, 0.5 on the horizon at dusk, 0.75 midnight */
export const dayPhase = (time: number) => sunAngle(time) / (Math.PI * 2)

/** sun height: sin of the sun angle, -1..1 */
export const sunHeight = (time: number) => Math.sin(sunAngle(time))

/**
 * The moon's angle, radians (0 the east horizon, PI / 2 overhead, PI the west horizon), also the stars'
 * turn: one calm, even pace all day (a whole turn a day), highest at midnight. It rises a while before
 * sunset and sets a while after sunrise (the sky draws it faint by day).
 */
export const moonAngle = (time: number) => Math.PI / 2 + ((timeOfDay(time) - MIDNIGHT) / DAY_LENGTH) * Math.PI * 2

/** 0 at night .. 1 in daylight: eased up over the sunrise and down over the sunset */
export const daylight = (time: number) => {
  const t = timeOfDay(time)
  if (t < SUNRISE_SECONDS) return smoother(t / SUNRISE_SECONDS)
  if (t < SUNSET_START) return 1
  if (t < SUNSET_END) return 1 - smoother((t - SUNSET_START) / SUNSET_SECONDS)
  return 0
}

/**
 * 0..1, the warm light of sunrise and sunset: 1 with the sun on the horizon, swelling from
 * TWILIGHT_MARGIN s before the sunrise (sunset) begins and gone TWILIGHT_MARGIN s after it ends; 0 by day and by night
 */
export const twilight = (time: number) => {
  const t = timeOfDay(time)
  return Math.max(hump(away(t, SUN_RISES) / (SUNRISE_SECONDS / 2 + TWILIGHT_MARGIN)), hump(away(t, SUN_SETS) / (SUNSET_SECONDS / 2 + TWILIGHT_MARGIN)))
}

/** day for the server: monsters burn, beds refuse (from the sun on the horizon at dawn to the sun on the horizon at dusk) */
export const isDaytime = (time: number) => daylight(time) > 0.5

/** new worlds start in the morning: full daylight, the sun low in the east */
export const START_TIME = SUNRISE_SECONDS + 30
/** after a night slept through: just after the sun is up (in the sunrise glow, already day for isDaytime) */
export const WAKE_TIME = SUN_RISES + 15
