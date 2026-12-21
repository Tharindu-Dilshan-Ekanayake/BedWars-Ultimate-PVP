/**
 * The match types (the user, 2026-12-17): the game opens in the lobby (sim/lobby.ts), and a portal there
 * picks one. Every type plays the same map with four teams (sim/bedwars.ts); only the team size, and so
 * the seats, differ. Each type is its own kind of room (server/src/index.ts), so the matchmaker's
 * joinOrCreate fills a room of that type waiting for players, or opens a new one.
 *
 * Shared by the server (rooms, the lobby's signs) and the browser (the portals, ?mode=).
 */

export type ModeId = 'solo' | 'doubles' | 'threes' | 'fours'
export type ModeDef = {
  id: ModeId
  /** the name on its portal and in the match's screens */
  name: string
  /** players per team, and the seats of its room (4 teams) */
  team: number
  seats: number
  /** the room's name on the server (Doubles keeps 'bedwars', the name it had when it was the only one) */
  room: string
  /** its portal's colour (a team's) */
  css: string
  /** a line about it under the lobby menu's cards */
  desc: string
}

export const MODES: readonly ModeDef[] = [
  { id: 'solo', name: 'Solo', team: 1, seats: 4, room: 'bedwars_solo', css: '#ff5a5a', desc: 'Every player for themselves: four islands, four beds, one left standing.' },
  { id: 'doubles', name: 'Doubles', team: 2, seats: 8, room: 'bedwars', css: '#5a8cff', desc: 'Teams of two on sky islands: guard your bed, break the others, be the last team alive.' },
  { id: 'threes', name: '3v3v3v3', team: 3, seats: 12, room: 'bedwars_threes', css: '#5ae05a', desc: 'Teams of three: one builds the defence, one gathers, one rushes the enemy beds.' },
  { id: 'fours', name: '4v4v4v4', team: 4, seats: 16, room: 'bedwars_fours', css: '#ffd23c', desc: 'Full teams of four: the biggest fights on the islands, sixteen players in all.' }
]
export const modeById = (id: unknown): ModeDef | undefined => MODES.find(m => m.id === id)

/**
 * Every room's id is a short code players can read out to each other (the pause menu shows it; the
 * lobby menu's Join takes it): ROOM_CODE_LEN characters from ROOM_CODE_CHARS (no 0/O or 1/I to mix up).
 */
export const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export const ROOM_CODE_LEN = 5
/** what a player typed as a code: upper case, only the code's characters; '' when it cannot be one */
export const cleanRoomCode = (s: unknown) => {
  const c = String(s ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
  return c.length === ROOM_CODE_LEN && [...c].every(ch => ROOM_CODE_CHARS.includes(ch)) ? c : ''
}

/** the lobby's room name, and how many it seats (a full one: joinOrCreate opens another) */
export const LOBBY_ROOM = 'lobby'
export const LOBBY_SEATS = 32

