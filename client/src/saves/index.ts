/**
 * Single player worlds saved on this device.
 *
 * - IndexedDB ("mc-saves"): `meta` (name, dates, play time, thumbnail) for the
 *   world list and `data` (the world itself) per world id. Edits are packed
 *   (3 bytes each), so even big worlds stay small.
 * - Falls back to localStorage when IndexedDB is unavailable (private mode,
 *   blocked storage); every access is wrapped so a failure never breaks play.
 * - The one save of older versions ("mc-world-v2") is imported once as "My World".
 * - Worlds are personal: each belongs to a scope, the Bloxity account ("user:<userId>") or
 *   "guest" for players who are not signed in. An account's worlds show only to that account;
 *   guest worlds show to everyone on the device (a world made before signing in, or in the
 *   moment before the portal says who is playing, must never go missing). Played signed in,
 *   a guest world becomes the account's (ui saveGame).
 * - An account's worlds are kept in the account too (saves/cloud.ts), so every device signed in to
 *   it has them; this file is the device's own copy, which always works with no internet.
 * - Backups: a world as one file (exportWorld / importWorld), to keep or to move to another device.
 */
import { VoxelWorld } from '../../../server/src/sim/voxel.ts'
import { BACKUP_MAX, cleanWorldName, decodeBackup, encodeBackup, fromBase64, newWorldId, toBase64, type Spot, type WorldInfo, type WorldMeta, type WorldSave } from './format'

// the world's types and the backup format live in format.ts (the account worker uses them too)
export { cleanWorldName, difficultyOfWorld, modeName, modeOf, newWorldId, type GameMode, type Spot, type WorldInfo, type WorldMeta, type WorldSave } from './format'

const DB_NAME = 'mc-saves'
const LEGACY_KEY = 'mc-world-v2'
const LS_INDEX = 'mc-worlds-index'
const LS_WORLD = 'mc-world-data-'

const request = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
const done = (t: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    t.oncomplete = () => resolve()
    t.onerror = () => reject(t.error)
    t.onabort = () => reject(t.error)
  })

export const GUEST_SCOPE = 'guest'
/** the scope of a Bloxity user id (null = not signed in) */
export const scopeOf = (userId: string | null | undefined) => (userId ? `user:${userId}` : GUEST_SCOPE)
/** a world this scope may see and play: its own, and the device's guest worlds */
const seenBy = (m: WorldMeta, scope: string) => m.owner === scope || m.owner === GUEST_SCOPE

/** a world (saved, or the one being played) as a backup file */
export const backupBlob = (meta: WorldInfo, save: WorldSave) => new Blob([encodeBackup(meta, save)], { type: 'application/json' })

/** the file name of a world's backup ("My World" -> My-World.minebuild.json) */
export const backupFileName = (name: string) => `${name.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'world'}.minebuild.json`

/** hand a file to the browser as a download */
export const downloadFile = (blob: Blob, fileName: string) => {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/** a seed from what the player typed: empty = random, a seed (0..1) as is, anything else hashed */
export const seedFrom = (text: string) => {
  const t = text.trim()
  if (!t) return Math.random()
  const n = Number(t)
  if (Number.isFinite(n) && n > 0 && n < 1) return n
  let h = 2166136261
  for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 16777619)
  return ((h >>> 0) % 1e9) / 1e9 + 1e-9
}

export default class Saves {
  private db: Promise<IDBDatabase | null> = this.open()
  private migrated: Promise<void> | null = null

  private open(): Promise<IDBDatabase | null> {
    return new Promise(resolve => {
      try {
        const r = indexedDB.open(DB_NAME, 1)
        r.onupgradeneeded = () => {
          r.result.createObjectStore('meta', { keyPath: 'id' })
          r.result.createObjectStore('data')
        }
        r.onsuccess = () => resolve(r.result)
        r.onerror = () => resolve(null)
        r.onblocked = () => resolve(null)
      } catch {
        resolve(null)
      }
    })
  }

  private async allMeta(): Promise<WorldMeta[]> {
    const db = await this.db
    try {
      if (db) return await request(db.transaction('meta').objectStore('meta').getAll() as IDBRequest<WorldMeta[]>)
      return JSON.parse(localStorage.getItem(LS_INDEX) || '[]') as WorldMeta[]
    } catch (e) {
      console.warn('[saves] could not list worlds', e)
      return []
    }
  }

  /** a world's list entry on this device (null: none here, or it cannot be read) */
  async entry(id: string): Promise<WorldMeta | null> {
    const db = await this.db
    try {
      if (db) return ((await request(db.transaction('meta').objectStore('meta').get(id))) as WorldMeta) ?? null
      return (JSON.parse(localStorage.getItem(LS_INDEX) || '[]') as WorldMeta[]).find(m => m.id === id) ?? null
    } catch {
      return null
    }
  }

  private async putMeta(meta: WorldMeta) {
    const db = await this.db
    try {
      if (db) {
        const t = db.transaction('meta', 'readwrite')
        t.objectStore('meta').put(meta)
        await done(t)
      } else {
        const index = (JSON.parse(localStorage.getItem(LS_INDEX) || '[]') as WorldMeta[]).filter(m => m.id !== meta.id)
        index.push(meta)
        localStorage.setItem(LS_INDEX, JSON.stringify(index))
      }
      return true
    } catch (e) {
      console.warn('[saves] could not update the world list', e)
      return false
    }
  }

  /** the worlds this scope sees (its own and the device's guest worlds), most recently played first */
  async list(scope: string): Promise<WorldMeta[]> {
    await (this.migrated ??= this.migrateLegacy(scope))
    const all = await this.allMeta()
    // worlds saved before worlds were personal belong to whoever opens the list first on this device
    for (const m of all) {
      if (m.owner) continue
      m.owner = scope
      await this.putMeta(m)
    }
    return all.filter(m => seenBy(m, scope)).sort((a, b) => b.lastPlayed - a.lastPlayed)
  }

  /** how many worlds on this device belong to other accounts (the list says so: sign in to see them) */
  async othersCount(scope: string) {
    return (await this.allMeta()).filter(m => m.owner && !seenBy(m, scope)).length
  }

  /** a world this scope may play (null when it is another account's or cannot be read) */
  async load(id: string, scope: string): Promise<WorldSave | null> {
    const meta = await this.entry(id)
    if (!meta || !seenBy(meta, scope)) return null
    const db = await this.db
    try {
      if (db) return ((await request(db.transaction('data').objectStore('data').get(id))) as WorldSave) ?? null
      const raw = localStorage.getItem(LS_WORLD + id)
      if (!raw) return null
      const d = JSON.parse(raw) as WorldSave & { edits: string }
      return { ...d, edits: fromBase64(d.edits) }
    } catch (e) {
      console.warn('[saves] could not load the world', e)
      return null
    }
  }

  /** write a world (list entry and data together); false when it failed (storage full / blocked) */
  async put(meta: WorldMeta, save: WorldSave): Promise<boolean> {
    const db = await this.db
    try {
      if (db) {
        const t = db.transaction(['meta', 'data'], 'readwrite')
        t.objectStore('meta').put(meta)
        t.objectStore('data').put(save, meta.id)
        // committed now, not when the page gets back to it (it may be closing)
        t.commit?.()
        await done(t)
      } else {
        localStorage.setItem(LS_WORLD + meta.id, JSON.stringify({ ...save, edits: toBase64(save.edits) }))
        const index = (JSON.parse(localStorage.getItem(LS_INDEX) || '[]') as WorldMeta[]).filter(m => m.id !== meta.id)
        index.push(meta)
        localStorage.setItem(LS_INDEX, JSON.stringify(index))
      }
      return true
    } catch (e) {
      console.warn('[saves] could not save the world', e)
      return false
    }
  }

  /** a new name for a world this scope sees; the updated entry (null when it is not theirs) */
  async rename(id: string, name: string, scope: string): Promise<WorldMeta | null> {
    const meta = await this.entry(id)
    if (!meta || !seenBy(meta, scope)) return null
    meta.name = cleanWorldName(name, meta.name)
    return (await this.putMeta(meta)) ? meta : null
  }

  /** the account copy a world now matches (saves/cloud.ts, after an upload or a download); false: it is gone */
  async markSynced(id: string, cloudAt: number, syncedPlay: number) {
    const meta = await this.entry(id)
    if (!meta) return false
    meta.cloudAt = cloudAt
    meta.syncedPlay = syncedPlay
    return this.putMeta(meta)
  }

  async remove(id: string, scope: string) {
    const meta = await this.entry(id)
    if (!meta || !seenBy(meta, scope)) return
    const db = await this.db
    try {
      if (db) {
        const t = db.transaction(['meta', 'data'], 'readwrite')
        t.objectStore('meta').delete(id)
        t.objectStore('data').delete(id)
        await done(t)
      } else {
        localStorage.removeItem(LS_WORLD + id)
        const index = (JSON.parse(localStorage.getItem(LS_INDEX) || '[]') as WorldMeta[]).filter(m => m.id !== id)
        localStorage.setItem(LS_INDEX, JSON.stringify(index))
      }
    } catch (e) {
      console.warn('[saves] could not delete the world', e)
    }
  }

  /** a saved world as a backup file (null when this scope may not see it or it cannot be read) */
  async exportWorld(id: string, scope: string): Promise<Blob | null> {
    const meta = await this.entry(id)
    const save = meta && (await this.load(id, scope))
    if (!meta || !save || !(save.edits instanceof Uint8Array)) return null
    return backupBlob(meta, save)
  }

  /** a backup file back as a new world of this scope: its list entry, or null when the file is not a world */
  async importWorld(file: Blob, scope: string): Promise<WorldMeta | null> {
    if (file.size > BACKUP_MAX) return null
    let w: ReturnType<typeof decodeBackup> = null
    try {
      w = decodeBackup(await file.text())
    } catch {
      return null
    }
    if (!w) return null
    // a new world of this scope, at the top of the list
    const meta: WorldMeta = { id: newWorldId(), owner: scope, ...w.info, lastPlayed: Date.now() }
    return (await this.put(meta, w.save)) ? meta : null
  }

  private kept = false
  /** ask the browser to keep this device's worlds even when it runs short of space (once a session) */
  keep() {
    if (this.kept) return
    this.kept = true
    try {
      const s = navigator.storage
      if (s?.persist && s.persisted) void s.persisted().then(p => p || s.persist()).catch(() => undefined)
    } catch {
      // not offered here
    }
  }

  /** the single save of older versions becomes "My World" of this scope (removed only once it is safely stored) */
  private async migrateLegacy(scope: string) {
    let raw: string | null = null
    try {
      raw = localStorage.getItem(LEGACY_KEY)
    } catch {
      return
    }
    if (!raw) return
    try {
      const d = JSON.parse(raw) as { v?: number; seed?: number; edits?: [string, number][] } & Record<string, unknown>
      if (d.v !== 2 || typeof d.seed !== 'number') return
      const w = new VoxelWorld(d.seed)
      w.loadEdits(Array.isArray(d.edits) ? d.edits : [])
      const now = Date.now()
      const meta: WorldMeta = { id: newWorldId(), owner: scope, name: 'My World', mode: 'survival', seed: d.seed, created: now, lastPlayed: now, playTime: 0, thumb: '' }
      const save: WorldSave = {
        v: 3,
        seed: d.seed,
        edits: w.packAllEdits(),
        pos: d.pos as Spot,
        spawn: d.spawn as Spot,
        inventory: d.inventory,
        survival: d.survival,
        time: Number(d.time) || 0,
        furnaces: d.furnaces ?? [],
        chests: d.chests ?? [],
        waypoints: d.waypoints ?? []
      }
      if (await this.put(meta, save)) localStorage.removeItem(LEGACY_KEY)
    } catch (e) {
      console.warn('[saves] could not import the old save', e)
    }
  }
}
