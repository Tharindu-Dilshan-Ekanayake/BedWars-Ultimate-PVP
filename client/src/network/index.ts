import * as THREE from 'three'
import type { Room } from '@colyseus/sdk'
import type { ChatLine } from '../../../server/src/sim/chat.ts'
import RemotePlayers from './remotePlayers'
import { WorldClock } from './clock'
import { boxity, HOSTING_ID } from '../bloxity'
import { getBloxityEnv } from '../bloxity/env'
import { localServerUrl } from './api'
import { LOBBY_ROOM, PIN_LEN, PIN_NEEDED, PIN_WRONG, PRIVATE_ROOM } from '../../../server/src/sim/modes.ts'

import type { InvOp, InvSnapshot } from '../../../server/src/sim/inventory.ts'

/**
 * The Colyseus client library (with its msgpack codec) is its own chunk, asked for as the page starts
 * (warmJoin) beside the engine, not in the first one.
 */
const colyseusClient = async () => (await import('@colyseus/sdk')).Client

/** a join a private room refused for its PIN: 'needed' (none given), 'wrong'; '' any other failure */
export const pinError = (e: unknown): 'needed' | 'wrong' | '' => {
  const m = String((e as Error)?.message ?? e)
  return m.includes(PIN_WRONG) ? 'wrong' : m.includes(PIN_NEEDED) ? 'needed' : ''
}
/** a room the lobby menu's Join found: does it ask for a PIN, and was the PIN typed right (when one was asked) */
export type FoundRoom = { pin: boolean; pinOk?: boolean }
/** what join() goes into: a room kind (one waiting, or a new one), a room by its code (and PIN), or a new private room */
export type JoinTarget = string | { code: string; pin?: string } | { create: { team: number; teams: number; bots: boolean } }
export const preloadMultiplayer = () => void import('@colyseus/sdk').catch(() => {})

/**
 * The way in starts with the page (no title page: the game goes straight into a room). What the first
 * join needs is asked for now, side by side, while the engine starts: the Colyseus code, this browser's
 * guest key and, once the SDK is in, the matchmaker's endpoint. One after another once the boot was over,
 * they took about 3 s on a phone on 4G. (The way in is the lobby; its portals lead to the matches.)
 */
export const warmJoin = () => {
  preloadMultiplayer()
  void boxity.guestKey()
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

/** the server's answer to 'hello': where the player is, where they come back, the match's seats */
export type Welcome = {
  pos: { x: number; y: number; z: number } | null
  spawn: { x: number; y: number; z: number }
  world: string
  maxOnline?: number
}

/** close codes from the server after which the client must not rejoin (see WorldRoom) */
export const CLOSE_REPLACED = 4101
export const CLOSE_AFK = 4102
/** the open chest as the server sees it (sent with every inventory answer while it is open) */
export type ChestView = { key: string; slots: unknown[] | null }

// what the client reads from the server when joining (block edits stream per chunk afterwards)
export type WorldSnapshot = {
  seed: number
  /** world generation version (GEN_BEDWARS: the BedWars map) */
  gen: number
  /** the BedWars map (sim/bedwars.ts BW_MAPS) and its layout (4 or 8 islands) */
  map: number
  layout: number
  time: number
  welcome: Welcome | null
}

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
/** a new private room's PIN (sim/modes.ts PIN_LEN digits) */
const randomPin = () => {
  const d = new Uint8Array(PIN_LEN)
  crypto.getRandomValues(d)
  let s = ''
  for (const b of d) s += String(b % 10)
  return s
}

export default class Network {
  constructor(scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    this.camera = camera
    this.remotePlayers = new RemotePlayers(scene, camera)
  }

  camera: THREE.PerspectiveCamera
  remotePlayers: RemotePlayers
  room: Room | null = null
  /** relay room id from the matchmaker endpoint (…/v1/ws/<relayRoomId>) */
  relayRoomId = ''
  /**
   * The pod the player is on (the matchmaker's endpoint, or a listed room's joinUrl): the next room is
   * joined there too, so a lobby's portal counts are the server its matches are on. '' none yet; a
   * failed join there resolves a new one.
   */
  private endpoint = ''
  /** token the current connection was made with (to detect mid-game sign-in) */
  private joinedWithToken: string | null = null
  /** the account the room was joined as (null: a guest) */
  private joinedUserId: string | null = null
  private reconnecting = false

  /** BedWars: the match's news (server/src/sim/bedwars.ts BwMessage) */
  onBw?: (m: unknown) => void
  // a block changed (any player); also corrections of our own edits
  onBlock?: (x: number, y: number, z: number, id: number) => void
  // called when the connection drops without us leaving
  /** the connection ended for good (code: why; CLOSE_AFK / CLOSE_REPLACED are explained to the player) */
  onDisconnect?: (code?: number) => void
  /** the server will kick this idle player in `seconds` */
  onAfkWarn?: (seconds: number) => void
  /** how long the player was idle when the server kicked them (minutes) */
  afkMinutes = 10
  // world events from the server
  /** hit from (x, z), after armour; kb: how hard the hit pushes (1 as usual; the knockback stick, a blast orb) */
  onHurt?: (amount: number, x: number, z: number, kb: number) => void
  /** blast orbs and TNT (fireball), bridge eggs and pop-up towers (splash): flights that burst */
  onFireball?: (fx: number, fy: number, fz: number, tx: number, ty: number, tz: number, t: number, big: boolean) => void
  onSplash?: (fx: number, fy: number, fz: number, tx: number, ty: number, tz: number, t: number, color: string) => void
  /** Boxity events: what the live events set (sent on joining and on every change) */
  onKnobs?: (m: unknown) => void
  onPickup?: (item: string, count: number) => void
  /** t = flight seconds (a player's arrow, which arcs) */
  onArrow?: (fx: number, fy: number, fz: number, tx: number, ty: number, tz: number, t?: number) => void

  /** the server's copy of our inventory, with the last message it applied */
  onInvState?: (seq: number, inv: InvSnapshot, chest?: ChestView) => void
  /** an open chest changed (another player) or closed (slots null) */
  onChest?: (key: string, slots: unknown[] | null) => void
  /** a (re)connection to a room: inventory sequence numbers start again */
  onAttach?: () => void
  /** edits of the chunks we asked for (packChunkSet buffer) */
  onChunkEdits?: (buf: Uint8Array) => void
  /** connected again after a drop / sign-in: the world must be streamed again (edits may have changed) */
  onReattach?: (seed: number, gen: number, map: number, layout: number) => void
  /** someone else came into the room (a bloop: audio/effects.ts) */
  onJoined?: () => void

  /** the lobby menu's Join: the server's answer to 'find_room', by code */
  private findWaiters = new Map<string, (found: FoundRoom | null) => void>()
  /** the private room's PIN this player came in with (or made it with): a rejoin by its id sends it again */
  private roomPin = ''
  /** the page's ?roomId= is a private room that asked for its PIN: its code (the lobby menu asks for it) */
  private pinWanted = ''
  /** the code of a private room the page's link named, which wants its PIN (once; '' none) */
  takePinWanted() {
    const c = this.pinWanted
    this.pinWanted = ''
    return c
  }
  /** chest_open requests waiting for the server's answer, by chest key */
  private chestWaiters = new Map<string, (slots: unknown[] | null) => void>()
  private welcomeWaiter: ((w: Welcome) => void) | null = null
  /** the world time shown (sky, light, clock): a steady clock of our own that leans toward the server's (clock.ts) */
  private clock = new WorldClock()
  /** the server's time in the last patch that changed it */
  private heardTime = NaN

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

  /** this tab's guest secret (bloxity guestKey: a guest's progress comes back next visit); '' none */
  private guestKey = ''
  /** the page's ?roomId= was tried (its first join) */
  private roomIdUsed = false

  /** Join options: the Boxity token (verified on the server), who the player is and how they look (ids only); the room is whichever match is waiting */
  private joinOptions(): { token?: string; guestName: string; guestKey?: string; equipped: unknown; proportions: unknown; pin?: string } {
    const guest = boxity.getGuest()
    return {
      token: boxity.getToken() ?? undefined,
      guestName: guest?.username || boxity.guestName(),
      ...(this.guestKey ? { guestKey: this.guestKey } : {}),
      equipped: boxity.getEquipped(),
      proportions: boxity.getProportions(),
      ...(this.roomPin ? { pin: this.roomPin } : {})
    }
  }

  /** players online in the current match */
  get online(): number {
    return this.room?.state?.online ?? 0
  }

  /**
   * Join a room of kind `roomName` (one waiting for players, or a new one) on the pod the player is on, else
   * resolve a fresh endpoint through the Boxity matchmaker. A NEW Client per endpoint: each is pinned to one pod.
   */
  private async joinViaMatchmaker(options: ReturnType<Network['joinOptions']>, roomName: string, how: 'joinOrCreate' | 'create' = 'joinOrCreate') {
    const sdk = boxity.sdk
    if (!sdk) throw new Error('Boxity SDK missing; cannot reach the matchmaker')
    // (a private room is never matchmade: a dropped player who cannot get back in goes to the lobby)
    if (roomName === PRIVATE_ROOM && how === 'joinOrCreate') roomName = LOBBY_ROOM
    // (the lobby to a match and back: the same server)
    if (this.endpoint) {
      try {
        return await new (await colyseusClient())(this.endpoint)[how](roomName, options)
      } catch (e) {
        console.warn('[multiplayer] the last server did not take the join, resolving another', e)
        this.endpoint = ''
      }
    }
    const started = Date.now()
    let attempt = 0
    for (;;) {
      try {
        // (the first: asked for as the page started, warmJoin; if that failed, asked again now)
        const early = takeEarlyEndpoint()
        const { endpoint } = await (early ? early.catch(() => sdk.net.resolveEndpoint(HOSTING_ID)) : sdk.net.resolveEndpoint(HOSTING_ID))
        this.relayRoomId = endpoint.split('/').pop() || ''
        // joinOrCreate: a room of that kind waiting for players, or a new one (create: always a new one)
        const room = await new (await colyseusClient())(endpoint)[how](roomName, options)
        this.endpoint = endpoint
        return room
      } catch (e) {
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
    const entry = await this.directoryEntry(roomId)
    if (!entry?.joinUrl) throw new Error('room not listed')
    this.relayRoomId = entry.joinUrl.split('/').pop() || ''
    const room = await new (await colyseusClient())(entry.joinUrl).joinById(roomId, options)
    this.endpoint = entry.joinUrl
    return room
  }

  /** Boxity's room directory: where the room with this id is (the rooms still open to come in, every server's) */
  private async directoryEntry(roomId: string) {
    const { playUrl } = getBloxityEnv()
    const res = await fetch(`${playUrl}/v1/dir/${encodeURIComponent(HOSTING_ID)}/list`)
    if (!res.ok) throw new Error(`room directory ${res.status}`)
    const data = await res.json()
    const rooms: { id?: string; roomId?: string; joinUrl?: string }[] = data?.rooms ?? data ?? []
    return rooms.find(r => r.id === roomId || r.roomId === roomId) ?? null
  }

  /**
   * Is there a room with this code (sim/modes.ts cleanRoomCode) that takes one more? This server first (the
   * room the player is in asks its matchmaker), then, on the platform, Boxity's room directory (the
   * rooms of every server still open to come in).
   */
  async findRoom(code: string, pin = ''): Promise<FoundRoom | null> {
    const room = this.room
    if (room) {
      const here = await new Promise<FoundRoom | null>(resolve => {
        const t = setTimeout(() => {
          this.findWaiters.delete(code)
          resolve(null)
        }, 3000)
        this.findWaiters.set(code, found => {
          clearTimeout(t)
          resolve(found)
        })
        room.send('find_room', pin ? { code, pin } : { code })
      })
      if (here) return here
    }
    if (!HOSTING_ID) return null
    try {
      // (another server's room: whether it asks for a PIN, if the directory says; a wrong PIN shows on joining)
      const entry = (await this.directoryEntry(code)) as { joinUrl?: string; name?: string; metadata?: { pin?: unknown; publicName?: unknown } } | null
      return entry?.joinUrl ? { pin: !!entry.metadata?.pin || /🔒/.test(String(entry.metadata?.publicName ?? entry.name ?? '')) } : null
    } catch {
      return null
    }
  }

  /** a room by its code: on the server the player is on, else wherever Boxity's directory lists it */
  private async joinCode(code: string, options: ReturnType<Network['joinOptions']>) {
    if (!HOSTING_ID) return new (await colyseusClient())(localServerUrl()).joinById(code, options)
    if (this.endpoint)
      try {
        return await new (await colyseusClient())(this.endpoint).joinById(code, options)
      } catch (e) {
        // (not on this server: the directory says where; a PIN refused: it was here)
        if (pinError(e)) throw e
      }
    return this.joinByRoomId(code, options)
  }

  /**
   * Join a room of kind `roomName` (the lobby, or a match type's: sim/modes.ts), or the room with a code
   * ({ code }), and return its seed, generation and the server's welcome. The page's ?roomId= wins on its
   * first join (any kind of room).
   */
  join = async (target: JoinTarget = LOBBY_ROOM): Promise<WorldSnapshot> => {
    const roomName = typeof target === 'string' ? target : LOBBY_ROOM
    // the matchmaker and the player's identity are the SDK's: it may still be on its way (the menu waits
    // for it 1.5 s at most, main.ts)
    await boxity.ready
    this.guestKey = await boxity.guestKey()
    // the PIN goes only to the private room it is for (a new one: a PIN made here, which its maker shares)
    const create = typeof target === 'object' && 'create' in target ? target.create : null
    this.roomPin = create ? randomPin() : typeof target === 'object' && 'code' in target ? (target.pin ?? '') : ''
    const options = this.joinOptions()
    let room: Room | null = null

    // Boxity's Join button (?roomId=): that room (a lobby or a match), on the page's first join only (after
    // leaving it, a new match must not land in it again); a match running there takes the player in to watch
    const wantedRoom = this.roomIdUsed ? null : new URLSearchParams(location.search).get('roomId')
    this.roomIdUsed = true
    if (wantedRoom) {
      try {
        room = await this.joinByRoomId(wantedRoom, options)
      } catch (e) {
        // (a private room: the lobby menu asks for its PIN)
        if (pinError(e)) this.pinWanted = wantedRoom
        console.warn('[multiplayer] ?roomId= join failed, falling back to matchmaking', e)
      }
    }
    if (!room && create) {
      const opts = { ...options, team: create.team, teams: create.teams, bots: create.bots }
      room = HOSTING_ID ? await this.joinViaMatchmaker(opts, PRIVATE_ROOM, 'create') : await new (await colyseusClient())(localServerUrl()).create(PRIVATE_ROOM, opts)
    }
    if (!room && typeof target === 'object' && 'code' in target) room = await this.joinCode(target.code, options)
    room ??= HOSTING_ID ? await this.joinViaMatchmaker(options, roomName) : await new (await colyseusClient())(localServerUrl()).joinOrCreate(roomName, options)

    const welcome = this.waitWelcome()
    await this.attach(room, options.token ?? null)
    const s = room.state
    return { seed: s.seed, gen: s.gen || 1, map: s.map || 0, layout: s.layout || 4, time: s.time ?? 0, welcome: await welcome }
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
    boxity.updateRoom(room.roomId)

    room.onMessage('block', (m: { x: number; y: number; z: number; id: number }) => this.onBlock?.(m.x, m.y, m.z, m.id))
    room.onMessage('bw', (m: unknown) => m && this.onBw?.(m))
    room.onMessage('chunk_edits', (buf: Uint8Array) => this.onChunkEdits?.(buf))
    room.onMessage('hurt', (m: { amount: number; x: number; z: number; kb?: number }) =>
      this.onHurt?.(m.amount, m.x, m.z, typeof m.kb === 'number' && m.kb > 0 && m.kb < 5 ? m.kb : 1)
    )
    room.onMessage('fireball', (m: { fx: number; fy: number; fz: number; tx: number; ty: number; tz: number; t: number; big: boolean }) => this.onFireball?.(m.fx, m.fy, m.fz, m.tx, m.ty, m.tz, m.t, m.big))
    room.onMessage('splash', (m: { fx: number; fy: number; fz: number; tx: number; ty: number; tz: number; t: number; color: string }) => this.onSplash?.(m.fx, m.fy, m.fz, m.tx, m.ty, m.tz, m.t, m.color))
    room.onMessage('knobs', (m: unknown) => this.onKnobs?.(m))
    room.onMessage('inv_state', (m: { seq: number; inv: InvSnapshot; chest?: ChestView }) => this.onInvState?.(m.seq, m.inv, m.chest))
    room.onMessage('chest', (m: { key: string; slots: unknown[] | null }) => {
      const waiter = this.chestWaiters.get(m.key)
      if (waiter) {
        this.chestWaiters.delete(m.key)
        waiter(m.slots)
      } else this.onChest?.(m.key, m.slots)
    })
    room.onMessage('welcome', (w: Welcome) => this.welcomeWaiter?.(w))
    room.onMessage('room_found', (m: { code?: string; ok?: boolean; pin?: boolean; pinOk?: boolean }) => {
      const waiter = m?.code ? this.findWaiters.get(m.code) : undefined
      if (!waiter || !m.code) return
      this.findWaiters.delete(m.code)
      waiter(m.ok ? { pin: !!m.pin, ...(typeof m.pinOk === 'boolean' ? { pinOk: m.pinOk } : {}) } : null)
    })
    this.onAttach?.()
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
    // the match (the state only holds nearby players) and who joins later.
    room.onMessage('roster', (m: { names?: string[] }) => {
      for (const n of m.names ?? []) boxity.playerInRoom(n)
    })
    room.onMessage('joined', (m: { username?: string }) => {
      if (!m.username) return
      boxity.playerJoined(m.username)
      this.onJoined?.()
    })
    // match chat (T): every line in this match, own ones too (the server cleans them)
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
        if (code !== 1000 && !kicked && HOSTING_ID) void this.rejoinAfterDrop(room.roomId, room.name)
        else this.onDisconnect && this.onDisconnect(code)
      }
    })
  }

  private async rejoinAfterDrop(lastRoomId: string, roomName: string) {
    try {
      // the same room first (a match keeps a dropped player's place for a while), else a new one of its kind
      // (a private room: none; the connect screen leads back to the lobby)
      const options = this.joinOptions()
      const again = (e?: unknown) => (roomName === PRIVATE_ROOM ? Promise.reject(e ?? new Error('private room gone')) : this.joinViaMatchmaker(options, roomName))
      const room = lastRoomId ? await this.joinByRoomId(lastRoomId, options).catch(again) : await again()
      await this.attach(room, this.joinOptions().token ?? null)
      this.last.x = NaN
      this.onReattach?.(room.state.seed, room.state.gen || 1, room.state.map || 0, room.state.layout || 4)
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
        // (a private room by its id: never a new one)
        next = room.name === PRIVATE_ROOM ? await this.joinByRoomId(roomId, options) : await this.joinViaMatchmaker(options, room.name)
      }
      await this.attach(next, options.token ?? null)
      this.last.x = NaN
      this.onReattach?.(next.state.seed, next.state.gen || 1, next.state.map || 0, next.state.layout || 4)
    } catch (e) {
      console.warn('[multiplayer] rejoin with new identity failed, matchmaking again', e)
      try {
        const options = this.joinOptions()
        if (room.name === PRIVATE_ROOM) throw e
        const next = HOSTING_ID
          ? await this.joinViaMatchmaker(options, room.name)
          : await new (await colyseusClient())(localServerUrl()).joinOrCreate(room.name, options)
        await this.attach(next, options.token ?? null)
        this.last.x = NaN
        this.onReattach?.(next.state.seed, next.state.gen || 1, next.state.map || 0, next.state.layout || 4)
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

  /** ask for the edits of these chunks (flat [cx, cz, ...]); answered with 'chunk_edits' */
  requestChunks(flat: number[]) {
    const room = this.room
    if (!room) return
    const step = CHUNKS_PER_REQUEST * 2
    for (let i = 0; i < flat.length; i += step) room.send('chunks', { c: flat.slice(i, i + step) })
  }

  leave = () => {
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

  /** a blow on another player (their session id) */
  sendAttackPlayer = (seq: number, target: string, crit: boolean) => {
    this.room?.send('attack_player', { seq, target, crit })
  }

  /** let go of the bow: look direction and draw (0..1) */
  sendShoot = (seq: number, dx: number, dy: number, dz: number, power: number) => {
    this.room?.send('shoot', { seq, dx, dy, dz, power })
  }

  /** throw the held item (blast orb, bridge egg, warp pearl, pop-up tower, a splash potion) */
  sendThrow = (seq: number, dx: number, dy: number, dz: number) => {
    this.room?.send('throw', { seq, dx, dy, dz })
  }

  sendEat = (seq: number) => {
    this.room?.send('eat', { seq })
  }

  sendDead = (seq: number, dead: boolean) => {
    this.room?.send('dead', { seq, dead })
  }

  /**
   * The world time to show (effects' clocks, weather): runs at the real pace and leans gently toward the
   * server's, so late or bunched patches never make it stop or race (clock.ts); a big jump (a join) is
   * followed at once.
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

  /** a chat line arrived (own: this player said it) */
  onChat: ((line: ChatLine, own: boolean) => void) | null = null

  /** say something to everyone in this match (or the team: the server reads a leading '!') */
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
