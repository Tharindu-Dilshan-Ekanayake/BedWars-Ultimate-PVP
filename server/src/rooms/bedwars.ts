/**
 * One BedWars room's match (sim/bedwars.ts has the map, the shop and the timings): players wait in the
 * glass room until enough are in, a countdown runs, then they are shared out into teams and sent to
 * their islands. The generators pile up iron, gold, diamonds and jade; the shop sells for them. A death
 * with the team's bed standing comes back after RESPAWN_SECONDS; without it the player is out and
 * watches. The last team with anyone left wins; after END_SECONDS everyone is sent back to the lobby
 * (sim/lobby.ts) and the map is made new for whoever stayed. The match type (sim/modes.ts) sets the
 * seats, the team size and the teams (4, or 8 on the eight-island layout): the players are shared out into
 * as many teams (2 to the layout's) as fill up.
 * A match that is not full BOT_WAIT_SECONDS after its first player came in starts all the same, with bots
 * in the empty seats (rooms/bots.ts: the room adds them); a player who comes in before the start takes a
 * bot's seat.
 * A private room (sim/modes.ts PRIVATE_ROOM) never starts on its own: its host (the first player in, then
 * the next) picks the match type and presses Start; bots fill the teams then only if the host turned them
 * on. After the match everyone stays in the room for the next one.
 *
 * The room (WorldRoom) owns the players, their inventories and the world; it calls in here on joins,
 * leaves, deaths, block changes, purchases and every tick, and the match tells each player what they
 * need to know in 'bw' messages (BwMessage). Nothing here allocates per tick beyond a few small
 * messages when something changes.
 */
import type { Client } from 'colyseus'
import type Inventory from '../sim/inventory.ts'
import type { ItemStack } from '../sim/inventory.ts'
import type { GameSession } from '../sim/session.ts'
import type { VoxelWorld } from '../sim/voxel.ts'
import { B, SOLID } from '../sim/blocks.ts'
import { traceArrow, type ArrowPath } from '../sim/combat.ts'
import { EYE_HEIGHT } from '../sim/constants.ts'
import { BLOCK_DATA } from '../sim/content/index.ts'
import { addEffect } from '../sim/effects.ts'
import { pickItemFor } from '../sim/inventory.ts'
import { editKey } from '../sim/voxel.ts'
import { privateMode, typeOf, type ModeDef } from '../sim/modes.ts'
import type { RoomGame } from './game.ts'
import {
  ARMOR_METAL,
  AXES,
  BLAST_BREAK,
  BLAST_DAMAGE,
  BLAST_HURT,
  BOT_WAIT_SECONDS,
  BRIDGE_LENGTH,
  BRIDGE_SPEED,
  BW_EVENTS,
  BW_MIN_PLAYERS,
  BW_Y,
  CURRENCIES,
  CURRENCY_NAME,
  DIAMOND_EVERY,
  DIAMOND_MAX,
  END_SECONDS,
  FORGE_JADE_EVERY,
  FORGE_RATE,
  GOLD_EVERY,
  HOME_REACH,
  GOLD_MAX,
  IRON_EVERY,
  IRON_MAX,
  JADE_EVERY,
  JADE_GENS,
  JADE_MAX,
  ORB_RANGE,
  ORB_SPEED,
  PICKAXES,
  RESPAWN_SECONDS,
  SHOP,
  SPECTATE_SPOT,
  START_FULL_SECONDS,
  START_SECONDS,
  SWORDS,
  TEAM_LOOKS,
  TNT_BREAK,
  TNT_CHAIN,
  TNT_DAMAGE,
  TNT_FUSE,
  TNT_HURT,
  TOWER_CELLS,
  TOWER_SPEED,
  UPGRADES,
  UPGRADE_COST,
  VOID_Y,
  WAIT_SPOT,
  BW_MAPS,
  bwBedTeam,
  bwBlastProof,
  bwChestTeam,
  bwDiamondGens,
  bwMayPlace,
  bwPlaced,
  bwRandomMap,
  bwTeams,
  nearShop,
  newGear,
  newUpgrades,
  shopItem,
  shopRefusal,
  teamBed,
  teamAt,
  teamChest,
  teamDef,
  teamGen,
  teamSpawn,
  teamYaw,
  upgradePrice,
  type BwLayout,
  type BwMessage,
  type BwPhase,
  type BwPlayerView,
  type BwState,
  type Gear,
  type TeamUpgrades
} from '../sim/bedwars.ts'

type Spot = { x: number; y: number; z: number }

/** what the match needs of the room */
export type BwHost = {
  clients(): readonly Client[]
  /** the player's room state (eye position, team) */
  player(id: string): { x: number; y: number; z: number; team: number } | undefined
  inv(id: string): Inventory | null
  /** the player's inventory changed: it goes back to them with the next tick */
  invChanged(id: string): void
  name(id: string): string
  /** the player's identity (account or guest; null: none): a dropped player who comes back is known by it */
  key(id: string): string | null
  session: GameSession
  world: VoxelWorld
  /** hidden from everyone else and out of the game's way (dead, or watching) */
  setGhost(id: string, on: boolean): void
  /** where the player comes back (the room's spawn for them) */
  setSpawn(id: string, at: Spot): void
  /** the last player who hit them lately (named for the kill), and forgetting it */
  lastHit(id: string): { id: string; name: string } | null
  clearHit(id: string): void
  /** keep new players out while a match runs (a dropped player may still come back by the room's id) */
  lock(on: boolean): void
  /** a blast orb burst near player `id`: harm (armour counts) and a throw away from (x, z); by: the thrower */
  blast(id: string, amount: number, x: number, z: number, knock: number, by: string | null): void
  /** a message to everyone in the room (what flies: 'fireball', 'splash') */
  broadcast(type: string, msg: unknown): void
  /** bots (rooms/bots.ts): n more come into the match (each through join), all of them leave, is `id` one */
  addBots(n: number): void
  removeBots(): void
  isBot(id: string): boolean
  /** a private room's host changed the match type: the room's listing says so */
  retitle?(mode: ModeDef): void
  /** the map being played (sim/bedwars.ts BW_MAPS) and its layout (4 or 8 islands), and another: the world made new from the start */
  map(): number
  layout(): BwLayout
  setMap(map: number, layout: BwLayout): void
}
/** a private room: its code and PIN (its players know both), whether bots fill the teams at the start, and
 *  the map its host picked (-1: a new one at random for every match) */
export type BwPrivateRoom = { code: string; pin: string; bots: boolean; map: number }

type Member = {
  team: number
  /** out of this match (a final death, or came in while it ran): watching */
  out: boolean
  /** dead and waiting to come back (or to watch) */
  dead: boolean
  /** when they come back (ms) */
  backAt: number
  gear: Gear
  kills: number
  finals: number
  beds: number
  /** came back after a drop: back on the island once their browser listens (hello) */
  rejoin?: boolean
}
/** a player who dropped out of a running match: their place kept until `until` (ms) */
type Away = { m: Member; until: number }
/** how long a dropped player's place in the match is kept (ms) */
const REJOIN_MS = 90_000
/** bots fill the empty seats (BW_BOTS=0: never, a match waits for BW_MIN_PLAYERS players as before; the old tests) */
const BOTS_ON = process.env.BW_BOTS !== '0'
/** the match starts this long (s) after its first player came in, bots in the empty seats (BW_BOT_WAIT: tests) */
const BOT_WAIT = Math.max(START_FULL_SECONDS + 1, Number(process.env.BW_BOT_WAIT) || BOT_WAIT_SECONDS)
/** tests only: every generator this many times faster (BW_GEN_RATE; 1 in play) */
const GEN_RATE = Math.max(1, Math.min(50, Number(process.env.BW_GEN_RATE) || 1))

/** worn things never break, the team's upgrades go on everything and its effects stay on: this often (s) */
const REPAIR_EVERY = 2
/** the alarm traps look for enemies this often (s) */
const TRAP_EVERY = 0.25
/** at most this many blast orbs, pearls and lit TNT on their way, and bridge and tower blocks still to lay */
const MAX_FLYING = 48
const MAX_BRIDGE = 360
/** each team's wool block (bridge eggs) */
const WOOL = TEAM_LOOKS.map(t => BLOCK_DATA.find(b => b?.name === `${t.dye}_wool`)?.id ?? B.air)
/** most teams in a match (the eight-island layout): the per-team lists' length */
const MAX_TEAMS = TEAM_LOOKS.length
/** a thrown thing on its way: a blast orb bursts, a warp pearl lands, lit TNT (its cell) blows up (when: ms) */
type Flying = { at: number; kind: 'blast' | 'warp' | 'tnt'; by: string; x: number; y: number; z: number }
type BridgeBlock = { at: number; x: number; y: number; z: number; id: number }
/** bridge and tower blocks are laid in time order */
const byTime = (a: BridgeBlock, b: BridgeBlock) => a.at - b.at
/** who hears a TNT's fuse (blocks) */
const FUSE_HEARD = 24
/** the match's numbers go to everyone this often anyway (s), so countdowns stay right */
const STATE_EVERY = 5

/** a position to a tenth of a block (small messages) */
const tenth = (v: number) => Math.round(v * 10) / 10

const shuffle = <T>(list: T[]) => {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[list[i], list[j]] = [list[j], list[i]]
  }
  return list
}

export class BedWarsMatch implements RoomGame {
  constructor(
    private host: BwHost,
    private mode: ModeDef,
    /** a private room (null: a public match, which starts by itself) */
    private priv: BwPrivateRoom | null = null
  ) {}

  phase: BwPhase = 'waiting'
  /** a private room's host (a session id): the first player in, then the next when they go; '' none */
  private owner = ''
  /** when the countdown or the end screen is over (ms) */
  private phaseEnds = 0
  /** waiting: when the bots fill the empty seats (ms; the countdown then runs START_FULL_SECONDS); 0: nobody in yet */
  private fillAt = 0
  private startedAt = 0
  private members = new Map<string, Member>()
  /** per team (index id - 1): playing this match, its bed standing, already out */
  private used: boolean[] = Array(MAX_TEAMS).fill(false)
  private beds: boolean[] = Array(MAX_TEAMS).fill(false)
  private gone: boolean[] = Array(MAX_TEAMS).fill(false)
  private winner = 0
  /** generator clocks (s since each last made one): the teams', the four diamond ones' */
  private ironT: number[] = Array(MAX_TEAMS).fill(0)
  private goldT: number[] = Array(MAX_TEAMS).fill(0)
  private diamondT = [0, 0, 0, 0]
  private jadeT = [0, 0]
  private diamondLevel = 0
  private jadeLevel = 0
  /** BW_EVENTS that have happened */
  private eventsDone = 0
  private stateTimer = 0
  private repairTimer = 0
  /** the countdown's last whole second said */
  private lastSecond = -1
  /** per team (index id - 1): what it has bought for everyone on it */
  private ups: TeamUpgrades[] = TEAM_LOOKS.map(() => newUpgrades())
  /** the island forge's jade clocks (s) */
  private forgeJadeT: number[] = Array(MAX_TEAMS).fill(0)
  private trapTimer = 0
  /** blast orbs and warp pearls in the air; bridge blocks still to be laid (in time order) */
  private flying: Flying[] = []
  private bridge: BridgeBlock[] = []
  private path: ArrowPath = { hit: 'none', x: 0, y: 0, z: 0, t: 0, mobId: -1 }
  /** players who dropped out of the running match, by identity: they may come back (REJOIN_MS) */
  private away = new Map<string, Away>()

  /** the map's layout (4 or 8 islands: the match type's teams; the bots find their way by it) */
  get layout(): BwLayout {
    return this.host.layout()
  }
  /** the layout's teams, in the order players are shared out */
  private get teams() {
    return bwTeams(this.host.layout())
  }
  /** team `id` on the map (its look and its island); undefined: none */
  islandOf(id: number) {
    return teamAt(id, this.host.layout())
  }

  // ------------------------------------------------------------ messages

  private send(id: string, m: BwMessage) {
    this.host.clients().find(c => c.sessionId === id)?.send('bw', m)
  }
  /** to everyone (but `except`: a player still joining, who is told everything with their hello) */
  private sendAll(m: BwMessage, except?: string) {
    for (const c of this.host.clients()) if (c.sessionId !== except) c.send('bw', m)
  }
  private feed(text: string, c?: string, except?: string) {
    this.sendAll({ k: 'feed', text, ...(c ? { c } : {}) }, except)
  }
  private sendTeam(team: number, m: BwMessage) {
    for (const [id, mb] of this.members) if (mb.team === team) this.send(id, m)
  }

  private alive(team: number) {
    let n = 0
    for (const m of this.members.values()) if (m.team === team && !m.out) n++
    // (one who dropped keeps the team in while its bed stands, for a while)
    if (this.beds[team - 1]) for (const a of this.away.values()) if (a.m.team === team && !a.m.out) n++
    return n
  }
  private size(team: number) {
    let n = 0
    for (const m of this.members.values()) if (m.team === team) n++
    return n
  }

  /** the match as player `id` sees it */
  private stateFor(id: string): BwState {
    const m = this.members.get(id)
    const now = Date.now()
    const timed = this.phase === 'starting' || this.phase === 'ended'
    const next = this.phase === 'playing' ? BW_EVENTS[this.eventsDone] : undefined
    // waiting with bots on: to the start (the bots come in START_FULL_SECONDS before it)
    const ends = timed ? this.phaseEnds : this.phase === 'waiting' && this.fillAt ? this.fillAt + START_FULL_SECONDS * 1000 : 0
    const p = this.priv
    return {
      k: 'state',
      phase: this.phase,
      left: ends ? Math.max(0, Math.ceil((ends - now) / 1000)) : -1,
      n: this.members.size,
      need: (p ? p.bots : BOTS_ON) ? 1 : BW_MIN_PLAYERS,
      max: this.mode.seats,
      mode: this.mode.name,
      teams: this.teams.filter(t => this.used[t.id - 1]).map(t => ({ id: t.id, bed: this.beds[t.id - 1], alive: this.alive(t.id), size: this.size(t.id) })),
      team: m?.team ?? 0,
      out: !!m?.out,
      next: next?.name ?? '',
      nextIn: next ? Math.max(0, Math.ceil(next.at - (now - this.startedAt) / 1000)) : -1,
      gear: m?.gear ?? newGear(),
      up: m?.team ? this.ups[m.team - 1] : newUpgrades(),
      players: this.playerList(id),
      dl: this.diamondLevel + 1,
      dIn: Math.max(0, Math.ceil(this.diamondEvery() - this.diamondT[0])),
      jl: this.jadeLevel + 1,
      jIn: Math.max(0, Math.ceil(this.jadeEvery() - this.jadeT[0])),
      winner: this.winner,
      map: this.host.map(),
      layout: this.host.layout(),
      ...(p ? { priv: { code: p.code, pin: p.pin, team: this.mode.team, teams: this.mode.teams, bots: p.bots, map: p.map, host: id === this.owner, hostName: this.owner ? this.host.name(this.owner) : '' } } : {})
    }
  }
  private playerList(forId: string): BwPlayerView[] {
    const out: BwPlayerView[] = []
    for (const [id, m] of this.members) out.push({ n: this.host.name(id), t: m.team, k: m.kills, f: m.finals, b: m.beds, out: m.out, ...(id === forId ? { me: true } : {}) })
    return out
  }
  private diamondEvery() {
    return DIAMOND_EVERY[Math.min(this.diamondLevel, DIAMOND_EVERY.length - 1)]
  }
  private jadeEvery() {
    return JADE_EVERY[Math.min(this.jadeLevel, JADE_EVERY.length - 1)]
  }
  private sendStateAll(except?: string) {
    this.stateTimer = 0
    for (const c of this.host.clients()) if (c.sessionId !== except && this.members.has(c.sessionId)) c.send('bw', this.stateFor(c.sessionId))
  }

  // ------------------------------------------------------------ players

  /** where a player (re)starts now: their island in a match, else the waiting room (watchers: over the middle) */
  spawnFor(id: string): Spot {
    const m = this.members.get(id)
    if (!m) return this.phase === 'playing' || this.phase === 'ended' ? { ...SPECTATE_SPOT } : { ...WAIT_SPOT }
    const t = this.islandOf(m.team)
    if (this.phase === 'playing' && t && !m.out) return teamSpawn(t)
    return m.out ? { ...SPECTATE_SPOT } : { ...WAIT_SPOT }
  }

  /**
   * A player came into the room: they wait for the next match (one running: they watch it). One who
   * dropped out of the running match (or opened it again elsewhere) takes their place back.
   */
  join(id: string) {
    const inv = this.host.inv(id)
    if (inv) {
      inv.clear()
      inv.effects = {}
      this.host.invChanged(id)
    }
    // a private room without a host (the first player in, or everyone left): this player is it
    if (this.priv && !this.owner && !this.host.isBot(id)) this.owner = id
    // (handed over from their old connection: handOver)
    const kept = this.members.get(id)
    if (kept) {
      this.restore(id, kept)
      return
    }
    if (this.comeBackFromDrop(id)) return
    const m: Member = { team: 0, out: false, dead: false, backAt: 0, gear: newGear(), kills: 0, finals: 0, beds: 0 }
    this.members.set(id, m)
    if (this.phase === 'playing' || this.phase === 'ended') {
      m.out = true
      this.host.setGhost(id, true)
    } else if (!this.host.isBot(id)) this.feed(`${this.host.name(id)} joined (${this.members.size}/${this.mode.seats})`, undefined, id)
    this.host.setSpawn(id, this.spawnFor(id))
    this.checkStart()
    // (the player is told with their hello: their browser is not listening yet)
    this.sendStateAll(id)
  }

  /** the same player (by identity) opened the game again while still in: their place goes to the new connection */
  handOver(oldId: string, newId: string) {
    const m = this.members.get(oldId)
    if (!m || oldId === newId) return
    // (the old connection's leave then finds nothing)
    this.members.delete(oldId)
    this.members.set(newId, m)
    if (this.owner === oldId) this.owner = newId
  }

  /** the same player (by identity) dropped out of the running match lately: their place back */
  private comeBackFromDrop(id: string) {
    const key = this.host.key(id)
    const a = key ? this.away.get(key) : undefined
    if (!key || !a || this.phase !== 'playing') return false
    this.away.delete(key)
    this.members.set(id, a.m)
    this.restore(id, a.m)
    return true
  }

  /** a member back on a new connection: in a match, back on their island (or watching) once their browser listens */
  private restore(id: string, m: Member) {
    if (this.phase !== 'playing' || !m.team) {
      // (waiting, or the match over: as anyone in the room)
      if (this.phase === 'playing' || this.phase === 'ended') m.out = true
      this.host.setGhost(id, m.out)
      this.host.setSpawn(id, this.spawnFor(id))
      const p = this.host.player(id)
      if (p) p.team = m.team
      this.sendStateAll(id)
      return
    }
    const t = teamDef(m.team)
    if (!this.beds[m.team - 1] || this.gone[m.team - 1]) m.out = true
    // dead (out of everyone's way) until their browser listens: then back on their island, or watching
    m.dead = true
    m.backAt = Infinity
    m.rejoin = true
    this.host.setGhost(id, true)
    this.host.setSpawn(id, this.spawnFor(id))
    const p = this.host.player(id)
    if (p) p.team = m.team
    this.feed(`${this.host.name(id)} reconnected`, t?.css, id)
    this.sendStateAll(id)
  }

  /** the browser is listening (after the welcome): the match as it is; a match running: they watch it */
  hello(id: string) {
    const m = this.members.get(id)
    if (!m) return
    this.send(id, this.stateFor(id))
    if (m.rejoin) {
      m.rejoin = false
      // (the next tick: back on the island, or over the middle to watch)
      m.backAt = 0
      return
    }
    if (m.out && !m.dead && (this.phase === 'playing' || this.phase === 'ended')) this.send(id, { k: 'spectate', ...SPECTATE_SPOT })
  }

  /** a player left the room (before their room state goes); dropped: not by the Leave button (their place is kept) */
  leave(id: string, dropped = true) {
    const m = this.members.get(id)
    if (!m) return
    const name = this.host.name(id)
    const key = this.host.key(id)
    this.members.delete(id)
    if (this.phase === 'playing' && m.team && !m.out) {
      // a drop: their place is kept for a while (their bed standing, their team stays in)
      if (key && dropped && !m.rejoin) {
        m.dead = false
        this.away.set(key, { m, until: Date.now() + REJOIN_MS })
        this.feed(`${name} disconnected`, teamDef(m.team)?.css)
      } else this.feed(`${name} left the game`, teamDef(m.team)?.css)
      this.checkTeams()
    }
    // a private room's host left: the player in longest is the host now
    if (this.owner === id) {
      this.owner = ''
      for (const other of this.members.keys())
        if (!this.host.isBot(other)) {
          this.owner = other
          this.feed(`${this.host.name(other)} is the host now`)
          break
        }
    }
    // the last player left before the start: the bots go too, the match waits for the next player
    if ((BOTS_ON || this.priv) && !this.host.isBot(id) && (this.phase === 'waiting' || this.phase === 'starting') && this.people() === 0) {
      this.host.removeBots()
      this.fillAt = 0
      this.phase = 'waiting'
    }
    this.checkStart()
    this.sendStateAll()
  }

  /** players in the match who are not bots */
  private people() {
    let n = 0
    for (const id of this.members.keys()) if (!this.host.isBot(id)) n++
    return n
  }

  /** is player `id` on a team with `other`? (their blows and arrows do nothing to each other) */
  sameTeam(id: string, other: string) {
    const a = this.members.get(id)?.team ?? 0
    return a > 0 && a === (this.members.get(other)?.team ?? -1)
  }

  /** may player `id` be hurt now? Only in a match, alive and on a team (never while waiting or watching) */
  canBeHit(id: string) {
    const m = this.members.get(id)
    return this.phase === 'playing' && !!m && m.team > 0 && !m.out && !m.dead
  }

  private playing(id: string) {
    const m = this.members.get(id)
    return this.phase === 'playing' && !!m && m.team > 0 && !m.out && !m.dead ? m : null
  }

  /** may player `id` break the block at (x, y, z)? Only blocks players put down (beds: breakBed) */
  mayBreak(id: string, x: number, y: number, z: number) {
    return !!this.playing(id) && bwPlaced(x, y, z, this.host.map(), this.host.layout())
  }

  /** may player `id` put a block at (x, y, z)? */
  mayPlace(id: string, x: number, y: number, z: number) {
    return !!this.playing(id) && bwMayPlace(x, y, z, this.host.layout())
  }

  // ------------------------------------------------------------ what the bots see (rooms/bots.ts)

  /** player `id`'s team (0: none) */
  teamOf(id: string) {
    return this.members.get(id)?.team ?? 0
  }
  /** is player `id` playing now (in the match, alive, not watching)? */
  inPlay(id: string) {
    return !!this.playing(id)
  }
  /** does team `team`'s bed stand? */
  bedUp(team: number) {
    return this.phase === 'playing' && !!this.beds[team - 1]
  }
  /** what player `id` bought (sword, armour, tools) */
  gearOf(id: string) {
    return this.members.get(id)?.gear ?? null
  }
  /** the players in play on other teams than `team` (into `out`, which is returned) */
  foes(team: number, out: string[]) {
    out.length = 0
    for (const [id, m] of this.members) if (m.team > 0 && m.team !== team && !m.out && !m.dead) out.push(id)
    return out
  }
  /** everyone on team `team`, in the order they came in (into `out`, which is returned) */
  mates(team: number, out: string[]) {
    out.length = 0
    for (const [id, m] of this.members) if (m.team === team) out.push(id)
    return out
  }

  // ------------------------------------------------------------ the match

  /**
   * Enough players: the countdown starts (shorter once the room is full); too few again: it stops. With
   * bots on, only a full room (players and bots) counts down; the bots come in on time (fillSeats).
   */
  private checkStart() {
    const n = this.members.size
    const now = Date.now()
    if (this.priv) {
      // (only the host starts a private room's match: hostStart; too few left in its countdown: it waits again)
      if (this.phase === 'starting' && n < BW_MIN_PLAYERS) {
        this.phase = 'waiting'
        this.feed('Not enough players: waiting for more')
      }
      return
    }
    if (BOTS_ON) {
      if (this.phase === 'waiting' && n >= this.mode.seats) {
        this.phase = 'starting'
        this.phaseEnds = now + START_FULL_SECONDS * 1000
        this.lastSecond = -1
      }
      return
    }
    if (this.phase === 'waiting' && n >= BW_MIN_PLAYERS) {
      this.phase = 'starting'
      this.phaseEnds = now + START_SECONDS * 1000
      this.lastSecond = -1
    }
    if (this.phase !== 'starting') return
    if (n < BW_MIN_PLAYERS) {
      this.phase = 'waiting'
      this.feed('Not enough players: waiting for more')
    } else if (n >= this.mode.seats) this.phaseEnds = Math.min(this.phaseEnds, now + START_FULL_SECONDS * 1000)
  }

  /**
   * A private room's host pressed Start: two players at least (or one, with bots on: they fill the type's
   * teams at its team size first), then the short countdown. Anyone else, or at any other time: nothing.
   */
  hostStart(id: string) {
    const p = this.priv
    if (!p || id !== this.owner || this.phase !== 'waiting') return
    if (!p.bots && this.members.size < BW_MIN_PLAYERS) {
      this.send(id, { k: 'feed', text: `A match needs ${BW_MIN_PLAYERS} players: wait for a friend, or turn the bots on`, c: '#ff5a5a' })
      return
    }
    if (p.bots) {
      // (each comes in through join; the room's seats cap them)
      const empty = Math.min(this.mode.seats, this.mode.team * this.mode.teams) - this.members.size
      if (empty > 0) {
        this.host.addBots(empty)
        this.feed(empty === 1 ? 'A bot joined to fill the teams' : `${empty} bots joined to fill the teams`)
      }
    }
    this.phase = 'starting'
    this.phaseEnds = Date.now() + START_FULL_SECONDS * 1000
    this.lastSecond = -1
    this.feed(`${this.host.name(id)} started the match`, '#4cd964')
    this.sendStateAll()
  }

  /**
   * A private room's host changed the match type (team size and teams: sim/modes.ts PRIVATE_TYPES; teams
   * missing: the same as now), the bots or the map (-1: at random), while it waits. Another layout: the
   * world is made new.
   */
  hostSettings(id: string, team: unknown, bots: unknown, map: unknown, teams?: unknown) {
    const p = this.priv
    if (!p || id !== this.owner || this.phase !== 'waiting') return
    if (typeof bots === 'boolean') p.bots = bots
    // (the type first: another map and another layout at once make the world new once)
    const n = typeof teams === 'number' ? teams : this.mode.teams
    if (typeof team === 'number' && typeOf(team, n) && (team !== this.mode.team || n !== this.mode.teams)) {
      this.mode = privateMode(team, n)
      this.host.retitle?.(this.mode)
    }
    if (typeof map === 'number' && Number.isInteger(map) && map >= -1 && map < BW_MAPS.length && map !== p.map) p.map = map
    const next = p.map >= 0 ? p.map : this.host.map()
    if (next !== this.host.map() || this.mode.teams !== this.host.layout()) this.changeMap(next)
    this.sendStateAll()
  }

  /**
   * The countdown is over: teams, islands, kits, go. As many teams as the players fill at the match
   * type's team size (2 at least, the layout's teams at most), shared out in turn: 5 in Doubles play 2, 2 and 1.
   */
  private start() {
    // (the players first, then the bots: the players go to different teams, the bots fill them up)
    const all = shuffle([...this.members.keys()])
    const ids = [...all.filter(id => !this.host.isBot(id)), ...all.filter(id => this.host.isBot(id))]
    const list = this.teams
    const teams = Math.min(ids.length, list.length, Math.max(2, Math.ceil(ids.length / this.mode.team)))
    ids.forEach((id, i) => {
      const m = this.members.get(id)!
      m.team = (i % teams) + 1
      m.out = m.dead = false
      m.gear = newGear()
      m.kills = m.finals = m.beds = 0
    })
    for (const t of list) {
      const i = t.id - 1
      this.used[i] = i < teams
      this.beds[i] = this.used[i]
      this.gone[i] = false
      // an island nobody plays: its bed goes (nothing to defend there)
      if (!this.used[i]) this.removeBed(t.id)
    }
    this.phase = 'playing'
    this.startedAt = Date.now()
    this.eventsDone = 0
    this.diamondLevel = this.jadeLevel = 0
    this.ironT.fill(IRON_EVERY)
    this.goldT.fill(0)
    this.diamondT.fill(0)
    this.jadeT.fill(0)
    this.winner = 0
    this.host.lock(true)
    for (const [id, m] of this.members) {
      const p = this.host.player(id)
      if (p) p.team = m.team
      this.spawn(id, 'start')
    }
    this.sendAll({ k: 'title', t: 'FIGHT!', s: 'Protect your bed. Break the others!', ms: 2600 })
    this.sendAll({ k: 'sound', s: 'start' })
    this.sendStateAll()
  }

  /** onto their island with their kit (the start of the match, or back from the dead) */
  private spawn(id: string, kind: 'start' | 'respawn') {
    const m = this.members.get(id)
    const t = m ? this.islandOf(m.team) : undefined
    if (!m || !t) return
    m.dead = false
    const at = teamSpawn(t)
    this.giveKit(id, m)
    this.host.setSpawn(id, at)
    this.host.setGhost(id, false)
    this.send(id, { k: kind, ...at, yaw: teamYaw(t) })
  }

  private wearArmor(inv: Inventory, tier: number) {
    const metal = ARMOR_METAL[Math.max(0, Math.min(ARMOR_METAL.length - 1, tier))]
    inv.equip[0] = { id: 'leather_helmet', count: 1 }
    inv.equip[1] = { id: 'leather_chestplate', count: 1 }
    inv.equip[2] = { id: `${metal}_leggings`, count: 1 }
    inv.equip[3] = { id: `${metal}_boots`, count: 1 }
  }

  /** a fresh inventory: the sword, the tools bought, the armour bought */
  private giveKit(id: string, m: Member) {
    const inv = this.host.inv(id)
    if (!inv) return
    inv.clear()
    inv.effects = {}
    let i = 0
    inv.slots[i++] = { id: SWORDS[m.gear.sword], count: 1 }
    if (m.gear.pickaxe) inv.slots[i++] = { id: PICKAXES[m.gear.pickaxe], count: 1 }
    if (m.gear.axe) inv.slots[i++] = { id: AXES[m.gear.axe], count: 1 }
    if (m.gear.shears) inv.slots[i++] = { id: 'shears', count: 1 }
    this.wearArmor(inv, m.gear.armor)
    this.enchantFor(inv, m.team)
    this.teamEffects(inv, m.team, false)
    inv.selected = 0
    inv.changed()
    this.host.invChanged(id)
  }

  /** the team's upgrades on a player's things: Keen Edge on swords and axes, Ward on armour (true: something changed) */
  private enchantFor(inv: Inventory, team: number) {
    const u = this.ups[team - 1]
    if (!u) return false
    let changed = false
    if (u.sharp > 0) for (const s of inv.slots) if (s && (s.id.endsWith('_sword') || s.id.endsWith('_axe')) && enchUp(s, 'keen', u.sharp)) changed = true
    if (u.armor > 0) for (let i = 0; i < 4; i++) if (inv.equip[i] && enchUp(inv.equip[i]!, 'ward', u.armor)) changed = true
    return changed
  }

  /**
   * The team's lasting effects: Fast Hands (haste), and the healing pool's regeneration while on the
   * island (home: the player is there now). Given for a while and topped up before it runs out.
   */
  private teamEffects(inv: Inventory, team: number, home: boolean) {
    const u = this.ups[team - 1]
    if (!u) return false
    const now = this.host.session.time
    let changed = false
    const h = inv.effects.haste
    if (u.haste > 0 && (!h || h.a < u.haste - 1 || h.t - now < 60)) changed = addEffect(inv.effects, 'haste', u.haste - 1, 300, now) || changed
    if (u.heal > 0 && home && (inv.effects.regeneration?.t ?? 0) - now < 2.5) changed = addEffect(inv.effects, 'regeneration', 0, 4, now) || changed
    return changed
  }

  /** player `id` died (their browser says so; the void too) */
  died(id: string) {
    const m = this.members.get(id)
    if (!m || m.dead) return
    // waiting, or watching: straight back where they were (watching: flying again)
    if (this.phase !== 'playing' || !m.team || m.out) {
      const at = this.spawnFor(id)
      this.host.setSpawn(id, at)
      this.send(id, { k: m.out && this.phase !== 'waiting' && this.phase !== 'starting' ? 'spectate' : 'respawn', ...at })
      return
    }
    m.dead = true
    const hit = this.host.lastHit(id)
    this.host.clearHit(id)
    const killerId = hit && hit.id !== id && this.members.has(hit.id) ? hit.id : null
    const killer = killerId ? this.members.get(killerId)! : null
    const inv = this.host.inv(id)
    if (inv) {
      // the iron, gold, diamonds and jade they carried go to whoever killed them
      const kinv = killerId ? this.host.inv(killerId) : null
      if (kinv && killerId) {
        const got: string[] = []
        for (const c of CURRENCIES) {
          const n = inv.count(c)
          if (n > 0 && kinv.add(c, n) < n) got.push(`+${n} ${CURRENCY_NAME[c]}`)
        }
        if (got.length) {
          this.host.invChanged(killerId)
          this.send(killerId, { k: 'feed', text: got.join('  '), c: '#ffcc33' })
        }
      }
      inv.clear()
      inv.effects = {}
      this.host.invChanged(id)
    }
    // the bought sword is lost; a pickaxe or an axe goes down one step (never below wood once bought)
    m.gear.sword = 0
    if (m.gear.pickaxe > 1) m.gear.pickaxe--
    if (m.gear.axe > 1) m.gear.axe--
    const final = !this.beds[m.team - 1]
    if (killer) {
      killer.kills++
      if (final) killer.finals++
      this.send(killerId!, { k: 'sound', s: 'kill' })
    }
    const name = this.host.name(id)
    const p = this.host.player(id)
    const fell = !!p && p.y - EYE_HEIGHT < BW_Y - 6
    const how = killer ? (fell ? `was knocked into the void by ${hit!.name}` : `was killed by ${hit!.name}`) : fell ? 'fell into the void' : 'died'
    this.feed(`${name} ${how}${final ? '. FINAL KILL!' : ''}`, teamDef(m.team)?.css)
    // a funny send-off where they fell (the browsers near it draw it): a poof, or a final kill's confetti
    if (p && !fell) this.sendAll({ k: 'fx', f: final ? 'final' : 'poof', x: tenth(p.x), y: tenth(p.y - EYE_HEIGHT + 1), z: tenth(p.z), c: teamDef(m.team)?.css })
    this.host.setGhost(id, true)
    if (final) {
      m.out = true
      m.backAt = Date.now() + 3000
      this.send(id, { k: 'dead', left: -1, final: true })
    } else {
      m.backAt = Date.now() + RESPAWN_SECONDS * 1000
      this.send(id, { k: 'dead', left: RESPAWN_SECONDS, final: false })
    }
    this.checkTeams()
    this.sendStateAll()
  }

  /** a bed broken by player `id` at (x, y, z): false when it may not be (their own, or not a bed of the match) */
  breakBed(id: string, x: number, y: number, z: number) {
    const m = this.playing(id)
    const team = bwBedTeam(x, y, z, this.host.layout())
    if (!m || !team || !this.beds[team - 1]) return false
    if (team === m.team) {
      this.send(id, { k: 'title', t: '', s: "You can't break your own bed!", ms: 1600 })
      return false
    }
    m.beds++
    this.destroyBed(team, this.host.name(id), teamDef(m.team)?.css)
    return true
  }

  /** both halves of a team's bed go (as everyone sees it) */
  private removeBed(team: number) {
    const t = this.islandOf(team)
    if (!t) return
    const b = teamBed(t)
    if (this.host.world.getBlock(b.foot.x, b.y, b.foot.z) !== B.air) this.host.session.putBlock(b.foot.x, b.y, b.foot.z, B.air)
    if (this.host.world.getBlock(b.head.x, b.y, b.head.z) !== B.air) this.host.session.putBlock(b.head.x, b.y, b.head.z, B.air)
  }

  /** a team's bed is gone: its players come back no more (by: who broke it; none: the timer) */
  private destroyBed(team: number, by: string | null, byCss?: string) {
    const t = this.islandOf(team)
    if (!t || !this.beds[team - 1]) return
    this.beds[team - 1] = false
    this.removeBed(team)
    // feathers everywhere
    const bed = teamBed(t)
    this.sendAll({ k: 'fx', f: 'bed', x: (bed.foot.x + bed.head.x) / 2 + 0.5, y: bed.y + 0.6, z: (bed.foot.z + bed.head.z) / 2 + 0.5, c: t.css })
    for (const a of this.away.values()) if (a.m.team === team) a.m.out = true
    this.feed(by ? `${t.name} bed was destroyed by ${by}!` : `${t.name} bed broke!`, by ? byCss : t.css)
    this.sendTeam(team, { k: 'title', t: 'BED DESTROYED!', s: 'You will not come back if you die!', c: '#ff5a5a', ms: 3000 })
    this.sendAll({ k: 'sound', s: 'bed' })
    this.checkTeams()
    this.sendStateAll()
  }

  /** teams with nobody left are out; one team left (or none): the match is over */
  private checkTeams() {
    if (this.phase !== 'playing') return
    const left: number[] = []
    for (const t of this.teams) {
      const i = t.id - 1
      if (!this.used[i] || this.gone[i]) continue
      if (this.alive(t.id) > 0) {
        left.push(t.id)
        continue
      }
      this.gone[i] = true
      if (this.beds[i]) {
        this.beds[i] = false
        this.removeBed(t.id)
      }
      this.feed(`${t.name} team is out!`, t.css)
    }
    if (left.length <= 1) this.end(left[0] ?? 0)
  }

  private end(winner: number) {
    this.phase = 'ended'
    this.phaseEnds = Date.now() + END_SECONDS * 1000
    this.winner = winner
    const t = teamDef(winner)
    const s = t ? `${t.name} team wins!` : 'Nobody wins this time'
    for (const [id, m] of this.members) {
      const won = !!t && m.team === winner
      this.send(id, { k: 'title', t: won ? 'VICTORY!' : 'GAME OVER', s, c: won ? '#ffd23c' : '#ff5a5a', ms: 6000 })
      this.send(id, { k: 'sound', s: won ? 'win' : 'lose' })
    }
    if (t) {
      const names = [...this.members].filter(([, m]) => m.team === winner).map(([id]) => this.host.name(id))
      if (names.length) this.feed(`Winners: ${names.join(', ')}`, t.css)
    }
    // the best of the match
    let best: [string, Member] | null = null
    for (const e of this.members) if (e[1].kills > 0 && (!best || e[1].kills + e[1].finals > best[1].kills + best[1].finals)) best = e
    if (best) this.feed(`Top fighter: ${this.host.name(best[0])} (${best[1].kills} kills, ${best[1].finals} final)`)
    this.sendStateAll()
  }

  /** the clock ran out: the team with the most players left wins, then a standing bed, then the most kills */
  private timeUp() {
    let best = 0
    let bestScore = -1
    let tie = false
    for (const t of this.teams) {
      const i = t.id - 1
      if (!this.used[i] || this.gone[i]) continue
      let kills = 0
      for (const m of this.members.values()) if (m.team === t.id) kills += m.kills + m.finals
      const score = this.alive(t.id) * 100000 + (this.beds[i] ? 10000 : 0) + kills
      if (score > bestScore) {
        best = t.id
        bestScore = score
        tie = false
      } else if (score === bestScore) tie = true
    }
    this.feed("Time's up!", '#ffd23c')
    this.end(tie ? 0 : best)
  }

  /**
   * map `map` from the start, laid out for the match type's teams (the same one again: every edit gone);
   * everyone's browser makes it new
   */
  private changeMap(map: number) {
    const layout: BwLayout = this.mode.teams
    const changed = map !== this.host.map() || layout !== this.host.layout()
    this.host.setMap(map, layout)
    if (changed) this.sendAll({ k: 'map', map, layout })
  }

  /** the map made new, everyone back in the waiting room: the next match */
  private reset() {
    // the bots go (the next match fills its own empty seats)
    this.host.removeBots()
    this.fillAt = 0
    // the next map (the host's pick in a private room, else another at random): made new either way
    const p = this.priv
    this.changeMap(p && p.map >= 0 ? p.map : bwRandomMap(this.host.map()))
    this.host.session.sim.items.clear()
    // the team chests empty, the upgrades gone, nothing in the air
    for (const t of this.teams) {
      const c = teamChest(t)
      this.host.session.chests.remove(editKey(c.x, c.y, c.z))
    }
    for (const u of this.ups) Object.assign(u, newUpgrades())
    this.forgeJadeT.fill(0)
    this.flying.length = 0
    this.bridge.length = 0
    this.away.clear()
    this.phase = 'waiting'
    this.used.fill(false)
    this.beds.fill(false)
    this.gone.fill(false)
    this.winner = 0
    for (const [id, m] of this.members) {
      m.team = 0
      m.out = m.dead = false
      m.gear = newGear()
      m.kills = m.finals = m.beds = 0
      const inv = this.host.inv(id)
      if (inv) {
        inv.clear()
        inv.effects = {}
        this.host.invChanged(id)
      }
      const p = this.host.player(id)
      if (p) p.team = 0
      this.host.setGhost(id, false)
      this.host.setSpawn(id, WAIT_SPOT)
      this.send(id, { k: 'reset', ...WAIT_SPOT })
    }
    this.host.lock(false)
    this.checkStart()
    this.sendStateAll()
  }

  // ------------------------------------------------------------ the shop

  /** player `id` buys SHOP[index] (near their island's shop, with what it costs) */
  buy(id: string, index: number) {
    const e = SHOP[index]
    const m = this.members.get(id)
    const inv = this.host.inv(id)
    const p = this.host.player(id)
    if (!e || !m || !inv || !p) return
    const say = (ok: boolean, msg: string) => this.send(id, { k: 'buy', ok, msg })
    const t = this.islandOf(m.team)
    if (!this.playing(id) || !t) return say(false, 'The shop opens in a match')
    if (!nearShop(t, p.x, p.z)) return say(false, 'Go to your island\'s shop to buy')
    const why = shopRefusal(e, m.gear)
    if (why) return say(false, why)
    if (inv.count(e.cost) < e.price) return say(false, `Not enough ${CURRENCY_NAME[e.cost]}`)
    const item = shopItem(e, m.team)
    /** the slot holding one of `ids` (the tool being upgraded), else a free one; -1: none */
    const slotFor = (ids: readonly string[]) => {
      const i = inv.slots.findIndex(s => !!s && ids.includes(s.id))
      return i >= 0 ? i : inv.slots.indexOf(null)
    }
    if (e.kind === 'armor') {
      m.gear.armor = e.tier ?? 0
      this.wearArmor(inv, m.gear.armor)
    } else if (e.kind === 'sword' || e.kind === 'pickaxe' || e.kind === 'axe' || e.kind === 'shears') {
      const family = e.kind === 'sword' ? SWORDS : e.kind === 'pickaxe' ? PICKAXES.slice(1) : e.kind === 'axe' ? AXES.slice(1) : ['shears']
      const i = slotFor(family)
      if (i < 0) return say(false, 'Your inventory is full')
      inv.slots[i] = { id: item, count: 1 }
      if (e.kind === 'sword') m.gear.sword = e.tier ?? 0
      else if (e.kind === 'pickaxe') m.gear.pickaxe = e.tier ?? 0
      else if (e.kind === 'axe') m.gear.axe = e.tier ?? 0
      else m.gear.shears = true
    } else if (e.ench) {
      // (an enchanted one: a stack of its own)
      if (inv.slots.indexOf(null) < 0) return say(false, 'Your inventory is full')
      inv.addStack({ id: item, count: 1, ench: { ...e.ench } })
    } else {
      if (inv.room(item) < e.count) return say(false, 'Your inventory is full')
      inv.add(item, e.count)
    }
    inv.remove(e.cost, e.price)
    this.enchantFor(inv, m.team)
    inv.changed()
    this.host.invChanged(id)
    say(true, `Bought ${e.name}`)
    this.send(id, this.stateFor(id))
  }

  /** player `id` buys the next level of a team upgrade for everyone on their team (diamonds, at their shop) */
  buyUpgrade(id: string, uid: string) {
    const d = UPGRADES.find(u => u.id === uid)
    const m = this.members.get(id)
    const inv = this.host.inv(id)
    const p = this.host.player(id)
    if (!d || !m || !inv || !p) return
    const say = (ok: boolean, msg: string) => this.send(id, { k: 'buy', ok, msg })
    const t = this.islandOf(m.team)
    if (!this.playing(id) || !t) return say(false, 'The shop opens in a match')
    if (!nearShop(t, p.x, p.z)) return say(false, "Go to your island's shop to buy")
    const u = this.ups[m.team - 1]
    const price = upgradePrice(d, u)
    if (price < 0) return say(false, d.id === 'trap' ? 'Three traps are set already' : 'Fully upgraded')
    if (inv.count(UPGRADE_COST) < price) return say(false, `Not enough ${CURRENCY_NAME[UPGRADE_COST]}`)
    inv.remove(UPGRADE_COST, price)
    inv.changed()
    this.host.invChanged(id)
    u[d.id]++
    // on everyone on the team at once
    for (const [mid, mm] of this.members) {
      if (mm.team !== m.team || mm.out) continue
      const minv = this.host.inv(mid)
      if (!minv) continue
      if (this.enchantFor(minv, m.team) || this.teamEffects(minv, m.team, false)) {
        minv.changed()
        this.host.invChanged(mid)
      }
    }
    const level = d.id === 'trap' ? ` (${u.trap} set)` : d.prices.length > 1 ? ` ${roman(u[d.id])}` : ''
    say(true, `Bought ${d.name}${level}`)
    for (const [mid, mm] of this.members) {
      if (mm.team !== m.team) continue
      if (mid !== id) this.send(mid, { k: 'feed', text: `${this.host.name(id)} bought ${d.name}${level}`, c: t.css })
      this.send(mid, { k: 'sound', s: 'upgrade' })
    }
    this.sendStateAll()
  }

  /** may player `id` open the chest at (x, y, z)? A team's chest: its own players, or anyone once the team is out */
  mayOpenChest(id: string, x: number, y: number, z: number) {
    const team = bwChestTeam(x, y, z, this.host.layout())
    if (!team) return true
    const m = this.playing(id)
    if (!m) return false
    if (team === m.team || this.gone[team - 1]) return true
    this.send(id, { k: 'title', t: '', s: `That is ${teamDef(team)?.name ?? 'another'} team's chest`, ms: 1600 })
    return false
  }

  /** player `id` broke a block they (or anyone) put down: it goes into their inventory (nothing drops in BedWars) */
  broke(id: string, block: number) {
    if (!this.playing(id)) return
    const item = pickItemFor(block)
    const inv = this.host.inv(id)
    if (!item || !inv || inv.room(item) < 1) return
    inv.add(item, 1)
    inv.changed()
    this.host.invChanged(id)
  }

  /**
   * Player `id` picked up iron or gold: at their own generator, teammates standing by get as much
   * (the forge's share: nobody has to fight their own team for it)
   */
  pickedUp(id: string, item: string, count: number) {
    if (item !== 'iron_ingot' && item !== 'gold_ingot') return
    const m = this.playing(id)
    const t = m ? this.islandOf(m.team) : undefined
    const p = this.host.player(id)
    if (!m || !t || !p) return
    const g = teamGen(t)
    if (Math.abs(p.x - g.x) > 2.5 || Math.abs(p.z - g.z) > 2.5) return
    for (const [mid, mm] of this.members) {
      if (mid === id || mm.team !== m.team || !this.playing(mid)) continue
      const q = this.host.player(mid)
      const inv = this.host.inv(mid)
      if (!q || !inv || Math.abs(q.x - g.x) > 2.5 || Math.abs(q.z - g.z) > 2.5) continue
      const n = Math.min(count, inv.room(item))
      if (n <= 0) continue
      inv.add(item, n)
      inv.changed()
      this.host.invChanged(mid)
    }
  }

  // ------------------------------------------------------------ thrown things

  /**
   * Player `id` threw a BedWars item from (fx, fy, fz) along the unit (ux, uy, uz): true when it flew
   * (it is used up). A blast orb flies straight and bursts where it hits; a warp pearl arcs and its
   * thrower lands where it lands; a bridge egg lays the team's wool ahead, under the thrower's feet.
   */
  thrown(id: string, item: string, fx: number, fy: number, fz: number, ux: number, uy: number, uz: number) {
    const m = this.playing(id)
    const p = this.host.player(id)
    if (!m || !p) return false
    const now = Date.now()
    if (item === 'bridge_egg') return this.layBridge(m.team, p.x, p.y - EYE_HEIGHT, p.z, ux, uz, now)
    if (item === 'popup_tower') return this.raiseTower(id, m.team, p.x, p.y - EYE_HEIGHT, p.z, ux, uz, now)
    if (this.flying.length >= MAX_FLYING) return false
    const solid = (x: number, y: number, z: number) => SOLID[this.host.world.getBlock(x, y, z)] === 1
    if (item === 'blast_orb') {
      // straight on until a block or an enemy
      let x = fx
      let y = fy
      let z = fz
      let hit = false
      let d = 0
      for (; d < ORB_RANGE && !hit; d += 0.25) {
        x += ux * 0.25
        y += uy * 0.25
        z += uz * 0.25
        if (solid(Math.floor(x), Math.floor(y), Math.floor(z))) hit = true
        else
          for (const [oid, om] of this.members) {
            if (oid === id || om.team === m.team || !this.playing(oid)) continue
            const q = this.host.player(oid)
            const feet = q ? q.y - EYE_HEIGHT : 0
            if (q && Math.abs(q.x - x) < 0.5 && Math.abs(q.z - z) < 0.5 && y > feet - 0.1 && y < feet + 1.9) hit = true
          }
      }
      const t = d / ORB_SPEED
      this.host.broadcast('fireball', { fx, fy, fz, tx: x, ty: y, tz: z, t, big: true })
      if (hit) this.flying.push({ at: now + t * 1000, kind: 'blast', by: id, x, y, z })
      return true
    }
    if (item === 'warp_pearl') {
      const path = traceArrow(fx, fy, fz, ux, uy, uz, 0.62, solid, [], this.path)
      this.host.broadcast('splash', { fx, fy, fz, tx: path.x, ty: path.y, tz: path.z, t: path.t, color: '#a070ff' })
      if (path.hit !== 'block') return true
      // the cell it came down in, then up to the first two free cells
      const cx = Math.floor(path.x - ux * 0.3)
      const cz = Math.floor(path.z - uz * 0.3)
      let cy = Math.floor(path.y - uy * 0.3)
      for (let k = 0; k < 4 && (solid(cx, cy, cz) || solid(cx, cy + 1, cz)); k++) cy++
      this.flying.push({ at: now + path.t * 1000, kind: 'warp', by: id, x: cx + 0.5, y: cy, z: cz + 0.5 })
      return true
    }
    return false
  }

  /** a bridge of the team's wool from under the thrower's feet along (dx, dz), laid a few blocks at a time */
  private layBridge(team: number, px: number, feet: number, pz: number, dx: number, dz: number, now: number) {
    const h = Math.hypot(dx, dz)
    const id = WOOL[team - 1]
    // (straight up or down: no way to go)
    if (h < 0.3 || !id || this.bridge.length >= MAX_BRIDGE - BRIDGE_LENGTH * 2) return false
    dx /= h
    dz /= h
    const y = Math.floor(feet + 0.01) - 1
    let lx = Math.floor(px)
    let lz = Math.floor(pz)
    for (let s = 1; s <= BRIDGE_LENGTH; s += 0.5) {
      const x = Math.floor(px + dx * s)
      const z = Math.floor(pz + dz * s)
      if (x === lx && z === lz) continue
      const at = now + (s / BRIDGE_SPEED) * 1000
      // a corner block where it steps sideways and forwards at once: no gaps to fall through
      if (x !== lx && z !== lz) this.bridge.push({ at, x, y, z: lz, id })
      this.bridge.push({ at, x, y, z, id })
      lx = x
      lz = z
    }
    this.bridge.sort(byTime)
    const t = BRIDGE_LENGTH / BRIDGE_SPEED
    this.host.broadcast('splash', { fx: px, fy: feet + 1, fz: pz, tx: px + dx * BRIDGE_LENGTH, ty: y + 1, tz: pz + dz * BRIDGE_LENGTH, t, color: teamDef(team)?.css ?? '#ffffff' })
    return true
  }

  /**
   * A pop-up tower round the thrower (TOWER_CELLS): the team's wool goes up from their feet a few blocks a
   * moment, with a ladder up the middle on the wall they face. They are put in the middle of their cell
   * first, so the walls go up round them, not into them.
   */
  private raiseTower(id: string, team: number, px: number, feet: number, pz: number, dx: number, dz: number, now: number) {
    const wool = WOOL[team - 1]
    if (!wool || this.bridge.length > MAX_BRIDGE - TOWER_CELLS.length) return false
    const cx = Math.floor(px)
    const cz = Math.floor(pz)
    const y0 = Math.floor(feet + 0.01)
    // the side the ladder hangs on: the one they face (0 n, 1 e, 2 s, 3 w, as FACING_DIR)
    const f = Math.abs(dx) > Math.abs(dz) ? (dx > 0 ? 1 : 3) : dz > 0 ? 2 : 0
    const ladder = B.ladder_n + f
    for (let i = 0; i < TOWER_CELLS.length; i++) {
      const c = TOWER_CELLS[i]
      this.bridge.push({ at: now + (i / TOWER_SPEED) * 1000, x: cx + c.dx, y: y0 + c.dy, z: cz + c.dz, id: c.ladder ? ladder : wool })
    }
    this.bridge.sort(byTime)
    this.send(id, { k: 'warp', x: cx + 0.5, y: y0, z: cz + 0.5 })
    const p = this.host.player(id)
    if (p) {
      p.x = cx + 0.5
      p.z = cz + 0.5
    }
    this.soundNear(cx, cz, 'build', FUSE_HEARD)
    return true
  }

  // ------------------------------------------------------------ TNT

  /** player `id` put a block down at (x, y, z): TNT is lit */
  placed(id: string, x: number, y: number, z: number, block: number) {
    if (block !== B.tnt || !this.playing(id)) return
    this.light(x, y, z, id, TNT_FUSE)
  }

  /** TNT at (x, y, z) burns for `seconds` (lit already: sooner, if this is sooner) */
  private light(x: number, y: number, z: number, by: string, seconds: number) {
    const at = Date.now() + seconds * 1000
    for (const f of this.flying)
      if (f.kind === 'tnt' && f.x === x && f.y === y && f.z === z) {
        // (picked up and put back down: the fuse starts again; reached by a blast: it only gets shorter)
        f.at = seconds === TNT_FUSE ? at : Math.min(f.at, at)
        if (seconds === TNT_FUSE) f.by = by
        return
      }
    if (this.flying.length >= MAX_FLYING) return
    this.flying.push({ at, kind: 'tnt', by, x, y, z })
    if (seconds === TNT_FUSE) this.soundNear(x, z, 'fuse', FUSE_HEARD)
  }

  /** a sound for everyone within `reach` blocks (across) of (x, z) */
  private soundNear(x: number, z: number, s: 'fuse' | 'build' | 'boom', reach: number) {
    for (const [id] of this.members) {
      const q = this.host.player(id)
      if (q && Math.abs(q.x - x) < reach && Math.abs(q.z - z) < reach) this.send(id, { k: 'sound', s })
    }
  }

  /** what is due of the thrown things: orbs burst, pearls land, bridge blocks are laid */
  private thrownTick(now: number) {
    const layout = this.host.layout()
    let n = 0
    while (n < this.bridge.length && this.bridge[n].at <= now) {
      const b = this.bridge[n++]
      if (bwMayPlace(b.x, b.y, b.z, layout) && this.host.world.getBlock(b.x, b.y, b.z) === B.air) this.host.session.putBlock(b.x, b.y, b.z, b.id)
    }
    if (n) this.bridge.splice(0, n)
    for (let i = this.flying.length - 1; i >= 0; i--) {
      const f = this.flying[i]
      if (f.at > now) continue
      this.flying.splice(i, 1)
      if (f.kind === 'blast') this.burst(f.x, f.y, f.z, f.by, BLAST_BREAK, BLAST_HURT, BLAST_DAMAGE)
      else if (f.kind === 'tnt') {
        // (picked up in time: put out)
        if (this.host.world.getBlock(f.x, f.y, f.z) !== B.tnt) continue
        this.host.session.putBlock(f.x, f.y, f.z, B.air)
        const x = f.x + 0.5
        const y = f.y + 0.5
        const z = f.z + 0.5
        this.host.broadcast('fireball', { fx: x, fy: y, fz: z, tx: x, ty: y, tz: z, t: 0.05, big: true })
        this.burst(x, y, z, f.by, TNT_BREAK, TNT_HURT, TNT_DAMAGE)
      } else if (this.playing(f.by)) {
        this.send(f.by, { k: 'warp', x: f.x, y: f.y, z: f.z })
        this.send(f.by, { k: 'sound', s: 'warp' })
        const p = this.host.player(f.by)
        if (p) {
          p.x = f.x
          p.y = f.y + EYE_HEIGHT
          p.z = f.z
        }
      }
    }
  }

  /**
   * A blast orb or TNT bursts at (x, y, z): the blocks players put down within `breaks` break (not glass,
   * obsidian or beds; TNT there is lit instead); players within `hurts` are hurt (`damage` at the middle) and thrown
   */
  private burst(x: number, y: number, z: number, by: string, breaks: number, hurts: number, damage: number) {
    const r = Math.ceil(breaks)
    const bx = Math.floor(x)
    const by0 = Math.floor(y)
    const bz = Math.floor(z)
    const map = this.host.map()
    const layout = this.host.layout()
    for (let dy = -r; dy <= r; dy++)
      for (let dz = -r; dz <= r; dz++)
        for (let dx = -r; dx <= r; dx++) {
          if (dx * dx + dy * dy + dz * dz > breaks * breaks) continue
          const cx = bx + dx
          const cy = by0 + dy
          const cz = bz + dz
          const id = this.host.world.getBlock(cx, cy, cz)
          if (id === B.tnt) this.light(cx, cy, cz, by, TNT_CHAIN)
          else if (id !== B.air && !bwBlastProof(id) && bwPlaced(cx, cy, cz, map, layout)) this.host.session.putBlock(cx, cy, cz, B.air)
        }
    for (const [id] of this.members) {
      if (!this.playing(id)) continue
      const q = this.host.player(id)
      if (!q) continue
      const d = Math.hypot(q.x - x, q.y - EYE_HEIGHT + 0.9 - y, q.z - z)
      if (d >= hurts) continue
      const near = 1 - d / hurts
      const amount = Math.round(damage * near * (id === by ? 0.25 : 1))
      // (a push of 2 or more lifts higher in the browser: the fireball jump; the knockback stick's is 1.9)
      this.host.blast(id, amount, x, z, 2 + 1.4 * near, by)
    }
    this.soundNear(x, z, 'boom', 40)
  }

  // ------------------------------------------------------------ every tick

  tick(dt: number) {
    const now = Date.now()
    // (a private room's bots come only with its host's Start)
    if (BOTS_ON && !this.priv && (this.phase === 'waiting' || this.phase === 'starting')) this.fillSeats(now)
    if (this.phase === 'starting') {
      const left = Math.ceil((this.phaseEnds - now) / 1000)
      if (left !== this.lastSecond && left <= 5 && left > 0) {
        this.lastSecond = left
        this.sendAll({ k: 'title', t: String(left), s: 'The match is starting', ms: 950 })
        this.sendAll({ k: 'sound', s: 'tick' })
      }
      if (now >= this.phaseEnds) this.start()
    } else if (this.phase === 'playing') {
      this.generators(dt)
      this.thrownTick(now)
      this.comeBack(now)
      this.awayRunsOut(now)
      this.events(now)
      this.lostInVoid()
      if ((this.trapTimer += dt) >= TRAP_EVERY) {
        this.trapTimer = 0
        this.traps()
      }
      if ((this.repairTimer += dt) >= REPAIR_EVERY) {
        this.repairTimer = 0
        this.repair()
      }
    } else if (this.phase === 'ended' && now >= this.phaseEnds) {
      // everyone back to the lobby (their browsers leave this room); whoever stays waits for the next match.
      // A private room keeps its players: they wait for the host to start the next one
      if (!this.priv) this.sendAll({ k: 'lobby' })
      this.reset()
    }
    if ((this.stateTimer += dt) >= STATE_EVERY && (this.phase !== 'waiting' || this.fillAt)) this.sendStateAll()
  }

  /**
   * Bots in the empty seats: BOT_WAIT seconds after the first player came in, less the full room's
   * countdown (the match starts on time). Nobody but bots left: they go, and the match waits again.
   */
  private fillSeats(now: number) {
    const people = this.people()
    if (people === 0) {
      if (this.members.size) this.host.removeBots()
      this.fillAt = 0
      if (this.phase === 'starting') this.phase = 'waiting'
      return
    }
    if (!this.fillAt) {
      this.fillAt = now + (BOT_WAIT - START_FULL_SECONDS) * 1000
      this.sendStateAll()
    }
    const empty = this.mode.seats - this.members.size
    if (empty <= 0) return
    if (now >= this.fillAt) {
      // (each comes in through join: the room full, the countdown starts)
      this.host.addBots(empty)
      this.feed(empty === 1 ? 'A bot joined to fill the empty seat' : `${empty} bots joined to fill the empty seats`)
      this.sendStateAll()
    } else if (this.phase === 'starting') {
      // (a player left before the bots' time: the match waits for them again)
      this.phase = 'waiting'
      this.sendStateAll()
    }
  }

  /** the dead whose wait is over: back on their island, or (out) watching from over the middle */
  private comeBack(now: number) {
    for (const [id, m] of this.members) {
      if (!m.dead || now < m.backAt) continue
      if (m.out) {
        m.dead = false
        this.host.setSpawn(id, SPECTATE_SPOT)
        this.send(id, { k: 'spectate', ...SPECTATE_SPOT })
      } else this.spawn(id, 'respawn')
    }
  }

  /** dropped players who did not come back in time: their place goes (their team may be out now) */
  private awayRunsOut(now: number) {
    let gone = false
    for (const [key, a] of this.away)
      if (now >= a.until) {
        this.away.delete(key)
        gone = true
      }
    if (gone) {
      this.checkTeams()
      this.sendStateAll()
    }
  }

  /** a player far below the islands whose browser never said they died: dead all the same */
  private lostInVoid() {
    for (const [id, m] of this.members) {
      if (m.dead || m.out || !m.team) continue
      const p = this.host.player(id)
      if (p && p.y - EYE_HEIGHT < VOID_Y - 20) this.died(id)
    }
  }

  /** what the generators make: iron and gold on the playing islands, diamonds and jade for anyone */
  private generators(dt: number) {
    dt *= GEN_RATE
    for (const t of this.teams) {
      const i = t.id - 1
      if (!this.used[i] || this.gone[i]) continue
      const at = teamGen(t)
      // (the island forge makes them faster; from level 3 jade too)
      const forge = this.ups[i].forge
      const rate = FORGE_RATE[Math.min(forge, FORGE_RATE.length - 1)]
      if ((this.ironT[i] += dt * rate) >= IRON_EVERY) {
        this.ironT[i] -= IRON_EVERY
        this.pile(at, 'iron_ingot', IRON_MAX)
      }
      if ((this.goldT[i] += dt * rate) >= GOLD_EVERY) {
        this.goldT[i] -= GOLD_EVERY
        this.pile(at, 'gold_ingot', GOLD_MAX)
      }
      if (forge >= 3 && (this.forgeJadeT[i] += dt) >= FORGE_JADE_EVERY) {
        this.forgeJadeT[i] = 0
        this.pile(at, 'jade', JADE_MAX)
      }
    }
    const dEvery = this.diamondEvery()
    bwDiamondGens(this.host.layout()).forEach((g, i) => {
      if ((this.diamondT[i] += dt) >= dEvery) {
        this.diamondT[i] = 0
        this.pile(g, 'diamond', DIAMOND_MAX)
      }
    })
    const jEvery = this.jadeEvery()
    JADE_GENS.forEach((g, i) => {
      if ((this.jadeT[i] += dt) >= jEvery) {
        this.jadeT[i] = 0
        this.pile(g, 'jade', JADE_MAX)
      }
    })
  }

  /**
   * One more `item` on the generator at `at`: the pile already lying there grows (one dropped item, its
   * count going up, up to `max`), else a new one drops. A pile never despawns while its generator runs.
   */
  private pile(at: Spot, item: string, max: number) {
    const sim = this.host.session.sim
    for (const it of sim.items.values()) {
      if (it.item !== item || Math.abs(it.x - at.x) > 0.9 || Math.abs(it.z - at.z) > 0.9 || Math.abs(it.y - at.y) > 1.5) continue
      if (it.count < max) it.count++
      it.bornAt = sim.time
      return
    }
    sim.spawnItems(at.x, at.y + 0.4, at.z, [{ id: item, count: 1 }], 0)
  }

  /** the timed events: faster generators, the beds breaking, the end */
  private events(now: number) {
    const t = (now - this.startedAt) / 1000
    while (this.phase === 'playing' && this.eventsDone < BW_EVENTS.length && t >= BW_EVENTS[this.eventsDone].at) {
      const e = BW_EVENTS[this.eventsDone++]
      if (e.id === 'diamond2' || e.id === 'diamond3') {
        this.diamondLevel++
        this.feed(`Diamond generators are now level ${this.diamondLevel + 1}`, '#5ee8e8')
      } else if (e.id === 'jade2') {
        this.jadeLevel++
        this.feed('Jade generators are now level 2', '#4cd964')
      } else if (e.id === 'beds') {
        this.sendAll({ k: 'title', t: 'BEDS BREAK!', s: 'Every death is final now', c: '#ff5a5a', ms: 3000 })
        for (const team of this.teams) if (this.beds[team.id - 1]) this.destroyBed(team.id, null)
      } else if (e.id === 'end') this.timeUp()
      this.sendStateAll()
    }
  }

  /**
   * Worn armour, swords and tools never break in BedWars: their wear is taken off now and then; the
   * team's upgrades go on whatever is new (a sword from a chest), and its effects are topped up
   */
  private repair() {
    for (const [id, m] of this.members) {
      const inv = this.host.inv(id)
      if (!inv) continue
      let fixed = false
      for (const list of [inv.slots, inv.equip])
        for (const s of list)
          if (s?.damage) {
            delete s.damage
            fixed = true
          }
      if (this.playing(id)) {
        const t = this.islandOf(m.team)
        const p = this.host.player(id)
        const home = !!t && !!p && Math.abs(p.x - t.cx) <= HOME_REACH && Math.abs(p.z - t.cz) <= HOME_REACH && p.y - EYE_HEIGHT > BW_Y - 4
        if (this.enchantFor(inv, m.team)) fixed = true
        if (this.teamEffects(inv, m.team, home)) fixed = true
      }
      if (fixed) {
        inv.changed()
        this.host.invChanged(id)
      }
    }
  }

  /** an alarm trap goes off at the first enemy on its team's island: they are slowed and the team is warned */
  private traps() {
    for (const t of this.teams) {
      const i = t.id - 1
      const u = this.ups[i]
      if (!u.trap || !this.used[i] || this.gone[i]) continue
      for (const [id, m] of this.members) {
        if (m.team === t.id || !this.playing(id)) continue
        const p = this.host.player(id)
        if (!p || Math.abs(p.x - t.cx) > HOME_REACH || Math.abs(p.z - t.cz) > HOME_REACH) continue
        const feet = p.y - EYE_HEIGHT
        if (feet < BW_Y - 4 || feet > BW_Y + 14) continue
        u.trap--
        const inv = this.host.inv(id)
        if (inv) {
          const now = this.host.session.time
          addEffect(inv.effects, 'slowness', 1, 8, now)
          addEffect(inv.effects, 'darkness', 0, 4, now)
          inv.changed()
          this.host.invChanged(id)
        }
        const name = this.host.name(id)
        this.sendTeam(t.id, { k: 'title', t: 'ALARM!', s: `${name} is on your island!`, c: '#ff5a5a', ms: 2600 })
        this.sendTeam(t.id, { k: 'sound', s: 'alarm' })
        this.send(id, { k: 'title', t: 'TRAPPED!', s: `You set off ${t.name} team's alarm`, c: t.css, ms: 2000 })
        this.send(id, { k: 'sound', s: 'alarm' })
        this.sendStateAll()
        break
      }
    }
  }
}

/** give stack `s` enchantment `e` at level `lv` unless it has it as high already (true: changed) */
const enchUp = (s: ItemStack, e: string, lv: number) => {
  if ((s.ench?.[e] ?? 0) >= lv) return false
  s.ench = { ...s.ench, [e]: lv }
  return true
}
const roman = (n: number) => ['', 'I', 'II', 'III', 'IV', 'V'][n] ?? String(n)
