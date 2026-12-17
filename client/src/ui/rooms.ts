/**
 * Build Ground's ways in, remembered on this device: Play (a public room with others), the player's own
 * private room (Play Alone / With Friends: its code kept for each identity, a guest's and each account's
 * own), and a friend's room an invite link opened the game for.
 */
import { boxity } from '../bloxity'
import { parseWorldCode } from '../network/api'

const MY_ROOM_KEY = 'minebuild.myRoom'
const LAST_PLAY_KEY = 'minebuild.lastPlay'
const who = () => boxity.getUser()?._id ?? 'guest'
const read = (key: string) => {
  try {
    return localStorage.getItem(key) ?? ''
  } catch {
    return ''
  }
}
const save = (key: string, value: string) => {
  try {
    if (value) localStorage.setItem(key, value)
    else localStorage.removeItem(key)
  } catch {
    /* no storage: for this visit only */
  }
}

/** the player's own private room's code ("W05-7KQ"; '' : none kept here) */
export const myRoom = () => {
  const v = read(`${MY_ROOM_KEY}:${who()}`)
  return parseWorldCode(v)?.invite ? v : ''
}
export const setMyRoom = (code: string) => save(`${MY_ROOM_KEY}:${who()}`, code)

/** how the player came in last: the next load goes straight back the same way */
export type PlayKind = 'public' | 'mine'
export const lastPlay = (): PlayKind => (read(LAST_PLAY_KEY) === 'mine' ? 'mine' : 'public')
export const setLastPlay = (kind: PlayKind) => save(LAST_PLAY_KEY, kind)

/** the way in as the page starts is Quick Play's: no invite link, no Boxity Join button (?roomId=), and not the player's own room last */
export const publicWayIn = () => !linkedRoom() && !new URLSearchParams(location.search).get('roomId') && lastPlay() === 'public'

/** the room an invite link opened the game for (?join=W05-7KQ, or ?ref= from Boxity's link); null none */
export const linkedRoom = () => {
  const q = new URLSearchParams(location.search)
  for (const key of ['join', 'ref']) {
    const code = parseWorldCode(q.get(key) ?? '')
    if (code?.invite) return code
  }
  return null
}
