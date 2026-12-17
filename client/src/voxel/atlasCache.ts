/**
 * The painted block atlas kept on the device (IndexedDB), so a returning player skips painting it:
 * about a quarter second on a fast computer and over a second on a slow phone, every launch. The key
 * is this build's id (vite.config.ts) and the tile count: a new version paints once and replaces the
 * old copy. Raw pixels (512 x 512 x 4 = 1 MB), exactly what the canvas holds, so a cached atlas and a
 * painted one are the same pixels. Anything that fails (private mode, a full disk, an old browser) just
 * means painting as before. Not used by `vite` dev (the textures change while it runs).
 */
const DB = 'minebuild-cache'
const STORE = 'atlas'
export const atlasCacheOn = !import.meta.env.DEV && typeof indexedDB !== 'undefined' && typeof __BUILD__ === 'string'

const open = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open(DB, 1)
    r.onupgradeneeded = () => r.result.createObjectStore(STORE)
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
    r.onblocked = () => reject(new Error('blocked'))
  })

const keyOf = (tiles: number) => `${__BUILD__}:${tiles}`

/** the saved pixels of this build, or null */
export const loadAtlasCache = async (tiles: number, bytes: number): Promise<ImageDataArray | null> => {
  if (!atlasCacheOn) return null
  try {
    const db = await open()
    const got = await new Promise<unknown>((resolve, reject) => {
      const q = db.transaction(STORE).objectStore(STORE).get(keyOf(tiles))
      q.onsuccess = () => resolve(q.result)
      q.onerror = () => reject(q.error)
    })
    db.close()
    return got instanceof ArrayBuffer && got.byteLength === bytes ? new Uint8ClampedArray(got) as ImageDataArray : null
  } catch {
    return null
  }
}

/** keeps these pixels for the next launch (the other builds' copies are dropped) */
export const saveAtlasCache = async (tiles: number, pixels: Uint8ClampedArray): Promise<void> => {
  if (!atlasCacheOn) return
  try {
    const db = await open()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite')
      const store = tx.objectStore(STORE)
      store.clear()
      store.put(pixels.buffer.slice(pixels.byteOffset, pixels.byteOffset + pixels.byteLength), keyOf(tiles))
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error)
    })
    db.close()
  } catch {
    /* not kept: painted again next time */
  }
}
