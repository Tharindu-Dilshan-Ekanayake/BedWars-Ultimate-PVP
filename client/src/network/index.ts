import * as THREE from 'three'
import type { TradeView } from '../../../server/src/sim/session.ts'
import type { RaidInfo } from '../../../server/src/sim/mobs.ts'
import type { Room } from '@colyseus/sdk'
import type { ChatLine } from '../../../server/src/sim/chat.ts'
import type { IslandView, IsleList, IsleNews } from '../../../server/src/sim/oneblock.ts'
import type { GameMode } from '../saves'
import type { Difficulty } from '../../../server/src/sim/difficulty.ts'
import type { Job } from '../../../server/src/sim/jobs.ts'
import RemotePlayers from './remotePlayers'
import { WorldClock } from './clock'
import { cleanSkyClock, newSkyClock, type SkyClock } from '../../../server/src/sim/skyclock.ts'
import { boxity, HOSTING_ID } from '../bloxity'
import { getBloxityEnv } from '../bloxity/env'
import { localServerUrl, quickPlaySoon, rememberWorld } from './api'

import type { InvOp, InvSnapshot } from '../../../server/src/sim/inventory.ts'

/**
 * The Colyseus client library (with its msgpack codec) loads on the first join, not at boot: the title
 * and single player never need it. `preloadMultiplayer` fetches it ahead, when the browser is idle.
 */
const colyseusClient = async () => (await import('@colyseus/sdk')).Client
export const preloadMultiplayer = () => void import('@colyseus/sdk').catch(() => {})

/**
 * The way in starts with the page (no title page: the game goes straight into a room). What the first
 * join needs is asked for now, side by side, while the engine starts: the Colyseus code, this browser's
 * guest key, Quick Play's pick (publicWay: the way in is Quick Play's) and, once the SDK is in, the
 * matchmaker's endpoint. One after another once the boot was over, they took about 3 s on a phone on 4G.
 */
export const warmJoin = (publicWay: boolean) => {
  preloadMultiplayer()
  void boxity.guestKey()
  if (publicWay) quickPlaySoon('plots')
  // (Boxity's Join button, ?roomId=: that room is looked up in the directory instead)
  if (HOSTING_ID && !new URLSearchParams(location.search).get('roomId'))
    void boxity.ready.then(() => {
      const sdk = boxity.sdk
      if (!sdk) return
      const endpoint = sdk.net.resolveEndpoint(HOSTING_ID)
      endpoint.catch(() => {})
      earlyEndpoint = { at: performance.now(), endpoint }
    })
}
let earlyEndpoint: { at: number; endpoint: Promise<{ endpoint: string }> } | null = null
/** (the SDK keeps a prefetched endpoint 60 s) */
const EARLY_ENDPOINT_MS = 30_000
/** the endpoint asked for early (taken once), if still fresh; null: resolve now */
const takeEarlyEndpoint = () => {
  const e = earlyEndpoint
  earlyEndpoint = null
  return e && performance.now() - e.at < EARLY_ENDPOINT_MS ? e.endpoint : null
}

/** the server's answer to 'hello': where we were, our stats, the world spawn */

export type Welcome = {
  pos: { x: number; y: number; z: number } | null
  spawn: { x: number; y: number; z: number }
  survival: { health: number; hunger: number; saturation: number } | null
  /** progress is saved (verified Boxity identity and a persistent world) */
  persistent: boolean
  world: string
  /** the player's saved waypoints in this world */
  waypoints?: unknown
  /** head block of the player's bed (respawn point) */
  bed?: { x: number; y: number; z: number } | null
  /** the player's job from the townsfolk in this world */
  job?: Job | null
  /** the world's public name (set by its creator) and its online limit */
  publicName?: string
  maxOnline?: number
  /** a private server (never listed; joined with its address) */
  private?: boolean
  /** the world's address ("W05-7KQ"): only sent to its creator */
  invite?: string
  /** One Block: the player's island */
  isle?: IslandView | null
}

/**
 * which multiplayer world to join: a permanent id (W01...) (with an invite code's secret), or a new one.
 * visit: a visit while waiting for another world (the world played last stays the same).
 */
export type WorldTarget = { worldId?: string; create?: boolean; publicName?: string; invite?: string; visit?: boolean; private?: boolean; mode?: GameMode; difficulty?: Difficulty }

const LAST_WORLD_KEY = 'mc-last-world'
/** a world open on another pod (only Bloxity can route there): retries after these delays, then WorldBusyError */
const BUSY_BACKOFF = [1000, 2000, 4000]
/**
 * after a drop (a deploy or scale-down replaces the pod): the old pod may still be saving the world
 * and giving its lease back, so the new one says "open on another server" for a few seconds
 */
const REJOIN_BUSY_BACKOFF = [1000, 2000, 3000, 5000, 8000, 10000]
export const isWorldBusy = (e: unknown) => /open on another server/.test(String((e as Error)?.message ?? e))
export const isWorldMissing = (e: unknown) => /does not exist|no such world/.test(String((e as Error)?.message ?? e))
export const isBadInvite = (e: unknown) => /invalid invite code/.test(String((e as Error)?.message ?? e))
export const isWorldFull = (e: unknown) => /is full/.test(String((e as Error)?.message ?? e))
export const isWorldInactive = (e: unknown) => /is inactive/.test(String((e as Error)?.message ?? e))
export const isWorldPrivate = (e: unknown) => /is private/.test(String((e as Error)?.message ?? e))
/** close codes from the server after which the client must not rejoin (see WorldRoom) */
export const CLOSE_REPLACED = 4101
export const CLOSE_AFK = 4102
/** the world is still busy after the automatic retries (the UI offers Retry) */
export class WorldBusyError extends Error {
  constructor(public worldId: string) {
    super(`world ${worldId} is busy on another server`)
  }
}
const WORLD_ID_RE = /^W\d{2,6}$/
/** the world to join when none was chosen: ?world=, else the last one played, else W01 */
export const defaultWorld = () => {
  const fromUrl = new URLSearchParams(location.search).get('world')
  if (fromUrl && WORLD_ID_RE.test(fromUrl)) return fromUrl
  try {
    const last = localStorage.getItem(LAST_WORLD_KEY)
    if (last && WORLD_ID_RE.test(last)) return last
  } catch {
    /* no storage */
  }
  return 'W01'
}

/** the open chest as the server sees it (sent with every inventory answer while it is open) */
export type ChestView = { key: string; slots: unknown[] | null }
/** a player on the map (creative: everyone in the world): session id, name, place */
export type MapPlayer = { id: string; n: string; x: number; z: number }

// what the client reads from the server when joining (block edits stream per chunk afterwards)
export type WorldSnapshot = {
  seed: number
  /** world generation version (1: worlds made before content phase 7) */
  gen: number
  time: number
  /** the world's game mode (room state: 1 = creative, 2 = One Block) */
  mode: GameMode
  /** a Survival world's difficulty (room state; chosen by its creator, never changed) */
  difficulty: Difficulty
  welcome: Welcome | null
}

const ROOM_NAME = 'world'
/** chunk edit requests per message (the server reads at most 400) */
const CHUNKS_PER_REQUEST = 400

// send position at most 10 times per second
const SEND_INTERVAL = 100
// matchmaker retry: a cold start can take ~45 s, give up after ~60 s
const RESOLVE_DEADLINE = 60_000
const RESOLVE_BACKOFF = [1000, 2000, 4000, 8000, 8000, 8000, 8000, 8000, 8000]

// scratch objects (no allocation in update)
const direction = new THREE.Vector3()

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

export default class Network {
  constructor(scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    this.camera = camera
    this.remotePlayers = new RemotePlayers(scene, camera)
  }

  camera: THREE.PerspectiveCamera
  remotePlayers: RemotePlayers
  room: Room | null = null
  /** creative: every player in the world for the maps (the state only holds those near by), every 2 s */
  mapPlayers: MapPlayer[] = []
  /** relay room id from the matchmaker endpoint (…/v1/ws/<relayRoomId>) */
  relayRoomId = ''
  /** token the current connection was made with (to detect mid-game sign-in) */
  private joinedWithToken: string | null = null
  /** the account the room was joined as (null: a guest) */
  private joinedUserId: string | null = null
  private reconnecting = false

  // a block changed (any player, explosions excluded); also corrections of our own edits
  onBlock?: (x: number, y: number, z: number, id: number) => void
  /** One Block: the player's island changed (what happened) */
  onIsland?: (view: IslandView | null, news: IsleNews) => void
  /** One Block: off to this spot (feet: an island visited, a team joined or left) */
  onIsleGo?: (x: number, y: number, z: number) => void
  /** One Block: a line for the player (an invite sent, a friend joined, a refusal) */
  onIsleNote?: (text: string) => void
  /** One Block: an island's owner invites the player onto its team (from: their session) */
  onIsleInvite?: (from: string, name: string) => void
  /** One Block: the Islands list */
  onIsleList?: (list: IsleList) => void
  // called when the connection drops without us leaving
  /** the connection ended for good (code: why; CLOSE_AFK / CLOSE_REPLACED are explained to the player) */
  onDisconnect?: (code?: number) => void
  /** the server will kick this idle player in `seconds` */
  onAfkWarn?: (seconds: number) => void
  /** how long the player was idle when the server kicked them (minutes) */
  afkMinutes = 10
  // world events from the server
  /** hit from (x, z), after armour; blocked = a raised shield stopped it (amount 0) */
  /** we were hit from (x, z); tap: a Creative blow (pushed back, no harm) */
  onHurt?: (amount: number, x: number, z: number, blocked: boolean, tap: boolean) => void
  /** survival: where we come back after dying (without a bed), picked apart from the other players */
  onSpawnSpot?: (x: number, y: number, z: number) => void
  /** content phase 9: through an Ember Gate (stand here now), fireballs, splash potions, instant effects */
  onTravel?: (x: number, y: number, z: number) => void
  onFireball?: (fx: number, fy: number, fz: number, tx: number, ty: number, tz: number, t: number, big: boolean) => void
  onSplash?: (fx: number, fy: number, fz: number, tx: number, ty: number, tz: number, t: number, color: string) => void
  onInstant?: (effect: string, amount: number) => void
  /** content phase 10: a townsperson's trades (opened, or after a trade); something seen / heard; a raid's bar (null: none) */
  onTrades?: (view: TradeView) => void
  /** the player's job from the townsfolk changed (null: none) */
  onJob?: (job: Job | null) => void
  /** Star Fall: a star falls at (x, y, z), or a player (who: session id) took it */
  onStar?: (kind: 'fall' | 'claim', x: number, y: number, z: number, who: string | null) => void
  onSpell?: (kind: string, x: number, y: number, z: number) => void
  /** something this player did that their achievements count (the sim's word) */
  onFeat?: (kind: string, what: number | string) => void
  /** Invite a friend: jade the server just put in this player's inventory */
  onReferJade?: (jade: number) => void
  /** Boxity events: what the live events set (sent on joining and on every change) */
  onKnobs?: (m: unknown) => void
  onRaid?: (info: RaidInfo | null) => void
  /** content phase 11: on a cart (its id) or off it (null); a cart's chest / funnel opened */
  onRide?: (mobId: number | null) => void
  onCartOpen?: (key: string, size: number, slots: unknown[]) => void
  /** content phase 12: a boss's bar (null: none near) */
  onBoss?: (info: { name: string; left: number } | null) => void
  /** blocks = flat [x, y, z, x, y, z, ...] turned to air */
  onExplosion?: (x: number, y: number, z: number, blocks: number[]) => void
  onPickup?: (item: string, count: number) => void
  /** t = flight seconds (a player's arrow, which arcs) */
  onArrow?: (fx: number, fy: number, fz: number, tx: number, ty: number, tz: number, t?: number) => void

  /** the server's copy of our inventory, with the last message it applied */
  onInvState?: (seq: number, inv: InvSnapshot, chest?: ChestView) => void
  /** an open chest changed (another player) or closed (slots null) */
  onChest?: (key: string, slots: unknown[] | null) => void
  /** the server's answer to 'sleep' */
  onSleepResult?: (check: 'ok' | 'day' | 'monsters' | 'far') => void
  onSleepers?: (n: number, total: number) => void
  onMorning?: () => void
  /** a (re)connection to a room: inventory sequence numbers start again */
  onAttach?: () => void
  /** edits of the chunks we asked for (packChunkSet buffer) */
  onChunkEdits?: (buf: Uint8Array) => void
  /** connected again after a drop / sign-in: the world must be streamed again (edits may have changed) */
  onReattach?: (seed: number, gen: number) => void
  /** someone else came into the room (a bloop: audio/effects.ts) */
  onJoined?: () => void

  // furnace requests waiting for the server's reply
  private furnaceReplies = new Map<number, () => void>()
  /** chest_open requests waiting for the server's answer, by chest key */
  private chestWaiters = new Map<string, (slots: unknown[] | null) => void>()
  private welcomeWaiter: ((w: Welcome) => void) | null = null
  private nextRid = 1
  /** the world time shown (sky, light, clock): a steady clock of our own that leans toward the server's (clock.ts) */
  private clock = new WorldClock()
  /** the server's time in the last patch that changed it */
  private heardTime = NaN
  /** the sky's clock as the server has it (a night slept through moves it; skyclock.ts) */
  skyClock: SkyClock = newSkyClock()

  lastSend = 0
  /**
   * Moves go out on a steady 100 ms beat, each with where the camera was exactly on the beat (between
   * the two frames around it). Frames come every ~16 ms, so sending "when 100 ms have passed" made gaps
   * of 100 or 116 ms and steps 15 % apart in length: other players saw the walk speed wobble.
   */
  private nextBeat = 0
  private prevCam = { x: 0, y: 0, z: 0, t: 0 }
  lastTime = performance.now()
  last = { x: NaN, y: NaN, z: NaN, ry: NaN, rx: 0, f: 0, sw: 0 }
  /** what the player is doing, for others' animations (ACT_* flags, set by main every frame) */
  act = 0
  /** the arm's swings so far (main counts them, mod 256): others play one swing per step */
  swings = 0

  get connected() {
    return this.room !== null
  }

  /** Join options: the Boxity token (verified on the server) + the look (ids only). */
  /** the world this connection is for (reconnects go back to it) */
  private target: WorldTarget = {}
  /** the world joined (from the server's welcome) */
  worldId = ''

  /** this tab's guest secret (bloxity guestKey: a guest's progress comes back next visit); '' none */
  private guestKey = ''
  /** the page's ?roomId= was tried (its first join) */
  private roomIdUsed = false

  private joinOptions() {
    const guest = boxity.getGuest()
    const t = this.target
    return {
      token: boxity.getToken() ?? undefined,
      guestName: guest?.username || boxity.guestName(),
      ...(this.guestKey ? { guestKey: this.guestKey } : {}),
      equipped: boxity.getEquipped(),
      proportions: boxity.getProportions(),
      ...(t.create ? { createWorld: true, publicName: t.publicName, ...(t.private ? { privateWorld: true } : {}), ...(t.mode && t.mode !== 'survival' ? { mode: t.mode } : {}), ...((t.mode ?? 'survival') === 'survival' && t.difficulty === 'peaceful' ? { difficulty: 'peaceful' } : {}) } : { worldId: t.worldId || defaultWorld(), ...(t.invite ? { invite: t.invite } : {}) }),
      ...(t.visit ? { visit: true } : {})
    }
  }

  /** players online in the current world */
  get online(): number {
    return this.room?.state?.online ?? 0
  }

  /**
   * Resolve a fresh endpoint through the Boxity matchmaker and join.
   * A NEW Client per resolve: each endpoint is pinned to one pod.
   */
  private async joinViaMatchmaker(options: ReturnType<Network['joinOptions']>) {
    const sdk = boxity.sdk
    if (!sdk) throw new Error('Boxity SDK missing; cannot reach the matchmaker')
    const started = Date.now()
    let attempt = 0
    for (;;) {
      try {
        // (the first: asked for as the page started, warmJoin; if that failed, asked again now)
        const early = takeEarlyEndpoint()
        const { endpoint } = await (early ? early.catch(() => sdk.net.resolveEndpoint(HOSTING_ID)) : sdk.net.resolveEndpoint(HOSTING_ID))
        this.relayRoomId = endpoint.split('/').pop() || ''
        const client = new (await colyseusClient())(endpoint)
        // 1 world = 1 room: joinOrCreate finds the world's live room or opens it; a new world is a create
        return 'createWorld' in options && options.createWorld ? await client.create(ROOM_NAME, options) : await client.joinOrCreate(ROOM_NAME, options)
      } catch (e) {
        // the world runs on another pod: the caller retries with a fresh resolve (see join)
        if (isWorldBusy(e)) throw e
        const waited = Date.now() - started
        if (waited > RESOLVE_DEADLINE) throw e
        const delay = RESOLVE_BACKOFF[Math.min(attempt++, RESOLVE_BACKOFF.length - 1)]
        console.warn(`[multiplayer] resolve/join failed, retrying in ${delay}ms`, e)
        await sleep(delay)
      }
    }
  }

  /**
   * Boxity's Join button / friend invites open the game with ?roomId=.
   * Hosted rooms live on a pod: look its joinUrl up first, a bare joinById
   * can land on another pod.
   */
  private async joinByRoomId(roomId: string, options: ReturnType<Network['joinOptions']>) {
    if (!HOSTING_ID) {
      return new (await colyseusClient())(localServerUrl()).joinById(roomId, options)
    }
    const { playUrl } = getBloxityEnv()
    const res = await fetch(`${playUrl}/v1/dir/${encodeURIComponent(HOSTING_ID)}/list`)
    if (!res.ok) throw new Error(`room directory ${res.status}`)
    const data = await res.json()
    const rooms: { id?: string; roomId?: string; joinUrl?: string }[] = data?.rooms ?? data ?? []
    const entry = rooms.find(r => r.id === roomId || r.roomId === roomId)
    if (!entry?.joinUrl) throw new Error('room not listed')
    this.relayRoomId = entry.joinUrl.split('/').pop() || ''
    return new (await colyseusClient())(entry.joinUrl).joinById(roomId, options)
  }

  /**
   * Join a multiplayer world (default: the last one played) and return its seed + saved progress.
   * retryBusy: a world busy on another server is tried again a few times (with backoff) before
   * WorldBusyError; false = one try (the busy panel runs its own retries).
   */
  join = async (target: WorldTarget = {}, retryBusy = true): Promise<WorldSnapshot> => {
    // the matchmaker and the player's identity are the SDK's: it may still be on its way (the menu waits
    // for it 1.5 s at most, main.ts)
    await boxity.ready
    this.target = target.create ? target : { worldId: target.worldId && WORLD_ID_RE.test(target.worldId) ? target.worldId : defaultWorld(), invite: target.invite, visit: target.visit }
    this.guestKey = await boxity.guestKey()
    const options = this.joinOptions()
    let room: Room | null = null

    // Boxity's Join button / an invite link (?roomId=): that room, on the page's first join only (after
    // leaving it, Play or Play Alone must not land in it again)
    const wantedRoom = this.roomIdUsed || target.create ? null : new URLSearchParams(location.search).get('roomId')
    this.roomIdUsed = true
    if (wantedRoom) {
      try {
        room = await this.joinByRoomId(wantedRoom, options)
      } catch (e) {
        console.warn('[multiplayer] ?roomId= join failed, falling back to matchmaking', e)
      }
    }
    // matchmaker only: joinOrCreate({ worldId }) matches the world's room (filterBy). A world open on
    // another pod is retried a few times (each resolve may reach the right pod); never moved by hand.
    const backoff = retryBusy ? BUSY_BACKOFF : []
    for (let attempt = 0; !room; attempt++) {
      try {
        if (HOSTING_ID) room = await this.joinViaMatchmaker(options)
        else {
          const client = new (await colyseusClient())(localServerUrl())
          room = this.target.create ? await client.create(ROOM_NAME, options) : await client.joinOrCreate(ROOM_NAME, options)
        }
      } catch (e) {
        if (!isWorldBusy(e)) throw e
        if (attempt >= backoff.length) throw new WorldBusyError(this.target.worldId ?? '')
        console.warn(`[multiplayer] ${this.target.worldId} is busy on another server, retrying in ${backoff[attempt]}ms`)
        await sleep(backoff[attempt])
      }
    }

    const welcome = this.waitWelcome()
    await this.attach(room, options.token ?? null)
    const w = await welcome
    // from now on this connection is for that world (a new world got its id from the server)
    if (w?.world) {
      this.worldId = w.world
      const visit = !!this.target.visit
      // reconnects to a private server need its code (a guest is no member): the creator's, or the one typed
      const invite = w.invite?.split('-')[1] ?? this.target.invite
      this.target = { worldId: w.world, visit, ...(invite ? { invite } : {}) }
      // a visit does not change the world played last
      if (!visit) {
        try {
          localStorage.setItem(LAST_WORLD_KEY, w.world)
        } catch {
          /* no storage */
        }
      }
      // this device's list (a guest's My Worlds)
      rememberWorld(w.world, invite)
    }

    const s = room.state
    return {
      seed: s.seed,
      gen: s.gen || 1,
      time: s.time ?? 0,
      mode: s.mode === 1 ? 'creative' : s.mode === 2 ? 'oneblock' : 'survival',
      difficulty: s.peaceful ? 'peaceful' : 'normal',
      welcome: w
    }
  }

  /** resolves with the server's welcome (or null after 4 s) */
  private waitWelcome() {
    return new Promise<Welcome | null>(resolve => {
      const t = setTimeout(() => {
        this.welcomeWaiter = null
        resolve(null)
      }, 4000)
      this.welcomeWaiter = w => {
        clearTimeout(t)
        this.welcomeWaiter = null
        resolve(w)
      }
    })
  }

  private async attach(room: Room, token: string | null) {
    // no SDK auto-reconnect: the server keeps no seat for a dropped player (no allowReconnection), so its
    // 15 tries only held the leave back about a minute on a frozen screen. A drop goes to onLeave at once:
    // a rejoin on the platform (rejoinAfterDrop), else the connect screen (ui)
    room.reconnection.enabled = false
    // ask for our saved position / stats / inventory now, right behind the join's acknowledgement (the SDK
    // sent it before join resolved): the server answers right after the first full state, not one more
    // round trip later (about 0.3 s on a phone on 4G). Its answers come after that state, and the handlers
    // below are in place by then: they are added as soon as the state is in, before the next message
    room.send('hello', {})
    // the first full state arrives just after join resolves
    await new Promise<void>(resolve => {
      if (room.state && room.state.seed) resolve()
      else room.onStateChange.once(() => resolve())
    })

    this.room = room
    this.joinedWithToken = token
    this.joinedUserId = boxity.getUser()?._id ?? null
    this.mapPlayers = []
    boxity.updateRoom(room.roomId)
    room.onMessage('map_players', (m: MapPlayer[]) => (this.mapPlayers = Array.isArray(m) ? m : []))

    room.onMessage('block', (m: { x: number; y: number; z: number; id: number }) => this.onBlock?.(m.x, m.y, m.z, m.id))
    room.onMessage('isle', (m: { v?: IslandView | null; n?: IsleNews }) => m && this.onIsland?.(m.v ?? null, m.n ?? null))
    room.onMessage('isle_go', (m: { x?: unknown; y?: unknown; z?: unknown }) => {
      if (m && typeof m.x === 'number' && typeof m.y === 'number' && typeof m.z === 'number') this.onIsleGo?.(m.x, m.y, m.z)
    })
    room.onMessage('isle_note', (m: { text?: unknown }) => m && typeof m.text === 'string' && this.onIsleNote?.(m.text))
    room.onMessage('isle_invite', (m: { from?: unknown; name?: unknown }) => m && typeof m.from === 'string' && this.onIsleInvite?.(m.from, String(m.name ?? 'A player')))
    room.onMessage('isle_list', (m: IsleList) => m && Array.isArray(m.top) && Array.isArray(m.here) && this.onIsleList?.(m))
    room.onMessage('chunk_edits', (buf: Uint8Array) => this.onChunkEdits?.(buf))
    room.onMessage('hurt', (m: { amount: number; x: number; z: number; blocked?: boolean; tap?: boolean }) =>
      this.onHurt?.(m.amount, m.x, m.z, !!m.blocked, !!m.tap)
    )
    room.onMessage('spawn', (m: { x: number; y: number; z: number }) => {
      if (m && [m.x, m.y, m.z].every(Number.isFinite)) this.onSpawnSpot?.(m.x, m.y, m.z)
    })
    room.onMessage('travel', (m: { x: number; y: number; z: number }) => this.onTravel?.(m.x, m.y, m.z))
    room.onMessage('fireball', (m: { fx: number; fy: number; fz: number; tx: number; ty: number; tz: number; t: number; big: boolean }) => this.onFireball?.(m.fx, m.fy, m.fz, m.tx, m.ty, m.tz, m.t, m.big))
    room.onMessage('splash', (m: { fx: number; fy: number; fz: number; tx: number; ty: number; tz: number; t: number; color: string }) => this.onSplash?.(m.fx, m.fy, m.fz, m.tx, m.ty, m.tz, m.t, m.color))
    room.onMessage('instant', (m: { effect: string; amount: number }) => this.onInstant?.(m.effect, m.amount))
    room.onMessage('trades', (m: TradeView) => this.onTrades?.(m))
    room.onMessage('job', (m: { job: Job | null }) => this.onJob?.(m?.job ?? null))
    room.onMessage('star', (m: { kind: 'fall' | 'claim'; x: number; y: number; z: number; who: string | null }) => this.onStar?.(m.kind, m.x, m.y, m.z, m.who === null ? null : m.who === room.sessionId ? 'me' : m.who))
    room.onMessage('spell', (m: { k: string; x: number; y: number; z: number }) => this.onSpell?.(m.k, m.x, m.y, m.z))
    room.onMessage('feat', (m: { kind: string; what: number | string }) => this.onFeat?.(m.kind, m.what))
    room.onMessage('refer_jade', (m: { jade?: unknown }) => {
      if (typeof m?.jade === 'number' && m.jade > 0) this.onReferJade?.(m.jade)
    })
    room.onMessage('knobs', (m: unknown) => this.onKnobs?.(m))
    room.onMessage('raid', (m: RaidInfo | null) => this.onRaid?.(m))
    room.onMessage('ride', (m: { mobId: number | null }) => this.onRide?.(m?.mobId ?? null))
    room.onMessage('boss', (m: { name: string; left: number } | null) => this.onBoss?.(m))
    room.onMessage('cart_open', (m: { key: string; size: number; slots: unknown[] }) => this.onCartOpen?.(m.key, m.size, m.slots))
    room.onMessage('explosion', (m: { x: number; y: number; z: number; blocks: number[] }) => this.onExplosion?.(m.x, m.y, m.z, m.blocks))
    room.onMessage('furnace_reply', (m: { rid: number }) => {
      const cb = this.furnaceReplies.get(m.rid)
      if (!cb) return
      this.furnaceReplies.delete(m.rid)
      cb()
    })
    room.onMessage('inv_state', (m: { seq: number; inv: InvSnapshot; chest?: ChestView }) => this.onInvState?.(m.seq, m.inv, m.chest))
    room.onMessage('sleep_result', (m: { check: 'ok' | 'day' | 'monsters' | 'far' }) => this.onSleepResult?.(m.check))
    room.onMessage('sleepers', (m: { n: number; total: number }) => this.onSleepers?.(m.n, m.total))
    room.onMessage('morning', () => this.onMorning?.())
    room.onMessage('chest', (m: { key: string; slots: unknown[] | null }) => {
      const waiter = this.chestWaiters.get(m.key)
      if (waiter) {
        this.chestWaiters.delete(m.key)
        waiter(m.slots)
      } else this.onChest?.(m.key, m.slots)
    })
    room.onMessage('welcome', (w: Welcome) => {
      if (this.welcomeWaiter) this.welcomeWaiter(w)
      // a rejoin (dropped, or signed in mid-game): the island panel as the server has it now
      else if (w && 'isle' in w) this.onIsland?.(w.isle ?? null, null)
    })
    this.onAttach?.()
    // the plain clock until the world says otherwise (a moved sky comes with the hello)
    this.skyClock = newSkyClock()
    room.onMessage('sky', (m: unknown) => {
      this.skyClock = cleanSkyClock(m, this.worldTime)
    })
    this.heardTime = room.state.time ?? 0
    this.clock.reset(this.heardTime, performance.now())
    room.onStateChange(state => {
      if (state.time !== this.heardTime) {
        this.heardTime = state.time
        this.clock.hear(state.time, performance.now())
      }
    })
    room.onMessage('pickup', (m: { item: string; count: number }) => this.onPickup?.(m.item, m.count))
    room.onMessage('arrow', (m: { fx: number; fy: number; fz: number; tx: number; ty: number; tz: number; t?: number }) =>
      this.onArrow?.(m.fx, m.fy, m.fz, m.tx, m.ty, m.tz, m.t)
    )

    // friend-join toasts: Boxity checks whether the name is a friend. The server sends who is in
    // the world (the state only holds nearby players) and who joins later.
    room.onMessage('roster', (m: { names?: string[] }) => {
      for (const n of m.names ?? []) boxity.playerInRoom(n)
    })
    room.onMessage('joined', (m: { username?: string }) => {
      if (!m.username) return
      boxity.playerJoined(m.username)
      this.onJoined?.()
    })
    // world chat (T): every line in this world, own ones too (the server cleans them)
    room.onMessage('chat', (m: ChatLine) => this.onChat?.(m, m.from === room.sessionId))
    room.onMessage('afk_warn', (m: { seconds?: number }) => this.onAfkWarn?.(m.seconds ?? 60))
    room.onMessage('afk_kick', (m: { minutes?: number }) => (this.afkMinutes = m.minutes ?? 10))

    room.onLeave(code => {
      const wasConnected = this.room === room
      this.room = null
      this.remotePlayers.clear()
      boxity.updateRoom('')
      // normal leave is 1000 / consented; kicked (idle, or the same account joined again): stay out;
      // anything else: resolve again and rejoin
      if (wasConnected && !this.reconnecting) {
        const kicked = code === CLOSE_AFK || code === CLOSE_REPLACED
        if (code !== 1000 && !kicked && HOSTING_ID) void this.rejoinAfterDrop()
        else this.onDisconnect && this.onDisconnect(code)
      }
    })
  }

  private async rejoinAfterDrop() {
    try {
      let room: Room | null = null
      for (let attempt = 0; !room; attempt++) {
        try {
          room = await this.joinViaMatchmaker(this.joinOptions())
        } catch (e) {
          if (!isWorldBusy(e) || attempt >= REJOIN_BUSY_BACKOFF.length) throw e
          await sleep(REJOIN_BUSY_BACKOFF[attempt])
        }
      }
      await this.attach(room, this.joinOptions().token ?? null)
      this.last.x = NaN
      this.onReattach?.(room.state.seed, room.state.gen || 1)
    } catch (e) {
      console.error('[multiplayer] rejoin failed', e)
      this.onDisconnect && this.onDisconnect()
    }
  }

  /**
   * The player signed in mid-game (CrazyGames does this a lot): rejoin the
   * SAME room by id with the new identity, so they stay with their friends.
   */
  onUserChanged = async () => {
    const room = this.room
    if (!room || this.reconnecting) return
    const token = boxity.getToken()
    if (token === this.joinedWithToken) return
    // the same account with a fresh token (the portal renews it now and then): the room needs nothing.
    // Rejoining for it took the whole world away and streamed it again, seconds of standing in the sky
    const user = boxity.getUser()?._id ?? null
    if (user && user === this.joinedUserId) {
      this.joinedWithToken = token
      return
    }
    this.reconnecting = true
    const roomId = room.roomId
    const relay = this.relayRoomId
    try {
      this.room = null
      room.leave(true)
      this.remotePlayers.clear()
      const options = this.joinOptions()
      let next: Room
      if (HOSTING_ID && relay) {
        const ws = getBloxityEnv().playUrl.replace(/^http/, 'ws')
        next = await new (await colyseusClient())(`${ws}/v1/ws/${relay}`).joinById(roomId, options)
      } else if (!HOSTING_ID) {
        next = await new (await colyseusClient())(localServerUrl()).joinById(roomId, options)
      } else {
        next = await this.joinViaMatchmaker(options)
      }
      await this.attach(next, options.token ?? null)
      this.last.x = NaN
      this.onReattach?.(next.state.seed, next.state.gen || 1)
    } catch (e) {
      console.warn('[multiplayer] rejoin with new identity failed, matchmaking again', e)
      try {
        const options = this.joinOptions()
        const next = HOSTING_ID
          ? await this.joinViaMatchmaker(options)
          : await new (await colyseusClient())(localServerUrl()).joinOrCreate(ROOM_NAME, options)
        await this.attach(next, options.token ?? null)
        this.last.x = NaN
        this.onReattach?.(next.state.seed, next.state.gen || 1)
      } catch (e2) {
        console.error('[multiplayer] could not reconnect', e2)
        this.onDisconnect && this.onDisconnect()
      }
    } finally {
      this.reconnecting = false
    }
  }

  /** open a chest: the server checks it (a chest within reach) and answers with its contents (null = refused) */
  openChest(key: string): Promise<unknown[] | null> {
    const room = this.room
    if (!room) return Promise.resolve(null)
    return new Promise(resolve => {
      const t = setTimeout(() => {
        this.chestWaiters.delete(key)
        resolve(null)
      }, 4000)
      this.chestWaiters.set(key, slots => {
        clearTimeout(t)
        resolve(slots)
      })
      room.send('chest_open', { key })
    })
  }

  /** right-click with a hoe / bone meal (acknowledged in 'inv_state') */
  /** a bucket at a cell (scoop up / pour) */
  sendBucket(seq: number, x: number, y: number, z: number) {
    this.room?.send('bucket', { seq, x, y, z })
  }

  sendUse(seq: number, x: number, y: number, z: number) {
    this.room?.send('use', { seq, x, y, z })
  }

  /** landed on farmland (the server checks the player is there) */
  sendTrample(x: number, y: number, z: number) {
    this.room?.send('trample', { x, y, z })
  }

  /** right-click a bed (respawn point; sleep at night) */
  sendSleep(x: number, y: number, z: number) {
    this.room?.send('sleep', { x, y, z })
  }

  sendWake() {
    this.room?.send('wake', {})
  }

  /** the player's waypoint list (the server validates and saves it with their progress) */
  sendWaypoints(list: unknown[]) {
    this.room?.send('waypoints', { list })
  }

  /** ask for the edits of these chunks (flat [cx, cz, ...]); answered with 'chunk_edits' */
  requestChunks(flat: number[]) {
    const room = this.room
    if (!room) return
    const step = CHUNKS_PER_REQUEST * 2
    for (let i = 0; i < flat.length; i += step) room.send('chunks', { c: flat.slice(i, i + step) })
  }

  leave = () => {
    for (const cb of this.furnaceReplies.values()) cb()
    this.furnaceReplies.clear()
    const room = this.room
    this.room = null
    this.remotePlayers.clear()
    this.last.x = NaN
    boxity.updateRoom('')
    room && room.leave()
  }

  // every message that changes our inventory carries a sequence number; the
  // server acknowledges it in 'inv_state' so predicted changes can be replayed

  sendInv = (seq: number, op: InvOp) => {
    this.room?.send('inv', { seq, op })
  }

  /** we finished mining a block (the server applies it, wears the tool, spawns the drops) */
  sendBreak = (seq: number, x: number, y: number, z: number) => {
    this.room?.send('break', { seq, x, y, z })
  }

  sendPlace = (seq: number, x: number, y: number, z: number, id: number) => {
    this.room?.send('place', { seq, x, y, z, id })
  }

  sendAttack = (seq: number, mobId: number, crit: boolean) => {
    this.room?.send('attack', { seq, mobId, crit })
  }

  /** survival: a blow on another player (their session id) */
  sendAttackPlayer = (seq: number, target: string, crit: boolean) => {
    this.room?.send('attack_player', { seq, target, crit })
  }

  /** content phase 11: a cart item onto a rail; pushing the cart one rides (or not) */
  sendCart = (seq: number, x: number, y: number, z: number) => {
    this.room?.send('cart', { seq, x, y, z })
  }
  sendRide = (push: [number, number] | null) => {
    this.room?.send('ride', { push })
  }

  /** content phase 10: make one trade with a townsperson */
  sendTrade = (seq: number, mobId: number, index: number) => {
    this.room?.send('trade', { seq, mobId, index })
  }

  /** a job from a townsperson: take it, hand it in, give it up */
  sendJob = (seq: number, mobId: number, op: 'take' | 'turn_in' | 'drop') => {
    this.room?.send('job', { seq, mobId, op })
  }

  /** Invite a friend: ask the world for the jade waiting (a friend's code just entered) */
  sendReferClaim = () => {
    this.room?.send('refer_claim')
  }

  /** right-click on a mob (feed, tame, shear, sit) */
  sendUseMob = (seq: number, mobId: number) => {
    this.room?.send('use_mob', { seq, mobId })
  }

  /** let go of the bow: look direction and draw (0..1) */
  sendShoot = (seq: number, dx: number, dy: number, dz: number, power: number) => {
    this.room?.send('shoot', { seq, dx, dy, dz, power })
  }

  /** a shield up / down, with the yaw right now */
  sendGuard = (on: boolean) => {
    this.camera.getWorldDirection(direction)
    this.room?.send('guard', { on, ry: Math.atan2(direction.x, direction.z) })
  }

  /** throw the held splash potion */
  sendThrow = (seq: number, dx: number, dy: number, dz: number) => {
    this.room?.send('throw', { seq, dx, dy, dz })
  }

  /** right-click an Ember Gate */
  sendGate = (x: number, y: number, z: number) => {
    this.room?.send('gate', { x, y, z })
  }

  sendEat = (seq: number) => {
    this.room?.send('eat', { seq })
  }

  sendDead = (seq: number, dead: boolean) => {
    this.room?.send('dead', { seq, dead })
  }

  /** health / hunger for saving (simulated locally) */
  sendStats = (stats: { health: number; hunger: number; saturation: number }) => {
    this.room?.send('stats', stats)
  }

  /** furnace slot action on our server-side cursor / inventory; resolves when applied */
  sendFurnace = (seq: number, key: string, op: 'click' | 'right' | 'insert' | 'take', slot: string | null, invIndex: number) =>
    new Promise<void>(resolve => {
      if (!this.room) return resolve()
      const rid = this.nextRid++
      this.furnaceReplies.set(rid, resolve)
      this.room.send('furnace', { seq, rid, key, op, slot, invIndex })
      // never hang the UI
      setTimeout(() => {
        if (!this.furnaceReplies.has(rid)) return
        this.furnaceReplies.delete(rid)
        resolve()
      }, 4000)
    })

  /**
   * The world time to show (sky, light, clock): runs at the real pace and leans gently toward the
   * server's, so late or bunched patches never stop the sun or make it race (clock.ts); a big jump (the
   * night slept through, a join) is followed at once.
   */
  get worldTime() {
    return this.clock.time(performance.now())
  }

  /** The local look changed (Boxity customizer): replicate ids only. */
  sendAvatar = () => {
    if (!this.room) return
    this.room.send('avatar', {
      equipped: boxity.getEquipped(),
      proportions: boxity.getProportions()
    })
  }

  /** a world chat line arrived (own: this player said it) */
  onChat: ((line: ChatLine, own: boolean) => void) | null = null

  /** say something to everyone in this world */
  sendChat = (text: string) => {
    if (!this.room) return false
    this.room.send('chat', { text })
    return true
  }

  /** Boxity emote picker: '' stops. */
  sendEmote = (id: string) => {
    if (!this.room) return
    this.room.send('emote', { id })
  }

  localEmote = ''


  update = () => {
    const now = performance.now()
    const delta = Math.min((now - this.lastTime) / 1000, 0.1)
    this.lastTime = now

    const room = this.room
    if (!room) return

    // send own position on the beat (only when changed): where the camera was at the beat itself
    const cam = this.camera.position
    const prev = this.prevCam
    if (now >= this.nextBeat) {
      const beat = this.nextBeat
      // the next beat; after a stall (a hidden tab, a long frame) the beat starts again from now
      this.nextBeat = now - beat > SEND_INTERVAL ? now + SEND_INTERVAL : beat + SEND_INTERVAL
      const f = now > prev.t && beat > prev.t ? Math.min(1, (beat - prev.t) / (now - prev.t)) : 1
      this.camera.getWorldDirection(direction)
      const ry = Math.atan2(direction.x, direction.z)
      const rx = Math.asin(Math.max(-1, Math.min(1, direction.y)))
      const x = prev.x + (cam.x - prev.x) * f
      const y = prev.y + (cam.y - prev.y) * f
      const z = prev.z + (cam.z - prev.z) * f
      const l = this.last
      const moved =
        Math.abs(x - l.x) > 0.01 ||
        Math.abs(y - l.y) > 0.01 ||
        Math.abs(z - l.z) > 0.01
      const acted = this.act !== l.f || this.swings !== l.sw
      if (moved || acted || Math.abs(ry - l.ry) > 0.01 || Math.abs(rx - l.rx) > 0.02 || Number.isNaN(l.x)) {
        l.x = x
        l.y = y
        l.z = z
        l.ry = ry
        l.rx = rx
        l.f = this.act
        l.sw = this.swings
        room.send('move', l)
        this.lastSend = now
      }
      // an emote stops as soon as the player moves
      if (moved && this.localEmote) {
        this.localEmote = ''
        this.sendEmote('')
      }
    }

    prev.x = cam.x
    prev.y = cam.y
    prev.z = cam.z
    prev.t = now

    // draw everybody else
    if (room.state && room.state.players) {
      this.remotePlayers.update(room.state.players, room.sessionId, delta)
    }
  }
}
