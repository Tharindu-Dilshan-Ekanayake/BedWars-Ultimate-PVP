import { Room, matchMaker, type Client, type AuthContext } from 'colyseus'
import { ItemState, PlayerState, WorldState } from './schema/WorldState.ts'
import {
  deviceGuestKey,
  guestPlayer,
  verifyGameToken,
  type VerifiedPlayer
} from '../bloxity/auth.ts'
import { sanitizeEquipped, sanitizeProportions } from '../bloxity/equipped.ts'
import { VoxelWorld, packChunkSet } from '../sim/voxel.ts'
import { GameSession } from '../sim/session.ts'
import { GEN_BEDWARS, GEN_LOBBY, findWorldSpawn, generateChunk } from '../sim/worldgen.ts'
import { BW_VIEW, bwLayout, bwMapName, bwRandomMap, teamDef } from '../sim/bedwars.ts'
import { LOBBY_VIEW } from '../sim/lobby.ts'
import {
  LOBBY_SEATS,
  MODES,
  PIN_LEN,
  PIN_NEEDED,
  PIN_WRONG,
  ROOM_CODE_CHARS,
  ROOM_CODE_LEN,
  cleanPin,
  cleanRoomCode,
  modeById,
  privateMode,
  type ModeDef
} from '../sim/modes.ts'
import { isBed } from '../sim/blocks.ts'
import { BedWarsMatch, type BwHost } from './bedwars.ts'
import { BotCrew } from './bots.ts'
import { LobbyGame } from './lobby.ts'
import type { RoomGame } from './game.ts'
import Inventory, { applyInvOp, type InvOp } from '../sim/inventory.ts'
import { ACT_MASK, CHUNK, EYE_HEIGHT } from '../sim/constants.ts'
import type { SimPlayer } from '../sim/drops.ts'
import { StateView } from '@colyseus/schema'
import type { ChestView } from '../sim/session.ts'
import { roomStats, statsEnabled, type RoomStats } from '../api/stats.ts'
import { ChatLimiter, cleanChat, type ChatLine } from '../sim/chat.ts'
import { knobsMessage, onKnobsChange } from '../events.ts'

/**
 * One room: the lobby (rooms/lobby.ts: an island with a portal for each match type) or a BedWars match of
 * one type (rooms/bedwars.ts: teams, beds, generators, shop). Which one is the room kind's own option
 * (server/src/index.ts: a client cannot change it). Nothing is kept: the world is made from code
 * (sim/lobby.ts, sim/bedwars.ts) for every room and every match, players come as they are and leave with
 * nothing. This room owns the connections, the players' inventories, the world and the simulation, and
 * checks every message before the session applies it; the game (RoomGame) says what is allowed.
 */

/** tick times kept for load tests (GET /api/stats): the last TICK_RING ticks */
const TICK_RING = 1200

const envNumber = (name: string, fallback: number) => {
  const v = Number(process.env[name])
  return Number.isFinite(v) && v > 0 ? v : fallback
}
// max edited blocks one world keeps (~36 bytes each in memory)
const MAX_EDITS = 2_000_000
// chunk edit requests: chunks per message
const MAX_CHUNKS_PER_REQUEST = 400
// per-player chunk budget: refills 300 chunks / s, bursts up to 1200 (the whole map is far less)
const CHUNK_RATE = 300
const CHUNK_BURST = 1200
/** find_room (the lobby menu's Join): a few lookups at once, then one a second (each asks the matchmaker) */
const FIND_BURST = 5
/** a private room takes this many wrong PINs a minute, then no PIN at all until the minute is over (guessing) */
const PIN_TRIES = 20
/** a private room's name on Boxity's Open Rooms (the lock: joining asks for its PIN) */
const privateName = (mode: ModeDef) => `🔒 Bed Battles ${mode.name}`
// Boxity emote catalogue ids are 24-char hex strings
const EMOTE_ID_RE = /^[a-f0-9]{24}$/i
// simulation step (ms)
const SIM_STEP = 100
/** the room stays this long after the last player left (a quick rejoin finds it), then closes */
const EMPTY_CLOSE_MS = envNumber('WORLD_EMPTY_CLOSE_SECONDS', 30) * 1000
/** idle this long (no input): kicked to free the seat (a warning comes a minute before) */
const AFK_MS = Math.min(86400, Math.max(5, Math.round(envNumber('WORLD_AFK_SECONDS', 600)))) * 1000
// interest management: what each player receives (blocks); views refresh every VIEW_TICKS sim steps
const ITEM_VIEW = 48
const ARROW_RANGE = 96
const VIEW_TICKS = 5
/** close codes the game uses (Colyseus keeps 4000-4003 and 4010): the client never rejoins after these */
export const CLOSE_REPLACED = 4101 // the same account joined this match again (another tab / device)
/** Colyseus: the player left on purpose (room.leave() in the browser) */
const CLOSE_CONSENTED = 4000
export const CLOSE_AFK = 4102 // idle too long: kicked to free the seat

/** the eye and yaw; also the pitch, ACT_* flags and the swing counter (for others' animations) */
type MoveMessage = { x: number; y: number; z: number; ry: number; rx?: number; f?: number; sw?: number }
type BreakMessage = { seq?: number; x: number; y: number; z: number }
type PlaceMessage = { seq?: number; x: number; y: number; z: number; id: number }
type AvatarMessage = { equipped?: unknown; proportions?: unknown }
type EmoteMessage = { id?: string }
type AttackPlayerMessage = { seq?: number; target?: string; crit?: boolean }
/** a bow shot or a throw: the look direction and how far the bow was drawn (0..1) */
type ShootMessage = { seq?: number; dx?: number; dy?: number; dz?: number; power?: number }
type SeqMessage = { seq?: number }
type DeadMessage = { seq?: number; dead?: boolean }
type InvMessage = { seq?: number; op?: InvOp }
/** flat [cx, cz, cx, cz, ...] */
type ChunksMessage = { c?: unknown }
type ChestOpenMessage = { key?: unknown }

/** the room kind's own options (server/src/index.ts; they win over anything a client sends) */
export type CreateOptions = {
  /** 'lobby', a match type's id, or 'private' (sim/modes.ts) */
  mode?: string
  /** from the browser that makes a private room: the team size and teams (4 or 8), bots at the start, and its PIN (the maker's own join carries it) */
  team?: unknown
  teams?: unknown
  bots?: unknown
  pin?: unknown
}

/** What the client may send when joining. Nothing here is trusted as an identity. */
export type JoinOptions = {
  /** Legion.SDK.auth.getToken() - verified with Boxity in onAuth */
  token?: string
  /** display name for Boxity guests (display only) */
  guestName?: string
  /** a guest's secret kept by their browser: the same guest after a reconnect (bloxity/auth.ts deviceGuestKey) */
  guestKey?: string
  equipped?: unknown
  proportions?: unknown
  /** a private room's PIN (sim/modes.ts cleanPin) */
  pin?: unknown
}

/** server-side state of one connected player */
type PlayerData = {
  /** who they are across reconnects: 'legion_<account id>', or 'guest_<hash>' for a guest whose browser keeps a guest secret; null: a guest for one visit */
  key: string | null
  inv: Inventory
  /** last inventory-changing message applied (the browser replays newer ones) */
  seq: number
  invDirty: boolean
  /** chunk requests left (token bucket, see CHUNK_RATE) and when it was last refilled */
  chunkTokens: number
  chunkAt: number
  /** room-code lookups left (find_room: FIND_BURST, one more a second) and when last refilled */
  findTokens?: number
  findAt?: number
  /** the chest this player has open ("x,y,z"), null when none */
  openChest: string | null
  /** last input (moving, looking, mining...): idle players are kicked to free the seat */
  lastInput: number
  afkWarned: boolean
  /** where this player (re)starts: the waiting room, their island, or over the middle (watching) */
  spawn?: { x: number; y: number; z: number } | null
  /** just (re)spawned: other players' blows do nothing until then (ms; hitting someone ends it) */
  protectUntil?: number
  /** the last player who hit them and when (ms): whoever kills them gets what they carried */
  lastHit?: { id: string; name: string; at: number } | null
}

/** after a (re)spawn other players cannot hurt you for this long (ms) */
const SPAWN_GUARD_MS = 4000
/** a death this soon after another player's blow names them (ms) */
const KILL_CREDIT_MS = 10000

/** the inventory screen moves things round, nothing more (no crafting, stations or backpacks) */
const BW_INV_OPS: ReadonlySet<string> = new Set(['select', 'click', 'shift', 'close', 'wear', 'swapHands'])

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && Math.abs(v) < 1e7
/** a block's "x,y,z" */
const KEY_RE = /^-?\d+,-?\d+,-?\d+$/

export class WorldRoom extends Room<{ state: WorldState; auth: VerifiedPlayer }> {
  // ROOM SIZE: the match type's seats (sim/modes.ts), or the lobby's; set in onCreate. A pod holds several
  // rooms: the deploy's seatCap (.github/workflows/deploy.yml) is the players a pod takes in all
  maxClients = LOBBY_SEATS
  /** how many may play here (maxClients: Colyseus locks a full room by it) */
  private seats = LOBBY_SEATS
  /**
   * Everyone sees the whole world (blocks): every player, every block change and every chunk's edits reach
   * everyone in the room, across the map from anywhere (watchers fly round it); and in chunks
   */
  private view = BW_VIEW
  private chunkReach = Math.ceil(BW_VIEW / CHUNK)
  // closed by the empty-room timer (see onLeave)
  autoDispose = false
  // ~20 state patches / second
  patchRate = 50
  maxMessagesPerSecond = 60
  /** errors already logged this minute (onUncaughtException), so a bug repeating every tick cannot flood the log */
  private errorLog = { at: 0, count: 0 }

  /**
   * A bug in the game tick, a timer, onLeave or onDispose: Colyseus catches it here instead of letting it
   * reach the process (which would shut down every match on this server). The room keeps running; the
   * error is logged (at most 20 a minute, then a count).
   */
  onUncaughtException(err: Error, methodName: string) {
    // a refused create / join (match full) is passed on to the player, not a bug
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
  private players = new Map<string, PlayerData>()
  private worldId = ''
  /** the player whose own chest action is being applied (they get it with their ack) */
  private chestActor = ''
  /** the match (rooms/bedwars.ts) or the lobby (rooms/lobby.ts) */
  private game!: RoomGame
  /** a match's bots in its empty seats (rooms/bots.ts): players without a connection; null in the lobby */
  private bots: BotCrew | null = null
  /** players out of the game's way (dead, or watching): in no one's view, dead to the sim */
  private ghosts = new Set<string>()
  /**
   * A player out of the game's way (dead, or watching): a ghost (in no one's view, dead to the sim),
   * or back in it (shown at once to the players near)
   */
  private setGhost(id: string, on: boolean) {
    if (on === this.ghosts.has(id)) return
    const me = this.state.players.get(id)
    if (on) {
      this.ghosts.add(id)
      if (me) for (const c of this.clients) if (c.sessionId !== id) c.view?.remove(me as never)
      return
    }
    this.ghosts.delete(id)
    if (me) this.reveal(me, me.x, me.z, this.view)
  }
  /** a player's name as others see it */
  private nameOf(sessionId: string) {
    const p = this.state.players.get(sessionId)
    return (p?.displayName || p?.username || '').trim() || 'Player'
  }
  private viewTick = 0
  /**
   * The room's listing (Boxity's Open Rooms: server/src/legion-room-reporter.ts): its kind ('lobby', a match
   * type, 'private'), whether a match runs, whether joining needs a PIN (never the PIN itself: this goes to
   * Boxity), and a private room's team size
   */
  private listingMeta = { worldId: '', publicName: 'Bed Battles', online: 0, maxOnline: LOBBY_SEATS, mode: '', started: false, pin: false, team: 0, teams: 0, map: '' }
  /** a private room's PIN ('' in any other room); the identities that came in with it (they come back without) */
  private pin = ''
  private admitted = new Set<string>()
  /** someone came in already (the room's maker is the first: it carries the PIN it made the room with) */
  private hostSeen = false
  /** wrong PINs this minute, and when the minute started (ms) */
  private pinFails = { at: 0, n: 0 }
  private emptyTimer: { clear(): void } | null = null
  /** Boxity events: stops following the knobs (onDispose) */
  private stopKnobs: (() => void) | null = null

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
      guest: false
    }
    return player
  }

  private simPlayer(client: Client): SimPlayer | null {
    const p = this.state.players.get(client.sessionId)
    const pd = this.players.get(client.sessionId)
    return p ? { id: client.sessionId, x: p.x, y: p.y, z: p.z, dead: p.dead, ry: p.ry, key: pd?.key ?? undefined, held: pd?.inv.held?.id } : null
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
  private ack(client: Client, pd: PlayerData, seq: unknown) {
    if (Number.isInteger(seq) && (seq as number) > pd.seq) pd.seq = seq as number
    pd.invDirty = true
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
    client.send('inv_state', { seq: pd.seq, inv: pd.inv.snapshot(), chest })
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

  /** match chat: how fast each player may talk */
  private chatLimit = new ChatLimiter()

  messages = {
    // match chat (T): cleaned, rate limited, passed to everyone in this match (nothing is kept); names in
    // the team's colour, "!..." goes to the team only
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
      const name = p.displayName || p.username || 'Player'
      const team = p.team
      const c = teamDef(team)?.css
      if (team && text.startsWith('!') && text.length > 1) {
        const line = { from: client.sessionId, name, text: text.slice(1).trim(), c, team: true } satisfies ChatLine
        for (const o of this.clients) if (this.state.players.get(o.sessionId)?.team === team) o.send('chat', line)
        return
      }
      this.broadcast('chat', { from: client.sessionId, name, text, ...(c ? { c } : {}) } satisfies ChatLine)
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
      if (isNum(msg.rx)) p.rx = Math.max(-1.6, Math.min(1.6, msg.rx))
      if (isNum(msg.f)) p.act = msg.f & ACT_MASK
      if (isNum(msg.sw)) p.swing = msg.sw & 255
    },

    // the browser asks for its place and inventory once it is listening
    hello: (client: Client) => {
      const p = this.state.players.get(client.sessionId)
      const pd = this.players.get(client.sessionId)
      if (!p || !pd) return
      client.send('welcome', {
        pos: { x: p.x, y: p.y - EYE_HEIGHT, z: p.z },
        spawn: pd.spawn ?? this.spawn,
        world: this.worldId,
        maxOnline: this.seats
      })
      // everyone in the match right now (also those not in the view)
      const names: string[] = []
      this.state.players.forEach((op, id) => {
        if (id !== client.sessionId && op.username) names.push(op.username)
      })
      client.send('roster', { names })
      // Boxity events: what the live events set (the browser applies the look)
      client.send('knobs', knobsMessage())
      pd.invDirty = true
      this.flushInventory(client, pd)
      // the match as it is (phase, teams, countdown)
      this.game.hello(client.sessionId)
    },

    // buy from the shop (i: its place in SHOP; the match checks the shop is near and the price)
    bw_buy: (client: Client, msg: { i?: unknown }) => {
      this.active(client)
      if (!msg || !isInt(msg.i)) return
      this.game.buy(client.sessionId, msg.i)
      const pd = this.players.get(client.sessionId)
      if (pd) this.flushInventory(client, pd)
    },

    // a private room's host: Start, and the match type (team size, teams), the bots or the map while it waits (anyone else: nothing)
    bw_start: (client: Client) => {
      this.active(client)
      this.game.hostStart(client.sessionId)
    },
    bw_priv: (client: Client, msg: { team?: unknown; teams?: unknown; bots?: unknown; map?: unknown }) => {
      this.active(client)
      if (msg && typeof msg === 'object') this.game.hostSettings(client.sessionId, msg.team, msg.bots, msg.map, msg.teams)
    },

    // a team upgrade (u: its id in UPGRADES; diamonds, at the team's shop)
    bw_up: (client: Client, msg: { u?: unknown }) => {
      this.active(client)
      if (!msg || typeof msg.u !== 'string') return
      this.game.buyUpgrade(client.sessionId, msg.u)
      const pd = this.players.get(client.sessionId)
      if (pd) this.flushInventory(client, pd)
    },

    // the browser streams the map: it asks for the edits of the chunks it is about to show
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
      const parts: { cx: number; cz: number; packed: Uint8Array }[] = []
      for (let i = 0; i < n; i++) {
        const cx = flat[i * 2]
        const cz = flat[i * 2 + 1]
        if (!Number.isInteger(cx) || !Number.isInteger(cz)) continue
        const x = cx as number
        const z = cz as number
        // near the player, or near their spawn (a respawn asks before its first position update)
        const near =
          Math.max(Math.abs(x - pcx), Math.abs(z - pcz)) <= this.chunkReach ||
          Math.max(Math.abs(x - scx), Math.abs(z - scz)) <= this.chunkReach
        if (near) parts.push({ cx: x, cz: z, packed: this.world.packChunkEdits(x, z) })
      }
      // raw bytes (no msgpack): 12 bytes per chunk + 3 per edit
      if (parts.length) client.sendBytes('chunk_edits', packChunkSet(parts))
    },

    // inventory screen actions (the browser already predicted them): no crafting, cutting or tables
    // (everything comes from the shop); anything else and the inventory goes back as it is
    inv: (client: Client, msg: InvMessage) => {
      this.active(client)
      const p = this.simPlayer(client)
      const pd = this.players.get(client.sessionId)
      if (!p || !pd || !msg || !msg.op) return
      if (!BW_INV_OPS.has(msg.op.op)) {
        this.ack(client, pd, msg.seq)
        return
      }
      const view = this.openChestOf(client, pd, p)
      const applied = applyInvOp(pd.inv, msg.op, {
        spill: stacks => this.session.spill(p, stacks),
        chest: view?.slots ?? null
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

    // open a chest: checked (a chest within reach, the team's own until the team is out), then its
    // contents go to this player only
    chest_open: (client: Client, msg: ChestOpenMessage) => {
      this.active(client)
      const p = this.simPlayer(client)
      const pd = this.players.get(client.sessionId)
      if (!p || !pd || !msg || typeof msg.key !== 'string' || !KEY_RE.test(msg.key)) return
      const [x, y, z] = msg.key.split(',').map(Number)
      if (!this.game.mayOpenChest(client.sessionId, x, y, z)) {
        pd.openChest = null
        client.send('chest', { key: msg.key, slots: null })
        return
      }
      const view = this.session.openChest(p, msg.key)
      pd.openChest = view ? msg.key : null
      client.send('chest', { key: msg.key, slots: view?.slots ?? null })
    },

    // a player finished mining a block: an enemy bed (both halves go, the match hears of it); otherwise
    // only what players put down (and that goes into the breaker's inventory)
    break: (client: Client, msg: BreakMessage) => {
      this.active(client)
      const p = this.simPlayer(client)
      const pd = this.players.get(client.sessionId)
      if (!p || !pd || !msg || !Number.isInteger(msg.x) || !Number.isInteger(msg.y) || !Number.isInteger(msg.z)) return
      const was = this.world.getBlock(msg.x, msg.y, msg.z)
      const bed = isBed(was)
      if (bed ? !this.game.breakBed(client.sessionId, msg.x, msg.y, msg.z) : !this.game.mayBreak(client.sessionId, msg.x, msg.y, msg.z)) {
        this.correct(client, msg.x, msg.y, msg.z)
        this.ack(client, pd, msg.seq)
        return
      }
      if (bed) return this.ack(client, pd, msg.seq)
      if (!this.editAllowed(msg.x, msg.y, msg.z) || this.session.breakBlock(p, msg.x, msg.y, msg.z, pd.inv) < 0) this.correct(client, msg.x, msg.y, msg.z)
      else if (was > 0) this.game.broke(client.sessionId, was)
      this.ack(client, pd, msg.seq)
    },

    // put a block down: inside the build area, never on a generator, only while in the match (TNT is lit)
    place: (client: Client, msg: PlaceMessage) => {
      this.active(client)
      const p = this.simPlayer(client)
      const pd = this.players.get(client.sessionId)
      if (!p || !pd || !msg) return
      const refused = !this.game.mayPlace(client.sessionId, msg.x, msg.y, msg.z)
      if (refused || !this.editAllowed(msg.x, msg.y, msg.z) || !this.session.placeBlock(p, msg.x, msg.y, msg.z, msg.id, pd.inv)) this.correct(client, msg.x, msg.y, msg.z)
      else this.game.placed(client.sessionId, msg.x, msg.y, msg.z, this.world.getBlock(msg.x, msg.y, msg.z))
      this.ack(client, pd, msg.seq)
    },

    // a blow on another player: only players in the match strike (not while waiting, dead or watching);
    // the session checks reach, the swing's charge and the spawn guard
    attack_player: (client: Client, msg: AttackPlayerMessage) => {
      this.active(client)
      const p = this.simPlayer(client)
      const pd = this.players.get(client.sessionId)
      if (!p || !pd || !msg || typeof msg.target !== 'string') return
      if (!this.game.canBeHit(client.sessionId)) return this.ack(client, pd, msg.seq)
      // striking ends your own spawn guard
      pd.protectUntil = 0
      // (a hit names the striker: onPvpHit)
      if (this.state.players.has(msg.target)) this.session.attackPlayer(p, msg.target, pd.inv, msg.crit === true)
      this.ack(client, pd, msg.seq)
    },

    // let go of a drawn bow: the server traces the arrow (and uses up the arrow, wears the bow)
    shoot: (client: Client, msg: ShootMessage) => {
      this.active(client)
      const p = this.simPlayer(client)
      const pd = this.players.get(client.sessionId)
      if (!p || !pd || !msg) return
      if (!this.game.canBeHit(client.sessionId)) return this.ack(client, pd, msg.seq)
      this.session.shoot(p, Number(msg.dx), Number(msg.dy), Number(msg.dz), Number(msg.power), pd.inv)
      this.ack(client, pd, msg.seq)
    },

    // throw the held thing along (dx, dy, dz): blast orbs, bridge eggs, warp pearls, pop-up towers
    throw: (client: Client, msg: ShootMessage) => {
      this.active(client)
      const p = this.simPlayer(client)
      const pd = this.players.get(client.sessionId)
      if (!p || !pd || !msg) return
      this.session.throwItem(p, Number(msg.dx), Number(msg.dy), Number(msg.dz), pd.inv)
      this.ack(client, pd, msg.seq)
    },

    // eat or drink what is held (food, potions)
    eat: (client: Client, msg: SeqMessage) => {
      this.active(client)
      const p = this.simPlayer(client)
      const pd = this.players.get(client.sessionId)
      if (!p || !pd) return
      this.session.eat(p, pd.inv)
      this.ack(client, pd, msg?.seq)
    },

    // the match takes a death (what was carried goes to the killer, nothing drops) and says when they
    // come back (or that they are out); back: a few seconds nobody can hurt them
    dead: (client: Client, msg: DeadMessage) => {
      this.active(client)
      const p = this.state.players.get(client.sessionId)
      const pd = this.players.get(client.sessionId)
      if (!p || !pd || !msg) return
      const dead = !!msg.dead
      if (dead && !p.dead) {
        p.dead = true
        this.game.died(client.sessionId)
      } else if (!dead && p.dead) {
        p.dead = false
        pd.protectUntil = Date.now() + SPAWN_GUARD_MS
      }
      this.ack(client, pd, msg.seq)
    },

    // the player changed their Boxity look (ids only, allowlisted here)
    avatar: (client: Client, msg: AvatarMessage) => {
      const p = this.state.players.get(client.sessionId)
      // a broken client may send anything: only an object is an avatar update
      if (!p || !msg || typeof msg !== 'object') return
      if ('equipped' in msg) p.equipped = sanitizeEquipped(msg.equipped)
      if ('proportions' in msg) p.proportions = sanitizeProportions(msg.proportions)
    },

    // the lobby menu's Join: is there a room with this code on this server? (its kind, and whether a match
    // runs there: joining one then watches it). Another server's rooms: the browser asks Boxity's directory
    find_room: async (client: Client, msg: { code?: unknown; pin?: unknown }) => {
      const code = cleanRoomCode(msg?.code)
      const pd = this.players.get(client.sessionId)
      if (!pd) return
      const now = Date.now()
      pd.findTokens = Math.min(FIND_BURST, (pd.findTokens ?? FIND_BURST) + (now - (pd.findAt ?? now)) / 1000)
      pd.findAt = now
      if (pd.findTokens < 1) {
        client.send('room_found', { code, ok: false, busy: true })
        return
      }
      pd.findTokens--
      let found: { name: string; clients: number; maxClients: number; private: boolean; pin: boolean; pinOk?: boolean } | null = null
      if (code)
        try {
          const [r] = await matchMaker.query({ roomId: code })
          if (r) found = { name: r.name, clients: r.clients, maxClients: r.maxClients, private: !!r.private, pin: !!(r.metadata as { pin?: unknown } | undefined)?.pin }
          // a private room and a PIN typed: is it right? (the room counts the wrong ones: guessing stops there)
          const pin = cleanPin(msg?.pin)
          if (found?.pin && pin) found.pinOk = !!(await matchMaker.remoteRoomCall(code, 'pinOk', [pin]))
        } catch {
          // (no answer: not found, or the PIN not known)
        }
      client.send('room_found', { code, ok: !!found && found.clients < found.maxClients, ...(found ?? {}) })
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

  // ------------------------------------------------------------ the match

  async onCreate(options: CreateOptions = {}) {
    // a short code for an id: friends join by it (cleanRoomCode); one no room on this server has yet
    for (let i = 0; i < 20; i++) {
      let code = ''
      for (let k = 0; k < ROOM_CODE_LEN; k++) code += ROOM_CODE_CHARS[Math.floor(Math.random() * ROOM_CODE_CHARS.length)]
      if (!(await matchMaker.query({ roomId: code })).length) {
        this.roomId = code
        break
      }
    }
    // the lobby, or a match of one type (Doubles if the kind named none)
    const lobby = options?.mode === 'lobby'
    const priv = options?.mode === 'private'
    const mode = priv ? privateMode(options?.team, options?.teams) : (modeById(options?.mode) ?? MODES[1])
    if (priv) {
      // a private room: never matchmade (only joined by its code and PIN); the PIN its maker chose, or one made here
      this.pin = cleanPin(options?.pin)
      while (this.pin.length < PIN_LEN) this.pin += String(Math.floor(Math.random() * 10))
      await this.setPrivate(true)
    }
    const gen = lobby ? GEN_LOBBY : GEN_BEDWARS
    this.worldId = `${lobby ? 'LOBBY' : 'BW'}-${this.roomId}`
    this.seats = this.maxClients = lobby ? LOBBY_SEATS : mode.seats
    this.view = lobby ? LOBBY_VIEW : BW_VIEW
    this.chunkReach = Math.ceil(this.view / CHUNK)
    this.listingMeta.publicName = lobby ? 'Bed Battles Lobby' : priv ? privateName(mode) : `Bed Battles ${mode.name}`
    this.listingMeta.maxOnline = this.seats
    this.listingMeta.mode = lobby ? 'lobby' : mode.id
    this.listingMeta.pin = priv
    this.listingMeta.team = lobby ? 0 : mode.team
    this.listingMeta.teams = lobby ? 0 : mode.teams
    // (the world is the same in every room: the seed only feeds the sim's dice)
    const seed = Math.random()
    this.state.seed = seed
    this.state.gen = gen
    // the BedWars map: one at random (a new one for every match: BedWarsMatch.reset), its islands the type's teams
    const map = lobby ? 0 : bwRandomMap()
    const layout = lobby ? 4 : mode.teams
    this.state.map = map
    this.state.layout = layout
    if (!lobby) this.listingMeta.map = bwMapName(map)
    this.world = new VoxelWorld(seed, { generate: generateChunk, maxChunks: 1024, gen: { version: gen, map, layout } })
    this.spawn = findWorldSpawn(seed, gen)

    this.session = new GameSession(
      this.world,
      {
        // block changes reach everyone (the whole map is in every player's view)
        onBlock: (x, y, z, id) => this.sendNear('block', { x, y, z, id }, x, z, this.view),
        onHurt: (playerId, amount, x, z, blocked, tap, knock) => {
          // armour may have worn: the inventory goes back with the next flush
          const pd = this.players.get(playerId)
          if (pd) pd.invDirty = true
          // (a bot keeps its own health: rooms/bots.ts)
          this.bots?.hurt(playerId, amount, x, z, knock ?? 1)
          this.clients.find(c => c.sessionId === playerId)?.send('hurt', { amount, x, z, blocked: !!blocked, ...(tap ? { tap: true } : {}), ...(knock && knock !== 1 ? { kb: Math.round(knock * 100) / 100 } : {}) })
        },
        // a player's blow or arrow hurt another: named if they die soon; landing a hit ends the striker's spawn guard
        onPvpHit: (attackerId, targetId) => {
          const tpd = this.players.get(targetId)
          const apd = this.players.get(attackerId)
          if (apd) apd.protectUntil = 0
          if (!tpd) return
          tpd.lastHit = { id: attackerId, name: this.nameOf(attackerId), at: Date.now() }
          this.bots?.struck(targetId, attackerId)
        },
        onPickup: (playerId, item, count) => {
          const pd = this.players.get(playerId)
          if (pd) pd.invDirty = true
          this.clients.find(c => c.sessionId === playerId)?.send('pickup', { item, count })
          this.game.pickedUp(playerId, item, count)
        },
        onArrow: (fx, fy, fz, tx, ty, tz, t) => this.sendNear('arrow', { fx, fy, fz, tx, ty, tz, ...(t !== undefined ? { t } : {}) }, fx, fz, ARROW_RANGE),
        onEffects: playerId => {
          const pd = this.players.get(playerId)
          if (pd) pd.invDirty = true
        },
        onChest: key => {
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
    // the match (or the lobby) runs here; teammates leave each other alone
    const match = lobby ? null : new BedWarsMatch(this.bwHost(), mode, priv ? { code: this.roomId, pin: this.pin, bots: options?.bots === true, map: -1 } : null)
    const game: RoomGame = match ?? new LobbyGame(this.lobbyHost())
    this.game = game
    if (match)
      this.bots = new BotCrew({
        world: this.world,
        session: this.session,
        match,
        player: id => this.state.players.get(id),
        inv: id => this.players.get(id)?.inv ?? null,
        died: id => {
          const p = this.state.players.get(id)
          if (!p || p.dead) return
          p.dead = true
          this.game.died(id)
        }
      })
    this.session.friendly = (a, b) => game.sameTeam(a, b)
    this.session.thrown = (p, item, fx, fy, fz, ux, uy, uz) => game.thrown(p.id, item, fx, fy, fz, ux, uy, uz)
    // the spawn guard: a player who just (re)spawned cannot be hurt by other players for a moment
    // (and only players in the match, never while waiting or watching; never in the lobby)
    this.session.canBeHit = id => game.canBeHit(id) && Date.now() >= (this.players.get(id)?.protectUntil ?? 0)
    // Boxity events: everyone in the match is told of a change (the browser applies the look)
    this.stopKnobs = onKnobsChange(() => this.broadcast('knobs', knobsMessage()))
    this.state.time = this.session.time
    this.listingMeta.worldId = this.worldId
    this.setMetadata({ ...this.listingMeta })

    if (statsEnabled) roomStats.set(this.roomId, () => this.takeStats())
    this.setSimulationInterval(dt => this.tickSim(dt), SIM_STEP)
    this.clock.setInterval(() => this.checkAfk(), Math.min(15_000, AFK_MS / 4))
    console.log(`[world] room ${this.roomId} opened ${this.worldId}`)
  }

  /**
   * Is `given` this private room's PIN? (true in any other room.) Also asked from another room's find_room
   * (the lobby menu's Join: matchMaker.remoteRoomCall), so a wrong PIN is told before the lobby is left.
   * Past PIN_TRIES wrong ones in a minute, no PIN is right until the minute is over.
   */
  pinOk(given: unknown) {
    if (!this.pin) return true
    const now = Date.now()
    if (now - this.pinFails.at > 60_000) this.pinFails = { at: now, n: 0 }
    if (cleanPin(given) === this.pin && this.pinFails.n < PIN_TRIES) return true
    this.pinFails.n++
    return false
  }

  /** where player `id` comes back */
  private setSpawn(id: string, at: { x: number; y: number; z: number }) {
    const pd = this.players.get(id)
    if (!pd) return
    pd.spawn = { x: at.x, y: at.y, z: at.z }
    pd.protectUntil = Date.now() + SPAWN_GUARD_MS
    // (a bot has no browser to move it there)
    this.bots?.placeAt(id, at)
  }

  /** n bots into the match's empty seats: room state and an inventory as any player's, then into the match */
  private addBots(n: number) {
    const bots = this.bots
    if (!bots) return
    for (let i = 0; i < n && this.players.size < this.seats; i++) {
      const { id, name } = bots.next()
      this.players.set(id, { key: null, inv: new Inventory(), seq: 0, invDirty: false, chunkTokens: 0, chunkAt: 0, openChest: null, lastInput: Date.now(), afkWarned: false })
      const p = new PlayerState()
      const at = this.game.spawnFor(id)
      p.x = at.x
      p.y = at.y + EYE_HEIGHT
      p.z = at.z
      p.ry = 0
      p.playerId = id
      p.username = ''
      p.displayName = name
      // (the default Boxity avatar, as a guest without a look of their own)
      p.equipped = sanitizeEquipped(undefined)
      p.proportions = sanitizeProportions(undefined)
      p.emote = ''
      p.emoteAt = 0
      p.dead = false
      this.state.players.set(id, p)
      bots.add(id, name)
      this.reveal(p, p.x, p.z, this.view)
      this.game.join(id)
    }
  }

  /** a bot leaves the match and the room (its seat for a player, or the match is over) */
  private removeBot(id: string) {
    if (!this.bots?.has(id)) return
    this.game.leave(id, false)
    this.bots.remove(id)
    this.ghosts.delete(id)
    this.players.delete(id)
    this.state.players.delete(id)
    this.session.forget(id)
  }

  /** what the lobby uses of this room */
  private lobbyHost() {
    return {
      inv: (id: string) => this.players.get(id)?.inv ?? null,
      invChanged: (id: string) => {
        const pd = this.players.get(id)
        if (pd) pd.invDirty = true
      },
      setSpawn: (id: string, at: { x: number; y: number; z: number }) => this.setSpawn(id, at),
      signs: this.state.signs,
      counts: this.state.counts
    }
  }

  /** what the BedWars match uses of this room */
  private bwHost(): BwHost {
    return {
      clients: () => this.clients,
      player: id => this.state.players.get(id),
      inv: id => this.players.get(id)?.inv ?? null,
      invChanged: id => {
        const pd = this.players.get(id)
        if (pd) pd.invDirty = true
      },
      name: id => this.nameOf(id),
      key: id => this.players.get(id)?.key ?? null,
      session: this.session,
      world: this.world,
      setGhost: (id, on) => this.setGhost(id, on),
      // (back on the map: a few seconds nobody can hurt them)
      setSpawn: (id, at) => this.setSpawn(id, at),
      lastHit: id => {
        const h = this.players.get(id)?.lastHit
        return h && Date.now() - h.at < KILL_CREDIT_MS ? { id: h.id, name: h.name } : null
      },
      clearHit: id => {
        const pd = this.players.get(id)
        if (pd) pd.lastHit = null
      },
      // (private while a match runs: matchmaking passes it by, a dropped player still comes back by its id;
      // a full room is locked by Colyseus itself and opens again as players leave). A private room stays
      // private. Boxity's list shows the match running either way
      lock: on => {
        this.listingMeta.started = on
        void this.setMetadata({ ...this.listingMeta })
        if (!this.pin) void this.setPrivate(on)
      },
      retitle: mode => {
        this.listingMeta.publicName = privateName(mode)
        this.listingMeta.team = mode.team
        this.listingMeta.teams = mode.teams
        void this.setMetadata({ ...this.listingMeta })
      },
      // another map or layout: made new from the start (every edit gone), and the room's listing says which
      map: () => this.world.gen.map ?? 0,
      layout: () => bwLayout(this.world.gen.layout),
      setMap: (map, layout) => {
        this.world.gen.map = map
        this.world.gen.layout = layout
        this.world.clearEdits()
        this.state.map = map
        this.state.layout = layout
        this.listingMeta.map = bwMapName(map)
        void this.setMetadata({ ...this.listingMeta })
      },
      blast: (id, amount, x, z, knock, by) => this.session.blastPlayer(id, amount, x, z, knock, by),
      broadcast: (type, msg) => this.broadcast(type, msg),
      addBots: n => this.addBots(n),
      removeBots: () => {
        for (const id of this.bots?.list() ?? []) this.removeBot(id)
      },
      isBot: id => !!this.bots?.has(id)
    }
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
          `items ${this.session.sim.items.size}, chunks cached ${this.world.chunks.size}, edits ${this.world.editCount}`
      )
      this.tickTotal = this.tickMax = this.tickCount = 0
      this.lastTickLog = Date.now()
    }
  }

  private runTick(dtMs: number) {
    const dt = Math.min(dtMs, 250) / 1000
    // the bots move and act first (their blows find the players where the last tick left them)
    this.bots?.tick(dt)
    this.simPlayers.length = 0
    this.state.players.forEach((p, id) => {
      const pd = this.players.get(id)
      // (a ghost counts as dead to the sim: no pickups, no blows, no block under it)
      this.simPlayers.push({ id, x: p.x, y: p.y, z: p.z, dead: p.dead || this.ghosts.has(id), ry: p.ry, key: pd?.key ?? undefined, held: pd?.inv.held?.id })
    })
    this.session.tick(dt, this.simPlayers)
    this.game.tick(dt)
    this.state.time = this.session.time

    // inventories changed by pickups go back to their owners
    for (const client of this.clients) {
      const pd = this.players.get(client.sessionId)
      if (pd) this.flushInventory(client, pd)
    }

    // mirror the dropped items into the schema (adds / updates / removals)
    const sim = this.session.sim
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

  /** each player's view: the other players (not ghosts) and nearby items (their own player always) */
  private updateViews() {
    for (const c of this.clients) {
      const view = c.view
      const me = this.state.players.get(c.sessionId)
      if (!view || !me) continue
      this.state.players.forEach((p, id) => {
        if (id === c.sessionId) return
        if (this.ghosts.has(id)) view.has(p as never) && view.remove(p as never)
        else this.fit(view, p, p.x - me.x, p.z - me.z, this.view)
      })
      this.state.items.forEach(it => this.fit(view, it, it.x - me.x, it.z - me.z, ITEM_VIEW))
    }
  }

  /** the online count, for everyone and for the room listing (setMetadata REPLACES: always the whole object) */
  private updateOnline() {
    this.state.online = this.clients.length
    this.listingMeta.online = this.clients.length
    this.setMetadata({ ...this.listingMeta })
  }

  // ------------------------------------------------------------ players

  onJoin(client: Client, options: JoinOptions) {
    this.emptyTimer?.clear()
    this.emptyTimer = null

    // identity from onAuth; guests get the real session id now
    const auth: VerifiedPlayer = client.auth?.playerId ? client.auth : guestPlayer(client.sessionId, options?.guestName)
    if (auth.guest) auth.playerId = `guest_${client.sessionId}`
    // the guest this browser keeps: a reconnect finds its place again
    const key = auth.accountId ? `legion_${auth.accountId}` : deviceGuestKey(options?.guestKey)

    // a private room: its PIN (its maker, and anyone who came in with it before, come in without)
    if (this.pin && this.hostSeen && !(key && this.admitted.has(key))) {
      if (!cleanPin(options?.pin)) throw new Error(PIN_NEEDED)
      if (!this.pinOk(options?.pin)) throw new Error(PIN_WRONG)
    }
    this.hostSeen = true
    if (this.pin && key) this.admitted.add(key)

    // the same player joined again (second tab, reconnect): take over its live state (the old session is
    // closed; their place in the match goes with them)
    let pd: PlayerData | null = null
    let livePos: { x: number; y: number; z: number } | null = null
    if (key) {
      for (const other of this.clients) {
        const od = this.players.get(other.sessionId)
        if (other.sessionId === client.sessionId || !od || od.key !== key) continue
        const op = this.state.players.get(other.sessionId)
        od.key = null
        pd = { ...od, key, seq: 0, invDirty: true, chunkTokens: CHUNK_BURST, chunkAt: Date.now(), openChest: null, lastInput: Date.now(), afkWarned: false }
        if (op) livePos = { x: op.x, y: op.y, z: op.z }
        other.leave(CLOSE_REPLACED)
        this.game.handOver(other.sessionId, client.sessionId)
      }
    }
    // a bot gives its seat to a player before the match starts
    const g = this.game
    if (!pd && this.players.size >= this.seats && this.bots?.size && g instanceof BedWarsMatch && (g.phase === 'waiting' || g.phase === 'starting')) {
      const ids = this.bots.list()
      this.removeBot(ids[ids.length - 1])
    }
    if (!pd && this.players.size >= this.seats) throw new Error(`room ${this.worldId} is full`)
    if (!pd) {
      pd = {
        key,
        inv: new Inventory(),
        seq: 0,
        invDirty: true,
        chunkTokens: CHUNK_BURST,
        chunkAt: Date.now(),
        openChest: null,
        lastInput: Date.now(),
        afkWarned: false
      }
    }
    this.players.set(client.sessionId, pd)

    const p = new PlayerState()
    let pos = livePos
    if (!pos) {
      // the waiting room, their island, or over the middle (watching)
      pd.spawn = this.game.spawnFor(client.sessionId)
      pos = { x: pd.spawn.x, y: pd.spawn.y + EYE_HEIGHT, z: pd.spawn.z }
      pd.protectUntil = Date.now() + SPAWN_GUARD_MS
    }
    p.x = pos.x
    p.y = pos.y
    p.z = pos.z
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
    // this player's view of the match: itself, then whatever is near (updateViews)
    client.view = new StateView()
    client.view.add(p)
    this.updateViews()
    // into the match (waiting for the next one, or watching the one running)
    this.game.join(client.sessionId)
    this.updateOnline()
    // friend-join toasts: everyone else hears who came in
    if (auth.username) this.broadcast('joined', { username: auth.username }, { except: client })
    console.log(`[world] ${this.worldId}: ${client.sessionId} joined as ${auth.playerId} (${this.clients.length}/${this.seats})`)
  }

  onLeave(client: Client, code?: number) {
    this.chatLimit.forget(client.sessionId)
    const pd = this.players.get(client.sessionId)
    const sp = this.simPlayer(client)
    // an open screen closes: the cursor goes back, overflow falls on the ground
    if (pd && sp) this.session.spill(sp, pd.inv.closeScreens())
    // out of the match (their team may be out with them); a drop (not the Leave button): their place is
    // kept for a while
    this.game.leave(client.sessionId, code !== CLOSE_CONSENTED && code !== CLOSE_AFK)
    this.ghosts.delete(client.sessionId)
    this.players.delete(client.sessionId)
    this.state.players.delete(client.sessionId)
    this.session.forget(client.sessionId)
    this.updateOnline()
    console.log(`[world] ${this.worldId}: ${client.sessionId} left (${this.clients.length}/${this.seats})`)

    // the last one out closes the room (a little later: a quick rejoin finds it)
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
      items: this.session.sim.items.size,
      chunks: this.world.chunks.size,
      edits: this.world.editCount
    }
  }

  /**
   * A deploy or scale-down (SIGTERM; Legion waits for the process): tell the players, then the default
   * (everyone is disconnected). Their browsers resolve again through the matchmaker (network/index.ts).
   */
  onBeforeShutdown() {
    this.broadcast('chat', { from: '', name: '', text: 'Server update: moving you to a new server...' } satisfies ChatLine)
    setTimeout(() => super.onBeforeShutdown(), 300)
  }

  onDispose() {
    roomStats.delete(this.roomId)
    this.stopKnobs?.()
    this.stopKnobs = null
    console.log(`[world] room ${this.roomId} closed ${this.worldId}`)
  }
}
