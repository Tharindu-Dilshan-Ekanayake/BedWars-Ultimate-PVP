/**
 * Original effect sounds, synthesized once into small AudioBuffers (no sound files): a door / gate
 * swinging open (a soft wooden creak), closing (a knock), an item picked up (a bright pop), a UI
 * click; combat: a hit, a critical hit, eating, a bow drawn and let go, an arrow landing, a shield
 * block, armour put on, a tool breaking, the player hurt. Like sfx.ts: a few ms each, made in idle time.
 */

export type EffectName =
  | 'open'
  | 'close'
  | 'pop'
  | 'click'
  | 'hit'
  | 'crit'
  | 'munch'
  | 'draw'
  | 'shoot'
  | 'thunk'
  | 'block'
  | 'equip'
  | 'snap'
  | 'hurt'
  // content phase 6: creatures
  | 'moo'
  | 'oink'
  | 'baa'
  | 'cluck'
  | 'snort'
  | 'neigh'
  | 'bark'
  | 'meow'
  | 'growl'
  | 'groan'
  | 'rattle'
  | 'hiss'
  | 'chitter'
  | 'squelch'
  // content phase 8: experience and enchanting
  | 'xp'
  | 'levelup'
  | 'enchant'
  | 'anvil'
  | 'grind'
  // content phase 9: the Cinderlands, potions
  | 'fireball'
  | 'splash'
  | 'crackle'
  | 'wail'
  // content phase 10: townsfolk, trading, raids
  | 'hmm'
  | 'trade'
  | 'deny'
  | 'horn'
  | 'fanfare'
  | 'fangs'
  | 'cackle'
  | 'roar'
  | 'grunt'
  // content phase 11: machines
  | 'piston'
  | 'launch'
  | 'craft'
  | 'fizz'
  // content phase 12
  | 'blink'
  | 'shatter'
  | 'brush'
  // Thirsty Moss drinking; Soaked Moss squeezed into a bucket, drying on heat, dripping
  | 'slurp'
  | 'squeeze'
  | 'steam'
  | 'drip'
  // One Block: the island's next block appears, a chest, a rare block, a new phase, a phase's reward chest
  | 'isle_pop'
  | 'isle_chest'
  | 'isle_lucky'
  | 'isle_phase'
  | 'isle_reward'
  // a rare chest (a cool shimmer), an epic chest (a gong and a bright chord), a monster in the next block (a low growl)
  | 'isle_rare'
  | 'isle_epic'
  | 'isle_warn'
  // an achievement reached (a bright two-note chime); a reward taken (a short rising fanfare)
  | 'achieve'
  | 'reward'
  // funny sounds (the user, 2026-12-17): a jump's spring, flight up and down (a slide whistle), a hard
  // landing's cartoon bonk, a player coming into the room
  | 'boing'
  | 'whee'
  | 'whoop'
  | 'bonk'
  | 'bloop'

const rng = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0
  return seed / 4294967296
}
const TWO_PI = Math.PI * 2

/** fill `seconds` of audio sample by sample from f(t, rand); normalised to `level` */
const make = (ctx: BaseAudioContext, seconds: number, level: number, seed: number, f: (t: number, r: () => number) => number) => {
  const sr = ctx.sampleRate
  const n = Math.floor(seconds * sr)
  const buf = ctx.createBuffer(1, n, sr)
  const d = buf.getChannelData(0)
  const r = rng(seed)
  let peak = 0
  for (let i = 0; i < n; i++) {
    const v = f(i / sr, r)
    d[i] = v
    const a = v < 0 ? -v : v
    if (a > peak) peak = a
  }
  const g = peak > 0 ? level / peak : 0
  const fade = Math.floor(0.008 * sr)
  for (let i = 0; i < n; i++) d[i] *= g * Math.min(1, (n - i) / fade)
  return buf
}

const RECIPES: Record<EffectName, (ctx: BaseAudioContext) => AudioBuffer> = {
  // a creak: a low tone gliding up with a wobble, wood grain noise on it, then a click as it stops
  open: ctx => {
    let phase = 0
    let lp = 0
    return make(ctx, 0.42, 0.5, 11, (t, r) => {
      const f = 150 + 120 * Math.min(1, t / 0.3) + Math.sin(t * 90) * 12
      phase += (TWO_PI * f) / ctx.sampleRate
      lp += 0.08 * (r() * 2 - 1 - lp)
      const env = Math.min(1, t / 0.02) * Math.exp(-t * 4)
      const tone = (Math.sin(phase) + 0.4 * Math.sin(phase * 2.01) + 0.2 * Math.sin(phase * 3.03)) * env
      const click = t > 0.33 ? (r() * 2 - 1) * Math.exp(-(t - 0.33) * 140) * 0.8 : 0
      return tone * (0.7 + lp * 2) + click
    })
  },
  // a knock: a short low thump with a wooden ring
  close: ctx =>
    make(ctx, 0.22, 0.6, 12, (t, r) => {
      const thump = Math.sin(TWO_PI * 95 * t) * Math.exp(-t * 28)
      const ring = (Math.sin(TWO_PI * 230 * t) * 0.6 + Math.sin(TWO_PI * 520 * t) * 0.3) * Math.exp(-t * 40)
      const hit = (r() * 2 - 1) * Math.exp(-t * 300) * 0.7
      return thump + ring + hit
    }),
  // an experience orb: a small glassy bell (two partials, quick shimmer)
  xp: ctx =>
    make(ctx, 0.35, 0.3, 801, t => {
      const env = Math.min(1, t / 0.003) * Math.exp(-t * 11)
      return (Math.sin(TWO_PI * 1568 * t) + 0.45 * Math.sin(TWO_PI * 3920 * t) * Math.exp(-t * 18) + 0.25 * Math.sin(TWO_PI * 2349 * t)) * env
    }),
  // a level gained: a bright rising arpeggio that rings out together
  levelup: ctx => {
    const notes = [523.25, 659.25, 783.99, 1046.5]
    return make(ctx, 1.1, 0.42, 802, t => {
      let v = 0
      notes.forEach((f, i) => {
        const s = t - i * 0.07
        if (s > 0) v += (Math.sin(TWO_PI * f * s) + 0.3 * Math.sin(TWO_PI * f * 2 * s)) * Math.min(1, s / 0.01) * Math.exp(-s * 3.2)
      })
      return v
    })
  },
  // enchanting: a swirl of sparkling partials rising over a soft low hum
  enchant: ctx =>
    make(ctx, 1.3, 0.38, 803, (t, r) => {
      let v = 0.35 * Math.sin(TWO_PI * 110 * t) * Math.sin(Math.PI * Math.min(1, t / 1.3))
      for (let k = 0; k < 7; k++) {
        const s = t - k * 0.12
        if (s <= 0) continue
        const f = 880 * Math.pow(1.122, k) * (1 + 0.15 * s)
        v += 0.4 * Math.sin(TWO_PI * f * s + Math.sin(TWO_PI * 6 * s) * 0.8) * Math.exp(-s * 5)
      }
      return v + (r() * 2 - 1) * 0.02 * Math.exp(-t * 4)
    }),
  // an anvil: a heavy metallic clang (inharmonic partials) with a short hammer thud
  anvil: ctx =>
    make(ctx, 0.9, 0.6, 804, (t, r) => {
      const ring = [523, 1287, 2177, 3311].reduce((v, f, i) => v + Math.sin(TWO_PI * f * t) * Math.exp(-t * (4 + i * 3)) / (i + 1), 0)
      return ring * Math.min(1, t / 0.002) + (r() * 2 - 1) * 0.6 * Math.exp(-t * 60)
    }),
  // a grindstone: gritty filtered noise that wobbles as the wheel turns
  grind: ctx => {
    let lp = 0
    return make(ctx, 0.7, 0.45, 805, (t, r) => {
      lp += 0.18 * (r() * 2 - 1 - lp)
      const wobble = 0.6 + 0.4 * Math.sin(TWO_PI * 9 * t)
      return lp * wobble * Math.min(1, t / 0.05) * Math.min(1, (0.7 - t) / 0.15)
    })
  },
  // a fireball: a whooshing roar of low noise that swells and dies
  fireball: ctx => {
    let lp = 0
    let lp2 = 0
    return make(ctx, 0.8, 0.55, 811, (t, r) => {
      lp += 0.06 * (r() * 2 - 1 - lp)
      lp2 += 0.3 * (r() * 2 - 1 - lp2)
      return (lp * 2.2 + lp2 * 0.25 * Math.exp(-t * 6)) * Math.min(1, t / 0.05) * Math.exp(-t * 3.2)
    })
  },
  // a splash potion: glass breaking (bright clicks) and a wet fizz
  splash: ctx =>
    make(ctx, 0.6, 0.45, 812, (t, r) => {
      const glass = [3100, 4400, 5900].reduce((v, f, i) => v + Math.sin(TWO_PI * f * t + i) * Math.exp(-t * (30 + i * 12)), 0)
      const fizz = (r() * 2 - 1) * 0.5 * Math.exp(-t * 5) * Math.min(1, t / 0.03)
      return glass * 0.6 + fizz
    }),
  // a cinderwisp: a breathy crackle of fire
  crackle: ctx => {
    let lp = 0
    return make(ctx, 0.7, 0.4, 813, (t, r) => {
      lp += 0.25 * (r() * 2 - 1 - lp)
      const pop = r() < 0.004 ? (r() * 2 - 1) * 3 : 0
      return (lp * 0.8 + pop) * Math.sin(Math.PI * Math.min(1, t / 0.7))
    })
  },
  // a wailer: a long, mournful falling cry with a wobble
  wail: ctx => {
    let phase = 0
    return make(ctx, 1.4, 0.5, 814, (t, r) => {
      const f = 520 * Math.exp(-t * 0.5) + 25 * Math.sin(TWO_PI * 5 * t)
      phase += (TWO_PI * f) / ctx.sampleRate
      return (Math.sin(phase) + 0.35 * Math.sin(phase * 2.01) + (r() * 2 - 1) * 0.06) * Math.min(1, t / 0.08) * Math.min(1, (1.4 - t) / 0.4)
    })
  },
  // ---- content phase 10
  // a townsperson: a short nasal murmur, "hrm-hm", the second note higher (a vowel through formants)
  hmm: ctx => {
    let ph = 0
    return make(ctx, 0.5, 0.45, 901, (t, r) => {
      const second = t > 0.24
      const k = second ? t - 0.26 : t
      if (k < 0) return 0
      ph += (TWO_PI * ((second ? 205 : 160) + Math.sin(TWO_PI * 5 * t) * 4 - k * 40)) / ctx.sampleRate
      const voice = Math.sin(ph) + 0.7 * Math.sin(2 * ph) + 0.5 * Math.sin(3 * ph) + 0.35 * Math.sin(5 * ph) + (r() - 0.5) * 0.05
      return voice * Math.min(1, k / 0.03) * Math.min(1, ((second ? 0.24 : 0.22) - k) / 0.08) * (second ? 0.9 : 1)
    })
  },
  // a trade made: two coins clink, then a warm two-note chime
  trade: ctx =>
    make(ctx, 0.8, 0.4, 902, t => {
      const clink = (s: number) => (s > 0 ? [2637, 3951, 5274].reduce((v, f, i) => v + Math.sin(TWO_PI * f * s) * Math.exp(-s * (40 + i * 15)), 0) : 0)
      const bell = (s: number, f: number) => (s > 0 ? (Math.sin(TWO_PI * f * s) + 0.3 * Math.sin(TWO_PI * f * 2 * s)) * Math.min(1, s / 0.01) * Math.exp(-s * 4) : 0)
      return clink(t) * 0.5 + clink(t - 0.06) * 0.4 + bell(t - 0.12, 784) * 0.6 + bell(t - 0.24, 1046.5) * 0.6
    }),
  // a townsperson says no: a low "uh-uh", falling
  deny: ctx => {
    let ph = 0
    return make(ctx, 0.42, 0.45, 903, t => {
      const k = t < 0.17 ? t : t - 0.22
      if (k < 0) return 0
      ph += (TWO_PI * ((t < 0.17 ? 190 : 150) - k * 60)) / ctx.sampleRate
      return (Math.sin(ph) + 0.6 * Math.sin(2 * ph) + 0.3 * Math.sin(3 * ph)) * Math.min(1, k / 0.02) * Math.min(1, (0.17 - k) / 0.06)
    })
  },
  // a raid's horn: a long low brassy call that swells, bends up and fades
  horn: ctx => {
    let ph = 0
    return make(ctx, 2.6, 0.6, 904, (t, r) => {
      const f = 98 * (1 + 0.06 * Math.min(1, t / 0.5)) + Math.sin(TWO_PI * 4.5 * t) * 1.2
      ph += (TWO_PI * f) / ctx.sampleRate
      let v = 0
      for (let h = 1; h <= 8; h++) v += Math.sin(h * ph) * (1 / h) * (h > 2 ? 0.8 + 0.4 * Math.min(1, t / 0.8) : 1)
      return (v + (r() - 0.5) * 0.04) * Math.min(1, t / 0.35) * Math.min(1, (2.6 - t) / 0.9)
    })
  },
  // a raid won: a bright little fanfare (three short notes, then a held chord)
  fanfare: ctx => {
    const notes: [number, number, number][] = [[0, 0.12, 523.25], [0.14, 0.12, 659.25], [0.28, 0.12, 783.99], [0.44, 1.1, 1046.5], [0.44, 1.1, 783.99], [0.44, 1.1, 659.25]]
    return make(ctx, 1.7, 0.45, 905, t => {
      let v = 0
      for (const [at, len, f] of notes) {
        const s = t - at
        if (s <= 0 || s > len + 0.3) continue
        const env = Math.min(1, s / 0.015) * (s < len ? 1 : Math.exp(-(s - len) * 12)) * Math.exp(-s * 1.2)
        for (let h = 1; h <= 4; h++) v += Math.sin(TWO_PI * f * h * s) * env * (0.6 / h)
      }
      return v
    })
  },
  // fangs: two hard wooden snaps close together
  fangs: ctx =>
    make(ctx, 0.3, 0.55, 906, (t, r) => {
      const snap = (s: number) => (s > 0 ? ((r() * 2 - 1) * 0.7 + Math.sin(TWO_PI * 900 * s)) * Math.exp(-s * 70) : 0)
      return snap(t) + snap(t - 0.09) * 0.8
    }),
  // a hag: a cracked, high cackle (quick falling "heh"s)
  cackle: ctx => {
    let ph = 0
    return make(ctx, 0.75, 0.45, 907, (t, r) => {
      const k = t % 0.12
      if (t > 0.6) return 0
      ph += (TWO_PI * (720 - k * 1500 - t * 220)) / ctx.sampleRate
      return (Math.sin(ph) + 0.5 * Math.sin(2 * ph) + (r() - 0.5) * 0.35) * Math.min(1, k / 0.008) * Math.exp(-k * 28)
    })
  },
  // a tusker: a deep rumbling roar
  roar: ctx => {
    let ph = 0
    let lp = 0
    return make(ctx, 1.1, 0.6, 908, (t, r) => {
      ph += (TWO_PI * (70 + 25 * Math.sin(Math.PI * Math.min(1, t / 1.1)))) / ctx.sampleRate
      lp += 0.08 * (r() * 2 - 1 - lp)
      return (Math.sin(ph) + 0.6 * Math.sin(2.03 * ph) + 0.3 * Math.sin(3.1 * ph)) * (0.7 + lp * 3) * Math.min(1, t / 0.12) * Math.min(1, (1.1 - t) / 0.4)
    })
  },
  // a raider: a short gruff grunt
  grunt: ctx => {
    let ph = 0
    let lp = 0
    return make(ctx, 0.32, 0.5, 909, (t, r) => {
      ph += (TWO_PI * (135 - t * 120)) / ctx.sampleRate
      lp += 0.2 * (r() * 2 - 1 - lp)
      return (Math.sin(ph) + 0.6 * Math.sin(2 * ph) + lp * 0.8) * Math.min(1, t / 0.02) * Math.exp(-t * 9)
    })
  },
  // a piston: a heavy wooden thump with a short hiss of air
  piston: ctx => {
    let lp = 0
    return make(ctx, 0.4, 0.55, 921, (t, r) => {
      lp += 0.12 * (r() * 2 - 1 - lp)
      const thump = (Math.sin(TWO_PI * 95 * t) + 0.5 * Math.sin(TWO_PI * 190 * t)) * Math.exp(-t * 22)
      return thump + lp * 1.4 * Math.exp(-t * 9) * Math.min(1, t / 0.01)
    })
  },
  // a launcher: a dry snap and a twang
  launch: ctx =>
    make(ctx, 0.35, 0.5, 922, (t, r) => (r() * 2 - 1) * Math.exp(-t * 80) + Math.sin(TWO_PI * (420 - t * 500) * t) * 0.6 * Math.exp(-t * 14)),
  // a crafter: a ratchet of small clicks then a soft chime
  craft: ctx =>
    make(ctx, 0.6, 0.42, 923, (t, r) => {
      const k = t % 0.06
      const tick = t < 0.24 ? (r() * 2 - 1) * Math.exp(-k * 160) : 0
      const s = t - 0.26
      const chime = s > 0 ? (Math.sin(TWO_PI * 988 * s) + 0.4 * Math.sin(TWO_PI * 1976 * s)) * Math.exp(-s * 7) : 0
      return tick * 0.8 + chime * 0.6
    }),
  // Thirsty Moss drinking: a slurp (noise through a soft band sweeping up) and bubbles rising, each a
  // short tone climbing as it nears the surface
  slurp: ctx => {
    const sr = ctx.sampleRate
    let lp1 = 0
    let lp2 = 0
    const pops = [
      [0.04, 900],
      [0.12, 1250],
      [0.19, 760],
      [0.27, 1500],
      [0.34, 1080],
      [0.42, 1700]
    ]
    return make(ctx, 0.6, 0.42, 941, (t, r) => {
      const a = 1 - Math.exp((-TWO_PI * (350 + 1500 * Math.min(1, t / 0.45))) / sr)
      lp1 += a * (r() * 2 - 1 - lp1)
      lp2 += a * (lp1 - lp2)
      const env = Math.min(1, t / 0.05) * (t < 0.42 ? 1 : Math.exp(-(t - 0.42) * 18))
      let bubbles = 0
      for (const [t0, f0] of pops) {
        const s = t - t0
        if (s >= 0 && s < 0.05) bubbles += Math.sin(TWO_PI * f0 * (s + 12 * s * s)) * Math.exp(-s * 70)
      }
      return (lp1 - lp2) * 2 * env + bubbles * 0.45
    })
  },
  // Soaked Moss squeezed into a bucket: a wet squish (a low wobbling band of noise), then water running
  // into the bucket (a band rising as it fills, a watery tone wavering in it)
  squeeze: ctx => {
    const sr = ctx.sampleRate
    let lp = 0
    let b1 = 0
    let b2 = 0
    let ph = 0
    return make(ctx, 0.75, 0.42, 961, (t, r) => {
      const n = r() * 2 - 1
      lp += 0.12 * (n - lp)
      const squish = lp * 3 * Math.min(1, t / 0.02) * Math.exp(-t * 14) * (1 + 0.6 * Math.sin(TWO_PI * 38 * t))
      const s = t - 0.12
      if (s <= 0) return squish
      const fc = 700 + 900 * Math.min(1, s / 0.5)
      const a = 1 - Math.exp((-TWO_PI * fc) / sr)
      b1 += a * (n - b1)
      b2 += a * (b1 - b2)
      ph += (TWO_PI * (fc * 1.3 + 300 * Math.sin(TWO_PI * 23 * s))) / sr
      const pour = ((b1 - b2) * 2 + Math.sin(ph) * 0.12) * Math.min(1, s / 0.05) * Math.exp(-Math.max(0, s - 0.38) * 9)
      return squish + pour
    })
  },
  // Soaked Moss drying on heat: a sizzle (a soft high hiss with fine crackles in it) fading out
  steam: ctx => {
    let hp = 0
    let prev = 0
    let lp = 0
    return make(ctx, 1, 0.36, 962, (t, r) => {
      const n = r() * 2 - 1
      hp = 0.85 * (hp + n - prev)
      prev = n
      lp += 0.5 * (hp - lp)
      const hiss = lp * Math.min(1, t / 0.03) * Math.exp(-t * 3.2)
      const crack = r() < 0.006 * Math.exp(-t * 3) ? (r() * 2 - 1) * 2.5 : 0
      return hiss + crack
    })
  },
  // a drop landing (Soaked Moss dripping): a small plink, rising as it rings, a touch of splash
  drip: ctx => {
    let ph = 0
    return make(ctx, 0.2, 0.4, 963, (t, r) => {
      ph += (TWO_PI * (1100 + 800 * (1 - Math.exp(-t * 60)))) / ctx.sampleRate
      return Math.sin(ph) * Math.min(1, t / 0.002) * Math.exp(-t * 28) + (r() * 2 - 1) * 0.12 * Math.exp(-t * 120)
    })
  },
  // a spark torch burning out: a fizz
  fizz: ctx => {
    let hp = 0
    let prev = 0
    return make(ctx, 0.5, 0.35, 924, (t, r) => {
      const n = r() * 2 - 1
      hp = 0.7 * (hp + n - prev)
      prev = n
      return hp * Math.exp(-t * 6) * Math.min(1, t / 0.01)
    })
  },
  // a blink (voidstalker, starfruit): a hollow reversed whoosh that snaps shut
  blink: ctx => {
    let lp = 0
    return make(ctx, 0.45, 0.4, 931, (t, r) => {
      lp += 0.1 * (r() * 2 - 1 - lp)
      const env = Math.min(1, t / 0.3) * Math.exp(-Math.max(0, t - 0.3) * 30)
      return (lp * 2 + Math.sin(TWO_PI * (300 + t * 900) * t) * 0.3) * env
    })
  },
  // a heart crystal bursting: glassy shards and a deep thump
  shatter: ctx =>
    make(ctx, 0.9, 0.6, 932, (t, r) => {
      const glass = [2600, 3700, 5100, 6900].reduce((v, f, i) => v + Math.sin(TWO_PI * f * t + i) * Math.exp(-t * (10 + i * 6)), 0)
      return glass * 0.5 + Math.sin(TWO_PI * 60 * t) * Math.exp(-t * 8) + (r() * 2 - 1) * 0.5 * Math.exp(-t * 14)
    }),
  // a brush: soft scratchy strokes
  brush: ctx => {
    let lp = 0
    return make(ctx, 0.5, 0.3, 933, (t, r) => {
      lp += 0.3 * (r() * 2 - 1 - lp)
      return lp * Math.abs(Math.sin(TWO_PI * 5 * t))
    })
  },
  // a pop: a quick upward chirp
  pop: ctx => {
    let phase = 0
    return make(ctx, 0.12, 0.35, 13, t => {
      const f = 500 + 900 * Math.min(1, t / 0.05)
      phase += (TWO_PI * f) / ctx.sampleRate
      return Math.sin(phase) * Math.min(1, t / 0.004) * Math.exp(-t * 30)
    })
  },
  // a soft click for buttons
  click: ctx =>
    make(ctx, 0.05, 0.25, 14, (t, r) => (Math.sin(TWO_PI * 1800 * t) * 0.6 + (r() * 2 - 1) * 0.4) * Math.exp(-t * 120)),
  // a melee hit: a body thump (falling pitch) under a short slap of noise
  hit: ctx => {
    let phase = 0
    let lp = 0
    return make(ctx, 0.2, 0.7, 21, (t, r) => {
      phase += (TWO_PI * (140 * Math.exp(-t * 14) + 55)) / ctx.sampleRate
      lp += 0.25 * (r() * 2 - 1 - lp)
      return Math.sin(phase) * Math.exp(-t * 22) + lp * 1.6 * Math.exp(-t * 70)
    })
  },
  // a critical hit: the thump plus a bright metallic ping that rings a little
  crit: ctx => {
    let phase = 0
    return make(ctx, 0.34, 0.7, 22, (t, r) => {
      phase += (TWO_PI * (170 * Math.exp(-t * 12) + 60)) / ctx.sampleRate
      const thump = Math.sin(phase) * Math.exp(-t * 20)
      const ping = (Math.sin(TWO_PI * 1760 * t) + 0.6 * Math.sin(TWO_PI * 2637 * t) + 0.3 * Math.sin(TWO_PI * 3951 * t)) * Math.exp(-t * 11) * 0.35
      const slap = (r() * 2 - 1) * Math.exp(-t * 90) * 0.8
      return thump + ping + slap
    })
  },
  // a bite: a few crunchy grains of band-passed noise
  munch: ctx => {
    let a = 0
    let b = 0
    return make(ctx, 0.16, 0.5, 23, (t, r) => {
      const n = r() * 2 - 1
      a += 0.35 * (n - a)
      b += 0.08 * (a - b)
      const grains = Math.max(0, Math.sin(TWO_PI * 38 * t)) ** 3
      return (a - b) * grains * Math.min(1, t / 0.005) * Math.exp(-t * 14)
    })
  },
  // a bow drawn: a rising wooden creak with the string tightening
  draw: ctx => {
    let phase = 0
    let lp = 0
    return make(ctx, 0.7, 0.4, 24, (t, r) => {
      const f = 90 + 160 * Math.min(1, t / 0.65) + Math.sin(t * 70) * 8
      phase += (TWO_PI * f) / ctx.sampleRate
      lp += 0.05 * (r() * 2 - 1 - lp)
      const env = Math.min(1, t / 0.08) * (t < 0.6 ? 1 : Math.exp(-(t - 0.6) * 30))
      return (Math.sin(phase) * 0.5 + Math.sin(phase * 2.97) * 0.25) * env * (0.5 + lp * 3)
    })
  },
  // let go: a plucked string (it dies away fast) and the arrow's whoosh
  shoot: ctx => {
    let p1 = 0
    let lp = 0
    let hp = 0
    return make(ctx, 0.4, 0.6, 25, (t, r) => {
      const f = 210 * (1 + 0.15 * Math.exp(-t * 40))
      p1 += (TWO_PI * f) / ctx.sampleRate
      const pluck = (Math.sin(p1) + 0.5 * Math.sin(p1 * 2) + 0.25 * Math.sin(p1 * 3)) * Math.exp(-t * 16)
      const n = r() * 2 - 1
      lp += 0.3 * (n - lp)
      hp = n - lp
      const whoosh = hp * Math.sin(Math.PI * Math.min(1, t / 0.3)) * 0.5
      return pluck + whoosh
    })
  },
  // an arrow lands in wood or earth: a short dull knock with a quiver
  thunk: ctx =>
    make(ctx, 0.18, 0.55, 26, (t, r) => {
      const knock = Math.sin(TWO_PI * 180 * t) * Math.exp(-t * 45)
      const quiver = Math.sin(TWO_PI * 420 * t + Math.sin(TWO_PI * 30 * t) * 2) * Math.exp(-t * 18) * 0.3
      return knock + quiver + (r() * 2 - 1) * Math.exp(-t * 250) * 0.6
    }),
  // a blow stopped by a shield: a heavy wooden boom with a metal rim ringing
  block: ctx =>
    make(ctx, 0.36, 0.75, 27, (t, r) => {
      const boom = Math.sin(TWO_PI * 75 * t) * Math.exp(-t * 16)
      const wood = (Math.sin(TWO_PI * 260 * t) * 0.5 + Math.sin(TWO_PI * 410 * t) * 0.3) * Math.exp(-t * 30)
      const rim = (Math.sin(TWO_PI * 1240 * t) + 0.5 * Math.sin(TWO_PI * 1873 * t)) * Math.exp(-t * 9) * 0.15
      return boom + wood + rim + (r() * 2 - 1) * Math.exp(-t * 200) * 0.6
    }),
  // armour on: two plates touching (an inharmonic chink twice)
  equip: ctx =>
    make(ctx, 0.3, 0.45, 28, (t, r) => {
      const chink = (u: number) =>
        u < 0 ? 0 : (Math.sin(TWO_PI * 2350 * u) + 0.7 * Math.sin(TWO_PI * 3410 * u) + 0.4 * Math.sin(TWO_PI * 5120 * u)) * Math.exp(-u * 35)
      return chink(t) + chink(t - 0.09) * 0.6 + (r() * 2 - 1) * Math.exp(-t * 150) * 0.3
    }),
  // a tool breaks: a crack and splinters falling in pitch
  snap: ctx => {
    let phase = 0
    return make(ctx, 0.3, 0.6, 29, (t, r) => {
      phase += (TWO_PI * (900 * Math.exp(-t * 9) + 120)) / ctx.sampleRate
      const crack = (r() * 2 - 1) * Math.exp(-t * 60)
      const ring = Math.sin(phase) * Math.exp(-t * 12) * 0.5
      const bits = r() < 0.004 ? (r() * 2 - 1) * Math.exp(-t * 6) * 2 : 0
      return crack + ring + bits
    })
  },
  // ---- creatures (content phase 6)
  // a cow: a long low "moo", gliding down, round vowel (few strong harmonics), a slow wobble
  moo: ctx => {
    let ph = 0
    return make(ctx, 0.9, 0.55, 41, (t, r) => {
      ph += (TWO_PI * (125 - 30 * Math.min(1, t / 0.8) + Math.sin(t * 9) * 2)) / ctx.sampleRate
      const env = Math.min(1, t / 0.12) * Math.min(1, (0.9 - t) / 0.25)
      return (Math.sin(ph) + 0.55 * Math.sin(2 * ph) + 0.25 * Math.sin(3 * ph) + 0.08 * (r() - 0.5)) * env
    })
  },
  // a pig: two short nasal grunts (a buzzy tone, quick decay)
  oink: ctx => {
    let ph = 0
    return make(ctx, 0.36, 0.5, 42, (t, r) => {
      const k = t < 0.15 ? t : t - 0.19
      if (k < 0) return 0
      ph += (TWO_PI * (190 - k * 260)) / ctx.sampleRate
      const buzz = (ph / TWO_PI) % 1 - 0.5
      return (buzz * 0.9 + Math.sin(ph * 3) * 0.3 + (r() - 0.5) * 0.15) * Math.min(1, k / 0.01) * Math.exp(-k * 18)
    })
  },
  // a sheep: a bleat (an "a" vowel trembling fast)
  baa: ctx => {
    let ph = 0
    return make(ctx, 0.62, 0.5, 43, t => {
      ph += (TWO_PI * (330 - t * 60)) / ctx.sampleRate
      const trem = 0.65 + 0.35 * Math.sin(TWO_PI * 24 * t)
      const env = Math.min(1, t / 0.05) * Math.min(1, (0.62 - t) / 0.15)
      return (0.5 * Math.sin(ph) + 0.8 * Math.sin(3 * ph) + 0.6 * Math.sin(4 * ph) + 0.3 * Math.sin(5 * ph)) * trem * env
    })
  },
  // a chicken: three quick clucks
  cluck: ctx =>
    make(ctx, 0.42, 0.45, 44, (t, r) => {
      const k = t % 0.13
      if (t > 0.39) return 0
      const f = 620 - k * 1800
      return (Math.sin(TWO_PI * f * k) * 0.8 + (r() - 0.5) * 0.4) * Math.exp(-k * 45)
    }),
  // a deer: a breathy snort
  snort: ctx => {
    let lp = 0
    return make(ctx, 0.3, 0.45, 45, (t, r) => {
      lp += 0.18 * (r() * 2 - 1 - lp)
      return lp * 3 * Math.min(1, t / 0.02) * Math.exp(-t * 11)
    })
  },
  // a horse: a whinny, a bright shaky call sliding down, then a breathy blow through the nose
  neigh: ctx => {
    let ph = 0
    let lp = 0
    return make(ctx, 1.05, 0.5, 49, (t, r) => {
      if (t < 0.8) {
        const f = 820 - 430 * Math.min(1, t / 0.75) + Math.sin(TWO_PI * 17 * t) * (40 + 60 * t)
        ph += (TWO_PI * f) / ctx.sampleRate
        const env = Math.min(1, t / 0.05) * Math.min(1, (0.8 - t) / 0.2)
        return (0.7 * Math.sin(ph) + 0.45 * Math.sin(2 * ph) + 0.2 * Math.sin(3 * ph) + 0.12 * (r() - 0.5)) * env * 0.8
      }
      const k = t - 0.8
      lp += 0.22 * (r() * 2 - 1 - lp)
      return lp * 2.4 * Math.min(1, k / 0.02) * Math.exp(-k * 14)
    })
  },
  // a wolf: two quick barks
  bark: ctx => {
    let ph = 0
    return make(ctx, 0.36, 0.55, 46, (t, r) => {
      const k = t < 0.14 ? t : t - 0.2
      if (k < 0) return 0
      ph += (TWO_PI * (520 - k * 1600)) / ctx.sampleRate
      return (Math.sin(ph) + 0.4 * Math.sin(2 * ph) + (r() - 0.5) * 0.5) * Math.min(1, k / 0.006) * Math.exp(-k * 20)
    })
  },
  // a cat: a nasal "mi-aow", the pitch rising then falling while the vowel opens and closes
  meow: ctx => {
    let ph = 0
    return make(ctx, 0.5, 0.45, 941, t => {
      const k = t / 0.5
      ph += (TWO_PI * (560 + 340 * Math.sin(Math.PI * Math.min(1, k * 1.3)) - 120 * k)) / ctx.sampleRate
      const open = Math.sin(Math.PI * k)
      const env = Math.min(1, t / 0.03) * Math.min(1, (0.5 - t) / 0.12)
      return (0.6 * Math.sin(ph) + 0.5 * open * Math.sin(2 * ph) + 0.35 * open * Math.sin(3 * ph) + 0.15 * Math.sin(5 * ph)) * env
    })
  },
  // an angry wolf: a low rough growl
  growl: ctx => {
    let ph = 0
    return make(ctx, 0.7, 0.5, 47, (t, r) => {
      ph += (TWO_PI * (88 + r() * 14)) / ctx.sampleRate
      const rough = 0.6 + 0.4 * Math.sin(TWO_PI * 31 * t + r())
      return (Math.sin(ph) + 0.5 * Math.sin(2.02 * ph)) * rough * Math.min(1, t / 0.1) * Math.min(1, (0.7 - t) / 0.2)
    })
  },
  // a zombie or mummy: a long hollow groan
  groan: ctx => {
    let ph = 0
    let lp = 0
    return make(ctx, 1, 0.5, 48, (t, r) => {
      ph += (TWO_PI * (112 - t * 34 + Math.sin(t * 6) * 4)) / ctx.sampleRate
      lp += 0.06 * (r() * 2 - 1 - lp)
      const env = Math.min(1, t / 0.2) * Math.min(1, (1 - t) / 0.3)
      return (Math.sin(ph) + 0.4 * Math.sin(2 * ph) + 0.25 * Math.sin(3.01 * ph)) * (0.8 + lp * 2) * env
    })
  },
  // a skeleton: dry bones knocking together
  rattle: ctx =>
    make(ctx, 0.45, 0.5, 49, (t, r) => {
      const k = t % 0.07
      const n = Math.floor(t / 0.07)
      if (n > 5) return 0
      return ((r() * 2 - 1) * 0.7 + Math.sin(TWO_PI * (1600 + n * 140) * k) * 0.5) * Math.exp(-k * 120)
    }),
  // a boomer's fuse: a swelling hiss
  hiss: ctx => {
    let lp = 0
    return make(ctx, 1.4, 0.4, 50, (t, r) => {
      const n = r() * 2 - 1
      lp += 0.5 * (n - lp)
      return (n - lp) * Math.min(1, t / 1.2) * Math.min(1, (1.4 - t) / 0.08)
    })
  },
  // a spider: fast clicking chatter
  chitter: ctx =>
    make(ctx, 0.42, 0.45, 51, (t, r) => {
      const k = t % 0.028
      return (Math.sin(TWO_PI * 2600 * k) * 0.6 + (r() - 0.5) * 0.5) * Math.exp(-k * 260) * Math.min(1, (0.42 - t) / 0.1)
    }),
  // a gloop: a wet squelch (a wobbling tone sinking under soft noise)
  squelch: ctx => {
    let ph = 0
    let lp = 0
    return make(ctx, 0.34, 0.5, 52, (t, r) => {
      ph += (TWO_PI * (300 * Math.exp(-t * 5) + 60 + Math.sin(t * 70) * 25)) / ctx.sampleRate
      lp += 0.1 * (r() * 2 - 1 - lp)
      return (Math.sin(ph) * 0.8 + lp * 2) * Math.min(1, t / 0.01) * Math.exp(-t * 9)
    })
  },
  // One Block: the next block appears: a soft low whoomp under a short shimmer gliding up (light: it plays a lot)
  isle_pop: ctx => {
    let low = 0
    let hi = 0
    return make(ctx, 0.42, 0.42, 951, (t, r) => {
      low += (TWO_PI * (150 * Math.exp(-t * 10) + 62)) / ctx.sampleRate
      hi += (TWO_PI * 880 * (1 + 0.85 * Math.min(1, t / 0.13))) / ctx.sampleRate
      const thud = Math.sin(low) * Math.min(1, t / 0.004) * Math.exp(-t * 17)
      const shimmer = (Math.sin(hi) + 0.45 * Math.sin(hi * 1.5) + 0.2 * Math.sin(hi * 2.01)) * Math.min(1, Math.max(0, t - 0.015) / 0.03) * Math.exp(-t * 9) * 0.32
      return thud + shimmer + (r() * 2 - 1) * 0.05 * Math.exp(-t * 40)
    })
  },
  // a chest instead of a block: a wooden clunk, a few coins chinking, then a bright little arpeggio
  isle_chest: ctx => {
    const coins = [0.09, 0.16, 0.21, 0.3, 0.37].map((at, i) => [at, 2900 + i * 430] as const)
    const notes = [783.99, 987.77, 1174.66, 1567.98]
    return make(ctx, 1.05, 0.5, 952, (t, r) => {
      let v = (Math.sin(TWO_PI * 120 * t) * 0.8 + (r() * 2 - 1) * 0.5) * Math.min(1, t / 0.002) * Math.exp(-t * 38)
      for (const [at, f] of coins) {
        const s = t - at
        if (s > 0 && s < 0.3) v += (Math.sin(TWO_PI * f * s) + 0.6 * Math.sin(TWO_PI * f * 2.76 * s) + 0.3 * Math.sin(TWO_PI * f * 5.4 * s)) * Math.exp(-s * 26) * 0.32
      }
      notes.forEach((f, i) => {
        const s = t - 0.34 - i * 0.075
        if (s > 0) v += (Math.sin(TWO_PI * f * s) + 0.25 * Math.sin(TWO_PI * f * 2 * s)) * Math.min(1, s / 0.006) * Math.exp(-s * 4.5) * 0.42
      })
      return v
    })
  },
  // a rare block: a glittering run of bells up a pentatonic scale over a whisper of sparkle
  isle_lucky: ctx => {
    const run = [1046.5, 1174.66, 1318.51, 1567.98, 1760, 2093, 2349.32, 2637.02]
    return make(ctx, 1.25, 0.46, 953, (t, r) => {
      let v = 0
      run.forEach((f, i) => {
        const s = t - i * 0.055
        if (s > 0) v += (Math.sin(TWO_PI * f * s) + 0.35 * Math.sin(TWO_PI * f * 2.4 * s) * Math.exp(-s * 12)) * Math.min(1, s / 0.004) * Math.exp(-s * (3.6 + i * 0.25))
      })
      return v * 0.5 + (r() * 2 - 1) * 0.06 * Math.sin(Math.PI * Math.min(1, t / 1.25)) * (0.5 + 0.5 * Math.sin(TWO_PI * 23 * t))
    })
  },
  // a new phase: a soft drum, then a warm chord swelling (C, E, G, D) with a shimmer rising over it
  isle_phase: ctx => {
    const chord = [261.63, 329.63, 392, 587.33]
    let boom = 0
    let rise = 0
    return make(ctx, 2.3, 0.55, 954, (t, r) => {
      boom += (TWO_PI * (90 * Math.exp(-t * 6) + 45)) / ctx.sampleRate
      let v = Math.sin(boom) * Math.min(1, t / 0.005) * Math.exp(-t * 5) * 0.9 + (r() * 2 - 1) * 0.15 * Math.exp(-t * 25)
      const swell = Math.min(1, t / 0.45) * Math.min(1, (2.3 - t) / 1.1)
      chord.forEach((f, i) => {
        const vib = 1 + 0.004 * Math.sin(TWO_PI * (4.6 + i * 0.3) * t)
        v += (Math.sin(TWO_PI * f * vib * t) + 0.35 * Math.sin(TWO_PI * f * 2 * t) + 0.15 * Math.sin(TWO_PI * f * 3 * t)) * swell * 0.3
      })
      rise += (TWO_PI * 1046.5 * (1 + Math.min(1, t / 1.6))) / ctx.sampleRate
      v += Math.sin(rise) * Math.sin(Math.PI * Math.min(1, t / 2.1)) * 0.12
      return v
    })
  },
  // a phase's reward chest: the lid's hollow knock, a spill of coins, then a bright run up C major
  // (it sits on the new phase's chord and on the victory fanfare) with a glittering tail
  isle_reward: ctx => {
    const coins = [0.11, 0.16, 0.22, 0.27, 0.33, 0.4, 0.46].map((at, i) => [at, 2500 + ((i * 577) % 1600)] as const)
    const run = [1046.5, 1318.51, 1567.98, 2093, 2637.02]
    return make(ctx, 1.7, 0.5, 955, (t, r) => {
      let v = (Math.sin(TWO_PI * 140 * t) * 0.9 + Math.sin(TWO_PI * 215 * t) * 0.4 + (r() * 2 - 1) * 0.45) * Math.min(1, t / 0.003) * Math.exp(-t * 30)
      for (const [at, f] of coins) {
        const s = t - at
        if (s > 0 && s < 0.28) v += (Math.sin(TWO_PI * f * s) + 0.6 * Math.sin(TWO_PI * f * 2.76 * s) + 0.3 * Math.sin(TWO_PI * f * 5.4 * s)) * Math.exp(-s * 24) * 0.26
      }
      for (let i = 0; i < run.length; i++) {
        const s = t - 0.42 - i * 0.07
        if (s > 0) v += (Math.sin(TWO_PI * run[i] * s) + 0.3 * Math.sin(TWO_PI * run[i] * 2 * s) + 0.12 * Math.sin(TWO_PI * run[i] * 3 * s)) * Math.min(1, s / 0.005) * Math.exp(-s * (3.2 + i * 0.4)) * 0.4
      }
      const g = t - 0.6
      if (g > 0) v += (r() * 2 - 1) * 0.05 * Math.exp(-g * 3) * (0.5 + 0.5 * Math.sin(TWO_PI * 31 * t))
      return v
    })
  },
  // a rare chest: the chest's clunk, then a cool glassy arpeggio up E major with a shimmer under it
  isle_rare: ctx => {
    const run = [659.25, 830.61, 987.77, 1318.51, 1661.22, 1975.53]
    return make(ctx, 1.4, 0.5, 956, (t, r) => {
      let v = (Math.sin(TWO_PI * 125 * t) * 0.8 + (r() * 2 - 1) * 0.45) * Math.min(1, t / 0.002) * Math.exp(-t * 36)
      run.forEach((f, i) => {
        const s = t - 0.12 - i * 0.065
        if (s > 0) v += (Math.sin(TWO_PI * f * s) + 0.4 * Math.sin(TWO_PI * f * 3.01 * s) * Math.exp(-s * 9)) * Math.min(1, s / 0.004) * Math.exp(-s * (3.4 + i * 0.3)) * 0.38
      })
      return v + Math.sin(TWO_PI * 2637 * t) * 0.05 * Math.sin(Math.PI * Math.min(1, t / 1.4)) * (0.5 + 0.5 * Math.sin(TWO_PI * 13 * t))
    })
  },
  // an epic chest: a deep gong, a bright chord swelling over it (A, C#, E, B) and a glittering run on top
  isle_epic: ctx => {
    const chord = [440, 554.37, 659.25, 987.77]
    const run = [1760, 2217.46, 2637.02, 3322.44]
    let gong = 0
    return make(ctx, 2.4, 0.56, 957, (t, r) => {
      gong += (TWO_PI * (72 + 6 * Math.exp(-t * 3))) / ctx.sampleRate
      let v = (Math.sin(gong) + 0.5 * Math.sin(gong * 2.41) + 0.25 * Math.sin(gong * 3.93)) * Math.min(1, t / 0.006) * Math.exp(-t * 1.6) * 0.7
      v += (r() * 2 - 1) * 0.2 * Math.exp(-t * 30)
      const swell = Math.min(1, Math.max(0, t - 0.1) / 0.5) * Math.min(1, (2.4 - t) / 1)
      chord.forEach((f, i) => {
        const vib = 1 + 0.005 * Math.sin(TWO_PI * (5 + i * 0.4) * t)
        v += (Math.sin(TWO_PI * f * vib * t) + 0.3 * Math.sin(TWO_PI * f * 2 * t)) * swell * 0.22
      })
      run.forEach((f, i) => {
        const s = t - 0.55 - i * 0.08
        if (s > 0) v += Math.sin(TWO_PI * f * s) * Math.min(1, s / 0.004) * Math.exp(-s * 4) * 0.26
      })
      return v
    })
  },
  // a monster in the next block: a low rumbling growl, two dark tones a half step apart beating together
  isle_warn: ctx => {
    let a = 0
    let b = 0
    let lp = 0
    return make(ctx, 1.15, 0.5, 958, (t, r) => {
      a += (TWO_PI * (82 - 10 * t)) / ctx.sampleRate
      b += (TWO_PI * (87 - 12 * t)) / ctx.sampleRate
      lp += 0.05 * (r() * 2 - 1 - lp)
      const env = Math.min(1, t / 0.12) * Math.min(1, (1.15 - t) / 0.45)
      const growl = (Math.sin(a) + Math.sin(b) + 0.5 * Math.sin(a * 2) + 0.3 * Math.sin(b * 3)) * (0.7 + 0.3 * Math.sin(TWO_PI * 11 * t))
      return (growl * 0.6 + lp * 3) * env
    })
  },
  // the player is hurt: a soft low "oof" (a voiced burst falling in pitch)
  hurt: ctx => {
    let phase = 0
    let lp = 0
    return make(ctx, 0.22, 0.6, 30, (t, r) => {
      phase += (TWO_PI * (190 * Math.exp(-t * 5))) / ctx.sampleRate
      lp += 0.12 * (r() * 2 - 1 - lp)
      const voice = (Math.sin(phase) + 0.5 * Math.sin(phase * 2) + 0.3 * Math.sin(phase * 3)) * (0.8 + lp)
      return voice * Math.min(1, t / 0.01) * Math.exp(-t * 14)
    })
  },
  // a cartoon spring: a twangy tone shooting up, then wobbling as it dies away
  boing: ctx => {
    let phase = 0
    return make(ctx, 0.34, 0.45, 960, t => {
      const f = 190 + 230 * (1 - Math.exp(-t * 28)) + 55 * Math.sin(TWO_PI * 17 * t) * Math.exp(-t * 5)
      phase += (TWO_PI * f) / ctx.sampleRate
      const env = Math.min(1, t / 0.005) * Math.exp(-t * 8)
      return (Math.sin(phase) + 0.35 * Math.sin(phase * 2) + 0.15 * Math.sin(phase * 3)) * env
    })
  },
  // a slide whistle going up (flight on): a breathy pipe gliding up with a little wobble
  whee: ctx => {
    let phase = 0
    let lp = 0
    return make(ctx, 0.5, 0.4, 961, (t, r) => {
      const f = 520 * Math.pow(2.9, Math.min(1, t / 0.42)) * (1 + 0.012 * Math.sin(TWO_PI * 7 * t))
      phase += (TWO_PI * f) / ctx.sampleRate
      lp += 0.05 * (r() * 2 - 1 - lp)
      const env = Math.min(1, t / 0.025) * Math.min(1, (0.5 - t) / 0.08)
      return (Math.sin(phase) + 0.1 * Math.sin(phase * 2)) * env * (0.92 + lp * 1.5)
    })
  },
  // the same whistle sliding down (flight off)
  whoop: ctx => {
    let phase = 0
    let lp = 0
    return make(ctx, 0.42, 0.4, 962, (t, r) => {
      const f = 1450 * Math.pow(0.32, Math.min(1, t / 0.36)) * (1 + 0.012 * Math.sin(TWO_PI * 7 * t))
      phase += (TWO_PI * f) / ctx.sampleRate
      lp += 0.05 * (r() * 2 - 1 - lp)
      const env = Math.min(1, t / 0.02) * Math.min(1, (0.42 - t) / 0.08)
      return (Math.sin(phase) + 0.1 * Math.sin(phase * 2)) * env * (0.92 + lp * 1.5)
    })
  },
  // a cartoon bonk (a hard landing): a hollow wooden tok and a "boink" dropping in pitch
  bonk: ctx => {
    let phase = 0
    return make(ctx, 0.3, 0.55, 963, (t, r) => {
      phase += (TWO_PI * (260 + 640 * Math.exp(-t * 22))) / ctx.sampleRate
      const boink = (Math.sin(phase) + 0.3 * Math.sin(phase * 2.02)) * Math.min(1, t / 0.003) * Math.exp(-t * 11)
      const tok = (Math.sin(TWO_PI * 1250 * t) * 0.6 + (r() * 2 - 1) * 0.5) * Math.exp(-t * 90)
      return boink + tok
    })
  },
  // a bubbly double bloop (someone came into the room)
  bloop: ctx => {
    let phase = 0
    return make(ctx, 0.3, 0.4, 964, t => {
      const second = t >= 0.12
      const s = second ? t - 0.12 : t
      const f = (second ? 420 : 300) + (second ? 700 : 500) * Math.min(1, s / 0.07)
      phase += (TWO_PI * f) / ctx.sampleRate
      return Math.sin(phase) * Math.min(1, s / 0.004) * Math.exp(-s * 22)
    })
  },
  achieve: ctx =>
    make(ctx, 1.4, 0.5, 956, t => {
      // two bell notes a fifth apart (G5, D6), each with a soft second partial, the second ringing on
      let v = 0
      for (const [at, f, len] of [[0, 783.99, 2.6], [0.16, 1174.66, 2.0]] as const) {
        const s = t - at
        if (s <= 0) continue
        const env = Math.min(1, s / 0.004) * Math.exp(-s * len)
        v += (Math.sin(TWO_PI * f * s) + 0.35 * Math.sin(TWO_PI * f * 2.01 * s) * Math.exp(-s * 6)) * env * 0.5
      }
      return v
    }),
  reward: ctx =>
    make(ctx, 1.6, 0.5, 957, t => {
      // a rising run (C5 E5 G5 C6) and a held top note with a shimmer
      const run = [523.25, 659.25, 783.99, 1046.5]
      let v = 0
      for (let i = 0; i < run.length; i++) {
        const s = t - i * 0.09
        if (s <= 0) continue
        const last = i === run.length - 1
        const env = Math.min(1, s / 0.005) * Math.exp(-s * (last ? 2.4 : 9))
        v += (Math.sin(TWO_PI * run[i] * s) + 0.3 * Math.sin(TWO_PI * run[i] * 2 * s)) * env * (last ? 0.55 : 0.4)
        if (last) v += Math.sin(TWO_PI * run[i] * 3 * s) * Math.exp(-s * 5) * 0.12 * (0.6 + 0.4 * Math.sin(TWO_PI * 6 * s))
      }
      return v
    })
}

export const EFFECT_NAMES = Object.keys(RECIPES) as EffectName[]
export const makeEffect = (ctx: BaseAudioContext, name: EffectName) => RECIPES[name](ctx)
