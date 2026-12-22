/**
 * Original effect sounds, synthesized once into small AudioBuffers (no sound files): an item picked up
 * (a bright pop), a UI click; combat: a hit, a critical hit, eating, a bow drawn and let go, an arrow
 * landing, armour put on, a tool breaking, the player hurt; the BedWars match's calls. Like sfx.ts: a
 * few ms each, made in idle time.
 */

export type EffectName =
  | 'pop'
  | 'click'
  | 'hit'
  | 'crit'
  | 'munch'
  | 'draw'
  | 'shoot'
  | 'thunk'
  | 'equip'
  | 'snap'
  | 'hurt'
  // the BedWars match's calls (ui/index.ts BW_SOUNDS), TNT and blast orbs, splash potions
  | 'levelup'
  | 'enchant'
  | 'anvil'
  | 'fireball'
  | 'splash'
  | 'wail'
  | 'trade'
  | 'deny'
  | 'horn'
  | 'fanfare'
  | 'piston'
  | 'launch'
  | 'blink'
  | 'steam'
  // funny sounds (the user, 2026-12-17): a jump's spring, flight up and down (a slide whistle), a hard
  // landing's cartoon bonk, a player coming into the room
  | 'boing'
  | 'whee'
  | 'whoop'
  | 'bonk'
  | 'bloop'
  // funny BedWars moments (the user, 2026-12-22): a clown's bulb horn (a player poofs), a party popper
  // (a final kill's confetti)
  | 'honk'
  | 'popper'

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
  // a wailer: a long, mournful falling cry with a wobble
  wail: ctx => {
    let phase = 0
    return make(ctx, 1.4, 0.5, 814, (t, r) => {
      const f = 520 * Math.exp(-t * 0.5) + 25 * Math.sin(TWO_PI * 5 * t)
      phase += (TWO_PI * f) / ctx.sampleRate
      return (Math.sin(phase) + 0.35 * Math.sin(phase * 2.01) + (r() * 2 - 1) * 0.06) * Math.min(1, t / 0.08) * Math.min(1, (1.4 - t) / 0.4)
    })
  },
  // a trade made: two coins clink, then a warm two-note chime
  trade: ctx =>
    make(ctx, 0.8, 0.4, 902, t => {
      const clink = (s: number) => (s > 0 ? [2637, 3951, 5274].reduce((v, f, i) => v + Math.sin(TWO_PI * f * s) * Math.exp(-s * (40 + i * 15)), 0) : 0)
      const bell = (s: number, f: number) => (s > 0 ? (Math.sin(TWO_PI * f * s) + 0.3 * Math.sin(TWO_PI * f * 2 * s)) * Math.min(1, s / 0.01) * Math.exp(-s * 4) : 0)
      return clink(t) * 0.5 + clink(t - 0.06) * 0.4 + bell(t - 0.12, 784) * 0.6 + bell(t - 0.24, 1046.5) * 0.6
    }),
  // a no: a low "uh-uh", falling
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
  // a sizzle (a soft high hiss with fine crackles in it) fading out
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
  // a blink (voidstalker, starfruit): a hollow reversed whoosh that snaps shut
  blink: ctx => {
    let lp = 0
    return make(ctx, 0.45, 0.4, 931, (t, r) => {
      lp += 0.1 * (r() * 2 - 1 - lp)
      const env = Math.min(1, t / 0.3) * Math.exp(-Math.max(0, t - 0.3) * 30)
      return (lp * 2 + Math.sin(TWO_PI * (300 + t * 900) * t) * 0.3) * env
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
  // a clown's bulb horn: a reedy "hon-k", the pitch squeezed up then sagging
  honk: ctx => {
    let phase = 0
    return make(ctx, 0.38, 0.45, 965, (t, r) => {
      const squeeze = t < 0.17 ? 1 : 1.32
      const f = 360 * squeeze * (1 - 0.1 * Math.min(1, (t % 0.17) / 0.17)) * (1 + 0.02 * Math.sin(TWO_PI * 31 * t))
      phase += (TWO_PI * f) / ctx.sampleRate
      // a reed: a squared-off wave, a little breath
      const reed = Math.tanh(Math.sin(phase) * 3.2) + 0.35 * Math.sin(phase * 3)
      const s = t % 0.17
      const env = Math.min(1, s / 0.012) * Math.min(1, (0.17 - s) / 0.03)
      return (reed + (r() * 2 - 1) * 0.06) * env
    })
  },
  // a party popper: a sharp pop, then a bright fizz of paper falling away
  popper: ctx =>
    make(ctx, 0.6, 0.5, 966, (t, r) => {
      const pop = (r() * 2 - 1) * Math.exp(-t * 160) + Math.sin(TWO_PI * 180 * t) * Math.exp(-t * 40) * 0.6
      const fizz = (r() * 2 - 1) * 0.22 * Math.min(1, t / 0.03) * Math.exp(-t * 6) * (0.6 + 0.4 * Math.sin(TWO_PI * 23 * t))
      return pop + fizz
    })
}

export const EFFECT_NAMES = Object.keys(RECIPES) as EffectName[]
export const makeEffect = (ctx: BaseAudioContext, name: EffectName) => RECIPES[name](ctx)
