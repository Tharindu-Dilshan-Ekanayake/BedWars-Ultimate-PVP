import { Room, matchMaker, type Client, type AuthContext } from 'colyseus'
import { FurnaceState, ItemState, MobState, PlayerState, WorldState } from './schema/WorldState.ts'
import {
  deviceGuestKey,
  guestPlayer,
  verifyGameToken,
  type VerifiedPlayer
} from '../bloxity/auth.ts'
import { sanitizeEquipped, sanitizeProportions } from '../bloxity/equipped.ts'
import { VoxelWorld, chunkKey, chunkOf, packChunkSet } from '../sim/voxel.ts'
import { GameSession } from '../sim/session.ts'
import { GEN_GROUND, GEN_LATEST, GEN_VOID, findWorldSpawn, generateChunk, spawnSpot } from '../sim/worldgen.ts'
import { LAYOUT_SPAN, LOBBY_SPAWN, ROOM_SEATS, STARTER_HOTBAR, chunkInLayout } from '../sim/ground.ts'
import Inventory, { HOTBAR_SIZE, applyInvOp, type InvOp, type ItemStack } from '../sim/inventory.ts'
import { ACT_MASK, CHUNK, EYE_HEIGHT, HEIGHT } from '../sim/constants.ts'
import { mobFlags, mobVariant, type SimPlayer } from '../sim/mobs.ts'
import type { FurnaceData, FurnaceSlot } from '../sim/furnace.ts'
import { cleanWaypoints, type Waypoint } from '../sim/waypoints.ts'
import { DEFAULT_WORLD, getStore, newInviteCode, worldDifficultyOf, worldModeOf, WORLD_ID_RE, type ChestRecord, type ChunkEdits, type PlayerRecord, type Store, type WorldRecord } from '../persist/index.ts'
import { StateView } from '@colyseus/schema'
import type { ChestView } from '../sim/session.ts'
import { isDaytime } from '../sim/time.ts'
import { FRIEND_ITEM } from '../sim/refer.ts'
import { cleanSkyClock, skyPlain } from '../sim/skyclock.ts'
import { hostname } from 'node:os'
import { ACTIVE_MS, AFK_MS, MAX_ONLINE, isMember, mayTakeSeat } from './seats.ts'
import { roomStats, statsEnabled, type RoomStats } from '../api/stats.ts'
import { ChatLimiter, cleanChat, type ChatLine } from '../sim/chat.ts'
import { packSign } from '../sim/signs.ts'
import { TEAM_MAX, islandView, type IslandView, type IsleList } from '../sim/oneblock.ts'
import { knobValues, knobsMessage, onKnobsChange } from '../events.ts'

/** tick times kept for load tests (GET /api/stats): the last TICK_RING ticks */
const TICK_RING = 1200

// max edited blocks one world keeps (~36 bytes each in memory: 2M = ~70 MB, ~6 MB stored)
const MAX_EDITS = 2_000_000
// chunk edit requests: chunks per message, and how far from the player / spawn (in chunks)
const MAX_CHUNKS_PER_REQUEST = 400
const CHUNK_REQUEST_RANGE = 16
// per-player chunk budget: refills 300 chunks / s, bursts up to 1200 (a full view area is ~300)
const CHUNK_RATE = 300
const CHUNK_BURST = 1200
// Boxity emote catalogue ids are 24-char hex strings
const EMOTE_ID_RE = /^[a-f0-9]{24}$/i
/** Invite a friend: a browser asks for waiting jade this often at most */
const REFER_GAP_MS = 3000
// simulation step (ms)
const SIM_STEP = 100
const envNumber = (name: string, fallback: number) => {
  const v = Number(process.env[name])
  return Number.isFinite(v) && v > 0 ? v : fallback
}
// 1 world = 1 room: the world (W01, W02, ...) is permanent, its room lives while players are in it
const LEASE_MS = 60_000
/** autosave of what changed (and on every leave) */
const SAVE_EVERY_MS = envNumber('WORLD_SAVE_SECONDS', 60) * 1000
/** the room stays this long after the last player left (a quick rejoin skips loading), saved already */
const EMPTY_CLOSE_MS = envNumber('WORLD_EMPTY_CLOSE_SECONDS', 30) * 1000
// interest management: what each player receives (blocks); views refresh every VIEW_TICKS sim steps
const PLAYER_VIEW = 128
const MOB_VIEW = 64
const ITEM_VIEW = 48
const FURNACE_VIEW = 24
/** block changes / explosions reach players this close (a client never holds chunks farther away) */
const BLOCK_RANGE = 192
/**
 * Build Ground: everyone sees the whole layout ("not a big map: the players should see all the ground",
 * 2026-12-16), so every player, every block change and every chunk's edits reach everyone in the room
 * (8 at most): this reaches across the layout from any corner (sim/ground.ts LAYOUT_SPAN)
 */
const LAYOUT_VIEW = LAYOUT_SPAN + 16
const LAYOUT_CHUNKS = Math.ceil(LAYOUT_VIEW / CHUNK)
const ARROW_RANGE = 96
const VIEW_TICKS = 5
/** close codes the game uses (Colyseus keeps 4000-4003 and 4010): the client never rejoins after these */
export const CLOSE_REPLACED = 4101 // the same account joined this world again (another tab / device)
export const CLOSE_AFK = 4102 // idle too long: kicked to free the seat
/** a world is refused (not run as a temporary world) for these reasons */
class WorldUnavailable extends Error {}

/** the eye and yaw; also the pitch, ACT_* flags and the swing counter (for others' animations) */
type MoveMessage = { x: number; y: number; z: number; ry: number; rx?: number; f?: number; sw?: number }
type BreakMessage = { seq?: number; x: number; y: number; z: number }
type PlaceMessage = { seq?: number; x: number; y: number; z: number; id: number }
type AvatarMessage = { equipped?: unknown; proportions?: unknown }
type EmoteMessage = { id?: string }
type AttackMessage = { seq?: number; mobId?: number; crit?: boolean }
type AttackPlayerMessage = { seq?: number; target?: string; crit?: boolean }
type TradeMessage = { seq?: number; mobId?: number; index?: number }
type RideMessage = { push?: unknown }
/** a bow shot: the look direction and how far the bow was drawn (0..1) */
type ShootMessage = { seq?: number; dx?: number; dy?: number; dz?: number; power?: number }
type GuardMessage = { on?: boolean; ry?: number }
type SeqMessage = { seq?: number }
type DeadMessage = { seq?: number; dead?: boolean }
type InvMessage = { seq?: number; op?: InvOp }
type FurnaceMessage = { seq?: number; rid?: number; key?: string; op?: string; slot?: string; invIndex?: number }
type StatsMessage = { health?: number; hunger?: number; saturation?: number }
/** flat [cx, cz, cx, cz, ...] */
type ChunksMessage = { c?: unknown }
type WaypointsMessage = { list?: unknown }
type ChestOpenMessage = { key?: unknown }
type UseMessage = { seq?: number; x: number; y: number; z: number }
type SleepMessage = { x?: unknown; y?: unknown; z?: unknown }
/** all players asleep this long: the night is skipped */
const SLEEP_SECONDS = 2.5

/** What the client may send when joining. Nothing here is trusted as an identity. */
export type JoinOptions = {
  /** Legion.SDK.auth.getToken() - verified with Boxity in onAuth */
  token?: string
  /** display name for Boxity guests (display only) */
  guestName?: string
  /** a guest's secret kept by their browser: their progress comes back next visit (bloxity/auth.ts deviceGuestKey) */
  guestKey?: string
  equipped?: unknown
  proportions?: unknown
  /** the world to play (W01...); a missing one means the default world */
  worldId?: string
  /** make a new world (Colyseus create): it gets the next free id */
  createWorld?: boolean
  /** a new world's public name */
  publicName?: string
  /** a new world is a private server (with createWorld) */
  privateWorld?: boolean
  /** a new world's game mode (with createWorld): 'creative', 'oneblock', else survival */
  mode?: string
  /** a new Survival world's difficulty (with createWorld): 'peaceful', else normal; never changed later */
  difficulty?: string
  /** secret part of the creator's invite code ("W05-7KQ" -> "7KQ"); a wrong one is refused, a right one makes a member */
  invite?: string
  /** a visit while waiting for another world: the world played last stays the same */
  visit?: boolean
}

/** server-side state of one connected player */
type PlayerData = {
  /** persistence key: 'legion_<account id>', or 'guest_<hash>' for a guest whose browser keeps a guest secret; null: a guest for one visit */
  key: string | null
  inv: Inventory
  survival: PlayerRecord['survival']
  /** last inventory-changing message applied (the browser replays newer ones) */
  seq: number
  invDirty: boolean
  saveDirty: boolean
  /** chunk requests left (token bucket, see CHUNK_RATE) and when it was last refilled */
  chunkTokens: number
  chunkAt: number
  waypoints: Waypoint[]
  /** the chest this player has open ("x,y,z"), null when none */
  openChest: string | null
  /** Invite a friend: jade being handed out (one at a time), and when it was last asked for */
  referBusy?: boolean
  referAt?: number
  /** the head block of their bed (respawn point), null = world spawn */
  bed: { x: number; y: number; z: number } | null
  /** lying in a bed right now */
  sleeping: boolean
  /** seconds played in this world before this session, and when this session started */
  playtimeBase: number
  sessionStart: number
  /** joined with the creator's invite code (saved: a member of this world) */
  invited: boolean
  /** a visit: lastPlayed stays lastPlayedBase */
  visit: boolean
  /** the raid bar last sent (JSON; '' = none) */
  raidSent?: string
  /** the boss bar last sent (JSON; '' = none) */
  bossSent?: string
  /** content phase 11: riding a cart and pushing it the way they look (x, z), or not */
  push?: [number, number]
  lastPlayedBase: number
  /** last input (moving, looking, mining...): idle players are kicked to free the seat */
  lastInput: number
  afkWarned: boolean
  /** the inventory's seenVersion last sent to the browser (Recipe Book unlocks) */
  seenSent: number
  /** survival: where this player (re)starts without a bed (picked apart from the others), else the world spawn */
  spawn?: { x: number; y: number; z: number } | null
  /** just (re)spawned: other players' blows do nothing until then (ms; hitting someone ends it) */
  protectUntil?: number
  /** the last player who hit them and when (ms): named if they die soon after */
  lastHit?: { name: string; at: number } | null
}

/** survival spawns: a spot this far from the world spawn (blocks, picked at random), as far from everyone
 *  else alive as it can find (at least SPAWN_APART when it can, in SPAWN_TRIES tries) */
const SPAWN_MIN = 24
const SPAWN_SPREAD = 220
const SPAWN_APART = 64
const SPAWN_TRIES = 60
/** creative: every player's place for everyone's map this often (s; the state only holds players within PLAYER_VIEW) */
const MAP_PLAYERS_EVERY = 2
/** after a (re)spawn other players cannot hurt you for this long (ms) */
const SPAWN_GUARD_MS = 4000
/** a death this soon after another player's blow names them (ms) */
const KILL_CREDIT_MS = 10000

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && Math.abs(v) < 1e7
/** One Block: how long an invite to an island's team stands (ms) */
const ISLE_INVITE_MS = 60_000
/** how far from a player's eye a sign they write on may be (blocks) */
const SIGN_REACH = 8
const cleanBed = (v: unknown): PlayerData['bed'] => {
  const b = v as { x?: unknown; y?: unknown; z?: unknown } | null
  return b && Number.isInteger(b.x) && Number.isInteger(b.y) && Number.isInteger(b.z) ? { x: b.x as number, y: b.y as number, z: b.z as number } : null
}
/** a block's "x,y,z", or a cart's container ("c...", content phase 11) */
const KEY_RE = /^(-?\d+,-?\d+,-?\d+|c[0-9a-z]{1,16})$/
const clamp = (v: unknown, lo: number, hi: number, fallback: number) => (isNum(v) ? Math.min(hi, Math.max(lo, v)) : fallback)

/** lease owner id: host | process | room */
const HOST = hostname()
const pidAlive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as { code?: string }).code === 'EPERM'
  }
}
/** a lease left behind by a crashed server process on this machine / pod */
const isDeadLocalOwner = (owner: string) => {
  const [host, pid] = owner.split('|')
  const n = Number(pid)
  return host === HOST && Number.isInteger(n) && n !== process.pid && !pidAlive(n)
}

export class WorldRoom extends Room<{ state: WorldState; auth: VerifiedPlayer }> {
  // ROOM SIZE (players per match). The deploy sends the same number as seatCap (.github/workflows/deploy.yml):
  // the matchmaker fills a pod to it, then starts the next one.
  // Build Ground (the game's one mode): ROOM_SEATS players a room, all on the one ground
  maxClients = ROOM_SEATS
  // closed by the empty-room timer after saving (see onLeave)
  autoDispose = false
  // ~20 state patches / second
  patchRate = 50
  maxMessagesPerSecond = 60
  /** errors already logged this minute (onUncaughtException), so a bug repeating every tick cannot flood the log */
  private errorLog = { at: 0, count: 0 }

  /**
   * A bug in the game tick, a timer, onLeave or onDispose: Colyseus catches it here instead of letting it
   * reach the process (which would shut down every world on this server). The room keeps running; the
   * error is logged (at most 20 a minute, then a count).
   */
  onUncaughtException(err: Error, methodName: string) {
    // a refused create / join (world full, open elsewhere, no seat) is passed on to the player, not a bug
    if (methodName === 'onCreate' || methodName === 'onAuth' || methodName === 'onJoin') return
    const now = Date.now()
    if (now - this.errorLog.at > 60_000) {
      if (this.errorLog.count > 20) console.error(`[world] ${this.worldId}: ${this.errorLog.count - 20} more errors in the last minute`)
      this.errorLog = { at: now, count: 0 }
    }
    if (++this.errorLog.count <= 20) console.error(`[world] ${this.worldId}: error in ${methodName}:`, err?.stack ?? err)
  }

  state = new WorldState()
  world!: VoxelWorld
  session!: GameSession
  spawn = { x: 8.5, y: 64, z: 8.5 }
  private simPlayers: SimPlayer[] = []
  private lastHurt = new Map<number, number>()
  private players = new Map<string, PlayerData>()

  // persistence
  private store: Store | null = null
  private worldId = ''
  private owner = ''
  /** this room holds the world lease and may save it */
  private persistent = false
  private worldDirty = false
  /** the player whose own chest action is being applied (they get it with their ack) */
  private chestActor = ''
  /** the world's lasting details (saved with it) */
  private meta: Pick<WorldRecord, 'publicName' | 'creator' | 'createdAt' | 'lastActiveAt' | 'inviteCode' | 'private' | 'mode' | 'difficulty'> = {}
  /** a creative world: nothing runs out or wears, no drops, monsters leave players alone */
  private get creative() {
    return this.meta.mode === 'creative' || this.meta.mode === 'plots'
  }
  /** a Build Ground world (the lobby, the gate and one ground the whole room builds on: sim/ground.ts) */
  private get groundWorld() {
    return this.state.gen === GEN_GROUND
  }
  /** the players this world seats: Build Ground's ROOM_SEATS, older worlds MAX_ONLINE */
  private get seatCap() {
    return this.groundWorld ? ROOM_SEATS : MAX_ONLINE
  }
  /** a One Block world (a void, every player on an island of their own: sim/oneblock.ts) */
  private get oneBlockWorld() {
    return this.state.gen === GEN_VOID
  }
  /** whose island a player plays: their progress key (a guest without one: theirs is let go when they leave) */
  private isleOwner(sessionId: string) {
    return this.players.get(sessionId)?.key ?? `guest:${sessionId}`
  }
  /** One Block: visitors on another island's ground (by session): ghosts, kept out of everyone else's view */
  private ghosts = new Set<string>()
  /** a player's ghost state follows where they stand (called as they move): hidden from the others at once, shown again when they are home */
  private updateGhost(id: string, p: { x: number; z: number }) {
    if (!this.oneBlockWorld) return
    const now = this.session.isleVisiting(p.x, p.z, this.isleOwner(id))
    if (now === this.ghosts.has(id)) return
    if (!now) {
      this.ghosts.delete(id)
      this.reveal(this.state.players.get(id)!, p.x, p.z, PLAYER_VIEW)
      return
    }
    this.ghosts.add(id)
    const me = this.state.players.get(id)
    if (me) for (const c of this.clients) if (c.sessionId !== id) c.view?.remove(me as never)
  }
  /** One Block: when each player last asked for Repair / a fetch back (a few a second at most) */
  private isleAt = new Map<string, number>()
  /** One Block: open invites to an island's team, by the invited player's session (the owner's key, who sent it, when) */
  private isleInvites = new Map<string, { owner: string; from: string; at: number }>()
  /** a player's name as others see it */
  private nameOf(sessionId: string) {
    const p = this.state.players.get(sessionId)
    return (p?.displayName || p?.username || '').trim() || 'Player'
  }
  /** One Block: what a player's panel shows: the island they play, with their place in its names (0: its owner) */
  private isleViewFor(sessionId: string): IslandView | null {
    const key = this.isleOwner(sessionId)
    const isle = this.session.isleHomeOf(key)
    if (!isle) return null
    return { ...islandView(isle), me: isle.owner === key ? 0 : 1 + isle.team.indexOf(key) }
  }
  /** One Block: a player is back on their own island (left a team, or sent off one): their panel, the way there, a line */
  private isleBackHome(client: Client, text: string) {
    const key = this.isleOwner(client.sessionId)
    const pd = this.players.get(client.sessionId)
    // (one made now comes with its wooden pickaxe)
    if (this.session.ensureIsland(key, pd?.inv)?.made && pd) pd.invDirty = pd.saveDirty = true
    client.send('isle', { v: this.isleViewFor(client.sessionId), n: 'team' })
    const spot = this.session.isleSpot(key)
    if (spot) client.send('isle_go', spot)
    if (pd) pd.spawn = this.pickSpawn(client.sessionId)
    client.send('isle_note', { text })
    this.worldDirty = true
  }
  /** One Block: the Islands list for a player: the top ten, everyone here (whose island they play), and whether theirs is full */
  private sendIsleList(client: Client) {
    const me = this.isleOwner(client.sessionId)
    const home = this.session.isleHomeOf(me)
    const top = this.session
      .islandList()
      .sort((a, b) => b.c - a.c || b.s - a.s || b.b - a.b)
      .slice(0, 10)
      .map(i => ({ slot: i.slot, names: i.names, s: i.s, c: i.c, b: i.b, mine: !!home && home.slot === i.slot }))
    const here: { sid: string; name: string; slot: number; team: boolean }[] = []
    for (const c of this.clients) {
      if (c.sessionId === client.sessionId) continue
      const isle = this.session.isleHomeOf(this.isleOwner(c.sessionId))
      if (isle) here.push({ sid: c.sessionId, name: this.nameOf(c.sessionId), slot: isle.slot, team: !!home && isle === home })
    }
    client.send('isle_list', { top, here, owner: !!home && home.owner === me, full: !!home && home.team.length >= TEAM_MAX } satisfies IsleList)
  }
  private isleAsk(client: Client) {
    const now = Date.now()
    if (now - (this.isleAt.get(client.sessionId) ?? 0) < 400 || !this.oneBlockWorld) return false
    this.isleAt.set(client.sessionId, now)
    this.active(client)
    return true
  }
  /** the session that made this world (its first join): it is let into its own private server and told the address */
  private creatorSession = ''
  /** this room made the world: its first player with an account becomes the creator */
  private creating = false
  private viewTick = 0
  /** what the room listing shows (worldId must stay in it: joins by world id match on it) */
  /** the room's listing (Boxity's Open Rooms leaves out a private one: server/src/legion-room-reporter.ts) */
  private listingMeta: { worldId: string; publicName: string; online: number; maxOnline: number; persistent: boolean; private: boolean } = { worldId: '', publicName: '', online: 0, maxOnline: MAX_ONLINE, persistent: false, private: false }
  private furnacePos = new Map<string, [number, number]>()
  /** chunks edited since the last save */
  private dirtyChunks = new Set<number>()
  private emptyTimer: { clear(): void } | null = null
  /** Boxity events: stops following the knobs (onDispose) */
  private stopKnobs: (() => void) | null = null
  /** joins let in (seat counted) that are still loading the player */
  private seatsPending = 0

  // tick timing, logged every 30 s while players are online
  private tickTotal = 0
  private tickMax = 0
  private tickCount = 0
  private lastTickLog = Date.now()
  /** tick durations (ms) for load tests: a ring, written without allocating */
  private tickRing = statsEnabled ? new Float32Array(TICK_RING) : null
  private tickRingN = 0
  private tickRingRead = 0

  /**
   * SERVER IDENTITY: verify the Boxity game token with the platform and use
   * ONLY the returned account id. No token / refused token -> guest with an
   * id the server makes. Client-sent ids are never used as an account.
   */
  static async onAuth(token: string, options: JoinOptions, context: AuthContext) {
    const candidate = token || options?.token
    const verified = await verifyGameToken(candidate)
    // the session id is only known in onJoin; a placeholder keeps the type simple
    const sessionId = (context as { sessionId?: string })?.sessionId || ''
    if (!verified) return guestPlayer(sessionId, options?.guestName)
    const player: VerifiedPlayer = {
      playerId: `legion_${verified.accountId}`,
      accountId: verified.accountId,
      username: verified.username,
      displayName: verified.displayName,
      guest: false,
      carriedFrom: verified.carriedFrom
    }
    return player
  }

  private simPlayer(client: Client): SimPlayer | null {
    const p = this.state.players.get(client.sessionId)
    const pd = this.players.get(client.sessionId)
    return p ? { id: client.sessionId, x: p.x, y: p.y, z: p.z, dead: p.dead, ry: p.ry, key: pd?.key ?? undefined, held: pd?.inv.held?.id, creative: this.creative } : null
  }

  /** tell one client the real block (their optimistic edit was refused) */
  private correct(client: Client, x: number, y: number, z: number) {
    if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(z)) return
    client.send('block', { x, y, z, id: this.world.getBlock(x, y, z) })
  }

  private editAllowed(x: number, y: number, z: number) {
    return this.world.editCount < MAX_EDITS || this.world.editAt(x, y, z) !== undefined
  }

  /** record the message's sequence number; the inventory goes back to the player */
  /**
   * Jade from Invite a friend (sim/refer.ts) waiting for a signed-in player: into their inventory
   * (what does not fit drops at their feet). Not in Creative, where everything is free anyway: it
   * waits for a Survival or One Block world.
   */
  private giveFriendJade(client: Client, pd: PlayerData) {
    const key = pd.key
    const store = this.store
    if (!key?.startsWith('legion_') || !store || this.creative || pd.referBusy) return
    pd.referBusy = true
    pd.referAt = Date.now()
    void store
      .friendClaim(key)
      .then(jade => {
        if (jade <= 0) return
        const p = this.simPlayer(client)
        if (!p || !this.players.has(client.sessionId)) {
          console.warn('[world] friend jade of', key, 'lost: left while it was handed out', jade)
          return
        }
        const left = pd.inv.add(FRIEND_ITEM, jade)
        if (left > 0) this.session.spill(p, [{ id: FRIEND_ITEM, count: left }])
        pd.invDirty = true
        pd.saveDirty = true
        this.flushInventory(client, pd)
        client.send('refer_jade', { jade })
      })
      .catch(e => console.warn('[world] friend jade of', key, 'not handed out:', (e as Error).message))
      .finally(() => {
        pd.referBusy = false
      })
  }

  private ack(client: Client, pd: PlayerData, seq: unknown) {
    if (Number.isInteger(seq) && (seq as number) > pd.seq) pd.seq = seq as number
    pd.invDirty = true
    pd.saveDirty = true
    this.flushInventory(client, pd)
  }

  private flushInventory(client: Client, pd: PlayerData) {
    if (!pd.invDirty) return
    pd.invDirty = false
    // others see what is in this player's hands
    const ps = this.state.players.get(client.sessionId)
    if (ps) {
      const held = pd.inv.held?.id ?? ''
      const off = pd.inv.offhand?.id ?? ''
      if (ps.held !== held) ps.held = held
      if (ps.off !== off) ps.off = off
    }
    // the open chest travels with the inventory, so the browser reconciles both at once
    const view = pd.openChest ? this.session.viewChest(pd.openChest) : null
    const chest = pd.openChest ? { key: pd.openChest, slots: view?.slots ?? null } : undefined
    // the items seen (Recipe Book) only when they changed since the last time
    const withSeen = pd.inv.seenVersion !== pd.seenSent
    pd.seenSent = pd.inv.seenVersion
    client.send('inv_state', { seq: pd.seq, inv: pd.inv.snapshot(withSeen), chest })
  }

  /** the open chest (both halves of a double chest) if the player can still use it (closes it otherwise) */
  private openChestOf(client: Client, pd: PlayerData, p: SimPlayer): ChestView | null {
    if (!pd.openChest) return null
    const view = this.session.openChest(p, pd.openChest)
    if (!view) {
      client.send('chest', { key: pd.openChest, slots: null })
      pd.openChest = null
    }
    return view
  }

  /** the player did something (AFK: idle players are kicked to free their seat) */
  private active(client: Client) {
    const pd = this.players.get(client.sessionId)
    if (!pd) return
    pd.lastInput = Date.now()
    pd.afkWarned = false
  }

  /** warn a minute before, then kick players idle for AFK_MS (CLOSE_AFK: the client does not rejoin) */
  private checkAfk() {
    const now = Date.now()
    const warnAt = AFK_MS - Math.min(60_000, AFK_MS / 2)
    for (const client of this.clients) {
      const pd = this.players.get(client.sessionId)
      if (!pd) continue
      const idle = now - pd.lastInput
      if (idle >= AFK_MS) {
        console.log(`[world] ${this.worldId}: ${client.sessionId} idle for ${Math.round(idle / 1000)} s, kicked to free the seat`)
        client.send('afk_kick', { minutes: Math.round(AFK_MS / 60000) })
        client.leave(CLOSE_AFK)
      } else if (idle >= warnAt && !pd.afkWarned) {
        pd.afkWarned = true
        client.send('afk_warn', { seconds: Math.ceil((AFK_MS - idle) / 1000) })
      }
    }
  }

  /** how many players sleep, to everyone (the browser shows "1 / 3 sleeping") */
  private sendSleepers() {
    let n = 0
    for (const pd of this.players.values()) if (pd.sleeping) n++
    this.broadcast('sleepers', { n, total: this.clients.length })
  }

  /**
   * Where a player (re)starts without a bed (survival and creative alike): open green land
   * SPAWN_MIN..SPAWN_SPREAD blocks from the world spawn, as far from everyone else alive as it can find
   * (it stops looking once a spot is SPAWN_APART clear), so players start apart, never next to one
   * another. The browser then puts the player on the real ground there (control: settle).
   */
  private pickSpawn(selfId: string) {
    // One Block: on their own island
    if (this.oneBlockWorld) return this.session.isleSpot(this.isleOwner(selfId)) ?? this.spawn
    // Build Ground: in the lobby, a step or two apart from the others
    if (this.groundWorld) return { x: LOBBY_SPAWN.x + Math.round((Math.random() - 0.5) * 10), y: LOBBY_SPAWN.y, z: LOBBY_SPAWN.z + Math.round((Math.random() - 0.5) * 6) }
    const others: { x: number; z: number }[] = []
    this.state.players.forEach((q, id) => {
      if (id !== selfId && !q.dead) others.push({ x: q.x, z: q.z })
    })
    let best = this.spawn
    let bestGap = -1
    for (let i = 0; i < SPAWN_TRIES; i++) {
      const a = Math.random() * Math.PI * 2
      const r = SPAWN_MIN + Math.random() * (SPAWN_SPREAD - SPAWN_MIN)
      const spot = spawnSpot(this.state.seed, Math.round(this.spawn.x + Math.cos(a) * r), Math.round(this.spawn.z + Math.sin(a) * r), this.state.gen, false)
      if (!spot) continue
      let gap = Infinity
      for (const o of others) gap = Math.min(gap, Math.hypot(o.x - spot.x, o.z - spot.z))
      if (gap > bestGap) {
        best = spot
        bestGap = gap
      }
      if (gap >= SPAWN_APART) break
    }
    return best
  }

  /** world chat: how fast each player may talk */
  private chatLimit = new ChatLimiter()
  /** each player's last sign written (ms) */
  private signAt = new Map<string, number>()

  messages = {
    // world chat (T): cleaned, rate limited, passed to everyone in this world (nothing is kept)
    chat: (client: Client, msg: { text?: unknown }) => {
      const p = this.state.players.get(client.sessionId)
      if (!p || !msg) return
      const text = cleanChat(msg.text)
      if (!text) return
      this.active(client)
      if (!this.chatLimit.take(client.sessionId)) {
        client.send('chat', { from: '', name: '', text: 'You are sending messages too fast. Wait a moment.' } satisfies ChatLine)
        return
      }
      this.broadcast('chat', { from: client.sessionId, name: p.displayName || p.username || 'Player', text } satisfies ChatLine)
    },

    // One Block: the panel's Repair (the island's block back if it is gone)
    isle_repair: (client: Client) => {
      if (this.isleAsk(client)) this.session.repairIsland(this.isleOwner(client.sessionId))
    },
    // One Block: the player fell into the void and was fetched back home (counted on their island)
    isle_recover: (client: Client) => {
      if (this.isleAsk(client)) this.session.recoverIsland(this.isleOwner(client.sessionId))
    },
    // One Block: the phases list's Go (back to a phase reached this cycle, or on to the furthest again)
    isle_travel: (client: Client, msg: { s?: unknown }) => {
      if (!msg || !isInt(msg.s) || !this.isleAsk(client)) return
      if (!this.session.travelIsland(this.isleOwner(client.sessionId), msg.s)) client.send('isle_note', { text: 'Your island cannot go to that phase now' })
    },
    // One Block: the Islands list (top islands, everyone here)
    isle_list: (client: Client) => {
      if (this.isleAsk(client)) this.sendIsleList(client)
    },
    // One Block: an island's owner invites a player here onto its team
    isle_invite: (client: Client, msg: { to?: unknown }) => {
      if (!msg || typeof msg.to !== 'string' || !this.isleAsk(client)) return
      const key = this.isleOwner(client.sessionId)
      const home = this.session.isleHomeOf(key)
      const target = this.clients.find(c => c.sessionId === msg.to)
      if (!home || !target || target === client) return
      const note = (text: string) => client.send('isle_note', { text })
      if (home.owner !== key) return note('Only the island\'s owner can invite players')
      if (home.team.length >= TEAM_MAX) return note(`Your island team is full (${TEAM_MAX + 1} players)`)
      if (this.session.isleHomeOf(this.isleOwner(target.sessionId)) === home) return note('They are on your island already')
      this.isleInvites.set(target.sessionId, { owner: key, from: client.sessionId, at: Date.now() })
      target.send('isle_invite', { from: client.sessionId, name: this.nameOf(client.sessionId) })
      note(`Invite sent to ${this.nameOf(target.sessionId)}`)
    },
    // One Block: an invite taken: the player joins that island's team and goes there
    isle_join: (client: Client, msg: { from?: unknown }) => {
      if (!msg || typeof msg.from !== 'string' || !this.isleAsk(client)) return
      const inv = this.isleInvites.get(client.sessionId)
      this.isleInvites.delete(client.sessionId)
      if (!inv || inv.from !== msg.from || Date.now() - inv.at > ISLE_INVITE_MS) return client.send('isle_note', { text: 'That invite has run out' })
      const key = this.isleOwner(client.sessionId)
      if (!this.session.joinIsland(inv.owner, key, this.nameOf(client.sessionId))) return client.send('isle_note', { text: 'You could not join that island (its team may be full)' })
      const spot = this.session.isleSpot(key)
      if (spot) client.send('isle_go', spot)
      const pd = this.players.get(client.sessionId)
      if (pd) pd.spawn = this.pickSpawn(client.sessionId)
      this.clients.find(c => c.sessionId === inv.from)?.send('isle_note', { text: `${this.nameOf(client.sessionId)} joined your island!` })
      this.worldDirty = true
    },
    // One Block: an invite turned down
    isle_decline: (client: Client, msg: { from?: unknown }) => {
      const inv = this.isleInvites.get(client.sessionId)
      if (!inv || !msg || inv.from !== msg.from) return
      this.isleInvites.delete(client.sessionId)
      this.clients.find(c => c.sessionId === inv.from)?.send('isle_note', { text: `${this.nameOf(client.sessionId)} said no thanks` })
    },
    // One Block: a player leaves the team they are on (back to their own island)
    isle_leave: (client: Client) => {
      if (!this.isleAsk(client)) return
      if (this.session.leaveIsland(this.isleOwner(client.sessionId))) this.isleBackHome(client, 'You left the island team')
    },
    // One Block: an island's owner sends a player off its team (i: their place in the names, 1 on)
    isle_kick: (client: Client, msg: { i?: unknown }) => {
      if (!msg || !isInt(msg.i) || !this.isleAsk(client)) return
      const key = this.isleOwner(client.sessionId)
      const home = this.session.isleHomeOf(key)
      const who = home && home.owner === key ? home.team[msg.i - 1] : undefined
      if (!who || !this.session.leaveIsland(who)) return
      const c = this.clients.find(o => this.isleOwner(o.sessionId) === who)
      if (c) this.isleBackHome(c, 'The island\'s owner sent you back to your own island')
    },
    // One Block: a look round another island (a visitor touches nothing there)
    isle_visit: (client: Client, msg: { slot?: unknown }) => {
      if (!msg || !isInt(msg.slot) || !this.isleAsk(client)) return
      const spot = this.session.isleVisitSpot(msg.slot)
      if (spot) client.send('isle_go', spot)
    },

    // writing on a sign within reach (a few times a second at most)
    sign: (client: Client, msg: { x?: unknown; y?: unknown; z?: unknown; lines?: unknown }) => {
      const p = this.state.players.get(client.sessionId)
      if (!p || p.dead || !msg || !isInt(msg.x) || !isInt(msg.y) || !isInt(msg.z)) return
      if ((msg.x + 0.5 - p.x) ** 2 + (msg.y + 0.5 - p.y) ** 2 + (msg.z + 0.5 - p.z) ** 2 > SIGN_REACH * SIGN_REACH) return
      // Build Ground: only the signs on the ground (anyone's)
      if (!this.session.groundLets(msg.x, msg.z)) return
      const now = Date.now()
      if (now - (this.signAt.get(client.sessionId) ?? 0) < 250) return
      this.signAt.set(client.sessionId, now)
      this.active(client)
      this.session.writeSign(msg.x, msg.y, msg.z, msg.lines)
    },

    move: (client: Client, msg: MoveMessage) => {
      this.active(client)
      const p = this.state.players.get(client.sessionId)
      if (!p || !msg) return
      if (!isNum(msg.x) || !isNum(msg.y) || !isNum(msg.z) || !isNum(msg.ry)) return
      p.x = msg.x
      p.y = msg.y
      p.z = msg.z
      p.ry = msg.ry
      this.updateGhost(client.sessionId, p)
      if (isNum(msg.rx)) p.rx = Math.max(-1.6, Math.min(1.6, msg.rx))
      if (isNum(msg.f)) p.act = msg.f & ACT_MASK
      if (isNum(msg.sw)) p.swing = msg.sw & 255
      const pd = this.players.get(client.sessionId)
      if (pd) pd.saveDirty = true
    },

    // the browser asks for its saved position, stats and inventory once it is listening
    hello: (client: Client) => {
      const p = this.state.players.get(client.sessionId)
      const pd = this.players.get(client.sessionId)
      if (!p || !pd) return
      client.send('welcome', {
        pos: { x: p.x, y: p.y - EYE_HEIGHT, z: p.z },
        spawn: pd.spawn ?? this.spawn,
        survival: pd.survival,
        persistent: !!pd.key && this.persistent,
        world: this.worldId,
        waypoints: pd.waypoints,
        bed: pd.bed,
        job: this.session.jobOf(client.sessionId),
        publicName: this.meta.publicName ?? this.worldId,
        maxOnline: this.seatCap,
        private: !!this.meta.private,
        ...(this.oneBlockWorld ? { isle: this.isleViewFor(client.sessionId) } : {}),
        // the creator shares this address (W05-7KQ), and so may the friends who came in with it (they
        // know it already: the Invite button); nobody else is sent it
        ...(this.meta.inviteCode && ((pd.key && pd.key === this.meta.creator) || client.sessionId === this.creatorSession || pd.invited)
          ? { invite: `${this.worldId}-${this.meta.inviteCode}` }
          : {})
      })
      // everyone in the world right now (also those too far away to be in the view)
      const names: string[] = []
      this.state.players.forEach((op, id) => {
        if (id !== client.sessionId && op.username) names.push(op.username)
      })
      client.send('roster', { names })
      // Boxity events: what the live events set (the browser applies the look and the player's rules)
      client.send('knobs', knobsMessage())
      // the sky, where a night slept through moved it (nothing for the plain clock); day and night run on their own
      if (!skyPlain(this.session.sky)) client.send('sky', this.session.sky)
      pd.invDirty = true
      this.flushInventory(client, pd)
      // jade from Invite a friend waiting for this account
      this.giveFriendJade(client, pd)
    },

    // a friend's code was just entered (or a friend entered this player's): hand out the jade now
    refer_claim: (client: Client) => {
      const pd = this.players.get(client.sessionId)
      if (!pd || Date.now() - (pd.referAt ?? 0) < REFER_GAP_MS) return
      this.giveFriendJade(client, pd)
    },

    // the player's waypoint list changed (validated; saved with their progress)
    waypoints: (client: Client, msg: WaypointsMessage) => {
      this.active(client)
      const pd = this.players.get(client.sessionId)
      if (!pd || !msg) return
      pd.waypoints = cleanWaypoints(msg.list)
      pd.saveDirty = true
    },

    // the browser streams the world: it asks for the edits of the chunks it is about to show
    chunks: (client: Client, msg: ChunksMessage) => {
      const p = this.state.players.get(client.sessionId)
      const pd = this.players.get(client.sessionId)
      if (!p || !pd || !msg || !Array.isArray(msg.c)) return
      // rate limit: one client can never make the server stream megabytes per second
      // (anything over the budget is dropped; the browser asks again 1.5 s later)
      const now = Date.now()
      pd.chunkTokens = Math.min(CHUNK_BURST, pd.chunkTokens + ((now - pd.chunkAt) / 1000) * CHUNK_RATE)
      pd.chunkAt = now
      const flat = msg.c as unknown[]
      const n = Math.min(flat.length >> 1, MAX_CHUNKS_PER_REQUEST, Math.floor(pd.chunkTokens))
      pd.chunkTokens -= n
      const pcx = Math.floor(p.x / CHUNK)
      const pcz = Math.floor(p.z / CHUNK)
      const scx = Math.floor((pd.spawn ?? this.spawn).x / CHUNK)
      const scz = Math.floor((pd.spawn ?? this.spawn).z / CHUNK)
      const parts: ChunkEdits[] = []
      const reach = this.groundWorld ? LAYOUT_CHUNKS : CHUNK_REQUEST_RANGE
      for (let i = 0; i < n; i++) {
        const cx = flat[i * 2]
        const cz = flat[i * 2 + 1]
        if (!Number.isInteger(cx) || !Number.isInteger(cz)) continue
        const x = cx as number
        const z = cz as number
        // near the player, or near their spawn (a respawn asks before its first position update)
        const near =
          Math.max(Math.abs(x - pcx), Math.abs(z - pcz)) <= reach ||
          Math.max(Math.abs(x - scx), Math.abs(z - scz)) <= reach
        if (near) parts.push({ cx: x, cz: z, packed: this.world.packChunkEdits(x, z) })
      }
      // raw bytes (no msgpack): 12 bytes per chunk + 3 per edit
      if (parts.length) client.sendBytes('chunk_edits', packChunkSet(parts))
    },

    // inventory screen actions (the browser already predicted them)
    inv: (client: Client, msg: InvMessage) => {
      this.active(client)
      const p = this.simPlayer(client)
      const pd = this.players.get(client.sessionId)
      if (!p || !pd || !msg || !msg.op) return
      const view = this.openChestOf(client, pd, p)
      const applied = applyInvOp(pd.inv, msg.op, {
        // 3x3 crafting and Recipe Book fills need a crafting table within reach
        tableNear: (msg.op.op === 'craft' || msg.op.op === 'fill') && msg.op.size === 3 ? this.session.tableNear(p) : false,
        // stonecutting needs a stonecutter within reach
        cutterNear: msg.op.op === 'cut' ? this.session.cutterNear(p) : false,
        // the enchanting altar, anvil and grindstone the player uses (within reach)
        altar: msg.op.op === 'enchant' ? this.session.altarFor(p, msg.op.at) : null,
        anvilNear: msg.op.op === 'anvil' && !!this.session.stationAt(p, msg.op.at, 'anvil'),
        onAnvil: () => this.session.useAnvil((msg.op as { at?: unknown }).at),
        grindstoneNear: msg.op.op === 'grind' && !!this.session.stationAt(p, msg.op.at, 'grindstone'),
        smithingNear: msg.op.op === 'smith' && !!this.session.stationAt(p, msg.op.at, 'smithing'),
        onGrind: xp => this.session.grindXp((msg.op as { at?: unknown }).at, xp),
        spill: stacks => this.session.spill(p, stacks),
        chest: view?.slots ?? null,
        chestRule: pd.openChest ? this.session.chestRuleAt(pd.openChest) : undefined
      })
      if (msg.op.op === 'close') pd.openChest = null
      // back into the chest(s); other players looking in see it (this one gets it with the ack)
      if (applied && view && (msg.op.op === 'click' || msg.op.op === 'shift')) {
        this.chestActor = client.sessionId
        this.session.commitChest(view)
        this.chestActor = ''
      }
      this.ack(client, pd, msg.seq)
    },

    // open a chest: checked (a chest within reach), then its contents go to this player only
    chest_open: (client: Client, msg: ChestOpenMessage) => {
      this.active(client)
      const p = this.simPlayer(client)
      const pd = this.players.get(client.sessionId)
      if (!p || !pd || !msg || typeof msg.key !== 'string' || !KEY_RE.test(msg.key)) return
      const view = this.session.openChest(p, msg.key)
      pd.openChest = view ? msg.key : null
      client.send('chest', { key: msg.key, slots: view?.slots ?? null })
    },

    // a bucket scoops up / pours water or lava (or fills / empties a cauldron) at a cell; the browser predicted it
    bucket: (client: Client, msg: UseMessage) => {
      this.active(client)
      const p = this.simPlayer(client)
      const pd = this.players.get(client.sessionId)
      if (!p || !pd || !msg) return
      if (!this.editAllowed(msg.x, msg.y, msg.z) || !this.session.bucket(p, msg.x, msg.y, msg.z, pd.inv)) this.correct(client, msg.x, msg.y, msg.z)
      this.ack(client, pd, msg.seq)
    },

    // right-click with a hoe (till) or bone meal (grow); the browser predicted the block
    use: (client: Client, msg: UseMessage) => {
      this.active(client)
      const p = this.simPlayer(client)
      const pd = this.players.get(client.sessionId)
      if (!p || !pd || !msg) return
      if (!this.session.useOn(p, msg.x, msg.y, msg.z, pd.inv)) this.correct(client, msg.x, msg.y, msg.z)
      this.ack(client, pd, msg.seq)
    },

    // landed on farmland from a jump: it becomes dirt, a crop on it pops off (the session checks the position)
    trample: (client: Client, msg: UseMessage) => {
      this.active(client)
      const p = this.simPlayer(client)
      if (!p || !msg) return
      this.session.trample(p, msg.x, msg.y, msg.z)
    },

    // right-click a bed: it becomes the respawn point; at night (no monsters near) the player sleeps
    sleep: (client: Client, msg: SleepMessage) => {
      this.active(client)
      const p = this.simPlayer(client)
      const pd = this.players.get(client.sessionId)
      if (!p || !pd || !msg || !Number.isInteger(msg.x) || !Number.isInteger(msg.y) || !Number.isInteger(msg.z)) return
      const [x, y, z] = [msg.x as number, msg.y as number, msg.z as number]
      const check = this.session.canSleep(p, x, y, z)
      const head = this.session.bedHead(x, y, z)
      if (check !== 'far' && head) {
        pd.bed = { x: head[0], y: head[1], z: head[2] }
        pd.saveDirty = true
      }
      pd.sleeping = check === 'ok'
      client.send('sleep_result', { check })
      this.sendSleepers()
    },

    wake: (client: Client) => {
      this.active(client)
      const pd = this.players.get(client.sessionId)
      if (!pd || !pd.sleeping) return
      pd.sleeping = false
      this.sendSleepers()
    },

    // a player finished mining a block; the server applies it and spawns the drops
    break: (client: Client, msg: BreakMessage) => {
      this.active(client)
      const p = this.simPlayer(client)
      const pd = this.players.get(client.sessionId)
      if (!p || !pd || !msg) return
      if (!this.editAllowed(msg.x, msg.y, msg.z) || this.session.breakBlock(p, msg.x, msg.y, msg.z, pd.inv) < 0) this.correct(client, msg.x, msg.y, msg.z)
      this.ack(client, pd, msg.seq)
    },

    place: (client: Client, msg: PlaceMessage) => {
      this.active(client)
      const p = this.simPlayer(client)
      const pd = this.players.get(client.sessionId)
      if (!p || !pd || !msg) return
      if (!this.editAllowed(msg.x, msg.y, msg.z) || !this.session.placeBlock(p, msg.x, msg.y, msg.z, msg.id, pd.inv)) this.correct(client, msg.x, msg.y, msg.z)
      this.ack(client, pd, msg.seq)
    },

    // a blow on another player (the server checks reach, the swing's charge and the spawn guard; Creative: no harm)
    attack_player: (client: Client, msg: AttackPlayerMessage) => {
      this.active(client)
      const p = this.simPlayer(client)
      const pd = this.players.get(client.sessionId)
      if (!p || !pd || !msg || typeof msg.target !== 'string') return
      // striking ends your own spawn guard
      pd.protectUntil = 0
      // (the session checks reach, the swing and the spawn guard; a hit names the striker: onPvpHit)
      if (this.state.players.has(msg.target)) this.session.attackPlayer(p, msg.target, pd.inv, msg.crit === true)
      this.ack(client, pd, msg.seq)
    },

    attack: (client: Client, msg: AttackMessage) => {
      this.active(client)
      const p = this.simPlayer(client)
      const pd = this.players.get(client.sessionId)
      if (!p || !pd || !msg || !Number.isInteger(msg.mobId)) return
      this.session.attack(p, msg.mobId as number, pd.inv, msg.crit === true)
      this.ack(client, pd, msg.seq)
    },

    // let go of a drawn bow: the server traces the arrow (and uses up the arrow, wears the bow)
    shoot: (client: Client, msg: ShootMessage) => {
      this.active(client)
      const p = this.simPlayer(client)
      const pd = this.players.get(client.sessionId)
      if (!p || !pd || !msg) return
      this.session.shoot(p, Number(msg.dx), Number(msg.dy), Number(msg.dz), Number(msg.power), pd.inv)
      this.ack(client, pd, msg.seq)
    },

    // content phase 9: through an Ember Gate (the server picks the far side and tells the browser)
    gate: (client: Client, msg: { x?: unknown; y?: unknown; z?: unknown }) => {
      this.active(client)
      const p = this.simPlayer(client)
      if (!p || !msg) return
      const to = this.session.useGate(p, Number(msg.x), Number(msg.y), Number(msg.z), this.state.gen || 1)
      const ps = this.state.players.get(client.sessionId)
      // the player is there now (views follow; the browser moves on 'travel')
      if (to && ps) {
        ps.x = to.x
        ps.y = to.y + EYE_HEIGHT
        ps.z = to.z
      }
    },

    // content phase 9: throw the held splash potion along (dx, dy, dz)
    throw: (client: Client, msg: ShootMessage) => {
      this.active(client)
      const p = this.simPlayer(client)
      const pd = this.players.get(client.sessionId)
      if (!p || !pd || !msg) return
      this.session.throwPotion(p, Number(msg.dx), Number(msg.dy), Number(msg.dz), pd.inv)
      this.ack(client, pd, msg.seq)
    },

    // a shield goes up / down (with the yaw right now: a block depends on where the player looks)
    guard: (client: Client, msg: GuardMessage) => {
      this.active(client)
      const ps = this.state.players.get(client.sessionId)
      const p = this.simPlayer(client)
      const pd = this.players.get(client.sessionId)
      if (!ps || !p || !pd || !msg) return
      if (isNum(msg.ry)) ps.ry = p.ry = msg.ry
      this.session.setGuard(p, msg.on === true, pd.inv)
    },

    eat: (client: Client, msg: SeqMessage) => {
      this.active(client)
      const p = this.simPlayer(client)
      const pd = this.players.get(client.sessionId)
      if (!p || !pd) return
      this.session.eat(p, pd.inv)
      this.ack(client, pd, msg?.seq)
    },

    // right-click on a mob: feed, tame, shear, sit (the server decides; the inventory comes back with the ack)
    use_mob: (client: Client, msg: AttackMessage) => {
      this.active(client)
      const p = this.simPlayer(client)
      const pd = this.players.get(client.sessionId)
      if (!p || !pd || !msg || !Number.isInteger(msg.mobId)) return
      this.session.useMob(p, msg.mobId as number, pd.inv)
      this.ack(client, pd, msg.seq)
    },

    // content phase 11: a cart item used on a rail
    cart: (client: Client, msg: UseMessage) => {
      this.active(client)
      const p = this.simPlayer(client)
      const pd = this.players.get(client.sessionId)
      if (!p || !pd || !msg) return
      this.session.placeCart(p, Number(msg.x), Number(msg.y), Number(msg.z), pd.inv)
      this.ack(client, pd, msg.seq)
    },
    // a rider pushing the cart the way they look (or letting go)
    ride: (client: Client, msg: RideMessage) => {
      const pd = this.players.get(client.sessionId)
      if (!pd || !msg) return
      const v = msg.push
      pd.push = Array.isArray(v) && v.length === 2 && v.every(n => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1) ? [v[0], v[1]] : undefined
    },

    // content phase 10: one trade with a townsperson (the new offers and the inventory come back)
    trade: (client: Client, msg: TradeMessage) => {
      this.active(client)
      const p = this.simPlayer(client)
      const pd = this.players.get(client.sessionId)
      if (!p || !pd || !msg || !Number.isInteger(msg.mobId) || !Number.isInteger(msg.index)) return
      const view = this.session.trade(p, msg.mobId as number, msg.index as number, pd.inv)
      if (view) client.send('trades', view)
      this.ack(client, pd, msg.seq)
    },

    // a job from a townsperson: taken, handed in (jade comes with the inventory), or given up
    job: (client: Client, msg: { seq?: unknown; mobId?: unknown; op?: unknown }) => {
      this.active(client)
      const p = this.simPlayer(client)
      const pd = this.players.get(client.sessionId)
      if (!p || !pd || !msg || !Number.isInteger(msg.mobId) || (msg.op !== 'take' && msg.op !== 'turn_in' && msg.op !== 'drop')) return
      const view = this.session.jobOp(p, msg.mobId as number, msg.op, pd.inv)
      if (view) client.send('trades', view)
      this.ack(client, pd, msg.seq)
    },

    // dying drops everything the player carries (from the server's inventory)
    dead: (client: Client, msg: DeadMessage) => {
      this.active(client)
      const p = this.state.players.get(client.sessionId)
      const pd = this.players.get(client.sessionId)
      if (!p || !pd || !msg) return
      const dead = !!msg.dead
      // (creative: nobody dies; a stray message drops nothing)
      if (dead && !p.dead && !this.creative) {
        this.session.playerDied({ id: client.sessionId, x: p.x, y: p.y, z: p.z, dead: false }, pd.inv)
        // killed by another player (hit in the last seconds): everyone hears who did it
        const hit = pd.lastHit
        if (hit && Date.now() - hit.at < KILL_CREDIT_MS)
          this.broadcast('chat', { from: '', name: '', text: `${(p.displayName || p.username || '').trim() || 'A player'} was slain by ${hit.name}` } satisfies ChatLine)
        pd.lastHit = null
        // where they come back (without a bed): a new spot, away from everyone else
        pd.spawn = this.pickSpawn(client.sessionId)
        client.send('spawn', pd.spawn)
      }
      // back from the dead: a few seconds nobody can hurt them, and no monster waits where they come back
      // (their bed if it still stands, else their spawn point: the browser picks, so both are cleared)
      if (!dead && p.dead) {
        pd.protectUntil = Date.now() + SPAWN_GUARD_MS
        const at = pd.spawn ?? this.spawn
        this.session.playerSpawned(client.sessionId, at.x, at.z)
        if (pd.bed) this.session.playerSpawned(client.sessionId, pd.bed.x + 0.5, pd.bed.z + 0.5)
      }
      p.dead = dead
      this.ack(client, pd, msg.seq)
    },

    // furnace slot interaction with the player's server-side cursor / inventory
    furnace: (client: Client, msg: FurnaceMessage) => {
      this.active(client)
      const p = this.simPlayer(client)
      const pd = this.players.get(client.sessionId)
      if (!p || !pd || !msg || typeof msg.key !== 'string' || !KEY_RE.test(msg.key)) return
      const op = msg.op === 'click' || msg.op === 'right' || msg.op === 'insert' || msg.op === 'take' ? msg.op : null
      const slot: FurnaceSlot | null = msg.slot === 'input' || msg.slot === 'fuel' || msg.slot === 'output' ? msg.slot : null
      const invIndex = Number.isInteger(msg.invIndex) ? (msg.invIndex as number) : -1
      if (op && (op !== 'insert' || (invIndex >= 0 && invIndex < 36))) this.session.furnace(p, msg.key, op, slot, pd.inv, invIndex)
      this.ack(client, pd, msg.seq)
      client.send('furnace_reply', { rid: msg.rid ?? 0 })
    },

    // health / hunger are simulated in the browser; the server keeps them for saving
    stats: (client: Client, msg: StatsMessage) => {
      const pd = this.players.get(client.sessionId)
      if (!pd || !msg) return
      pd.survival = {
        health: clamp(msg.health, 0, 20, 20),
        hunger: clamp(msg.hunger, 0, 20, 20),
        saturation: clamp(msg.saturation, 0, 20, 5)
      }
      pd.saveDirty = true
    },

    // the player changed their Boxity look (ids only, allowlisted here)
    avatar: (client: Client, msg: AvatarMessage) => {
      const p = this.state.players.get(client.sessionId)
      // a broken client may send anything: only an object is an avatar update
      if (!p || !msg || typeof msg !== 'object') return
      if ('equipped' in msg) p.equipped = sanitizeEquipped(msg.equipped)
      if ('proportions' in msg) p.proportions = sanitizeProportions(msg.proportions)
    },

    // Boxity emote picker: replicate the catalogue id; '' stops the emote
    emote: (client: Client, msg: EmoteMessage) => {
      this.active(client)
      const p = this.state.players.get(client.sessionId)
      if (!p || !msg) return
      const id = typeof msg.id === 'string' ? msg.id : ''
      if (id && !EMOTE_ID_RE.test(id)) return
      p.emote = id
      p.emoteAt = id ? Date.now() : 0
    }
  }

  // ------------------------------------------------------------ world lifecycle

  async onCreate(options: JoinOptions = {}) {
    this.owner = `${HOST}|${process.pid}|${this.roomId}`
    let seed = Math.random()
    // new worlds get the newest generation; a saved world keeps the one it was made with
    let gen = GEN_LATEST
    let time: number | null = null
    let savedSky: unknown = null
    let chunks: ChunkEdits[] = []
    let chests: ChestRecord[] = []
    let furnaces: [string, FurnaceData][] = []
    let signs: unknown = null
    let savedMobs: unknown = null
    let savedIsles: unknown = null
    const wanted = typeof options.worldId === 'string' && WORLD_ID_RE.test(options.worldId) ? options.worldId : null
    if (typeof options.worldId === 'string' && !wanted) throw new WorldUnavailable('no such world')

    // 1 world = 1 room: claim the world's lease (one live room per world, on any server) and load it
    try {
      this.store = await getStore()
      let id = wanted ?? DEFAULT_WORLD
      if (options.createWorld) {
        // the next free id; skip ids already in use (W01 is made on first join without the counter)
        id = await this.store.nextWorldId()
        // never the default world's id: plain Multiplayer joins it (and a private server there would lock everyone out)
        for (let tries = 0; tries < 50 && (id === DEFAULT_WORLD || (await this.store.loadWorld(id)) || (await this.store.leaseHolder(id))); tries++) id = await this.store.nextWorldId()
      }
      let claimed = await this.store.tryClaim(id, this.owner, LEASE_MS)
      if (!claimed) {
        // the holder may be a server on this machine that crashed: take its world back
        const holder = await this.store.leaseHolder(id)
        if (holder && isDeadLocalOwner(holder)) {
          claimed = await this.store.takeOver(id, holder, this.owner, LEASE_MS)
          if (claimed) console.log(`[world] took ${id} back from a crashed server (${holder})`)
        }
      }
      if (!claimed) {
        // its live room is right here and full (the matchmaker opened a second room for the join)
        const holder = await this.store.leaseHolder(id)
        if (holder && holder.startsWith(`${HOST}|${process.pid}|`)) {
          const [live] = await matchMaker.query({ roomId: holder.split('|')[2] })
          if (live && live.clients >= live.maxClients) throw new WorldUnavailable(`world ${id} is full`)
        }
        throw new WorldUnavailable(`world ${id} is open on another server`)
      }
      const rec = await this.store.loadWorld(id)
      if (!rec && !options.createWorld && id !== DEFAULT_WORLD) {
        await this.store.release(id, this.owner)
        throw new WorldUnavailable(`world ${id} does not exist`)
      }
      this.worldId = id
      this.persistent = true
      if (rec) {
        seed = rec.seed
        gen = rec.gen ?? 1
        time = rec.time
        savedSky = rec.sky ?? null
        furnaces = rec.furnaces
        signs = rec.signs ?? null
        savedMobs = rec.mobs ?? null
        savedIsles = rec.oneblock ?? null
        chunks = await this.store.loadChunks(id)
        chests = await this.store.loadChests(id)
        this.meta = { publicName: rec.publicName || id, creator: rec.creator ?? null, createdAt: rec.createdAt ?? rec.updatedAt, lastActiveAt: rec.lastActiveAt ?? rec.updatedAt, inviteCode: rec.inviteCode, private: !!rec.private, mode: worldModeOf(rec.mode), difficulty: worldDifficultyOf(worldModeOf(rec.mode), rec.difficulty) }
        // worlds made before invite codes get theirs now
        if (!this.meta.inviteCode) {
          this.meta.inviteCode = newInviteCode()
          this.worldDirty = true
        }
      } else {
        // a brand-new world: saved straight away
        const name = typeof options.publicName === 'string' ? options.publicName.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 32) : ''
        // Build Ground is the game's one mode (the user, 2026-12-16): every new world is one, whatever was
        // asked (its mode id is still 'plots', the first version's name)
        const mode = worldModeOf('plots')
        // the difficulty is the creator's choice, made only here (the default world is Normal)
        const difficulty = worldDifficultyOf(mode, options.createWorld ? options.difficulty : undefined)
        this.meta = { publicName: name || id, creator: null, createdAt: Date.now(), lastActiveAt: Date.now(), inviteCode: newInviteCode(), private: !!options.createWorld && !!options.privateWorld, mode, difficulty }
        // a world made with Create World gets its first player as creator; the default world is the server's
        this.creating = !!options.createWorld
        this.worldDirty = true
        // One Block: the void (every player's island is made as they come)
        if (this.meta.mode === 'oneblock') gen = GEN_VOID
        // Build Ground: the lobby, the gate and the one big ground
        if (this.meta.mode === 'plots') gen = GEN_GROUND
      }
    } catch (e) {
      if (e instanceof WorldUnavailable) throw e
      console.error('[world] persistence unavailable, temporary world:', (e as Error).message)
      this.persistent = false
      this.worldId = wanted ?? DEFAULT_WORLD
      this.meta = { publicName: this.worldId }
    }

    this.state.seed = seed
    this.state.gen = gen
    this.state.mode = this.creative ? 1 : gen === GEN_VOID ? 2 : 0
    // Build Ground: nobody can hurt anybody, no creatures come (sim/session.ts ground)
    this.state.peaceful = this.meta.difficulty === 'peaceful' || gen === GEN_GROUND
    // (the ground's build is the room's: saved with the world like any world's edits)
    if (gen === GEN_GROUND) savedMobs = null
    this.world = new VoxelWorld(seed, { generate: generateChunk, maxChunks: 1024, gen: { version: gen } })
    // (a ground saved when it was bigger: edits now out in the sky are left out)
    for (const c of chunks) if (gen !== GEN_GROUND || chunkInLayout(c.cx, c.cz)) this.world.setChunkEdits(c.cx, c.cz, c.packed)
    // edits reach players as 'block' messages (session onBlock) and as chunk replies, not as room state
    this.world.onEdit = (x, _y, z) => {
      this.dirtyChunks.add(chunkKey(Math.floor(x / CHUNK), Math.floor(z / CHUNK)))
      this.worldDirty = true
    }
    this.spawn = findWorldSpawn(seed, gen)

    this.session = new GameSession(
      this.world,
      {
        // block changes only reach players near them (far chunks come with their edits later)
        onBlock: (x, y, z, id) => this.sendNear('block', { x, y, z, id }, x, z, this.groundWorld ? LAYOUT_VIEW : BLOCK_RANGE),
        onHurt: (playerId, amount, x, z, blocked, tap) => {
          // armour / a shield may have worn: the inventory goes back with the next flush
          const pd = this.players.get(playerId)
          if (pd) {
            pd.invDirty = true
            pd.saveDirty = true
          }
          this.clients.find(c => c.sessionId === playerId)?.send('hurt', { amount, x, z, blocked: !!blocked, ...(tap ? { tap: true } : {}) })
        },
        // a player's blow or arrow hurt another: named if they die soon; landing a hit ends the striker's spawn guard
        onPvpHit: (attackerId, targetId) => {
          const tpd = this.players.get(targetId)
          const apd = this.players.get(attackerId)
          if (apd) apd.protectUntil = 0
          if (!tpd) return
          const me = this.state.players.get(attackerId)
          tpd.lastHit = { name: (me?.displayName || me?.username || '').trim() || 'a player', at: Date.now() }
        },
        onPickup: (playerId, item, count) => {
          const pd = this.players.get(playerId)
          if (pd) {
            pd.invDirty = true
            pd.saveDirty = true
          }
          this.clients.find(c => c.sessionId === playerId)?.send('pickup', { item, count })
        },
        onExplosion: (x, y, z, blocks) => {
          const flat: number[] = []
          for (const b of blocks) flat.push(b.x, b.y, b.z)
          this.sendNear('explosion', { x, y, z, blocks: flat }, x, z, BLOCK_RANGE)
        },
        onArrow: (fx, fy, fz, tx, ty, tz, t) => this.sendNear('arrow', { fx, fy, fz, tx, ty, tz, ...(t !== undefined ? { t } : {}) }, fx, fz, ARROW_RANGE),
        onSplash: (fx, fy, fz, tx, ty, tz, t, color) => this.sendNear('splash', { fx, fy, fz, tx, ty, tz, t, color }, fx, fz, ARROW_RANGE),
        onFireball: (fx, fy, fz, tx, ty, tz, t, big) => this.sendNear('fireball', { fx, fy, fz, tx, ty, tz, t, big }, fx, fz, ARROW_RANGE + 16),
        onTravel: (playerId, x, y, z) => this.clients.find(c => c.sessionId === playerId)?.send('travel', { x, y, z }),
        onTrade: (playerId, view) => this.clients.find(c => c.sessionId === playerId)?.send('trades', view),
        onRide: (playerId, mobId) => this.clients.find(c => c.sessionId === playerId)?.send('ride', { mobId }),
        onOpenCart: (playerId, key, size) => {
          const client = this.clients.find(c => c.sessionId === playerId)
          const pd = this.players.get(playerId)
          const p = client && this.simPlayer(client)
          if (!client || !pd || !p) return
          const view = this.session.openChest(p, key)
          pd.openChest = view ? key : null
          if (view) client.send('cart_open', { key, size, slots: view.slots })
        },
        // a raid's horn and its end are heard across the village
        onSpell: (k, x, y, z) => this.sendNear('spell', { k, x, y, z }, x, z, k === 'horn' || k === 'victory' ? ARROW_RANGE + 32 : ARROW_RANGE),
        onJob: (playerId, job) => this.clients.find(c => c.sessionId === playerId)?.send('job', { job }),
        // Star Fall: everyone sees the fall and hears who took it (the chat line names the place)
        onStar: (kind, x, y, z, playerId) => {
          this.broadcast('star', { kind, x, y, z, who: playerId })
          const who = playerId ? this.state.players.get(playerId) : null
          const name = who ? (who.displayName || who.username || '').trim() || 'A player' : ''
          const text = kind === 'fall' ? `A star is falling near ${x}, ${z}! The first to reach it keeps it.` : `${name} caught the fallen star!`
          this.broadcast('chat', { from: '', name: '', text } satisfies ChatLine)
        },
        onFeat: (playerId, kind, what) => this.clients.find(c => c.sessionId === playerId)?.send('feat', { kind, what }),
        onThrow: (fx, fy, fz, tx, ty, tz, t, color) => this.sendNear('splash', { fx, fy, fz, tx, ty, tz, t, color }, fx, fz, ARROW_RANGE),
        // One Block: an island changed: the panels of everyone who plays it (its owner, its team) are told
        onIsland: (owner, view, news) => {
          this.worldDirty = true
          for (const c of this.clients) {
            const key = this.isleOwner(c.sessionId)
            const home = this.session.isleHomeOf(key)
            if (home?.owner === owner) c.send('isle', { v: { ...view, me: owner === key ? 0 : 1 + home.team.indexOf(key) }, n: news })
          }
        },
        onInstant: (playerId, effect, amount) => this.clients.find(c => c.sessionId === playerId)?.send('instant', { effect, amount }),
        onEffects: playerId => {
          const pd = this.players.get(playerId)
          if (pd) {
            pd.invDirty = true
            pd.saveDirty = true
          }
        },
        onFurnace: (key, data) => {
          this.mirrorFurnace(key, data)
          this.worldDirty = true
        },
        onChest: key => {
          this.worldDirty = true
          // everyone looking into this chest (or the double chest it belongs to) gets the new view
          for (const c of this.clients) {
            const od = this.players.get(c.sessionId)
            if (!od || !od.openChest || c.sessionId === this.chestActor) continue
            const view = this.session.viewChest(od.openChest)
            if (view && !view.keys.includes(key) && od.openChest !== key) continue
            c.send('chest', { key: od.openChest, slots: view?.slots ?? null })
            if (!view) od.openChest = null
          }
        }
      },
      playerId => this.players.get(playerId)?.inv ?? null
    )
    if (time !== null) this.session.time = time
    // (a night the old sun / moon button held goes on from there and runs: day and night are automatic)
    if (savedSky) this.session.sky = cleanSkyClock(savedSky, this.session.time)
    this.session.creative = this.creative
    // Build Ground: only the ground changes (before the knobs: no creatures in a ground world)
    this.session.ground = gen === GEN_GROUND
    // Peaceful: set before any mob is loaded, so saved monsters never come back
    this.session.peaceful = this.meta.difficulty === 'peaceful' || gen === GEN_GROUND
    // the spawn guard: a player who just (re)spawned cannot be hurt by other players for a moment
    this.session.canBeHit = id => Date.now() >= (this.players.get(id)?.protectUntil ?? 0)
    // Boxity events: the world's rules follow the knobs (rewards, spawns, crops, stars); everyone in it is told of a change
    this.session.setKnobs(knobValues())
    this.stopKnobs = onKnobsChange(() => {
      this.session.setKnobs(knobValues())
      this.broadcast('knobs', knobsMessage())
    })
    if (chests.length) this.session.chests.load(chests.map(c => [c.key, c.slots]))
    this.session.resumeBrewing()
    // planted crops keep growing after a restart
    this.session.loadCrops(this.world.chunkEdits)
    // fed, bred and tamed animals come back where they were
    if (savedMobs) this.session.sim.load(savedMobs)
    // One Block: the players' islands (their blocks are edits, loaded above)
    if (gen === GEN_VOID) this.session.loadOneBlock(savedIsles)
    if (furnaces.length) {
      this.session.furnaces.load(furnaces)
      for (const [key, data] of this.session.furnaces.furnaces) this.mirrorFurnace(key, data)
    }
    // signs: in the room state for everyone; a change is saved with the world record
    if (signs) this.session.signs.load(signs)
    for (const [key, lines] of this.session.signs.signs) this.state.signs.set(key, packSign(lines))
    this.session.signs.onChange = (key, lines) => {
      if (lines) this.state.signs.set(key, packSign(lines))
      else this.state.signs.delete(key)
      this.worldDirty = true
    }
    this.state.time = this.session.time
    // the world id in the listing: joinOrCreate({ worldId }) finds this room (filterBy), Browse lists it
    this.listingMeta = { worldId: this.worldId, publicName: this.meta.publicName ?? this.worldId, online: 0, maxOnline: this.seatCap, persistent: this.persistent, private: !!this.meta.private }
    this.setMetadata({ ...this.listingMeta })

    if (statsEnabled) roomStats.set(this.roomId, () => this.takeStats())
    this.setSimulationInterval(dt => this.tickSim(dt), SIM_STEP)
    this.clock.setInterval(() => void this.saveAll(false), SAVE_EVERY_MS)
    this.clock.setInterval(() => this.checkAfk(), Math.min(15_000, AFK_MS / 4))
    if (this.persistent) {
      this.clock.setInterval(async () => {
        if (!this.persistent || !this.store) return
        try {
          if (!(await this.store.renew(this.worldId, this.owner, LEASE_MS))) {
            console.error(`[world] lost the lease on ${this.worldId}; saving stops for this room`)
            this.persistent = false
          }
        } catch (e) {
          console.warn('[world] lease renew failed:', (e as Error).message)
        }
      }, LEASE_MS / 4)
      if (this.worldDirty) await this.saveWorld()
    }

    console.log(`[world] room ${this.roomId} opened ${this.worldId}${this.persistent ? '' : ' (temporary)'}${this.creating ? ' (new world)' : ''}, seed ${seed} (generation ${gen}), ${this.world.editCount} edits in ${chunks.length} chunks, spawn ${this.spawn.x},${this.spawn.y},${this.spawn.z}`)
  }

  private async saveWorld() {
    if (!this.persistent || !this.store) return
    this.worldDirty = false
    // only the chunks edited since the last save are written
    const keys = [...this.dirtyChunks]
    this.dirtyChunks.clear()
    try {
      let ok = true
      if (keys.length) {
        const chunks = keys.map(key => {
          const [cx, cz] = chunkOf(key)
          return { cx, cz, packed: this.world.packChunkEdits(cx, cz) }
        })
        ok = await this.store.saveChunks(this.worldId, this.owner, chunks)
      }
      // chests changed since the last save (a removed chest is deleted)
      const chestStore = this.session.chests
      const chestKeys = [...chestStore.dirty]
      chestStore.dirty.clear()
      if (ok && chestKeys.length) {
        const records = chestKeys.map(key => {
          const slots = chestStore.get(key)
          return { key, slots: slots && slots.some(Boolean) ? slots : null }
        })
        try {
          ok = await this.store.saveChests(this.worldId, this.owner, records)
        } catch (e) {
          for (const k of chestKeys) chestStore.dirty.add(k)
          throw e
        }
      }
      if (ok) {
        ok = await this.store.saveWorld(this.worldId, this.owner, {
          seed: this.state.seed,
          gen: this.state.gen || 1,
          time: this.session.time,
          ...(skyPlain(this.session.sky) ? {} : { sky: this.session.sky }),
          furnaces: this.session.furnaces.toJSON(),
          signs: this.session.signs.toJSON(),
          mobs: this.groundWorld ? [] : this.session.sim.toJSON(),
          ...(this.session.oneBlock ? { oneblock: this.session.oneBlockJSON() } : {}),
          updatedAt: Date.now(),
          version: 2,
          ...this.meta,
          lastActiveAt: this.clients.length > 0 ? Date.now() : this.meta.lastActiveAt
        })
        if (this.clients.length > 0) this.meta.lastActiveAt = Date.now()
      }
      if (!ok) {
        console.error(`[world] ${this.worldId} lease lost, not saved`)
        this.persistent = false
      }
    } catch (e) {
      this.worldDirty = true
      for (const key of keys) this.dirtyChunks.add(key)
      console.warn('[world] save failed, retrying later:', (e as Error).message)
    }
  }

  private playerRecord(sessionId: string, pd: PlayerData): PlayerRecord | null {
    const p = this.state.players.get(sessionId)
    return {
      inventory: pd.inv.toJSON(),
      survival: pd.survival,
      pos: p && !p.dead ? { x: p.x, y: p.y - EYE_HEIGHT, z: p.z } : null,
      waypoints: pd.waypoints,
      bed: pd.bed,
      job: this.session.jobOf(sessionId) ?? undefined,
      playtime: Math.round(pd.playtimeBase + (Date.now() - pd.sessionStart) / 1000),
      lastPlayed: pd.visit ? pd.lastPlayedBase : Date.now(),
      ...(pd.visit ? { lastVisited: Date.now() } : {}),
      ...(pd.invited ? { member: true } : {}),
      updatedAt: Date.now()
    }
  }

  private async savePlayer(sessionId: string, pd: PlayerData) {
    if (!pd.key || !this.persistent || !this.store) return
    const rec = this.playerRecord(sessionId, pd)
    if (!rec) return
    pd.saveDirty = false
    try {
      await this.store.savePlayer(this.worldId, pd.key, rec)
    } catch (e) {
      pd.saveDirty = true
      console.warn('[world] player save failed:', (e as Error).message)
    }
  }

  private async saveAll(force: boolean) {
    if (force || this.worldDirty || this.session.sim.toJSON().length > 0) await this.saveWorld()
    for (const [sid, pd] of this.players) if (force || pd.saveDirty) await this.savePlayer(sid, pd)
  }

  private mirrorFurnace(key: string, data: FurnaceData | null) {
    if (!data) {
      this.state.furnaces.delete(key)
      this.furnacePos.delete(key)
      return
    }
    let s = this.state.furnaces.get(key)
    if (!s) {
      s = new FurnaceState()
      this.state.furnaces.set(key, s)
      const [x, , z] = key.split(',').map(Number)
      this.furnacePos.set(key, [x, z])
      this.reveal(s, x, z, FURNACE_VIEW)
    }
    s.inId = data.input?.id ?? ''
    s.inCount = data.input?.count ?? 0
    s.fuelId = data.fuel?.id ?? ''
    s.fuelCount = data.fuel?.count ?? 0
    s.outId = data.output?.id ?? ''
    s.outCount = data.output?.count ?? 0
    s.burn = data.burn
    s.burnMax = data.burnMax
    s.cook = data.cook
  }

  private tickSim(dtMs: number) {
    if (this.clients.length === 0) return
    const started = performance.now()
    this.runTick(dtMs)
    const ms = performance.now() - started
    if (this.tickRing) this.tickRing[this.tickRingN++ % TICK_RING] = ms
    this.tickTotal += ms
    this.tickCount++
    if (ms > this.tickMax) this.tickMax = ms
    if (Date.now() - this.lastTickLog > 30_000) {
      console.log(
        `[world] ${this.clients.length} players, tick avg ${(this.tickTotal / this.tickCount).toFixed(2)} ms max ${this.tickMax.toFixed(1)} ms, ` +
          `mobs ${this.session.sim.mobs.size}, items ${this.session.sim.items.size}, chunks cached ${this.world.chunks.size}, edits ${this.world.editCount}`
      )
      this.tickTotal = this.tickMax = this.tickCount = 0
      this.lastTickLog = Date.now()
    }
  }

  private sleepTimer = 0
  private raidTimer = 0
  private mapTimer = 0
  /** a creative map list went out (an empty one follows when the room is down to one player) */
  private mapSent = false
  /** all players in bed for SLEEP_SECONDS: skip to sunrise and wake everyone (Java: 100 % must sleep) */
  private tickSleep(dt: number) {
    let n = 0
    for (const pd of this.players.values()) if (pd.sleeping) n++
    if (n === 0) {
      this.sleepTimer = 0
      return
    }
    const morning = isDaytime(this.session.skyTime)
    if (n < this.clients.length && !morning) {
      this.sleepTimer = 0
      return
    }
    this.sleepTimer += dt
    if (this.sleepTimer < SLEEP_SECONDS && !morning) return
    if (!morning) {
      this.session.skipNight()
      if (!skyPlain(this.session.sky)) this.broadcast('sky', this.session.sky)
    }
    this.sleepTimer = 0
    for (const pd of this.players.values()) pd.sleeping = false
    this.broadcast('morning', {})
    this.sendSleepers()
  }

  private runTick(dtMs: number) {
    const dt = Math.min(dtMs, 250) / 1000
    this.simPlayers.length = 0
    this.state.players.forEach((p, id) => {
      const pd = this.players.get(id)
      // key: owners of tamed wolves (guests: their session); held: animals follow their food
      // hidden: invisible players go unnoticed by monsters
      const hidden = !!pd && (pd.inv.effects.invisibility?.t ?? 0) > this.session.time
      // (a visiting ghost counts as dead to the sim: no pickups, no blows, no block under it, monsters ignore it)
      const ghost = this.ghosts.has(id)
      this.simPlayers.push({ id, x: p.x, y: p.y, z: p.z, dead: p.dead || ghost, ry: p.ry, key: pd?.key ?? undefined, held: pd?.inv.held?.id, hidden, push: pd?.push, creative: this.creative })
    })
    this.session.tick(dt, this.simPlayers)
    this.tickSleep(dt)
    this.state.time = this.session.time

    // inventories changed by pickups go back to their owners
    for (const client of this.clients) {
      const pd = this.players.get(client.sessionId)
      if (pd) this.flushInventory(client, pd)
    }

    // a raid's bar for everyone near it (sent when it changes, in steps of 2 %)
    this.raidTimer -= dt
    if (this.raidTimer <= 0) {
      this.raidTimer = 0.5
      for (const client of this.clients) {
        const pd = this.players.get(client.sessionId)
        const p = this.state.players.get(client.sessionId)
        if (!pd || !p) continue
        const info = this.session.sim.raidNear(p.x, p.z)
        const json = info ? JSON.stringify({ ...info, left: Math.round(info.left * 50) / 50 }) : ''
        if (json !== (pd.raidSent ?? '')) {
          pd.raidSent = json
          client.send('raid', info ? JSON.parse(json) : null)
        }
        // content phase 12: a boss's bar (the Void Wyrm, the Ashen Revenant)
        const boss = this.session.sim.bossNear(p.x, p.z)
        const bj = boss ? JSON.stringify({ name: boss.name, left: Math.round(boss.left * 100) / 100 }) : ''
        if (bj !== (pd.bossSent ?? '')) {
          pd.bossSent = bj
          client.send('boss', boss ? JSON.parse(bj) : null)
        }
      }
    }

    // creative: everyone's map shows every player in the world (names and places, not the invisible),
    // also those too far away to be in their view. Alone: nothing is sent, but once after the last
    // other player left an empty list, so their marker does not stay behind.
    if (this.creative) {
      this.mapTimer -= dt
      if (this.mapTimer <= 0) {
        this.mapTimer = MAP_PLAYERS_EVERY
        if (this.clients.length > 1) {
          const list: { id: string; n: string; x: number; z: number }[] = []
          this.state.players.forEach((p, id) => {
            const pd = this.players.get(id)
            if (p.dead || (pd && (pd.inv.effects.invisibility?.t ?? 0) > this.session.time)) return
            list.push({ id, n: p.displayName || p.username || 'Player', x: Math.round(p.x), z: Math.round(p.z) })
          })
          this.broadcast('map_players', list)
          this.mapSent = true
        } else if (this.mapSent) {
          this.broadcast('map_players', [])
          this.mapSent = false
        }
      }
    }

    // mirror the sim into the schema (adds / updates / removals)
    const now = Date.now()
    const sim = this.session.sim
    const mobs = this.state.mobs
    for (const m of sim.mobs.values()) {
      const key = String(m.id)
      let s = mobs.get(key)
      if (!s) {
        s = new MobState()
        s.type = m.type
        s.hurtAt = 0
        mobs.set(key, s)
        this.reveal(s, m.x, m.z, MOB_VIEW)
      }
      s.x = m.x
      s.y = m.y
      s.z = m.z
      s.ry = m.ry
      s.health = m.health
      s.fuse = m.fuse
      s.burning = m.burning
      s.flags = mobFlags(m)
      s.v = mobVariant(m)
      const rider = m.cart?.rider ?? m.rider ?? ''
      if (s.rider !== rider) s.rider = rider
      if (this.lastHurt.get(m.id) !== m.hurtAt) {
        this.lastHurt.set(m.id, m.hurtAt)
        if (m.hurtAt > 0) s.hurtAt = now
      }
    }
    mobs.forEach((_, key) => {
      if (!sim.mobs.has(Number(key))) {
        mobs.delete(key)
        this.lastHurt.delete(Number(key))
      }
    })

    const items = this.state.items
    for (const it of sim.items.values()) {
      const key = String(it.id)
      let s = items.get(key)
      if (!s) {
        s = new ItemState()
        s.item = it.item
        s.count = it.count
        items.set(key, s)
        this.reveal(s, it.x, it.z, ITEM_VIEW)
      }
      s.count = it.count
      s.x = it.x
      s.y = it.y
      s.z = it.z
    }
    items.forEach((_, key) => {
      if (!sim.items.has(Number(key))) items.delete(key)
    })
    if (++this.viewTick >= VIEW_TICKS) {
      this.viewTick = 0
      this.updateViews()
    }
  }

  // ------------------------------------------------------------ interest management

  /** send a message only to players within `range` blocks of (x, z) */
  private sendNear(type: string, msg: unknown, x: number, z: number, range: number) {
    const r2 = range * range
    for (const c of this.clients) {
      const p = this.state.players.get(c.sessionId)
      if (p && (p.x - x) ** 2 + (p.z - z) ** 2 <= r2) c.send(type, msg)
    }
  }

  /** show a new entity at once to the players near it (the periodic pass handles the rest) */
  private reveal(obj: object, x: number, z: number, range: number) {
    const r2 = range * range
    for (const c of this.clients) {
      const p = this.state.players.get(c.sessionId)
      if (c.view && p && (p.x - x) ** 2 + (p.z - z) ** 2 < r2) c.view.add(obj as never)
    }
  }

  /** add what came into range, remove what left it (16 blocks of slack so nothing flickers) */
  private fit(view: StateView, obj: object, dx: number, dz: number, range: number) {
    const d2 = dx * dx + dz * dz
    const has = view.has(obj as never)
    if (!has && d2 < range * range) view.add(obj as never)
    else if (has && d2 > (range + 16) * (range + 16)) view.remove(obj as never)
  }

  /** each player's view: nearby players, mobs, items and furnaces (their own player always) */
  private updateViews() {
    const playerView = this.groundWorld ? LAYOUT_VIEW : PLAYER_VIEW
    for (const c of this.clients) {
      const view = c.view
      const me = this.state.players.get(c.sessionId)
      if (!view || !me) continue
      this.state.players.forEach((p, id) => {
        if (id === c.sessionId) return
        // (a visiting ghost is in no one's view)
        if (this.ghosts.has(id)) view.has(p as never) && view.remove(p as never)
        else this.fit(view, p, p.x - me.x, p.z - me.z, playerView)
      })
      this.state.mobs.forEach(m => this.fit(view, m, m.x - me.x, m.z - me.z, MOB_VIEW))
      this.state.items.forEach(it => this.fit(view, it, it.x - me.x, it.z - me.z, ITEM_VIEW))
      this.state.furnaces.forEach((f, key) => {
        const pos = this.furnacePos.get(key)
        if (pos) this.fit(view, f, pos[0] - me.x, pos[1] - me.z, FURNACE_VIEW)
      })
    }
  }

  /** the online count, for everyone and for the room listing (setMetadata REPLACES: always the whole object) */
  private updateOnline(leftAt?: number) {
    this.state.online = this.clients.length
    this.listingMeta.online = this.clients.length
    this.setMetadata({ ...this.listingMeta })
    // menus on any server read the count from storage (it counts only while this room holds the lease)
    if (this.persistent && this.store) {
      this.store.setOnline(this.worldId, this.owner, this.clients.length, leftAt).catch(e => console.warn('[world] online count not saved:', (e as Error).message))
    }
  }

  // ------------------------------------------------------------ players

  async onJoin(client: Client, options: JoinOptions) {
    // Join by Code with an invite: its secret must match (a wrong one never lands in the world);
    // the right one makes the player a member of the world
    let invited = false
    if (typeof options?.invite === 'string' && options.invite) {
      const code = options.invite.toUpperCase().replace(/[^A-Z0-9]/g, '')
      if (!this.meta.inviteCode || code !== this.meta.inviteCode) throw new Error('invalid invite code')
      invited = true
    }
    this.emptyTimer?.clear()
    this.emptyTimer = null

    // identity from onAuth; guests get the real session id now
    const auth: VerifiedPlayer = client.auth?.playerId ? client.auth : guestPlayer(client.sessionId, options?.guestName)
    if (auth.guest) auth.playerId = `guest_${client.sessionId}`
    // the guest progress this browser keeps: a guest plays under it (an account may take it over below)
    const device = deviceGuestKey(options?.guestKey)
    const key = auth.accountId ? `legion_${auth.accountId}` : device

    // a player's live state taken over by a new session (the old one is closed and saves nothing more)
    const takeOver = (other: Client, od: PlayerData, as: string) => {
      const op = this.state.players.get(other.sessionId)
      od.key = null // the old session must not save over the new one
      const taken: PlayerData = {
        ...od,
        key: as,
        seq: 0,
        invDirty: true,
        saveDirty: true,
        chunkTokens: CHUNK_BURST,
        chunkAt: Date.now(),
        openChest: null,
        sleeping: false,
        invited: od.invited || invited,
        visit: !!options?.visit && od.visit,
        lastInput: Date.now(),
        afkWarned: false,
        seenSent: -1
      }
      other.leave(CLOSE_REPLACED)
      return { pd: taken, pos: op ? { x: op.x, y: op.y, z: op.z } : null }
    }

    // the same player joined again (second tab, reconnect): take over its live state
    let pd: PlayerData | null = null
    let livePos: { x: number; y: number; z: number } | null = null
    if (key) {
      for (const other of this.clients) {
        const od = this.players.get(other.sessionId)
        if (other.sessionId === client.sessionId || !od || od.key !== key) continue
        const t = takeOver(other, od, key)
        pd = t.pd
        if (t.pos) livePos = t.pos
      }
    }

    // saved progress
    let rec: PlayerRecord | null = null
    if (!pd && key && this.persistent && this.store) {
      try {
        rec = await this.store.loadPlayer(this.worldId, key)
        // a guest's progress already handed to an account starts again (it is the account's now)
        if (rec?.usedBy) rec = null
      } catch (e) {
        console.warn('[world] could not load player:', (e as Error).message)
      }
    }

    // a seat: members may take the reserved ones; a queue goes first; inactive worlds are members only
    // (checked before a guest's progress is handed over, so a refused join loses nothing)
    let seatHeld = false
    if (!pd) {
      // One Block: an island here is a home (a reserved seat, and in even when the world has been quiet)
      const member = invited || isMember(rec, key, this.meta.creator) || (this.oneBlockWorld && [key, device].some(k => !!k && !!this.session.oneBlock?.homeOf(k)))
      // a private server: its maker (the join that created it), members and people with the address
      const maker = this.creating && !this.creatorSession && this.players.size === 0 && this.seatsPending === 0
      if (this.meta.private && !member && !maker) throw new Error(`world ${this.worldId} is private: join with its server address`)
      if (maker) this.creatorSession = client.sessionId
      const now = Date.now()
      if (!this.groundWorld && (this.meta.lastActiveAt ?? now) < now - ACTIVE_MS && this.players.size === 0 && !member) {
        throw new Error(`world ${this.worldId} is inactive: only its members can join`)
      }
      let waiting: Awaited<ReturnType<Store['queueActive']>> = []
      if (this.persistent && this.store) {
        try {
          waiting = await this.store.queueActive(this.worldId, now)
        } catch (e) {
          console.warn('[world] queue unavailable:', (e as Error).message)
        }
      }
      // players in (and joins already let in) take seats; checked after the last await, so two joins
      // at once never both take the last seat
      const waits = waiting.map(e => ({ key: e.key, member: e.member, since: e.since, offerUntil: e.offerUntil }))
      if (!mayTakeSeat(key, member, this.players.size + this.seatsPending, waits, Date.now(), this.groundWorld ? ROOM_SEATS : undefined)) {
        throw new Error(`world ${this.worldId} is full`)
      }
      this.seatsPending++
      seatHeld = true
      if (key && waiting.some(e => e.key === key)) void this.store?.queueRemove(this.worldId, key).catch(() => undefined)
      // an inactive world becomes active again once a member is in
      if ((this.meta.lastActiveAt ?? now) < now - ACTIVE_MS) {
        this.meta.lastActiveAt = now
        this.worldDirty = true
      }
    }
    // a guest's progress that became this account's: the key it was kept under (its island goes with it)
    let carried: string | null = null
    try {
      if (!pd && !rec && key && this.persistent && this.store) {
        // a guest's progress handed to this account
        for (const guestId of auth.carriedFrom) {
          rec = await this.store.claimGuest(this.worldId, `legion_${guestId}`, key)
          if (rec) {
            carried = `legion_${guestId}`
            console.log(`[world] guest progress of ${guestId} carried to ${key}`)
            break
          }
        }
        // what this browser played here as a guest before signing in: that guest's live state when they
        // are still in (signed in mid-game; the saved copy is marked as taken too), else the saved copy
        if (!rec && auth.accountId && device) {
          const live = this.clients.find(c => c.sessionId !== client.sessionId && this.players.get(c.sessionId)?.key === device)
          const od = live ? this.players.get(live.sessionId) : undefined
          if (live && od) {
            const t = takeOver(live, od, key)
            pd = t.pd
            if (t.pos) livePos = t.pos
          }
          const saved = await this.store.claimGuest(this.worldId, device, key)
          if (pd || saved) {
            carried = device
            console.log(`[world] ${this.worldId}: this browser's guest progress carried to ${key}`)
          }
          if (!pd) rec = saved
        }
      }
    } catch (e) {
      console.warn('[world] could not load player:', (e as Error).message)
    } finally {
      if (seatHeld) this.seatsPending--
    }
    if (!pd) {
      const inv = new Inventory()
      if (rec) inv.load(rec.inventory)
      inv.infinite = this.creative
      // Build Ground: a player with an empty hotbar (new to the room, a cleared bag, an old save with things
      // only in the bag) starts with building blocks in it (the user, 2026-12-17: wood and the like, ready to build)
      if (this.groundWorld && inv.slots.slice(0, HOTBAR_SIZE).every(s => !s)) STARTER_HOTBAR.forEach((id, i) => (inv.slots[i] = { id, count: 64 }))
      pd = {
        key,
        inv,
        survival: rec?.survival ?? null,
        seq: 0,
        invDirty: true,
        saveDirty: !!rec,
        chunkTokens: CHUNK_BURST,
        chunkAt: Date.now(),
        waypoints: cleanWaypoints(rec?.waypoints),
        openChest: null,
        bed: cleanBed(rec?.bed),
        sleeping: false,
        playtimeBase: typeof rec?.playtime === 'number' && rec.playtime > 0 ? rec.playtime : 0,
        sessionStart: Date.now(),
        invited,
        visit: !!options?.visit,
        lastPlayedBase: rec?.lastPlayed ?? 0,
        lastInput: Date.now(),
        afkWarned: false,
        seenSent: -1
      }
    }
    this.players.set(client.sessionId, pd)
    this.session.setJob(client.sessionId, rec?.job)
    // the world's creator: the first player with an account in a world this room made
    if (this.creating && key && !this.meta.creator) {
      this.meta.creator = key
      this.worldDirty = true
      // saved now: the creator's menu shows the invite code at once
      void this.saveWorld()
    }

    // One Block: the player's own island (its first block put down the first time, a wooden pickaxe in
    // their hand), where they start
    if (this.oneBlockWorld) {
      // a guest's island goes with their progress (unless this account has one here already)
      if (carried && key) this.session.rekeyIsland(carried, key)
      const got = this.session.ensureIsland(this.isleOwner(client.sessionId), pd.inv)
      if (!got) {
        this.players.delete(client.sessionId)
        throw new Error(`world ${this.worldId} is full`)
      }
      if (got.made) pd.invDirty = pd.saveDirty = true
      // (their name on their islands' team lists)
      this.session.oneBlock?.rename(this.isleOwner(client.sessionId), (auth.displayName || auth.username || '').trim() || 'Player')
      pd.spawn = this.pickSpawn(client.sessionId)
    }
    const p = new PlayerState()
    // (Build Ground: always in the lobby first, never where they last stood)
    let pos = livePos ?? (!this.groundWorld && rec?.pos && rec.pos.y > 0 && rec.pos.y < HEIGHT ? { x: rec.pos.x, y: rec.pos.y + EYE_HEIGHT, z: rec.pos.z } : null)
    // first time here (either mode): a spot of their own, away from the players already in
    if (!pos) {
      pd.spawn = this.pickSpawn(client.sessionId)
      pos = { x: pd.spawn.x, y: pd.spawn.y + EYE_HEIGHT, z: pd.spawn.z }
    }
    if (!livePos) {
      pd.protectUntil = Date.now() + SPAWN_GUARD_MS
      // no monster waits where they come in
      this.session.playerSpawned(client.sessionId, pos?.x ?? this.spawn.x, pos?.z ?? this.spawn.z)
    }
    p.x = pos?.x ?? this.spawn.x
    p.y = pos?.y ?? this.spawn.y + EYE_HEIGHT
    p.z = pos?.z ?? this.spawn.z
    p.ry = 0
    p.playerId = auth.playerId
    p.username = auth.username
    p.displayName = auth.displayName
    p.equipped = sanitizeEquipped(options?.equipped)
    p.proportions = sanitizeProportions(options?.proportions)
    p.emote = ''
    p.emoteAt = 0
    p.dead = false
    this.state.players.set(client.sessionId, p)
    // this player's view of the world: itself, then whatever is near (updateViews)
    client.view = new StateView()
    client.view.add(p)
    this.updateViews()
    this.updateOnline()
    // first time in this world: saved at once, so it shows in the player's My Worlds right away (an
    // account's: a guest has no My Worlds); a guest's progress carried over: kept under the account at once
    if (key && (carried || (auth.accountId && !rec && !livePos))) void this.savePlayer(client.sessionId, pd)
    // friend-join toasts: everyone else hears who came in (players far away are not in their view)
    if (auth.username) this.broadcast('joined', { username: auth.username }, { except: client })
    console.log(`[world] ${this.worldId}: ${client.sessionId} joined as ${auth.playerId}${rec ? ' (saved progress)' : ''} (${this.clients.length}/${this.seatCap})`)
  }

  async onLeave(client: Client) {
    this.chatLimit.forget(client.sessionId)
    const pd = this.players.get(client.sessionId)
    const sp = this.simPlayer(client)
    if (pd && sp) {
      // an open screen closes: crafting grid and cursor go back, overflow falls on the ground
      this.session.spill(sp, pd.inv.closeScreens())
      await this.savePlayer(client.sessionId, pd)
    }
    // One Block: the island of a guest without a progress key is let go (nothing of theirs is kept)
    if (this.oneBlockWorld && pd && !pd.key) {
      // off a team they were on (its panels told); their own island's team go back to their own islands
      this.session.leaveIsland(`guest:${client.sessionId}`)
      const isle = this.session.oneBlock?.islands.get(`guest:${client.sessionId}`)
      const team = isle ? [...isle.team] : []
      this.session.oneBlock?.forget(`guest:${client.sessionId}`)
      for (const c of this.clients) if (c.sessionId !== client.sessionId && team.includes(this.isleOwner(c.sessionId))) this.isleBackHome(c, 'The island\'s owner left: back to your own island')
    }
    this.isleAt.delete(client.sessionId)
    this.ghosts.delete(client.sessionId)
    this.isleInvites.delete(client.sessionId)
    for (const [sid, inv] of this.isleInvites) if (inv.from === client.sessionId) this.isleInvites.delete(sid)
    this.players.delete(client.sessionId)
    this.state.players.delete(client.sessionId)
    this.session.forget(client.sessionId)
    this.updateOnline(pd ? Date.now() : undefined)
    this.sendSleepers()
    console.log(`[world] ${this.worldId}: ${client.sessionId} left (${this.clients.length}/${this.seatCap})`)

    // autosave what changed whenever a player leaves; the last one out closes the room
    void this.saveAll(false)
    if (this.clients.length === 0 && !this.emptyTimer) {
      this.emptyTimer = this.clock.setTimeout(() => {
        if (this.clients.length === 0) void this.disconnect()
      }, EMPTY_CLOSE_MS)
    }
  }

  /** tick times since the last call (load tests) */
  private takeStats(): RoomStats {
    const ring = this.tickRing
    const n = Math.min(this.tickRingN - this.tickRingRead, TICK_RING)
    const times: number[] = []
    if (ring) for (let i = this.tickRingN - n; i < this.tickRingN; i++) times.push(ring[i % TICK_RING])
    this.tickRingRead = this.tickRingN
    times.sort((a, b) => a - b)
    const r2 = (v: number) => Math.round(v * 100) / 100
    return {
      worldId: this.worldId,
      players: this.clients.length,
      tick: {
        avg: times.length ? r2(times.reduce((a, b) => a + b, 0) / times.length) : 0,
        p95: times.length ? r2(times[Math.min(times.length - 1, Math.floor(times.length * 0.95))]) : 0,
        max: times.length ? r2(times[times.length - 1]) : 0,
        samples: times.length
      },
      mobs: this.session.sim.mobs.size,
      items: this.session.sim.items.size,
      chunks: this.world.chunks.size,
      edits: this.world.editCount
    }
  }

  /**
   * A deploy or scale-down (SIGTERM; Legion waits for the process): tell the players, then the default
   * (everyone is disconnected; onDispose saves the world and gives it back). Their browsers resolve
   * again through the matchmaker and rejoin the world on the new pod (network/index.ts rejoinAfterDrop).
   */
  onBeforeShutdown() {
    this.broadcast('chat', { from: '', name: '', text: 'Server update: moving you to a new server...' } satisfies ChatLine)
    setTimeout(() => super.onBeforeShutdown(), 300)
  }

  async onDispose() {
    roomStats.delete(this.roomId)
    this.stopKnobs?.()
    this.stopKnobs = null
    await this.saveAll(true)
    if (this.persistent && this.store) {
      try {
        await this.store.release(this.worldId, this.owner)
      } catch {
        /* the lease simply expires */
      }
    }
    console.log(`[world] room ${this.roomId} closed ${this.worldId}${this.persistent ? ' (saved)' : ''}`)
  }
}
