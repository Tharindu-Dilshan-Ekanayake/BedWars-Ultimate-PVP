/**
 * The world's background sounds, made of WebAudio nodes (no sound files) and scheduled by a slow
 * timer (never per frame): birdsong in the day, crickets at night under the open sky (at sunrise and
 * sunset the one fades in as the other fades out, following the daylight), drips and a low wind in caves. Each call is a couple of oscillators or a short noise burst, so it costs next to
 * nothing; quiet, under the music.
 *
 * Weather (weather/index.ts): rain is a loop of filtered noise (muffled under a roof, a deeper roar in
 * a storm) with drops pattering now and then; snow brings a soft wind; thunder rolls in after each
 * flash of lightning, later and quieter the further away it struck. All updated twice a second at most.
 */

export type Place = 'day' | 'night' | 'cave' | 'none'

export class Ambient {
  private readonly out: GainNode
  private readonly noise: AudioBuffer
  private timer = 0
  private place: Place = 'none'
  /** the daylight out of doors, 0 night .. 1 day: birds by day, crickets by night, a little of both at twilight */
  private light = 1
  private wind: { src: AudioBufferSourceNode; gain: GainNode } | null = null
  private level = 1
  /** the rain loop: hiss (high) and roar (low), their gains follow setWeather() */
  private rainLoop: { src: AudioBufferSourceNode; hiss: GainNode; roar: GainNode; muffle: BiquadFilterNode } | null = null
  private snowWind: { src: AudioBufferSourceNode; gain: GainNode } | null = null
  /** a longer noise for the rain (a 1 s loop is heard repeating); made the first time it rains */
  private rainNoise: AudioBuffer | null = null
  private rain = 0
  private snow = 0
  private storm = 0
  private covered = false

  constructor(private readonly ctx: BaseAudioContext, destination: AudioNode) {
    this.out = ctx.createGain()
    this.out.gain.value = 0
    this.out.connect(destination)
    // one second of noise, reused for drips' splashes and the cave wind
    this.noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate)
    const d = this.noise.getChannelData(0)
    let seed = 99
    for (let i = 0; i < d.length; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0
      d[i] = (seed / 4294967296) * 2 - 1
    }
  }

  /** 0..1 (the master and the game's own music / sound settings apply on top) */
  setVolume(v: number) {
    this.level = v
    this.out.gain.setTargetAtTime(this.timer ? v : 0, this.ctx.currentTime, 0.5)
  }

  start() {
    if (this.timer) return
    this.out.gain.setTargetAtTime(this.level, this.ctx.currentTime, 1)
    this.timer = window.setInterval(() => this.tick(), 400)
  }

  stop() {
    if (!this.timer) return
    clearInterval(this.timer)
    this.timer = 0
    this.out.gain.setTargetAtTime(0, this.ctx.currentTime, 0.4)
  }

  /** where the player is (the game tells it a few times a second); light: the daylight, 0..1 */
  setPlace(place: Place, light = place === 'night' ? 0 : 1) {
    this.light = light
    if (place === this.place) return
    this.place = place
    this.setWind(place === 'cave')
  }

  private tick() {
    const t = this.ctx.currentTime + 0.05
    const r = Math.random()
    // drops on leaves and the ground near by (out of doors)
    if (this.rain > 0.15 && !this.covered && this.place !== 'cave') for (let i = 0; i < 2 + this.storm * 2; i++) if (Math.random() < this.rain * 0.8) this.patter(t + Math.random() * 0.35)
    // birds keep quiet in the rain
    if (this.rain > 0.2 || this.snow > 0.3) {
      if (this.place === 'cave' && r < 0.12) this.drip(t)
      return
    }
    // out of doors: birds as often as it is light, crickets as often as it is dark (both at twilight)
    const outdoors = this.place === 'day' || this.place === 'night'
    if (outdoors && r < 0.22 * this.light) this.bird(t)
    else if (outdoors && r > 1 - 0.5 * (1 - this.light)) this.cricket(t)
    else if (this.place === 'cave' && r < 0.12) this.drip(t)
  }

  /** a bird: two to five quick whistles gliding down or up */
  private bird(t: number) {
    const ctx = this.ctx
    const base = 2200 + Math.random() * 1600
    const notes = 2 + Math.floor(Math.random() * 4)
    const up = Math.random() < 0.5
    for (let i = 0; i < notes; i++) {
      const at = t + i * (0.09 + Math.random() * 0.05)
      const o = ctx.createOscillator()
      const g = ctx.createGain()
      const f0 = base * (1 + (Math.random() - 0.5) * 0.15)
      o.frequency.setValueAtTime(f0, at)
      o.frequency.exponentialRampToValueAtTime(f0 * (up ? 1.35 : 0.72), at + 0.07)
      g.gain.setValueAtTime(0, at)
      g.gain.linearRampToValueAtTime(0.05, at + 0.01)
      g.gain.exponentialRampToValueAtTime(0.0005, at + 0.08)
      o.connect(g).connect(this.out)
      o.start(at)
      o.stop(at + 0.09)
    }
  }

  /** a cricket: a few fast pulses of a high tone */
  private cricket(t: number) {
    const ctx = this.ctx
    const o = ctx.createOscillator()
    const g = ctx.createGain()
    o.frequency.value = 4300 + Math.random() * 500
    g.gain.setValueAtTime(0, t)
    const pulses = 3 + Math.floor(Math.random() * 3)
    for (let i = 0; i < pulses; i++) {
      const at = t + i * 0.045
      g.gain.setValueAtTime(0.018, at)
      g.gain.setValueAtTime(0, at + 0.022)
    }
    o.connect(g).connect(this.out)
    o.start(t)
    o.stop(t + pulses * 0.045 + 0.05)
  }

  /** a drip: a falling plink with a little splash, echoing */
  private drip(t: number) {
    const ctx = this.ctx
    const o = ctx.createOscillator()
    const g = ctx.createGain()
    const f = 900 + Math.random() * 700
    o.frequency.setValueAtTime(f * 1.5, t)
    o.frequency.exponentialRampToValueAtTime(f, t + 0.05)
    g.gain.setValueAtTime(0, t)
    g.gain.linearRampToValueAtTime(0.06, t + 0.004)
    g.gain.exponentialRampToValueAtTime(0.0005, t + 0.25)
    const echo = ctx.createDelay(0.5)
    echo.delayTime.value = 0.18
    const fb = ctx.createGain()
    fb.gain.value = 0.35
    o.connect(g)
    g.connect(this.out)
    g.connect(echo).connect(fb).connect(echo)
    fb.connect(this.out)
    o.start(t)
    o.stop(t + 0.3)
    // the echo loop fades by itself; its nodes go when nothing references them
  }

  /**
   * The weather where the player is (main.ts, twice a second): rain and snow 0..1, storm 0..1,
   * covered = a roof overhead (the rain is heard muffled).
   */
  setWeather(rain: number, snow: number, storm: number, covered: boolean) {
    const ctx = this.ctx
    const now = ctx.currentTime
    this.rain = rain
    this.snow = snow
    this.storm = storm
    this.covered = covered
    // the rain loop starts with the first drops and stops a while after the last
    if (rain > 0.01 && !this.rainLoop) {
      if (!this.rainNoise) {
        const len = Math.floor(ctx.sampleRate * 2.7)
        this.rainNoise = ctx.createBuffer(1, len, ctx.sampleRate)
        const d = this.rainNoise.getChannelData(0)
        let seed = 7
        let last = 0
        for (let i = 0; i < len; i++) {
          seed = (seed * 1664525 + 1013904223) >>> 0
          // a little pinker than white noise: softer, more like rain
          last = last * 0.55 + ((seed / 4294967296) * 2 - 1) * 0.45
          d[i] = last * 1.6
        }
      }
      const src = ctx.createBufferSource()
      src.buffer = this.rainNoise
      src.loop = true
      const hp = ctx.createBiquadFilter()
      hp.type = 'highpass'
      hp.frequency.value = 450
      const muffle = ctx.createBiquadFilter()
      muffle.type = 'lowpass'
      muffle.frequency.value = 6000
      const hiss = ctx.createGain()
      hiss.gain.value = 0
      src.connect(hp).connect(muffle).connect(hiss).connect(this.out)
      const lp = ctx.createBiquadFilter()
      lp.type = 'lowpass'
      lp.frequency.value = 320
      const roar = ctx.createGain()
      roar.gain.value = 0
      src.connect(lp).connect(roar).connect(this.out)
      src.start()
      this.rainLoop = { src, hiss, roar, muffle }
    }
    const loop = this.rainLoop
    if (loop) {
      // kept well under the birds and the steps: a rain you hear, not one that drowns the game (the user
      // found it too loud); a storm adds a little roar, not a wall of noise
      loop.hiss.gain.setTargetAtTime(rain * (covered ? 0.035 : 0.065), now, 1.2)
      loop.roar.gain.setTargetAtTime(rain * (0.022 + 0.06 * storm) * (covered ? 0.7 : 1), now, 1.2)
      loop.muffle.frequency.setTargetAtTime(covered ? 900 : 6000, now, 0.4)
      if (rain <= 0.01) {
        this.rainLoop = null
        loop.hiss.gain.setTargetAtTime(0, now, 0.8)
        loop.roar.gain.setTargetAtTime(0, now, 0.8)
        loop.src.stop(now + 4)
      }
    }
    // snow: a soft wind
    if (snow > 0.01 && !this.snowWind) {
      const src = ctx.createBufferSource()
      src.buffer = this.noise
      src.loop = true
      const f = ctx.createBiquadFilter()
      f.type = 'bandpass'
      f.frequency.value = 420
      f.Q.value = 0.6
      const gain = ctx.createGain()
      gain.gain.value = 0
      src.connect(f).connect(gain).connect(this.out)
      src.start()
      this.snowWind = { src, gain }
    }
    const wind = this.snowWind
    if (wind) {
      wind.gain.gain.setTargetAtTime(snow * (covered ? 0.02 : 0.05), now, 1.5)
      if (snow <= 0.01) {
        this.snowWind = null
        wind.gain.gain.setTargetAtTime(0, now, 0.8)
        wind.src.stop(now + 4)
      }
    }
  }

  /** thunder: a crack and a long rolling rumble, `delay` s after the flash, quieter far off (0..1) */
  thunder(delay: number, loudness: number) {
    if (!this.timer) return
    const ctx = this.ctx
    const t = ctx.currentTime + delay
    const v = loudness * (this.covered ? 0.6 : 1)
    // the rumble: low noise, its filter sliding down, swelling and rolling away over 4 s
    const src = ctx.createBufferSource()
    src.buffer = this.rainNoise ?? this.noise
    src.loop = true
    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.setValueAtTime(700, t)
    lp.frequency.exponentialRampToValueAtTime(110, t + 2.5)
    const g = ctx.createGain()
    g.gain.setValueAtTime(0, t)
    g.gain.linearRampToValueAtTime(0.38 * v, t + 0.08)
    g.gain.setTargetAtTime(0.2 * v, t + 0.1, 0.4)
    g.gain.linearRampToValueAtTime(0.26 * v, t + 1.2 + Math.random() * 0.6)
    g.gain.exponentialRampToValueAtTime(0.0005, t + 4.5)
    src.connect(lp).connect(g).connect(this.out)
    src.start(t, Math.random() * 0.5)
    src.stop(t + 4.6)
    // close strikes crack first
    if (loudness > 0.55) {
      const c = ctx.createBufferSource()
      c.buffer = this.noise
      const bp = ctx.createBiquadFilter()
      bp.type = 'bandpass'
      bp.frequency.value = 1800
      bp.Q.value = 0.7
      const cg = ctx.createGain()
      cg.gain.setValueAtTime(0.35 * v, t)
      cg.gain.exponentialRampToValueAtTime(0.0005, t + 0.35)
      c.connect(bp).connect(cg).connect(this.out)
      c.start(t, Math.random() * 0.5)
      c.stop(t + 0.4)
    }
  }

  /** one drop: a tiny high tick */
  private patter(t: number) {
    const ctx = this.ctx
    const s = ctx.createBufferSource()
    s.buffer = this.noise
    const f = ctx.createBiquadFilter()
    f.type = 'bandpass'
    f.frequency.value = 2500 + Math.random() * 3000
    f.Q.value = 4
    const g = ctx.createGain()
    g.gain.setValueAtTime(0.03 + Math.random() * 0.025, t)
    g.gain.exponentialRampToValueAtTime(0.0005, t + 0.03)
    s.connect(f).connect(g).connect(this.out)
    s.start(t, Math.random() * 0.9)
    s.stop(t + 0.04)
  }

  /** a soft low wind in caves: looping filtered noise */
  private setWind(on: boolean) {
    const ctx = this.ctx
    if (on && !this.wind) {
      const src = ctx.createBufferSource()
      src.buffer = this.noise
      src.loop = true
      const f = ctx.createBiquadFilter()
      f.type = 'lowpass'
      f.frequency.value = 260
      const gain = ctx.createGain()
      gain.gain.value = 0
      gain.gain.setTargetAtTime(0.05, ctx.currentTime, 2)
      src.connect(f).connect(gain).connect(this.out)
      src.start()
      this.wind = { src, gain }
    } else if (!on && this.wind) {
      const w = this.wind
      this.wind = null
      w.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.8)
      w.src.stop(ctx.currentTime + 3)
    }
  }
}
