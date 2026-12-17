/**
 * One Block mode: a void world (worldgen GEN_VOID) where each player has an island that starts as a
 * single block on a small wooden platform. Broken, the block comes straight back as something else: what, depends on the island's
 * phase (content/data/oneblock.ts), which moves on by blocks broken. Now and then the block is a chest
 * (that phase's loot), now and then a creature comes with it; each phase finished leaves a reward
 * chest beside the block (the loot of the phase to come) and the next begins with a wave of its
 * monsters. After the last phase the Void Wyrm comes to circle the island; once it falls the phases
 * begin again (a new cycle, bigger waves). This module keeps the islands and rolls
 * what comes next; GameSession puts it into the world (blocks, chests, creatures, waves).
 *
 * Single player has one island (owner ''); in multiplayer every player gets their own, ISLE_GAP
 * blocks apart on a square spiral round (0, 0), by their player key. A player may join a friend's
 * island (its team: up to TEAM_MAX besides the owner) and play there instead; only an island's own
 * players may build, break or open anything on its ground (ISLE_ZONE round its block): visitors look.
 *
 * Also here: a chest from the block is common, rare or epic (CHEST_ROLLS); the creature that comes
 * with a block is rolled a block ahead, so a monster's coming shows on the block before (IsleRoll.warn);
 * each phase begins with its own first block; and an island may go back to any phase it has reached
 * this cycle (travel: its rewards come once, the furthest phase's progress is kept).
 */
import { BLOCK_DEFS, B } from './blocks.ts'
import { MOB_DEFS, MobType, type MobTypeId } from './mobs.ts'
import { VOID_ISLE_Y } from './worldgen.ts'
import { HEIGHT } from './constants.ts'
import { ONEBLOCK_CHEST_ODDS, ONEBLOCK_PHASES, ONEBLOCK_WYRM_STAGE, type OneBlockPhase } from './content/data/oneblock.ts'
import { LOOT_REGISTRY } from './content/index.ts'
import { ISLE_TRADES } from './content/data/townsfolk.ts'

/** blocks between two islands (far past every view distance) */
export const ISLE_GAP = 256
/** an island block's height */
export const ISLE_Y = VOID_ISLE_Y
/**
 * a new island's wooden platform: oak planks a level under the block, this far round it (5 x 5), the
 * block on its middle one: room to stand beside the block and to start building
 */
export const PLATFORM_RADIUS = 2
/** the stage index of the Void Wyrm (after the last phase) */
export const WYRM_STAGE = ONEBLOCK_PHASES.length
/** a chest never comes within this many blocks of the last one */
const CHEST_GAP = 5
/** a share of a phase's weights under this is a rare block (a "lucky" sparkle) */
const RARE_SHARE = 0.025
/** an island's ground: this far round its block (each way) only its own players build, break or open things */
export const ISLE_ZONE = 96
/** players on an island's team besides its owner (four in all) */
export const TEAM_MAX = 3
/** a chest from the block by rarity (0 common, 1 rare, 2 epic): rolls of its phase's loot, and the table on top */
export const CHEST_ROLLS: readonly (readonly [number, string | null])[] = [[1, null], [2, 'oneblock/rare'], [3, 'oneblock/epic']]
export const CHEST_RARITY = ['Common', 'Rare', 'Epic'] as const

/**
 * where a phase's reward chest may go round an island's block (offsets), group by group: the ring next
 * to it at the block's own level, then a level up (on a floor built round the block), then the rings
 * further out (to 3) the same way, and a level down only after all that. Each group nearest first (the
 * sides before the corners).
 */
export const REWARD_CELLS: [number, number, number][][] = []
for (const [r, dy] of [[1, 0], [1, 1], [2, 0], [2, 1], [3, 0], [3, 1], [1, -1], [2, -1], [3, -1]]) {
  const group: [number, number, number][] = []
  for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) if (Math.max(Math.abs(dx), Math.abs(dz)) === r) group.push([dx, dy, dz])
  group.sort((a, b) => a[0] ** 2 + a[2] ** 2 - (b[0] ** 2 + b[2] ** 2))
  REWARD_CELLS.push(group)
}

/** island slots: rings round (0, 0), ring by ring (1089 of them) */
const SLOTS: [number, number][] = []
for (let r = 0; r <= 16; r++) {
  const ring: [number, number][] = []
  for (let gx = -r; gx <= r; gx++) for (let gz = -r; gz <= r; gz++) if (Math.max(Math.abs(gx), Math.abs(gz)) === r) ring.push([gx, gz])
  ring.sort((a, b) => Math.atan2(a[1], a[0]) - Math.atan2(b[1], b[0]))
  SLOTS.push(...ring)
}
export const ISLE_SLOTS = SLOTS.length

/** where slot n's block is */
export const slotCell = (n: number): [number, number, number] => {
  const [gx, gz] = SLOTS[n] ?? [0, 0]
  // (| 0: slot 0 would be -0)
  return [(gx * ISLE_GAP) | 0, ISLE_Y, (gz * ISLE_GAP) | 0]
}

/** the block (x, z) of the island slot whose ground (x, z) is on, whoever lives there (undefined: no island's ground; `out`: a pair to fill, for per-frame use) */
export const zoneCenter = (x: number, z: number, out: [number, number] = [0, 0]): [number, number] | undefined => {
  const cx = Math.round(x / ISLE_GAP) * ISLE_GAP
  const cz = Math.round(z / ISLE_GAP) * ISLE_GAP
  if (Math.abs(x - cx) > ISLE_ZONE || Math.abs(z - cz) > ISLE_ZONE) return undefined
  out[0] = cx | 0
  out[1] = cz | 0
  return out
}

/** could (x, y, z) be an island's block (a browser's guess: it then waits for the world to say what comes) */
export const isIsleCell = (x: number, y: number, z: number) => y === ISLE_Y && x % ISLE_GAP === 0 && z % ISLE_GAP === 0

/** block name -> id (coloured blocks are not in B) */
const BLOCK_ID = new Map<string, number>()
for (const d of BLOCK_DEFS) if (d && d.name) BLOCK_ID.set(d.name, d.id)

type Phase = {
  data: OneBlockPhase
  blocks: { id: number; w: number; rare: boolean }[]
  total: number
  mobs: { type: MobTypeId; w: number }[]
  mobTotal: number
  wave: [MobTypeId, number][]
  /** the block the phase begins with (null: one of its own) */
  first: number | null
}
const mobId = (name: string) => (MobType as Record<string, MobTypeId>)[name]
const PHASES: Phase[] = ONEBLOCK_PHASES.map(data => {
  const total = data.blocks.reduce((s, [, w]) => s + w, 0)
  const blocks = data.blocks.filter(([n]) => BLOCK_ID.has(n)).map(([n, w]) => ({ id: BLOCK_ID.get(n)!, w, rare: w / total < RARE_SHARE }))
  const mobs = (data.mobs ?? []).filter(([n]) => mobId(n) !== undefined).map(([n, w]) => ({ type: mobId(n), w }))
  return {
    data,
    blocks,
    total: blocks.reduce((s, b) => s + b.w, 0),
    mobs,
    mobTotal: mobs.reduce((s, m) => s + m.w, 0),
    wave: (data.wave ?? []).filter(([n]) => mobId(n) !== undefined).map(([n, c]) => [mobId(n), c]),
    first: data.first ? (BLOCK_ID.get(data.first) ?? null) : null
  }
})
/** what the block is while the Wyrm circles: the Drift's */
const phaseOf = (stage: number) => PHASES[Math.min(stage, PHASES.length - 1)]

/** every name in the phases that is not a block, creature or loot table (empty: all good) */
export const oneBlockProblems = () => {
  const out: string[] = []
  for (const p of ONEBLOCK_PHASES) {
    for (const [n] of p.blocks) if (!BLOCK_ID.has(n)) out.push(`${p.id}: no block ${n}`)
    for (const n of p.opening ?? []) if (n !== 'chest' && !BLOCK_ID.has(n)) out.push(`${p.id}: opening has no block ${n}`)
    for (const [n] of p.mobs ?? []) if (mobId(n) === undefined) out.push(`${p.id}: no creature ${n}`)
    for (const [n] of p.wave ?? []) if (mobId(n) === undefined) out.push(`${p.id}: no wave creature ${n}`)
    if (!LOOT_REGISTRY.has(p.chest)) out.push(`${p.id}: no loot table ${p.chest}`)
    if (p.first && !BLOCK_ID.has(p.first)) out.push(`${p.id}: no first block ${p.first}`)
  }
  for (const t of ['oneblock/victory', ...CHEST_ROLLS.map(([, t]) => t)]) if (t && !LOOT_REGISTRY.has(t)) out.push(`no loot table ${t}`)
  return out
}

/** a stage's name, colour, length (0: it lasts until the Wyrm falls), the words over its block and its look */
export const stageInfo = (stage: number): { id: string; name: string; color: string; length: number; tagline: string; look?: OneBlockPhase['look'] } => {
  if (stage >= WYRM_STAGE) return { ...ONEBLOCK_WYRM_STAGE, length: 0 }
  const d = PHASES[Math.max(0, stage)].data
  return { id: d.id, name: d.name, color: d.color, length: d.length, tagline: d.tagline, look: d.look }
}
/** the break (all told, in a cycle) a stage begins at: its place on the phases' list */
export const stageStart = (stage: number) => {
  let n = 0
  for (let s = 0; s < Math.min(stage, PHASES.length); s++) n += PHASES[s].data.length
  return n
}

export type Island = {
  /** the player key it belongs to ('' in single player) */
  owner: string
  slot: number
  x: number
  y: number
  z: number
  /** blocks broken, all told */
  breaks: number
  /** the phase (index; WYRM_STAGE: the Wyrm) and blocks broken in it */
  stage: number
  inStage: number
  /** 1, then one more each time the Wyrm falls */
  cycle: number
  /** the last block that came (id; 0 none) and whether it was a rare one */
  last: number
  rare: boolean
  /** times the player was fetched back from the void */
  recoveries: number
  /** blocks since the last chest */
  sinceChest: number
  /** the creature coming with the next block (rolled a block ahead: a monster's warning shows on this one) */
  next: MobTypeId | null
  /** the furthest stage reached this cycle (travel goes back to any up to it) and how far into it */
  top: number
  topIn: number
  /** the keys of the players who joined it (besides its owner) */
  team: string[]
  /** its players' names by key (the panel's team list) */
  names: Record<string, string>
}

/**
 * where a player stands on an island (feet): the first open spot up its block's column (two free
 * cells over something solid), else just on top of the block
 */
export const isleStand = (solidAt: (x: number, y: number, z: number) => boolean, isle: { x: number; y: number; z: number }) => {
  for (let y = isle.y + 1; y < HEIGHT - 1; y++)
    if (solidAt(isle.x, y - 1, isle.z) && !solidAt(isle.x, y, isle.z) && !solidAt(isle.x, y + 1, isle.z)) return { x: isle.x + 0.5, y, z: isle.z + 0.5 }
  return { x: isle.x + 0.5, y: isle.y + 1, z: isle.z + 0.5 }
}

/**
 * what happened on an island, for its owner's panel (and sounds): a new block (a chest, a rare one,
 * a creature with it; crowded: an animal came but the island had no room), a new phase (a reward chest for
 * the last, its wave), the Wyrm (come, come back, fallen), a fetch back from the void, the block put back
 * (Repair; fine: there was nothing to put back)
 */
export type IsleNews =
  | 'block'
  | 'chest'
  | 'chest_rare'
  | 'chest_epic'
  | 'lucky'
  | 'mob'
  | 'crowded'
  | 'full'
  | 'phase'
  | 'wyrm'
  | 'wyrm_back'
  | 'victory'
  | 'recover'
  | 'repair'
  | 'fine'
  | 'trader'
  | 'travel'
  | 'team'
  | null

/**
 * Creatures from the block (session.ts isleCreature): an island keeps at most ISLE_ANIMALS animals that
 * came with it, one for each ISLE_ROOM_PER places to stand within ISLE_ROOM_RADIUS of its block (the
 * first 5 x 5 platform: 6), so a small island is never packed; ISLE_MONSTERS of its own monsters at most.
 * An animal with no room is told of ('crowded') at most every ISLE_CROWDED_EVERY seconds.
 */
export const ISLE_ANIMALS = 12
export const ISLE_ROOM_PER = 4
export const ISLE_ROOM_RADIUS = 8
export const ISLE_MONSTERS = 8
export const ISLE_CROWDED_EVERY = 180
/**
 * Animals an island may keep in all (session.ts isleKeepRoom): the block's, their young and its pets.
 * Feeding, breeding and taming go by the island's own count, not the world's (keptAnimals: a sky of
 * islands would fill that at once, and then nobody's animals could have young).
 */
export const ISLE_KEEP = 16
/** feeding or taming found the island full (ISLE_KEEP): the panel says so ('full'), at most this often (s) */
export const ISLE_FULL_EVERY = 30

/**
 * The Skyfarer, a trader who lands on islands (session.ts isleTraders): his first visit this long after
 * the first phase is done, how long he stays, then the wait for the next (s)
 */
export const SKYFARER_FIRST = 45
export const SKYFARER_STAYS = 300
export const SKYFARER_GAP = 360
export const SKYFARER_GAP_EXTRA = 240
/**
 * what he brings to an island in phase `stage` (indexes into ISLE_TRADES, in its order): up to 6 of the
 * trades open by then, two of them from the newest phases; after the first cycle, any of them
 */
export const skyfarerWares = (stage: number, cycle: number, random: () => number) => {
  const top = cycle > 1 ? 10 : Math.max(1, Math.min(10, stage))
  const open: number[] = []
  for (let i = 0; i < ISLE_TRADES.length; i++) if (ISLE_TRADES[i].lv <= top) open.push(i)
  const take = (from: number[], n: number) => {
    const out: number[] = []
    const pool = [...from]
    while (out.length < n && pool.length) out.push(pool.splice(Math.floor(random() * pool.length), 1)[0])
    return out
  }
  const newest = take(open.filter(i => ISLE_TRADES[i].lv >= Math.min(stage, 10) - 1), 2)
  const rest = take(open.filter(i => !newest.includes(i)), 6 - newest.length)
  return [...newest, ...rest].sort((a, b) => a - b)
}

/**
 * what an island's browser is told (and its panel shows). w only comes with the news of a phase
 * finished or the Wyrm fallen: 1 the reward chest is beside the block, 2 no room, its loot dropped on it.
 * wm: the monster the next block brings (-1: none); t: the furthest stage this cycle; n (multiplayer):
 * its players' names, the owner's first; me: the one told's place in n (the room adds it). m, mn only
 * come with the news of a creature ('mob'): its kind (MobType) and how many came (2: a pair).
 */
export type IslandView = { x: number; y: number; z: number; b: number; s: number; i: number; c: number; l: number; r: number; rr: boolean; wm: number; t: number; n?: string[]; me?: number; w?: 1 | 2; m?: number; mn?: number }
export const islandView = (i: Island): IslandView => ({
  x: i.x,
  y: i.y,
  z: i.z,
  b: i.breaks,
  s: i.stage,
  i: i.inStage,
  c: i.cycle,
  l: i.last,
  r: i.recoveries,
  rr: i.rare,
  wm: i.next !== null && MOB_DEFS[i.next]?.hostile ? i.next : -1,
  t: i.top,
  ...(i.owner ? { n: [i.names[i.owner] ?? 'Player', ...i.team.map(k => i.names[k] ?? 'Player')] } : {})
})

/**
 * the Islands list a player is sent (multiplayer): the top ten islands (by cycle, phase, blocks broken;
 * mine: the one they play), everyone else here (the slot of the island they play; team: it is theirs
 * too), and whether the island they play is their own (they may invite) and its team full
 */
export type IsleList = {
  top: { slot: number; names: string[]; s: number; c: number; b: number; mine: boolean }[]
  here: { sid: string; name: string; slot: number; team: boolean }[]
  owner: boolean
  full: boolean
}

/** what comes after a break */
export type IsleRoll = {
  /** the new block (a chest: B.chest_n) */
  block: number
  /** its loot table when it is a chest, and its rarity (CHEST_ROLLS) */
  chest: string | null
  rarity: 0 | 1 | 2
  /** a creature that comes with it (on top) */
  mob: MobTypeId | null
  rare: boolean
  /** a new stage began (its index) */
  stage: number | null
  /** the monsters coming with the new stage */
  wave: [MobTypeId, number][]
  /** the Wyrm's stage began */
  wyrm: boolean
  /** a phase was finished (the first time this cycle): its reward chest's loot table (the chest goes beside the block) */
  reward: string | null
  /** the monster the next block will bring (its warning shows on this one) */
  warn: MobTypeId | null
}

type SavedIsle = {
  o: string
  s: number
  b: number
  st: number
  i: number
  c: number
  l: number
  r: number
  sc: number
  nx?: number
  t?: number
  ti?: number
  tm?: string[]
  nm?: Record<string, string>
}

export class OneBlock {
  /** islands by owner */
  readonly islands = new Map<string, Island>()
  /** islands by their block's cell ("x,y,z") */
  private readonly cells = new Map<string, Island>()
  /** players on another's island: their key -> that island */
  private readonly member = new Map<string, Island>()

  constructor(private readonly random: () => number = Math.random) {}

  /** the island whose block is at (x, y, z) */
  atCell(x: number, y: number, z: number) {
    return isIsleCell(x, y, z) ? this.cells.get(`${x},${y},${z}`) : undefined
  }

  /** an owner's island, made in the next free slot when they have none (null: no slot left) */
  ensure(owner: string): { isle: Island; made: boolean } | null {
    const had = this.islands.get(owner)
    if (had) return { isle: had, made: false }
    const used = new Set([...this.islands.values()].map(i => i.slot))
    let slot = 0
    while (used.has(slot)) slot++
    if (slot >= ISLE_SLOTS) return null
    return { isle: this.add(owner, slot), made: true }
  }

  private add(owner: string, slot: number, from?: Partial<Island>) {
    const [x, y, z] = slotCell(slot)
    const isle: Island = {
      owner,
      slot,
      x,
      y,
      z,
      breaks: 0,
      stage: 0,
      inStage: 0,
      cycle: 1,
      last: B.grass_block,
      rare: false,
      recoveries: 0,
      sinceChest: 0,
      next: null,
      top: 0,
      topIn: 0,
      team: [],
      names: Object.create(null) as Record<string, string>,
      ...from
    }
    this.islands.set(owner, isle)
    this.cells.set(`${x},${y},${z}`, isle)
    return isle
  }

  /** the block a new island starts with */
  static readonly FIRST_BLOCK = B.grass_block
  /** what its platform is made of */
  static readonly PLATFORM_BLOCK = B.oak_planks
  /** what a new island's player starts with, in hand: the first blocks (and the stone after) come up quicker */
  static readonly STARTER_TOOL = 'wooden_pickaxe'

  /**
   * the island's block was broken: count it, move the phase on, and say what comes now. `peaceful`:
   * no monster is rolled (a Peaceful world lets none in, so none is warned of)
   */
  roll(isle: Island, peaceful = false): IsleRoll {
    isle.breaks++
    isle.inStage++
    isle.sinceChest++
    const out: IsleRoll = { block: B.grass_block, chest: null, rarity: 0, mob: null, rare: false, stage: null, wave: [], wyrm: false, reward: null, warn: null }
    // the phase is done: the next begins with its wave and its own first block; the first time this
    // cycle a reward chest comes for it (the loot of the phase to come; the Drift's, a bow and arrows
    // among it, for the Wyrm). Back in it after a trip to an earlier phase: on from where it was left.
    if (isle.stage < WYRM_STAGE && isle.inStage >= PHASES[isle.stage].data.length) {
      isle.stage++
      isle.sinceChest = 0
      out.stage = isle.stage
      out.wyrm = isle.stage === WYRM_STAGE
      const p = phaseOf(isle.stage)
      if (isle.stage > isle.top) {
        isle.top = isle.stage
        isle.topIn = 0
        out.reward = p.data.chest
      }
      isle.inStage = isle.stage === isle.top ? isle.topIn : 0
      // bigger each cycle (up to 3 more of each kind)
      if (!out.wyrm) out.wave = p.wave.map(([t, n]) => [t, n + Math.min(3, isle.cycle - 1)])
    }
    if (isle.stage === isle.top) isle.topIn = isle.inStage
    const p = phaseOf(isle.stage)
    // the tutorial's sure start (only on the way through it the first time)
    const opening = isle.cycle === 1 && isle.stage === 0 && isle.top === 0 ? p.data.opening : undefined
    if (out.stage !== null && p.first !== null) out.block = p.first
    else if (opening && isle.inStage <= opening.length) {
      const name = opening[isle.inStage - 1]
      if (name === 'chest') {
        out.block = B.chest_n
        out.chest = p.data.chest
        isle.sinceChest = 0
      } else out.block = BLOCK_ID.get(name) ?? B.grass_block
    } else if (p.data.chestChance > 0 && isle.sinceChest >= CHEST_GAP && this.random() < p.data.chestChance) {
      out.block = B.chest_n
      out.chest = p.data.chest
      out.rarity = this.rarity()
      isle.sinceChest = 0
    } else {
      let r = this.random() * p.total
      const pick = p.blocks.find(b => (r -= b.w) < 0) ?? p.blocks[0]
      out.block = pick.id
      out.rare = pick.rare
    }
    // the creature rolled a block ago comes now (as a phase begins its wave comes instead); the next
    // one is rolled now, so a monster shows its warning on this block (none when the next break ends the phase)
    if (out.stage === null) out.mob = isle.next
    const left = isle.stage < WYRM_STAGE ? PHASES[isle.stage].data.length - isle.inStage : Infinity
    isle.next = left > 1 ? this.rollMob(p, peaceful) : null
    if (isle.next !== null && MOB_DEFS[isle.next]?.hostile) out.warn = isle.next
    isle.last = out.block
    isle.rare = out.rare
    return out
  }

  /** a creature for a block of phase p, by its chance (null: none) */
  private rollMob(p: Phase, peaceful: boolean): MobTypeId | null {
    if (p.mobTotal <= 0 || this.random() >= (p.data.mobChance ?? 0)) return null
    let m = this.random() * p.mobTotal
    const type = (p.mobs.find(c => (m -= c.w) < 0) ?? p.mobs[0]).type
    return peaceful && MOB_DEFS[type]?.hostile ? null : type
  }

  /** a chest's rarity: 0 common, 1 rare, 2 epic (ONEBLOCK_CHEST_ODDS) */
  private rarity(): 0 | 1 | 2 {
    const r = this.random()
    return r < ONEBLOCK_CHEST_ODDS.epic ? 2 : r < ONEBLOCK_CHEST_ODDS.epic + ONEBLOCK_CHEST_ODDS.rare ? 1 : 0
  }

  /**
   * the island goes back (or on again) to `stage`: any it has reached this cycle, never the Wyrm's, and
   * not while the Wyrm circles (it has to fall first). The furthest phase's progress is kept for when it
   * comes back to it; a phase's reward chest comes only the first time. False: not allowed.
   */
  travel(isle: Island, stage: number) {
    if (!Number.isInteger(stage) || stage < 0 || stage > isle.top || stage >= WYRM_STAGE || isle.stage >= WYRM_STAGE || stage === isle.stage) return false
    isle.stage = stage
    isle.inStage = stage === isle.top ? isle.topIn : 0
    isle.sinceChest = 0
    isle.next = null
    return true
  }

  /** the block an island begins a phase with after a trip (its own first block, else one of its own) */
  travelBlock(isle: Island) {
    const p = phaseOf(isle.stage)
    const id = p.first ?? this.refill(isle)
    isle.last = id
    isle.rare = false
    return id
  }

  /** the island a player plays: the one whose team they joined, else their own */
  homeOf(key: string) {
    return this.member.get(key) ?? this.islands.get(key)
  }

  /** is the player one of the island's own (its owner or on its team) */
  belongs(isle: Island, key: string) {
    return isle.owner === key || isle.team.includes(key)
  }

  /** the island whose ground (x, z) is on (within ISLE_ZONE of its block each way), if any */
  zoneAt(x: number, z: number) {
    const cx = Math.round(x / ISLE_GAP) * ISLE_GAP
    const cz = Math.round(z / ISLE_GAP) * ISLE_GAP
    if (Math.abs(x - cx) > ISLE_ZONE || Math.abs(z - cz) > ISLE_ZONE) return undefined
    return this.cells.get(`${cx | 0},${ISLE_Y},${cz | 0}`)
  }

  /** a player joins an island's team (off any other team first). False: it is theirs already, or full */
  join(isle: Island, key: string, name: string) {
    if (this.belongs(isle, key) || isle.team.length >= TEAM_MAX) return false
    this.leave(key)
    isle.team.push(key)
    isle.names[key] = name.slice(0, 32)
    this.member.set(key, isle)
    return true
  }

  /** a player leaves the team they are on: the island they left (null: on none) */
  leave(key: string) {
    const isle = this.member.get(key)
    if (!isle) return null
    isle.team = isle.team.filter(k => k !== key)
    delete isle.names[key]
    this.member.delete(key)
    return isle
  }

  /** a player's name as their islands' panels show it */
  rename(key: string, name: string) {
    const clean = name.slice(0, 32)
    const own = this.islands.get(key)
    if (own) own.names[key] = clean
    const on = this.member.get(key)
    if (on) on.names[key] = clean
  }

  /**
   * an island handed to another key, with its owner's place on a team (a guest's progress carried to
   * the account they signed in with). False: the old key has no island, or the new one has one already.
   */
  rekey(from: string, to: string) {
    const isle = this.islands.get(from)
    if (!isle || from === to || this.islands.has(to)) return false
    const moveName = (names: Record<string, string>) => {
      if (!(from in names)) return
      names[to] = names[from]
      delete names[from]
    }
    this.islands.delete(from)
    isle.owner = to
    isle.team = isle.team.filter(k => k !== to)
    moveName(isle.names)
    this.islands.set(to, isle)
    // (its cells are by place: they still point at it)
    const on = this.member.get(from)
    if (on && !this.member.has(to) && on !== isle) {
      on.team = on.team.map(k => (k === from ? to : k))
      moveName(on.names)
      this.member.delete(from)
      this.member.set(to, on)
    } else if (on) this.leave(from)
    return true
  }

  /**
   * an island let go (a guest left: nothing of theirs is kept); its blocks stay where they are. Off any
   * team they were on; their island's team go back to their own islands.
   */
  forget(owner: string) {
    this.leave(owner)
    const isle = this.islands.get(owner)
    if (!isle) return
    for (const k of isle.team) this.member.delete(k)
    this.islands.delete(owner)
    this.cells.delete(`${isle.x},${isle.y},${isle.z}`)
  }

  /** a block for an island's empty cell (blown up, pushed away, Repair): the phase's, not counted as a break */
  refill(isle: Island) {
    const p = phaseOf(isle.stage)
    let r = this.random() * p.total
    const pick = p.blocks.find(b => (r -= b.w) < 0) ?? p.blocks[0]
    isle.last = pick.id
    isle.rare = false
    return pick.id
  }

  /** the Wyrm fell over the island: the phases begin again, one cycle on */
  victory(isle: Island) {
    isle.cycle++
    isle.stage = 1
    isle.inStage = 0
    isle.top = 1
    isle.topIn = 0
    isle.next = null
  }

  toJSON() {
    return {
      v: 1,
      isles: [...this.islands.values()].map(
        (i): SavedIsle => ({
          o: i.owner,
          s: i.slot,
          b: i.breaks,
          st: i.stage,
          i: i.inStage,
          c: i.cycle,
          l: i.last,
          r: i.recoveries,
          sc: i.sinceChest,
          ...(i.next !== null ? { nx: i.next } : {}),
          t: i.top,
          ti: i.topIn,
          ...(i.team.length ? { tm: [...i.team] } : {}),
          ...(Object.keys(i.names).length ? { nm: { ...i.names } } : {})
        })
      )
    }
  }

  /** islands from a save (anything odd is left out) */
  load(data: unknown) {
    this.islands.clear()
    this.cells.clear()
    this.member.clear()
    const list = (data as { isles?: unknown } | null)?.isles
    if (!Array.isArray(list)) return
    const int = (v: unknown, lo: number, hi: number, d: number) => (Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi ? (v as number) : d)
    const slots = new Set<number>()
    for (const d of list.slice(0, ISLE_SLOTS) as Partial<SavedIsle>[]) {
      if (!d || typeof d.o !== 'string' || d.o.length > 64 || this.islands.has(d.o)) continue
      const slot = int(d.s, 0, ISLE_SLOTS - 1, -1)
      if (slot < 0 || slots.has(slot)) continue
      slots.add(slot)
      const stage = int(d.st, 0, WYRM_STAGE, 0)
      const inStage = int(d.i, 0, 1e6, 0)
      // (an older save: the furthest stage is the one it is in)
      const top = Math.max(stage, int(d.t, 0, WYRM_STAGE, stage))
      const next = int(d.nx, 0, 65535, -1)
      const names = Object.create(null) as Record<string, string>
      if (d.nm && typeof d.nm === 'object') for (const [k, v] of Object.entries(d.nm).slice(0, TEAM_MAX + 1)) if (typeof v === 'string' && k.length <= 64) names[k] = v.slice(0, 32)
      const team = Array.isArray(d.tm) ? d.tm.filter((k): k is string => typeof k === 'string' && k.length > 0 && k.length <= 64 && k !== d.o).slice(0, TEAM_MAX) : []
      this.add(d.o, slot, {
        breaks: int(d.b, 0, 1e9, 0),
        stage,
        inStage,
        cycle: int(d.c, 1, 1e4, 1),
        last: int(d.l, 0, 65535, B.grass_block),
        recoveries: int(d.r, 0, 1e9, 0),
        sinceChest: int(d.sc, 0, 1e6, 0),
        next: next >= 0 && MOB_DEFS[next as MobTypeId] ? (next as MobTypeId) : null,
        top,
        topIn: stage === top ? inStage : int(d.ti, 0, 1e6, 0),
        team: [...new Set(team)],
        names
      })
    }
    // who is on whose team (a player on two: the first keeps them)
    for (const isle of this.islands.values())
      isle.team = isle.team.filter(k => {
        if (this.member.has(k)) return false
        this.member.set(k, isle)
        return true
      })
  }
}
