/**
 * Boxity "Open Rooms": every 2 s this pod tells Boxity's matchmaker its live rooms (players and seats), and the
 * game's page lists them, each with a Join button (it opens the game with ?roomId=, network/index.ts).
 *
 * Only on a Legion deployment, which injects MATCHMAKER_REPORT_URL, BLOXITY_REPORT_TOKEN and BLOXITY_GAME_ID;
 * anywhere else (local, a load test) it does nothing. Only this pod's rooms are sent, and every one of them
 * (the user, 2026-12-21): the lobbies, the match rooms waiting for players, the matches running (`started`:
 * joining one watches it) and the private rooms (a lock in the name, `metadata.pin`: joining asks for the
 * PIN, which never leaves the room). A full room is `locked`. A failed report is ignored: the next one, 2 s
 * later, says it all again.
 */
import { matchMaker } from 'colyseus'

const EVERY_MS = 2000
const TIMEOUT_MS = 4000

/** what Colyseus's matchmaker knows of a room (the fields used here) */
type RoomInfo = { roomId: string; name: string; clients: number; maxClients: number; locked?: boolean; unlisted?: boolean; metadata?: unknown }

/**
 * One room as Boxity's list shows it, or null when it is never listed (unlisted). `private` stays false:
 * a private room can be joined from the list too (with its PIN), and the flag might keep it off Boxity's
 * list and directory. Only the listing's own fields go out (WorldRoom's listingMeta: no PIN in it).
 */
export const roomListing = (r: RoomInfo) => {
  if (r.unlisted) return null
  const m = (r.metadata ?? {}) as Record<string, unknown>
  const metadata = {
    worldId: String(m.worldId ?? ''),
    publicName: String(m.publicName ?? 'Bed Battles'),
    online: Number(m.online) || 0,
    maxOnline: Number(m.maxOnline) || r.maxClients,
    mode: String(m.mode ?? ''),
    started: !!m.started,
    pin: !!m.pin,
    team: Number(m.team) || 0,
    teams: Number(m.teams) || 0
  }
  return {
    colyseusRoomId: r.roomId,
    name: r.name,
    clients: r.clients,
    maxClients: r.maxClients,
    locked: !!r.locked,
    private: false,
    started: metadata.started,
    metadata
  }
}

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
        const listed = roomListing(r)
        if (listed) rooms.push(listed)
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
