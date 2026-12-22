/**
 * Comic words (the user, 2026-12-22): "POW!", "BAM!", "KABOOM!" pop up where a blow lands, a fireball
 * goes off, a player poofs, a bed breaks or a final kill happens, rise a little and fade (under a second).
 * A small fixed pool of sprites (LOW 3, MEDIUM 5, HIGH 8 at once; the oldest makes room), only near the
 * camera; each word's picture is painted once on a 256 x 128 canvas the first time it shows. Nothing is
 * made per frame: update() moves the live sprites and does nothing when none are up.
 */
import * as THREE from 'three'
import { quality } from '../bloxity/quality'

/** the words, and how each looks: its colour, the burst behind it */
const WORDS = [
  { text: 'POW!', fill: '#ffe14d', burst: '#ff5a5a' },
  { text: 'BAM!', fill: '#ffffff', burst: '#4da6ff' },
  { text: 'BONK!', fill: '#ffe14d', burst: '#c77dff' },
  { text: 'WHAM!', fill: '#ffffff', burst: '#ff8a1e' },
  { text: 'ZAP!', fill: '#fff6a8', burst: '#4cd964' },
  { text: 'KABOOM!', fill: '#ffe14d', burst: '#ff4d1e' },
  { text: 'POOF!', fill: '#ffffff', burst: '#9aa3b5' },
  { text: 'BED GONE!', fill: '#ffffff', burst: '#ff4d6d' },
  { text: 'FINAL KILL!', fill: '#ffe14d', burst: '#c77dff' }
] as const
export const WORD = { pow: 0, bam: 1, bonk: 2, wham: 3, zap: 4, kaboom: 5, poof: 6, bed: 7, final: 8 } as const
/** a blow's words (one at random) */
const HIT_WORDS = [WORD.pow, WORD.bam, WORD.bonk, WORD.wham, WORD.zap]

const MAX = 8
const CAP: Record<string, number> = { LOW: 3, MEDIUM: 5, HIGH: 8 }
/** seconds a word is up; how far it rises (blocks); only this near the camera (blocks) */
const LIFE = 0.95
const RISE = 0.9
const NEAR = 24

export default class ComicWords {
  private readonly sprites: THREE.Sprite[] = []
  /** per sprite: seconds up (-1: free), where it started, its size */
  private readonly age = new Float32Array(MAX).fill(-1)
  private readonly at = new Float32Array(MAX * 3)
  private readonly size = new Float32Array(MAX)
  private readonly textures: (THREE.CanvasTexture | null)[] = WORDS.map(() => null)
  private live = 0

  constructor(
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.Camera
  ) {}

  /** a blow landed on someone at (x, y, z) (their body's middle) */
  hit(x: number, y: number, z: number) {
    this.show(HIT_WORDS[(Math.random() * HIT_WORDS.length) | 0], x, y + 1.1, z, 1)
  }

  /** word `w` (WORD) pops up at (x, y, z), `big` times the usual size */
  show(w: number, x: number, y: number, z: number, big = 1) {
    const c = this.camera.position
    if ((x - c.x) ** 2 + (y - c.y) ** 2 + (z - c.z) ** 2 > NEAR * NEAR) return
    const cap = Math.min(MAX, CAP[quality.get().name] ?? 3)
    // a free sprite of the preset's share, else the oldest one there
    let slot = -1
    let oldest = -1
    for (let i = 0; i < cap; i++) {
      if (this.age[i] < 0) {
        slot = i
        break
      }
      if (oldest < 0 || this.age[i] > this.age[oldest]) oldest = i
    }
    if (slot < 0) slot = oldest
    let s = this.sprites[slot]
    if (!s) {
      s = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false }))
      s.renderOrder = 5
      this.sprites[slot] = s
      this.scene.add(s)
    }
    const m = s.material
    m.map = this.texture(w)
    m.rotation = (Math.random() - 0.5) * 0.5
    m.opacity = 1
    if (this.age[slot] < 0) this.live++
    this.age[slot] = 0
    this.at[slot * 3] = x + (Math.random() - 0.5) * 0.4
    this.at[slot * 3 + 1] = y
    this.at[slot * 3 + 2] = z + (Math.random() - 0.5) * 0.4
    this.size[slot] = big
    s.visible = true
    this.place(slot, 0)
  }

  /** every frame: the live words rise, pop and fade (nothing to do when none are up) */
  update(dt: number) {
    if (!this.live) return
    for (let i = 0; i < MAX; i++) {
      if (this.age[i] < 0) continue
      this.age[i] += dt
      if (this.age[i] >= LIFE) {
        this.age[i] = -1
        this.sprites[i].visible = false
        this.live--
        continue
      }
      this.place(i, this.age[i] / LIFE)
    }
  }

  /** sprite i at time t (0..1 of its life): pops in big, settles, rises, fades out at the end */
  private place(i: number, t: number) {
    const s = this.sprites[i]
    const pop = t < 0.12 ? 0.35 + (t / 0.12) * 0.95 : t < 0.22 ? 1.3 - ((t - 0.12) / 0.1) * 0.3 : 1
    const k = pop * this.size[i]
    s.scale.set(1.8 * k, 0.9 * k, 1)
    s.position.set(this.at[i * 3], this.at[i * 3 + 1] + RISE * t, this.at[i * 3 + 2])
    s.material.opacity = t > 0.7 ? (1 - t) / 0.3 : 1
  }

  /** word w's picture: a jagged burst with the word over it, thick black outlines (painted once) */
  private texture(w: number) {
    const done = this.textures[w]
    if (done) return done
    const word = WORDS[w]
    const cv = document.createElement('canvas')
    cv.width = 256
    cv.height = 128
    const g = cv.getContext('2d')!
    g.beginPath()
    const points = 14
    for (let k = 0; k < points * 2; k++) {
      const a = (k / (points * 2)) * Math.PI * 2
      const r = k % 2 ? 38 : 58
      const px = 128 + Math.cos(a) * r * 1.95
      const py = 64 + Math.sin(a) * r
      if (k) g.lineTo(px, py)
      else g.moveTo(px, py)
    }
    g.closePath()
    g.fillStyle = word.burst
    g.fill()
    g.lineWidth = 5
    g.strokeStyle = '#161616'
    g.stroke()
    const size = Math.min(60, Math.floor(300 / Math.max(4, word.text.length)))
    g.font = `900 ${size}px 'Pixelify Sans', Impact, 'Arial Black', sans-serif`
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.lineJoin = 'round'
    g.lineWidth = Math.max(6, size / 6)
    g.strokeText(word.text, 128, 67)
    g.fillStyle = word.fill
    g.fillText(word.text, 128, 67)
    const t = new THREE.CanvasTexture(cv)
    this.textures[w] = t
    return t
  }

  /** everything given back (the page goes) */
  dispose() {
    for (const s of this.sprites) {
      if (!s) continue
      this.scene.remove(s)
      s.material.dispose()
    }
    this.sprites.length = 0
    for (const t of this.textures) t?.dispose()
    this.textures.fill(null)
    this.age.fill(-1)
    this.live = 0
  }
}
