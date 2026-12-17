/**
 * The ONE place that knows which Boxity environment this build runs in.
 *
 * The platform tells the game: the SDK fills `Legion.SDK.environment()` from
 * `window.BLOXITY_ENV` (injected into pages Boxity serves) or from the portal
 * handshake when embedded. Nothing here looks at the hostname, referrer, a
 * build flag or a URL. When nothing was told, the game runs against prod.
 */
export type BloxityEnvName = 'prod' | 'stage' | 'local'

export type BloxityEnv = {
  env: BloxityEnvName
  apiUrl: string
  playUrl: string
  portalUrl: string
  staticUrl: string
}

const PROD: BloxityEnv = {
  env: 'prod',
  apiUrl: 'https://api.bloxity.io',
  playUrl: 'https://play.bloxity.io',
  portalUrl: 'https://bloxity.io',
  staticUrl: 'https://static.bloxity.io'
}

const trim = (s: unknown) =>
  typeof s === 'string' && s ? s.replace(/\/+$/, '') : ''

/** Normalise whatever the platform told us; null when it is incomplete. */
const fromTold = (told: unknown): BloxityEnv | null => {
  if (!told || typeof told !== 'object') return null
  const t = told as Record<string, unknown>
  const env = t.env
  if (env !== 'prod' && env !== 'stage' && env !== 'local') return null
  const apiUrl = trim(t.apiUrl)
  const playUrl = trim(t.playUrl)
  const portalUrl = trim(t.portalUrl)
  const staticUrl = trim(t.staticUrl) || PROD.staticUrl
  if (!apiUrl || !playUrl || !portalUrl) return null
  return { env, apiUrl, playUrl, portalUrl, staticUrl }
}

/**
 * Current environment. Prefers the SDK (it also knows the embedded
 * handshake); before the SDK has loaded it reads window.BLOXITY_ENV;
 * falls back to prod.
 */
export const getBloxityEnv = (): BloxityEnv => {
  const sdk = window.Legion?.SDK
  if (sdk && typeof sdk.environment === 'function') {
    try {
      const e = fromTold(sdk.environment())
      if (e) return e
    } catch {
      /* fall through */
    }
  }
  return fromTold(window.BLOXITY_ENV) ?? PROD
}

/** Fires when the embedded handshake tells the environment after init. */
export const onBloxityEnvChanged = (cb: (env: BloxityEnv) => void) => {
  const sdk = window.Legion?.SDK
  if (!sdk || typeof sdk.onEnvironmentChanged !== 'function') return () => {}
  return sdk.onEnvironmentChanged(() => cb(getBloxityEnv()))
}

/** `{staticUrl}/avatars` - base of every avatar asset. */
export const avatarCdn = () => `${getBloxityEnv().staticUrl}/avatars`
