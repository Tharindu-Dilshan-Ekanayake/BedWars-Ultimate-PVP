/**
 * World chat (T in game): players in the same world talk. The server cleans every message and
 * passes it to everyone in the room; nothing is stored. Shared by the client (the input's limit).
 */

/** longest message, in characters */
export const CHAT_MAX = 120
/** a burst of this many messages ... */
export const CHAT_BURST = 4
/** ... then one more every this many ms */
export const CHAT_REFILL_MS = 1500

/** a message as the server passes it on */
export type ChatLine = {
  /** the sender's session ('' = the server itself) */
  from: string
  name: string
  text: string
  /** BedWars: the name in the sender's team colour; team: only their team was told (a line begun with !) */
  c?: string
  team?: boolean
}

/**
 * The text as it may be shown: a string, invisible formatting characters (bidi overrides, zero-width
 * spaces) removed, line breaks and tabs made spaces, runs of spaces made one, at most CHAT_MAX
 * characters. '' when nothing is left.
 */
export const cleanChat = (text: unknown): string => {
  if (typeof text !== 'string') return ''
  const t = text
    .slice(0, CHAT_MAX * 4)
    // invisible formatting goes; the zero-width joiner stays (emoji sequences)
    .replace(/(?!‍)\p{Cf}/gu, '')
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return [...t].slice(0, CHAT_MAX).join('')
}

/** a sender's allowance: CHAT_BURST messages, refilled one per CHAT_REFILL_MS */
export class ChatLimiter {
  private buckets = new Map<string, { tokens: number; at: number }>()

  /** may this sender talk now (uses one message when it may) */
  take(who: string, now = Date.now()): boolean {
    const b = this.buckets.get(who) ?? { tokens: CHAT_BURST, at: now }
    b.tokens = Math.min(CHAT_BURST, b.tokens + (now - b.at) / CHAT_REFILL_MS)
    b.at = now
    this.buckets.set(who, b)
    if (b.tokens < 1) return false
    b.tokens -= 1
    return true
  }

  forget(who: string) {
    this.buckets.delete(who)
  }
}
