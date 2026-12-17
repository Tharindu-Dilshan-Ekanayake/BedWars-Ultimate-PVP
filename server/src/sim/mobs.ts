/**
 * Mob + item-entity simulation. Runs on the Colyseus server (authoritative
 * for multiplayer) and inside the browser for single player. Plain data, no
 * three.js. Block coordinates follow Minecraft: block (x, y, z) fills
 * [x, x+1) etc., so a mob standing on block g has its feet at y = g + 1.
 *
 * What each mob is and does comes from content/data/mobs.ts: its behaviour (ai), where it spawns
 * (monsters in darkness - night on the surface, caves at any time, never near bright light - by
 * biome; animals by day on their ground, in herds), what breeds it, tames it, what it lays or grows.
 *
 * Animals fed their food fall in love and find a partner: a baby comes along that grows up in 10
 * minutes. Animals follow a player holding their food. Wolves are tamed with bones: a tamed wolf
 * follows its owner (and jumps to them when far), sits / stands on a right-click, fights what its
 * owner fights. Shears take a sheep's wool (it grows back); chickens lay eggs; a big gloop dies into
 * two small ones. Fed, bred and tamed animals never despawn and are saved with the world (toJSON).
 */
import { BALANCE } from './content/data/balance.ts'
import { B, BLOCK_DEFS, LEAVES, LIGHT_EMIT, LIQUID, LOGS } from './blocks.ts'
import { EFFECT_REGISTRY, ITEM_REGISTRY, LOOT_REGISTRY, MOB_DATA, rollLoot, type MobAI, type MobSpawn } from './content/index.ts'
import { DAY_LENGTH, EYE_HEIGHT } from './constants.ts'
import { BIOME_NAMES, biomeAt, isMadeWorld, villageAt } from './worldgen.ts'
import { houseSpots } from './villages.ts'
import { KIND_CODE, SHAPE_KIND, SHAPE_OPEN } from './shapes.ts'
import { DRIFT_X0, DRIFT_Z0, crystalSpots, isDrift } from './drift.ts'
import { RAIL_BASE, RAIL_ENDS, RAIL_RISE, RAIL_SHAPE, isRail, railToward } from './rails.ts'
import { JOB_OF, PEDDLER_TRADES, hasTraded, loadTown, newTown, restock, saveTown, type Town, type TownSave } from './townsfolk.ts'
import { XP_ORB, splitOrbs } from './xp.ts'
import { precipAt } from './weather.ts'
import { findPath } from './pathfind.ts'
import { effectLevel, tickSeconds, type Effects } from './effects.ts'
import { COLORS, DYE_MIXES, type Color } from './content/data/building.ts'

/** what the simulation needs from the world (VoxelWorld provides it); seed: biomes for spawning */
export type SimWorld = {
  getBlock(x: number, y: number, z: number): number
  isSolid(x: number, y: number, z: number): boolean
  groundY(x: number, z: number, fromY: number): number
  topY(x: number, z: number): number
  skyExposed(x: number, y: number, z: number): boolean
  seed?: number
  /** world generation version (2: the finer biomes; 3: villages); missing = 1 */
  genVersion?: number
}

export const MobType = {
  zombie: 0,
  skeleton: 1,
  boomer: 2,
  cow: 3,
  pig: 4,
  sheep: 5,
  chicken: 6,
  deer: 7,
  wolf: 8,
  spider: 9,
  gloop: 10,
  small_gloop: 11,
  mummy: 12,
  frost_skeleton: 13,
  // content phase 9
  cinderwisp: 14,
  wailer: 15,
  ember_gloop: 16,
  small_ember_gloop: 17,
  ashen_husk: 18,
  // content phase 10
  townsfolk: 19,
  hollow: 20,
  marauder: 21,
  brute: 22,
  hexer: 23,
  hag: 24,
  tusker: 25,
  peddler: 26,
  // content phase 11
  cart: 27,
  chest_cart: 28,
  funnel_cart: 29,
  // content phase 12
  voidstalker: 30,
  void_wyrm: 31,
  ashen_revenant: 32,
  // horses
  horse: 33,
  cat: 34
} as const
/** bosses: never despawn; their health shows in a bar */
const BOSSES = new Set<number>([31, 32])
/** what goes after townsfolk (zombie kinds turn them hollow), and what townsfolk run from */
const HUNTERS = new Set<number>([0, 12, 20, 21, 22, 23, 25])
const ZOMBIES = new Set<number>([0, 12, 20])
const TOWNSFOLK = new Set<number>([19, 26])
const THREATS = new Set<number>([0, 12, 20, 21, 22, 23, 24, 25])
/** at most this many townsfolk per world (saved with it) */
export const TOWN_LIMIT = BALANCE.creatures.townsfolk
/** the Cinderlands' regions: only their own creatures spawn there */
const CINDER_BIOMES = new Set(['cinder_wastes', 'charwood', 'ash_dunes'])
export type MobTypeId = (typeof MobType)[keyof typeof MobType]

export type MobDef = {
  name: string
  hostile: boolean
  health: number
  /** blocks per second */
  speed: number
  width: number
  height: number
  /** melee damage (half hearts) */
  attack: number
  undead: boolean
  ai: MobAI
  /** burns in daylight */
  burns: boolean
  spawn?: MobSpawn
  breed: Set<string>
  tame?: { item: string; chance: number }
  splits?: { type: number; count: number }
  lays?: { item: string; seconds: number }
  shear?: { item: string; min: number; max: number; regrow: number }
  /** what its loot table can drop (for display; kill() rolls the table) */
  drops: { id: string; min: number; max: number }[]
  fireproof: boolean
  neutral: boolean
  flight?: { hover: number; damage: number; every: number; volley: number; big?: boolean; range: number; fx?: string }
  /** one of a raid */
  raider: boolean
}

/** mob stats and behaviour (content/data/mobs.ts) */
export const MOB_DEFS = Object.fromEntries(
  MOB_DATA.filter(Boolean).map(m => [
    m.type,
    {
      name: m.name,
      hostile: m.hostile,
      // monsters go down in fewer hits (BALANCE.combat.monsterHealth); the bosses keep theirs
      health: m.hostile && !BOSSES.has(m.type) ? Math.max(1, Math.round(m.health * BALANCE.combat.monsterHealth)) : m.health,
      speed: m.speed,
      width: m.width,
      height: m.height,
      attack: m.attack,
      undead: m.undead,
      ai: m.ai,
      burns: m.burns ?? m.undead,
      spawn: m.spawn,
      breed: new Set(m.breed ?? []),
      tame: m.tame,
      splits: m.splits,
      lays: m.lays,
      shear: m.shear,
      drops: (LOOT_REGISTRY.get(m.loot)?.entries ?? []).map(e => ({ id: e.item, min: e.min ?? 1, max: e.max ?? e.min ?? 1 })),
      fireproof: !!m.fireproof,
      neutral: !!m.neutral,
      flight: m.flight,
      raider: !!m.raider
    } satisfies MobDef
  ])
) as Record<MobTypeId, MobDef>

/** who can spawn where: monsters in the dark, animals by day */
const SPAWN_DARK = MOB_DATA.filter(m => m?.spawn?.dark).map(m => ({ type: m.type as MobTypeId, spawn: m.spawn! }))
const SPAWN_DAY = MOB_DATA.filter(m => m?.spawn && !m.spawn.dark).map(m => ({ type: m.type as MobTypeId, spawn: m.spawn! }))

/** melee damage by held item id (tool data, Java 1.9+ values); anything else is a fist */
export const WEAPON_DAMAGE: Record<string, number> = Object.fromEntries(
  [...ITEM_REGISTRY.values()].filter(i => i.attack !== undefined).map(i => [i.id, i.attack!])
)
export const weaponDamage = (itemId: string | null | undefined) =>
  (itemId && WEAPON_DAMAGE[itemId]) || 1

export type Mob = {
  id: number
  /** chasing round obstacles: the path's cells (flat x, y, z), the next one, when it was found and for which goal */
  path?: number[]
  pathI?: number
  pathAt?: number
  pathGX?: number
  pathGZ?: number
  /** a spider against a wall: seconds of grip left (it climbs while it lasts) */
  climb?: number
  type: MobTypeId
  x: number
  y: number
  z: number
  ry: number
  vy: number
  health: number
  dx: number
  dz: number
  moveTimer: number
  target: string | null
  fleeTimer: number
  attackCd: number
  fuse: number
  hurtAt: number
  /** the hit that started the current invulnerability (a harder hit in it does the difference) */
  lastDamage: number
  burning: boolean
  burnTimer: number
  /** set alight (Ember, Kindle) until this time */
  fireUntil: number
  /** the last player (or a tamed wolf's owner) who hurt it, and when: the kill's experience goes to them */
  lastBy: string
  lastByAt: number
  /** Plunder level of the weapon that last hit it (more drops) */
  plunder: number
  /** status effects from splash potions (poison, withering, regeneration, sluggishness) */
  fx?: Effects
  /** seconds to the next poison / withering / regeneration tick */
  fxTimer?: number
  bornAt: number
  /** below 0: a baby, that many seconds from growing up */
  age: number
  /** seconds left in love (fed: looking for a partner) */
  love: number
  /** seconds before it can breed again */
  breedCd: number
  /** tamed: its owner's key */
  owner: string | null
  sitting: boolean
  /** shorn: seconds until its wool is back (0 = woolly) */
  sheared: number
  /** seconds to its next egg */
  layTimer: number
  /** fed, bred or tamed: never despawns, saved with the world */
  keep: boolean
  /** wolves and spiders: seconds left being angry at `target` */
  angry: number
  /** seconds of hearts over it (just tamed) */
  hearts: number
  /** gloops and leaping spiders: the direction of the jump */
  hopX: number
  hopZ: number
  /** content phase 10: townsfolk, hollow townsfolk and the peddler: their work and trades */
  town?: Town
  /** a patrol's captain (killing it brings an Ill Omen) */
  captain?: boolean
  /** one of raid `raid` (it heads for the village and never despawns while it lasts) */
  raid?: number
  /** a hag's next drink (sim time) */
  drinkCd?: number
  /** the mob type that last bit it (a zombie's victim may rise hollow) */
  bitten?: number
  /** a hollow townsperson being cured: seconds left */
  curing?: number
  /** townsfolk: seconds to the next look at their work */
  think?: number
  /**
   * content phase 12: the Void Wyrm's flight: circling, diving at a player, climbing back. cx, cy, cz:
   * the middle and height it circles (One Block: an island's block; missing: the Drift's spires)
   */
  wyrm?: { mode: 0 | 1 | 2; t: number; a: number; target: string | null; cx?: number; cy?: number; cz?: number }
  /** One Block: the owner of the island that sent it (a wave's monster, the Wyrm): it does not burn by day */
  isle?: string
  /** content phase 11: a cart's motion, its rider (player id) and its container key ("c..." in the chest store) */
  cart?: { vx: number; vy: number; vz: number; rider: string | null; key?: string }
  /** sheep: its wool colour (index into COLORS; 0 = white) */
  color?: number
  /** the highest point of the current fall (fall damage on landing) */
  fallFrom?: number
  /**
   * its land was not loaded (or it came from a save): set down on the ground under it once the land is
   * there, no fall (tickMob)
   */
  settle?: boolean
  /** a wild wolf's quarry (a mob id) */
  prey?: number
  /** an idle animal watches a nearby player until then (sim time) */
  lookUntil?: number
  /** a sheep with its head down in the grass: seconds left */
  graze?: number
  /** fed by hand: seconds left eating it, head down, standing still */
  munch?: number
  /** a wild wolf's meal: the meat its kill dropped (an item entity id), and until when it tries to reach it */
  meal?: number
  mealUntil?: number
  /** a horse: saddled (a tamed one can be ridden), and who rides it (a player id) */
  saddle?: boolean
  rider?: string
}

/** what a single item carries besides its id and count (wear, enchantments, an anvil name) */
export type ItemExtra = { damage?: number; ench?: Record<string, number>; name?: string; work?: number; trim?: string }
/** a stack to drop: an id and count, maybe with its extras */
export type ItemDrop = { id: string; count: number } & ItemExtra

export type ItemEntity = {
  id: number
  x: number
  y: number
  z: number
  vy: number
  /** item id (XP_ORB: an experience orb, count = its points) */
  item: string
  count: number
  bornAt: number
  pickupAt: number
  /** a single item's wear, enchantments and name (kept when picked up again) */
  extra?: ItemExtra
  /** thrown out sideways (a dropper): blocks per second, slowing on the ground */
  vx?: number
  vz?: number
}

/** what hurt a player (armour enchantments reduce some kinds more) */
export type HurtKind = 'melee' | 'arrow' | 'blast' | 'fire'
/** experience orbs fly to a player this close */
const ORB_PULL = 7

/**
 * x, y, z = the player's eye (camera) position; ry = the yaw they look at (sin ry, cos ry). key: who
 * they are for good (an account; owners of tamed wolves); held: the item in their hand (animals follow
 * their food).
 */
export type SimPlayer = { id: string; x: number; y: number; z: number; dead: boolean; ry?: number; key?: string; held?: string; hidden?: boolean; push?: [number, number]; creative?: boolean }

/** what a right-click on a mob did with the held item: use one up, wear it, or nothing */
export type MobUse = 'take' | 'wear' | 'none' | 'milk' | 'trade' | 'ride' | 'open' | null

/**
 * a saved mob (kept animals, townsfolk); tw: a townsperson's trades, cu: curing seconds left. The
 * entry with t = -1 is the record of the villages townsfolk already moved into (vl).
 */
export type SavedMob = { t: number; x: number; y: number; z: number; ry: number; h: number; a: number; o: string | null; s: boolean; sh: number; tw?: TownSave; cu?: number; vl?: string[]; ck?: string; wd?: boolean; wc?: number; sd?: boolean }

/** state bits sent to browsers (network state `flags`) */
export const FLAG_BABY = 1
export const FLAG_TAMED = 2
export const FLAG_SITTING = 4
export const FLAG_SHEARED = 8
export const FLAG_LOVE = 16
export const FLAG_ANGRY = 32
/** content phase 10: a patrol's captain (a banner on its back); a hollow townsperson being cured (it shakes) */
export const FLAG_CAPTAIN = 64
export const FLAG_CURING = 128
/** network state `v`: a townsperson's profession + 1 (low 4 bits) and level - 1 (above); 0 = none; a sheep's wool colour (low 4 bits), grazing (VARIANT_GRAZE) */
export const mobVariant = (m: Mob) =>
  m.town && m.town.prof >= 0 ? (m.town.prof + 1) | ((m.town.level - 1) << 4) : (m.color ?? 0) | ((m.graze && m.graze > 0) || (m.munch && m.munch > 0) ? VARIANT_GRAZE : 0) | (m.saddle ? VARIANT_SADDLE : 0)
/** in an animal's `v`: its head is down, grazing or eating from a hand (a horse's coat, like a sheep's wool, is the low 4 bits) */
export const VARIANT_GRAZE = 16
/** in a horse's `v`: it wears a saddle */
export const VARIANT_SADDLE = 32
/** horse coats (`color` 0-7): chestnut, bay, black, white, grey, palomino, dun, pinto */
export const HORSE_COATS = 8
/** cat coats (`color` 0-7): tabby, ginger, black, white, pointed, calico, tuxedo, blue */
export const CAT_COATS = 8
/** how much faster than its own pace a ridden horse goes (2.6 x 2.8: about 7 blocks a second) */
const GALLOP = 2.8
/** how long an animal fed by hand eats, head down */
const MUNCH_SECONDS = 1.3
/** a sheep's wool item */
export const woolOf = (m: Mob) => `${COLORS[m.color ?? 0] ?? 'white'}_wool`
/** raw meat that comes out cooked when the animal dies burning (Java: Fire Aspect, lava) */
const COOKED: Record<string, string> = { beef: 'cooked_beef', porkchop: 'cooked_porkchop', mutton: 'cooked_mutton', raw_chicken: 'cooked_chicken', venison: 'cooked_venison' }
export const mobFlags = (m: Mob) =>
  (m.age < 0 ? FLAG_BABY : 0) |
  (m.owner ? FLAG_TAMED : 0) |
  (m.sitting ? FLAG_SITTING : 0) |
  (m.sheared > 0 ? FLAG_SHEARED : 0) |
  (m.love > 0 || m.hearts > 0 ? FLAG_LOVE : 0) |
  (m.angry > 0 ? FLAG_ANGRY : 0) |
  (m.captain ? FLAG_CAPTAIN : 0) |
  (m.curing ? FLAG_CURING : 0)

/** a mob can be hurt again this long after a hit (BALANCE.combat; Java: 10 ticks, 0.5 s) */
const MOB_IFRAMES = BALANCE.combat.mobHitCooldown
/** a baby grows up in this long; love lasts; then a pause before breeding again (Java: 5 min) */
const BABY_SECONDS = BALANCE.creatures.babySeconds
const LOVE_SECONDS = BALANCE.creatures.loveSeconds
const BREED_COOLDOWN = BALANCE.creatures.breedCooldown
/** at most this many kept (fed / bred / tamed) mobs per world */
export const KEEP_LIMIT = BALANCE.creatures.keptAnimals
/** a tamed wolf is tougher */
const TAMED_HEALTH = 20
/** the walking monsters that swim (zombie kinds, skeletons, boomers, spiders, raiders, hexers, hags); tamed pets too */
const SWIM_AIS = new Set<string>(['melee', 'archer', 'boomer', 'spider', 'hexer', 'hag'])
/** swimming: this share of its land pace */
const SWIM_PACE = 0.65
/** out of the water onto a bank this high (it heaves itself out) */
const SWIM_STEP = 1.9
/** spiders: the highest wall their paths go up, and how fast they climb (blocks / s) */
const SPIDER_CLIMB = 8
const CLIMB_SPEED = 2.4
/** how long a tamed wolf goes after a player who fought its owner (s) */
const PET_GRUDGE = 30
/** boomers keep this far from a cat (blocks) */
const CAT_SCARE = 6
/** animals notice a player holding their food this far away */
const TEMPT_RANGE = 8

export type SimEvents = {
  onHurt(playerId: string, amount: number, x: number, z: number, kind?: HurtKind, mobId?: number): void
  /** a boomer burst: blocks to remove (caller applies them to the world) */
  onExplosion(x: number, y: number, z: number, blocks: { x: number; y: number; z: number; type: number }[]): void
  /** a player touches an item entity (or an experience orb): returns how many they took (inventory room) */
  onPickup(playerId: string, item: string, count: number, extra?: ItemExtra): number
  /** content phase 9: a fireball flies from (fx..) to (tx..) in t s (big: a wailer's, it bursts) */
  onFireball?(fx: number, fy: number, fz: number, tx: number, ty: number, tz: number, t: number, big: boolean): void
  /** a player gets a lasting effect from the world (a wailer's wail: darkness; level: amplifier, -1 = one more than now) */
  onEffect?(playerId: string, effect: string, seconds: number, level?: number): void
  /** a player (or their wolf) brought a creature down; a player tamed one (achievements, jobs) */
  onKill?(playerId: string, type: number): void
  onTame?(playerId: string, type: number): void
  /** a player fed or tried to tame an animal where no more may be kept (roomToKeep): the food stays theirs */
  onFull?(x: number, z: number): void
  /** content phase 10: something to see and hear: fangs (a hexer's, at x y z), drink (a hag), cure / cured, work (found work), convert (risen hollow), horn (a raid comes), victory, peddler */
  onSpell?(kind: string, x: number, y: number, z: number): void
  /** content phase 11: a player got onto a cart (mobId) or off it (null) */
  onRide?(playerId: string, mobId: number | null): void
  /** a sheep ate the grass at (x, y, z): the block becomes `to` (dirt under a grass block; air for a tuft) */
  onGraze?(x: number, y: number, z: number, to: number): void
  /** content phase 12: the Void Wyrm fell (the exit gate rises) */
  onWyrmDead?(x: number, y: number, z: number): void
  /** One Block: the Void Wyrm circling an island fell (isle: the island's owner) */
  onIsleWyrmDead?(isle: string, x: number, y: number, z: number): void
  /** a cart with a chest or funnel broke: its container (key) spills */
  onCartGone?(key: string, x: number, y: number, z: number): void
  /** a hag's potion flies (t s; colour of its effect) */
  onThrow?(fx: number, fy: number, fz: number, tx: number, ty: number, tz: number, t: number, color: string): void
  /** an arrow flies (t = flight seconds; a player's arrow arcs) */
  onArrow(fx: number, fy: number, fz: number, tx: number, ty: number, tz: number, t?: number): void
}

/** a player's arrow on its way: lands at `at` (hits the mob if it is still there, else drops) */
type Shot = { at: number; mobId: number; damage: number; x: number; y: number; z: number; fromX: number; fromZ: number; by: string; drop: boolean; fire: boolean; knock: number }
/** a player's bow enchantments on a shot: Kindle (burning arrow), Thrust (knockback blocks) */
export type ShotExtra = { fire?: boolean; knock?: number }

export type SimOptions = {
  maxHostile: number
  maxPassive: number
  /** monsters in the whole world at most (Boxity events may raise it with maxHostile: GameSession.setKnobs) */
  hostilePerWorld: number
  despawnDistance: number
  random?: () => number
}

const DEFAULTS: SimOptions = { maxHostile: BALANCE.creatures.maxHostile, maxPassive: BALANCE.creatures.maxPassive, hostilePerWorld: BALANCE.creatures.hostilePerWorld, despawnDistance: BALANCE.creatures.despawnDistance }

const GRAVITY = 25
/** path searches the whole sim may make per tick (each a fraction of a ms); a mob keeps its path for PATH_KEEP s */
const PATH_SEARCHES_PER_TICK = 4
const PATH_KEEP = 1.2
/** monsters notice a player this far off when they can see them (or this close through walls), and follow
 *  them this far (Java: 35 for a zombie) */
const NOTICE_SEEN = 24
const NOTICE_NEAR = 8
const FOLLOW = 32
/**
 * A player who just came into the world or back from the dead: the monsters within SAFE_CLEAR blocks vanish
 * in a puff, nothing already flying at them lands, and no monster comes for them or spawns within
 * SAFE_NO_SPAWN blocks while they find their feet: SAFE_SECONDS at least, then until they walk SAFE_ROAM
 * blocks off the spot (SAFE_MOST at most: a slow phone still loading the world keeps its calm), or strike
 * something themselves. The spot stays a haven: no monster spawns within HAVEN blocks of it again.
 */
const SAFE_CLEAR = 32
const SAFE_NO_SPAWN = 32
const SAFE_SECONDS = 6
const SAFE_MOST = 20
const SAFE_ROAM = 6
const HAVEN = 24
/** havens remembered (the latest spots players came in or back at) */
const HAVENS_KEPT = 16
/** monsters' damage (BALANCE.combat.monsterDamage; the bosses hit as hard as listed) */
const MONSTER_DAMAGE = BALANCE.combat.monsterDamage
/** zombies close to one that is hit join in (Java: reinforcements) */
const RALLY = 12
const ITEM_LIFETIME = 300 // Java: 5 minutes
const BOOMER_FUSE = 1.5
const BOOMER_RADIUS = 3

/** a raid on a village: waves of raiders, one after another */
export type Raid = { id: number; village: string; x: number; z: number; level: number; wave: number; waves: number; state: 'wait' | 'fight' | 'won' | 'lost'; timer: number; idle: number; raiders: number[]; total: number }
/** what a player near a raid sees */
export type RaidInfo = { wave: number; waves: number; left: number; state: Raid['state'] }
/** each wave: [mob type, how many] (marauder 21, brute 22, hexer 23, hag 24, tusker 25) */
const WAVES: [number, number][][] = [
  [[21, 3], [22, 1]],
  [[21, 3], [22, 2], [24, 1]],
  [[21, 3], [22, 2], [23, 1], [25, 1]],
  [[21, 4], [22, 3], [24, 1], [25, 1]],
  [[21, 4], [22, 3], [23, 1], [24, 1], [25, 1]],
  [[21, 5], [22, 3], [23, 2], [24, 1], [25, 1]],
  [[21, 5], [22, 4], [23, 2], [24, 2], [25, 2]]
]
/** where patrols roam */
const PATROL_BIOMES = new Set(['plains', 'meadow', 'desert', 'snowy', 'forest', 'autumn_forest', 'mountains', 'canyon'])

export class MobSim {
  constructor(world: SimWorld, events: SimEvents, options: Partial<SimOptions> = {}) {
    this.world = world
    this.events = events
    this.options = { ...DEFAULTS, ...options }
    this.random = options.random ?? Math.random
  }

  world: SimWorld
  events: SimEvents
  options: SimOptions
  random: () => number
  mobs = new Map<number, Mob>()
  items = new Map<number, ItemEntity>()
  time = 0
  isDay = true
  /** how hard it rains (sim/weather.ts; the session sets it): rain puts out the burning undead */
  wet = 0
  /**
   * A Peaceful world (chosen when it was made; the session sets it once, before anything spawns):
   * no monster ever comes into it, from anywhere (spawning, patrols, raids, saves); the bosses still
   * wait where they always do (the Void Wyrm in the Drift, the Ashen Revenant if summoned).
   */
  peaceful = false
  private nextId = 1
  private spawnTimer = 0
  /** path searches left this tick */
  private pathBudget = PATH_SEARCHES_PER_TICK
  private arrows: { at: number; playerId: string; amount: number; x: number; z: number; kind?: HurtKind; mobId?: number; tx?: number; ty?: number; tz?: number; effect?: string; fx?: string }[] = []
  /** fireballs about to leave their flyer (a volley goes one after another) */
  private launches: { at: number; mobId: number; targetId: string; damage: number; big: boolean; fx?: string }[] = []
  private shots: Shot[] = []
  /** what each player last fought (player key -> mob id): their tamed wolves go for it */
  private foes = new Map<string, number>()
  /** a player each player last fought (player key -> that player's id, until when): their tamed wolves go for them */
  private playerFoes = new Map<string, { id: string; until: number }>()
  /** may a tamed wolf bite this player now? (the session: not while their spawn guard lasts) */
  canBite: (playerId: string) => boolean = () => true
  /** One Block: cells nobody walks up onto (an island's block: it stays free to break); null: none */
  noStand: ((x: number, y: number, z: number) => boolean) | null = null
  /**
   * One Block: how many more animals may be kept at (x, z): the island's own room (ISLE_KEEP), not the
   * world's; null there (or no hook): the world's KEEP_LIMIT
   */
  keepRoomAt: ((x: number, z: number) => number | null) | null = null
  /** players finding their feet after a (re)spawn (safeSpawn): the calm's earliest and latest end (sim time), the
   *  spots (x, z pairs: a multiplayer respawn gives the spawn spot and the bed, the player is back at either) */
  private safe = new Map<string, { soft: number; until: number; spots: number[] }>()
  /** spots players came into the world or back from the dead at: monsters never spawn near them */
  private havens: { x: number; z: number }[] = []
  /** villages townsfolk already moved into (ids) */
  populated = new Set<string>()
  raids: Raid[] = []
  private nextRaid = 1
  private townTimer = 0
  private patrolTimer = 360
  private peddlerTimer = 300
  // a mob's move this tick (no allocation)
  private mx = 0
  private mz = 0
  private sp = 1

  // ------------------------------------------------------------ public

  /** rain falls on this mob now (not in dry lands, not snow) */
  private rainedOn(mob: Mob) {
    const seed = this.world.seed
    return this.wet > 0.3 && seed !== undefined && precipAt(seed, mob.x, mob.y, mob.z, this.world.genVersion ?? 1) === 'rain'
  }

  /**
   * A player comes into the world, or back from the dead, at (x, z): the wandering monsters about the
   * spot vanish in a puff (a calm neutral one stays; raiders, bosses and kept ones stay too, but leave the
   * player be), whatever was after the player forgets them, and nothing already flying at them lands.
   * No monster goes for them or spawns close for `seconds`, then until they walk off the spot (at most
   * SAFE_MOST; endSafe: they struck something themselves); the spot stays a haven.
   */
  safeSpawn(playerId: string, x: number, z: number, seconds = SAFE_SECONDS) {
    const soft = this.time + seconds
    const now = this.safe.get(playerId)
    if (now && now.soft === soft) now.spots.push(x, z)
    else this.safe.set(playerId, { soft, until: this.time + Math.max(seconds, SAFE_MOST), spots: [x, z] })
    let known = false
    for (const h of this.havens) if ((h.x - x) * (h.x - x) + (h.z - z) * (h.z - z) < 64) known = true
    if (!known) {
      this.havens.push({ x, z })
      if (this.havens.length > HAVENS_KEPT) this.havens.shift()
    }
    const r2 = SAFE_CLEAR * SAFE_CLEAR
    for (const [id, m] of this.mobs) {
      if (m.target === playerId) {
        m.target = null
        m.path = undefined
        m.fuse = 0
      }
      const def = MOB_DEFS[m.type]
      if (!def.hostile || m.keep || m.raid || m.owner || BOSSES.has(m.type) || (def.neutral && m.angry <= 0)) continue
      const dx = m.x - x
      const dz = m.z - z
      if (dx * dx + dz * dz > r2) continue
      this.mobs.delete(id)
      this.events.onSpell?.('poof', m.x, m.y + def.height * 0.5, m.z)
    }
    for (let i = this.arrows.length - 1; i >= 0; i--) if (this.arrows[i].playerId === playerId) this.arrows.splice(i, 1)
    for (let i = this.launches.length - 1; i >= 0; i--) if (this.launches[i].targetId === playerId) this.launches.splice(i, 1)
  }

  /** is this player still in the calm after a (re)spawn? */
  isSafe(playerId: string) {
    const s = this.safe.get(playerId)
    return s !== undefined && s.until > this.time
  }

  /** the calm after a (re)spawn ends early (the player struck a creature or shot) */
  endSafe(playerId: string) {
    this.safe.delete(playerId)
  }

  /** within HAVEN blocks of a spot a player came into the world or back at */
  private nearHaven(x: number, z: number) {
    for (const h of this.havens) {
      const dx = h.x - x
      const dz = h.z - z
      if (dx * dx + dz * dz < HAVEN * HAVEN) return true
    }
    return false
  }

  /** something solid over the cell besides a tree (a cave's or a house's roof; leaves let the daylight through) */
  private roofed(x: number, y: number, z: number) {
    const w = this.world
    const top = w.topY(x, z)
    for (let yy = y + 1; yy <= top; yy++) {
      const id = w.getBlock(x, yy, z)
      if (!LEAVES[id] && !LOGS[id] && w.isSolid(x, yy, z)) return true
    }
    return false
  }

  tick(dt: number, players: SimPlayer[], isDay: boolean) {
    this.time += dt
    this.isDay = isDay
    const alive = players.filter(p => !p.dead)
    // monsters never go for a player in creative, nor one finding their feet after a (re)spawn (the same
    // array every tick): that calm ends at its latest time, or once its first seconds are over and the
    // player has walked off the spot (or is gone)
    if (this.safe.size)
      for (const [id, s] of this.safe) {
        if (s.until <= this.time) this.safe.delete(id)
        else if (s.soft <= this.time) {
          const p = alive.find(q => q.id === id)
          let near = false
          if (p)
            for (let i = 0; i < s.spots.length; i += 2) {
              const dx = p.x - s.spots[i]
              const dz = p.z - s.spots[i + 1]
              if (dx * dx + dz * dz <= SAFE_ROAM * SAFE_ROAM) near = true
            }
          if (!near) this.safe.delete(id)
        }
      }
    this.prey.length = 0
    for (const p of alive) if (!p.creative && !this.safe.has(p.id)) this.prey.push(p)

    this.pathBudget = PATH_SEARCHES_PER_TICK
    this.spawnTimer -= dt
    if (this.spawnTimer <= 0) {
      this.spawnTimer = 1.5
      // a try for each player (up to 4), two at night: every player's nights are dangerous, not one world's
      const tries = Math.min(alive.length, 4) * (this.isDay ? 1 : 2)
      for (let i = 0; i < tries; i++) this.trySpawn(alive)
      this.despawnFar(players)
    }

    // townsfolk move into villages players come to; now and then a patrol or the peddler
    this.townTimer -= dt
    if (this.townTimer <= 0) {
      this.townTimer = 2
      this.populate(alive)
      this.visitors(alive)
      this.driftWatch(alive)
    }
    if (this.raids.length) this.tickRaids(dt, alive)

    for (const mob of this.mobs.values()) this.tickMob(mob, dt, alive)
    this.tickItems(dt, alive)

    for (let i = this.arrows.length - 1; i >= 0; i--) {
      const a = this.arrows[i]
      if (this.time >= a.at) {
        this.arrows.splice(i, 1)
        if (a.kind === 'blast' && a.tx !== undefined) {
          // a big fireball bursts: everyone close to where it lands
          for (const q of alive) {
            const d = Math.hypot(q.x - a.tx, q.y - EYE_HEIGHT + 0.9 - a.ty!, q.z - a.tz!)
            if (d < 3.5) {
              this.events.onHurt(q.id, Math.round(a.amount * (1 - d / 3.5)), a.tx, a.tz!, a.fx ? 'blast' : 'fire', a.mobId)
              // a withering bolt withers
              if (a.fx) this.events.onEffect?.(q.id, a.fx, 8)
            }
          }
          continue
        }
        const p = alive.find(p => p.id === a.playerId)
        // a fireball (fangs, a hag's potion) misses a player who stepped aside
        if (!p || (a.tx !== undefined && Math.hypot(p.x - a.tx, p.z - a.tz!) >= 1.8)) continue
        if (a.effect) this.events.onEffect?.(p.id, a.effect, a.amount)
        else this.events.onHurt(p.id, a.amount, a.x, a.z, a.kind ?? 'arrow', a.mobId)
      }
    }

    for (let i = this.launches.length - 1; i >= 0; i--) {
      const l = this.launches[i]
      if (this.time < l.at) continue
      this.launches.splice(i, 1)
      const mob = this.mobs.get(l.mobId)
      const p = alive.find(p => p.id === l.targetId)
      if (!mob || !p) continue
      const def = MOB_DEFS[mob.type]
      const fy = mob.y + def.height * 0.5
      const ty = p.y - 0.6
      const d = Math.hypot(p.x - mob.x, ty - fy, p.z - mob.z)
      const t = d / (l.big ? 11 : 15)
      this.events.onFireball?.(mob.x, fy, mob.z, p.x, ty, p.z, t, l.big)
      this.arrows.push({ at: this.time + t, playerId: p.id, amount: this.harm(mob, l.damage), x: mob.x, z: mob.z, kind: l.big ? 'blast' : 'fire', mobId: mob.id, tx: p.x, ty, tz: p.z, fx: l.fx })
      // a wailer's wail darkens the eyes of everyone near
      if (l.big && !l.fx && mob.type === MobType.wailer) for (const q of alive) if (dist2(q, mob) < 20 * 20) this.events.onEffect?.(q.id, 'darkness', 5)
    }

    for (let i = this.shots.length - 1; i >= 0; i--) {
      const s = this.shots[i]
      if (this.time < s.at) continue
      this.shots.splice(i, 1)
      const mob = s.mobId >= 0 ? this.mobs.get(s.mobId) : undefined
      // it flew for a while: the mob must still be about where it was aimed
      if (mob && Math.abs(mob.x - s.x) < 1.5 && Math.abs(mob.z - s.z) < 1.5) {
        if (s.fire) mob.fireUntil = Math.max(mob.fireUntil, this.time + 5)
        this.hurtMob(mob, s.damage, s.by, mob.x - s.fromX, mob.z - s.fromZ, s.knock)
      } else if (s.drop) this.spawnItems(s.x, s.y, s.z, [{ id: 'arrow', count: 1 }], 0.2)
    }
  }

  /**
   * A player hits a mob (damage after the swing's strength). Returns false when out of reach,
   * unknown, the player's own pet, or the mob shrugged it off (still invulnerable from a harder hit).
   */
  attack(player: SimPlayer, mobId: number, damage: number, knock = 1, extra?: { plunder?: number; fire?: number }) {
    const mob = this.mobs.get(mobId)
    if (!mob || player.dead) return false
    const key = player.key ?? player.id
    if (mob.owner === key) return false
    const dx = mob.x - player.x
    const dz = mob.z - player.z
    const dy = mob.y + MOB_DEFS[mob.type].height / 2 - player.y
    const reach = 5 + MOB_DEFS[mob.type].width / 2
    if (dx * dx + dz * dz + dy * dy > reach * reach) return false
    const plunderBefore = mob.plunder
    mob.plunder = extra?.plunder ?? 0
    if (extra?.fire) mob.fireUntil = Math.max(mob.fireUntil, this.time + extra.fire)
    const hit = this.hurtMob(mob, damage, player.id, dx, dz, 0.8 * knock)
    if (!hit) mob.plunder = plunderBefore
    // the player's wolves join in
    if (hit && this.mobs.has(mobId)) this.foes.set(key, mobId)
    return hit
  }

  /**
   * Hurt a mob from a direction (knocked `knock` blocks away). Within half a second of a hit only a
   * harder one counts, and only by the difference (Java). Wolves call their pack; spiders get angry.
   */
  hurtMob(mob: Mob, damage: number, by: string, dirX: number, dirZ: number, knock: number) {
    if (damage <= 0) return false
    let amount = damage
    if (this.time - mob.hurtAt < MOB_IFRAMES) {
      if (damage <= mob.lastDamage) return false
      amount = damage - mob.lastDamage
    } else mob.hurtAt = this.time
    mob.lastDamage = damage
    mob.health -= amount
    mob.sitting = false
    if (by) {
      mob.lastBy = by
      mob.lastByAt = this.time
    }
    const len = Math.hypot(dirX, dirZ) || 1
    const def = MOB_DEFS[mob.type]
    if (knock > 0 && def.ai !== 'cart' && !BOSSES.has(mob.type)) {
      this.moveTo(mob, mob.x + (dirX / len) * knock, mob.z + (dirZ / len) * knock, true)
      // a hit lifts it off its feet a little (Java), not for flyers
      if (def.ai !== 'flyer' && mob.y <= this.world.groundY(Math.floor(mob.x), Math.floor(mob.z), mob.y + 0.5) + 1.01) mob.vy = Math.max(mob.vy, 5.5)
    }
    // a voidstalker hit blinks away (and comes back for whoever hit it)
    if (mob.type === MobType.voidstalker && mob.health - amount > 0 && this.random() < 0.7) this.blink(mob)
    if (by && !mob.owner) mob.target = by
    // a zombie hit calls the others near it (those not already after someone)
    if (by && ZOMBIES.has(mob.type))
      for (const o of this.mobs.values())
        if (o !== mob && !o.target && ZOMBIES.has(o.type) && !o.owner && dist2(o, mob) < RALLY * RALLY) o.target = by
    if (def.ai === 'passive' || def.ai === 'townsfolk' || def.ai === 'cat') mob.fleeTimer = 4
    if (mob.graze) mob.graze = 0
    if (mob.munch) mob.munch = 0
    if (def.ai === 'spider') mob.angry = 30
    // a neutral one hit: it and its kind close by turn on the attacker
    if (def.neutral && by) {
      mob.angry = 40
      for (const o of this.mobs.values()) if (o.type === mob.type && dist2(o, mob) < 16 * 16) {
        o.angry = 40
        o.target = by
      }
    }
    if (def.ai === 'wolf' && !mob.owner) {
      // the whole pack nearby turns on whoever hit one of them
      for (const w of this.mobs.values())
        if (w.type === mob.type && !w.owner && dist2(w, mob) < 12 * 12) {
          w.angry = 30
          w.target = by
        }
    }
    if (mob.health <= 0) this.kill(mob)
    return true
  }

  /**
   * A right-click on a mob with the held item: shears shear, a taming item tames (by chance), food
   * makes an animal fall in love (a baby grows faster), a tamed wolf's owner feeds it or makes it sit.
   */
  interact(player: SimPlayer, mobId: number, held: string | undefined): MobUse {
    const mob = this.mobs.get(mobId)
    if (!mob || player.dead) return null
    const def = MOB_DEFS[mob.type]
    const dx = mob.x - player.x
    const dz = mob.z - player.z
    const dy = mob.y + def.height / 2 - player.y
    if (dx * dx + dz * dz + dy * dy > 5 * 5) return null
    const key = player.key ?? player.id
    // carts: get on (or off) a plain one; open one with a chest or a funnel
    // horses: off again; a tamed one's owner saddles it, feeds it, rides it (a wild one: apples tame it, by chance)
    if (mob.type === MobType.horse) {
      if (mob.rider === player.id) {
        mob.rider = undefined
        this.events.onRide?.(player.id, null)
        return 'none'
      }
      if (mob.owner) {
        if (mob.owner !== key) return null
        if (held && def.breed.has(held)) {
          if (mob.health < def.health) {
            mob.health = Math.min(def.health, mob.health + 4)
            mob.munch = MUNCH_SECONDS
            return 'take'
          }
          if (!this.feed(mob)) return null
          mob.munch = MUNCH_SECONDS
          return 'take'
        }
        if (mob.age < 0) return null
        if (held === 'saddle' && !mob.saddle) {
          mob.saddle = true
          return 'take'
        }
        if (!mob.saddle || mob.rider) return null
        for (const o of this.mobs.values()) {
          if (o.cart?.rider === player.id) o.cart.rider = null
          if (o.rider === player.id) o.rider = undefined
        }
        mob.rider = player.id
        mob.graze = 0
        mob.fleeTimer = 0
        this.events.onRide?.(player.id, mob.id)
        return 'ride'
      }
    }
    if (def.ai === 'cart' && mob.cart) {
      if (mob.type !== MobType.cart) return 'open'
      if (mob.cart.rider === player.id) {
        mob.cart.rider = null
        this.events.onRide?.(player.id, null)
        return 'none'
      }
      if (mob.cart.rider) return null
      for (const o of this.mobs.values()) if (o.cart?.rider === player.id) o.cart.rider = null
      mob.cart.rider = player.id
      this.events.onRide?.(player.id, mob.id)
      return 'ride'
    }
    // townsfolk with work (and the peddler) trade; one without shakes its head
    if (def.ai === 'townsfolk') {
      if (mob.fleeTimer > 0) return null
      if (mob.type === MobType.peddler || (mob.town && mob.town.prof >= 0)) {
        mob.ry = Math.atan2(-dx, -dz)
        return 'trade'
      }
      return 'none'
    }
    // a hollow townsperson weakened (a splash of Frailty) and given a gilded apple is cured in a while
    if (mob.type === MobType.hollow && held === 'gilded_apple' && !mob.curing && mob.fx && effectLevel(mob.fx, 'weakness', this.time)) {
      mob.curing = BALANCE.townsfolk.cureSeconds + this.random() * BALANCE.townsfolk.cureExtra
      mob.keep = true
      this.events.onSpell?.('cure', mob.x, mob.y + 1, mob.z)
      return 'take'
    }
    // a bucket milks a grown cow
    if (held === 'bucket' && mob.type === MobType.cow && mob.age >= 0) return 'milk'
    // a dye colours a sheep's wool (it keeps it: shorn wool and its lambs follow it)
    if (mob.type === MobType.sheep && held?.endsWith('_dye')) {
      const c = COLORS.indexOf(held.slice(0, -4) as Color)
      if (c < 0 || c === (mob.color ?? 0)) return null
      mob.color = c
      mob.keep = mob.keep || this.roomToKeep(mob.x, mob.z)
      return 'take'
    }
    if (held === 'shears' && def.shear && mob.sheared <= 0 && mob.age >= 0) {
      mob.sheared = def.shear.regrow * (0.8 + this.random() * 0.4)
      const n = def.shear.min + Math.floor(this.random() * (def.shear.max - def.shear.min + 1))
      this.spawnItems(mob.x, mob.y + def.height * 0.7, mob.z, [{ id: mob.type === MobType.sheep ? woolOf(mob) : def.shear.item, count: n }], 0.3)
      if (mob.graze) mob.graze = 0
      return 'wear'
    }
    if (mob.owner) {
      if (mob.owner !== key) return null
      if (held && def.breed.has(held)) {
        // it eats from the hand: its head goes down for a moment
        if (mob.health < this.petHealth(mob)) {
          mob.health = Math.min(this.petHealth(mob), mob.health + 4)
          mob.graze = 1.4
          return 'take'
        }
        if (!this.feed(mob)) return null
        mob.graze = 1.4
        return 'take'
      }
      mob.sitting = !mob.sitting
      mob.target = null
      return 'none'
    }
    if (def.tame && held === def.tame.item && mob.angry <= 0) {
      if (!this.roomOrSay(mob.x, mob.z)) return null
      if (this.random() < def.tame.chance) {
        mob.owner = key
        mob.keep = true
        this.events.onTame?.(player.id, mob.type)
        // a tamed wolf sits and toughens; a cat sits; a horse just trusts its owner
        if (mob.type !== MobType.horse) {
          mob.sitting = true
          mob.health = this.petHealth(mob)
        }
        mob.target = null
        mob.hearts = 3
      }
      return 'take'
    }
    // an animal fed by hand eats it: head down a moment (a chicken pecks it)
    if (held && def.breed.has(held) && def.ai !== 'wolf' && def.ai !== 'cat') {
      if (!this.feed(mob)) return null
      if (def.ai === 'passive') mob.munch = MUNCH_SECONDS
      return 'take'
    }
    return null
  }

  /** food for an animal: a baby grows faster, an adult falls in love (not again too soon) */
  private feed(mob: Mob) {
    const keep = mob.keep || this.roomToKeep(mob.x, mob.z)
    if (mob.age < 0) {
      mob.age *= 0.9
      mob.keep = keep
      return true
    }
    if (mob.love > 0 || mob.breedCd > 0) return false
    // no room here for the young it would have: it does not eat (One Block's panel says the island is full)
    if (!this.roomOrSay(mob.x, mob.z)) return false
    mob.love = LOVE_SECONDS
    mob.keep = keep
    return true
  }

  /** room to keep one more animal at (x, z): the world's KEEP_LIMIT, or One Block's island's (keepRoomAt) */
  private roomToKeep(x: number, z: number) {
    const room = this.keepRoomAt?.(x, z)
    return room !== null && room !== undefined ? room > 0 : this.keptCount() < KEEP_LIMIT
  }

  /** roomToKeep for a player's feeding or taming: no room, and they are told (onFull) */
  private roomOrSay(x: number, z: number) {
    if (this.roomToKeep(x, z)) return true
    this.events.onFull?.(x, z)
    return false
  }

  /** kept animals (townsfolk have their own limit) */
  private keptCount() {
    let n = 0
    for (const m of this.mobs.values()) if (m.keep && !m.town && !m.cart) n++
    return n
  }

  private townCount() {
    let n = 0
    for (const m of this.mobs.values()) if (m.town && m.keep) n++
    return n
  }

  /** every mob's box (arrow tests); babies are half size */
  *boxes() {
    for (const m of this.mobs.values()) {
      const d = MOB_DEFS[m.type]
      const s = m.age < 0 ? 0.5 : 1
      yield { id: m.id, x: m.x, y: m.y, z: m.z, w: d.width * s, h: d.height * s }
    }
  }

  /** a player's arrow, traced already: it shows at once and lands after its flight time */
  shoot(by: SimPlayer, fx: number, fy: number, fz: number, hit: { hit: string; x: number; y: number; z: number; t: number; mobId: number }, damage: number, extra?: ShotExtra & { keep?: boolean }) {
    this.events.onArrow(fx, fy, fz, hit.x, hit.y, hit.z, hit.t)
    if (this.shots.length >= 64) this.shots.shift()
    this.shots.push({
      at: this.time + hit.t,
      mobId: hit.mobId,
      damage,
      x: hit.x,
      y: hit.y,
      z: hit.z,
      fromX: by.x,
      fromZ: by.z,
      by: by.id,
      // an Endless Quiver arrow is not picked up again
      drop: hit.hit === 'block' && !extra?.keep,
      fire: !!extra?.fire,
      knock: 0.5 + (extra?.knock ?? 0)
    })
  }

  /** Spawn item entities (block / mob drops, a dead player's inventory). */
  spawnItems(x: number, y: number, z: number, stacks: ItemDrop[], delay = 0.5) {
    for (const s of stacks) {
      if (!s || s.count <= 0) continue
      if (this.items.size >= 256) this.dropOldestItem()
      const a = this.random() * Math.PI * 2
      const it: ItemEntity = {
        id: this.nextId++,
        x: x + Math.cos(a) * 0.2,
        y,
        z: z + Math.sin(a) * 0.2,
        vy: 3,
        item: s.id,
        count: s.count,
        bornAt: this.time,
        pickupAt: this.time + delay
      }
      if (s.damage || s.ench || s.name || s.work || s.trim) {
        it.extra = {}
        if (s.damage) it.extra.damage = s.damage
        if (s.ench) it.extra.ench = { ...s.ench }
        if (s.name) it.extra.name = s.name
        if (s.work) it.extra.work = s.work
        if (s.trim) it.extra.trim = s.trim
      }
      this.items.set(it.id, it)
    }
  }

  /** experience orbs worth `amount` points in all (a few orbs, scattered a little) */
  spawnOrbs(x: number, y: number, z: number, amount: number) {
    if (amount < 1) return
    for (const v of splitOrbs(amount)) {
      if (this.items.size >= 256) this.dropOldestItem()
      const a = this.random() * Math.PI * 2
      const r = 0.2 + this.random() * 0.5
      this.items.set(this.nextId, {
        id: this.nextId++,
        x: x + Math.cos(a) * r,
        y: y + 0.2,
        z: z + Math.sin(a) * r,
        vy: 2 + this.random() * 2,
        item: XP_ORB,
        count: v,
        bornAt: this.time,
        pickupAt: this.time + 0.4
      })
    }
  }

  /** a new mob at (x, y, z) (feet), full health */
  spawnMob(type: MobTypeId, x: number, y: number, z: number): Mob {
    const def = MOB_DEFS[type]
    const m: Mob = {
      id: this.nextId++,
      type,
      x,
      y,
      z,
      ry: this.random() * Math.PI * 2,
      vy: 0,
      health: def.health,
      dx: 0,
      dz: 0,
      moveTimer: this.random() * 2,
      target: null,
      fleeTimer: 0,
      attackCd: 0,
      fuse: 0,
      hurtAt: -10,
      lastDamage: 0,
      burning: false,
      burnTimer: 0,
      fireUntil: 0,
      lastBy: '',
      lastByAt: -1e9,
      plunder: 0,
      bornAt: this.time,
      age: 0,
      love: 0,
      breedCd: 0,
      owner: null,
      sitting: false,
      sheared: 0,
      layTimer: def.lays ? def.lays.seconds * (0.5 + this.random()) : 0,
      keep: false,
      angry: 0,
      hearts: 0,
      hopX: 0,
      hopZ: 0
    }
    // townsfolk start without work; a hollow one was once something; carts are kept, their containers keyed
    if (def.ai === 'cart') {
      m.cart = { vx: 0, vy: 0, vz: 0, rider: null }
      if (type !== MobType.cart) m.cart.key = `c${Math.floor(this.random() * 2176782336).toString(36)}${(this.nextId).toString(36)}`
      m.keep = true
    } else if (def.ai === 'townsfolk') m.town = newTown()
    else if (type === MobType.hollow) m.town = newTown(Math.floor(this.random() * 13))
    else if (type === MobType.sheep) m.color = this.naturalWool()
    else if (type === MobType.horse) m.color = Math.floor(this.random() * HORSE_COATS)
    else if (type === MobType.cat) m.color = Math.floor(this.random() * CAT_COATS)
    // Peaceful: a monster is never let into the world (whoever asked gets it back, but it is nowhere)
    if (this.peaceful && def.hostile && !BOSSES.has(type)) return m
    this.mobs.set(m.id, m)
    return m
  }

  /** kept mobs (fed, bred, tamed; townsfolk) for saving, then the villages record */
  toJSON(): SavedMob[] {
    const out: SavedMob[] = []
    for (const m of this.mobs.values())
      if (m.keep) {
        const s: SavedMob = { t: m.type, x: m.x, y: m.y, z: m.z, ry: m.ry, h: m.health, a: m.age, o: m.owner, s: m.sitting, sh: m.sheared }
        if (m.town) s.tw = saveTown(m.town)
        if (m.curing) s.cu = m.curing
        if (m.cart?.key) s.ck = m.cart.key
        if (m.color) s.wc = m.color
        if (m.saddle) s.sd = true
        out.push(s)
      }
    if (this.populated.size || this.wyrmDefeated) out.push({ t: -1, x: 0, y: 0, z: 0, ry: 0, h: 0, a: 0, o: null, s: false, sh: 0, vl: [...this.populated], ...(this.wyrmDefeated ? { wd: true } : {}) })
    return out
  }

  /** bring saved mobs back (anything odd in the data is left out) */
  load(data: unknown) {
    if (!Array.isArray(data)) return
    for (const d of data as Partial<SavedMob>[])
      if (d && d.t === -1) {
        if (Array.isArray(d.vl)) for (const v of d.vl.slice(0, 4096)) if (typeof v === 'string' && v.length < 32) this.populated.add(v)
        if (d.wd === true) this.wyrmDefeated = true
      }
    for (const d of (data as Partial<SavedMob>[]).filter(d => d && d.t !== -1).slice(0, KEEP_LIMIT + TOWN_LIMIT)) {
      const def = d && MOB_DEFS[d.t as MobTypeId]
      if (!def || ![d.x, d.y, d.z].every(v => typeof v === 'number' && Number.isFinite(v))) continue
      const m = this.spawnMob(d.t as MobTypeId, d.x!, d.y!, d.z!)
      m.keep = true
      // (onto the ground once its land is there: saves from before the unloaded-land fix kept pets and
      // townsfolk high in the sky)
      m.settle = true
      m.ry = Number(d.ry) || 0
      m.owner = typeof d.o === 'string' && d.o ? d.o.slice(0, 64) : null
      m.sitting = !!d.s && !!m.owner
      m.age = Math.max(-BABY_SECONDS, Math.min(0, Number(d.a) || 0))
      m.sheared = Math.max(0, Number(d.sh) || 0)
      const max = this.petHealth(m)
      m.health = Math.max(1, Math.min(max, Number(d.h) || max))
      if (m.town && d.tw) m.town = loadTown(d.tw)
      if (m.type === MobType.hollow && Number(d.cu) > 0) m.curing = Math.min(90, Number(d.cu))
      if (m.cart && typeof d.ck === 'string' && /^c[0-9a-z]{1,16}$/.test(d.ck)) m.cart.key = d.ck
      if (m.type === MobType.sheep) m.color = Number.isInteger(d.wc) && d.wc! >= 0 && d.wc! < COLORS.length ? d.wc : 0
      if (m.type === MobType.cat) m.color = Number.isInteger(d.wc) && d.wc! >= 0 && d.wc! < CAT_COATS ? d.wc : 0
      if (m.type === MobType.horse) {
        m.color = Number.isInteger(d.wc) && d.wc! >= 0 && d.wc! < HORSE_COATS ? d.wc : 0
        m.saddle = d.sd === true
      }
    }
  }

  /** a wild sheep's wool (Java's odds): mostly white, some greys, black and brown, a rare pink one */
  private naturalWool() {
    const r = this.random()
    return r < 0.05 ? 3 : r < 0.1 ? 2 : r < 0.15 ? 1 : r < 0.18 ? 4 : r < 0.18164 ? 15 : 0
  }

  /** a lamb's wool: its parents' colours mixed as dyes mix, else one parent's */
  private lambWool(a: number, b: number) {
    const ca = COLORS[a], cb = COLORS[b]
    for (const [x, y, z] of DYE_MIXES) if ((x === ca && y === cb) || (x === cb && y === ca)) return COLORS.indexOf(z)
    return this.random() < 0.5 ? a : b
  }

  /**
   * A thrown egg broke at (x, y, z): one time in eight a chick hatches (one time in 32 of those,
   * four). Returns how many.
   */
  hatch(x: number, y: number, z: number) {
    if (this.random() >= 1 / 8) return 0
    const n = this.random() < 1 / 32 ? 4 : 1
    const bx = Math.floor(x), bz = Math.floor(z)
    const gy = this.world.groundY(bx, bz, Math.floor(y) + 1) + 1
    for (let k = 0; k < n; k++) {
      const c = this.spawnMob(MobType.chicken, x + (this.random() - 0.5) * 0.4, gy, z + (this.random() - 0.5) * 0.4)
      c.age = -BABY_SECONDS
      c.keep = this.roomToKeep(x, z)
    }
    return n
  }

  private dropOldestItem() {
    let oldest: ItemEntity | null = null
    for (const it of this.items.values()) if (!oldest || it.bornAt < oldest.bornAt) oldest = it
    if (oldest) this.items.delete(oldest.id)
  }

  // ------------------------------------------------------------ spawning

  /** a bright light nearby (torches, lanterns, lamps, campfires...) keeps monsters away */
  private torchNear(x: number, y: number, z: number) {
    for (let dy = -4; dy <= 4; dy++)
      for (let dz = -6; dz <= 6; dz++)
        for (let dx = -6; dx <= 6; dx++) if (LIGHT_EMIT[this.world.getBlock(x + dx, y + dy, z + dz)] >= 10) return true
    return false
  }

  /** a free 2-high cell with solid ground, not in liquid */
  private standable(x: number, y: number, z: number) {
    const w = this.world
    if (!w.isSolid(x, y - 1, z)) return false
    const below = w.getBlock(x, y - 1, z)
    if (LEAVES[below] || below === B.cactus || below === B.unloaded) return false
    const a = w.getBlock(x, y, z)
    const b = w.getBlock(x, y + 1, z)
    return a === B.air && (b === B.air || b === B.torch)
  }

  /** a weighted pick among the mobs that may spawn here (-1 = none) */
  private pick(list: { type: MobTypeId; spawn: MobSpawn }[], biome: string | undefined, underground: boolean, ground: string | undefined) {
    let total = 0
    for (const c of list) if (this.fits(c.spawn, biome, underground, ground)) total += c.spawn.weight
    if (total <= 0) return -1
    let r = this.random() * total
    for (const c of list) {
      if (!this.fits(c.spawn, biome, underground, ground)) continue
      r -= c.spawn.weight
      if (r <= 0) return c.type
    }
    return -1
  }

  private fits(s: MobSpawn, biome: string | undefined, underground: boolean, ground: string | undefined) {
    // the Cinderlands: only creatures that live there
    if (biome && CINDER_BIOMES.has(biome) && !s.biomes?.includes(biome as never)) return false
    if (biome === 'drift' && !s.biomes?.includes('drift')) return false
    if (s.biomes && biome && !s.biomes.includes(biome as never)) return false
    // cave mobs; some also come out on the surface in their biomes (gloops in marshes)
    if (s.underground && !underground && !(biome && s.surface?.includes(biome as never))) return false
    if (s.ground && (!ground || !s.ground.includes(ground))) return false
    return true
  }

  private trySpawn(players: SimPlayer[]) {
    if (players.length === 0) return
    // monsters count round the player they would come for (each player's own share), and in the whole world
    const p = players[Math.floor(this.random() * players.length)]
    let hostile = 0
    let hostileAll = 0
    let passive = 0
    for (const m of this.mobs.values()) {
      if (m.keep) continue
      if (MOB_DEFS[m.type].hostile) {
        hostileAll++
        if (dist2(m, p) < 64 * 64) hostile++
      } else passive++
    }
    if (hostileAll >= this.options.hostilePerWorld) hostile = this.options.maxHostile
    const angle = this.random() * Math.PI * 2
    const dist = 20 + this.random() * 20
    const x = Math.floor(p.x + Math.cos(angle) * dist)
    const z = Math.floor(p.z + Math.sin(angle) * dist)
    const roll = this.random()

    let spot: { y: number; dark: boolean; underground: boolean } | null = null
    // caves first: scan around the player's height for a dark, enclosed spot
    if (roll < 0.5 && hostile < this.options.maxHostile) {
      const py = Math.floor(p.y - EYE_HEIGHT)
      for (let dy = 8; dy >= -16; dy--) {
        const y = py + dy
        if (y < 2) break
        // (by day only a real roof makes it dark enough: the forest floor under leaves is not a cave)
        if (this.standable(x, y, z) && !this.world.skyExposed(x, y, z) && (!this.isDay || this.roofed(x, y, z))) {
          spot = { y, dark: true, underground: true }
          break
        }
      }
    }
    if (!spot) {
      const top = this.world.topY(x, z)
      if (top < 0) return
      if (this.standable(x, top + 1, z)) spot = { y: top + 1, dark: !this.isDay, underground: false }
    }
    if (!spot) return

    for (const q of players) {
      const dx = q.x - x
      const dz = q.z - z
      const r = this.safe.has(q.id) ? SAFE_NO_SPAWN : 16
      if (dx * dx + dz * dz < r * r) return
    }

    const biome = this.world.seed !== undefined ? BIOME_NAMES[biomeAt(this.world.seed, x, z, this.world.genVersion ?? 1)] : undefined
    // the Drift is always dark enough for its creatures
    if (biome === 'drift') spot.dark = true
    let type: MobTypeId | -1
    if (spot.dark) {
      if (hostile >= this.options.maxHostile) return
      // never about a spot where players come into the world or back from the dead
      if (this.nearHaven(x, z)) return
      // light keeps monsters away (not in the Cinderlands, where everything glows)
      if (!(biome && (CINDER_BIOMES.has(biome) || biome === 'drift')) && this.torchNear(x, spot.y, z)) return
      type = this.pick(SPAWN_DARK, biome, spot.underground, undefined)
    } else {
      if (!this.isDay || passive >= this.options.maxPassive) return
      type = this.pick(SPAWN_DAY, biome, false, BLOCK_DEFS[this.world.getBlock(x, spot.y - 1, z)]?.name)
    }
    if (type < 0) return
    const t = type as MobTypeId
    // Peaceful: the dark brings nothing (animals still come by day)
    if (this.peaceful && MOB_DEFS[t].hostile) return
    this.spawnMob(t, x + 0.5, spot.y, z + 0.5)
    // herds: the rest of the group nearby, on the same kind of ground
    const g = MOB_DEFS[t].spawn?.group
    if (!g || spot.underground) return
    const n = g[0] + Math.floor(this.random() * (g[1] - g[0] + 1))
    const ground = this.world.getBlock(x, spot.y - 1, z)
    for (let k = 1; k < n; k++) {
      const gx = x + Math.floor(this.random() * 7) - 3
      const gz = z + Math.floor(this.random() * 7) - 3
      const gy = this.world.topY(gx, gz) + 1
      if (Math.abs(gy - spot.y) > 2 || !this.standable(gx, gy, gz) || this.world.getBlock(gx, gy - 1, gz) !== ground) continue
      if (!MOB_DEFS[t].hostile && passive + k >= this.options.maxPassive) break
      if (MOB_DEFS[t].hostile && this.nearHaven(gx, gz)) continue
      this.spawnMob(t, gx + 0.5, gy, gz + 0.5)
    }
  }

  private despawnFar(players: SimPlayer[]) {
    const limit = this.options.despawnDistance * this.options.despawnDistance
    for (const [id, m] of this.mobs) {
      if (m.keep || m.raid || BOSSES.has(m.type)) continue
      let near = false
      for (const p of players) {
        const dx = p.x - m.x
        const dz = p.z - m.z
        if (dx * dx + dz * dz < limit) {
          near = true
          break
        }
      }
      if (!near) this.mobs.delete(id)
    }
  }

  // ------------------------------------------------------------ mob ai

  /** the living players monsters may go for (not those in creative): filled each tick */
  private prey: SimPlayer[] = []

  private nearest(mob: Mob, players: SimPlayer[], range: number) {
    let best: SimPlayer | null = null
    let bestD = range * range
    for (const p of players) {
      const d = dist2(p, mob)
      // an invisible player is only noticed right next to it
      if (p.hidden && d > 4) continue
      if (d < bestD) {
        bestD = d
        best = p
      }
    }
    return best
  }

  /**
   * A player a monster notices: the nearest within NOTICE_SEEN it can see, or within NOTICE_NEAR at all
   * (it hears them through a wall); an invisible player only right next to it
   */
  private notice(mob: Mob, players: SimPlayer[]) {
    let best: SimPlayer | null = null
    let bestD = NOTICE_SEEN * NOTICE_SEEN
    for (const p of players) {
      const d = dist2(p, mob)
      if (d >= bestD || (p.hidden && d > 4)) continue
      if (d > NOTICE_NEAR * NOTICE_NEAR && !this.canSee(mob, p)) continue
      bestD = d
      best = p
    }
    return best
  }

  /**
   * Go for a player the way a walker can: straight at them when close and on about their level with
   * nothing in the way, else along a path round walls, up steps and down drops (pathfind.ts), found
   * again now and then or when they have moved away from where it led. No search left this tick: straight
   * on for now.
   */
  private chase(mob: Mob, target: SimPlayer, speed = 1) {
    this.chaseTo(mob, target.x, target.y - EYE_HEIGHT, target.z, speed)
  }

  /** go for a spot (feet height ty) the way a walker can (see chase) */
  private chaseTo(mob: Mob, tx: number, ty: number, tz: number, speed = 1) {
    const dx = tx - mob.x
    const dz = tz - mob.z
    const near = dx * dx + dz * dz < 9 && Math.abs(ty - mob.y) < 1.2
    if (near || this.straightWay(mob, tx, ty, tz)) {
      mob.path = undefined
      this.toward(mob, tx, tz, speed)
      return
    }
    const stale = !mob.path || (mob.pathI ?? 0) * 3 >= mob.path.length || this.time - (mob.pathAt ?? -1e9) > PATH_KEEP || Math.abs((mob.pathGX ?? 1e9) - tx) > 2.5 || Math.abs((mob.pathGZ ?? 1e9) - tz) > 2.5
    if (stale && this.pathBudget > 0 && this.time - (mob.pathAt ?? -1e9) > 0.25) {
      this.pathBudget--
      mob.path = findPath(this.world, mob.x, mob.y, mob.z, tx, ty, tz, id => this.tall(id), { swim: this.swims(mob), climb: MOB_DEFS[mob.type].ai === 'spider' ? SPIDER_CLIMB : 1 })
      mob.pathI = 0
      mob.pathAt = this.time
      mob.pathGX = tx
      mob.pathGZ = tz
    }
    const path = mob.path
    if (!path || !path.length) {
      this.toward(mob, tx, tz, speed)
      return
    }
    // the next cell: passed when the mob is over it
    let i = mob.pathI ?? 0
    while (i * 3 < path.length && Math.abs(path[i * 3] + 0.5 - mob.x) < 0.35 && Math.abs(path[i * 3 + 2] + 0.5 - mob.z) < 0.35) i++
    mob.pathI = i
    if (i * 3 >= path.length) {
      this.toward(mob, tx, tz, speed)
      return
    }
    this.toward(mob, path[i * 3] + 0.5, path[i * 3 + 2] + 0.5, speed)
  }

  /** can a walker go straight from the mob to (tx, tz)? (no wall, no step over one block, no drop over three, no liquid; up to 16 blocks) */
  private straightWay(mob: Mob, tx: number, ty: number, tz: number) {
    const dx = tx - mob.x
    const dz = tz - mob.z
    const len = Math.hypot(dx, dz)
    if (len > 16 || Math.abs(ty - mob.y) > 3) return false
    let y = Math.floor(mob.y + 0.01)
    let cx = Math.floor(mob.x)
    let cz = Math.floor(mob.z)
    const steps = Math.ceil(len * 2)
    for (let k = 1; k <= steps; k++) {
      const x = Math.floor(mob.x + (dx * k) / steps)
      const z = Math.floor(mob.z + (dz * k) / steps)
      if (x === cx && z === cz) continue
      const g = this.world.groundY(x, z, y + 1) + 1
      if (g - y > 1 || y - g > 3 || this.world.isSolid(x, g + 1, z)) return false
      if (LIQUID[this.world.getBlock(x, g, z)] || LIQUID[this.world.getBlock(x, g - 1, z)]) return false
      if (g > y && this.tall(this.world.getBlock(x, g - 1, z))) return false
      y = g
      cx = x
      cz = z
    }
    return Math.abs(y - Math.floor(ty + 0.01)) <= 1
  }

  private toward(mob: Mob, x: number, z: number, speed = 1) {
    const dx = x - mob.x
    const dz = z - mob.z
    const d = Math.hypot(dx, dz) || 1
    this.mx = dx / d
    this.mz = dz / d
    this.sp = speed
  }

  private tickMob(mob: Mob, dt: number, players: SimPlayer[]) {
    // its land is not loaded (single player: the browser keeps only the chunks round the player): it
    // waits just as it is until the land is back, then stands on the ground under it. Ticked there it
    // climbed into the sky (unloaded land counts as solid) and fell to its death when the player came back:
    // pets and townsfolk left at home were gone (players' report, 2026-12)
    const fx = Math.floor(mob.x)
    const fz = Math.floor(mob.z)
    if (this.world.getBlock(fx, 0, fz) === B.unloaded) {
      mob.settle = true
      return
    }
    if (mob.settle) {
      mob.settle = false
      const ground = this.world.groundY(fx, fz, mob.y + 0.5)
      // (the same ground the fall below would end on: the highest solid at or under it, the column's top
      // from above it)
      if (ground >= 0) mob.y = ground + 1
      mob.vy = 0
      mob.fallFrom = undefined
    }
    const def = MOB_DEFS[mob.type]
    if (mob.attackCd > 0) mob.attackCd -= dt
    if (mob.fleeTimer > 0) mob.fleeTimer -= dt
    if (mob.love > 0) mob.love -= dt
    if (mob.breedCd > 0) mob.breedCd -= dt
    if (mob.angry > 0) mob.angry -= dt
    if (mob.hearts > 0) mob.hearts -= dt
    if (mob.age < 0) mob.age = Math.min(0, mob.age + dt)
    if (mob.sheared > 0) mob.sheared = Math.max(0, mob.sheared - dt)
    // chickens lay eggs now and then
    if (def.lays && mob.age >= 0 && (mob.layTimer -= dt) <= 0) {
      mob.layTimer = def.lays.seconds * (0.7 + this.random() * 0.6)
      this.spawnItems(mob.x, mob.y + 0.3, mob.z, [{ id: def.lays.item, count: 1 }], 1)
    }

    // splash potions' lasting effects: poison (never below half a heart), withering, regeneration
    if (mob.fx && this.tickMobEffects(mob, dt)) return
    // a hollow townsperson's cure takes its time; the peddler moves on
    if (mob.curing && (mob.curing -= dt) <= 0) {
      this.cure(mob)
      return
    }
    if (mob.town?.leaveAt && this.time > mob.town.leaveAt) {
      this.mobs.delete(mob.id)
      return
    }

    // the undead (not mummies) burn in daylight under open sky (1 damage per second)
    mob.burning = (def.burns && mob.isle === undefined && this.isDay && this.world.skyExposed(Math.floor(mob.x), Math.floor(mob.y + 1), Math.floor(mob.z)) && !this.rainedOn(mob)) || this.time < mob.fireUntil
    if (mob.burning && def.fireproof) mob.burning = false
    if (mob.burning) {
      mob.burnTimer += dt
      if (def.ai === 'passive' || def.ai === 'cat') mob.fleeTimer = Math.max(mob.fleeTimer, 1)
      if (mob.burnTimer >= 1) {
        mob.burnTimer = 0
        mob.health -= 1
        mob.hurtAt = this.time
        mob.lastDamage = 1
        if (mob.health <= 0) {
          this.kill(mob)
          return
        }
      }
    }

    const ground = this.world.groundY(Math.floor(mob.x), Math.floor(mob.z), mob.y + 0.5) + 1
    const onGround = mob.y <= ground + 0.01
    this.mx = 0
    this.mz = 0
    this.sp = 1
    const ai = def.ai
    if (ai === 'flyer') {
      this.flyer(mob, def, dt, this.prey)
      return
    }
    if (ai === 'cart') {
      this.cartTick(mob, dt, players)
      return
    }
    if (ai === 'wyrm') {
      this.wyrmTick(mob, def, dt, this.prey)
      return
    }
    if (ai === 'passive') this.passive(mob, def, dt, players)
    else if (ai === 'wolf') this.wolf(mob, def, dt, players)
    else if (ai === 'cat') this.cat(mob, def, dt, players)
    else if (ai === 'townsfolk') this.townsfolk(mob, dt, players)
    else if (!this.hostile(mob, def, dt, this.prey, onGround)) return

    const slow = mob.fx ? Math.max(0.1, 1 - 0.15 * effectLevel(mob.fx, 'slowness', this.time)) : 1
    const swimming = this.swimming(mob)
    const speed = def.speed * this.sp * (mob.age < 0 ? 1.2 : 1) * slow * (swimming ? SWIM_PACE : 1)
    if (this.mx || this.mz) {
      const ok = this.moveTo(mob, mob.x + this.mx * speed * dt, mob.z + this.mz * speed * dt, false)
      if (!ok) {
        mob.moveTimer = 0
        // walked into something: a fresh path soon
        if (mob.path) mob.pathAt = -1e9
        // a spider takes hold of the wall and climbs it (while it keeps pressing on, the grip lasts)
        if (ai === 'spider' && this.world.isSolid(Math.floor(mob.x + this.mx * 0.9), Math.floor(mob.y + 0.5), Math.floor(mob.z + this.mz * 0.9))) {
          mob.climb = 0.3
          mob.ry = Math.atan2(this.mx, this.mz)
        }
      }
      else if (!mob.target || ai === 'passive' || ai === 'cat' || ai === 'townsfolk') mob.ry = Math.atan2(this.mx, this.mz)
    }

    // gravity onto the block below (chickens flutter down)
    const below = this.world.groundY(Math.floor(mob.x), Math.floor(mob.z), mob.y + 0.5) + 1
    // a spider climbing: up the wall until its top (or a ceiling over its head)
    if (mob.climb && mob.climb > 0) {
      mob.climb -= dt
      if (!this.world.isSolid(Math.floor(mob.x), Math.floor(mob.y + def.height + 0.05), Math.floor(mob.z))) {
        mob.y += CLIMB_SPEED * dt
        mob.vy = 0
        mob.fallFrom = undefined
        return
      }
      mob.climb = 0
    }
    // a swimmer floats with its head out of the water (and a fall into water does not hurt)
    if (swimming) {
      const fx = Math.floor(mob.x)
      const fz = Math.floor(mob.z)
      let s = Math.floor(mob.y + 0.4)
      for (let k = 0; k < 64 && LIQUID[this.world.getBlock(fx, s, fz)] === 1; k++) s++
      const want = Math.max(below, s - Math.min(1.2, def.height * 0.6))
      mob.vy = Math.max(-3, Math.min(2.5, (want - mob.y) * 4))
      mob.y = Math.max(below, mob.y + mob.vy * dt)
      mob.fallFrom = undefined
      return
    }
    if (mob.y > below + 0.01 || mob.vy > 0) {
      mob.fallFrom = Math.max(mob.fallFrom ?? mob.y, mob.y)
      mob.vy -= GRAVITY * dt
      if (mob.type === MobType.chicken && mob.vy < -3) mob.vy = -3
      mob.y = Math.max(below, mob.y + mob.vy * dt)
      if (mob.y <= below) {
        mob.vy = 0
        mob.hopX = mob.hopZ = 0
        if (this.landed(mob, def)) return
      }
    } else {
      mob.y = below
      mob.vy = 0
      mob.fallFrom = undefined
    }
    if (mob.y < -20) this.mobs.delete(mob.id)
  }

  /**
   * Down from a fall: a drop of more than three blocks hurts (a point per block after the third;
   * Java). Chickens flutter and jelly cubes bounce: no harm. True when the fall killed it.
   */
  private landed(mob: Mob, def: MobDef) {
    const d = (mob.fallFrom ?? mob.y) - mob.y
    mob.fallFrom = undefined
    if (d <= 3.5 || mob.type === MobType.chicken || def.ai === 'gloop' || def.ai === 'flyer') return false
    this.hurtMob(mob, Math.floor(d - 3), '', 0, 0, 0)
    return !this.mobs.has(mob.id)
  }

  /** monsters: find a player, then each ai its own way. Returns false when the mob is gone (burst). */
  private hostile(mob: Mob, def: MobDef, dt: number, players: SimPlayer[], onGround: boolean) {
    // spiders leave players alone in daylight unless provoked
    const calm = (def.neutral && mob.angry <= 0) || (def.ai === 'spider' && mob.angry <= 0 && this.isDay && this.world.skyExposed(Math.floor(mob.x), Math.floor(mob.y + 1), Math.floor(mob.z)))
    // zombies and raiders go for townsfolk when no player is close
    if (HUNTERS.has(mob.type) && this.hunt(mob, def, players)) return true
    let target = !calm && mob.target ? players.find(p => p.id === mob.target) ?? null : null
    if (!calm && (!target || dist2(mob, target) > FOLLOW * FOLLOW)) target = this.notice(mob, players)
    if (mob.target !== (target?.id ?? null)) mob.path = undefined
    mob.target = target?.id ?? null

    if (!target) {
      mob.fuse = 0
      const raid = mob.raid ? this.raids.find(r => r.id === mob.raid) : undefined
      if (def.ai === 'gloop') this.hop(mob, dt, onGround, null)
      else if (raid && dist2(mob, raid) > 6 * 6) this.toward(mob, raid.x, raid.z, 0.9)
      else {
        this.wander(mob, dt)
        this.mx = mob.dx
        this.mz = mob.dz
      }
      return true
    }
    const dx = target.x - mob.x
    const dz = target.z - mob.z
    const d = Math.hypot(dx, dz)
    mob.ry = Math.atan2(dx, dz)
    const feetDy = target.y - EYE_HEIGHT - mob.y

    switch (def.ai) {
      case 'melee':
        if (d > 1.3) this.chase(mob, target)
        else if (mob.attackCd <= 0 && Math.abs(feetDy) <= 2) this.bite(mob, def, target)
        break
      case 'archer':
        if (d > 9) this.chase(mob, target)
        else if (d < 5) {
          this.toward(mob, 2 * mob.x - target.x, 2 * mob.z - target.z, 0.7)
        }
        if (d <= 15 && mob.attackCd <= 0 && this.canSee(mob, target)) {
          mob.attackCd = 2
          const fy = mob.y + 1.5
          this.events.onArrow(mob.x, fy, mob.z, target.x, target.y - 0.4, target.z)
          if (this.random() < 0.75) this.arrows.push({ at: this.time + d / 30, playerId: target.id, amount: this.harm(mob, def.attack), x: mob.x, z: mob.z })
        }
        break
      case 'boomer': {
        // a cat close by: it backs off and forgets its fuse
        const cat = this.catNear(mob, CAT_SCARE)
        if (cat) {
          this.toward(mob, 2 * mob.x - cat.x, 2 * mob.z - cat.z, 1.2)
          mob.fuse = Math.max(0, mob.fuse - (dt / BOOMER_FUSE) * 2)
          break
        }
        if (d > 2.5 && mob.fuse <= 0) this.chase(mob, target)
        if (d <= 3 && Math.abs(feetDy) <= 3) {
          mob.fuse = Math.min(1, mob.fuse + dt / BOOMER_FUSE)
          if (mob.fuse >= 1) {
            this.explode(mob, players)
            return false
          }
        } else if (d > 6 && mob.fuse > 0) mob.fuse = Math.max(0, mob.fuse - dt / BOOMER_FUSE)
        break
      }
      case 'spider': {
        const reach = 1.2 + def.width / 2
        if (!onGround && (mob.hopX || mob.hopZ)) {
          // mid-pounce
          this.mx = mob.hopX
          this.mz = mob.hopZ
          this.sp = 1.7
        } else if (d > reach) this.chase(mob, target)
        if (onGround && d > 2 && d < 4.5 && mob.attackCd <= 0) {
          mob.vy = 6.5
          mob.hopX = dx / d
          mob.hopZ = dz / d
          mob.attackCd = 0.6
        }
        if (d <= reach && mob.attackCd <= 0 && Math.abs(feetDy) <= 1.5) this.bite(mob, def, target)
        break
      }
      case 'gloop':
        this.hop(mob, dt, onGround, target)
        if (d <= def.width / 2 + 0.6 && mob.attackCd <= 0 && Math.abs(feetDy) <= 1.5) {
          this.bite(mob, def, target)
          mob.attackCd = 0.9
        }
        break
      case 'hexer':
        // keeps its distance; fangs snap up where the player stands a moment later (step aside)
        if (d > 10) this.chase(mob, target)
        else if (d < 6) this.toward(mob, 2 * mob.x - target.x, 2 * mob.z - target.z, 0.8)
        if (d <= 12 && mob.attackCd <= 0 && this.canSee(mob, target)) {
          mob.attackCd = 3.5
          const fy = target.y - EYE_HEIGHT
          this.events.onSpell?.('fangs', target.x, fy, target.z)
          this.arrows.push({ at: this.time + 0.9, playerId: target.id, amount: this.harm(mob, 6), x: mob.x, z: mob.z, kind: 'melee', mobId: mob.id, tx: target.x, ty: fy, tz: target.z })
        }
        break
      case 'hag': {
        // drinks to heal when hurt; throws potions (sluggishness, poison, frailty, harming)
        if (mob.health < def.health * 0.5 && (mob.drinkCd ?? 0) <= this.time) {
          mob.drinkCd = this.time + 12
          mob.health = Math.min(def.health, mob.health + 8)
          this.events.onSpell?.('drink', mob.x, mob.y + 1.6, mob.z)
          break
        }
        if (d > 9) this.chase(mob, target)
        else if (d < 4) this.toward(mob, 2 * mob.x - target.x, 2 * mob.z - target.z, 0.8)
        if (d <= 10 && mob.attackCd <= 0 && this.canSee(mob, target)) {
          mob.attackCd = 3
          const roll = this.random()
          const effect = roll < 0.3 ? 'slowness' : roll < 0.55 ? 'poison' : roll < 0.7 ? 'weakness' : 'instant_damage'
          const t = d / 12 + 0.2
          const ty = target.y - 1
          this.events.onThrow?.(mob.x, mob.y + 1.5, mob.z, target.x, ty, target.z, t, EFFECT_REGISTRY.get(effect)?.color ?? '#ffffff')
          const harm = effect === 'instant_damage'
          this.arrows.push({ at: this.time + t, playerId: target.id, amount: harm ? this.harm(mob, 6) : effect === 'poison' ? 12 : 25, x: mob.x, z: mob.z, kind: 'melee', mobId: mob.id, tx: target.x, ty, tz: target.z, effect: harm ? undefined : effect })
        }
        break
      }
    }
    return true
  }

  /** a monster's hit on a player (that player's wolves will go for it) */
  private bite(mob: Mob, def: MobDef, target: SimPlayer) {
    mob.attackCd = 1
    this.events.onHurt(target.id, this.harm(mob, def.attack), mob.x, mob.z, 'melee', mob.id)
    this.foes.set(target.key ?? target.id, mob.id)
  }

  /** what a monster's blow, arrow, spell or blast does: BALANCE.combat.monsterDamage of it in half points (the bosses' as listed) */
  private harm(mob: Mob, amount: number) {
    if (amount <= 0 || BOSSES.has(mob.type)) return amount
    return Math.max(0.5, Math.round(amount * MONSTER_DAMAGE * 2) / 2)
  }

  /** gloops only move while hopping: a jump every second or so, towards the target (else anywhere) */
  private hop(mob: Mob, dt: number, onGround: boolean, target: SimPlayer | null) {
    if (onGround) {
      mob.moveTimer -= dt
      if (mob.moveTimer > 0) return
      mob.moveTimer = (target ? 0.7 : 2) + this.random() * 0.8
      let ax: number
      let az: number
      if (target) {
        ax = target.x - mob.x
        az = target.z - mob.z
      } else {
        const a = this.random() * Math.PI * 2
        ax = Math.cos(a)
        az = Math.sin(a)
      }
      const l = Math.hypot(ax, az) || 1
      mob.hopX = ax / l
      mob.hopZ = az / l
      mob.vy = 7
      return
    }
    this.mx = mob.hopX
    this.mz = mob.hopZ
    this.sp = 1.2
  }

  /** animals: flee when hit, find a partner when in love, follow their food, deer shy away, else wander */
  private passive(mob: Mob, def: MobDef, dt: number, players: SimPlayer[]) {
    if (mob.rider !== undefined && this.horseRide(mob, players)) return
    if (mob.fleeTimer > 0) {
      const t = mob.target ? players.find(p => p.id === mob.target) : undefined
      if (t) {
        this.toward(mob, 2 * mob.x - t.x, 2 * mob.z - t.z, 1.6)
        return
      }
      // panic with nothing to run from (fire, a fall, a wolf's bite): dashing this way and that
      if ((mob.moveTimer -= dt) <= 0 || (!mob.dx && !mob.dz)) {
        const a = this.random() * Math.PI * 2
        mob.dx = Math.cos(a)
        mob.dz = Math.sin(a)
        mob.moveTimer = 0.6 + this.random() * 0.8
      }
      this.toward(mob, mob.x + mob.dx, mob.z + mob.dz, 1.6)
      return
    }
    // eating what it was fed: it stands with its head down
    if (mob.munch && mob.munch > 0) {
      mob.munch -= dt
      return
    }
    // a sheep grazes now and then (a shorn one more, a lamb most): the grass goes, the wool comes back;
    // a cow (or a pig, rooting; a chicken, pecking; a deer; a horse) puts its head down to the grass too, but only
    // to look the part (the pasture is left as it is); a shy deer looks up and bolts when a player comes close
    const deer = mob.type === MobType.deer
    const grazer = mob.type === MobType.cow || mob.type === MobType.pig || mob.type === MobType.chicken || deer || mob.type === MobType.horse
    if (deer && mob.graze && mob.graze > 0 && this.nearest(mob, players, 6)) mob.graze = 0
    if (mob.type === MobType.sheep || grazer) {
      if (mob.graze && mob.graze > 0) {
        if ((mob.graze -= dt) <= 0) {
          if (mob.type === MobType.sheep) this.eatGrass(mob)
          else mob.graze = 0
        }
        return
      }
      const chance = mob.type === MobType.chicken ? 1 / 15 : grazer ? 1 / 30 : mob.age < 0 ? 1 / 20 : mob.sheared > 0 ? 1 / 12 : 1 / 90
      if (mob.love <= 0 && this.random() < chance * dt && this.grassAt(mob) && !(deer && this.nearest(mob, players, 8))) {
        mob.graze = mob.type === MobType.chicken ? 1.5 + this.random() * 1.5 : grazer ? 2.5 + this.random() * 2 : 2
        mob.dx = mob.dz = 0
        return
      }
    }
    if (mob.love > 0 && mob.age >= 0) {
      const partner = this.partner(mob)
      if (partner) {
        this.toward(mob, partner.x, partner.z)
        if (dist2(mob, partner) < 1.4 * 1.4) this.breed(mob, partner)
        return
      }
    }
    const tempt = this.tempter(mob, def, players)
    if (tempt) {
      if (dist2(mob, tempt) > 2.2 * 2.2) this.toward(mob, tempt.x, tempt.z, 0.9)
      mob.ry = Math.atan2(tempt.x - mob.x, tempt.z - mob.z)
      return
    }
    // deer are shy: they bolt from a player who comes close without food (a wild cat slips away too)
    if (mob.type === MobType.deer || mob.type === MobType.cat) {
      const near = this.nearest(mob, players, mob.type === MobType.cat ? 4 : 6)
      if (near) {
        this.toward(mob, 2 * mob.x - near.x, 2 * mob.z - near.z, 1.3)
        return
      }
    }
    // babies keep close to a grown-up of their kind
    if (mob.age < 0) {
      const parent = this.nearestOfType(mob, 10, m => m.age >= 0)
      if (parent && dist2(mob, parent) > 3 * 3) {
        this.toward(mob, parent.x, parent.z)
        return
      }
    }
    this.wander(mob, dt)
    this.mx = mob.dx
    this.mz = mob.dz
    // standing about it watches a player close by for a few seconds
    if (!mob.dx && !mob.dz) {
      if ((mob.lookUntil ?? 0) > this.time) {
        const p = this.nearest(mob, players, 8)
        if (p) mob.ry = Math.atan2(p.x - mob.x, p.z - mob.z)
      } else if (this.random() < dt * 0.25 && this.nearest(mob, players, 6)) mob.lookUntil = this.time + 2 + this.random() * 3
    }
  }

  /**
   * A ridden horse goes the way its rider pushes (forward: where they look) at a gallop, steps up a
   * block, and stands still otherwise; a rider who is gone or dead gets off. false: nobody rides it.
   */
  private horseRide(mob: Mob, players: SimPlayer[]) {
    const r = players.find(p => p.id === mob.rider)
    if (!r || r.dead) {
      if (mob.rider) this.events.onRide?.(mob.rider, null)
      mob.rider = undefined
      return false
    }
    mob.graze = 0
    mob.fleeTimer = 0
    mob.target = null
    if (r.push) this.toward(mob, mob.x + r.push[0], mob.z + r.push[1], GALLOP)
    return true
  }

  /** the grass a sheep would eat: a tuft where it stands, else the grass block under it */
  private grassAt(mob: Mob) {
    const x = Math.floor(mob.x), y = Math.floor(mob.y + 0.01), z = Math.floor(mob.z)
    if (this.world.getBlock(x, y, z) === B.short_grass) return [x, y, z, B.air] as const
    if (this.world.getBlock(x, y - 1, z) === B.grass_block) return [x, y - 1, z, B.dirt] as const
    return null
  }

  private eatGrass(mob: Mob) {
    mob.graze = 0
    const g = this.grassAt(mob)
    if (!g) return
    this.events.onGraze?.(g[0], g[1], g[2], g[3])
    mob.sheared = 0
    if (mob.age < 0) mob.age = Math.min(0, mob.age + 60)
  }

  /** wolves: a tamed one follows / defends its owner (or sits); a wild one bites back with its pack */
  private wolf(mob: Mob, def: MobDef, dt: number, players: SimPlayer[]) {
    // eating (head down): meat from its owner's hand, or its own kill
    if (mob.graze && mob.graze > 0) {
      if ((mob.graze -= dt) <= 0) this.wolfAte(mob, def)
      return
    }
    if (mob.owner) {
      if (mob.sitting) return
      const owner = players.find(p => (p.key ?? p.id) === mob.owner)
      const foeId = owner ? this.foes.get(mob.owner) : undefined
      const foe = foeId !== undefined ? this.mobs.get(foeId) : undefined
      if (foe && foe !== mob && foe.owner !== mob.owner && dist2(foe, mob) < 16 * 16) {
        const d = Math.sqrt(dist2(foe, mob))
        mob.ry = Math.atan2(foe.x - mob.x, foe.z - mob.z)
        if (d > 1 + MOB_DEFS[foe.type].width / 2) this.chaseTo(mob, foe.x, foe.y, foe.z, 1.1)
        else if (mob.attackCd <= 0) {
          mob.attackCd = 1
          this.hurtMob(foe, def.attack, owner!.id, foe.x - mob.x, foe.z - mob.z, 0.4)
        }
        return
      }
      // a player who hit its owner (or whom its owner hit) in the last half minute
      const pf = this.playerFoes.get(mob.owner)
      if (pf && this.time < pf.until) {
        const t = players.find(p => p.id === pf.id)
        if (!t || t.dead) this.playerFoes.delete(mob.owner)
        else if (!t.hidden && !t.creative && (t.key ?? t.id) !== mob.owner && dist2(t, mob) < 16 * 16 && this.canBite(t.id)) {
          const d = Math.sqrt(dist2(t, mob))
          mob.ry = Math.atan2(t.x - mob.x, t.z - mob.z)
          if (d > 1.2) this.chaseTo(mob, t.x, t.y - EYE_HEIGHT, t.z, 1.15)
          else if (mob.attackCd <= 0 && Math.abs(t.y - EYE_HEIGHT - mob.y) <= 2) {
            mob.attackCd = 1
            this.events.onHurt(t.id, def.attack, mob.x, mob.z, 'melee', mob.id)
          }
          return
        }
      }
      if (owner) this.follow(mob, owner, 1.2)
      return
    }
    if (mob.angry > 0 && mob.target) {
      const t = players.find(p => p.id === mob.target)
      if (t) {
        const d = Math.sqrt(dist2(mob, t))
        mob.ry = Math.atan2(t.x - mob.x, t.z - mob.z)
        if (d > 1.2) this.toward(mob, t.x, t.z, 1.1)
        else if (mob.attackCd <= 0 && Math.abs(t.y - EYE_HEIGHT - mob.y) <= 2) {
          mob.attackCd = 1
          this.events.onHurt(t.id, def.attack, mob.x, mob.z, 'melee', mob.id)
        }
        return
      }
    }
    if (this.wolfMeal(mob)) return
    if (mob.age >= 0 && this.wolfHunt(mob, def, dt)) return
    this.passive(mob, def, dt, players)
  }

  /** a tamed one's most health: a wolf toughens (TAMED_HEALTH); a cat and a horse keep their own */
  private petHealth(mob: Mob) {
    return mob.owner && mob.type === MobType.wolf ? TAMED_HEALTH : MOB_DEFS[mob.type].health
  }

  /** a player's wolves go for another player (they hit each other) */
  petFoe(ownerKey: string, foeId: string) {
    this.playerFoes.set(ownerKey, { id: foeId, until: this.time + PET_GRUDGE })
  }

  /**
   * A tamed pet keeps up with its owner: more than 3 blocks off it walks (round walls, up steps: a
   * path), past 12 it is beside them at once (on the ground).
   */
  private follow(mob: Mob, owner: SimPlayer, speed: number) {
    const d2 = dist2(mob, owner)
    if (d2 > 12 * 12) {
      const tx = Math.floor(owner.x + (this.random() - 0.5) * 3)
      const tz = Math.floor(owner.z + (this.random() - 0.5) * 3)
      const ty = this.world.groundY(tx, tz, Math.floor(owner.y)) + 1
      if (this.standable(tx, ty, tz)) {
        mob.x = tx + 0.5
        mob.z = tz + 0.5
        mob.y = ty
        mob.vy = 0
        mob.path = undefined
      }
    } else if (d2 > 3 * 3) this.chaseTo(mob, owner.x, owner.y - EYE_HEIGHT, owner.z, speed)
    else mob.path = undefined
  }

  /**
   * Cats: a wild one is shy (it slips away from a player who comes close, unless they hold raw chicken:
   * then it comes to look); a tamed one follows its owner or sits, and goes courting when fed.
   */
  private cat(mob: Mob, def: MobDef, dt: number, players: SimPlayer[]) {
    // eating from its owner's hand: head down a moment
    if (mob.graze && mob.graze > 0) {
      mob.graze -= dt
      return
    }
    if (mob.owner) {
      if (mob.sitting) return
      if (mob.love > 0 && mob.age >= 0 && this.partner(mob)) {
        this.passive(mob, def, dt, players)
        return
      }
      const owner = players.find(p => (p.key ?? p.id) === mob.owner)
      if (owner) {
        this.follow(mob, owner, 1.1)
        if (!this.mx && !this.mz && this.random() < dt * 0.5) mob.ry = Math.atan2(owner.x - mob.x, owner.z - mob.z)
      }
      return
    }
    this.passive(mob, def, dt, players)
  }

  /** the nearest cat within `range` blocks (boomers keep clear of them) */
  private catNear(mob: Mob, range: number) {
    let best: Mob | null = null
    let bestD = range * range
    for (const m of this.mobs.values()) {
      if (m.type !== MobType.cat) continue
      const d = dist2(m, mob)
      if (d < bestD) {
        bestD = d
        best = m
      }
    }
    return best
  }

  /** a wild wolf goes to the meat its kill dropped and puts its head down to eat it (gone: it gives up) */
  private wolfMeal(mob: Mob) {
    if (mob.meal === undefined) return false
    const it = this.items.get(mob.meal)
    if (!it || this.time > (mob.mealUntil ?? 0)) {
      mob.meal = mob.mealUntil = undefined
      return false
    }
    const d = Math.hypot(it.x - mob.x, it.z - mob.z)
    mob.ry = Math.atan2(it.x - mob.x, it.z - mob.z)
    if (d > 0.8) this.toward(mob, it.x, it.z, 0.8)
    else mob.graze = 3
    return true
  }

  /** done eating: the meal is gone (one piece) and the wolf is whole again */
  private wolfAte(mob: Mob, def: MobDef) {
    mob.graze = 0
    if (mob.meal === undefined) return
    const it = this.items.get(mob.meal)
    if (it && Math.hypot(it.x - mob.x, it.z - mob.z) < 1.5) {
      if (--it.count <= 0) this.items.delete(it.id)
      mob.health = def.health
    }
    mob.meal = mob.mealUntil = undefined
  }

  /**
   * A grown wild wolf goes hunting now and then: a sheep or a deer close by (not a kept one) is
   * chased and bitten until it falls (it drops what it drops). True while hunting.
   */
  private wolfHunt(mob: Mob, def: MobDef, dt: number) {
    let prey = mob.prey !== undefined ? this.mobs.get(mob.prey) : undefined
    if (prey && (prey.keep || dist2(prey, mob) > 24 * 24)) prey = undefined
    if (!prey) {
      mob.prey = undefined
      if (this.random() >= dt / 40) return false
      let bestD = 14 * 14
      for (const m of this.mobs.values()) {
        if ((m.type !== MobType.sheep && m.type !== MobType.deer) || m.keep) continue
        const d = dist2(m, mob)
        if (d < bestD) {
          bestD = d
          prey = m
        }
      }
      if (!prey) return false
      mob.prey = prey.id
    }
    const d = Math.sqrt(dist2(prey, mob))
    mob.ry = Math.atan2(prey.x - mob.x, prey.z - mob.z)
    if (d > 1 + MOB_DEFS[prey.type].width / 2) this.toward(mob, prey.x, prey.z, 1.15)
    else if (mob.attackCd <= 0) {
      mob.attackCd = 1
      this.hurtMob(prey, def.attack, '', prey.x - mob.x, prey.z - mob.z, 0.4)
      if (!this.mobs.has(prey.id)) {
        mob.prey = undefined
        // its meal: the meat the kill dropped
        let best = 2.5
        for (const it of this.items.values()) {
          const di = Math.hypot(it.x - prey.x, it.z - prey.z)
          if (di < best && def.breed.has(it.item)) {
            best = di
            mob.meal = it.id
            mob.mealUntil = this.time + 15
          }
        }
      }
    }
    return true
  }

  /** the nearest grown-up of the same kind also in love (8 blocks) */
  private partner(mob: Mob) {
    let best: Mob | null = null
    let bestD = 8 * 8
    for (const m of this.mobs.values()) {
      if (m === mob || m.type !== mob.type || m.love <= 0 || m.age < 0) continue
      const d = dist2(m, mob)
      if (d < bestD) {
        bestD = d
        best = m
      }
    }
    return best
  }

  private nearestOfType(mob: Mob, range: number, ok: (m: Mob) => boolean) {
    let best: Mob | null = null
    let bestD = range * range
    for (const m of this.mobs.values()) {
      if (m === mob || m.type !== mob.type || !ok(m)) continue
      const d = dist2(m, mob)
      if (d < bestD) {
        bestD = d
        best = m
      }
    }
    return best
  }

  /** two in love meet: a baby between them (a wolf's baby is its parents' owner's) */
  private breed(a: Mob, b: Mob) {
    a.love = b.love = 0
    a.breedCd = b.breedCd = BREED_COOLDOWN
    if (!this.roomToKeep(a.x, a.z)) return
    const baby = this.spawnMob(a.type, (a.x + b.x) / 2, Math.max(a.y, b.y), (a.z + b.z) / 2)
    baby.age = -BABY_SECONDS
    baby.keep = true
    baby.owner = a.owner
    baby.hearts = 2
    if (a.type === MobType.sheep) baby.color = this.lambWool(a.color ?? 0, b.color ?? 0)
    // a foal takes one parent's coat (now and then a coat of its own)
    if (a.type === MobType.cat) baby.color = this.random() < 0.5 ? (a.color ?? 0) : (b.color ?? 0)
    if (a.type === MobType.horse) baby.color = this.random() < 0.1 ? Math.floor(this.random() * HORSE_COATS) : this.random() < 0.5 ? (a.color ?? 0) : (b.color ?? 0)
    this.spawnOrbs(baby.x, baby.y + 0.3, baby.z, 1 + Math.floor(this.random() * 7))
  }

  /** a player holding this animal's food, close enough */
  private tempter(mob: Mob, def: MobDef, players: SimPlayer[]) {
    if (!def.breed.size) return null
    let best: SimPlayer | null = null
    let bestD = TEMPT_RANGE * TEMPT_RANGE
    for (const p of players) {
      if (!p.held || !def.breed.has(p.held)) continue
      const d = dist2(p, mob)
      if (d < bestD) {
        bestD = d
        best = p
      }
    }
    return best
  }

  /** line of sight from the mob's head to the player's eye (archers) */
  private canSee(mob: Mob, p: SimPlayer) {
    const sx = mob.x
    const sy = mob.y + 1.6
    const sz = mob.z
    const dx = p.x - sx
    const dy = p.y - sy
    const dz = p.z - sz
    const len = Math.hypot(dx, dy, dz)
    const steps = Math.ceil(len * 2)
    for (let i = 1; i < steps; i++) {
      const t = i / steps
      if (this.world.isSolid(Math.floor(sx + dx * t), Math.floor(sy + dy * t), Math.floor(sz + dz * t))) return false
    }
    return true
  }

  private wander(mob: Mob, dt: number) {
    mob.moveTimer -= dt
    if (mob.moveTimer <= 0) {
      if (mob.dx || mob.dz) {
        mob.dx = mob.dz = 0
        mob.moveTimer = 1 + this.random() * 3
      } else {
        const a = this.random() * Math.PI * 2
        mob.dx = Math.cos(a)
        mob.dz = Math.sin(a)
        mob.moveTimer = 1 + this.random() * 2
      }
    }
  }

  /** Move with a 1-block step up; no walls, no liquids, no deep drops (unless knocked back / jumping). */
  private moveTo(mob: Mob, nx: number, nz: number, knockback: boolean) {
    const bx = Math.floor(nx)
    const bz = Math.floor(nz)
    const feet = Math.floor(mob.y + 0.01)
    const ground = this.world.groundY(bx, bz, feet + 1) + 1
    const swimmer = this.swims(mob)
    const inWater = swimmer && this.swimming(mob)
    if (ground - mob.y > (inWater ? SWIM_STEP : 1.05)) return false // wall (out of the water: a bank it can heave itself onto)
    // fences, walls and closed gates stand 1.5 high (as players find them): not a step up, so pens hold
    if (ground > mob.y + 0.05 && this.tall(this.world.getBlock(bx, ground - 1, bz))) return false
    if (!knockback && !inWater && mob.y - ground > 3.5 && !mob.target && !mob.owner) return false // cliff
    // a void world's edge (nothing below at all: VoxelWorld.groundY -100): nobody walks off, not even after
    // someone; a knock still sends them over
    if (!knockback && ground < -50) return false
    // One Block: nobody walks up onto an island's block (one already on it walks off; a knock may put one there)
    if (!knockback && this.noStand && (bx !== Math.floor(mob.x) || bz !== Math.floor(mob.z)) && this.noStand(bx, ground - 1, bz)) return false
    if (ground > mob.y + 0.05 && this.world.isSolid(bx, ground + 1, bz)) return false // no headroom
    const standOn = Math.max(feet, ground)
    // (the cell on the ground too: deep water or lava lies over it, under where the mob's feet are now)
    const wetHere = LIQUID[this.world.getBlock(bx, standOn, bz)] || LIQUID[this.world.getBlock(bx, ground, bz)]
    const wetBelow = LIQUID[this.world.getBlock(bx, ground - 1, bz)]
    // water: swimmers go in after someone (or a pet after its owner), and once in, anywhere; lava: nobody
    if ((wetHere || wetBelow) && (wetHere === 2 || wetBelow === 2 || !swimmer || (!inWater && !mob.target && !mob.owner))) return false
    if (this.blocks(mob, bx, standOn, bz) || this.blocks(mob, bx, standOn + 1, bz)) return false
    mob.x = nx
    mob.z = nz
    if (ground > mob.y) mob.y = ground
    return true
  }

  /** does it swim? (the walking monsters, a tamed wolf or cat) */
  private swims(mob: Mob) {
    const ai = MOB_DEFS[mob.type].ai
    return SWIM_AIS.has(ai) || (!!mob.owner && (ai === 'wolf' || ai === 'cat'))
  }

  /** a swimmer in water now (its middle in a water block) */
  private swimming(mob: Mob) {
    return this.swims(mob) && LIQUID[this.world.getBlock(Math.floor(mob.x), Math.floor(mob.y + 0.4), Math.floor(mob.z))] === 1
  }

  /** a fence, a wall or a closed gate: too high to step onto */
  private tall(id: number) {
    const k = SHAPE_KIND[id]
    return k === KIND_CODE.fence || k === KIND_CODE.wall || (k === KIND_CODE.gate && !SHAPE_OPEN[id])
  }

  /** is (x, y, z) in the way? townsfolk open doors (they walk through them) */
  private blocks(mob: Mob, x: number, y: number, z: number) {
    if (!this.world.isSolid(x, y, z)) return false
    return !(mob.town && MOB_DEFS[mob.type].ai === 'townsfolk' && SHAPE_KIND[this.world.getBlock(x, y, z)] === KIND_CODE.door)
  }

  private explode(mob: Mob, players: SimPlayer[]) {
    this.mobs.delete(mob.id)
    const cx = Math.floor(mob.x)
    const cy = Math.floor(mob.y + 0.5)
    const cz = Math.floor(mob.z)
    const r = BOOMER_RADIUS
    const blocks: { x: number; y: number; z: number; type: number }[] = []
    for (let x = -r; x <= r; x++)
      for (let y = -r; y <= r; y++)
        for (let z = -r; z <= r; z++) {
          if (x * x + y * y + z * z > r * r + 0.5) continue
          const type = this.world.getBlock(cx + x, cy + y, cz + z)
          if (type === B.air || type === B.bedrock || type === B.unloaded || LIQUID[type]) continue
          if (this.random() < 0.1) continue
          blocks.push({ x: cx + x, y: cy + y, z: cz + z, type })
        }
    for (const p of players) {
      const dx = p.x - mob.x
      const dy = p.y - EYE_HEIGHT / 2 - mob.y
      const dz = p.z - mob.z
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz)
      if (d < 6) this.events.onHurt(p.id, this.harm(mob, Math.round((1 - d / 6) * 30)), mob.x, mob.z, 'blast')
    }
    this.events.onExplosion(mob.x, mob.y, mob.z, blocks)
  }

  private kill(mob: Mob) {
    this.mobs.delete(mob.id)
    const def = MOB_DEFS[mob.type]
    if (mob.type === MobType.void_wyrm && mob.isle !== undefined) this.events.onIsleWyrmDead?.(mob.isle, mob.x, mob.y, mob.z)
    else if (mob.type === MobType.void_wyrm) {
      this.wyrmDefeated = true
      this.events.onWyrmDead?.(mob.x, mob.y, mob.z)
    }
    if (mob.rider) this.events.onRide?.(mob.rider, null)
    if (mob.cart) {
      if (mob.cart.rider) this.events.onRide?.(mob.cart.rider, null)
      if (mob.cart.key) this.events.onCartGone?.(mob.cart.key, mob.x, mob.y, mob.z)
    }
    // a townsperson a zombie killed may rise again, hollow (half the time)
    if (mob.type === MobType.townsfolk && mob.bitten !== undefined && ZOMBIES.has(mob.bitten) && this.random() < BALANCE.townsfolk.hollowChance) {
      const h = this.spawnMob(MobType.hollow, mob.x, mob.y, mob.z)
      h.town = mob.town
      h.keep = true
      h.ry = mob.ry
      this.events.onSpell?.('convert', mob.x, mob.y + 1, mob.z)
      return
    }
    // whoever brought down a patrol's captain carries an Ill Omen to the next village
    if (mob.captain && mob.lastBy && this.time - mob.lastByAt < 6) this.events.onEffect?.(mob.lastBy, 'bad_omen', BALANCE.raids.omenSeconds, -1)
    // babies drop nothing; a big gloop falls apart into small ones
    if (mob.age >= 0) {
      let loot = rollLoot(MOB_DATA[mob.type]?.loot, this.random)
      // a sheep drops one wool of its colour, none once shorn
      if (mob.type === MobType.sheep) {
        loot = loot.filter(s => !s.id.endsWith('_wool'))
        if (mob.sheared <= 0) loot.push({ id: woolOf(mob), count: 1 })
      }
      if (mob.saddle) loot.push({ id: 'saddle', count: 1 })
      // Plunder: up to its level more of each drop
      if (mob.plunder > 0) for (const s of loot) s.count += Math.floor(this.random() * (mob.plunder + 1))
      // it died burning: its meat comes out cooked
      if (mob.burning || this.time < mob.fireUntil) for (const s of loot) s.id = COOKED[s.id] ?? s.id
      this.spawnItems(mob.x, mob.y + 0.5, mob.z, loot, 0.3)
      // experience when a player (or their wolf) brought it down: animals 1-3 (Java)
      const animal = !def.hostile && (def.ai === 'passive' || def.ai === 'wolf' || def.ai === 'cat')
      if (mob.lastBy && this.time - mob.lastByAt < 6) {
        this.spawnOrbs(mob.x, mob.y + 0.5, mob.z, animal ? 1 + Math.floor(this.random() * 3) : (MOB_DATA[mob.type]?.xp ?? (def.hostile ? 5 : 2)))
        this.events.onKill?.(mob.lastBy, mob.type)
      }
    }
    if (def.splits)
      for (let k = 0; k < def.splits.count; k++) {
        const s = this.spawnMob(def.splits.type as MobTypeId, mob.x + (k - 0.5) * 0.6, mob.y, mob.z + (this.random() - 0.5) * 0.6)
        s.target = mob.target
        s.vy = 4
      }
  }

  /**
   * A flyer (cinderwisp, wailer): hovers over the ground (or near its target's height), keeps its
   * range, circles, and shoots volleys of fireballs at a player it can see. No gravity.
   */
  private flyer(mob: Mob, def: MobDef, dt: number, players: SimPlayer[]) {
    const f = def.flight!
    let target = mob.target ? (players.find(p => p.id === mob.target) ?? null) : null
    if (!target || dist2(mob, target) > (f.range + 8) ** 2) target = this.nearest(mob, players, f.range)
    mob.target = target?.id ?? null
    const ground = this.world.groundY(Math.floor(mob.x), Math.floor(mob.z), mob.y + 0.5) + 1
    const want = target ? Math.max(ground + 1, target.y - EYE_HEIGHT + Math.min(f.hover, 4)) : ground + f.hover
    const dy = Math.max(-1.6 * dt, Math.min(1.6 * dt, want - mob.y)) + Math.sin(this.time * 2 + mob.id) * 0.25 * dt
    if (!this.flyBlocked(mob, mob.x, mob.y + dy, mob.z)) mob.y += dy
    let mx = 0
    let mz = 0
    if (target) {
      const dx = target.x - mob.x
      const dz = target.z - mob.z
      const d = Math.hypot(dx, dz) || 1
      mob.ry = Math.atan2(dx, dz)
      if (d > f.range * 0.7) {
        mx = dx / d
        mz = dz / d
      } else if (d < f.range * 0.35) {
        mx = -dx / d
        mz = -dz / d
      } else {
        // circle slowly round the target
        const side = mob.id % 2 ? 1 : -1
        mx = (-dz / d) * 0.5 * side
        mz = (dx / d) * 0.5 * side
      }
      if (mob.attackCd <= 0 && d <= f.range && this.canSee(mob, target)) {
        mob.attackCd = f.every
        for (let k = 0; k < f.volley; k++) this.launches.push({ at: this.time + 0.5 + k * 0.35, mobId: mob.id, targetId: target.id, damage: f.damage, big: !!f.big, fx: f.fx })
      }
    } else {
      this.wander(mob, dt)
      mx = mob.dx * 0.6
      mz = mob.dz * 0.6
      if (mx || mz) mob.ry = Math.atan2(mx, mz)
    }
    const slow = mob.fx ? Math.max(0.1, 1 - 0.15 * effectLevel(mob.fx, 'slowness', this.time)) : 1
    const nx = mob.x + mx * def.speed * slow * dt
    const nz = mob.z + mz * def.speed * slow * dt
    if (!this.flyBlocked(mob, nx, mob.y, nz)) {
      mob.x = nx
      mob.z = nz
    } else mob.moveTimer = 0
    mob.vy = 0
  }

  /** would a flyer at (x, y, z) be inside rock? (its middle column, feet to head) */
  private flyBlocked(mob: Mob, x: number, y: number, z: number) {
    const h = MOB_DEFS[mob.type].height
    for (let k = 0; k <= Math.ceil(h); k++) if (this.world.isSolid(Math.floor(x), Math.floor(y + Math.min(k, h - 0.1)), Math.floor(z))) return true
    return y < 1
  }

  /** a mob's lasting effects; true when it died of them */
  private tickMobEffects(mob: Mob, dt: number) {
    const fx = mob.fx!
    const poison = effectLevel(fx, 'poison', this.time)
    const wither = effectLevel(fx, 'wither', this.time)
    const regen = effectLevel(fx, 'regeneration', this.time)
    if (!poison && !wither && !regen) {
      if (!Object.values(fx).some(e => e.t > this.time)) mob.fx = undefined
      return false
    }
    mob.fxTimer = (mob.fxTimer ?? 0) - dt
    if (mob.fxTimer > 0) return false
    const level = Math.max(poison, wither, regen)
    mob.fxTimer = tickSeconds(wither ? 'wither' : poison ? 'poison' : 'regeneration', level)
    const undead = MOB_DEFS[mob.type].undead
    if (regen && !undead) mob.health = Math.min(MOB_DEFS[mob.type].health, mob.health + 1)
    // the undead shrug off poison
    if ((poison && !undead && mob.health > 1) || wither) {
      mob.health -= 1
      mob.hurtAt = this.time
      if (mob.health <= 0) {
        this.kill(mob)
        return true
      }
    }
    return false
  }

  // ------------------------------------------------------------ the Drift (content phase 12)

  /** the Void Wyrm has fallen in this world (saved) */
  wyrmDefeated = false
  private crystalsAlive = 0
  private crystalTimer = 0

  /** a voidstalker blinks to a free spot up to 10 blocks away */
  private blink(mob: Mob) {
    for (let k = 0; k < 8; k++) {
      const x = Math.floor(mob.x + (this.random() - 0.5) * 20)
      const z = Math.floor(mob.z + (this.random() - 0.5) * 20)
      const y = this.world.groundY(x, z, Math.floor(mob.y) + 6) + 1
      if (Math.abs(y - mob.y) > 6 || !this.standable(x, y, z) || this.world.isSolid(x, y + 2, z)) continue
      this.events.onSpell?.('blink', mob.x, mob.y + 1.4, mob.z)
      mob.x = x + 0.5
      mob.y = y
      mob.z = z + 0.5
      this.events.onSpell?.('blink', mob.x, mob.y + 1.4, mob.z)
      return
    }
  }

  /** the boss a player at (x, z) sees in their bar (within 128 blocks), or null */
  bossNear(x: number, z: number): { name: string; left: number } | null {
    let best: Mob | null = null
    let bestD = 128 * 128
    for (const m of this.mobs.values()) {
      if (!BOSSES.has(m.type)) continue
      const d = (m.x - x) ** 2 + (m.z - z) ** 2
      if (d < bestD) {
        bestD = d
        best = m
      }
    }
    return best ? { name: MOB_DEFS[best.type].name, left: Math.max(0, best.health) / MOB_DEFS[best.type].health } : null
  }

  /** (every 2 s) a player on the Drift's main island wakes the Wyrm, unless it has fallen */
  private driftWatch(players: SimPlayer[]) {
    if (this.wyrmDefeated) return
    const near = players.some(p => isDrift(p.z) && Math.hypot(p.x - DRIFT_X0, p.z - DRIFT_Z0) < 100)
    if (!near) return
    for (const m of this.mobs.values()) if (m.type === MobType.void_wyrm) return
    const w = this.spawnMob(MobType.void_wyrm, DRIFT_X0 + 0.5, 92, DRIFT_Z0 + 40.5)
    w.wyrm = { mode: 0, t: 8, a: 0, target: null }
    this.events.onSpell?.('roar_wyrm', w.x, w.y, w.z)
  }

  /**
   * The Void Wyrm: circles the spires (breathing void fire at players now and then), every so often
   * dives at one (a heavy bite) and climbs back; while heart crystals stand it heals. Sent by a One
   * Block island it circles that island's block instead (closer, no crystals).
   */
  private wyrmTick(mob: Mob, def: MobDef, dt: number, players: SimPlayer[]) {
    const w = (mob.wyrm ??= { mode: 0, t: 8, a: 0, target: null })
    const isle = w.cx !== undefined
    const cx = w.cx ?? DRIFT_X0
    const cz = w.cz ?? DRIFT_Z0
    const cy = w.cy ?? 86
    if (isle) this.crystalsAlive = 0
    else if ((this.crystalTimer -= dt) <= 0) {
      this.crystalTimer = 2
      this.crystalsAlive = 0
      const seed = this.world.seed
      if (seed !== undefined) for (const c of crystalSpots(seed)) if (this.world.getBlock(c.x, c.y, c.z) === B.heart_crystal) this.crystalsAlive++
    }
    if (this.crystalsAlive > 0) mob.health = Math.min(def.health, mob.health + dt * (BALANCE.bosses.wyrmHeal + BALANCE.bosses.wyrmHealPerCrystal * this.crystalsAlive))
    const near = players.filter(p => !p.dead && (isle || isDrift(p.z)) && Math.hypot(p.x - cx, p.z - cz) < 110)
    w.t -= dt
    let tx: number
    let ty: number
    let tz: number
    let speed = def.speed
    if (w.mode === 1) {
      const p = near.find(q => q.id === w.target)
      if (!p || w.t <= 0) {
        w.mode = 2
        w.t = 4
      } else {
        tx = p.x
        ty = p.y - EYE_HEIGHT
        tz = p.z
        speed = def.speed * 1.6
        if (Math.hypot(p.x - mob.x, p.y - EYE_HEIGHT - mob.y, p.z - mob.z) < 3.5) {
          this.events.onHurt(p.id, def.attack, mob.x, mob.z, 'melee', mob.id)
          w.mode = 2
          w.t = 4
        }
      }
    }
    if (w.mode === 2) {
      tx = mob.x + Math.sin(mob.ry) * 10
      tz = mob.z + Math.cos(mob.ry) * 10
      ty = cy + 8
      if (mob.y > cy + 2 || w.t <= 0) {
        w.mode = 0
        w.t = 10 + this.random() * 5
      }
    }
    if (w.mode === 0) {
      w.a += dt * 0.32
      const r = isle ? 26 : 40
      tx = cx + Math.cos(w.a) * r
      tz = cz + Math.sin(w.a) * r
      ty = cy + Math.sin(w.a * 2) * 6
      // void fire at someone now and then
      if (mob.attackCd <= 0 && near.length) {
        mob.attackCd = def.flight!.every
        const p = near[Math.floor(this.random() * near.length)]
        this.launches.push({ at: this.time + 0.3, mobId: mob.id, targetId: p.id, damage: def.flight!.damage, big: true })
      }
      if (w.t <= 0 && near.length) {
        w.mode = 1
        w.t = 6
        w.target = near[Math.floor(this.random() * near.length)].id
        this.events.onSpell?.('roar_wyrm', mob.x, mob.y, mob.z)
      }
    }
    const dx = tx! - mob.x
    const dy = ty! - mob.y
    const dz = tz! - mob.z
    const d = Math.hypot(dx, dy, dz) || 1
    const step = Math.min(d, speed * dt)
    mob.x += (dx / d) * step
    mob.y += (dy / d) * step
    mob.z += (dz / d) * step
    if (Math.hypot(dx, dz) > 0.1) mob.ry = Math.atan2(dx, dz)
    mob.vy = 0
  }

  // ------------------------------------------------------------ carts (content phase 11)

  /** an item thrown out with a speed (a dropper, a launcher, a crafter's result) */
  launchItem(x: number, y: number, z: number, st: ItemDrop, vx: number, vy: number, vz: number) {
    if (this.items.size >= 256) this.dropOldestItem()
    const it: ItemEntity = { id: this.nextId++, x, y, z, vy, vx, vz, item: st.id, count: st.count, bornAt: this.time, pickupAt: this.time + 0.5 }
    if (st.damage || st.ench || st.name || st.work) it.extra = { damage: st.damage, ench: st.ench, name: st.name, work: st.work }
    this.items.set(it.id, it)
  }

  /** is a cart on (the rail in) cell (x, y, z)? (detector rails) */
  cartAt(x: number, y: number, z: number) {
    for (const m of this.mobs.values()) if (m.cart && Math.floor(m.x) === x && Math.floor(m.z) === z && Math.abs(m.y - y) < 1) return true
    return false
  }

  /** the cart (or horse) a player rides (null: none) */
  ridden(playerId: string) {
    for (const m of this.mobs.values()) if (m.cart?.rider === playerId || m.rider === playerId) return m
    return null
  }

  /**
   * A cart: on a rail it runs along it (each rail is a line between its two ends, rising ones climb a
   * block): slopes pull it, powered rails push it on (or start it away from a wall) and brake it when
   * unpowered, a rider pushes it the way they look, a player walking into it shoves it; it runs into
   * the next rail at each end, and stops where the track ends. Off rails it falls and slides to a stop.
   */
  private cartTick(mob: Mob, dt: number, players: SimPlayer[]) {
    const c = mob.cart!
    const w = this.world
    const get = (x: number, y: number, z: number) => w.getBlock(x, y, z)
    // a rider who is gone or dead gets off
    if (c.rider && !players.some(p => p.id === c.rider)) {
      this.events.onRide?.(c.rider, null)
      c.rider = null
    }
    const fx = Math.floor(mob.x)
    const fz = Math.floor(mob.z)
    let by = Math.floor(mob.y + 0.01)
    let id = get(fx, by, fz)
    if (!isRail(id) && isRail(get(fx, by - 1, fz))) id = get(fx, --by, fz)
    if (!isRail(id)) {
      c.vy -= GRAVITY * dt
      const ground = w.groundY(fx, fz, mob.y + 0.5) + 1
      mob.y = Math.max(ground, mob.y + c.vy * dt)
      if (mob.y <= ground) c.vy = 0
      const k = Math.exp(-(mob.y <= ground ? 4 : 0.5) * dt)
      c.vx *= k
      c.vz *= k
      const nx = mob.x + c.vx * dt
      const nz = mob.z + c.vz * dt
      if (!w.isSolid(Math.floor(nx), Math.floor(mob.y + 0.2), Math.floor(nz))) {
        mob.x = nx
        mob.z = nz
      } else c.vx = c.vz = 0
      if (mob.y < -20) this.mobs.delete(mob.id)
      return
    }
    const shape = RAIL_SHAPE[id]
    const [a, b] = RAIL_ENDS[shape]
    const rise = RAIL_RISE[shape]
    const ax = fx + 0.5 + D4[a][0] * 0.5
    const az = fz + 0.5 + D4[a][1] * 0.5
    const ay = by + (rise === a ? 1 : 0)
    let ex = fx + 0.5 + D4[b][0] * 0.5 - ax
    let ey = by + (rise === b ? 1 : 0) - ay
    let ez = fz + 0.5 + D4[b][1] * 0.5 - az
    const len = Math.hypot(ex, ey, ez)
    ex /= len
    ey /= len
    ez /= len
    let s = c.vx * ex + c.vy * ey + c.vz * ez
    // slopes
    s -= 9.8 * ey * dt
    // a rider pushes it the way they look (gently)
    if (c.rider) {
      const r = players.find(p => p.id === c.rider)
      if (r?.push && Math.abs(s) < 4) s += (r.push[0] * ex + r.push[1] * ez) * 4 * dt
    }
    // someone walking into it shoves it
    for (const p of players) {
      if (p.id === c.rider) continue
      const dx = mob.x - p.x
      const dz = mob.z - p.z
      const d = Math.hypot(dx, dz)
      if (d < 0.9 && d > 0.01 && Math.abs(p.y - EYE_HEIGHT - mob.y) < 1 && Math.abs(s) < 3) s += ((dx / d) * ex + (dz / d) * ez) * 8 * dt
    }
    const base = RAIL_BASE[id]
    if (base === B.powered_rail_0) {
      if (id & 1) {
        if (Math.abs(s) < 0.1) {
          // standing still: off away from a wall at one end
          if (w.isSolid(fx + D4[a][0], by, fz + D4[a][1])) s = 2
          else if (w.isSolid(fx + D4[b][0], by, fz + D4[b][1])) s = -2
        } else s += Math.sign(s) * BALANCE.carts.poweredBoost * dt
      } else s *= Math.max(0, 1 - BALANCE.carts.brake * dt)
    } else if (base === B.activator_rail_0 && id & 1 && c.rider) {
      this.events.onRide?.(c.rider, null)
      c.rider = null
    }
    s *= Math.exp(-(c.rider ? BALANCE.carts.frictionRidden : BALANCE.carts.frictionEmpty) * dt)
    if (Math.abs(s) < 0.02) s = 0
    s = Math.max(-BALANCE.carts.maxSpeed, Math.min(BALANCE.carts.maxSpeed, s))
    let t = ((mob.x - ax) * ex + (mob.y - ay) * ey + (mob.z - az) * ez) / len
    t = Math.max(0, Math.min(1, t)) + (s * dt) / len
    if (t > 1 || t < 0) {
      const exit = t > 1 ? b : a
      const next = railToward(fx, by, fz, exit, get)
      const nid = next ? get(next[0], next[1], next[2]) : 0
      const entry = (exit + 2) & 3
      const ns = next ? RAIL_SHAPE[nid] : -1
      if (next && ns >= 0 && (RAIL_ENDS[ns][0] === entry || RAIL_ENDS[ns][1] === entry)) {
        const [nx, ny, nz] = next
        const other = RAIL_ENDS[ns][0] === entry ? RAIL_ENDS[ns][1] : RAIL_ENDS[ns][0]
        const px = nx + 0.5 + D4[entry][0] * 0.5
        const pz = nz + 0.5 + D4[entry][1] * 0.5
        const py = ny + (RAIL_RISE[ns] === entry ? 1 : 0)
        let ox = nx + 0.5 + D4[other][0] * 0.5 - px
        let oy = ny + (RAIL_RISE[ns] === other ? 1 : 0) - py
        let oz = nz + 0.5 + D4[other][1] * 0.5 - pz
        const ol = Math.hypot(ox, oy, oz)
        ox /= ol
        oy /= ol
        oz /= ol
        // just inside the next cell, moving on along its rail
        mob.x = px + ox * 0.02
        mob.y = py + oy * 0.02
        mob.z = pz + oz * 0.02
        const speed = Math.abs(s)
        c.vx = ox * speed
        c.vy = oy * speed
        c.vz = oz * speed
        if (speed > 0.01) mob.ry = Math.atan2(ox, oz)
        return
      }
      // the end of the track
      s = 0
      t = Math.max(0, Math.min(1, t))
    }
    mob.x = ax + ex * t * len
    mob.y = ay + ey * t * len
    mob.z = az + ez * t * len
    c.vx = ex * s
    c.vy = ey * s
    c.vz = ez * s
    mob.vy = 0
    if (s > 0.01) mob.ry = Math.atan2(ex, ez)
    else if (s < -0.01) mob.ry = Math.atan2(-ex, -ez)
  }

  // ------------------------------------------------------------ townsfolk, raids (content phase 10)

  /** the nearest mob of one of `types` within `range` */
  private nearestMob(mob: Mob, range: number, types: Set<number>) {
    let best: Mob | null = null
    let bestD = range * range
    for (const m of this.mobs.values()) {
      if (m === mob || !types.has(m.type) || m.curing) continue
      const d = dist2(m, mob)
      if (d < bestD) {
        bestD = d
        best = m
      }
    }
    return best
  }

  /**
   * Townsfolk: run from monsters and raiders, stop to look at a player near, restock at their
   * workstation (twice a day), keep close to their village (by night at their workstation), find work.
   */
  private townsfolk(mob: Mob, dt: number, players: SimPlayer[]) {
    const t = (mob.town ??= newTown())
    if ((mob.think = (mob.think ?? this.random() * 3) - dt) <= 0) {
      mob.think = 3 + this.random() * 2
      this.work(mob, t)
    }
    const threat = this.nearestMob(mob, 9, THREATS)
    if (threat) {
      this.toward(mob, 2 * mob.x - threat.x, 2 * mob.z - threat.z, 1.5)
      return
    }
    if (mob.fleeTimer > 0 && mob.target) {
      const p = players.find(q => q.id === mob.target)
      if (p) {
        this.toward(mob, 2 * mob.x - p.x, 2 * mob.z - p.z, 1.5)
        return
      }
    }
    const near = this.nearest(mob, players, 3.5)
    if (near) {
      mob.ry = Math.atan2(near.x - mob.x, near.z - mob.z)
      return
    }
    if (t.job) {
      const [jx, , jz] = t.job
      const dj = (mob.x - jx - 0.5) ** 2 + (mob.z - jz - 0.5) ** 2
      if (this.isDay && this.time >= t.restockAt) {
        if (dj < 2.4 * 2.4) {
          restock(t)
          t.restockAt = this.time + DAY_LENGTH / BALANCE.townsfolk.restocksPerDay
        } else this.toward(mob, jx + 0.5, jz + 0.5, 0.8)
        return
      }
      if (!this.isDay) {
        if (dj > 2.5 * 2.5) this.toward(mob, jx + 0.5, jz + 0.5, 0.8)
        return
      }
    }
    if (t.home) {
      const dh = (mob.x - t.home[0]) ** 2 + (mob.z - t.home[1]) ** 2
      const lim = this.isDay ? 26 : 7
      if (dh > lim * lim) {
        this.toward(mob, t.home[0], t.home[1], 0.8)
        return
      }
    }
    this.wander(mob, dt)
    this.mx = mob.dx
    this.mz = mob.dz
    this.sp = 0.6
  }

  /** a townsperson checks its workstation is still there, or looks for one near (unclaimed) */
  private work(mob: Mob, t: Town) {
    if (mob.type !== MobType.townsfolk) return
    if (t.job) {
      const [x, y, z] = t.job
      const id = this.world.getBlock(x, y, z)
      if (id === B.unloaded || JOB_OF[id] === t.prof + 1) return
      t.job = null
      // one who never traded forgets the work
      if (!hasTraded(t)) {
        t.prof = -1
        t.uses = []
        t.demand = []
      }
    }
    // one with a profession (traded, or cured) looks for its own kind of workstation; one without takes any
    const want = t.prof >= 0 ? t.prof : -1
    const fx = Math.floor(mob.x)
    const fy = Math.floor(mob.y)
    const fz = Math.floor(mob.z)
    for (let dy = -2; dy <= 2; dy++)
      for (let dz = -8; dz <= 8; dz++)
        for (let dx = -8; dx <= 8; dx++) {
          const j = JOB_OF[this.world.getBlock(fx + dx, fy + dy, fz + dz)]
          if (!j || (want >= 0 && j !== want + 1)) continue
          const x = fx + dx
          const y = fy + dy
          const z = fz + dz
          let taken = false
          for (const o of this.mobs.values())
            if (o.town?.job && o.town.job[0] === x && o.town.job[1] === y && o.town.job[2] === z) {
              taken = true
              break
            }
          if (taken) continue
          t.job = [x, y, z]
          if (t.prof < 0) {
            t.prof = j - 1
            t.restockAt = 0
          }
          this.events.onSpell?.('work', mob.x, mob.y + 2.1, mob.z)
          return
        }
  }

  /** zombies and raiders after a townsperson (no player close): true when they went for one */
  private hunt(mob: Mob, def: MobDef, players: SimPlayer[]) {
    if (this.nearest(mob, players, 10)) return false
    const prey = this.nearestMob(mob, 16, TOWNSFOLK)
    if (!prey) return false
    const dx = prey.x - mob.x
    const dz = prey.z - mob.z
    const d = Math.hypot(dx, dz)
    mob.ry = Math.atan2(dx, dz)
    mob.target = null
    if (def.ai === 'archer' || def.ai === 'hexer') {
      if (d > 9) this.toward(mob, prey.x, prey.z)
      if (d <= 12 && mob.attackCd <= 0) {
        const hexer = def.ai === 'hexer'
        mob.attackCd = hexer ? 4 : 2
        if (hexer) this.events.onSpell?.('fangs', prey.x, prey.y, prey.z)
        else this.events.onArrow(mob.x, mob.y + 1.5, mob.z, prey.x, prey.y + 1.2, prey.z)
        if (this.shots.length >= 64) this.shots.shift()
        this.shots.push({ at: this.time + (hexer ? 0.8 : d / 30), mobId: prey.id, damage: hexer ? 6 : def.attack, x: prey.x, y: prey.y, z: prey.z, fromX: mob.x, fromZ: mob.z, by: '', drop: false, fire: false, knock: 0.3 })
      }
      return true
    }
    if (d > 1 + def.width / 2) this.toward(mob, prey.x, prey.z)
    else if (mob.attackCd <= 0) {
      mob.attackCd = 1
      prey.bitten = mob.type
      this.hurtMob(prey, def.attack, '', dx, dz, 0.4)
    }
    return true
  }

  /** a hollow townsperson is itself again: a townsperson (its old work), cheaper with everyone */
  private cure(mob: Mob) {
    this.mobs.delete(mob.id)
    const m = this.spawnMob(MobType.townsfolk, mob.x, mob.y, mob.z)
    m.town = mob.town ?? newTown()
    m.town.cured = true
    m.keep = true
    m.ry = mob.ry
    this.events.onSpell?.('cured', mob.x, mob.y + 1, mob.z)
  }

  /** is the block there (the server generates a missing chunk; the browser waits for it) */
  private loaded(x: number, y: number, z: number) {
    return this.world.getBlock(x, y, z) !== B.unloaded
  }

  /** (generation version 3) townsfolk move into a village the first time a player comes near: one per house, two more by the well */
  private populate(players: SimPlayer[]) {
    const seed = this.world.seed
    if ((this.world.genVersion ?? 1) < 3 || isMadeWorld(this.world.genVersion) || seed === undefined) return
    for (const p of players) {
      const v = villageAt(seed, p.x, p.z)
      if (!v || this.populated.has(v.id) || (p.x - v.x) ** 2 + (p.z - v.z) ** 2 > 80 * 80) continue
      const houses = v.parts.filter(q => q.kind === 'house')
      const spots = houses.map(houseSpots)
      if (spots.some(s => !this.loaded(Math.floor(s.stand[0]), s.stand[1], Math.floor(s.stand[2])))) continue
      this.populated.add(v.id)
      if (this.townCount() + houses.length + 2 > TOWN_LIMIT) continue
      const home: [number, number] = [v.x + 0.5, v.z + 0.5]
      houses.forEach((h, i) => {
        const s = spots[i]
        const m = this.spawnMob(MobType.townsfolk, s.stand[0], s.stand[1], s.stand[2])
        m.keep = true
        m.town = newTown(h.prof)
        m.town.job = s.job
        m.town.home = home
      })
      for (let k = 0; k < 2; k++) {
        const m = this.spawnMob(MobType.townsfolk, v.x + (k ? 4.5 : -3.5), v.y, v.z + 3.5)
        m.keep = true
        m.town!.home = home
      }
    }
  }

  /** a free spot on the surface `min..max` blocks from a player (null: none found) */
  private surfaceSpot(p: SimPlayer, min: number, max: number) {
    for (let k = 0; k < 6; k++) {
      const a = this.random() * Math.PI * 2
      const d = min + this.random() * (max - min)
      const x = Math.floor(p.x + Math.cos(a) * d)
      const z = Math.floor(p.z + Math.sin(a) * d)
      if (!this.loaded(x, 64, z)) continue
      const top = this.world.topY(x, z)
      if (top < 0 || !this.standable(x, top + 1, z)) continue
      const biome = this.world.seed !== undefined ? BIOME_NAMES[biomeAt(this.world.seed, x, z, this.world.genVersion ?? 1)] : 'plains'
      return { x, y: top + 1, z, biome }
    }
    return null
  }

  /** now and then (every 2 s a check): a raider patrol (villages' worlds only), the peddler by day */
  private visitors(players: SimPlayer[]) {
    if (!players.length) return
    this.patrolTimer -= 2
    this.peddlerTimer -= 2
    const p = players[Math.floor(this.random() * players.length)]
    if (this.patrolTimer <= 0) {
      this.patrolTimer = BALANCE.visitors.patrolEvery + this.random() * BALANCE.visitors.patrolExtra
      if (!this.peaceful && (this.world.genVersion ?? 1) >= 3 && !isMadeWorld(this.world.genVersion) && this.random() < BALANCE.visitors.patrolChance) {
        const s = this.surfaceSpot(p, 28, 44)
        if (s && PATROL_BIOMES.has(s.biome)) {
          const n = 2 + Math.floor(this.random() * 3)
          for (let k = 0; k < n; k++) {
            const type = k > 0 && this.random() < 0.25 ? MobType.brute : MobType.marauder
            const m = this.spawnMob(type, s.x + 0.5 + (k % 2) * 1.5, s.y, s.z + 0.5 + Math.floor(k / 2) * 1.5)
            if (k === 0) m.captain = true
          }
        }
      }
    }
    if (this.peddlerTimer <= 0) {
      this.peddlerTimer = BALANCE.visitors.peddlerEvery + this.random() * BALANCE.visitors.peddlerExtra
      let here = false
      for (const m of this.mobs.values()) if (m.type === MobType.peddler) here = true
      if (!here && this.isDay && this.random() < BALANCE.visitors.peddlerChance) {
        const s = this.surfaceSpot(p, 10, 20)
        if (s && !CINDER_BIOMES.has(s.biome)) {
          const m = this.spawnMob(MobType.peddler, s.x + 0.5, s.y, s.z + 0.5)
          const pool = PEDDLER_TRADES.map((_, i) => i)
          const wares: number[] = []
          while (wares.length < 6 && pool.length) wares.push(pool.splice(Math.floor(this.random() * pool.length), 1)[0])
          m.town!.wares = wares
          m.town!.leaveAt = this.time + BALANCE.visitors.peddlerStays
          this.events.onSpell?.('peddler', m.x, m.y + 1, m.z)
        }
      }
    }
  }

  /**
   * An Ill Omen comes to a village (the session calls this): a raid of 2 + level waves (at most 7).
   * False when one is on there already, or nobody lives there.
   */
  startRaid(village: string, x: number, z: number, level: number) {
    // Peaceful: no raids (nor their reward for a raid nobody fought)
    if (this.peaceful || this.raids.some(r => r.village === village)) return false
    let folk = false
    for (const m of this.mobs.values()) if (m.type === MobType.townsfolk && (m.x - x) ** 2 + (m.z - z) ** 2 < 56 * 56) folk = true
    if (!folk) return false
    const lv = Math.max(1, Math.min(5, Math.floor(level)))
    this.raids.push({ id: this.nextRaid++, village, x, z, level: lv, wave: 0, waves: Math.min(BALANCE.raids.maxWaves, 2 + lv), state: 'wait', timer: 8, idle: 0, raiders: [], total: 1 })
    this.events.onSpell?.('horn', x, 0, z)
    return true
  }

  /** the raid a player at (x, z) sees (within 112 blocks of its village), or null */
  raidNear(x: number, z: number): RaidInfo | null {
    for (const r of this.raids) {
      if ((x - r.x) ** 2 + (z - r.z) ** 2 > 112 * 112) continue
      let left = 0
      for (const id of r.raiders) left += Math.max(0, this.mobs.get(id)?.health ?? 0)
      return { wave: Math.min(r.waves, r.wave + (r.state === 'wait' ? 1 : r.state === 'fight' ? 1 : 0)), waves: r.waves, left: r.state === 'fight' ? left / r.total : r.state === 'wait' ? 1 : 0, state: r.state }
    }
    return null
  }

  private tickRaids(dt: number, players: SimPlayer[]) {
    for (let i = this.raids.length - 1; i >= 0; i--) {
      const r = this.raids[i]
      r.timer -= dt
      let someone = false
      for (const p of players) if ((p.x - r.x) ** 2 + (p.z - r.z) ** 2 < 112 * 112) someone = true
      r.idle = someone ? 0 : r.idle + dt
      // nobody about for five minutes: it fades
      if (r.idle > 300) r.state = 'lost'
      if (r.state === 'wait' && r.timer <= 0 && someone) this.spawnWave(r)
      else if (r.state === 'fight') {
        let n = 0
        for (const id of r.raiders) if (this.mobs.has(id)) r.raiders[n++] = id
        r.raiders.length = n
        if (!r.raiders.length) {
          r.wave++
          if (r.wave >= r.waves) {
            r.state = 'won'
            r.timer = 8
            // everyone who stood by the village is its hero (cheaper trades)
            for (const p of players) if ((p.x - r.x) ** 2 + (p.z - r.z) ** 2 < 96 * 96) this.events.onEffect?.(p.id, 'hero', BALANCE.raids.heroSeconds, r.level - 1)
            this.events.onSpell?.('victory', r.x, 0, r.z)
          } else {
            r.state = 'wait'
            r.timer = 12
          }
        } else if (r.timer <= 0) {
          // every few seconds: is anyone still living there?
          r.timer = 2
          let folk = false
          for (const m of this.mobs.values()) if (m.type === MobType.townsfolk && (m.x - r.x) ** 2 + (m.z - r.z) ** 2 < 56 * 56) folk = true
          if (!folk) {
            r.state = 'lost'
            r.timer = 8
          }
        }
      }
      if ((r.state === 'won' || r.state === 'lost') && r.timer <= 0) {
        for (const id of r.raiders) {
          const m = this.mobs.get(id)
          if (m) m.raid = undefined
        }
        this.raids.splice(i, 1)
      } else if (r.state === 'lost' && r.timer > 8) r.timer = 8
    }
  }

  /** the next wave: on the land 30..38 blocks from the plaza */
  private spawnWave(r: Raid) {
    let spot: { x: number; y: number; z: number } | null = null
    for (let k = 0; k < 10 && !spot; k++) {
      const a = this.random() * Math.PI * 2
      const d = 30 + this.random() * 8
      const x = Math.floor(r.x + Math.cos(a) * d)
      const z = Math.floor(r.z + Math.sin(a) * d)
      if (!this.loaded(x, 64, z)) continue
      const top = this.world.topY(x, z)
      if (top >= 0 && this.standable(x, top + 1, z)) spot = { x, y: top + 1, z }
    }
    if (!spot) {
      r.timer = 3
      return
    }
    r.raiders = []
    r.total = 0
    for (const [type, n] of WAVES[Math.min(WAVES.length - 1, r.wave + Math.max(0, r.level - 3))]) {
      for (let k = 0; k < n; k++) {
        const gx = spot.x + Math.floor(this.random() * 5) - 2
        const gz = spot.z + Math.floor(this.random() * 5) - 2
        const gy = this.world.topY(gx, gz) + 1
        const ok = Math.abs(gy - spot.y) <= 2 && this.standable(gx, gy, gz)
        const m = this.spawnMob(type as MobTypeId, (ok ? gx : spot.x) + 0.5, ok ? gy : spot.y, (ok ? gz : spot.z) + 0.5)
        m.raid = r.id
        r.raiders.push(m.id)
        r.total += m.health
      }
    }
    r.state = 'fight'
    r.timer = 2
    this.events.onSpell?.('horn', spot.x, spot.y, spot.z)
  }

  // ------------------------------------------------------------ items

  private tickItems(dt: number, players: SimPlayer[]) {
    for (const [id, it] of this.items) {
      // (lifetime over, or fallen into a void world's void)
      if (this.time - it.bornAt > ITEM_LIFETIME || it.y < -20) {
        this.items.delete(id)
        continue
      }
      // an experience orb flies to the nearest player close by
      if (it.item === XP_ORB && this.time >= it.pickupAt) {
        let near: SimPlayer | null = null
        let best = ORB_PULL * ORB_PULL
        for (const p of players) {
          const d = (p.x - it.x) ** 2 + (p.y - EYE_HEIGHT + 0.6 - it.y) ** 2 + (p.z - it.z) ** 2
          if (d < best) {
            best = d
            near = p
          }
        }
        if (near) {
          const tx = near.x - it.x
          const ty = near.y - EYE_HEIGHT + 0.6 - it.y
          const tz = near.z - it.z
          const d = Math.sqrt(tx * tx + ty * ty + tz * tz) || 1
          const speed = Math.min(d / dt, 3 + (ORB_PULL - d) * 1.5)
          it.x += (tx / d) * speed * dt
          it.y += (ty / d) * speed * dt
          it.z += (tz / d) * speed * dt
          it.vy = 0
        }
      }
      // thrown sideways (a dropper): it flies on, slowing, until a wall stops it
      if (it.vx || it.vz) {
        const nx = it.x + (it.vx ?? 0) * dt
        const nz = it.z + (it.vz ?? 0) * dt
        if (this.world.isSolid(Math.floor(nx), Math.floor(it.y + 0.1), Math.floor(nz))) it.vx = it.vz = 0
        else {
          it.x = nx
          it.z = nz
          const k = Math.exp(-(it.vy === 0 ? 6 : 1) * dt)
          it.vx = (it.vx ?? 0) * k
          it.vz = (it.vz ?? 0) * k
          if (Math.abs(it.vx) + Math.abs(it.vz) < 0.05) it.vx = it.vz = 0
        }
      }
      const ground = this.world.groundY(Math.floor(it.x), Math.floor(it.z), it.y + 0.3) + 1
      if (it.y > ground + 0.01 || it.vy > 0) {
        it.vy -= GRAVITY * dt
        it.y = Math.max(ground, it.y + it.vy * dt)
      } else {
        it.y = ground
        it.vy = 0
      }
      if (this.time < it.pickupAt) continue
      for (const p of players) {
        const dx = p.x - it.x
        const dz = p.z - it.z
        // Java: player box grown by 1 block sideways; a little extra downwards so
        // drops that fell into a freshly dug hole next to the player are collected
        const feet = p.y - EYE_HEIGHT
        if (dx * dx + dz * dz < 1.6 * 1.6 && it.y + 0.25 > feet - 1.05 && it.y < feet + 2.3) {
          const taken = this.events.onPickup(p.id, it.item, it.count, it.extra)
          if (taken >= it.count) {
            this.items.delete(id)
            break
          }
          if (taken > 0) it.count -= taken
        }
      }
    }
  }
}

/** n e s w steps */
const D4: [number, number][] = [[0, -1], [1, 0], [0, 1], [-1, 0]]

const dist2 = (a: { x: number; z: number }, b: { x: number; z: number }) => {
  const dx = a.x - b.x
  const dz = a.z - b.z
  return dx * dx + dz * dz
}
