/**
 * Waypoints (mod-style): named, coloured markers a player keeps per world.
 * Shared by the browser (minimap, world map, labels, single player saves)
 * and the server (validates and saves them with the player's progress).
 */
import { HEIGHT } from './constants.ts'

export type Waypoint = {
  name: string
  x: number
  y: number
  z: number
  /** index into WAYPOINT_COLORS */
  color: number
  visible: boolean
  /** the automatic "last death" waypoint (replaced on every death) */
  death?: boolean
}

export const MAX_WAYPOINTS = 32
export const MAX_WAYPOINT_NAME = 24
export const WAYPOINT_COLORS = ['#ff5555', '#55dd55', '#5599ff', '#ffdd44', '#ff66dd', '#44dddd', '#ff9933', '#ffffff']
/** the death waypoint's colour */
export const DEATH_COLOR = 0

const LIMIT = 30_000_000

/** a display-safe name: no control characters or markup, at most 24 characters */
export const cleanName = (v: unknown, fallback = 'Waypoint') => {
  const s = typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, MAX_WAYPOINT_NAME) : ''
  return s || fallback
}

const num = (v: unknown, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : null)

/** validate a list from a save or a message (invalid entries are dropped) */
export const cleanWaypoints = (v: unknown): Waypoint[] => {
  if (!Array.isArray(v)) return []
  const out: Waypoint[] = []
  let deaths = 0
  for (const w of v) {
    if (out.length >= MAX_WAYPOINTS) break
    if (!w || typeof w !== 'object') continue
    const o = w as Record<string, unknown>
    const x = num(o.x, -LIMIT, LIMIT)
    const y = num(o.y, 0, HEIGHT)
    const z = num(o.z, -LIMIT, LIMIT)
    if (x === null || y === null || z === null) continue
    const death = o.death === true
    if (death && deaths++ > 0) continue
    const color = num(o.color, 0, WAYPOINT_COLORS.length - 1) ?? 0
    out.push({ name: cleanName(o.name), x, y, z, color, visible: o.visible !== false, ...(death ? { death: true } : {}) })
  }
  return out
}
