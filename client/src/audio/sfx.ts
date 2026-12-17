/**
 * Original block sounds, synthesized into small AudioBuffers (no sound files), per kind of material
 * (STEP_KINDS: the block sound groups, with gravel, snow, wool and metal told apart by underfoot.ts),
 * all by crunch.ts at 32 kHz, 1 - 2 ms each to make.
 *
 * Breaking and placing / digging (BREAKS, HITS): 11 materials x 4 variants each, a break
 * ~0.25 - 0.5 s, a hit ~0.1 - 0.2 s (~3.2 MB in all, less than the 7 groups' sounds they replaced).
 *
 * Footsteps (STEPS, 11 materials x 4 variants, ~0.15 - 0.25 s each, ~1.1 MB): one soft contact each,
 * a smooth hush of the ground's own colour that swells in over a few ms and fades, a light grain on
 * top (blades, grains, pebbles, leaves) and a soft weight under it. No second hit (the heel, then the
 * toe: at 2.6 steps a second that gallops), no hiss over ~5 kHz, no low thump, nothing pitched but
 * metal's faint clink: a step is heard thousands of times, so it stays smooth and quiet.
 */
import { hitOf, makeCrunch, type Crunch } from './crunch'

export const VARIANTS = 4

/**
 * The kinds of material, underfoot and in the hand. The block sound groups lump some together (gravel
 * and snow with sand, wool with leaves, metal with stone); these tell them apart (underfoot.ts).
 */
export const STEP_KINDS = ['grass', 'dirt', 'sand', 'gravel', 'snow', 'stone', 'metal', 'wood', 'cloth', 'leaf', 'glass'] as const
export type StepKind = (typeof STEP_KINDS)[number]

/**
 * A footstep: one soft contact (see the top). Loudness (the loudest 50 ms, A-weighted): about -22 dB,
 * the soft grounds (sand, snow, leaves) and metal and glass -23, wool -24; played at STEP_VOLUME.
 */
const STEPS: Record<StepKind, Crunch> = {
  // a soft swish of blades, a few crisp ones
  grass: {
    seconds: 0.2, loud: 0.074, rise: 0.008, fall: 0.05, bursts: [[0, 1]],
    layers: [
      { rate: 0, decay: 0, res: [[1600, 0.25, 1.2, 1], [3000, 0.25, 1.4, 0.4], [600, 0.2, 1.3, 0.45]], level: 1 },
      { rate: 450, decay: 0.0008, res: [[2400, 0.4, 2.5, 1]], level: 2.5 }
    ],
    thud: [0.18, 300, 0.03, 0.008], hp: 140, lp: 5000
  },
  // a muffled pat
  dirt: {
    seconds: 0.2, loud: 0.088, rise: 0.007, fall: 0.045, bursts: [[0, 1]],
    layers: [
      { rate: 0, decay: 0, res: [[450, 0.2, 1.2, 1], [900, 0.2, 1.4, 0.55]], level: 1 },
      { rate: 300, decay: 0.0012, res: [[1400, 0.4, 2, 1]], level: 2 }
    ],
    thud: [0.25, 280, 0.03, 0.007], hp: 120, lp: 3800
  },
  // a soft shuffle of grains
  sand: {
    seconds: 0.22, loud: 0.065, rise: 0.012, fall: 0.055, bursts: [[0, 1]],
    layers: [
      { rate: 0, decay: 0, res: [[2000, 0.3, 1.1, 1], [3500, 0.3, 1.3, 0.45]], level: 1 },
      { rate: 1500, decay: 0.0004, res: [[2600, 0.45, 2, 1]], level: 2 }
    ],
    thud: [0.1, 280, 0.03, 0.01], hp: 200, lp: 5500
  },
  // small stones shifting
  gravel: {
    seconds: 0.22, loud: 0.075, rise: 0.007, fall: 0.05, bursts: [[0, 1]],
    layers: [
      { rate: 0, decay: 0, res: [[1500, 0.3, 1.3, 1], [700, 0.2, 1.5, 0.4]], level: 1 },
      { rate: 700, decay: 0.0008, res: [[1200, 0.45, 3.5, 1], [2200, 0.45, 4, 0.6]], level: 3 }
    ],
    thud: [0.16, 300, 0.028, 0.006], hp: 150, lp: 5500
  },
  // packed snow pressed down, a faint creak
  snow: {
    seconds: 0.22, loud: 0.071, rise: 0.012, fall: 0.055, bursts: [[0, 1]],
    layers: [
      { rate: 0, decay: 0, res: [[900, 0.2, 1.6, 1], [1800, 0.2, 1.8, 0.45]], level: 1 },
      { rate: 600, decay: 0.0008, res: [[1100, 0.3, 3, 1]], level: 1.8 },
      { rate: 150, decay: 0.004, res: [[1300, 0.15, 7, 1]], level: 0.4 }
    ],
    thud: [0.18, 280, 0.035, 0.01], hp: 150, lp: 4500
  },
  // a soft tap on stone
  stone: {
    seconds: 0.16, loud: 0.076, rise: 0.004, fall: 0.032, bursts: [[0, 1]],
    layers: [
      { rate: 0, decay: 0, res: [[1300, 0.25, 1.4, 1], [2400, 0.25, 1.6, 0.4], [700, 0.2, 1.8, 0.5]], level: 1 },
      { rate: 400, decay: 0.0006, res: [[2000, 0.35, 2.5, 1]], level: 1.5 }
    ],
    crack: [0.12, 1200, 1], thud: [0.22, 350, 0.022, 0.004], hp: 160, lp: 5000
  },
  // a light clink
  metal: {
    seconds: 0.18, loud: 0.07, rise: 0.003, fall: 0.028, bursts: [[0, 1]],
    layers: [{ rate: 0, decay: 0, res: [[1900, 0.25, 1.5, 1]], level: 0.6 }],
    crack: [0.12, 1800, 1], clank: { f: 900, ratios: [1, 2.76], levels: [1, 0.35], decays: [0.022, 0.012], level: 0.22 },
    thud: [0.2, 350, 0.02, 0.003], hp: 200, lp: 6000
  },
  // a warm knock on boards
  wood: {
    seconds: 0.16, loud: 0.089, rise: 0.004, fall: 0.032, bursts: [[0, 1]],
    layers: [
      { rate: 0, decay: 0, res: [[950, 0.2, 1.6, 1], [1700, 0.2, 1.8, 0.4]], level: 0.8 },
      { rate: 0, decay: 0, res: [[330, 0.1, 3, 1], [620, 0.1, 3, 0.55]], level: 0.8 }
    ],
    thud: [0.22, 380, 0.022, 0.004], hp: 140, lp: 4200
  },
  // wool, carpet, a bed: a soft pat
  cloth: {
    seconds: 0.18, loud: 0.077, rise: 0.014, fall: 0.045, bursts: [[0, 1]],
    layers: [{ rate: 0, decay: 0, res: [[480, 0.3, 0.9, 1], [950, 0.3, 1, 0.4]], level: 1 }],
    thud: [0.25, 260, 0.035, 0.012], hp: 110, lp: 1700
  },
  // leaves rustling underfoot
  leaf: {
    seconds: 0.24, loud: 0.064, rise: 0.01, fall: 0.055, bursts: [[0, 1]], crumble: [1, 0.08, 0.3],
    layers: [
      { rate: 0, decay: 0, res: [[2000, 0.3, 1.3, 1], [3300, 0.3, 1.5, 0.45]], level: 1 },
      { rate: 800, decay: 0.0006, res: [[2600, 0.45, 2.5, 1]], level: 2.2 }
    ],
    hp: 220, lp: 5500
  },
  // a soft tick on glass or ice
  glass: {
    seconds: 0.16, loud: 0.064, rise: 0.003, fall: 0.026, bursts: [[0, 1]],
    layers: [{ rate: 0, decay: 0, res: [[2500, 0.25, 1.5, 1]], level: 0.8 }],
    crack: [0.12, 1500, 1], pieces: [2, 2500, 5000, 0.01, 0.1, 0.03], thud: [0.16, 350, 0.02, 0.003], hp: 250, lp: 6500
  }
}

/** one variant (0..3) of a footstep */
export const makeStep = (ctx: BaseAudioContext, kind: StepKind, variant: number) =>
  makeCrunch(ctx, STEPS[kind], (STEP_KINDS.indexOf(kind) * VARIANTS + variant + 1) * 6151 + 17)

/**
 * A block breaking: the hit (a crack for hard materials), then the pieces coming apart at random over
 * a quarter of a second or so. Loudness (the loudest 50 ms, A-weighted): about -22 dB, the soft
 * materials (sand, snow, leaves, wool) quieter, stone and glass a touch firmer.
 */
const BREAKS: Record<StepKind, Crunch> = {
  // turf torn up: crisp blades over crumbling soil
  grass: {
    seconds: 0.45, loud: 0.08, rise: 0.003, fall: 0.05, bursts: [[0, 1]], crumble: [7, 0.28, 0.5],
    layers: [
      { rate: 2600, decay: 0.0009, res: [[2200, 0.35, 2.2, 1], [4000, 0.3, 2.5, 0.5]], level: 1 },
      { rate: 1200, decay: 0.0018, res: [[650, 0.35, 2, 1], [1300, 0.3, 2.5, 0.6]], level: 0.9 }
    ],
    thud: [0.3, 330, 0.03], hp: 130, lp: 8000
  },
  // a clod crumbling: soft, low, many small lumps
  dirt: {
    seconds: 0.45, loud: 0.088, rise: 0.003, fall: 0.05, bursts: [[0, 1]], crumble: [8, 0.3, 0.55],
    layers: [
      { rate: 1500, decay: 0.0024, res: [[430, 0.35, 1.8, 1], [900, 0.35, 2.2, 0.7], [1700, 0.3, 2.6, 0.35]], level: 1 },
      { rate: 2200, decay: 0.0008, res: [[2300, 0.4, 2, 1]], level: 0.3 }
    ],
    thud: [0.35, 300, 0.035], hp: 110, lp: 5500
  },
  // a soft pour of grains
  sand: {
    seconds: 0.5, loud: 0.058, rise: 0.01, fall: 0.06, bursts: [[0, 1]], crumble: [9, 0.36, 0.6],
    layers: [
      { rate: 8000, decay: 0.0005, res: [[2600, 0.45, 1.6, 1], [4500, 0.4, 1.8, 0.6]], level: 1 },
      { rate: 700, decay: 0.0015, res: [[950, 0.4, 2, 1]], level: 0.35 }
    ],
    thud: [0.12, 300, 0.03], hp: 220, lp: 7500
  },
  // pebbles knocking together
  gravel: {
    seconds: 0.45, loud: 0.075, rise: 0.003, fall: 0.045, bursts: [[0, 1]], crumble: [8, 0.3, 0.6],
    layers: [
      { rate: 900, decay: 0.0012, res: [[1200, 0.45, 5, 1], [2200, 0.45, 6, 0.8], [3600, 0.4, 6, 0.45]], level: 1 },
      { rate: 2600, decay: 0.0006, res: [[3000, 0.4, 2, 1]], level: 0.3 }
    ],
    pieces: [12, 1500, 4200, 0.005, 0.22, 0.3], thud: [0.22, 330, 0.025], hp: 140, lp: 8500
  },
  // packed snow giving way, a little squeak in it
  snow: {
    seconds: 0.42, loud: 0.067, rise: 0.006, fall: 0.05, bursts: [[0, 1]], crumble: [6, 0.26, 0.45],
    layers: [
      { rate: 2000, decay: 0.0012, res: [[1050, 0.3, 4, 1], [2100, 0.3, 4, 0.55]], level: 1 },
      { rate: 350, decay: 0.004, res: [[1450, 0.15, 12, 1]], level: 0.3 }
    ],
    thud: [0.22, 300, 0.03], hp: 150, lp: 6500
  },
  // a sharp crack, then gritty chips
  stone: {
    seconds: 0.4, loud: 0.082, rise: 0.0008, fall: 0.03, bursts: [[0, 1]], crumble: [7, 0.25, 0.45],
    layers: [
      { rate: 2200, decay: 0.0007, res: [[1900, 0.4, 3, 1], [3300, 0.4, 3.5, 0.6]], level: 1 },
      { rate: 700, decay: 0.0015, res: [[800, 0.35, 3, 1], [1500, 0.35, 4, 0.6]], level: 0.7 }
    ],
    crack: [0.9, 1300, 3], pieces: [12, 2200, 5500, 0.004, 0.28, 0.25], thud: [0.32, 380, 0.02], hp: 140, lp: 9000
  },
  // a clank that rings briefly, a little grit
  metal: {
    seconds: 0.45, loud: 0.081, rise: 0.0008, fall: 0.03, bursts: [[0, 1], [0.05, 0.35]], crumble: [3, 0.15, 0.3],
    layers: [{ rate: 1500, decay: 0.0008, res: [[2600, 0.4, 3, 1]], level: 0.6 }],
    crack: [0.7, 2000, 2], pieces: [6, 1500, 4000, 0.02, 0.2, 0.18],
    clank: { f: 760, ratios: [1, 2.76, 5.4], levels: [1, 0.55, 0.3], decays: [0.04, 0.028, 0.018], level: 0.4 },
    thud: [0.2, 380, 0.02], hp: 180, lp: 10000
  },
  // a dry snap, splintering fibres, a short woody knock
  wood: {
    seconds: 0.42, loud: 0.078, rise: 0.0008, fall: 0.028, bursts: [[0, 1]], crumble: [6, 0.22, 0.5],
    layers: [
      { rate: 1700, decay: 0.001, res: [[1100, 0.3, 4, 1], [2000, 0.3, 4.5, 0.65], [3200, 0.3, 4, 0.35]], level: 1 },
      { rate: 450, decay: 0.002, res: [[380, 0.25, 5, 1], [700, 0.25, 5, 0.6]], level: 0.6 }
    ],
    crack: [0.8, 800, 3], pieces: [8, 900, 2200, 0.004, 0.2, 0.22], thud: [0.25, 420, 0.016], hp: 150, lp: 8000
  },
  // wool: a soft muffled puff
  cloth: {
    seconds: 0.35, loud: 0.066, rise: 0.012, fall: 0.05, bursts: [[0, 1]], crumble: [4, 0.16, 0.35],
    layers: [{ rate: 6000, decay: 0.0006, res: [[550, 0.4, 0.9, 1], [1100, 0.4, 1, 0.5]], level: 1 }],
    thud: [0.35, 280, 0.035], hp: 110, lp: 2200
  },
  // leaves crackling and rustling, a twig or two
  leaf: {
    seconds: 0.45, loud: 0.061, rise: 0.008, fall: 0.05, bursts: [[0, 1]], crumble: [9, 0.32, 0.65],
    layers: [
      { rate: 2400, decay: 0.0007, res: [[2200, 0.45, 2.5, 1], [3800, 0.4, 3, 0.6]], level: 1 },
      { rate: 6000, decay: 0.0004, res: [[4200, 0.4, 1.4, 1]], level: 0.3 },
      { rate: 220, decay: 0.0015, res: [[1200, 0.3, 5, 1]], level: 0.45 }
    ],
    hp: 260, lp: 8500
  },
  // a crack, then the shards tinkling down
  glass: {
    seconds: 0.6, loud: 0.08, rise: 0.0005, fall: 0.025, bursts: [[0, 1], [0.03, 0.45]], crumble: [5, 0.2, 0.35],
    layers: [{ rate: 3500, decay: 0.0006, res: [[3200, 0.4, 2.5, 1], [5200, 0.35, 3, 0.5]], level: 1 }],
    crack: [1, 1600, 3], pieces: [30, 2500, 7000, 0.02, 0.4, 0.42, 0.35], hp: 350, lp: 9500
  }
}

/** placing a block, a tick of digging at one: one contact of the same material, as loud */
const HITS = Object.fromEntries(STEP_KINDS.map(k => [k, hitOf(BREAKS[k])])) as Record<StepKind, Crunch>

/** one variant (0..3) of a block of this material breaking */
export const makeBreak = (ctx: BaseAudioContext, kind: StepKind, variant: number) =>
  makeCrunch(ctx, BREAKS[kind], (STEP_KINDS.indexOf(kind) * VARIANTS + variant + 1) * 7919 + 104729)

/** one variant (0..3) of a block of this material placed or dug at */
export const makeHit = (ctx: BaseAudioContext, kind: StepKind, variant: number) =>
  makeCrunch(ctx, HITS[kind], (STEP_KINDS.indexOf(kind) * VARIANTS + variant + 1) * 7919)
