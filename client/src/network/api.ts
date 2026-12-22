/**
 * Where the game server is. Boxity: <id>.host.bloxity.io is for HTTP API calls only (the "N playing now"
 * count, the live events); the game socket always goes through the matchmaker (network/index.ts).
 * Locally: the dev server (port 2567, or ?server=).
 */
import { HOSTING_ID } from '../bloxity'

/**
 * Local dev server (no Boxity hosting id configured): the Colyseus server
 * on the page's host, port 2567. Never a <id>.host.bloxity.io address.
 */
export const localServerUrl = () => {
  // dev only: ?server=ws://host:port points the client at another local server
  const override = import.meta.env.DEV ? new URLSearchParams(location.search).get('server') : null
  if (override && /^wss?:\/\//.test(override)) return override
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.hostname}:2567`
}

/** base URL of the game server's HTTP API */
export const apiBase = () => (HOSTING_ID ? `https://${HOSTING_ID}.host.bloxity.io` : localServerUrl().replace(/^ws/, 'http'))
