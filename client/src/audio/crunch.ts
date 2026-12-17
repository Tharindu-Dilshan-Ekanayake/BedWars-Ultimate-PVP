/**
 * Original block sounds for breaking, placing, digging and footsteps, synthesized (no sound files): thousands of
 * tiny random impacts (grains of soil, blades of grass, fibres of wood, chips of stone), each ringing
 * through a few resonances of the material that wander at every impact, the way crumbling soil,
 * gravel, leaves or splintering wood really sound (stochastic impact synthesis). Hard materials crack
 * at the first contact; a block's weight is low filtered noise, never a low sine (a decaying low sine
 * is a drum: the old sounds were built on one, and players heard drums); glass shards, stone chips and
 * splinters ring as they fly; metal clanks. Each sound's crumbling comes at random, so no two variants
 * share a rhythm. A footstep is mostly a steady layer (rate 0: a smooth hush of the ground's own colour
 * under one soft swell) with a few grains on top. Made in the synth worker (synth.worker.ts) at CRUNCH_RATE.
 */

/** small seeded PRNG: the same sounds on every load, different per variant */
const rng = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0
  return seed / 4294967296
}

const TWO_PI = Math.PI * 2
/** one-pole filter coefficient for a cutoff */
const coef = (fc: number, sr: number) => 1 - Math.exp((-TWO_PI * fc) / sr)

/** a layer of tiny impacts */
type Layer = {
  /** impacts a second at full strength; 0: none, a steady hush under the bursts (the smooth body of a footstep) */
  rate: number
  /** an impact's noise dies away over about this (s) */
  decay: number
  /** resonances: centre (Hz), how far it wanders at each impact (share either way), Q, weight */
  res: [number, number, number, number][]
  /** share in the mix */
  level: number
}

export type Crunch = {
  seconds: number
  /** loudness: RMS of the loudest 50 ms */
  loud: number
  /** the hit, then the pieces coming apart: [s, strength] (later ones moved and re-weighted per variant) */
  bursts: [number, number][]
  /** each burst rises over `rise` and dies away over `fall` (s) */
  rise: number
  fall: number
  /** the block crumbling after the hit: this many smaller bursts at random over `span` s, up to `strength` (fewer and weaker later) */
  crumble?: [number, number, number]
  layers: Layer[]
  /** the first contact of a hard material: a few clicks within ~6 ms [level, highpass Hz, clicks] */
  crack?: [number, number, number]
  /** the block's weight: low filtered noise at the hit, no pitch [level, lowpass Hz, decay s, rise s (2 ms)] */
  thud?: [number, number, number, number?]
  /** pieces that ring as they fly (glass shards, stone chips, splinters):
   *  [how many, lowest Hz, highest Hz, ring s, level, over s, a second partial's share] */
  pieces?: [number, number, number, number, number, number, number?]
  /** a metal block's clank: inharmonic partials struck at the hit */
  clank?: { f: number; ratios: number[]; levels: number[]; decays: number[]; level: number }
  /** the final band (Hz) */
  hp: number
  lp: number
}

/** RBJ biquad coefficients b0 b1 b2 a1 a2 (a0 = 1) into c at o */
const biquad = (c: Float64Array, o: number, type: 'bp' | 'hp' | 'lp', f: number, q: number, sr: number) => {
  const w = (TWO_PI * Math.min(f, sr * 0.45)) / sr
  const cw = Math.cos(w)
  const alpha = Math.sin(w) / (2 * q)
  const a0 = 1 + alpha
  if (type === 'bp') {
    c[o] = alpha / a0
    c[o + 1] = 0
    c[o + 2] = -alpha / a0
  } else if (type === 'hp') {
    c[o] = (1 + cw) / 2 / a0
    c[o + 1] = -(1 + cw) / a0
    c[o + 2] = (1 + cw) / 2 / a0
  } else {
    c[o] = (1 - cw) / 2 / a0
    c[o + 1] = (1 - cw) / a0
    c[o + 2] = (1 - cw) / 2 / a0
  }
  c[o + 3] = (-2 * cw) / a0
  c[o + 4] = (1 - alpha) / a0
}

const filterAll = (x: Float32Array, n: number, type: 'hp' | 'lp', f: number, sr: number) => {
  const c = new Float64Array(5)
  biquad(c, 0, type, f, Math.SQRT1_2, sr)
  let x1 = 0
  let x2 = 0
  let y1 = 0
  let y2 = 0
  for (let i = 0; i < n; i++) {
    const v = x[i]
    const y = c[0] * v + c[1] * x1 + c[2] * x2 - c[3] * y1 - c[4] * y2
    x2 = x1
    x1 = v
    y2 = y1
    y1 = y
    x[i] = y
  }
}

/**
 * The rate these are made at: nothing in them is over 12 kHz, so a third less memory and work than at
 * 48 kHz (the browser converts the rate as it plays them, as it does for every change of pitch)
 */
export const CRUNCH_RATE = 32000
/** each resonance's tunings across its wander (an impact picks one: no trigonometry per impact) */
const TUNES = 24

/** a block sound by its recipe (made into a buffer only as long as it is heard) */
export const makeCrunch = (ctx: BaseAudioContext, r: Crunch, seed: number) => {
  const sr = Math.min(ctx.sampleRate, CRUNCH_RATE)
  const rand = rng(seed)
  // each variant a little different: its resonances, the pieces' times and strengths
  const vary = 0.94 + rand() * 0.12
  const n = Math.floor(r.seconds * sr)
  const out = new Float32Array(n)

  // the bursts: the set ones, then the crumbling (at random: never the same rhythm twice)
  const [cn, cspan, cs] = r.crumble ?? [0, 0, 0]
  const nb = r.bursts.length + cn
  const bStart = new Int32Array(nb)
  const bGain = new Float64Array(nb)
  for (let b = 0; b < r.bursts.length; b++) {
    const [t, s] = r.bursts[b]
    bStart[b] = Math.floor((b === 0 ? t : t * (0.85 + rand() * 0.3)) * sr)
    bGain[b] = b === 0 ? s : s * (0.8 + rand() * 0.4)
  }
  for (let j = 0; j < cn; j++) {
    const t = 0.008 + cspan * Math.pow(rand(), 1.25)
    bStart[r.bursts.length + j] = Math.floor(t * sr)
    bGain[r.bursts.length + j] = cs * (0.35 + 0.65 * rand()) * (1 - (0.7 * t) / (cspan + 0.008))
  }
  // in order of start; each rises on its own, then joins one shared fall (they all fall alike)
  const order = Array.from({ length: nb }, (_, b) => b).sort((a, b) => bStart[a] - bStart[b])
  const rising = new Int32Array(nb)
  const rise = Math.max(1, Math.floor(r.rise * sr))
  const kFall = Math.exp(-1 / (r.fall * sr))

  // the impact layers: per layer its impact level; per resonance its tunings, its state and its tuning now
  const L = r.layers.length
  const pImpact = new Float64Array(L)
  const kImpact = new Float64Array(L)
  const level = new Float64Array(L)
  const acc = new Float64Array(L)
  const first = new Int32Array(L + 1)
  for (let l = 0; l < L; l++) {
    const layer = r.layers[l]
    pImpact[l] = (layer.rate * (0.9 + rand() * 0.2)) / sr
    kImpact[l] = Math.exp(-1 / (layer.decay * sr))
    level[l] = layer.level
    first[l + 1] = first[l] + layer.res.length
  }
  const R = first[L]
  // per tuning: b0 (b1 = 0, b2 = -b0), a1, a2 and a gain (the same loudness from white noise whatever the centre and Q)
  const tbl = new Float64Array(R * TUNES * 4)
  const cur = new Int32Array(R)
  const st = new Float64Array(R * 4)
  const bc = new Float64Array(5)
  for (let l = 0; l < L; l++)
    r.layers[l].res.forEach(([centre, spread, q, weight], j) => {
      const k = first[l] + j
      for (let t = 0; t < TUNES; t++) {
        const f = centre * vary * (1 + spread * ((2 * t) / (TUNES - 1) - 1))
        biquad(bc, 0, 'bp', f, q, sr)
        const o = (k * TUNES + t) * 4
        tbl[o] = bc[0]
        tbl[o + 1] = bc[3]
        tbl[o + 2] = bc[4]
        tbl[o + 3] = weight * Math.sqrt((q * 1000) / f)
      }
      cur[k] = (k * TUNES + Math.floor(rand() * TUNES)) * 4
    })

  let falling = 0
  let next = 0
  let nRising = 0
  for (let i = 0; i < n; i++) {
    // the strength now
    falling *= kFall
    while (next < nb && bStart[order[next]] <= i) rising[nRising++] = order[next++]
    let e = falling
    for (let j = 0; j < nRising; j++) {
      const b = rising[j]
      const u = i - bStart[b]
      if (u < rise) e += (bGain[b] * u) / rise
      else {
        falling += bGain[b]
        e += bGain[b]
        rising[j] = rising[--nRising]
        j--
      }
    }
    let v = 0
    for (let l = 0; l < L; l++) {
      if (pImpact[l] === 0) acc[l] = e
      else if (rand() < pImpact[l] * e) {
        // many small impacts, a few big ones; each a slightly different grain
        acc[l] += e * (0.15 + 0.85 * rand() * rand())
        for (let k = first[l]; k < first[l + 1]; k++) cur[k] = (k * TUNES + Math.floor(rand() * TUNES)) * 4
      }
      const x = acc[l] * (rand() * 2 - 1)
      if (pImpact[l] > 0) acc[l] *= kImpact[l]
      let y = 0
      for (let k = first[l]; k < first[l + 1]; k++) {
        const o = cur[k]
        const s = k * 4
        const yy = tbl[o] * (x - st[s + 1]) - tbl[o + 1] * st[s + 2] - tbl[o + 2] * st[s + 3]
        st[s + 1] = st[s]
        st[s] = x
        st[s + 3] = st[s + 2]
        st[s + 2] = yy
        y += yy * tbl[o + 3]
      }
      v += y * level[l]
    }
    out[i] = v
  }

  // the crack: clicks of bright noise over the first few ms
  if (r.crack) {
    const [lv, hp, clicks] = r.crack
    const a = coef(hp, sr)
    const k = Math.exp(-1 / (0.0006 * sr))
    const at = Array.from({ length: clicks }, (_, j) => (j === 0 ? 0 : Math.floor((0.001 + rand() * 0.005) * sr)))
    const env = at.map((_, j) => (j === 0 ? 1 : 0.35 + rand() * 0.45))
    const len = Math.min(n, Math.floor(0.014 * sr))
    let lp = 0
    for (let i = 0; i < len; i++) {
      let g = 0
      for (let j = 0; j < clicks; j++) if (i >= at[j]) g += env[j] *= i === at[j] ? 1 : k
      const w = rand() * 2 - 1
      lp += a * (w - lp)
      out[i] += (w - lp) * g * lv
    }
  }

  // the weight: low noise, no pitch
  if (r.thud) {
    const [lv, lpHz, decay, thudRise = 0.002] = r.thud
    const a = coef(lpHz * vary, sr)
    const k = Math.exp(-1 / (decay * sr))
    const up = Math.floor(thudRise * sr)
    const len = Math.min(n, Math.floor(decay * 7 * sr))
    // two lowpasses take most of white noise away: back up to about its loudness
    const norm = Math.sqrt(sr / 2 / (lpHz * 1.2))
    let s1 = 0
    let s2 = 0
    let g = 1
    for (let i = 0; i < len; i++) {
      const w = rand() * 2 - 1
      s1 += a * (w - s1)
      s2 += a * (s1 - s2)
      out[i] += s2 * norm * lv * (i < up ? i / up : (g *= k))
    }
  }

  // pieces ringing as they fly: more of them early, weaker later
  if (r.pieces) {
    const [count, lo, hi, ring, lv, span, second = 0] = r.pieces
    for (let j = 0; j < count; j++) {
      const t = 0.003 + span * Math.pow(rand(), 1.5)
      const f = lo * Math.pow(hi / lo, rand()) * vary
      const amp = lv * (0.35 + 0.65 * rand()) * (1 - (0.6 * t) / (span + 0.003))
      const life = ring * (0.6 + 0.8 * rand())
      for (const [ff, aa, ll] of second ? [[f, amp, life], [f * (2.3 + rand() * 0.6), amp * second, life * 0.6]] : [[f, amp, life]]) {
        if (ff > sr * 0.45) continue
        const w = (TWO_PI * ff) / sr
        const cw = 2 * Math.cos(w)
        const k = Math.exp(-1 / (ll * sr))
        let y1 = 0
        let y2 = -Math.sin(w)
        let g = aa
        for (let i = Math.floor(t * sr); i < n && g > 1e-4; i++) {
          const y = cw * y1 - y2
          y2 = y1
          y1 = y
          out[i] += y * g
          g *= k
        }
      }
    }
  }

  // a metal block's clank
  if (r.clank) {
    const { f, ratios, levels, decays, level: lv } = r.clank
    const up = 0.0015 * sr
    ratios.forEach((ratio, j) => {
      const ff = f * vary * ratio * (0.99 + rand() * 0.02)
      if (ff > sr * 0.45) return
      const w = (TWO_PI * ff) / sr
      const cw = 2 * Math.cos(w)
      const k = Math.exp(-1 / (decays[j] * sr))
      let y1 = 0
      let y2 = -Math.sin(w)
      let g = levels[j] * lv
      for (let i = 0; i < n && g > 1e-4; i++) {
        const y = cw * y1 - y2
        y2 = y1
        y1 = y
        out[i] += y * g * Math.min(1, i / up)
        g *= k
      }
    })
  }

  // the final band: nothing under `hp` (no boom), nothing harsh over `lp`
  filterAll(out, n, 'hp', r.hp, sr)
  filterAll(out, n, 'hp', r.hp, sr)
  filterAll(out, n, 'lp', r.lp, sr)

  // loudness: the loudest 50 ms to `loud`, peaks under 0.95
  const w = Math.min(n, Math.floor(0.05 * sr))
  let sum = 0
  let most = 0
  let peak = 0
  for (let i = 0; i < n; i++) {
    sum += out[i] * out[i]
    if (i >= w) sum -= out[i - w] * out[i - w]
    if (sum > most) most = sum
    const av = out[i] < 0 ? -out[i] : out[i]
    if (av > peak) peak = av
  }
  const g = most > 0 ? Math.min(r.loud / Math.sqrt(most / w), 0.95 / peak) : 0
  // only as long as it is heard (to 60 dB under its peak), with a short fade
  let end = n
  while (end > 1 && Math.abs(out[end - 1]) < peak * 0.001) end--
  end = Math.min(n, end + Math.floor(0.004 * sr))
  const fade = Math.floor(0.008 * sr)
  const buffer = ctx.createBuffer(1, Math.max(1, end), sr)
  const data = buffer.getChannelData(0)
  for (let i = 0; i < end; i++) data[i] = out[i] * g * Math.min(1, (end - i) / fade)
  return buffer
}

/** a single contact (placing a block, a tick of digging) from the material's breaking recipe */
export const hitOf = (r: Crunch, o: Partial<Crunch> = {}): Crunch => ({
  ...r,
  seconds: Math.min(r.seconds, 0.22),
  bursts: [[0, 1]],
  crumble: [2, 0.06, 0.3],
  pieces: r.pieces && [Math.ceil(r.pieces[0] / 4), r.pieces[1], r.pieces[2], r.pieces[3] * 0.7, r.pieces[4], Math.min(r.pieces[5], 0.08), r.pieces[6]],
  clank: r.clank && { ...r.clank, decays: r.clank.decays.map(d => d * 0.6) },
  ...o
})
