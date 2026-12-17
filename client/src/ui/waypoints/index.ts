import * as THREE from 'three'
import Waypoints, { WAYPOINT_COLORS } from '../../waypoints'
import { MAX_WAYPOINTS } from '../../../../server/src/sim/waypoints.ts'

// scratch (no allocation per frame)
const v = new THREE.Vector3()

/**
 * Waypoint labels in the world: name and distance floating over each visible
 * waypoint (DOM, pooled: at most 32). Positions follow the camera every
 * frame; the text only changes when the distance does.
 */
export default class WaypointLabels {
  constructor(camera: THREE.PerspectiveCamera, waypoints: Waypoints) {
    this.camera = camera
    this.waypoints = waypoints
    this.root.className = 'wp-labels hidden'
    document.body.appendChild(this.root)
    // the viewport size, read on resize only: reading it every frame right after moving labels
    // makes the browser lay the page out again each frame (a phone-sized cost in the profile)
    const size = () => {
      this.w = window.innerWidth
      this.h = window.innerHeight
    }
    size()
    window.addEventListener('resize', size)
  }

  camera: THREE.PerspectiveCamera
  waypoints: Waypoints
  root = document.createElement('div')
  private pool: { el: HTMLDivElement; text: string; shown: boolean; x: number; y: number }[] = []
  private w = 0
  private h = 0
  private shown = false

  setShown(on: boolean) {
    if (on === this.shown) return
    this.shown = on
    this.root.classList.toggle('hidden', !on)
  }

  update(px: number, py: number, pz: number) {
    if (!this.shown) return
    const list = this.waypoints.list
    const w = this.w
    const h = this.h
    let n = 0
    for (let i = 0; i < list.length && n < MAX_WAYPOINTS; i++) {
      const wp = list[i]
      if (!wp.visible) continue
      v.set(wp.x + 0.5, wp.y + 1.5, wp.z + 0.5).project(this.camera)
      // behind the camera or off screen
      if (v.z > 1 || v.x < -1.1 || v.x > 1.1 || v.y < -1.1 || v.y > 1.1) continue
      const slot = this.slot(n++)
      const dist = Math.round(Math.hypot(wp.x + 0.5 - px, wp.y + 0.5 - py, wp.z + 0.5 - pz))
      const text = `${wp.name}  ${dist} m`
      if (slot.text !== text) {
        slot.text = text
        slot.el.textContent = text
        slot.el.style.color = WAYPOINT_COLORS[wp.color]
      }
      if (!slot.shown) {
        slot.shown = true
        slot.el.style.display = ''
      }
      // whole pixels, written only when the label moved
      const x = Math.round(((v.x + 1) / 2) * w)
      const y = Math.round(((1 - v.y) / 2) * h)
      if (x !== slot.x || y !== slot.y) {
        slot.x = x
        slot.y = y
        slot.el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`
      }
    }
    for (let i = n; i < this.pool.length; i++) {
      const s = this.pool[i]
      if (s.shown) {
        s.shown = false
        s.el.style.display = 'none'
      }
    }
  }

  private slot(i: number) {
    let s = this.pool[i]
    if (!s) {
      const el = document.createElement('div')
      el.className = 'wp-label'
      this.root.appendChild(el)
      s = { el, text: '', shown: true, x: NaN, y: NaN }
      this.pool[i] = s
    }
    return s
  }
}
