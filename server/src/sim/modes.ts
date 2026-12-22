/**
 * The match types (the user, 2026-12-17): the game opens in the lobby (sim/lobby.ts), and a portal there
 * picks one. Every type plays the same maps (sim/bedwars.ts) with four teams, or eight in Solo 8 and
 * Doubles 8 (the user, 2026-12-22: longer matches, more players); only the team size and the teams, and so
 * the seats, differ. Each type is its own kind of room (server/src/index.ts), so the matchmaker's
 * joinOrCreate fills a room of that type waiting for players, or opens a new one.
 *
 * Shared by the server (rooms, the lobby's signs) and the browser (the portals, ?mode=).
 */

export type ModeId = 'solo' | 'doubles' | 'threes' | 'fours' | 'solo8' | 'doubles8' | 'private'
export type ModeDef = {
  id: ModeId
  /** the name on its portal and in the match's screens */
  name: string
  /** players per team, teams (the map's layout: sim/bedwars.ts BwLayout), and the seats of its room */
  team: number
  teams: 4 | 8
  seats: number
  /** the room's name on the server (Doubles keeps 'bedwars', the name it had when it was the only one) */
  room: string
  /** its portal's colour (a team's) */
  css: string
  /** a line about it under the lobby menu's cards */
  desc: string
}

export const MODES: readonly ModeDef[] = [
  { id: 'solo', name: 'Solo', team: 1, teams: 4, seats: 4, room: 'bedwars_solo', css: '#ff5a5a', desc: 'Every player for themselves: four islands, four beds, one left standing.' },
  { id: 'doubles', name: 'Doubles', team: 2, teams: 4, seats: 8, room: 'bedwars', css: '#5a8cff', desc: 'Teams of two on sky islands: guard your bed, break the others, be the last team alive.' },
  { id: 'threes', name: '3v3v3v3', team: 3, teams: 4, seats: 12, room: 'bedwars_threes', css: '#5ae05a', desc: 'Teams of three: one builds the defence, one gathers, one rushes the enemy beds.' },
  { id: 'fours', name: '4v4v4v4', team: 4, teams: 4, seats: 16, room: 'bedwars_fours', css: '#ffd23c', desc: 'Full teams of four: the biggest fights on the islands, sixteen players in all.' },
  { id: 'solo8', name: 'Solo 8', team: 1, teams: 8, seats: 8, room: 'bedwars_solo8', css: '#5ee0ff', desc: 'Eight players, eight islands round a bigger middle: every bed for itself, a longer fight.' },
  { id: 'doubles8', name: 'Doubles 8', team: 2, teams: 8, seats: 16, room: 'bedwars_doubles8', css: '#ff9a3c', desc: 'Eight teams of two: sixteen players, two islands on every side, the longest matches.' }
]
export const modeById = (id: unknown): ModeDef | undefined => MODES.find(m => m.id === id)

/** the lobby room's count of players waiting for a match of type `id` (rooms/lobby.ts; the room state's counts) */
export const waitingKey = (id: ModeId) => `${id}_w`
/**
 * Quick Play (the user, 2026-12-22): the match type a player is put in without picking one. The type with
 * the most players waiting for a match (it starts soonest; a tie: one of them at random), else any type at
 * random. `waiting`: players waiting for each type (0 when unknown).
 */
export const quickMode = (waiting: (id: ModeId) => number, rand: () => number = Math.random): ModeDef => {
  let most = 0
  let n = 0
  let pick = MODES[Math.min(MODES.length - 1, Math.floor(rand() * MODES.length))]
  for (const m of MODES) {
    const w = waiting(m.id)
    if (w <= 0 || w < most) continue
    if (w > most) {
      most = w
      n = 0
    }
    // (each of the tied ones as likely: the n-th replaces the pick 1 in n times)
    if (rand() * ++n < 1) pick = m
  }
  return pick
}

/**
 * A private room (the user, 2026-12-21): a player makes one from the lobby menu and shares its code and
 * PIN. The host picks the match type (any public one, PRIVATE_TYPES: its team size and teams; it can change
 * while the room waits); anyone with the code and the PIN comes in, up to PRIVATE_SEATS, and the host starts
 * the match (more players than the teams hold make the teams bigger). Bots fill the teams at the start only
 * if the host turned them on. Boxity's Open Rooms lists it with a lock (server/src/legion-room-reporter.ts);
 * joining asks for the PIN.
 */
export const PRIVATE_ROOM = 'bedwars_private'
export const PRIVATE_SEATS = 16
export const PRIVATE_CSS = '#b78cff'
/** the types a private room offers: one for each public type, picked by its team size and teams */
export const PRIVATE_TYPES: readonly ModeDef[] = MODES
/**
 * The order the menus show the types in (indexes into MODES, whose own order stays: the lobby's portals and
 * saved picks use it): by team size, the four-island type before the eight-island one. Solo, Solo 8, Doubles,
 * Doubles 8, 3v3v3v3, 4v4v4v4 (the user, 2026-12-22)
 */
export const MENU_ORDER: readonly number[] = MODES.map((_, i) => i).sort((a, b) => MODES[a].team - MODES[b].team || MODES[a].teams - MODES[b].teams)
/** the public type of team size `team` with `teams` teams (undefined: none) */
export const typeOf = (team: unknown, teams: unknown): ModeDef | undefined => MODES.find(m => m.team === Number(team) && m.teams === Number(teams))
/** the private room's match type of team size `team` and `teams` teams (named after the public type) */
export const privateMode = (team: unknown, teams: unknown = 4): ModeDef => {
  const t = Math.min(4, Math.max(1, Math.round(Number(team)) || 2))
  const base = typeOf(t, Number(teams) === 8 ? 8 : 4) ?? typeOf(t, 4) ?? MODES[1]
  return {
    id: 'private',
    name: `Private ${base.name}`,
    team: base.team,
    teams: base.teams,
    seats: PRIVATE_SEATS,
    room: PRIVATE_ROOM,
    css: PRIVATE_CSS,
    desc: 'Your own room: pick the team size, share the code and PIN, start when your friends are in.'
  }
}
/** a private room's PIN: PIN_LEN digits; what a player typed as one ('' when it cannot be one) */
export const PIN_LEN = 4
export const cleanPin = (s: unknown) => {
  const c = String(s ?? '').replace(/\D/g, '')
  return c.length === PIN_LEN ? c : ''
}
/** the join errors a private room gives (the browser asks for the PIN again) */
export const PIN_NEEDED = 'PIN_NEEDED'
export const PIN_WRONG = 'PIN_WRONG'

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

