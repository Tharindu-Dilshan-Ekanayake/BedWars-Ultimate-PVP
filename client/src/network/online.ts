/**
 * "N playing now" in the pause menu: the server counts the players in its match rooms (GET /api/online).
 * Asked while not playing (the menu, the connect screen); nothing from a hidden tab, and a server that
 * does not answer just leaves the badge out.
 */
import { apiBase } from './api'

// the badge follows the rooms closely (the user asked for a live count): the server caches 5 s
const ASK_EVERY = 10_000
const TICK = 5000

export const startOnlineCount = (isPlaying: () => boolean, onCount: (n: number | null) => void) => {
  let asked = 0
  const tick = () => {
    if (document.visibilityState !== 'visible') return
    const now = Date.now()
    if (isPlaying()) {
      asked = 0
      return
    }
    if (now - asked < ASK_EVERY) return
    asked = now
    fetch(`${apiBase()}/api/online`)
      .then(r => (r.ok ? r.json() : null))
      .then(d => onCount(typeof d?.online === 'number' ? d.online : null))
      .catch(() => onCount(null))
  }
  tick()
  setInterval(tick, TICK)
}
