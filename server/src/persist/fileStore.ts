/**
 * Local development store: files under server/data (or DATA_DIR).
 *   worlds/<id>.json                 seed, time, furnaces, lease
 *   worlds/<id>/r.<rx>.<rz>.bin      edits of 16x16 chunks (packChunkSet format)
 *   worlds/<id>/chests.json          chest contents by "x,y,z"
 *   players/<id>/<key>.json          one player's progress
 *   saves/<key>/<id>.json            a single player world kept in an account (meta, where its data is)
 *   saves/<key>/<id>.<upload>.<n>.part  its data, piece by piece
 * Writes are atomic (temp file + rename) and serialised, so a crash never
 * leaves half a file. Meant for one server process; production uses MongoDB.
 */
import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { packChunkSet, readChunkSet } from '../sim/voxel.ts'
import {
  QUEUE_STALE_MS,
  newFriendCode,
  roomOfOwner,
  worldIdOf,
  type AccountSave,
  type AccountSaveBody,
  type AccountSaveItem,
  type AccountSaveMeta,
  type ChestRecord,
  type ChunkEdits,
  type FriendInfo,
  type FriendUse,
  type PlayerRecord,
  type PlayerWorldEntry,
  type PlayerWorldPatch,
  type QueueEntry,
  type Store,
  type WorldRecord,
  type WorldSummary
} from './types.ts'
import { worldDifficultyOf, worldModeOf } from './types.ts'

/** Invite a friend, in accounts/<key>.json (see Store.friendInfo) */
type FriendRecord = { code: string; by: string; friends: number; owed: number; paid: number }

/** saves/<key>/<id>.json */
type SaveFile = { meta: AccountSaveMeta; updatedAt: number; size: number; gz: boolean; device: string; upload: string; parts: number; deleted?: boolean; renamedAt?: number; dataAt?: number }
/** when a kept world itself last changed (not its name; a deleted one: when it went) */
const dataAtOf = (f: SaveFile) => (f.deleted ? f.updatedAt : (f.dataAt ?? f.updatedAt))
const SAVE_FILE_RE = /^(w[0-9a-z]{6,24})\.json$/
const saveItemOf = (id: string, f: SaveFile): AccountSaveItem => ({ id, meta: f.meta, updatedAt: f.updatedAt, dataAt: dataAtOf(f), size: f.size, ...(f.deleted ? { deleted: true } : {}) })

/** online: players online, valid while the lease is; leaves: when players last left */
type WorldFile = WorldRecord & { leaseOwner?: string; leaseUntil?: number; online?: number; leaves?: number[] }

const summaryOf = (id: string, f: WorldFile, now: number): WorldSummary => ({
  worldId: id,
  publicName: f.publicName || id,
  online: (f.leaseUntil ?? 0) > now ? f.online ?? 0 : 0,
  creator: f.creator ?? null,
  inviteCode: f.inviteCode ?? '',
  private: !!f.private,
  mode: worldModeOf(f.mode),
  difficulty: worldDifficultyOf(worldModeOf(f.mode), f.difficulty),
  lastActiveAt: f.lastActiveAt ?? f.updatedAt ?? 0,
  leaves: f.leaves ?? []
})
const entryOf = (worldId: string, r: PlayerRecord): PlayerWorldEntry => ({
  worldId,
  nickname: r.nickname ?? '',
  pinned: !!r.pinned,
  lastPlayed: r.lastPlayed ?? r.updatedAt ?? 0,
  playtime: r.playtime ?? 0,
  member: !!r.member,
  lastVisited: r.lastVisited ?? 0
})
const WORLD_FILE_RE = /^(W\d{2,6})\.json$/

/** chunks per region file side */
const REGION = 16
const REGION_RE = /^r\.(-?\d+)\.(-?\d+)\.bin$/

const SAFE = /^[A-Za-z0-9_-]{1,96}$/
const safe = (s: string) => (SAFE.test(s) ? s : Buffer.from(s).toString('base64url').slice(0, 96))

export class FileStore implements Store {
  readonly kind = 'file' as const
  constructor(dir = process.env.DATA_DIR || fileURLToPath(new URL('../../data/', import.meta.url))) {
    this.dir = dir
  }

  dir: string
  private queue: Promise<unknown> = Promise.resolve()

  /** run file operations one at a time */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn)
    this.queue = run.catch(() => undefined)
    return run
  }

  private worldPath(id: string) {
    return join(this.dir, 'worlds', `${safe(id)}.json`)
  }

  private regionDir(worldId: string) {
    return join(this.dir, 'worlds', safe(worldId))
  }

  private playerPath(worldId: string, key: string) {
    return join(this.dir, 'players', safe(worldId), `${safe(key)}.json`)
  }

  private async read<T>(path: string): Promise<T | null> {
    try {
      return JSON.parse(await readFile(path, 'utf8')) as T
    } catch {
      return null
    }
  }

  private async write(path: string, data: unknown) {
    await this.writeRaw(path, JSON.stringify(data))
  }

  private async writeRaw(path: string, data: string | Uint8Array) {
    await mkdir(join(path, '..'), { recursive: true })
    const tmp = `${path}.${process.pid}.tmp`
    await writeFile(tmp, data)
    await rename(tmp, path)
  }

  private async readRegion(path: string) {
    const chunks = new Map<string, ChunkEdits>()
    try {
      const buf = new Uint8Array(await readFile(path))
      readChunkSet(buf, (cx, cz, packed) => chunks.set(`${cx},${cz}`, { cx, cz, packed: packed.slice() }))
    } catch {
      /* no region file yet */
    }
    return chunks
  }

  tryClaim(worldId: string, owner: string, leaseMs: number) {
    return this.serial(async () => {
      const path = this.worldPath(worldId)
      const f = (await this.read<WorldFile>(path)) ?? ({} as WorldFile)
      const now = Date.now()
      if (f.leaseOwner && f.leaseOwner !== owner && (f.leaseUntil ?? 0) > now) return false
      f.leaseOwner = owner
      f.leaseUntil = now + leaseMs
      await this.write(path, f)
      return true
    })
  }

  renew(worldId: string, owner: string, leaseMs: number) {
    return this.serial(async () => {
      const path = this.worldPath(worldId)
      const f = await this.read<WorldFile>(path)
      if (!f || f.leaseOwner !== owner) return false
      f.leaseUntil = Date.now() + leaseMs
      await this.write(path, f)
      return true
    })
  }

  release(worldId: string, owner: string) {
    return this.serial(async () => {
      const path = this.worldPath(worldId)
      const f = await this.read<WorldFile>(path)
      if (!f || f.leaseOwner !== owner) return
      delete f.leaseOwner
      f.leaseUntil = 0
      f.online = 0
      await this.write(path, f)
    })
  }

  leaseHolder(worldId: string) {
    return this.serial(async () => {
      const f = await this.read<WorldFile>(this.worldPath(worldId))
      return f?.leaseOwner && (f.leaseUntil ?? 0) > Date.now() ? f.leaseOwner : null
    })
  }

  takeOver(worldId: string, from: string, to: string, leaseMs: number) {
    return this.serial(async () => {
      const path = this.worldPath(worldId)
      const f = await this.read<WorldFile>(path)
      if (!f || f.leaseOwner !== from) return false
      f.leaseOwner = to
      f.leaseUntil = Date.now() + leaseMs
      await this.write(path, f)
      return true
    })
  }

  loadWorld(worldId: string) {
    return this.serial(async () => {
      const f = await this.read<WorldFile>(this.worldPath(worldId))
      if (!f || typeof f.seed !== 'number') return null
      const rec: WorldRecord = {
        seed: f.seed,
        gen: typeof f.gen === 'number' ? f.gen : 1,
        time: f.time ?? 0,
        furnaces: f.furnaces ?? [],
        signs: f.signs ?? [],
        mobs: f.mobs ?? [],
        updatedAt: f.updatedAt ?? 0,
        version: 2,
        publicName: f.publicName,
        creator: f.creator ?? null,
        createdAt: f.createdAt,
        lastActiveAt: f.lastActiveAt,
        inviteCode: f.inviteCode,
        private: !!f.private,
        mode: worldModeOf(f.mode),
        difficulty: worldDifficultyOf(worldModeOf(f.mode), f.difficulty),
        ...(f.oneblock !== undefined && f.oneblock !== null ? { oneblock: f.oneblock } : {})
      }
      return rec
    })
  }

  saveWorld(worldId: string, owner: string, rec: WorldRecord) {
    return this.serial(async () => {
      const path = this.worldPath(worldId)
      const f = await this.read<WorldFile>(path)
      if (!f || f.leaseOwner !== owner) return false
      await this.write(path, { ...rec, leaseOwner: f.leaseOwner, leaseUntil: f.leaseUntil, online: f.online, leaves: f.leaves })
      return true
    })
  }

  loadChunks(worldId: string) {
    return this.serial(async () => {
      const dir = this.regionDir(worldId)
      const out: ChunkEdits[] = []
      let names: string[] = []
      try {
        names = await readdir(dir)
      } catch {
        return out
      }
      for (const name of names) {
        if (!REGION_RE.test(name)) continue
        for (const c of (await this.readRegion(join(dir, name))).values()) out.push(c)
      }
      return out
    })
  }

  saveChunks(worldId: string, owner: string, chunks: ChunkEdits[]) {
    return this.serial(async () => {
      const f = await this.read<WorldFile>(this.worldPath(worldId))
      if (!f || f.leaseOwner !== owner) return false
      // group by region file, then rewrite each touched region once
      const byRegion = new Map<string, ChunkEdits[]>()
      for (const c of chunks) {
        const name = `r.${Math.floor(c.cx / REGION)}.${Math.floor(c.cz / REGION)}.bin`
        let list = byRegion.get(name)
        if (!list) byRegion.set(name, (list = []))
        list.push(c)
      }
      const dir = this.regionDir(worldId)
      for (const [name, list] of byRegion) {
        const path = join(dir, name)
        const region = await this.readRegion(path)
        for (const c of list) {
          if (c.packed.length) region.set(`${c.cx},${c.cz}`, c)
          else region.delete(`${c.cx},${c.cz}`)
        }
        await this.writeRaw(path, packChunkSet([...region.values()]))
      }
      return true
    })
  }

  loadChests(worldId: string) {
    return this.serial(async () => {
      const all = (await this.read<Record<string, unknown[]>>(join(this.regionDir(worldId), 'chests.json'))) ?? {}
      return Object.entries(all).map(([key, slots]) => ({ key, slots }))
    })
  }

  saveChests(worldId: string, owner: string, chests: ChestRecord[]) {
    return this.serial(async () => {
      const f = await this.read<WorldFile>(this.worldPath(worldId))
      if (!f || f.leaseOwner !== owner) return false
      const path = join(this.regionDir(worldId), 'chests.json')
      const all = (await this.read<Record<string, unknown[]>>(path)) ?? {}
      for (const c of chests) {
        if (c.slots) all[c.key] = c.slots
        else delete all[c.key]
      }
      await this.write(path, all)
      return true
    })
  }

  createWorldRecord(worldId: string, rec: WorldRecord) {
    return this.serial(async () => {
      const path = this.worldPath(worldId)
      if (await this.read<WorldFile>(path)) return false
      await this.write(path, { ...rec })
      return true
    })
  }

  nextWorldId() {
    return this.serial(async () => {
      const path = join(this.dir, 'counters.json')
      const c = (await this.read<{ world?: number }>(path)) ?? {}
      const n = (c.world ?? 0) + 1
      await this.write(path, { ...c, world: n })
      return worldIdOf(n)
    })
  }

  /** worlds saved before permanent ids ("world-1") become W01 ... (once, at startup) */
  async migrateLegacyWorlds() {
    let names: string[] = []
    try {
      names = await readdir(join(this.dir, 'worlds'))
    } catch {
      return
    }
    let highest = 0
    for (const name of names) {
      const m = /^world-(\d+)\.json$/.exec(name)
      if (!m) continue
      const n = Number(m[1])
      const to = worldIdOf(n)
      const exists = async (p: string) => stat(p).then(() => true, () => false)
      if (await exists(this.worldPath(to))) continue
      await rename(this.worldPath(`world-${n}`), this.worldPath(to))
      if (await exists(this.regionDir(`world-${n}`))) await rename(this.regionDir(`world-${n}`), this.regionDir(to))
      const oldPlayers = join(this.dir, 'players', `world-${n}`)
      if (await exists(oldPlayers)) await rename(oldPlayers, join(this.dir, 'players', to))
      highest = Math.max(highest, n)
      console.log(`[persist] world-${n} is now ${to}`)
    }
    if (highest) {
      const path = join(this.dir, 'counters.json')
      const c = (await this.read<{ world?: number }>(path)) ?? {}
      if ((c.world ?? 0) < highest) await this.write(path, { ...c, world: highest })
    }
  }

  loadPlayer(worldId: string, key: string) {
    return this.serial(() => this.read<PlayerRecord>(this.playerPath(worldId, key)))
  }

  savePlayer(worldId: string, key: string, rec: PlayerRecord) {
    return this.serial(async () => {
      // fields the room does not always send stay: the menu's nickname / pin, membership, last visit
      const path = this.playerPath(worldId, key)
      const old = await this.read<PlayerRecord>(path)
      const kept: Partial<PlayerRecord> = {}
      if (old?.nickname) kept.nickname = old.nickname
      if (old?.pinned) kept.pinned = true
      if (old?.member) kept.member = true
      if (old?.lastVisited) kept.lastVisited = old.lastVisited
      await this.write(path, { ...kept, ...rec })
    })
  }

  claimGuest(worldId: string, guestKey: string, accountKey: string) {
    return this.serial(async () => {
      const path = this.playerPath(worldId, guestKey)
      const rec = await this.read<PlayerRecord>(path)
      if (!rec || rec.usedBy) return null
      await this.write(path, { ...rec, usedBy: accountKey })
      return rec
    })
  }

  setOnline(worldId: string, owner: string, online: number, leftAt?: number) {
    return this.serial(async () => {
      const path = this.worldPath(worldId)
      const f = await this.read<WorldFile>(path)
      if (!f || f.leaseOwner !== owner || (f.online === online && !leftAt)) return
      f.online = online
      if (leftAt) f.leaves = [...(f.leaves ?? []), leftAt].slice(-10)
      await this.write(path, f)
    })
  }

  // the queue: queue.json, { "<world>:<key>": entry }
  private queuePath() {
    return join(this.dir, 'queue.json')
  }

  private readQueue() {
    return this.read<Record<string, QueueEntry>>(this.queuePath()).then(q => q ?? {})
  }

  queueTouch(worldId: string, key: string, member: boolean, now: number) {
    return this.serial(async () => {
      const all = await this.readQueue()
      for (const [id, e] of Object.entries(all)) if (e.key === key && e.worldId !== worldId) delete all[id]
      const id = `${worldId}:${key}`
      const e: QueueEntry = all[id] ? { ...all[id], member, seen: now } : { worldId, key, member, since: now, seen: now, offerUntil: 0 }
      all[id] = e
      await this.write(this.queuePath(), all)
      return e
    })
  }

  queueActive(worldId: string, now: number) {
    return this.serial(async () => {
      const all = await this.readQueue()
      let changed = false
      const out: QueueEntry[] = []
      for (const [id, e] of Object.entries(all)) {
        if (e.worldId !== worldId) continue
        if (e.seen < now - QUEUE_STALE_MS || (e.offerUntil > 0 && e.offerUntil < now)) {
          delete all[id]
          changed = true
        } else out.push(e)
      }
      if (changed) await this.write(this.queuePath(), all)
      return out
    })
  }

  queueOffer(worldId: string, key: string, until: number) {
    return this.serial(async () => {
      const all = await this.readQueue()
      const e = all[`${worldId}:${key}`]
      if (!e) return
      e.offerUntil = until
      await this.write(this.queuePath(), all)
    })
  }

  queueRemove(worldId: string, key: string) {
    return this.serial(async () => {
      const all = await this.readQueue()
      if (!all[`${worldId}:${key}`]) return
      delete all[`${worldId}:${key}`]
      await this.write(this.queuePath(), all)
    })
  }

  /** accounts/<key>.json: what an account keeps across worlds (Invite a friend) */
  private accountPath(key: string) {
    return join(this.dir, 'accounts', `${safe(key)}.json`)
  }


  /** friend-codes.json: friend code -> account key */
  private friendCodesPath() {
    return join(this.dir, 'friend-codes.json')
  }

  /** an account's Invite a friend record (inside serial) */
  private async friendOf(key: string) {
    const acct = (await this.read<{ friend?: Partial<FriendRecord> }>(this.accountPath(key)))?.friend ?? {}
    return { code: acct.code ?? '', by: acct.by ?? '', friends: acct.friends ?? 0, owed: acct.owed ?? 0, paid: acct.paid ?? 0 }
  }

  private async saveFriend(key: string, rec: FriendRecord) {
    const old = (await this.read<Record<string, unknown>>(this.accountPath(key))) ?? {}
    await this.write(this.accountPath(key), { ...old, friend: rec })
  }

  friendInfo(key: string) {
    return this.serial(async (): Promise<FriendInfo> => {
      const f = await this.friendOf(key)
      if (!f.code) {
        const codes = (await this.read<Record<string, string>>(this.friendCodesPath())) ?? {}
        do f.code = newFriendCode()
        while (codes[f.code])
        codes[f.code] = key
        await this.write(this.friendCodesPath(), codes)
        await this.saveFriend(key, f)
      }
      return { code: f.code, friends: f.friends, owed: f.owed, paid: f.paid, usedCode: !!f.by }
    })
  }

  friendUse(key: string, code: string, reward: number, maxFriends: number) {
    return this.serial(async (): Promise<FriendUse> => {
      const me = await this.friendOf(key)
      if (me.by) return 'used'
      if (me.code === code) return 'own'
      const other = ((await this.read<Record<string, string>>(this.friendCodesPath())) ?? {})[code]
      if (!other) return 'unknown'
      if (other === key) return 'own'
      const friend = await this.friendOf(other)
      if (friend.by === key) return 'mutual'
      await this.saveFriend(key, { ...me, by: other, owed: me.owed + reward })
      await this.saveFriend(other, { ...friend, friends: friend.friends + 1, owed: friend.owed + (friend.friends < maxFriends ? reward : 0) })
      return 'ok'
    })
  }

  friendClaim(key: string) {
    return this.serial(async () => {
      const f = await this.friendOf(key)
      if (f.owed <= f.paid) return 0
      await this.saveFriend(key, { ...f, paid: f.owed })
      return f.owed - f.paid
    })
  }

  /** saves/<key>/: an account's single player worlds */
  private savesDir(key: string) {
    return join(this.dir, 'saves', safe(key))
  }

  private partPath(key: string, id: string, upload: string, n: number) {
    return join(this.savesDir(key), `${id}.${upload}.${n}.part`)
  }

  /** the pieces of a world's other uploads (the copy before, any left half done) go */
  private async dropParts(key: string, id: string, keep: string) {
    let names: string[] = []
    try {
      names = await readdir(this.savesDir(key))
    } catch {
      return
    }
    for (const name of names) {
      if (!name.startsWith(`${id}.`) || !name.endsWith('.part') || name.startsWith(`${id}.${keep}.`)) continue
      await unlink(join(this.savesDir(key), name)).catch(() => undefined)
    }
  }

  accountSaves(key: string) {
    return this.serial(async () => {
      let names: string[] = []
      try {
        names = await readdir(this.savesDir(key))
      } catch {
        return []
      }
      const out: AccountSaveItem[] = []
      for (const name of names) {
        const m = SAVE_FILE_RE.exec(name)
        const f = m && (await this.read<SaveFile>(join(this.savesDir(key), name)))
        if (m && f) out.push(saveItemOf(m[1], f))
      }
      return out.sort((a, b) => b.meta.lastPlayed - a.meta.lastPlayed)
    })
  }

  loadAccountSave(key: string, id: string) {
    return this.serial(async (): Promise<AccountSave | null> => {
      const f = await this.read<SaveFile>(join(this.savesDir(key), `${id}.json`))
      if (!f || f.deleted) return null
      return { ...saveItemOf(id, f), gz: f.gz, device: f.device, upload: f.upload, parts: f.parts }
    })
  }

  putSavePart(key: string, id: string, upload: string, n: number, data: Uint8Array) {
    return this.serial(() => this.writeRaw(this.partPath(key, id, upload, n), data))
  }

  loadSavePart(key: string, id: string, upload: string, n: number) {
    return this.serial(async () => {
      try {
        return new Uint8Array(await readFile(this.partPath(key, id, upload, n)))
      } catch {
        return null
      }
    })
  }

  putAccountSave(key: string, id: string, base: number, save: { meta: AccountSaveMeta; device: string } & AccountSaveBody, now: number) {
    return this.serial(async (): Promise<number | 'conflict' | 'missing'> => {
      const path = join(this.savesDir(key), `${id}.json`)
      const f = await this.read<SaveFile>(path)
      // written by another device since this device's copy (a rename alone is not): nothing is overwritten
      if (f && f.updatedAt !== base && dataAtOf(f) !== base && f.device !== save.device) return 'conflict'
      if (save.data) await this.writeRaw(this.partPath(key, id, save.upload, 0), save.data)
      for (let n = 0; n < save.parts; n++) if (!(await stat(this.partPath(key, id, save.upload, n)).then(() => true, () => false))) return 'missing'
      const updatedAt = Math.max(now, (f?.updatedAt ?? 0) + 1)
      // renamed (on any device) since that copy: the new name stays
      const meta = f && (f.renamedAt ?? 0) > base ? { ...save.meta, name: f.meta.name } : save.meta
      const rec: SaveFile = { meta, updatedAt, dataAt: updatedAt, size: save.size, gz: save.gz, device: save.device, upload: save.upload, parts: save.parts, ...(f?.renamedAt ? { renamedAt: f.renamedAt } : {}) }
      await this.write(path, rec)
      await this.dropParts(key, id, save.upload)
      return updatedAt
    })
  }

  renameAccountSave(key: string, id: string, name: string, now: number) {
    return this.serial(async () => {
      const path = join(this.savesDir(key), `${id}.json`)
      const f = await this.read<SaveFile>(path)
      if (!f || f.deleted) return null
      const updatedAt = Math.max(now, f.updatedAt + 1)
      await this.write(path, { ...f, meta: { ...f.meta, name }, updatedAt, renamedAt: updatedAt, dataAt: dataAtOf(f) })
      return updatedAt
    })
  }

  deleteAccountSave(key: string, id: string, device: string, now: number) {
    return this.serial(async () => {
      const path = join(this.savesDir(key), `${id}.json`)
      const f = await this.read<SaveFile>(path)
      if (!f) return
      await this.dropParts(key, id, '')
      const rec: SaveFile = { meta: f.meta, updatedAt: Math.max(now, f.updatedAt + 1), size: 0, gz: false, device, upload: '', parts: 0, deleted: true }
      await this.write(path, rec)
    })
  }

  queueCounts(worldIds: string[], now: number) {
    return this.serial(async () => {
      const all = await this.readQueue()
      const wanted = new Set(worldIds)
      const out = new Map<string, number>()
      for (const e of Object.values(all)) {
        if (wanted.has(e.worldId) && e.seen >= now - QUEUE_STALE_MS) out.set(e.worldId, (out.get(e.worldId) ?? 0) + 1)
      }
      return out
    })
  }

  /** every saved world file (id + contents) */
  private async allWorlds() {
    let names: string[] = []
    try {
      names = await readdir(join(this.dir, 'worlds'))
    } catch {
      return []
    }
    const out: [string, WorldFile][] = []
    for (const name of names) {
      const m = WORLD_FILE_RE.exec(name)
      if (!m) continue
      const f = await this.read<WorldFile>(join(this.dir, 'worlds', name))
      if (f && typeof f.seed === 'number') out.push([m[1], f])
    }
    return out
  }

  worldSummaries(ids: string[]) {
    return this.serial(async () => {
      const now = Date.now()
      const out: WorldSummary[] = []
      for (const id of ids) {
        const f = await this.read<WorldFile>(this.worldPath(id))
        if (f && typeof f.seed === 'number') out.push(summaryOf(id, f, now))
      }
      return out
    })
  }

  activeWorlds(since: number, limit: number) {
    return this.serial(async () => {
      const now = Date.now()
      return (await this.allWorlds())
        .map(([id, f]) => summaryOf(id, f, now))
        .filter(w => w.lastActiveAt >= since)
        .sort((a, b) => b.lastActiveAt - a.lastActiveAt)
        .slice(0, limit)
    })
  }

  worldsOfRooms(roomIds: string[]) {
    return this.serial(async () => {
      const now = Date.now()
      const wanted = new Set(roomIds)
      const out = new Map<string, WorldSummary>()
      for (const [id, f] of await this.allWorlds()) {
        const room = f.leaseOwner ? roomOfOwner(f.leaseOwner) : ''
        if (room && wanted.has(room) && (f.leaseUntil ?? 0) > now) out.set(room, summaryOf(id, f, now))
      }
      return out
    })
  }

  playerWorlds(key: string, limit: number) {
    return this.serial(async () => {
      let dirs: string[] = []
      try {
        dirs = await readdir(join(this.dir, 'players'))
      } catch {
        return []
      }
      const out: PlayerWorldEntry[] = []
      for (const worldId of dirs) {
        if (out.length >= limit) break
        const rec = await this.read<PlayerRecord>(this.playerPath(worldId, key))
        if (rec) out.push(entryOf(worldId, rec))
      }
      return out
    })
  }

  setPlayerWorld(worldId: string, key: string, patch: PlayerWorldPatch) {
    return this.serial(async () => {
      const path = this.playerPath(worldId, key)
      const rec = await this.read<PlayerRecord>(path)
      if (!rec) return null
      if (patch.nickname !== undefined) {
        if (patch.nickname) rec.nickname = patch.nickname
        else delete rec.nickname
      }
      if (patch.pinned !== undefined) {
        if (patch.pinned) rec.pinned = true
        else delete rec.pinned
      }
      await this.write(path, rec)
      return entryOf(worldId, rec)
    })
  }

  // who is playing now: kept in memory (the file store is for one local server)
  private presence = new Map<string, number>()

  async playPing(id: string, now: number) {
    this.presence.set(id, now)
    if (this.presence.size > 5000) for (const [k, t] of this.presence) if (t < now - 600_000) this.presence.delete(k)
  }

  async playersSince(since: number) {
    let n = 0
    for (const t of this.presence.values()) if (t >= since) n++
    return n
  }

  playersInWorlds(now: number) {
    return this.serial(async () => {
      let n = 0
      for (const [, f] of await this.allWorlds()) if ((f.leaseUntil ?? 0) > now) n += f.online ?? 0
      return n
    })
  }

  async close() {
    await this.queue
  }
}
