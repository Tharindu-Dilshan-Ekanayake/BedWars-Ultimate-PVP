/**
 * Production store on Boxity hosting: MongoDB (MONGODB_URI). Collections are
 * prefixed (mc_worlds, mc_chunks, mc_chests, mc_players) so they never clash with other data.
 * World writes are fenced by a lease: only the room holding it may save, so
 * two pods can never overwrite each other's world.
 * mc_chunks holds one small document per edited chunk (at most 96 KB), so a
 * world can grow far beyond MongoDB's 16 MB document limit and a save only
 * writes the chunks that changed.
 * mc_saves: single player worlds kept in their player's account (meta; the data inline when it is one
 * piece), mc_save_parts: the pieces of bigger ones (an upload's pieces expire after a day unless the
 * upload is put in place).
 */
import { Binary, MongoClient, type AnyBulkWriteOperation, type Collection } from 'mongodb'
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

type ChunkDoc = { _id: string; w: string; x: number; z: number; e: Binary }
type ChestDoc = { _id: string; w: string; k: string; s: unknown[] }
type CounterDoc = { _id: string; seq: number }

type WorldDoc = {
  _id: string
  seed?: number
  gen?: number
  time?: number
  sky?: unknown
  furnaces?: WorldRecord['furnaces']
  signs?: WorldRecord['signs']
  mobs?: WorldRecord['mobs']
  oneblock?: unknown
  updatedAt?: number
  publicName?: string
  creator?: string | null
  createdAt?: number
  lastActiveAt?: number
  inviteCode?: string
  private?: boolean
  mode?: string
  difficulty?: string
  version?: 1 | 2
  leaseOwner?: string
  leaseUntil?: number
  /** room id of the lease owner (Join Friend: room -> world) */
  leaseRoom?: string
  /** players online, valid while the lease is */
  online?: number
  /** when players last left (at most 10) */
  leaves?: number[]
}
type PresenceDoc = { _id: string; at: Date }
/** _id "<key>|<id>"; k: the account, i: the world id */
type SaveDoc = {
  _id: string
  k: string
  i: string
  meta: AccountSaveMeta
  updatedAt: number
  size: number
  gz: boolean
  device: string
  upload: string
  parts: number
  data?: Binary
  deleted?: boolean
  renamedAt?: number
  /** when the world itself last changed (a rename changes only updatedAt; none: updatedAt) */
  dataAt?: number
}
/** _id "<key>|<id>|<upload>|<n>"; s: the save's _id; at: pieces of an upload not put in place yet (they expire) */
type SavePartDoc = { _id: string; s: string; u: string; n: number; data: Binary; at?: Date }
const bytesOf = (b: Binary) => new Uint8Array(b.buffer.buffer, b.buffer.byteOffset, b.position)
const binaryOf = (u: Uint8Array) => new Binary(Buffer.from(u.buffer, u.byteOffset, u.byteLength))
/** when a kept world itself last changed (not its name; a deleted one: when it went) */
const dataAtOf = (d: Pick<SaveDoc, 'deleted' | 'dataAt' | 'updatedAt'>) => (d.deleted ? d.updatedAt : (d.dataAt ?? d.updatedAt))
const saveItemOf = (d: SaveDoc): AccountSaveItem => ({ id: d.i, meta: d.meta, updatedAt: d.updatedAt, dataAt: dataAtOf(d), size: d.size, ...(d.deleted ? { deleted: true } : {}) })
/** fc: friend code; fby: the account whose code this one entered; ffr: friends who entered fc; fow / fpd: jade owed / handed out */
type AccountDoc = { _id: string; gx?: Date; fc?: string; fby?: string; ffr?: number; fow?: number; fpd?: number }
const DUPLICATE = 11000
const isDuplicate = (e: unknown) => (e as { code?: number })?.code === DUPLICATE
type QueueDoc = { _id: string; w: string; k: string; member: boolean; since: number; seen: number; offerUntil: number }
const queueEntryOf = (d: QueueDoc): QueueEntry => ({ worldId: d.w, key: d.k, member: d.member, since: d.since, seen: d.seen, offerUntil: d.offerUntil })
/** w / k: world id and player key, so a player's worlds can be listed */
type PlayerDoc = PlayerRecord & { _id: string; w?: string; k?: string; gx?: Date }

/** a guest's records (guest_<hash> keys) are kept this long after their last save; accounts' always */
const GUEST_KEEP_MS = 180 * 86_400_000
/** when a key's records may go: guests' half a year on, accounts' never */
const keepFor = (key: string) => (key.startsWith('guest_') ? { gx: new Date(Date.now() + GUEST_KEEP_MS) } : {})

const SUMMARY_FIELDS = { _id: 1, seed: 1, publicName: 1, creator: 1, inviteCode: 1, private: 1, mode: 1, difficulty: 1, lastActiveAt: 1, updatedAt: 1, leaseUntil: 1, online: 1, leaves: 1 } as const
const summaryOf = (d: WorldDoc, now: number): WorldSummary => ({
  worldId: d._id,
  publicName: d.publicName || d._id,
  online: (d.leaseUntil ?? 0) > now ? d.online ?? 0 : 0,
  creator: d.creator ?? null,
  inviteCode: d.inviteCode ?? '',
  private: !!d.private,
  mode: worldModeOf(d.mode),
  difficulty: worldDifficultyOf(worldModeOf(d.mode), d.difficulty),
  lastActiveAt: d.lastActiveAt ?? d.updatedAt ?? 0,
  leaves: d.leaves ?? []
})
const ENTRY_FIELDS = { w: 1, nickname: 1, pinned: 1, lastPlayed: 1, playtime: 1, updatedAt: 1, member: 1, lastVisited: 1 } as const
const entryOf = (d: Partial<PlayerDoc>): PlayerWorldEntry => ({
  worldId: d.w ?? '',
  nickname: d.nickname ?? '',
  pinned: !!d.pinned,
  lastPlayed: d.lastPlayed ?? d.updatedAt ?? 0,
  playtime: d.playtime ?? 0,
  member: !!d.member,
  lastVisited: d.lastVisited ?? 0
})

export class MongoStore implements Store {
  readonly kind = 'mongo' as const

  private constructor(client: MongoClient, worlds: Collection<WorldDoc>, chunks: Collection<ChunkDoc>, chests: Collection<ChestDoc>, players: Collection<PlayerDoc>, queue: Collection<QueueDoc>, presence: Collection<PresenceDoc>) {
    this.client = client
    this.queue = queue
    this.presence = presence
    this.counters = client.db(worlds.dbName).collection<CounterDoc>('mc_counters')
    this.accounts = client.db(worlds.dbName).collection<AccountDoc>('mc_accounts')
    this.saves = client.db(worlds.dbName).collection<SaveDoc>('mc_saves')
    this.saveParts = client.db(worlds.dbName).collection<SavePartDoc>('mc_save_parts')
    this.worlds = worlds
    this.chunks = chunks
    this.chests = chests
    this.players = players
  }

  private client: MongoClient
  private counters: Collection<CounterDoc>
  private worlds: Collection<WorldDoc>
  private chunks: Collection<ChunkDoc>
  private chests: Collection<ChestDoc>
  private players: Collection<PlayerDoc>
  private queue: Collection<QueueDoc>
  private accounts: Collection<AccountDoc>
  private presence: Collection<PresenceDoc>
  private saves: Collection<SaveDoc>
  private saveParts: Collection<SavePartDoc>

  static async connect(uri: string, dbName?: string) {
    const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 })
    await client.connect()
    const db = client.db(dbName || undefined)
    const chunks = db.collection<ChunkDoc>('mc_chunks')
    await chunks.createIndex({ w: 1 })
    const chests = db.collection<ChestDoc>('mc_chests')
    await chests.createIndex({ w: 1 })
    const worlds = db.collection<WorldDoc>('mc_worlds')
    await worlds.createIndex({ lastActiveAt: -1 })
    await worlds.createIndex({ leaseRoom: 1 }, { sparse: true })
    await worlds.createIndex({ leaseUntil: 1 })
    const players = db.collection<PlayerDoc>('mc_players')
    await players.createIndex({ k: 1 })
    // a guest's progress (kept by their browser's guest key) goes by itself once unplayed for GUEST_KEEP_MS
    await players.createIndex({ gx: 1 }, { expireAfterSeconds: 0 })
    await db.collection<AccountDoc>('mc_accounts').createIndex({ gx: 1 }, { expireAfterSeconds: 0 })
    // friend codes: one account each (accounts without one are left out)
    await db.collection<AccountDoc>('mc_accounts').createIndex({ fc: 1 }, { unique: true, sparse: true })
    // records saved before worlds could be listed per player: their ids are "<world>:<key>"
    await players.updateMany({ k: { $exists: false } }, [
      { $set: { w: { $arrayElemAt: [{ $split: ['$_id', ':'] }, 0] }, k: { $arrayElemAt: [{ $split: ['$_id', ':'] }, 1] } } }
    ])
    const queue = db.collection<QueueDoc>('mc_queue')
    await queue.createIndex({ w: 1 })
    await queue.createIndex({ k: 1 })
    // who is playing now: one small document per visit, dropped by Mongo itself 10 minutes after the last ping
    const presence = db.collection<PresenceDoc>('mc_presence')
    await presence.createIndex({ at: 1 }, { expireAfterSeconds: 600 })
    // single player worlds in accounts: listed per account; an upload's pieces go a day after it, unless put in place
    await db.collection<SaveDoc>('mc_saves').createIndex({ k: 1 })
    const parts = db.collection<SavePartDoc>('mc_save_parts')
    await parts.createIndex({ s: 1 })
    await parts.createIndex({ at: 1 }, { expireAfterSeconds: 86400 })
    return new MongoStore(client, worlds, chunks, chests, players, queue, presence)
  }

  async tryClaim(worldId: string, owner: string, leaseMs: number) {
    const now = Date.now()
    try {
      const doc = await this.worlds.findOneAndUpdate(
        { _id: worldId, $or: [{ leaseUntil: { $lt: now } }, { leaseOwner: owner }, { leaseUntil: { $exists: false } }] },
        { $set: { leaseOwner: owner, leaseRoom: roomOfOwner(owner), leaseUntil: now + leaseMs } },
        { upsert: true, returnDocument: 'after' }
      )
      return doc?.leaseOwner === owner
    } catch (e) {
      // the filter did not match an existing, leased world: the upsert collides on _id
      if ((e as { code?: number }).code === 11000) return false
      throw e
    }
  }

  async renew(worldId: string, owner: string, leaseMs: number) {
    const r = await this.worlds.updateOne({ _id: worldId, leaseOwner: owner }, { $set: { leaseUntil: Date.now() + leaseMs } })
    return r.matchedCount === 1
  }

  async release(worldId: string, owner: string) {
    await this.worlds.updateOne({ _id: worldId, leaseOwner: owner }, { $set: { leaseUntil: 0, online: 0 }, $unset: { leaseOwner: '', leaseRoom: '' } })
  }

  async leaseHolder(worldId: string) {
    const d = await this.worlds.findOne({ _id: worldId }, { projection: { leaseOwner: 1, leaseUntil: 1 } })
    return d?.leaseOwner && (d.leaseUntil ?? 0) > Date.now() ? d.leaseOwner : null
  }

  async takeOver(worldId: string, from: string, to: string, leaseMs: number) {
    const r = await this.worlds.updateOne({ _id: worldId, leaseOwner: from }, { $set: { leaseOwner: to, leaseRoom: roomOfOwner(to), leaseUntil: Date.now() + leaseMs } })
    return r.matchedCount === 1
  }

  async loadWorld(worldId: string) {
    const d = await this.worlds.findOne({ _id: worldId })
    if (!d || typeof d.seed !== 'number') return null
    const rec: WorldRecord = {
      seed: d.seed,
      gen: typeof d.gen === 'number' ? d.gen : 1,
      time: d.time ?? 0,
      furnaces: d.furnaces ?? [],
      signs: d.signs ?? [],
      mobs: d.mobs ?? [],
      updatedAt: d.updatedAt ?? 0,
      version: 2,
      publicName: d.publicName,
      creator: d.creator ?? null,
      createdAt: d.createdAt,
      lastActiveAt: d.lastActiveAt,
      inviteCode: d.inviteCode,
      private: !!d.private,
      mode: worldModeOf(d.mode),
      difficulty: worldDifficultyOf(worldModeOf(d.mode), d.difficulty),
      ...(d.oneblock !== undefined && d.oneblock !== null ? { oneblock: d.oneblock } : {}),
      ...(d.sky !== undefined && d.sky !== null ? { sky: d.sky } : {})
    }
    return rec
  }

  async saveWorld(worldId: string, owner: string, rec: WorldRecord) {
    const r = await this.worlds.updateOne(
      { _id: worldId, leaseOwner: owner },
      {
        $set: {
          seed: rec.seed,
          gen: rec.gen ?? 1,
          time: rec.time,
          furnaces: rec.furnaces,
          signs: rec.signs ?? [],
          mobs: rec.mobs ?? [],
          updatedAt: rec.updatedAt,
          version: 2,
          publicName: rec.publicName,
          creator: rec.creator ?? null,
          createdAt: rec.createdAt,
          lastActiveAt: rec.lastActiveAt,
          inviteCode: rec.inviteCode,
          private: !!rec.private,
          mode: worldModeOf(rec.mode),
          difficulty: worldDifficultyOf(worldModeOf(rec.mode), rec.difficulty),
          ...(rec.oneblock !== undefined ? { oneblock: rec.oneblock } : {}),
          ...(rec.sky !== undefined ? { sky: rec.sky } : {})
        }
      }
    )
    return r.matchedCount === 1
  }

  async loadChunks(worldId: string) {
    const out: ChunkEdits[] = []
    for await (const d of this.chunks.find({ w: worldId })) {
      out.push({ cx: d.x, cz: d.z, packed: new Uint8Array(d.e.buffer) })
    }
    return out
  }

  async saveChunks(worldId: string, owner: string, chunks: ChunkEdits[]) {
    // fenced like saveWorld: only the lease holder writes this world's chunks
    if (!(await this.worlds.findOne({ _id: worldId, leaseOwner: owner }, { projection: { _id: 1 } }))) return false
    const ops: AnyBulkWriteOperation<ChunkDoc>[] = chunks.map(c => {
      const _id = `${worldId}:${c.cx}:${c.cz}`
      if (!c.packed.length) return { deleteOne: { filter: { _id } } }
      const e = new Binary(Buffer.from(c.packed.buffer, c.packed.byteOffset, c.packed.byteLength))
      return { replaceOne: { filter: { _id }, replacement: { _id, w: worldId, x: c.cx, z: c.cz, e }, upsert: true } }
    })
    for (let i = 0; i < ops.length; i += 500) await this.chunks.bulkWrite(ops.slice(i, i + 500), { ordered: false })
    return true
  }

  async loadChests(worldId: string) {
    const out: ChestRecord[] = []
    for await (const d of this.chests.find({ w: worldId })) out.push({ key: d.k, slots: d.s })
    return out
  }

  async saveChests(worldId: string, owner: string, chests: ChestRecord[]) {
    if (!(await this.worlds.findOne({ _id: worldId, leaseOwner: owner }, { projection: { _id: 1 } }))) return false
    const ops: AnyBulkWriteOperation<ChestDoc>[] = chests.map(c => {
      const _id = `${worldId}:${c.key}`
      if (!c.slots) return { deleteOne: { filter: { _id } } }
      return { replaceOne: { filter: { _id }, replacement: { _id, w: worldId, k: c.key, s: c.slots }, upsert: true } }
    })
    for (let i = 0; i < ops.length; i += 500) await this.chests.bulkWrite(ops.slice(i, i + 500), { ordered: false })
    return true
  }

  async createWorldRecord(worldId: string, rec: WorldRecord) {
    try {
      await this.worlds.insertOne({ _id: worldId, ...rec, creator: rec.creator ?? null, private: !!rec.private })
      return true
    } catch (e) {
      if ((e as { code?: number }).code === 11000) return false
      throw e
    }
  }

  async nextWorldId() {
    const d = await this.counters.findOneAndUpdate({ _id: 'world' }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: 'after' })
    return worldIdOf(d?.seq ?? 1)
  }

  async loadPlayer(worldId: string, key: string) {
    const d = await this.players.findOne({ _id: `${worldId}:${key}` })
    if (!d) return null
    const { _id, ...rec } = d
    void _id
    return rec as PlayerRecord
  }

  async savePlayer(worldId: string, key: string, rec: PlayerRecord) {
    // $set keeps the player's own menu details (nickname, pinned), which the room never sends
    await this.players.updateOne({ _id: `${worldId}:${key}` }, { $set: { ...rec, w: worldId, k: key, ...keepFor(key) } }, { upsert: true })
  }

  async claimGuest(worldId: string, guestKey: string, accountKey: string) {
    const d = await this.players.findOneAndUpdate(
      { _id: `${worldId}:${guestKey}`, usedBy: { $exists: false } },
      { $set: { usedBy: accountKey } },
      { returnDocument: 'before' }
    )
    if (!d) return null
    const { _id, ...rec } = d
    void _id
    return rec as PlayerRecord
  }

  async setOnline(worldId: string, owner: string, online: number, leftAt?: number) {
    await this.worlds.updateOne(
      { _id: worldId, leaseOwner: owner },
      { $set: { online }, ...(leftAt ? { $push: { leaves: { $each: [leftAt], $slice: -10 } } } : {}) }
    )
  }

  async worldSummaries(ids: string[]) {
    const now = Date.now()
    const out: WorldSummary[] = []
    for await (const d of this.worlds.find({ _id: { $in: ids } }, { projection: SUMMARY_FIELDS })) {
      if (typeof d.seed === 'number') out.push(summaryOf(d, now))
    }
    return out
  }

  async activeWorlds(since: number, limit: number) {
    const now = Date.now()
    const out: WorldSummary[] = []
    const cursor = this.worlds.find({ lastActiveAt: { $gte: since }, seed: { $exists: true } }, { projection: SUMMARY_FIELDS }).sort({ lastActiveAt: -1 }).limit(limit)
    for await (const d of cursor) out.push(summaryOf(d, now))
    return out
  }

  async worldsOfRooms(roomIds: string[]) {
    const now = Date.now()
    const out = new Map<string, WorldSummary>()
    const cursor = this.worlds.find({ leaseRoom: { $in: roomIds }, leaseUntil: { $gt: now } }, { projection: { ...SUMMARY_FIELDS, leaseRoom: 1 } })
    for await (const d of cursor) if (d.leaseRoom && typeof d.seed === 'number') out.set(d.leaseRoom, summaryOf(d, now))
    return out
  }

  async playerWorlds(key: string, limit: number) {
    const out: PlayerWorldEntry[] = []
    for await (const d of this.players.find({ k: key }, { projection: ENTRY_FIELDS }).limit(limit)) out.push(entryOf(d))
    return out
  }

  async setPlayerWorld(worldId: string, key: string, patch: PlayerWorldPatch) {
    const set: Partial<PlayerDoc> = {}
    const unset: Record<string, ''> = {}
    if (patch.nickname !== undefined) {
      if (patch.nickname) set.nickname = patch.nickname
      else unset.nickname = ''
    }
    if (patch.pinned !== undefined) set.pinned = patch.pinned
    const d = await this.players.findOneAndUpdate(
      { _id: `${worldId}:${key}` },
      { ...(Object.keys(set).length ? { $set: set } : {}), ...(Object.keys(unset).length ? { $unset: unset } : {}) },
      { returnDocument: 'after', projection: ENTRY_FIELDS }
    )
    return d ? entryOf({ ...d, w: d.w ?? worldId }) : null
  }

  async queueTouch(worldId: string, key: string, member: boolean, now: number) {
    // one queue at a time: waiting for this world ends waiting for any other
    await this.queue.deleteMany({ k: key, w: { $ne: worldId } })
    const d = await this.queue.findOneAndUpdate(
      { _id: `${worldId}:${key}` },
      { $set: { w: worldId, k: key, member, seen: now }, $setOnInsert: { since: now, offerUntil: 0 } },
      { upsert: true, returnDocument: 'after' }
    )
    return queueEntryOf(d!)
  }

  async queueActive(worldId: string, now: number) {
    await this.queue.deleteMany({ w: worldId, $or: [{ seen: { $lt: now - QUEUE_STALE_MS } }, { offerUntil: { $gt: 0, $lt: now } }] })
    const out: QueueEntry[] = []
    for await (const d of this.queue.find({ w: worldId })) out.push(queueEntryOf(d))
    return out
  }

  async queueOffer(worldId: string, key: string, until: number) {
    await this.queue.updateOne({ _id: `${worldId}:${key}` }, { $set: { offerUntil: until } })
  }

  async queueRemove(worldId: string, key: string) {
    await this.queue.deleteOne({ _id: `${worldId}:${key}` })
  }

  async friendInfo(key: string): Promise<FriendInfo> {
    for (let i = 0; i < 8; i++) {
      const d = await this.accounts.findOne({ _id: key }, { projection: { fc: 1, fby: 1, ffr: 1, fow: 1, fpd: 1 } })
      if (d?.fc) return { code: d.fc, friends: d.ffr ?? 0, owed: d.fow ?? 0, paid: d.fpd ?? 0, usedCode: !!d.fby }
      try {
        // only while it has none: two first asks at once keep one code (the other's insert clashes on _id)
        await this.accounts.updateOne({ _id: key, fc: { $exists: false } }, { $set: { fc: newFriendCode() } }, { upsert: true })
      } catch (e) {
        // a code another account has, or the other ask won: read again
        if (!isDuplicate(e)) throw e
      }
    }
    throw new Error('no free friend code')
  }

  async friendUse(key: string, code: string, reward: number, maxFriends: number): Promise<FriendUse> {
    const me = await this.accounts.findOne({ _id: key }, { projection: { fc: 1, fby: 1 } })
    if (me?.fby) return 'used'
    if (me?.fc === code) return 'own'
    const friend = await this.accounts.findOne({ fc: code }, { projection: { _id: 1, fby: 1 } })
    if (!friend) return 'unknown'
    if (friend._id === key) return 'own'
    if (friend.fby === key) return 'mutual'
    try {
      // once ever: only while this account entered none (one that has: the insert clashes on _id)
      await this.accounts.updateOne({ _id: key, fby: { $exists: false } }, { $set: { fby: friend._id }, $inc: { fow: reward } }, { upsert: true })
    } catch (e) {
      if (isDuplicate(e)) return 'used'
      throw e
    }
    // the friend: one more friend, the jade only for the first maxFriends (one $set sees the values before it)
    await this.accounts.updateOne({ _id: friend._id }, [
      {
        $set: {
          ffr: { $add: [{ $ifNull: ['$ffr', 0] }, 1] },
          fow: { $add: [{ $ifNull: ['$fow', 0] }, { $cond: [{ $lt: [{ $ifNull: ['$ffr', 0] }, maxFriends] }, reward, 0] }] }
        }
      }
    ])
    return 'ok'
  }

  async friendClaim(key: string) {
    // all that is owed marked handed out in one step: the copy before says how much that was
    const before = await this.accounts.findOneAndUpdate(
      { _id: key, $expr: { $gt: [{ $ifNull: ['$fow', 0] }, { $ifNull: ['$fpd', 0] }] } },
      [{ $set: { fpd: { $ifNull: ['$fow', 0] } } }],
      { returnDocument: 'before', projection: { fow: 1, fpd: 1 } }
    )
    return before ? Math.max(0, (before.fow ?? 0) - (before.fpd ?? 0)) : 0
  }

  async queueCounts(worldIds: string[], now: number) {
    const out = new Map<string, number>()
    const rows = this.queue.aggregate<{ _id: string; n: number }>([
      { $match: { w: { $in: worldIds }, seen: { $gte: now - QUEUE_STALE_MS } } },
      { $group: { _id: '$w', n: { $sum: 1 } } }
    ])
    for await (const r of rows) out.set(r._id, r.n)
    return out
  }

  async playPing(id: string, now: number) {
    await this.presence.updateOne({ _id: id }, { $set: { at: new Date(now) } }, { upsert: true })
  }

  async playersSince(since: number) {
    return this.presence.countDocuments({ at: { $gte: new Date(since) } })
  }

  async playersInWorlds(now: number) {
    const [r] = await this.worlds
      .aggregate<{ n: number }>([{ $match: { leaseUntil: { $gt: now }, online: { $gt: 0 } } }, { $group: { _id: null, n: { $sum: '$online' } } }])
      .toArray()
    return r?.n ?? 0
  }

  async accountSaves(key: string) {
    const docs = await this.saves.find({ k: key }, { projection: { data: 0 } }).toArray()
    return docs.map(saveItemOf).sort((a, b) => b.meta.lastPlayed - a.meta.lastPlayed)
  }

  async loadAccountSave(key: string, id: string): Promise<AccountSave | null> {
    const d = await this.saves.findOne({ _id: `${key}|${id}` })
    if (!d || d.deleted) return null
    return { ...saveItemOf(d), gz: d.gz, device: d.device, upload: d.upload, parts: d.parts, ...(d.data ? { data: bytesOf(d.data) } : {}) }
  }

  async putSavePart(key: string, id: string, upload: string, n: number, data: Uint8Array, now: number) {
    await this.saveParts.updateOne(
      { _id: `${key}|${id}|${upload}|${n}` },
      { $set: { s: `${key}|${id}`, u: upload, n, data: binaryOf(data), at: new Date(now) } },
      { upsert: true }
    )
  }

  async loadSavePart(key: string, id: string, upload: string, n: number) {
    const d = await this.saveParts.findOne({ _id: `${key}|${id}|${upload}|${n}` })
    return d ? bytesOf(d.data) : null
  }

  async putAccountSave(key: string, id: string, base: number, save: { meta: AccountSaveMeta; device: string } & AccountSaveBody, now: number) {
    const _id = `${key}|${id}`
    const cur = await this.saves.findOne({ _id }, { projection: { updatedAt: 1, device: 1, renamedAt: 1, meta: 1, deleted: 1, dataAt: 1 } })
    // written by another device since this device's copy (a rename alone is not): nothing is overwritten
    if (cur && cur.updatedAt !== base && dataAtOf(cur) !== base && cur.device !== save.device) return 'conflict'
    if (!save.data && (await this.saveParts.countDocuments({ s: _id, u: save.upload, n: { $lt: save.parts } })) < save.parts) return 'missing'
    const updatedAt = Math.max(now, (cur?.updatedAt ?? 0) + 1)
    // renamed (on any device) since that copy: the new name stays
    const meta = cur && (cur.renamedAt ?? 0) > base ? { ...save.meta, name: cur.meta.name } : save.meta
    const set = { k: key, i: id, meta, updatedAt, dataAt: updatedAt, size: save.size, gz: save.gz, device: save.device, upload: save.upload, parts: save.parts, deleted: false }
    if (cur) {
      const r = save.data
        ? await this.saves.updateOne({ _id, updatedAt: cur.updatedAt }, { $set: { ...set, data: binaryOf(save.data) } })
        : await this.saves.updateOne({ _id, updatedAt: cur.updatedAt }, { $set: set, $unset: { data: '' } })
      if (!r.matchedCount) return 'conflict'
    } else {
      try {
        await this.saves.insertOne({ _id, ...set, ...(save.data ? { data: binaryOf(save.data) } : {}) })
      } catch {
        return 'conflict'
      }
    }
    // this upload's pieces stay for good; every other upload's go (the copy before, any left half done)
    if (!save.data) await this.saveParts.updateMany({ s: _id, u: save.upload }, { $unset: { at: '' } })
    await this.saveParts.deleteMany({ s: _id, u: { $ne: save.data ? '' : save.upload } })
    return updatedAt
  }

  async renameAccountSave(key: string, id: string, name: string, now: number) {
    const _id = `${key}|${id}`
    const cur = await this.saves.findOne({ _id }, { projection: { updatedAt: 1, deleted: 1, dataAt: 1 } })
    if (!cur || cur.deleted) return null
    const updatedAt = Math.max(now, cur.updatedAt + 1)
    await this.saves.updateOne({ _id }, { $set: { 'meta.name': name, renamedAt: updatedAt, updatedAt, dataAt: dataAtOf(cur) } })
    return updatedAt
  }

  async deleteAccountSave(key: string, id: string, device: string, now: number) {
    const _id = `${key}|${id}`
    const cur = await this.saves.findOne({ _id }, { projection: { updatedAt: 1 } })
    if (!cur) return
    await this.saves.updateOne({ _id }, { $set: { deleted: true, size: 0, parts: 0, upload: '', device, updatedAt: Math.max(now, cur.updatedAt + 1) }, $unset: { data: '', dataAt: '' } })
    await this.saveParts.deleteMany({ s: _id })
  }

  async close() {
    await this.client.close()
  }
}
