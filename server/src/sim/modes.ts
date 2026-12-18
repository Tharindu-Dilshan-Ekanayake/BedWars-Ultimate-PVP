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
}

export const MODES: readonly ModeDef[] = [
  { id: 'solo', name: 'Solo', team: 1, seats: 4, room: 'bedwars_solo', css: '#ff5a5a' },
  { id: 'doubles', name: 'Doubles', team: 2, seats: 8, room: 'bedwars', css: '#5a8cff' },
  { id: 'threes', name: '3v3v3v3', team: 3, seats: 12, room: 'bedwars_threes', css: '#5ae05a' },
  { id: 'fours', name: '4v4v4v4', team: 4, seats: 16, room: 'bedwars_fours', css: '#ffd23c' }
]
export const modeById = (id: unknown): ModeDef | undefined => MODES.find(m => m.id === id)

/** the lobby's room name, and how many it seats (a full one: joinOrCreate opens another) */
export const LOBBY_ROOM = 'lobby'
export const LOBBY_SEATS = 32

/**
 * Players a phone keeps in their real (dressed) avatar at the least: a Doubles room's others. In the
 * bigger rooms the nearest are dressed and the rest drawn simpler (network/remotePlayers.ts).
 */
export const AVATAR_SEATS = 8
