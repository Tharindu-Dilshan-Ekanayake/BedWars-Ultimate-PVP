/**
 * What is written on signs (decoration, 2026-12): up to SIGN_LINES short lines per sign, keyed by the
 * sign's "x,y,z". Shared by the server (multiplayer: saved with the world record, sent to everyone in
 * the room state as one string per sign) and the browser (single player saves). The text is cleaned
 * like chat (no invisible formatting, no line breaks inside a line) and cut to SIGN_LINE_MAX characters.
 */
import { cleanChat } from './chat.ts'

export const SIGN_LINES = 4
export const SIGN_LINE_MAX = 16

/** the lines as they may be shown, or null when it is not a list of strings */
export const cleanSign = (lines: unknown): string[] | null => {
  if (!Array.isArray(lines)) return null
  const out: string[] = []
  for (let i = 0; i < SIGN_LINES; i++) {
    const l = lines[i]
    if (l !== undefined && typeof l !== 'string') return null
    out.push([...cleanChat(l ?? '')].slice(0, SIGN_LINE_MAX).join(''))
  }
  return out
}

/** the sign's lines as one string ('\n' between them) for the room state, and back */
export const packSign = (lines: string[]) => lines.join('\n')
export const unpackSign = (s: string) => {
  const l = s.split('\n').slice(0, SIGN_LINES)
  while (l.length < SIGN_LINES) l.push('')
  return l
}

export class SignStore {
  signs = new Map<string, string[]>()
  /** a sign's text changed, or it went (lines null) */
  onChange: ((key: string, lines: string[] | null) => void) | null = null

  get(key: string) {
    return this.signs.get(key) ?? null
  }

  /** write the (already cleaned) lines; all empty = nothing written */
  set(key: string, lines: string[]) {
    if (lines.every(l => !l)) {
      this.remove(key)
      return
    }
    this.signs.set(key, lines)
    this.onChange?.(key, lines)
  }

  remove(key: string) {
    if (!this.signs.delete(key)) return
    this.onChange?.(key, null)
  }

  load(entries: unknown) {
    this.signs.clear()
    if (!Array.isArray(entries)) return
    for (const e of entries) {
      if (!Array.isArray(e) || typeof e[0] !== 'string' || !/^-?\d+,-?\d+,-?\d+$/.test(e[0])) continue
      const lines = cleanSign(e[1])
      if (lines && lines.some(Boolean)) this.signs.set(e[0], lines)
    }
  }

  toJSON(): [string, string[]][] {
    return [...this.signs]
  }
}
