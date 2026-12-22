/**
 * The screen between choosing a world and playing in it. Before it, the player stood in an empty sky
 * while the land came in round them chunk by chunk; now this covers the wait until the land round the
 * player is drawn (VoxelTerrain.landAround: made, meshed and in its region's meshes), then fades out.
 *
 * The boot screen's look (ui/loadScene.ts): the night over the void, the islands and the bridge that is
 * built across as the land comes in, the world's name under the game's, and a tip at the bottom. It also
 * covers a long jump (a respawn far away, an Ember Gate, another island) when the land there is not
 * drawn yet. Meanwhile the player waits on their block (Control.held) and region uploads are not held
 * back (VoxelTerrain.loading).
 */
import type Control from '../control'
import type VoxelTerrain from '../voxel'
import { LOAD_LOGO, LOAD_SCENE, LOAD_SKY, loadTag, loadTips } from './loadScene'

/** the chunks drawn round the player before the screen goes: out to this many (or the view distance) */
const NEAR = 3
/**
 * a long jump brings the screen up only when the land right round where it lands (out to this many
 * chunks) is not drawn: a jump within the land in view never flashes it (its edge comes in as on a walk)
 */
const JUMP_NEAR = 1.5
/** frames drawn with that land in before the screen fades (its buffers go up on the first) */
const SETTLE_FRAMES = 2
/** at most this long (ms) once the world is in: land that never comes still lets the player in (the pause menu works) */
const MAX_MS = 15000
/** up this long (ms) and the world never came (a failed start): away */
const NEVER_MS = 30000
/** the fade out (ms; style.css .enter-screen) */
const FADE_MS = 350
/** the line under the name when the world has none of its own (index.html's) */
const TAG = 'Protect your bed · Break theirs'

export default class EnterScreen {
  constructor(terrain: VoxelTerrain, control: Control) {
    this.terrain = terrain
    this.control = control
    const el = document.createElement('div')
    el.className = 'enter-screen ls hidden'
    el.setAttribute('aria-live', 'polite')
    el.innerHTML =
      LOAD_SKY +
      '<div class="ls-head">' + LOAD_LOGO + loadTag(TAG) + '</div>' +
      LOAD_SCENE +
      '<div class="ls-info"><span class="step"></span><span class="pct"></span></div>' +
      '<div class="ls-tip"><b>TIP</b><span></span></div>'
    document.body.appendChild(el)
    this.el = el
    this.titleEl = el.querySelector('.ls-tag span') as HTMLElement
    this.stepEl = el.querySelector('.ls-info .step') as HTMLElement
    this.pctEl = el.querySelector('.ls-info .pct') as HTMLElement
    this.tipEl = el.querySelector('.ls-tip span') as HTMLElement
  }

  private terrain: VoxelTerrain
  private control: Control
  private el: HTMLElement
  private titleEl: HTMLElement
  private stepEl: HTMLElement
  private pctEl: HTMLElement
  private tipEl: HTMLElement
  /** up (fading out included) */
  open = false
  private fading = false
  /** the world is in and the player placed (until then nothing round them counts: start) */
  private started = false
  private shownAt = 0
  private openAt = 0
  /** the bar's shown part (0..1): eases to the real one, never back */
  private shown = 0
  private pctShown = -1
  private stepShown = ''
  private readyFrames = 0
  private goneTimer: ReturnType<typeof setTimeout> | 0 = 0
  /** also waited for before it goes (main.ts: the shaders compiled, a program a task, since the first frame) */
  waitFor: (() => boolean) | null = null

  private near() {
    return Math.min(NEAR, this.terrain.radius)
  }

  /**
   * Up at once, the bridge not begun (title: the world's name, shown under the game's: "Bed Battles · Solo"
   * shows Solo): as a world is chosen, before the heavy part of starting it (so the screen shows at the
   * tap, not after it). Already up: the same tip stays.
   */
  show(title: string) {
    if (this.goneTimer) clearTimeout(this.goneTimer)
    this.goneTimer = 0
    const again = this.open && !this.fading
    this.open = true
    this.fading = false
    this.started = false
    this.shownAt = performance.now()
    this.shown = 0
    this.pctShown = -1
    this.stepShown = ''
    this.readyFrames = 0
    this.titleEl.textContent = title.replace(/^Bed Battles( · )?/, '') || TAG
    if (!again) {
      const tips = loadTips()
      this.tipEl.textContent = tips[Math.floor(Math.random() * tips.length)] ?? ''
      ;(this.tipEl.parentElement as HTMLElement).classList.toggle('hidden', !tips.length)
    }
    this.paint(0, 'Shaping the land')
    this.el.classList.remove('hidden', 'gone')
    this.control.held = true
    this.terrain.loading = true
  }

  /** a step of its own on the bar's line while the world is not started yet (its copy got from the account) */
  step(text: string) {
    if (this.open && !this.started && !this.fading) this.paint(this.shown, text)
  }

  /** the world is in and the player placed: from now the land round them counts */
  start() {
    if (!this.open || this.fading) return
    this.started = true
    this.openAt = performance.now()
    this.readyFrames = 0
  }

  /** a long jump to (x, z): up only if the land right there is not drawn yet */
  showIfNeeded(x: number, z: number) {
    if (this.open) return
    const s = this.terrain.landAround(x, z, Math.min(JUMP_NEAR, this.near()))
    if (s.near >= s.nearAll) return
    this.show('')
    this.start()
  }

  /** each frame, after the render: the bar, and away once the land round the player is drawn */
  update() {
    if (!this.open || this.fading) return
    if (!this.started) {
      if (performance.now() - this.shownAt > NEVER_MS) this.hide()
      return
    }
    const b = this.control.body
    const s = this.terrain.landAround(b.x, b.z, this.near())
    // drawing is most of the wait (made: the chunks the near ones are meshed from)
    const real = s.nearAll ? 0.35 * (s.made / s.madeAll) + 0.65 * (s.near / s.nearAll) : 1
    this.shown = Math.max(this.shown, this.shown + (real - this.shown) * 0.3)
    // in, and the player on their block (a paused single player world settles when it goes on)
    const ready = s.near >= s.nearAll && (!this.control.landWait || this.control.paused) && (!this.waitFor || this.waitFor())
    this.readyFrames = ready ? this.readyFrames + 1 : 0
    if (this.readyFrames > SETTLE_FRAMES || performance.now() - this.openAt > MAX_MS) {
      this.finish()
      return
    }
    this.paint(this.shown, s.near ? 'Building around you' : 'Shaping the land')
  }

  /** the bridge, percent and step (the page only when they change) */
  private paint(part: number, step: string) {
    const pct = Math.floor(part * 100)
    if (pct !== this.pctShown) {
      this.pctShown = pct
      this.el.style.setProperty('--p', `${Math.max(4, pct)}%`)
      this.pctEl.textContent = `${pct}%`
    }
    if (step !== this.stepShown) {
      this.stepShown = step
      this.stepEl.textContent = step
    }
  }

  /** the land is in: the bridge built, the player goes free, the screen fades */
  private finish() {
    this.fading = true
    this.paint(1, 'Ready!')
    performance.clearMarks('mb:shown')
    performance.mark('mb:shown')
    this.control.held = false
    this.terrain.loading = false
    this.el.classList.add('gone')
    this.goneTimer = setTimeout(() => {
      this.goneTimer = 0
      this.open = this.fading = false
      this.el.classList.add('hidden')
    }, FADE_MS)
  }

  /** away at once (back to the title) */
  hide() {
    if (this.goneTimer) clearTimeout(this.goneTimer)
    this.goneTimer = 0
    if (this.open) {
      this.control.held = false
      this.terrain.loading = false
    }
    this.open = this.fading = false
    this.el.classList.add('hidden', 'gone')
  }
}
