/**
 * Weather, shared by the server (monsters, sleeping) and the browser (rain, snow, sky, thunder).
 *
 * It is worked out from the world's seed and its clock alone: every player of a world sees the same
 * shower and the same lightning at the same moment, a saved world comes back with the weather it had,
 * and nothing is sent over the network for it.
 *
 * The world's time is cut into 5-minute spells: about 6 in 10 are clear, 3 in 10 rain, 1 in 10 a
 * thunderstorm. A new spell fades in over half a minute; the first 10 minutes of a world are clear.
 * Where it falls: snow in snowy lands, on glaciers and high peaks; nothing in deserts, canyons and the
 * other realms (the Cinderlands, the Drift).
 */
import { biomeAt, BIOME } from './worldgen.ts'
import { SEA_LEVEL } from './constants.ts'

/** one spell of weather (seconds of world time) */
export const WEATHER_SPELL = 300
/** a new spell takes this long to come in (seconds) */
export const WEATHER_FADE = 30
/** the first spells of a world are clear */
const CLEAR_SPELLS = 2
/** lightning: a chance of one strike in every window this long (seconds) during a storm */
const STRIKE_WINDOW = 7

export type WeatherKind = 0 | 1 | 2
export const CLEAR: WeatherKind = 0
export const RAIN: WeatherKind = 1
export const STORM: WeatherKind = 2

/** the weather now: rain 0..1 (how hard it falls; a storm rains too), storm 0..1 (dark sky, lightning) */
export type Weather = { rain: number; storm: number }

/** 0..1 from a seed and two integers (the same everywhere) */
const hash = (seed: number, a: number, b: number) => {
  let h = (Math.imul(seed | 0, 0x27d4eb2d) ^ Math.imul(a | 0, 0x165667b1) ^ Math.imul(b | 0, 0x9e3779b1)) >>> 0
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b) >>> 0
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/** the seed as an integer (worlds' seeds are fractions of 1 in single player tools) */
const intSeed = (seed: number) => (Number.isInteger(seed) ? seed : Math.floor(seed * 2147483647)) | 0

/** what one spell is */
export const spellKind = (seed: number, spell: number): WeatherKind => {
  if (spell < CLEAR_SPELLS) return CLEAR
  const r = hash(intSeed(seed), spell, 11)
  return r < 0.6 ? CLEAR : r < 0.9 ? RAIN : STORM
}

const smooth = (x: number) => {
  const t = Math.min(1, Math.max(0, x))
  return t * t * (3 - 2 * t)
}

/**
 * The weather at a world time (into `out`: no allocation). Each spell fades in from the one before
 * over its first half minute; rain comes and goes a little within a spell.
 */
export const weatherAt = (seed: number, time: number, out: Weather): Weather => {
  const spell = Math.floor(time / WEATHER_SPELL)
  const k = spellKind(seed, spell)
  const prev = spellKind(seed, spell - 1)
  const w = smooth((time - spell * WEATHER_SPELL) / WEATHER_FADE)
  const rain = (prev ? 1 : 0) + ((k ? 1 : 0) - (prev ? 1 : 0)) * w
  out.storm = (prev === STORM ? 1 : 0) + ((k === STORM ? 1 : 0) - (prev === STORM ? 1 : 0)) * w
  // heavier and lighter showers within a spell (storms always pour)
  const swell = 0.8 + 0.2 * Math.sin(time * 0.045 + hash(intSeed(seed), 0, 5) * 6.283)
  out.rain = rain * Math.max(swell, out.storm)
  return out
}

/** what falls at a place: 'snow' on cold ground and high peaks, 'none' in dry lands and other realms */
export type Precip = 'rain' | 'snow' | 'none'

export const precipAt = (seed: number, x: number, y: number, z: number, gen = 1): Precip => {
  const b = biomeAt(seed, Math.floor(x), Math.floor(z), gen)
  if (b === BIOME.desert || b === BIOME.canyon || b >= BIOME.cinder_wastes) return 'none'
  if (b === BIOME.snowy || b === BIOME.glacier || b === BIOME.peaks || y > SEA_LEVEL + 56) return 'snow'
  return 'rain'
}

/**
 * The lightning strike between two world times (t0, t1], or -1: its time. A storm has a chance of one
 * in each 7-second window; `strikeRoll` gives the same strike's direction and distance to everyone.
 */
export const strikeBetween = (seed: number, t0: number, t1: number, out: Weather): number => {
  if (!(t1 > t0) || t1 - t0 > 5) return -1
  const s = intSeed(seed)
  for (let win = Math.floor(t0 / STRIKE_WINDOW); win <= Math.floor(t1 / STRIKE_WINDOW); win++) {
    if (hash(s, win, 23) > 0.55) continue
    const at = (win + 0.1 + 0.8 * hash(s, win, 29)) * STRIKE_WINDOW
    if (at <= t0 || at > t1) continue
    if (weatherAt(seed, at, out).storm < 0.6) continue
    return at
  }
  return -1
}

/** a strike's own numbers 0..1 (which way, how far, its shape), the same for everyone */
export const strikeRoll = (seed: number, at: number, k: number) => hash(intSeed(seed), Math.floor(at * 10), 100 + k)

/** dark enough for monsters out of doors, and for sleeping (a thunderstorm) */
export const isStormy = (seed: number | undefined, time: number, out: Weather) => seed !== undefined && weatherAt(seed, time, out).storm > 0.5
