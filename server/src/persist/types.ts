/**
 * What the server keeps between restarts, and the storage interface both
 * back ends (MongoDB on Boxity hosting, files locally) implement.
 *
 * Block edits are stored per chunk (3 bytes per edit, see VoxelWorld.packChunkEdits)
 * and only chunks that changed are written, so saving a big world stays cheap.
 */
import type { FurnaceData } from '../sim/furnace.ts'
import type { Waypoint } from '../sim/waypoints.ts'
import type { SavedMob } from '../sim/mobs.ts'
import { difficultyOf, type Difficulty } from '../sim/difficulty.ts'

export type WorldRecord = {
  seed: number
  /** world generation version: 2 = the finer biomes and structures (content phase 7); missing = 1 */
  gen?: number
  /** world time in seconds */
  time: number
  /** the sky's clock when a night slept through moved it (sim/skyclock.ts); missing: the plain clock */
  sky?: unknown
  furnaces: [string, FurnaceData][]
  /** fed, bred and tamed animals (they never despawn) */
  mobs?: SavedMob[]
  updatedAt: number
  version: 2
  /** name the creator gave the world (shown when a player has no nickname for it) */
  publicName?: string
  /** account key of the player who created it (null = made by the server) */
  creator?: string | null
  createdAt?: number
  /** last time anyone played in it (worlds idle 14 days drop out of Quick Play) */
  lastActiveAt?: number
  /** secret part of the creator's invite code ("W05-7KQ" -> "7KQ"); only the creator is shown it */
  inviteCode?: string
  /** a private server: never in Browse / Quick Play; only its creator, members and people with the
   * invite code (its "server address", W05-7KQ) get in */
  private?: boolean
  /** its game mode, chosen when it was made (missing = survival: every world from before creative) */
  mode?: WorldMode
  /** a Survival world's difficulty, chosen by its creator when it was made and never changed (missing = normal) */
  difficulty?: Difficulty
  /** what is written on signs: ["x,y,z", lines] (sim/signs.ts) */
  signs?: [string, string[]][]
  /** One Block worlds: the players' islands (sim/oneblock.ts OneBlock.toJSON) */
  oneblock?: unknown
}
/** 'plots': Build Ground (sim/ground.ts; the id is the first version's, Plot Build), the game's one mode since 2026-12-16; the others are older worlds' */
export type WorldMode = 'survival' | 'creative' | 'oneblock' | 'plots'
/** a stored / sent mode, cleaned (anything else is survival) */
export const worldModeOf = (m: unknown): WorldMode => (m === 'creative' || m === 'oneblock' || m === 'plots' ? m : 'survival')
/** a stored / sent difficulty for a world of this mode (only Survival can be Peaceful) */
export const worldDifficultyOf = (mode: WorldMode, d: unknown): Difficulty => (mode === 'survival' ? difficultyOf(d) : 'normal')

/** invite secrets: 3 characters without look-alikes (no 0/O, 1/I) */
export const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export const newInviteCode = () => {
  let s = ''
  for (let i = 0; i < 3; i++) s += INVITE_ALPHABET[Math.floor(Math.random() * INVITE_ALPHABET.length)]
  return s
}

/** an account's friend code (Invite a friend, api/refer.ts): 6 characters of the same alphabet */
export const FRIEND_CODE_RE = new RegExp(`^[${INVITE_ALPHABET}]{6}$`)
export const newFriendCode = () => {
  let s = ''
  for (let i = 0; i < 6; i++) s += INVITE_ALPHABET[Math.floor(Math.random() * INVITE_ALPHABET.length)]
  return s
}
/** an account's side of Invite a friend */
export type FriendInfo = {
  code: string
  /** friends who entered this account's code */
  friends: number
  /** jade earned in all (as the friend and as the one who invited) and jade handed out of it */
  owed: number
  paid: number
  /** this account entered a friend's code already (once only) */
  usedCode: boolean
}
/** what entering a friend's code did */
export type FriendUse = 'ok' | 'own' | 'mutual' | 'used' | 'unknown'

/** what the menus show about a world; online counts only while its room holds the lease */
export type WorldSummary = {
  worldId: string
  publicName: string
  online: number
  creator: string | null
  inviteCode: string
  /** a private server (see WorldRecord.private) */
  private: boolean
  mode: WorldMode
  difficulty: Difficulty
  lastActiveAt: number
  /** when players last left (newest last, at most 10): the queue's wait estimate */
  leaves: number[]
}

/** a queued player whose menu stopped asking for this long has left the queue */
export const QUEUE_STALE_MS = 30_000

/** one player waiting for a seat in a full world */
export type QueueEntry = {
  worldId: string
  key: string
  /** members go first */
  member: boolean
  /** when they started waiting */
  since: number
  /** when their menu last asked (they leave the queue when it stops) */
  seen: number
  /** a seat is held for them until then (0 = none) */
  offerUntil: number
}

/** a player's own details of a world they played (private: only they see them) */
export type PlayerWorldEntry = {
  worldId: string
  /** their private name for the world ('' = none) */
  nickname: string
  pinned: boolean
  lastPlayed: number
  playtime: number
  /** invited by the creator (members also by playtime or as the creator: see rooms/seats.ts) */
  member: boolean
  /** last visit (while queued for another world); visits do not change lastPlayed */
  lastVisited: number
}
/** what a player may change about their own entry */
export type PlayerWorldPatch = { nickname?: string; pinned?: boolean }

/** the room id part of a lease owner ("host|pid|room") */
export const roomOfOwner = (owner: string) => owner.split('|')[2] ?? ''

/** permanent multiplayer world ids: W01, W02, ... W100 */
export const WORLD_ID_RE = /^W\d{2,6}$/
export const worldIdOf = (n: number) => `W${String(n).padStart(2, '0')}`

/** one chunk's edits, packed (3 bytes per edit) */
export type ChunkEdits = { cx: number; cz: number; packed: Uint8Array }

/** one chest's contents ("x,y,z" key; slots null = the chest is gone) */
export type ChestRecord = { key: string; slots: unknown[] | null }

export type PlayerRecord = {
  inventory: { slots: unknown[]; selected: number }
  survival: { health: number; hunger: number; saturation: number } | null
  /** feet position */
  pos: { x: number; y: number; z: number } | null
  /** the player's waypoints in this world */
  waypoints?: Waypoint[]
  /** head block of the player's bed (respawn point) */
  bed?: { x: number; y: number; z: number } | null
  /** the job taken from the townsfolk (sim/jobs.ts Job), none when missing */
  job?: unknown
  /** seconds played in this world (membership: 2 hours) */
  playtime?: number
  /** last time the player was in this world */
  lastPlayed?: number
  updatedAt: number
  /** set when a guest's progress was handed to an account (never handed out twice) */
  usedBy?: string
  /** the player's private name for this world and whether it is pinned (set from the menu, never by the room) */
  nickname?: string
  pinned?: boolean
  /** joined with the creator's invite code: a member of this world */
  member?: boolean
  /** last visit (lastPlayed stays: visiting does not change the world played last) */
  lastVisited?: number
}

/** a single player world kept in its player's account, so My World shows it on every device signed in to it */
export type AccountSaveMeta = {
  name: string
  mode: WorldMode
  difficulty: Difficulty
  seed: number
  created: number
  lastPlayed: number
  /** seconds played */
  playTime: number
  /** small picture of the last view (a data URL; '' = none) */
  thumb: string
}
/**
 * what the list says about one (deleted: gone; kept so the other devices let their copy go too). dataAt:
 * when the world itself last changed (a rename changes only updatedAt): a copy from then is not behind
 */
export type AccountSaveItem = { id: string; meta: AccountSaveMeta; updatedAt: number; dataAt: number; size: number; deleted?: boolean }
/**
 * Where its data is: the game's backup file (gzipped when gz; the server never reads it) in `parts`
 * pieces of an upload (each under the hosting's 1 MB request limit), the one piece inline in `data`.
 */
export type AccountSaveBody = { gz: boolean; size: number; upload: string; parts: number; data?: Uint8Array }
export type AccountSave = AccountSaveItem & AccountSaveBody & { device: string }
/** single player world ids as the game makes them ("w" + base 36) */
export const SAVE_ID_RE = /^w[0-9a-z]{6,24}$/
/** an upload's id (random, from the client) and a device's id */
export const SAVE_TOKEN_RE = /^[A-Za-z0-9_-]{6,40}$/

export interface Store {
  readonly kind: 'mongo' | 'file'
  /** Take the lease on a world (only one room may write it). True when this owner holds it now. */
  tryClaim(worldId: string, owner: string, leaseMs: number): Promise<boolean>
  /** Extend the lease; false when another owner took it over. */
  renew(worldId: string, owner: string, leaseMs: number): Promise<boolean>
  release(worldId: string, owner: string): Promise<void>
  /** current lease owner (null when free) */
  leaseHolder(worldId: string): Promise<string | null>
  /** move a lease from `from` (a crashed process) to `to`, only if `from` still holds it */
  takeOver(worldId: string, from: string, to: string, leaseMs: number): Promise<boolean>
  loadWorld(worldId: string): Promise<WorldRecord | null>
  /** Save only while holding the lease; false when the lease was lost. */
  saveWorld(worldId: string, owner: string, rec: WorldRecord): Promise<boolean>
  /** every edited chunk of a world */
  loadChunks(worldId: string): Promise<ChunkEdits[]>
  /** write these chunks (replacing them) while holding the lease; false when the lease was lost */
  saveChunks(worldId: string, owner: string, chunks: ChunkEdits[]): Promise<boolean>
  /** every chest of a world */
  loadChests(worldId: string): Promise<ChestRecord[]>
  /** write / delete these chests while holding the lease; false when the lease was lost */
  saveChests(worldId: string, owner: string, chests: ChestRecord[]): Promise<boolean>
  loadPlayer(worldId: string, key: string): Promise<PlayerRecord | null>
  savePlayer(worldId: string, key: string, rec: PlayerRecord): Promise<void>
  /** A new permanent world id (W01, W02, ...), never handed out twice. */
  nextWorldId(): Promise<string>
  /** Save a brand-new world record under this id (no lease: its first room claims it); false if the id is taken. */
  createWorldRecord(worldId: string, rec: WorldRecord): Promise<boolean>
  /** Hand a guest's progress to an account once: marks it used and returns it (null if none / used). */
  claimGuest(worldId: string, guestKey: string, accountKey: string): Promise<PlayerRecord | null>
  /** players online in a world (written by its room while it holds the lease); leftAt: a player just left */
  setOnline(worldId: string, owner: string, online: number, leftAt?: number): Promise<void>
  /** these worlds (unknown ids are left out) */
  worldSummaries(ids: string[]): Promise<WorldSummary[]>
  /** worlds played since `since` (ms), most recently active first */
  activeWorlds(since: number, limit: number): Promise<WorldSummary[]>
  /** the world each live room runs (rooms not found are left out) */
  worldsOfRooms(roomIds: string[]): Promise<Map<string, WorldSummary>>
  /** the worlds this player has progress in, with their private details */
  playerWorlds(key: string, limit: number): Promise<PlayerWorldEntry[]>
  /** change a player's private details of a world they played (null = they never played it) */
  setPlayerWorld(worldId: string, key: string, patch: PlayerWorldPatch): Promise<PlayerWorldEntry | null>
  /** join a world's queue or say "still waiting" (a player waits for one world at a time) */
  queueTouch(worldId: string, key: string, member: boolean, now: number): Promise<QueueEntry>
  /** who is waiting for a world; players gone quiet or with an expired offer are dropped */
  queueActive(worldId: string, now: number): Promise<QueueEntry[]>
  /** hold a seat for a queued player until `until` */
  queueOffer(worldId: string, key: string, until: number): Promise<void>
  queueRemove(worldId: string, key: string): Promise<void>
  /** players waiting per world (worlds without a queue are left out) */
  queueCounts(worldIds: string[], now: number): Promise<Map<string, number>>
  /** a player is in a single player world right now: one ping a minute from a random per-visit id, never an account */
  playPing(id: string, now: number): Promise<void>
  /** how many different ids pinged since `since` (ms) */
  playersSince(since: number): Promise<number>
  /** an account's friend code and invites (the code is made on the first ask) */
  friendInfo(key: string): Promise<FriendInfo>
  /**
   * An account enters a friend's code (once ever): both get `reward` jade owed; the friend who
   * invited only for their first `maxFriends` friends. Not their own code, nor the code of the one
   * they invited (two accounts paying each other).
   */
  friendUse(key: string, code: string, reward: number, maxFriends: number): Promise<FriendUse>
  /** jade owed and not handed out yet, marked handed out now (0: none) */
  friendClaim(key: string): Promise<number>
  /** players connected to multiplayer worlds right now (each room's own count, while its lease holds) */
  playersInWorlds(now: number): Promise<number>
  /** an account's single player worlds (no data; deleted ones too, marked), most recently played first */
  accountSaves(key: string): Promise<AccountSaveItem[]>
  /** one of them with where its data is (null: none, or deleted) */
  loadAccountSave(key: string, id: string): Promise<AccountSave | null>
  /** one piece of an upload (kept a day unless the upload is put in place) */
  putSavePart(key: string, id: string, upload: string, n: number, data: Uint8Array, now: number): Promise<void>
  /** a piece of a saved world (null: none) */
  loadSavePart(key: string, id: string, upload: string, n: number): Promise<Uint8Array | null>
  /**
   * Put an upload in place (its pieces sent before, or the one piece inline), unless another device
   * wrote the world since the copy this one comes from (`base`: the updatedAt of that copy, 0 for
   * none): then 'conflict' and nothing changes; 'missing' when a piece never came. Its new updatedAt
   * otherwise. A rename made since `base` keeps its name.
   */
  putAccountSave(
    key: string,
    id: string,
    base: number,
    save: { meta: AccountSaveMeta; device: string } & AccountSaveBody,
    now: number
  ): Promise<number | 'conflict' | 'missing'>
  /** a new name for a live one: its new updatedAt (null: none) */
  renameAccountSave(key: string, id: string, name: string, now: number): Promise<number | null>
  /** delete one: its data goes, a marker stays (other devices let their copy go) */
  deleteAccountSave(key: string, id: string, device: string, now: number): Promise<void>
  close(): Promise<void>
}
