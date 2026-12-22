/**
 * Bots (the user, 2026-12-20): a match that is not full BOT_WAIT_SECONDS after its first player came in
 * gets bots in the empty seats (rooms/bedwars.ts asks the room for them). A bot is a player without a
 * browser: the room keeps its room state, inventory and seat like anyone's, and the match treats it as
 * any player (teams, kits, the shop, deaths, kills, what it carried going to its killer). What a browser
 * does for a player is done here, on the server: it walks, falls and is knocked back (a box against the
 * map's blocks), keeps its own health, and plays:
 *  - a defender covers its bed in wool, then guards it;
 *  - a rusher gathers iron, buys wool, bridges to the middle and on to an enemy island along its lane,
 *    digs through the cover and breaks the bed, then goes for the next one, then hunts who is left;
 *  - alone on a team (Solo): covers its bed, then rushes;
 *  - anyone fights an enemy who comes close (a defender: near its bed), or who hit it.
 * The shop, block edits and blows go through the match and the session with the same checks as a
 * player's. Cheap: a few dozen block lookups per bot per tick, a decision every half second, nothing
 * allocated per tick.
 */
import { REPLACEABLE, SOLID, breakSeconds, isBed } from '../sim/blocks.ts'
import { ACT_HURT, ACT_MINE, ACT_SPRINT, EYE_HEIGHT } from '../sim/constants.ts'
import { BLOCK_DATA } from '../sim/content/index.ts'
import type Inventory from '../sim/inventory.ts'
import type { SimPlayer } from '../sim/drops.ts'
import type { GameSession } from '../sim/session.ts'
import { B } from '../sim/blocks.ts'
import { BW_Y, HOME_REACH, SHOP, TEAM_LOOKS, VOID_Y, bwMayPlace, bwTeams, islandCell, nearShop, teamAt, teamBed, teamGen, type BwLayout, type TeamDef } from '../sim/bedwars.ts'
import type { PlayerState } from './schema/WorldState.ts'
import type { BedWarsMatch } from './bedwars.ts'

/** what the bots need of the room */
export type BotHost = {
  world: { getBlock(x: number, y: number, z: number): number }
  session: GameSession
  match: BedWarsMatch
  player(id: string): PlayerState | undefined
  inv(id: string): Inventory | null
  /** the bot's health ran out, or it fell into the void */
  died(id: string): void
}

// how a bot moves (blocks, seconds): as a player walks, runs, jumps and falls
const WALK = 4.3
const RUN = 5.6
const GRAVITY = 28
const JUMP = 8.6
/** at most this fast down (blocks / s): never more than the box's height in a half tick, so no block is passed through */
const FALL_MOST = 33
const HALF = 0.3
const TALL = 1.8
/** a decision this often (s), a little apart for each bot */
const THINK = 0.45
/** between blocks laid (s): a bridge goes out at about two blocks a second */
const PLACE_GAP = 0.32
/** between blows at least (s: a sword's full charge), and a little more at random */
const SWING_GAP = 0.62
/** a blow reaches this far across (blocks) */
const HIT_REACH = 3
/** health, and one more point this often (s), as a player's in a match */
const MAX_HP = 20
const HEAL_EVERY = 2.5
/** a rusher sets off with this much wool (to the middle and on to an island is about 44), or after gathering this long (s) */
const RUSH_WOOL = 48
const GATHER_MOST = 25
/** a defender keeps this much wool */
const GUARD_WOOL = 16
/** the rushers' lane: this far right of their island's middle line (clear of the middle hall's pillars) */
const LANE = 2
/**
 * how far out from the island's middle (blocks, towards the middle of the map) a lane lands on the middle
 * island; eight islands: there the lane is on the side nearer the map's axis (the shorter bridge), it lands
 * by a corner of the middle's road, and the way to another corner goes round the road (never through the hall)
 */
const LAND_4 = 37
const LAND_8 = 28
/** eight islands: the middle road's corners are this far from the middle along x and z */
const RING_8 = 11
/** digging a block that takes longer than this (s): not worth it (obsidian) */
const DIG_MOST = 5

// what a bot is doing
const IDLE = 0
const GATHER = 1
const FORTIFY = 2
const GUARD = 3
const RUSH = 4
const BED = 5
const HUNT = 6
const FIGHT = 7
const HOME = 8
// its part on its team
const DEFENDER = 0
const RUSHER = 1
const SOLO = 2
// how a step went (go)
const MOVING = 0
const ARRIVED = 1
const WAIT = 2
const EDGE = 3
const BLOCKED = 4
const DIG = 5
const NO_WOOL = 6

/** bots' names (shown as "Bot Pebble"): made up, none a real player's */
const NAMES = ['Pebble', 'Rusty', 'Mango', 'Comet', 'Biscuit', 'Nova', 'Twig', 'Ziggy', 'Maple', 'Sprocket', 'Pickle', 'Echo', 'Waffle', 'Blip', 'Juniper', 'Dash', 'Clover', 'Fizz', 'Gizmo', 'Hazel']

const shopIndex = (name: string) => SHOP.findIndex(e => e.name === name)
const BUY_WOOL = shopIndex('Wool')
const BUY_STONE_SWORD = shopIndex('Stone Sword')
const BUY_IRON_SWORD = shopIndex('Iron Sword')
const BUY_COPPER = shopIndex('Copper Armour')
const BUY_IRON_ARMOR = shopIndex('Iron Armour')

/** per team (index id - 1): its wool (item and block) */
const WOOL_ITEM = TEAM_LOOKS.map(t => `${t.dye}_wool`)
const WOOL_BLOCK = TEAM_LOOKS.map(t => BLOCK_DATA.find(b => b?.name === `${t.dye}_wool`)?.id ?? B.air)
/**
 * a layout's homes, per team (index id - 1): its bed's halves (foot x, z, head x, z), where its defender
 * stands (behind the bed, the middle in front), and the blocks that cover the bed, tops first
 */
type Homes = { beds: readonly number[][]; guard: readonly { x: number; z: number }[]; cover: readonly number[][] }
const homes = (layout: BwLayout): Homes => {
  const teams = bwTeams(layout)
  const beds = teams.map(t => {
    const b = teamBed(t)
    return [b.foot.x, b.foot.z, b.head.x, b.head.z]
  })
  return { beds, guard: teams.map(t => islandCell(t, 0, 1)), cover: beds.map(bed => coverOf(bed)) }
}
const coverOf = (bed: readonly number[]) => {
  const [fx, fz, hx, hz] = bed
  const cells: number[] = [fx, BW_Y + 2, fz, hx, BW_Y + 2, hz]
  for (const [x, z] of [[fx, fz], [hx, hz]])
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const cx = x + dx
      const cz = z + dz
      if ((cx === fx && cz === fz) || (cx === hx && cz === hz)) continue
      cells.push(cx, BW_Y + 1, cz)
    }
  return cells
}
const HOMES_4 = homes(4)
const HOMES_8 = homes(8)
/** team `t`'s lane: blocks right of its island's middle line (eight islands: the side nearer the map's axis) */
const laneOf = (t: TeamDef, layout: BwLayout) => (layout === 8 && t.rx * t.cx + t.rz * t.cz > 0 ? -LANE : LANE)

/**
 * The way a bot looks, as players send it: a bot turns as a camera does (yaw 0 looks along -z, it goes
 * (-sin, -cos) of its yaw), players send atan2(x, z) of the way they look (client network/index.ts,
 * sim/drops.ts SimPlayer.ry). Sent as the yaw itself, every bot was drawn turned half round: walking
 * backwards (the user, 2026-12-20). Within -π..π as the players' is (the browser eases between them)
 */
const lookYaw = (yaw: number) => Math.atan2(-Math.sin(yaw), -Math.cos(yaw))

type Bot = {
  id: string
  name: string
  /** feet */
  x: number
  y: number
  z: number
  /** falling speed; a blow's push across (decays) */
  vy: number
  kx: number
  kz: number
  /** the walk this tick (blocks / s) */
  wantX: number
  wantZ: number
  ground: boolean
  /** the turn, as a camera's (lookYaw: as players send it) */
  yaw: number
  pitch: number
  hp: number
  dead: boolean
  team: number
  role: number
  goal: number
  /** the goal to go back to after a fight */
  resume: number
  /** the enemy team rushed, and the way there (x, z pairs) and how far along */
  target: number
  route: number[]
  routeAt: number
  /** the enemy fought or hunted, and how long one who hit it is fought back (s) */
  foe: string | null
  foeT: number
  /** an enemy out of reach (across the void): left alone for a while (s) */
  ignore: string | null
  ignoreT: number
  fortified: boolean
  gatherT: number
  // timers (s)
  thinkIn: number
  swingIn: number
  placeIn: number
  healIn: number
  hurtT: number
  /** digging (x, y, z), how long still (-1: not), a bed */
  mineX: number
  mineY: number
  mineZ: number
  mineLeft: number
  mineBed: boolean
  /** stepping aside after being stuck: how long still, and to where */
  side: number
  sideX: number
  sideZ: number
  /** tried to move since the last decision, where it was then, and decisions in a row without getting anywhere */
  tried: boolean
  lastX: number
  lastZ: number
  stuck: number
  running: boolean
  /** arm swings (others' animation) */
  swing: number
  /** the bot as the session sees a player (filled before each blow, dig or pickup) */
  sim: SimPlayer
}

const newBot = (id: string, name: string): Bot => ({
  id,
  name,
  x: 0,
  y: 0,
  z: 0,
  vy: 0,
  kx: 0,
  kz: 0,
  wantX: 0,
  wantZ: 0,
  ground: false,
  yaw: 0,
  pitch: 0,
  hp: MAX_HP,
  dead: false,
  team: 0,
  role: RUSHER,
  goal: IDLE,
  resume: IDLE,
  target: 0,
  route: [],
  routeAt: 0,
  foe: null,
  foeT: 0,
  ignore: null,
  ignoreT: 0,
  fortified: false,
  gatherT: 0,
  thinkIn: Math.random() * THINK,
  swingIn: 0,
  placeIn: 0,
  healIn: HEAL_EVERY,
  hurtT: 0,
  mineX: 0,
  mineY: 0,
  mineZ: 0,
  mineLeft: -1,
  mineBed: false,
  side: 0,
  sideX: 0,
  sideZ: 0,
  tried: false,
  lastX: 0,
  lastZ: 0,
  stuck: 0,
  running: false,
  swing: 0,
  sim: { id, x: 0, y: 0, z: 0, dead: false }
})

export class BotCrew {
  constructor(private host: BotHost) {}

  private bots = new Map<string, Bot>()
  private serial = 0
  /** reused lists (no allocation per decision) */
  private foeIds: string[] = []
  private mateIds: string[] = []

  has(id: string) {
    return this.bots.has(id)
  }
  get size() {
    return this.bots.size
  }
  /** the bots' ids (a copy: the caller may remove them) */
  list() {
    return [...this.bots.keys()]
  }

  /** a new bot's id and name (no two bots in the room share a name) */
  next(): { id: string; name: string } {
    const used = new Set([...this.bots.values()].map(b => b.name))
    const free = NAMES.filter(n => !used.has(`Bot ${n}`))
    const n = free.length ? free[Math.floor(Math.random() * free.length)] : String(this.serial + 1)
    return { id: `bot_${++this.serial}`, name: `Bot ${n}` }
  }
  add(id: string, name: string) {
    this.bots.set(id, newBot(id, name))
  }
  remove(id: string) {
    this.bots.delete(id)
  }

  /** the room put the bot at (x, y, z) (feet): the waiting room, its island, or over the middle; whole again */
  placeAt(id: string, at: { x: number; y: number; z: number }) {
    const b = this.bots.get(id)
    if (!b) return
    // (in the waiting room, or watching: a little apart from the others)
    const apart = this.host.match.inPlay(id) ? 0 : 2
    b.x = b.lastX = at.x + (Math.random() - 0.5) * 2 * apart
    b.y = at.y
    b.z = b.lastZ = at.z + (Math.random() - 0.5) * 2 * apart
    b.vy = b.kx = b.kz = b.wantX = b.wantZ = 0
    b.ground = false
    b.hp = MAX_HP
    b.dead = false
    b.goal = b.resume = IDLE
    b.route.length = 0
    b.foe = null
    b.foeT = 0
    b.mineLeft = -1
    b.side = 0
    b.stuck = 0
    b.gatherT = 0
    b.thinkIn = 0.3 + Math.random() * THINK
    const t = this.isle(this.host.match.teamOf(id))
    b.yaw = t ? Math.atan2(-t.fx, -t.fz) : Math.random() * Math.PI * 2
    const p = this.host.player(id)
    if (p) {
      p.dead = false
      p.x = b.x
      p.y = b.y + EYE_HEIGHT
      p.z = b.z
      p.ry = lookYaw(b.yaw)
    }
  }

  /** a blow, an arrow or a blast hurt the bot from (x, z) (after armour): pushed away, and its health goes down */
  hurt(id: string, amount: number, fromX: number, fromZ: number, knock = 1) {
    const b = this.bots.get(id)
    if (!b || b.dead) return
    const dx = b.x - fromX
    const dz = b.z - fromZ
    const d = Math.hypot(dx, dz)
    if (d > 0.01) {
      b.kx = (dx / d) * 6 * knock
      b.kz = (dz / d) * 6 * knock
    }
    if (b.ground) {
      b.vy = 5.5
      b.ground = false
    }
    if (amount <= 0) return
    b.hp -= amount
    b.hurtT = 0.4
    b.healIn = HEAL_EVERY * 2
    b.mineLeft = -1
    if (b.hp <= 0) this.kill(b)
  }

  /** player `by` hit the bot: it fights back for a while */
  struck(id: string, by: string) {
    const b = this.bots.get(id)
    if (!b || by === id) return
    b.foe = by
    b.foeT = 6
  }

  private kill(b: Bot) {
    b.dead = true
    b.hp = 0
    b.mineLeft = -1
    this.host.died(b.id)
  }

  // ------------------------------------------------------------ every tick

  tick(dt: number) {
    const m = this.host.match
    const playing = m.phase === 'playing'
    for (const b of this.bots.values()) {
      const p = this.host.player(b.id)
      if (!p) continue
      if (!playing || b.dead || !m.inPlay(b.id)) {
        if (p.act !== 0) p.act = 0
        continue
      }
      if (b.team !== m.teamOf(b.id)) this.joinTeam(b)
      this.live(b, p, dt)
    }
  }

  /** the bot's team for this match: its part on it (one defender on a team of two or more, the rest rush) */
  private joinTeam(b: Bot) {
    const m = this.host.match
    b.team = m.teamOf(b.id)
    b.fortified = false
    const mates = m.mates(b.team, this.mateIds)
    let before = 0
    for (const id of mates) {
      if (id === b.id) break
      if (this.bots.has(id)) before++
    }
    b.role = mates.length <= 1 ? SOLO : before === 0 ? DEFENDER : RUSHER
  }

  private live(b: Bot, p: PlayerState, dt: number) {
    b.thinkIn -= dt
    b.swingIn -= dt
    b.placeIn -= dt
    b.foeT -= dt
    b.ignoreT -= dt
    b.hurtT -= dt
    if (b.goal === GATHER) b.gatherT += dt
    if ((b.healIn -= dt) <= 0) {
      b.healIn = HEAL_EVERY
      if (b.hp < MAX_HP) b.hp++
    }
    if (b.thinkIn <= 0) {
      b.thinkIn = THINK + Math.random() * 0.15
      this.think(b)
    }
    this.act(b, dt)
    this.physics(b, dt)
    if (b.y < VOID_Y) {
      this.kill(b)
      return
    }
    // what everyone sees
    p.x = b.x
    p.y = b.y + EYE_HEIGHT
    p.z = b.z
    p.ry = lookYaw(b.yaw)
    p.rx = b.pitch
    let f = 0
    if (b.hurtT > 0) f |= ACT_HURT
    if (b.mineLeft >= 0) f |= ACT_MINE
    if (b.running) f |= ACT_SPRINT
    if (p.act !== f) p.act = f
    const sw = b.swing & 255
    if (p.swing !== sw) p.swing = sw
    const held = this.host.inv(b.id)?.held?.id ?? ''
    if (p.held !== held) p.held = held
  }

  // ------------------------------------------------------------ deciding

  private think(b: Bot) {
    const m = this.host.match
    const t = this.isle(b.team)
    const inv = this.host.inv(b.id)
    if (!t || !inv) return
    const wool = inv.count(WOOL_ITEM[b.team - 1])
    // getting nowhere: a hop and a step aside; long stuck: think again from scratch
    const moved = Math.hypot(b.x - b.lastX, b.z - b.lastZ)
    b.lastX = b.x
    b.lastZ = b.z
    b.stuck = b.tried && moved < 0.2 && b.mineLeft < 0 ? b.stuck + 1 : 0
    b.tried = false
    if (b.stuck >= 3 && b.side <= 0) this.stepAside(b)
    if (b.stuck >= 12) {
      b.stuck = 0
      b.goal = b.goal === RUSH || b.goal === BED ? HOME : IDLE
    }
    // a fight first
    const foe = this.pickFoe(b, false)
    if (foe) {
      if (b.goal !== FIGHT) b.resume = b.goal
      b.goal = FIGHT
      b.foe = foe
      return
    }
    if (b.goal === FIGHT) b.goal = b.resume === FIGHT ? IDLE : b.resume
    // at home: shopping
    if (nearShop(t, b.x, b.z)) this.shop(b, inv, wool)
    const bedUp = m.bedUp(b.team)
    // a defender, and a Solo bot first, cover the bed
    if (b.role !== RUSHER && bedUp && !b.fortified) {
      if (this.coverLeft(b.team) < 0) b.fortified = true
      else {
        b.goal = wool > 0 ? FORTIFY : GATHER
        return
      }
    }
    if (b.role === DEFENDER && bedUp) {
      b.goal = wool < 8 && b.gatherT < GATHER_MOST ? GATHER : GUARD
      return
    }
    // a rush on its way keeps going while its bed stands
    if ((b.goal === RUSH || b.goal === BED) && m.bedUp(b.target)) return
    if (b.goal === HOME) return
    if (this.atHome(b, t) && wool < RUSH_WOOL && b.gatherT < GATHER_MOST) {
      b.goal = GATHER
      return
    }
    const et = this.pickBed(b)
    if (et) {
      b.target = et
      this.setRoute(b, et)
      b.goal = RUSH
      return
    }
    // no bed left to break: after whoever is left
    const q = this.pickFoe(b, true)
    b.foe = q
    b.goal = q ? HUNT : IDLE
  }

  /** the enemy to fight: near (a defender: near its bed; one who hit it: further), or (anywhere) the nearest */
  private pickFoe(b: Bot, anywhere: boolean) {
    const m = this.host.match
    const foes = m.foes(b.team, this.foeIds)
    const bed = this.homes.beds[b.team - 1]
    const guard = b.role === DEFENDER && m.bedUp(b.team)
    let best: string | null = null
    let bestD = Infinity
    for (const id of foes) {
      const q = this.host.player(id)
      if (!q || (id === b.ignore && b.ignoreT > 0)) continue
      const d = Math.hypot(q.x - b.x, q.z - b.z)
      if (!anywhere) {
        if (Math.abs(q.y - EYE_HEIGHT - b.y) > 4) continue
        let range = guard ? 5 : 7
        if (id === b.foe && b.foeT > 0) range = 12
        if (guard && Math.hypot(q.x - bed[0] - 0.5, q.z - bed[1] - 0.5) < 10) range = 16
        if (d > range) continue
      }
      if (d < bestD) {
        best = id
        bestD = d
      }
    }
    return best
  }

  /** an enemy team whose bed stands (one of them at random: the rushers spread out); 0: none */
  private pickBed(b: Bot) {
    const m = this.host.match
    let pick = 0
    let n = 0
    for (const t of bwTeams(m.layout)) if (t.id !== b.team && m.bedUp(t.id) && Math.random() * ++n < 1) pick = t.id
    return pick
  }

  /**
   * The way to team `et`'s bed: out along the bot's lane to the middle, across it, along the enemy's lane
   * to its island, and to the front of the bed (bridged where there is nothing to stand on). Eight islands:
   * across the middle round its road, by one corner more when the enemy's lane lands at the opposite one.
   * Already out there: from the nearest point of it.
   */
  private setRoute(b: Bot, et: number) {
    const L = this.host.match.layout
    const a = this.isle(b.team)
    const e = this.isle(et)
    const r = b.route
    r.length = 0
    if (!a || !e) return
    const la = laneOf(a, L)
    const le = laneOf(e, L)
    const land = L === 8 ? LAND_8 : LAND_4
    const p = (t: TeamDef, u: number, v: number) => {
      const c = islandCell(t, u, v)
      r.push(c.x + 0.5, c.z + 0.5)
    }
    p(a, la, -1)
    p(a, la, 6)
    p(a, la, land)
    if (L === 8) {
      // (the lanes land by the road's corners: opposite ones go by a third, the bot's x and the enemy's z)
      const from = islandCell(a, la, land)
      const to = islandCell(e, le, land)
      if (Math.sign(from.x) !== Math.sign(to.x) && Math.sign(from.z) !== Math.sign(to.z)) r.push(Math.sign(from.x) * RING_8 + 0.5, Math.sign(to.z) * RING_8 + 0.5)
    }
    p(e, le, land)
    p(e, le, 6)
    p(e, 0, 6)
    b.routeAt = 0
    if (this.atHome(b, a)) return
    let best = Infinity
    for (let i = 0; i < r.length / 2; i++) {
      const d = Math.hypot(r[i * 2] - b.x, r[i * 2 + 1] - b.z)
      if (d < best) {
        best = d
        b.routeAt = i
      }
    }
  }

  private atHome(b: Bot, t: TeamDef) {
    return Math.abs(b.x - t.cx) <= HOME_REACH && Math.abs(b.z - t.cz) <= HOME_REACH && b.y > BW_Y - 2
  }

  /** team `id` on the match's map (its look and its island); undefined: none */
  private isle(id: number) {
    return teamAt(id, this.host.match.layout)
  }
  /** the match's layout's homes (beds, guard spots, covers) */
  private get homes() {
    return this.host.match.layout === 8 ? HOMES_8 : HOMES_4
  }

  /** the next block of the bed's cover still to lay (its index in the cover), -1: all laid */
  private coverLeft(team: number) {
    const c = this.homes.cover[team - 1]
    const L = this.host.match.layout
    for (let i = 0; i < c.length; i += 3) if (this.host.world.getBlock(c[i], c[i + 1], c[i + 2]) === B.air && bwMayPlace(c[i], c[i + 1], c[i + 2], L)) return i
    return -1
  }

  /** at its island's shop: wool first, then a sword, then better swords and armour (one thing a decision) */
  private shop(b: Bot, inv: Inventory, wool: number) {
    const m = this.host.match
    const g = m.gearOf(b.id)
    if (!g) return
    const iron = inv.count('iron_ingot')
    const gold = inv.count('gold_ingot')
    const want = b.role === DEFENDER ? GUARD_WOOL : RUSH_WOOL
    let pick = -1
    if (wool < 16 && iron >= 4) pick = BUY_WOOL
    else if (g.sword < 1 && iron >= 10) pick = BUY_STONE_SWORD
    else if (wool < want && iron >= 4) pick = BUY_WOOL
    else if (g.sword < 2 && gold >= 7) pick = BUY_IRON_SWORD
    else if (g.armor < 2 && gold >= 12) pick = BUY_IRON_ARMOR
    else if (g.armor < 1 && iron >= 30) pick = BUY_COPPER
    if (pick >= 0) m.buy(b.id, pick)
  }

  // ------------------------------------------------------------ doing

  private act(b: Bot, dt: number) {
    b.wantX = b.wantZ = 0
    b.running = false
    if (b.mineLeft >= 0) {
      this.dig(b, dt)
      return
    }
    if (b.side > 0) {
      b.side -= dt
      if (this.go(b, b.sideX, b.sideZ, WALK, false, 0.2) !== MOVING) b.side = 0
      return
    }
    const t = this.isle(b.team)
    if (!t) return
    switch (b.goal) {
      case GATHER: {
        const g = teamGen(t)
        this.go(b, g.x, g.z, WALK, false, 0.4)
        return
      }
      case HOME: {
        // back the way it came (its own bridge), then to the generator
        if (b.routeAt > 0 && b.route.length >= b.routeAt * 2) {
          const i = b.routeAt - 1
          if (this.go(b, b.route[i * 2], b.route[i * 2 + 1], RUN, true, 0.6) === ARRIVED) b.routeAt--
          return
        }
        const g = teamGen(t)
        if (this.go(b, g.x, g.z, RUN, true, 0.6) === ARRIVED) b.goal = GATHER
        return
      }
      case GUARD: {
        const s = this.homes.guard[b.team - 1]
        if (this.go(b, s.x + 0.5, s.z + 0.5, WALK, false, 0.5) === ARRIVED) {
          b.yaw = Math.atan2(-t.fx, -t.fz)
          b.pitch = 0
        }
        return
      }
      case FORTIFY:
        this.fortify(b)
        return
      case RUSH:
        this.rush(b)
        return
      case BED:
        this.breakBed(b)
        return
      case HUNT: {
        const q = b.foe ? this.host.player(b.foe) : undefined
        if (!q || !this.host.match.inPlay(b.foe!)) b.goal = IDLE
        else if (this.go(b, q.x, q.z, RUN, true, 2) === NO_WOOL) this.goHome(b)
        return
      }
      case FIGHT:
        this.fight(b)
        return
    }
  }

  /**
   * A step towards (tx, tz) at `speed`: true to the next block ahead. No ground there: a block is laid
   * (bridge; a corner first when going across a corner) or the bot stops at the edge. A block in the way:
   * stepped up on, or dug through when a player put it there (never the cover round its own bed).
   */
  private go(b: Bot, tx: number, tz: number, speed: number, bridge: boolean, arrive: number) {
    const dx = tx - b.x
    const dz = tz - b.z
    const d = Math.hypot(dx, dz)
    if (d <= arrive) return ARRIVED
    const ux = dx / d
    const uz = dz / d
    b.yaw = Math.atan2(-ux, -uz)
    b.pitch = 0
    if (b.ground) {
      const fy = Math.floor(b.y + 0.01)
      const bx = Math.floor(b.x)
      const bz = Math.floor(b.z)
      const cx = Math.floor(b.x + ux * 0.7)
      const cz = Math.floor(b.z + uz * 0.7)
      if (cx !== bx || cz !== bz) {
        if (!this.solid(cx, fy - 1, cz) && !this.solid(cx, fy - 2, cz)) {
          b.tried = true
          if (!bridge) return EDGE
          let pz = cz
          if (cx !== bx && cz !== bz && !this.solid(cx, fy - 1, bz) && !this.solid(bx, fy - 1, cz)) pz = bz
          b.pitch = -1.1
          if (b.placeIn > 0) return WAIT
          if (!this.lay(b, cx, fy - 1, pz)) return NO_WOOL
          b.placeIn = PLACE_GAP
          return WAIT
        }
        if (this.solid(cx, fy, cz)) {
          if (!this.solid(cx, fy + 1, cz) && !this.solid(cx, fy + 2, cz) && !this.solid(bx, fy + 2, bz)) {
            b.vy = JUMP
            b.ground = false
          } else return this.blocked(b, cx, fy, cz)
        } else if (this.solid(cx, fy + 1, cz)) return this.blocked(b, cx, fy + 1, cz)
      }
    }
    const s = Math.min(speed, d * 8)
    b.wantX = ux * s
    b.wantZ = uz * s
    b.running = speed > WALK
    b.tried = true
    return MOVING
  }

  /** a block at (x, y, z) stands in the way: dug through when a player put it there, else the bot is stuck */
  private blocked(b: Bot, x: number, y: number, z: number) {
    b.tried = true
    const id = this.host.world.getBlock(x, y, z)
    if (!isBed(id) && !this.nearOwnBed(b, x, z) && this.host.match.mayBreak(b.id, x, y, z) && this.startDig(b, x, y, z, false)) return DIG
    return BLOCKED
  }

  private nearOwnBed(b: Bot, x: number, z: number) {
    const bed = this.homes.beds[b.team - 1]
    return Math.abs(x - bed[0]) + Math.abs(z - bed[1]) <= 2 || Math.abs(x - bed[2]) + Math.abs(z - bed[3]) <= 2
  }

  /** out of wool away from home: back for more (straight home: the way it came is unknown) */
  private goHome(b: Bot) {
    b.route.length = 0
    b.routeAt = 0
    b.goal = HOME
  }

  private stepAside(b: Bot) {
    const ux = -Math.sin(b.yaw)
    const uz = -Math.cos(b.yaw)
    const side = Math.random() < 0.5 ? 1 : -1
    b.side = 0.9
    b.sideX = b.x + uz * side * 1.5
    b.sideZ = b.z - ux * side * 1.5
    if (b.ground) {
      b.vy = JUMP
      b.ground = false
    }
  }

  /** lay one of the team's wool at (x, y, z) from what the bot carries (the match's rules: build area, generators) */
  private lay(b: Bot, x: number, y: number, z: number) {
    const inv = this.host.inv(b.id)
    const item = WOOL_ITEM[b.team - 1]
    if (!inv || !this.hold(inv, item)) return false
    if (!this.host.match.mayPlace(b.id, x, y, z) || !REPLACEABLE[this.host.world.getBlock(x, y, z)]) return false
    inv.remove(item, 1)
    inv.changed()
    this.host.session.putBlock(x, y, z, WOOL_BLOCK[b.team - 1])
    b.swing++
    return true
  }

  /** the slot holding `item` (or, ending in `item`, a kind: '_sword') in hand; false: none carried */
  private hold(inv: Inventory, item: string) {
    const held = inv.held?.id
    if (held && (held === item || (item[0] === '_' && held.endsWith(item)))) return true
    for (let i = 0; i < inv.slots.length; i++) {
      const s = inv.slots[i]
      if (s && (s.id === item || (item[0] === '_' && s.id.endsWith(item)))) {
        inv.selected = i
        return true
      }
    }
    return false
  }

  /** start digging (x, y, z): as long as the block takes with what is held (shears for wool when carried) */
  private startDig(b: Bot, x: number, y: number, z: number, bed: boolean) {
    const inv = this.host.inv(b.id)
    const id = this.host.world.getBlock(x, y, z)
    if (!inv || id === B.air) return false
    if (!this.hold(inv, 'shears')) this.hold(inv, '_sword')
    const secs = breakSeconds(id, inv.held?.id)
    if (!Number.isFinite(secs) || secs > DIG_MOST) return false
    b.mineX = x
    b.mineY = y
    b.mineZ = z
    b.mineLeft = Math.max(0.15, secs)
    b.mineBed = bed
    return true
  }

  private dig(b: Bot, dt: number) {
    this.face(b, b.mineX + 0.5, b.mineY + 0.5, b.mineZ + 0.5)
    const before = b.mineLeft
    b.mineLeft -= dt
    if (Math.floor(before / 0.25) !== Math.floor(Math.max(0, b.mineLeft) / 0.25)) b.swing++
    if (b.mineLeft > 0) return
    b.mineLeft = -1
    const { mineX: x, mineY: y, mineZ: z } = b
    const id = this.host.world.getBlock(x, y, z)
    const inv = this.host.inv(b.id)
    if (id === B.air || !inv) return
    const m = this.host.match
    if (isBed(id)) {
      if (b.mineBed) m.breakBed(b.id, x, y, z)
      return
    }
    if (!m.mayBreak(b.id, x, y, z)) return
    this.syncSim(b)
    if (this.host.session.breakBlock(b.sim, x, y, z, inv) >= 0) m.broke(b.id, id)
  }

  private face(b: Bot, x: number, y: number, z: number) {
    const dx = x - b.x
    const dz = z - b.z
    b.yaw = Math.atan2(-dx, -dz)
    b.pitch = Math.atan2(y - b.y - EYE_HEIGHT, Math.hypot(dx, dz))
  }

  /** cover the bed: from behind it, one block at a time (out of wool: back to the generator) */
  private fortify(b: Bot) {
    const i = this.coverLeft(b.team)
    if (i < 0) {
      b.fortified = true
      b.goal = GUARD
      return
    }
    const s = this.homes.guard[b.team - 1]
    if (this.go(b, s.x + 0.5, s.z + 0.5, WALK, false, 0.6) !== ARRIVED) return
    const c = this.homes.cover[b.team - 1]
    this.face(b, c[i] + 0.5, c[i + 1] + 0.5, c[i + 2] + 0.5)
    if (b.placeIn > 0) return
    b.placeIn = PLACE_GAP
    if (this.lay(b, c[i], c[i + 1], c[i + 2])) return
    // (no wool left, or the spot may not be built on: the rest as it is)
    if (!this.host.inv(b.id)?.count(WOOL_ITEM[b.team - 1])) b.goal = GATHER
    else b.fortified = true
  }

  private rush(b: Bot) {
    if (!this.host.match.bedUp(b.target)) {
      b.goal = IDLE
      return
    }
    const r = b.route
    if (b.routeAt * 2 >= r.length) {
      b.goal = BED
      return
    }
    const s = this.go(b, r[b.routeAt * 2], r[b.routeAt * 2 + 1], RUN, true, 0.6)
    if (s === ARRIVED) b.routeAt++
    else if (s === NO_WOOL) b.goal = HOME
  }

  /** at the enemy bed: dig through the cover on the near side, then the bed itself */
  private breakBed(b: Bot) {
    const m = this.host.match
    if (!m.bedUp(b.target)) {
      b.goal = IDLE
      return
    }
    const bed = this.homes.beds[b.target - 1]
    const foot = Math.hypot(b.x - bed[0] - 0.5, b.z - bed[1] - 0.5) <= Math.hypot(b.x - bed[2] - 0.5, b.z - bed[3] - 0.5)
    const hx = foot ? bed[0] : bed[2]
    const hz = foot ? bed[1] : bed[3]
    const cx = hx + 0.5
    const cz = hz + 0.5
    if (Math.hypot(b.x - cx, b.z - cz) > 2.2) {
      if (this.go(b, cx, cz, RUN, true, 2) === NO_WOOL) b.goal = HOME
      return
    }
    // (out of wool from here on: back along the whole way)
    b.routeAt = b.route.length / 2
    const y = BW_Y + 1
    const ax = b.x - cx
    const az = b.z - cz
    const sx = Math.abs(ax) >= Math.abs(az) ? Math.sign(ax) : 0
    const sz = sx === 0 ? Math.sign(az) : 0
    const nx = hx + sx
    const nz = hz + sz
    const standing = Math.floor(b.x) === nx && Math.floor(b.z) === nz
    if (!standing && this.solid(nx, y, nz)) {
      if (!this.host.match.mayBreak(b.id, nx, y, nz) || !this.startDig(b, nx, y, nz, false)) b.goal = HUNT
      return
    }
    if (!this.startDig(b, hx, y, hz, true)) b.goal = HUNT
  }

  private fight(b: Bot) {
    const id = b.foe
    const q = id ? this.host.player(id) : undefined
    if (!id || !q || !this.host.match.inPlay(id)) {
      b.goal = b.resume === FIGHT ? IDLE : b.resume
      b.foe = null
      return
    }
    const d = Math.hypot(q.x - b.x, q.z - b.z)
    if (d > 1.8) {
      if (this.go(b, q.x, q.z, RUN, false, 1.8) === EDGE && d > HIT_REACH) {
        // (across the void: left alone for a while)
        b.ignore = id
        b.ignoreT = 4
        b.foe = null
        b.foeT = 0
        b.goal = b.resume === FIGHT ? IDLE : b.resume
        return
      }
    } else this.face(b, q.x, q.y - 0.3, q.z)
    if (d > HIT_REACH || Math.abs(q.y - EYE_HEIGHT - b.y) > 2.5 || b.swingIn > 0) return
    const inv = this.host.inv(b.id)
    if (!inv) return
    this.hold(inv, '_sword')
    this.face(b, q.x, q.y - 0.3, q.z)
    this.syncSim(b)
    this.host.session.attackPlayer(b.sim, id, inv, false)
    b.swingIn = SWING_GAP + Math.random() * 0.35
    b.swing++
  }

  private syncSim(b: Bot) {
    const s = b.sim
    s.x = b.x
    s.y = b.y + EYE_HEIGHT
    s.z = b.z
    s.ry = lookYaw(b.yaw)
    s.dead = b.dead
    s.held = this.host.inv(b.id)?.held?.id
  }

  // ------------------------------------------------------------ moving

  private solid(x: number, y: number, z: number) {
    return SOLID[this.host.world.getBlock(x, y, z)] === 1
  }

  /** the top of the highest block the bot's box at (x, y, z) overlaps; -Infinity: none */
  private hitTop(x: number, y: number, z: number) {
    const x0 = Math.floor(x - HALF + 1e-4)
    const x1 = Math.floor(x + HALF - 1e-4)
    const z0 = Math.floor(z - HALF + 1e-4)
    const z1 = Math.floor(z + HALF - 1e-4)
    const y0 = Math.floor(y + 1e-4)
    const y1 = Math.floor(y + TALL - 1e-4)
    let top = -Infinity
    for (let cy = y0; cy <= y1; cy++)
      for (let cx = x0; cx <= x1; cx++)
        for (let cz = z0; cz <= z1; cz++) if (cy + 1 > top && this.solid(cx, cy, cz)) top = cy + 1
    return top
  }

  /** walk, the push of a blow, gravity: two half steps, each way on its own against the blocks */
  private physics(b: Bot, dt: number) {
    const h = dt / 2
    for (let s = 0; s < 2; s++) {
      const nx = b.x + (b.wantX + b.kx) * h
      if (this.hitTop(nx, b.y, b.z) === -Infinity) b.x = nx
      const nz = b.z + (b.wantZ + b.kz) * h
      if (this.hitTop(b.x, b.y, nz) === -Infinity) b.z = nz
      b.vy = Math.max(-FALL_MOST, b.vy - GRAVITY * h)
      const ny = b.y + b.vy * h
      const top = this.hitTop(b.x, ny, b.z)
      if (top === -Infinity) {
        b.y = ny
        b.ground = false
      } else {
        if (b.vy < 0) {
          b.y = Math.min(b.y, top)
          b.ground = true
        }
        b.vy = 0
      }
    }
    const f = b.ground ? Math.exp(-dt * 9) : Math.exp(-dt * 1.5)
    b.kx = Math.abs(b.kx * f) < 0.05 ? 0 : b.kx * f
    b.kz = Math.abs(b.kz * f) < 0.05 ? 0 : b.kz * f
  }
}
