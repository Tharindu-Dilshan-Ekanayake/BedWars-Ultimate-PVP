/**
 * Chunked voxel store shared by the server and the browser.
 *
 * - Chunks are Uint16Array(CHUNK * CHUNK * HEIGHT), index = y<<8 | z<<4 | x.
 * - Player edits are an overlay (per chunk: local index -> id) applied on top
 *   of generated chunks, so unloaded chunks regenerate with their edits.
 *   Kept per chunk only (~36 bytes per edit): servers stream and save them
 *   chunk by chunk, so a world's join cost never grows with its history.
 * - Server: `generate` is the generator (worldgen's generateChunk), missing chunks
 *   are generated on demand with an LRU cap. Browser: chunks arrive from the
 *   worker; missing = unloaded (the generator never loads on its main thread).
 */
import { B, SOLID } from './blocks.ts'
import { CHUNK, HEIGHT } from './constants.ts'
import { GEN_BEDWARS, GEN_LOBBY } from './gens.ts'
import type { GenOptions } from './worldgen.ts'

export const CHUNK_VOLUME = CHUNK * CHUNK * HEIGHT

export const chunkKey = (cx: number, cz: number) => (cx + 32768) * 65536 + (cz + 32768)
export const chunkOf = (key: number): [number, number] => [Math.floor(key / 65536) - 32768, (key % 65536) - 32768]
export const blockIndex = (lx: number, y: number, lz: number) => (y << 8) | (lz << 4) | lx
export const editKey = (x: number, y: number, z: number) => `${x},${y},${z}`
export const parseEditKey = (k: string): [number, number, number] => {
  const p = k.split(',')
  return [Number(p[0]), Number(p[1]), Number(p[2])]
}

/**
 * Several chunks' packed edits in one buffer (network replies, region files):
 * per chunk [cx int32 LE][cz int32 LE][byte length uint32 LE][packed edits].
 *
 * A packed edit is 3 bytes: local index (uint16 LE, < 32768) + block id (one byte). Block ids from
 * 256 up set the index's top bit (always 0 before: the index needs 15 bits) and add the id's high
 * byte: 4 bytes. Every older save, record and message reads exactly as before.
 */
export const packChunkSet = (parts: { cx: number; cz: number; packed: Uint8Array }[]) => {
  let size = 0
  for (const p of parts) size += 12 + p.packed.length
  const out = new Uint8Array(size)
  const view = new DataView(out.buffer)
  let o = 0
  for (const p of parts) {
    view.setInt32(o, p.cx, true)
    view.setInt32(o + 4, p.cz, true)
    view.setUint32(o + 8, p.packed.length, true)
    out.set(p.packed, o + 12)
    o += 12 + p.packed.length
  }
  return out
}

/** Read a packChunkSet buffer; stops at the first malformed entry. */
export const readChunkSet = (buf: Uint8Array, each: (cx: number, cz: number, packed: Uint8Array) => void) => {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  let o = 0
  while (o + 12 <= buf.length) {
    const cx = view.getInt32(o, true)
    const cz = view.getInt32(o + 4, true)
    const n = view.getUint32(o + 8, true)
    if (o + 12 + n > buf.length) return
    each(cx, cz, buf.subarray(o + 12, o + 12 + n))
    o += 12 + n
  }
}

/** fills a chunk's blocks (worldgen.ts generateChunk) */
export type ChunkGenerator = (seed: number, cx: number, cz: number, data: Uint16Array, gen: GenOptions) => void

export type WorldOptions = {
  /** generate missing chunks on demand with this (server: worldgen's generateChunk) */
  generate?: ChunkGenerator
  gen?: GenOptions
  /** LRU cap for generated chunks */
  maxChunks?: number
}

export class VoxelWorld {
  constructor(seed: number, opts: WorldOptions = {}) {
    this.seed = seed
    this.generate = opts.generate ?? null
    this.gen = opts.gen ?? {}
    this.maxChunks = opts.maxChunks ?? 1024
    this.voidWorld = this.gen.version === GEN_BEDWARS || this.gen.version === GEN_LOBBY
    this.below = this.voidWorld ? B.air : B.bedrock
  }

  /** a BedWars or lobby world (GEN_BEDWARS, GEN_LOBBY): nothing under y = 0, things fall through */
  readonly voidWorld: boolean
  /** what is under y = 0: bedrock, or air in a void world */
  private readonly below: number

  seed: number
  generate: ChunkGenerator | null
  gen: GenOptions
  maxChunks: number

  /** world generation version (1: worlds made before content phase 7) */
  get genVersion() {
    return this.gen.version ?? 1
  }
  chunks = new Map<number, Uint16Array>()
  /** top solid y + 1 per column (0 = none), per chunk, computed lazily */
  private heightmaps = new Map<number, Int16Array>()
  private access = new Map<number, number>()
  private tick = 0
  chunkEdits = new Map<number, Map<number, number>>()
  /** number of edited blocks in the whole world */
  editCount = 0
  /** called for every recorded edit (server mirrors them into the room state) */
  onEdit: ((x: number, y: number, z: number, id: number) => void) | null = null

  // fast path: most lookups hit the same chunk
  private lastKey = -1
  private lastData: Uint16Array | null = null

  getChunk(cx: number, cz: number): Uint16Array | undefined {
    const key = chunkKey(cx, cz)
    if (key === this.lastKey && this.lastData) return this.lastData
    let data = this.chunks.get(key)
    if (!data && this.generate) data = this.generateInto(cx, cz)
    if (data) {
      this.lastKey = key
      this.lastData = data
      if (this.generate) this.access.set(key, ++this.tick)
    }
    return data
  }

  private generateInto(cx: number, cz: number) {
    const data = new Uint16Array(CHUNK_VOLUME)
    this.generate?.(this.seed, cx, cz, data, this.gen)
    const key = chunkKey(cx, cz)
    this.applyChunkEdits(key, data)
    this.chunks.set(key, data)
    if (this.chunks.size > this.maxChunks) this.evict()
    return data
  }

  private evict() {
    // drop the least recently used quarter
    const entries = [...this.access.entries()].sort((a, b) => a[1] - b[1])
    const n = Math.floor(entries.length / 4)
    for (let i = 0; i < n; i++) {
      const key = entries[i][0]
      this.chunks.delete(key)
      this.heightmaps.delete(key)
      this.access.delete(key)
    }
    this.lastKey = -1
    this.lastData = null
  }

  /** Put chunk data received from elsewhere (browser: from the worker). Edits are re-applied. */
  setChunkData(cx: number, cz: number, data: Uint16Array) {
    const key = chunkKey(cx, cz)
    this.applyChunkEdits(key, data)
    this.chunks.set(key, data)
    this.heightmaps.delete(key)
    if (key === this.lastKey) this.lastData = data
  }

  removeChunk(cx: number, cz: number) {
    const key = chunkKey(cx, cz)
    this.chunks.delete(key)
    this.heightmaps.delete(key)
    this.access.delete(key)
    if (key === this.lastKey) {
      this.lastKey = -1
      this.lastData = null
    }
  }

  hasChunk(cx: number, cz: number) {
    return this.chunks.has(chunkKey(cx, cz))
  }

  /** is the chunk holding block (x, z) in memory? */
  isLoaded(x: number, z: number) {
    return this.chunks.has(chunkKey(Math.floor(x / CHUNK), Math.floor(z / CHUNK)))
  }

  private applyChunkEdits(key: number, data: Uint16Array) {
    const list = this.chunkEdits.get(key)
    if (!list) return
    for (const [i, id] of list) data[i] = id
  }

  /** Block id at a world position. y < 0 is bedrock (air in a void world), above the world is air. */
  getBlock(x: number, y: number, z: number): number {
    if (y < 0) return this.below
    if (y >= HEIGHT) return B.air
    const cx = Math.floor(x / CHUNK)
    const cz = Math.floor(z / CHUNK)
    const data = this.getChunk(cx, cz)
    if (!data) return B.unloaded
    return data[blockIndex(x - cx * CHUNK, y, z - cz * CHUNK)]
  }

  isSolid(x: number, y: number, z: number) {
    return SOLID[this.getBlock(x, y, z)] === 1
  }

  /** Change a block and record it as an edit. */
  setBlock(x: number, y: number, z: number, id: number) {
    if (y < 0 || y >= HEIGHT) return
    const cx = Math.floor(x / CHUNK)
    const cz = Math.floor(z / CHUNK)
    const key = chunkKey(cx, cz)
    const i = blockIndex(x - cx * CHUNK, y, z - cz * CHUNK)
    let list = this.chunkEdits.get(key)
    if (!list) {
      list = new Map()
      this.chunkEdits.set(key, list)
    }
    if (!list.has(i)) this.editCount++
    list.set(i, id)
    const data = this.chunks.get(key)
    if (data) {
      data[i] = id
      const hm = this.heightmaps.get(key)
      if (hm) hm[(z - cz * CHUNK) * CHUNK + (x - cx * CHUNK)] = this.scanColumn(data, x - cx * CHUNK, z - cz * CHUNK)
    }
    this.onEdit?.(x, y, z, id)
  }

  /** Replace all edits (loading a single player save). */
  loadEdits(entries: Iterable<[string, number]>) {
    this.chunkEdits.clear()
    this.editCount = 0
    for (const [k, id] of entries) {
      const [x, y, z] = parseEditKey(k)
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) || y < 0 || y >= HEIGHT) continue
      const cx = Math.floor(x / CHUNK)
      const cz = Math.floor(z / CHUNK)
      const key = chunkKey(cx, cz)
      let list = this.chunkEdits.get(key)
      if (!list) {
        list = new Map()
        this.chunkEdits.set(key, list)
      }
      const i = blockIndex(x - cx * CHUNK, y, z - cz * CHUNK)
      if (!list.has(i)) this.editCount++
      list.set(i, id)
    }
    for (const [key, data] of this.chunks) this.applyChunkEdits(key, data)
    this.heightmaps.clear()
  }

  /** Replace one chunk's edits (packed, see packChunkEdits); applied to its data if loaded. */
  setChunkEdits(cx: number, cz: number, packed: Uint8Array) {
    const key = chunkKey(cx, cz)
    this.editCount -= this.chunkEdits.get(key)?.size ?? 0
    const list = new Map<number, number>()
    for (let o = 0; o + 2 < packed.length; ) {
      const hi = packed[o + 1]
      const i = packed[o] | ((hi & 0x7f) << 8)
      let id = packed[o + 2]
      if (hi & 0x80) {
        if (o + 3 >= packed.length) break
        id |= packed[o + 3] << 8
        o += 4
      } else o += 3
      if (i < CHUNK_VOLUME) list.set(i, id)
    }
    if (list.size) this.chunkEdits.set(key, list)
    else this.chunkEdits.delete(key)
    this.editCount += list.size
    const data = this.chunks.get(key)
    if (data) {
      this.applyChunkEdits(key, data)
      this.heightmaps.delete(key)
    }
  }

  /**
   * Forget every edit: the world as made again (a BedWars map set up for the next match). The chunks in
   * memory go too and are made again when next read (only a world with a generator: the server's).
   */
  clearEdits() {
    this.chunkEdits.clear()
    this.editCount = 0
    this.chunks.clear()
    this.heightmaps.clear()
    this.access.clear()
    this.lastKey = -1
    this.lastData = null
  }

  /** Forget one chunk's edits (a browser that streams them from the server, chunk out of range). */
  dropChunkEdits(cx: number, cz: number) {
    const key = chunkKey(cx, cz)
    this.editCount -= this.chunkEdits.get(key)?.size ?? 0
    this.chunkEdits.delete(key)
  }

  /** One chunk's edits packed (see packChunkSet): 3 bytes each, 4 for block ids from 256 up. */
  packChunkEdits(cx: number, cz: number): Uint8Array {
    const list = this.chunkEdits.get(chunkKey(cx, cz))
    if (!list) return new Uint8Array(0)
    let size = 0
    for (const id of list.values()) size += id > 255 ? 4 : 3
    const out = new Uint8Array(size)
    let o = 0
    for (const [i, id] of list) {
      out[o++] = i & 255
      if (id > 255) {
        out[o++] = (i >> 8) | 0x80
        out[o++] = id & 255
        out[o++] = id >> 8
      } else {
        out[o++] = i >> 8
        out[o++] = id
      }
    }
    return out
  }

  /** Every edit of the world in one buffer (packChunkSet format): single player saves. */
  packAllEdits(): Uint8Array {
    const parts: { cx: number; cz: number; packed: Uint8Array }[] = []
    for (const key of this.chunkEdits.keys()) {
      const [cx, cz] = chunkOf(key)
      parts.push({ cx, cz, packed: this.packChunkEdits(cx, cz) })
    }
    return packChunkSet(parts)
  }

  /** Replace all edits from a packAllEdits buffer. */
  loadPackedEdits(buf: Uint8Array) {
    this.chunkEdits.clear()
    this.editCount = 0
    readChunkSet(buf, (cx, cz, packed) => this.setChunkEdits(cx, cz, packed))
  }

  /** The edit at a position (undefined when the block is as generated). */
  editAt(x: number, y: number, z: number) {
    if (y < 0 || y >= HEIGHT) return undefined
    const cx = Math.floor(x / CHUNK)
    const cz = Math.floor(z / CHUNK)
    return this.chunkEdits.get(chunkKey(cx, cz))?.get(blockIndex(x - cx * CHUNK, y, z - cz * CHUNK))
  }

  /** Every edit as ["x,y,z", id] (single player saves). */
  *editEntries(): Generator<[string, number]> {
    for (const [key, list] of this.chunkEdits) {
      const [cx, cz] = chunkOf(key)
      for (const [i, id] of list) yield [editKey(cx * CHUNK + (i & 15), i >> 8, cz * CHUNK + ((i >> 4) & 15)), id]
    }
  }

  /** Edits of one chunk as [localIndex, id] pairs (sent to the mesher worker). */
  editsOf(cx: number, cz: number): [number, number][] {
    const list = this.chunkEdits.get(chunkKey(cx, cz))
    return list ? [...list.entries()] : []
  }

  private scanColumn(data: Uint16Array, lx: number, lz: number) {
    for (let y = HEIGHT - 1; y >= 0; y--) if (SOLID[data[blockIndex(lx, y, lz)]]) return y + 1
    return 0
  }

  /** y of the highest solid block in the column (-1 when there is none or it is not loaded). */
  topY(x: number, z: number) {
    return Math.max(-1, this.columnTop(x, z))
  }

  /** y of the highest solid block in the column: -1 none, -2 its chunk is not loaded (from the heightmap) */
  private columnTop(x: number, z: number) {
    const cx = Math.floor(x / CHUNK)
    const cz = Math.floor(z / CHUNK)
    const data = this.getChunk(cx, cz)
    if (!data) return -2
    const key = chunkKey(cx, cz)
    let hm = this.heightmaps.get(key)
    if (!hm) {
      hm = new Int16Array(CHUNK * CHUNK)
      for (let lz = 0; lz < CHUNK; lz++) for (let lx = 0; lx < CHUNK; lx++) hm[lz * CHUNK + lx] = this.scanColumn(data, lx, lz)
      this.heightmaps.set(key, hm)
    }
    return hm[(z - cz * CHUNK) * CHUNK + (x - cx * CHUNK)] - 1
  }

  /**
   * Highest solid block at or below fromY (-1 if none; in a void world -100: nothing to land on, so
   * creatures and items fall away and are gone below y = -20, and walkers never step off an edge).
   */
  groundY(x: number, z: number, fromY: number) {
    let y = Math.min(Math.floor(fromY), HEIGHT - 1)
    // nothing solid over the column's top: from there or above, the ground is that top (or none at all:
    // the void, open water); only under a roof or an overhang is the column walked down
    const top = this.columnTop(x, z)
    if (top !== -2 && top <= y) return top >= 0 ? top : this.voidWorld ? -100 : -1
    for (; y >= 0; y--) if (this.isSolid(x, y, z)) return y
    return this.voidWorld ? -100 : -1
  }

  /** Open sky above this cell (nothing solid higher up in the column). */
  skyExposed(x: number, y: number, z: number) {
    return this.topY(x, z) < y
  }
}
