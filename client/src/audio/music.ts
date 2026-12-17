/**
 * Original generative ambient music (no music files): slow pad chords, a soft
 * bass and a sparse plucked melody in a random key, through a small reverb.
 * Notes are WebAudio nodes scheduled a little ahead by a 300 ms timer (never per
 * frame); pieces of 1.5 - 2.5 minutes alternate with quiet gaps, like a game's
 * background music should. Plays only while the game holds pointer lock.
 */

const midiHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12)
const MAJOR = [0, 2, 4, 5, 7, 9, 11]
const PENTA = [0, 2, 4, 7, 9]
/** chord progressions as scale degrees (0 = I) */
const PROGRESSIONS = [
  [0, 4, 5, 3],
  [0, 2, 3, 0],
  [5, 3, 0, 4],
  [3, 0, 4, 5],
  [0, 3, 5, 4],
  [0, 5, 3, 4],
  [3, 4, 2, 5]
]
/** keys: D3 F3 G3 A3 C3 E3 (midi) */
const ROOTS = [50, 53, 55, 57, 48, 52]
const CHORD_BEATS = 8
const LOOKAHEAD = 1.5

const PAD = 0.06
const PLUCK = 0.16
const BASS = 0.1

/** scale degree -> midi in the key (degrees past 6 go up an octave) */
const degreeMidi = (root: number, degree: number) => root + MAJOR[((degree % 7) + 7) % 7] + 12 * Math.floor(degree / 7)

export class Music {
  private readonly out: GainNode
  private readonly padBus: BiquadFilterNode
  private readonly pluckBus: GainNode
  private readonly bassBus: GainNode
  private readonly bell: PeriodicWave
  private readonly warm: PeriodicWave
  private readonly soft: PeriodicWave
  private timer = 0
  private level = 0.5
  private rand: () => number

  // the piece being played
  private next = 0
  private beat = 0
  private pieceBeats = 0
  private root = 50
  private prog: number[] = []
  private beatLen = 0.9
  private melody = 8
  private density = 0.3

  constructor(
    private readonly ctx: BaseAudioContext,
    destination: AudioNode,
    seed = (Math.random() * 2 ** 31) | 0
  ) {
    let s = seed >>> 0
    this.rand = () => {
      s = (s * 1664525 + 1013904223) >>> 0
      return s / 4294967296
    }
    this.out = ctx.createGain()
    this.out.gain.value = 0
    this.out.connect(destination)

    // reverb: four damped feedback combs (~2.4 s tail), much cheaper on the
    // audio thread than a ConvolverNode
    const reverb = ctx.createGain()
    const wet = ctx.createGain()
    wet.gain.value = 0.16
    wet.connect(this.out)
    for (const [time, feedback] of [
      [0.0475, 0.85],
      [0.0594, 0.84],
      [0.0658, 0.835],
      [0.0699, 0.83]
    ]) {
      const delay = ctx.createDelay(0.1)
      delay.delayTime.value = time
      const damp = ctx.createBiquadFilter()
      damp.type = 'lowpass'
      damp.frequency.value = 2200
      // no resonance peak (Q in dB): the loop gain can never exceed `feedback`
      damp.Q.value = -3
      const fb = ctx.createGain()
      fb.gain.value = feedback
      reverb.connect(delay)
      delay.connect(damp).connect(fb).connect(delay)
      damp.connect(wet)
    }

    const bus = (dry: number, send: number) => {
      const g = ctx.createGain()
      const d = ctx.createGain()
      d.gain.value = dry
      const r = ctx.createGain()
      r.gain.value = send
      g.connect(d).connect(this.out)
      g.connect(r).connect(reverb)
      return g
    }
    this.padBus = ctx.createBiquadFilter()
    this.padBus.type = 'lowpass'
    this.padBus.frequency.value = 950
    this.padBus.connect(bus(0.8, 0.6))
    this.pluckBus = bus(0.7, 0.9)
    this.bassBus = bus(1, 0.15)

    // a soft bell / electric piano and a warm bass
    this.bell = ctx.createPeriodicWave(new Float32Array([0, 0, 0, 0, 0]), new Float32Array([0, 1, 0.45, 0.12, 0.06]))
    this.warm = ctx.createPeriodicWave(new Float32Array([0, 0, 0]), new Float32Array([0, 1, 0.25]))
    // pad: a sine with a little of a triangle's odd harmonics
    this.soft = ctx.createPeriodicWave(new Float32Array(6), new Float32Array([0, 1, 0, -0.055, 0, 0.02]))
  }

  get playing() {
    return this.timer !== 0
  }

  /** 0..1 */
  setVolume(v: number) {
    this.level = v
    if (this.timer) this.out.gain.setTargetAtTime(v, this.ctx.currentTime, 0.3)
  }

  start() {
    if (this.timer) return
    const now = this.ctx.currentTime
    // after a pause, begin a new piece shortly instead of rushing the old one
    if (this.next < now + 0.5) this.newPiece(now + 1.5)
    this.out.gain.cancelScheduledValues(now)
    this.out.gain.setTargetAtTime(this.level, now, 0.4)
    this.schedule(now + LOOKAHEAD)
    this.timer = window.setInterval(() => this.schedule(this.ctx.currentTime + LOOKAHEAD), 300)
  }

  stop() {
    if (!this.timer) return
    clearInterval(this.timer)
    this.timer = 0
    const now = this.ctx.currentTime
    this.out.gain.cancelScheduledValues(now)
    this.out.gain.setTargetAtTime(0, now, 0.25)
  }

  /** schedule every beat up to `until` (also used to render offline) */
  schedule(until: number) {
    while (this.next < until) {
      this.playBeat(this.next)
      this.next += this.beatLen
      if (++this.beat >= this.pieceBeats) {
        // a quiet gap, then a new piece
        this.newPiece(this.next + 3 + 25 + this.rand() * 45)
      }
    }
  }

  /** for offline renders: start audible at once */
  begin(at: number) {
    this.out.gain.value = this.level
    this.newPiece(at)
  }

  private newPiece(at: number) {
    const r = this.rand
    this.next = at
    this.beat = 0
    this.root = ROOTS[Math.floor(r() * ROOTS.length)]
    this.prog = PROGRESSIONS[Math.floor(r() * PROGRESSIONS.length)]
    this.beatLen = 0.8 + r() * 0.35
    // 12 - 20 chords, ending on a held tonic
    this.pieceBeats = CHORD_BEATS * (12 + Math.floor(r() * 9))
    this.melody = 7 + Math.floor(r() * 3)
    this.density = 0.3
  }

  private playBeat(t: number) {
    const r = this.rand
    const chordIndex = Math.floor(this.beat / CHORD_BEATS)
    const chords = this.pieceBeats / CHORD_BEATS
    const inChord = this.beat % CHORD_BEATS
    const last = chordIndex === chords - 1
    const degree = last ? 0 : this.prog[chordIndex % this.prog.length]
    const chordLen = CHORD_BEATS * this.beatLen

    if (inChord === 0) {
      if (chordIndex % 4 === 0) this.density = [0.18, 0.3, 0.42, 0.25][Math.floor(r() * 4)]
      // pad: triad plus a 7th or a 9th for colour
      const extra = r() < 0.5 ? 6 : 8
      const notes = [0, 2, 4, extra].map(k => degreeMidi(this.root + 12, degree + k))
      this.pad(notes, t, last ? chordLen * 1.6 : chordLen)
      this.bass(degreeMidi(this.root - 12, degree), t, last ? chordLen * 1.6 : chordLen)
    }

    // melody: sparse; none in the first two chords, thinning out at the end
    if (chordIndex < 2 || last) return
    const density = chordIndex >= chords - 3 ? this.density * 0.5 : this.density
    if (r() >= density) return
    this.melody = Math.max(5, Math.min(14, this.melody + Math.floor(r() * 5) - 2))
    const note = (step: number) => this.root + 12 * Math.floor(step / 5) + PENTA[step % 5]
    const humanize = r() * 0.03
    this.pluck(note(this.melody), t + humanize, 0.6 + r() * 0.4)
    if (r() < 0.18) {
      const step = Math.max(5, Math.min(14, this.melody + (r() < 0.5 ? 1 : -1)))
      this.pluck(note(step), t + this.beatLen / 2 + humanize, 0.45 + r() * 0.3)
    }
  }

  /** one envelope for the whole chord, one oscillator per note */
  private pad(notes: number[], t: number, dur: number) {
    const ctx = this.ctx
    const g = ctx.createGain()
    g.gain.setValueAtTime(0, t)
    g.gain.linearRampToValueAtTime(PAD, t + 2.2)
    g.gain.setValueAtTime(PAD, t + dur)
    g.gain.linearRampToValueAtTime(0, t + dur + 2.5)
    g.connect(this.padBus)
    notes.forEach((m, i) => {
      const o = ctx.createOscillator()
      o.setPeriodicWave(this.soft)
      o.frequency.value = midiHz(m)
      o.detune.value = i % 2 ? 5 : -5
      o.connect(g)
      o.start(t)
      o.stop(t + dur + 2.6)
    })
  }

  private pluck(m: number, t: number, velocity: number) {
    const ctx = this.ctx
    const g = ctx.createGain()
    g.gain.setValueAtTime(0, t)
    g.gain.linearRampToValueAtTime(PLUCK * velocity, t + 0.01)
    g.gain.exponentialRampToValueAtTime(0.0001, t + 2.4)
    g.connect(this.pluckBus)
    const o = ctx.createOscillator()
    o.setPeriodicWave(this.bell)
    o.frequency.value = midiHz(m)
    o.connect(g)
    o.start(t)
    o.stop(t + 2.45)
  }

  private bass(m: number, t: number, dur: number) {
    const ctx = this.ctx
    const g = ctx.createGain()
    g.gain.setValueAtTime(0, t)
    g.gain.linearRampToValueAtTime(BASS, t + 0.5)
    g.gain.linearRampToValueAtTime(0, t + dur + 0.8)
    g.connect(this.bassBus)
    const o = ctx.createOscillator()
    o.setPeriodicWave(this.warm)
    o.frequency.value = midiHz(m)
    o.connect(g)
    o.start(t)
    o.stop(t + dur + 0.9)
  }
}
