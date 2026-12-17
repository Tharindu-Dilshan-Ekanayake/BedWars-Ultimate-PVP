/**
 * Boxity environment for the server. Boxity hosting injects these variables
 * on every deploy; the prod values are used only when a variable is missing.
 * Every Boxity URL the server uses is built from here - nowhere else.
 */
const trim = (v: string | undefined, fallback: string) =>
  v && v.trim() ? v.trim().replace(/\/+$/, '') : fallback

export const BLOXITY_ENV = (process.env.BLOXITY_ENV || 'prod') as
  | 'prod'
  | 'stage'
  | 'local'
export const BLOXITY_API_URL = trim(
  process.env.BLOXITY_API_URL,
  'https://api.bloxity.io'
)
export const BLOXITY_MATCHMAKER_URL = trim(
  process.env.BLOXITY_MATCHMAKER_URL,
  'https://play.bloxity.io'
)
export const BLOXITY_PORTAL_URL = trim(
  process.env.BLOXITY_PORTAL_URL,
  'https://bloxity.io'
)
export const BLOXITY_STATIC_URL = trim(
  process.env.BLOXITY_STATIC_URL,
  'https://static.bloxity.io'
)

/** Slug this game is registered under on bloxity.io (keep in sync with the client). */
export const BLOXITY_GAME_SLUG = process.env.BLOXITY_GAME_SLUG || process.env.BLOXITY_GAME_ID || 'build-a-fort'

/** Shared secret Boxity sends in x-legion-webhook-secret (optional). */
export const BLOXITY_WEBHOOK_SECRET = process.env.BLOXITY_WEBHOOK_SECRET || ''
