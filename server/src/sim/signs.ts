/**
 * What is written on signs (decoration, 2026-12): up to SIGN_LINES short lines per sign, keyed by the
 * sign's "x,y,z". Shared by the server (multiplayer: saved with the world record, sent to everyone in
 * the room state as one string per sign) and the browser (single player saves). The text is cleaned
 * like chat (no invisible formatting, no line breaks inside a line) and cut to SIGN_LINE_MAX characters.
 */

export const SIGN_LINES = 4

/** the sign's lines as one string ('\n' between them) for the room state, and back */
export const packSign = (lines: string[]) => lines.join('\n')
export const unpackSign = (s: string) => {
  const l = s.split('\n').slice(0, SIGN_LINES)
  while (l.length < SIGN_LINES) l.push('')
  return l
}
