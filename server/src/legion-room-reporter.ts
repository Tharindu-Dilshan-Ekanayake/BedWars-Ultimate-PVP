/**
 * Boxity "Open Rooms": every 2 s this pod tells Boxity's matchmaker its live rooms (players and seats), and the
 * game's page lists them, each with a Join button (it opens the game with ?roomId=, network/index.ts).
 *
 * Only on a Legion deployment, which injects MATCHMAKER_REPORT_URL, BLOXITY_REPORT_TOKEN and BLOXITY_GAME_ID;
 * anywhere else (local, a load test) it does nothing. Only this pod's rooms are sent: the lobbies and the
 * match rooms still waiting for players; a match running makes its room private, counted in `players` but
 * never listed. A failed report is ignored: the next one, 2 s later, says it all again.
 */
import { matchMaker } from 'colyseus'

const EVERY_MS = 2000
const TIMEOUT_MS = 4000

export const installRoomReporter = () => {
  const base = (process.env.MATCHMAKER_REPORT_URL || '').trim().replace(/\/+$/, '')
  const token = process.env.BLOXITY_REPORT_TOKEN || ''
  const gameId = process.env.BLOXITY_GAME_ID || ''
  if (!base || !token || !gameId) return
  const podName = process.env.POD_NAME || process.env.HOSTNAME || ''
  const url = `${base}/${encodeURIComponent(gameId)}/rooms`
  let busy = false
  const report = async () => {
    if (busy) return
    busy = true
    try {
      const mine = await matchMaker.query({ processId: matchMaker.processId })
      let players = 0
      const rooms: unknown[] = []
      for (const r of mine) {
        players += r.clients
        const metadata = (r.metadata ?? {}) as Record<string, unknown>
        if (r.private || r.unlisted || metadata.private) continue
        rooms.push({
          colyseusRoomId: r.roomId,
          name: r.name,
          clients: r.clients,
          maxClients: r.maxClients,
          locked: !!r.locked,
          private: false,
          // (a listed room has not started: a lobby never does, a match room is still waiting for players)
          started: false,
          metadata
        })
      }
      await fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ podName, players, rooms }),
        signal: AbortSignal.timeout(TIMEOUT_MS)
      })
    } catch {
      /* the next report says it again */
    } finally {
      busy = false
    }
  }
  setInterval(() => void report(), EVERY_MS).unref()
  void report()
  console.log(`[bloxity] room reporter on (${podName || 'pod'})`)
}
