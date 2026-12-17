/**
 * "N playing now" on the title screen. Multiplayer players are counted by the server from its rooms;
 * a single player world tells the server once a minute with a random id made for this visit (not an
 * account, not stored on the computer). The title asks for the total. Nothing is sent from a hidden
 * tab, and a server that does not answer just leaves the badge out.
 */
import { apiBase } from './api'

const PING_EVERY = 45_000
// the badge follows the world closely (the user asked for a live count): the server caches 5 s
const ASK_EVERY = 10_000
const TICK = 5000

const makeId = () => {
  const c = globalThis.crypto
  if (c?.randomUUID) return c.randomUUID()
  let s = ''
  for (let i = 0; i < 24; i++) s += Math.floor(Math.random() * 36).toString(36)
  return s
}
/** this visit's id (a new one on every page load) */
const visitId = makeId()

export const startOnlineCount = (isPlaying: () => boolean, isSinglePlayer: () => boolean, onCount: (n: number | null) => void) => {
  let pinged = 0
  let asked = 0
  const tick = () => {
    if (document.visibilityState !== 'visible') return
    const now = Date.now()
    if (isPlaying()) {
      asked = 0
      // multiplayer: the server counts the room's players itself
      if (isSinglePlayer() && now - pinged >= PING_EVERY) {
        pinged = now
        fetch(`${apiBase()}/api/online/ping`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: visitId, sp: true }), keepalive: true }).catch(() => {})
      }
    } else {
      // not in a world: the next ping is at once when they enter one
      pinged = 0
      if (now - asked >= ASK_EVERY) {
        asked = now
        fetch(`${apiBase()}/api/online`)
          .then(r => (r.ok ? r.json() : null))
          .then(d => onCount(typeof d?.online === 'number' ? d.online : null))
          .catch(() => onCount(null))
      }
    }
  }
  tick()
  setInterval(tick, TICK)
}
