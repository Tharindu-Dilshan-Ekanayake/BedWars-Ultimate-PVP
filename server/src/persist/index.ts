/**
 * One store per server process: MongoDB when MONGODB_URI is set (Boxity
 * hosting provides it), otherwise files for local development.
 */
import { FileStore } from './fileStore.ts'
import type { Store } from './types.ts'

let storePromise: Promise<Store> | null = null

export const getStore = () => {
  if (!storePromise) {
    storePromise = (async () => {
      const uri = process.env.MONGODB_URI
      if (uri) {
        const { MongoStore } = await import('./mongoStore.ts')
        const store = await MongoStore.connect(uri, process.env.MONGODB_DB)
        console.log('[persist] MongoDB store connected')
        return store
      }
      const store = new FileStore()
      await store.migrateLegacyWorlds()
      console.log(`[persist] file store at ${store.dir} (set MONGODB_URI for production)`)
      return store
    })()
    storePromise.catch(e => {
      console.error('[persist] store unavailable, worlds will not be saved:', (e as Error).message)
      storePromise = null
    })
  }
  return storePromise
}

export type { Store, WorldRecord, PlayerRecord, ChunkEdits, ChestRecord, WorldSummary, PlayerWorldEntry, PlayerWorldPatch, QueueEntry, AccountSaveMeta, AccountSaveItem, AccountSave } from './types.ts'
export { WORLD_ID_RE, worldIdOf, newInviteCode, INVITE_ALPHABET, worldModeOf, worldDifficultyOf, SAVE_ID_RE, SAVE_TOKEN_RE, FRIEND_CODE_RE } from './types.ts'
/** the default world (plain Multiplayer joins it; new worlds never get its id) */
export const DEFAULT_WORLD = 'W01'
