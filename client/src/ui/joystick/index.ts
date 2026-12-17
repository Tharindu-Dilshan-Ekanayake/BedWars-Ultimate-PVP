import * as THREE from 'three'
import Control from '../../control'
import type { Action } from '../../keybinds'
import { Mode } from '../../player'
import { htmlToDom, isMobile } from '../../utils'
import UI from './joystick.html?raw'

/** a finger that moved further than this is a drag (look), not a tap (px) */
const TAP_SLOP = 12
/** held this long without dragging = mine / attack (ms) */
const HOLD_MS = 320
/** two pushes forward this close together (ms) sprint (a keyboard's double-tap W is 300; a thumb is slower) */
const SPRINT_TAP_MS = 450
/** look speed: radians for a swipe across the screen's short side (times the sensitivity setting) */
const LOOK_PER_SCREEN = 4.2

const euler = new THREE.Euler(0, 0, 0, 'YXZ')

/** a finger on the screen (`button`: it holds Attack / Use and looks as well) */
type Finger = { id: number; x0: number; y0: number; x: number; y: number; t0: number; moved: boolean; look: boolean; holding: boolean; button?: boolean; timer?: ReturnType<typeof setTimeout> }

/** touch actions: 'buttons' (Attack and Use buttons; a tap on the world only looks) or 'tap' (tap / hold the world) */
const ACTIONS_KEY = 'mc-touch-actions'
export const touchActions = (): 'buttons' | 'tap' => {
  try {
    return localStorage.getItem(ACTIONS_KEY) === 'tap' ? 'tap' : 'buttons'
  } catch {
    return 'buttons'
  }
}

/**
 * Touch controls (phones and tablets): a thumbstick on the left (it walks at the keyboard's speed;
 * push forward twice quickly to sprint); Attack, Use, jump and sneak on the right; map / inventory / menu at the top. Drag the world to look.
 *  - Attack (held): mine the block under the crosshair; a monster in reach is struck, again each time
 *    the swing is charged, and aim assist turns towards one near the crosshair.
 *  - Use: place a block (held: keep placing while you move: walls, bridges), eat, draw the bow
 *    (release to shoot), raise the shield.
 *  - Or (settings: Tap & hold) the world itself: tap to use / place, hold to mine or attack.
 * Several fingers at once work.
 */
export default class Joystick {
  constructor(control: Control, canvas: HTMLCanvasElement) {
    this.control = control
    this.canvas = canvas
  }

  control: Control
  canvas: HTMLCanvasElement
  /** mobile inventory / pause menu buttons */
  onInventory: (() => void) | null = null
  /** the chat button (multiplayer) */
  onChat: (() => void) | null = null
  onPause: (() => void) | null = null

  private inited = false
  private root!: HTMLElement
  private fingers = new Map<number, Finger>()
  private stickId = -1
  /** the stick was forward last time / sprinting (double push) / when it last went forward */
  private stickForward = false
  private stickSprint = false
  private lastForwardAt = -1e9
  private stickHome = { x: 0, y: 0 }
  private sneakOn = false
  private attackTimer: ReturnType<typeof setInterval> | undefined
  private useTimer: ReturnType<typeof setInterval> | undefined
  private useDelay: ReturnType<typeof setTimeout> | undefined
  private attackHeld = false
  private useHeld = false

  /** buttons or tap & hold (settings; kept on this device) */
  setActions(mode: 'buttons' | 'tap') {
    try {
      localStorage.setItem(ACTIONS_KEY, mode)
    } catch {
      // storage blocked: for this visit
    }
    this.control.tapActions = mode === 'tap'
    this.root?.classList.toggle('tap-mode', mode === 'tap')
  }

  private attackRelease() {
    clearInterval(this.attackTimer)
    if (this.attackHeld) this.control.attackUp()
    this.attackHeld = false
    this.el('tc-attack')?.classList.remove('on')
  }

  private useRelease() {
    clearInterval(this.useTimer)
    clearTimeout(this.useDelay)
    if (this.useHeld) this.control.useUp()
    this.useHeld = false
    this.el('tc-use')?.classList.remove('on')
  }

  private el = (id: string) => document.getElementById(id) as HTMLElement

  /** a button that holds an action while pressed */
  private holdButton(id: string, action: Action) {
    const b = this.el(id)
    b.addEventListener('pointerdown', e => {
      e.stopPropagation()
      e.preventDefault()
      b.setPointerCapture(e.pointerId)
      b.classList.add('on')
      this.control.press(action)
    })
    const up = (e: PointerEvent) => {
      e.stopPropagation()
      b.classList.remove('on')
      this.control.release(action)
    }
    b.addEventListener('pointerup', up)
    b.addEventListener('pointercancel', up)
  }

  /**
   * The finger on Attack / Use also looks: dragged (past TAP_SLOP) it turns the view while the button
   * stays held: mine or fight and aim with one thumb. (The other thumb can still look on the world.)
   */
  private lookWith(e: PointerEvent) {
    this.fingers.set(e.pointerId, { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, t0: performance.now(), moved: false, look: true, holding: false, button: true })
  }

  /** a button that runs something on press */
  private tapButton(id: string, run: () => void) {
    this.el(id).addEventListener('pointerdown', e => {
      e.stopPropagation()
      e.preventDefault()
      run()
    })
  }

  private setStick(x: number, y: number) {
    const k = this.control.keys
    const c = this.control.stick
    c.x = x
    c.y = y
    // keys follow the stick for whatever reads them (sprinting, riding a cart)
    k.forward = y > 0.35
    k.back = y < -0.35
    k.right = x > 0.35
    k.left = x < -0.35
    // sprint like a keyboard's double-tap W: push forward, let go (or back to the middle), push forward
    // again within SPRINT_TAP_MS; it lasts while the stick stays forward. Walking is the keyboard's speed.
    const forward = k.forward
    if (forward && !this.stickForward) {
      const now = performance.now()
      if (now - this.lastForwardAt < SPRINT_TAP_MS) this.stickSprint = true
      this.lastForwardAt = now
    }
    if (!forward) this.stickSprint = false
    this.stickForward = forward
    k.sprint = this.stickSprint
    this.el('tc-stick').classList.toggle('sprint', k.sprint)
  }

  private stickMove(px: number, py: number) {
    const stick = this.el('tc-stick')
    const r = stick.offsetWidth / 2
    let dx = px - this.stickHome.x
    let dy = py - this.stickHome.y
    const d = Math.hypot(dx, dy)
    if (d > r) {
      dx = (dx / d) * r
      dy = (dy / d) * r
    }
    this.el('tc-knob').style.transform = `translate(${dx}px, ${dy}px)`
    // a small dead zone in the middle
    const m = Math.hypot(dx, dy) / r
    if (m < 0.12) this.setStick(0, 0)
    else this.setStick(dx / r, -dy / r)
  }

  private stickEnd() {
    this.stickId = -1
    const stick = this.el('tc-stick')
    stick.classList.remove('active', 'sprint')
    stick.style.left = stick.style.top = ''
    this.el('tc-knob').style.transform = ''
    this.setStick(0, 0)
    this.control.stick.active = false
  }

  init = () => {
    if (this.inited) {
      this.syncButtons()
      return
    }
    this.inited = true
    htmlToDom(UI)
    this.root = document.querySelector('.touch-ui') as HTMLElement
    // an inventory / chest screen already open (the UI keeps this class in step from now on)
    this.root.classList.toggle('inv-open', !!document.querySelector('.inv-screen:not(.hidden)'))
    const canvas = this.canvas

    // ---- buttons
    this.holdButton('tc-jump', 'jump')
    // creative: Fly takes off, Land drops (as a double-tapped jump does: players never found that)
    this.tapButton('tc-fly', () => {
      const c = this.control
      if (!c.inventory.infinite || c.survival.dead || c.riding || c.sitting) return
      c.setFlying(!c.flying)
      this.syncButtons()
    })
    // Attack: held like the left mouse button; strikes again each time the swing is charged
    const attack = this.el('tc-attack')
    attack.addEventListener('pointerdown', e => {
      e.stopPropagation()
      e.preventDefault()
      attack.setPointerCapture(e.pointerId)
      this.lookWith(e)
      attack.classList.add('on')
      this.attackHeld = true
      this.control.attackDown()
      clearInterval(this.attackTimer)
      this.attackTimer = setInterval(() => this.control.strikeIfReady(), 100)
    })
    const attackUp = (e: PointerEvent) => {
      e.stopPropagation()
      this.fingers.delete(e.pointerId)
      this.attackRelease()
    }
    attack.addEventListener('pointerup', attackUp)
    attack.addEventListener('pointercancel', attackUp)
    // Use: one press places / uses; held, it keeps placing (after a moment) while you move
    const use = this.el('tc-use')
    use.addEventListener('pointerdown', e => {
      e.stopPropagation()
      e.preventDefault()
      use.setPointerCapture(e.pointerId)
      this.lookWith(e)
      use.classList.add('on')
      this.useHeld = true
      this.control.useDown()
      clearInterval(this.useTimer)
      clearTimeout(this.useDelay)
      this.useDelay = setTimeout(() => (this.useTimer = setInterval(() => this.control.useAgain(), 250)), 350)
    })
    const useUp = (e: PointerEvent) => {
      e.stopPropagation()
      this.fingers.delete(e.pointerId)
      this.useRelease()
    }
    use.addEventListener('pointerup', useUp)
    use.addEventListener('pointercancel', useUp)
    this.setActions(touchActions())
    // sneak: a toggle on foot, held while flying (it flies down)
    const sneak = this.el('tc-sneak')
    sneak.addEventListener('pointerdown', e => {
      e.stopPropagation()
      e.preventDefault()
      sneak.setPointerCapture(e.pointerId)
      if (this.control.player.mode === Mode.flying) {
        this.control.press('sneak')
        sneak.classList.add('on')
        return
      }
      this.sneakOn = !this.sneakOn
      sneak.classList.toggle('on', this.sneakOn)
      if (this.sneakOn) this.control.press('sneak')
      else this.control.release('sneak')
    })
    const sneakUp = (e: PointerEvent) => {
      e.stopPropagation()
      if (this.control.player.mode === Mode.flying) {
        this.control.release('sneak')
        sneak.classList.remove('on')
      }
    }
    sneak.addEventListener('pointerup', sneakUp)
    sneak.addEventListener('pointercancel', sneakUp)
    this.tapButton('tc-inv', () => this.onInventory?.())
    this.tapButton('tc-chat', () => {
      this.releaseAll()
      this.onChat?.()
    })
    this.tapButton('tc-pause', () => {
      this.releaseAll()
      this.onPause?.()
    })

    // ---- the thumbstick: it jumps to where the thumb lands in its zone, and goes home on release
    const zone = this.el('tc-zone')
    zone.addEventListener('pointerdown', e => {
      e.stopPropagation()
      e.preventDefault()
      if (this.stickId !== -1) return
      this.stickId = e.pointerId
      zone.setPointerCapture(e.pointerId)
      const stick = this.el('tc-stick')
      const zr = zone.getBoundingClientRect()
      const r = stick.offsetWidth / 2
      // keep the whole stick inside the zone
      const cx = Math.max(zr.left + r, Math.min(zr.right - r, e.clientX))
      const cy = Math.max(zr.top + r, Math.min(zr.bottom - r, e.clientY))
      stick.style.left = `${cx - zr.left - r}px`
      stick.style.top = `${cy - zr.top - r}px`
      stick.classList.add('active')
      this.stickHome = { x: cx, y: cy }
      this.control.stick.active = true
      this.stickMove(e.clientX, e.clientY)
    })
    zone.addEventListener('pointermove', e => {
      e.stopPropagation()
      if (e.pointerId === this.stickId) this.stickMove(e.clientX, e.clientY)
    })
    const zoneUp = (e: PointerEvent) => {
      e.stopPropagation()
      if (e.pointerId === this.stickId) this.stickEnd()
    }
    zone.addEventListener('pointerup', zoneUp)
    zone.addEventListener('pointercancel', zoneUp)

    // ---- the world: drag to look, tap to use, hold to mine
    canvas.addEventListener('pointerdown', e => {
      if (!isMobile || !this.control.active || this.control.paused) return
      // one finger on the world looks at a time (a thumb on Attack / Use looks besides)
      const look = ![...this.fingers.values()].some(f => f.look && !f.button)
      const f: Finger = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, t0: performance.now(), moved: false, look, holding: false }
      // buttons mode: the world is only for looking
      if (this.control.tapActions) f.timer = setTimeout(() => {
        if (f.moved || !this.fingers.has(f.id)) return
        f.holding = true
        this.control.mousedownHandler({ button: 0, preventDefault() {} })
      }, HOLD_MS)
      this.fingers.set(e.pointerId, f)
    })
    window.addEventListener('pointermove', e => {
      const f = this.fingers.get(e.pointerId)
      if (!f) return
      const dx = e.clientX - f.x
      const dy = e.clientY - f.y
      f.x = e.clientX
      f.y = e.clientY
      if (!f.moved && Math.hypot(f.x - f.x0, f.y - f.y0) > TAP_SLOP) {
        f.moved = true
        if (!f.holding) clearTimeout(f.timer)
      }
      if (!f.look || !f.moved) return
      const k = (LOOK_PER_SCREEN / Math.max(240, Math.min(innerWidth, innerHeight))) * this.control.control.pointerSpeed
      euler.setFromQuaternion(this.control.camera.quaternion)
      euler.y -= dx * k
      euler.x = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, euler.x - dy * k * (this.control.control.invertY ? -1 : 1)))
      this.control.camera.quaternion.setFromEuler(euler)
    })
    const fingerUp = (e: PointerEvent, cancelled: boolean) => {
      const f = this.fingers.get(e.pointerId)
      if (!f) return
      this.fingers.delete(e.pointerId)
      clearTimeout(f.timer)
      if (f.holding) this.control.mouseupHandler({ button: 0 })
      else if (this.control.tapActions && !cancelled && !f.moved && performance.now() - f.t0 < HOLD_MS) this.control.mousedownHandler({ button: 2, preventDefault() {} })
    }
    window.addEventListener('pointerup', e => fingerUp(e, false))
    window.addEventListener('pointercancel', e => fingerUp(e, true))
    // the page lost focus (a call, the app switcher): let go of everything
    window.addEventListener('blur', () => this.releaseAll())
    document.addEventListener('visibilitychange', () => document.hidden && this.releaseAll())

    this.syncButtons()
  }

  /** sneak shows its toggle; Fly says Land while flying */
  syncButtons() {
    if (!this.inited) return
    const flying = this.control.player.mode === Mode.flying
    this.el('tc-sneak').classList.toggle('on', this.sneakOn && !flying)
    const fly = this.el('tc-fly')
    fly.classList.toggle('on', flying)
    fly.setAttribute('aria-label', flying ? 'Land' : 'Fly')
    const label = fly.querySelector('.tc-fly-label')
    if (label) label.textContent = flying ? 'Land' : 'Fly'
  }

  /** let go of the stick, every finger and every held button */
  releaseAll() {
    if (!this.inited) return
    if (this.stickId !== -1) this.stickEnd()
    for (const f of this.fingers.values()) {
      clearTimeout(f.timer)
      if (f.holding) this.control.mouseupHandler({ button: 0 })
    }
    this.fingers.clear()
    this.attackRelease()
    this.useRelease()
    this.control.release('jump')
    if (!this.sneakOn) this.control.release('sneak')
    this.root.querySelectorAll('.tc-btn.on').forEach(b => b.id !== 'tc-sneak' && b.id !== 'tc-fly' && b.classList.remove('on'))
  }

  setVisible(v: boolean) {
    if (!this.inited) return
    this.root.classList.toggle('hidden', !v)
    if (!v) this.releaseAll()
  }
}
