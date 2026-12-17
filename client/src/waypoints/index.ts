/**
 * The player's waypoints in the current world. Listeners hear whether a
 * change came from the player (multiplayer sends those to the server) or
 * from a save / the server (nothing to send back).
 */
import {
  cleanName,
  cleanWaypoints,
  DEATH_COLOR,
  MAX_WAYPOINTS,
  WAYPOINT_COLORS,
  type Waypoint
} from '../../../server/src/sim/waypoints.ts'

export type { Waypoint }
export { WAYPOINT_COLORS }

export default class Waypoints {
  list: Waypoint[] = []
  private listeners = new Set<(byPlayer: boolean) => void>()

  onChange(cb: (byPlayer: boolean) => void) {
    this.listeners.add(cb)
  }

  private emit(byPlayer: boolean) {
    for (const cb of this.listeners) cb(byPlayer)
  }

  /** replace the list (a save, the server's welcome, another world) */
  set(v: unknown) {
    this.list = cleanWaypoints(v)
    this.emit(false)
  }

  /** a new waypoint; false when the list is full */
  add(name: string, x: number, y: number, z: number) {
    if (this.list.length >= MAX_WAYPOINTS) return false
    const own = this.list.filter(w => !w.death).length
    const color = (own + 1) % WAYPOINT_COLORS.length || 1
    this.list.push({ name: cleanName(name, `Waypoint ${own + 1}`), x: Math.round(x), y: Math.round(y), z: Math.round(z), color, visible: true })
    this.emit(true)
    return true
  }

  remove(i: number) {
    if (!this.list[i]) return
    this.list.splice(i, 1)
    this.emit(true)
  }

  toggle(i: number) {
    const w = this.list[i]
    if (!w) return
    w.visible = !w.visible
    this.emit(true)
  }

  recolor(i: number) {
    const w = this.list[i]
    if (!w) return
    w.color = (w.color + 1) % WAYPOINT_COLORS.length
    this.emit(true)
  }

  /** the automatic "Death" waypoint (one, replaced every death) */
  setDeath(x: number, y: number, z: number) {
    this.list = this.list.filter(w => !w.death)
    if (this.list.length >= MAX_WAYPOINTS) this.list.shift()
    this.list.push({ name: 'Death', x: Math.round(x), y: Math.round(y), z: Math.round(z), color: DEATH_COLOR, visible: true, death: true })
    this.emit(true)
  }
}
