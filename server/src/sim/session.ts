/**
 * One game world's rules: block breaking / placing (with drops), inventories,
 * furnaces, mobs, item entities and the day cycle. The Colyseus room runs it
 * for multiplayer (authoritative); the browser runs the same class for
 * single player.
 */
import { BALANCE } from './content/data/balance.ts'
import { removalResult } from './removal.ts'
import {
  B,
  BLOCK_DEFS,
  BLOCK_LIMIT,
  GROW,
  HARDENS,
  MERGE,
  PARTNER_DY,
  PARTNER_ID,
  TOGGLE,
  HARVEST,
  LEAVES,
  LIGHT_EMIT,
  LOGS,
  OPAQUE,
  REPLACEABLE,
  SOIL,
  SOLID,
  STRIP,
  CHEST_RIGHT,
  bedPartner,
  blockDrops,
  canStand,
  chestFacing,
  chestFacingOf,
  chestPartner,
  furnaceVariant,
  isBed,
  isBedHead,
  isChest,
  isDoubleChest,
  isFarmland,
  isFurnace,
  isLitFurnace,
  useAction,
  ORE_XP,
  canHarvest,
  ATTACH,
  COMPOST,
  bucketUse,
  PLACE_VARIANT,
  POTTED,
  POT_PLANT,
  SUPPORT,
  furnaceKindOf,
  isCampfire,
  isContainer,
  containerSize,
  canBoneMeal
} from './blocks.ts'
import { BIG_PART, DIRS, MODEL_PART, bigPaintingParts, isSign, modelParts } from './shapes.ts'
import { SignStore, cleanSign } from './signs.ts'
import { DIR6 } from './circuits.ts'
import { EFFECT_REGISTRY, FLOWERS, ITEM_REGISTRY, MOB_DATA, WOODS, rollLoot } from './content/index.ts'
import { buildTree } from './trees.ts'
import { CHEST_SIZE, ChestStore } from './chests.ts'
import { DAY_LENGTH } from './constants.ts'
import { MOB_DEFS } from './mobs.ts'
import { HEIGHT, PLAYER_HALF_WIDTH, PLAYER_HEIGHT } from './constants.ts'
import { FUEL, FurnaceStore, type FurnaceData, type FurnaceSlot } from './furnace.ts'
import Inventory, { cleanStack, consumeForPlace, eatHeld, swapHeld, wearForAttack, wearForBreak, type ItemStack, type Slots } from './inventory.ts'
import {
  CRIT,
  CRIT_CHARGE,
  GUARD_DELAY,
  OFFHAND,
  afterArmor,
  armorTotals,
  armorWear,
  arrowDamage,
  bowPower,
  chargeOf,
  shieldIn,
  shieldStops,
  shieldWear,
  strengthOf,
  traceArrow,
  type ArrowPath
} from './combat.ts'
import { MobSim, MobType, weaponDamage, type Mob, type MobTypeId, type SimPlayer, type SimWorld } from './mobs.ts'
import { CIRCUIT_KIND, Circuits, type Stack1 } from './circuits.ts'
import { driftArrival, exitGate, isDrift } from './drift.ts'
import { isSky, skyArrival } from './skylands.ts'
import { BEACON_BASE, BEACON_EFFECTS, BEACON_NEEDS } from './content/data/drift.ts'
import { isRail, shapeRail } from './rails.ts'
import { findRecipe } from './crafting.ts'
import { EYE_HEIGHT } from './constants.ts'
import { BIOME, biomeAt, findSpawn, findWorldSpawn, isMadeWorld, structureLootAt, villageAt } from './worldgen.ts'
import { inGround } from './ground.ts'
import { VILLAGE_RADIUS } from './villages.ts'
import { PROFESSIONS, nextLevelXp, offersOf, tradeDone, tradeList, tradePrice, type Offer } from './townsfolk.ts'
import { LEVEL_XP } from './content/data/townsfolk.ts'
import { findCinderSpot, isCinder, toCinder, toWorld } from './cinder.ts'
import { alembicAccepts, brewSecond, isAlembic, isHiddenItem } from './brewing.ts'
import {
  ANVIL_CHIP_CHANCE,
  brambleLevel,
  enchLevel,
  enchantFinds,
  longshotFactor,
  meleeBonus,
  protectionFactor,
  countShelves,
  fireproofSet
} from './enchant.ts'
import { XP_ORB, deathDrop, splitOrbs } from './xp.ts'
import { addEffect, applyEffects, effectLevel, instantAmount, meleeEffectBonus, pruneEffects, resistanceFactor } from './effects.ts'
import type { HurtKind } from './mobs.ts'
import { MIDNIGHT, START_TIME, WAKE_TIME, isDaytime, timeOfDay } from './time.ts'
import { newSkyClock, skyPlain, skyTimeOf, skyWake, type SkyClock } from './skyclock.ts'
import { cleanJob, jobOffer, type Job, type JobView } from './jobs.ts'
import { KNOB_DEFAULTS, cleanKnobs, knobNumber, rewardAmount, type KnobValues } from './knobs.ts'
import { weatherAt, type Weather } from './weather.ts'
import { chunkOf, editKey, parseEditKey } from './voxel.ts'
import { WaterFlow, isWater } from './water.ts'
import { DRY_SECONDS, heatNear, isHeat, soakCells } from './soak.ts'
import { CHEST_ROLLS, ISLE_ANIMALS, ISLE_CROWDED_EVERY, ISLE_FULL_EVERY, ISLE_KEEP, ISLE_MONSTERS, ISLE_ZONE, ISLE_ROOM_PER, ISLE_ROOM_RADIUS, ISLE_Y, OneBlock, PLATFORM_RADIUS, REWARD_CELLS, SKYFARER_FIRST, SKYFARER_GAP, SKYFARER_GAP_EXTRA, SKYFARER_STAYS, WYRM_STAGE, isIsleCell, islandView, isleStand, skyfarerWares, type Island, type IslandView, type IsleNews } from './oneblock.ts'

/** how far apart two players' eyes may be for a hit (the browser's reach, 3.5 to the body, and slack) */
const PVP_REACH = 5.5
/**
 * Player against player: blows and arrows hit harder (BALANCE.combat.pvpDamage), but no single one does
 * more than PVP_MOST before armour, so nobody falls to one hit from full health (20)
 */
const PVP_DAMAGE = BALANCE.combat.pvpDamage
const PVP_MOST = 19
/** Creative blows hurt nobody; one lands on a player at most this often (s: their hurt cooldown, as in Survival) */
const TAP_EVERY = 0.5
/** written signs a world keeps at most (each is a few dozen bytes in the room state and the save) */
export const MAX_SIGNS = 4000

export type SessionWorld = SimWorld & {
  /** reads any block, generating it if need be (an Ember Gate's far side); missing = getBlock */
  probe?(x: number, y: number, z: number): number
  setBlock(x: number, y: number, z: number, id: number): void
  /** the edit at a position (crops and farmland are always edits): no chunk generation needed */
  editAt(x: number, y: number, z: number): number | undefined
  /** is the chunk with this block loaded? (moisture checks only look at loaded ground) */
  isLoaded(x: number, z: number): boolean
}

/** an open chest: one or two (double) chests, their slots side by side */
export type ChestView = { keys: string[]; slots: Slots }
export type SleepCheck = 'ok' | 'day' | 'monsters' | 'far'

/** crops on dry farmland grow this many times slower than on wet (Java-like: ~6 min wet, ~12 min dry) */
const DRY_SLOWDOWN = 2
/** moisture: water within this many blocks (horizontal) of the farmland */
const WATER_REACH = 4
/** crops and saplings need light: open sky above, or a light source this close */
const LIGHT_REACH = 4
/** leaves farther than this (through leaves) from any log decay */
const LEAF_REACH = 4
/** a broken log makes the leaves this close check whether they still have a log */
const DECAY_AREA = 5
/**
 * grass spreading over bare dirt (players' asks, 2026-12): columns looked at round each player each
 * second, how far out; a column's top is looked at about every 100 s (49 x 49 / 24). Dirt with grass
 * beside it greens then; on its own, in a grassy biome, one look in GRASS_SELF_ODDS
 */
const GRASS_TRIES = 24
/** Star Fall: stars may fall from a little before midnight to the end of the day's count (time of day, s) */
const STAR_OPEN = MIDNIGHT - 40
const STAR_CLOSE = Math.min(MIDNIGHT + 100, DAY_LENGTH)
const GRASS_REACH = 24
const GRASS_SELF_ODDS = 6
/**
 * Dirt left under the open sky (put down, or what was on it taken away) greens soon after (the user,
 * 2026-12-17: "dirt in the sunlight grows grass on top"): GREEN_MIN s plus up to GREEN_MORE s by day; by
 * night one look in GREEN_NIGHT_ODDS greens it (moonlight: a minute or so). At most GREEN_MAX wait at once
 */
const GREEN_MIN = 6
const GREEN_MORE = 10
const GREEN_NIGHT_ODDS = 3
const GREEN_MAX = 4096
/** biomes where bare dirt greens on its own (the Skylands count as meadow) */
const GRASSY = new Set<number>([BIOME.plains, BIOME.forest, BIOME.mountains, BIOME.meadow, BIOME.marsh, BIOME.autumn_forest, BIOME.redwood_grove])

export type SessionEvents = {
  /** a block changed (multiplayer: broadcast it) */
  onBlock(x: number, y: number, z: number, id: number): void
  /**
   * a player was hit from (x, z) (after armour; blocked = a raised shield stopped it, amount 0; tap = a
   * Creative blow: pushed back, a flash and a cry, amount 0)
   */
  onHurt(playerId: string, amount: number, x: number, z: number, blocked?: boolean, tap?: boolean): void
  /** survival multiplayer: a player's blow or arrow hurt another player (the kill message names them) */
  onPvpHit?(attackerId: string, targetId: string): void
  /** a player picked items up (already added to their inventory) */
  onPickup(playerId: string, item: string, count: number): void
  onExplosion(x: number, y: number, z: number, blocks: { x: number; y: number; z: number; type: number }[]): void
  onArrow(fx: number, fy: number, fz: number, tx: number, ty: number, tz: number, t?: number): void
  onFurnace(key: string, data: FurnaceData | null): void
  /** a chest's contents changed (null = the chest is gone) */
  onChest?(key: string, slots: Slots | null): void
  /** content phase 9: a splash potion flew from (fx..) and burst at (tx..) after t s, in this colour */
  onSplash?(fx: number, fy: number, fz: number, tx: number, ty: number, tz: number, t: number, color: string): void
  /** a player got an instant effect (healing / harming / saturation: the browser applies it to health) */
  onInstant?(playerId: string, effect: string, amount: number): void
  /** a player's effects changed (their inventory goes back to them) */
  onEffects?(playerId: string): void
  /** a fireball flies (a cinderwisp's, a wailer's big one) */
  onFireball?(fx: number, fy: number, fz: number, tx: number, ty: number, tz: number, t: number, big: boolean): void
  /** a player went through an Ember Gate: they stand at (x, y, z) now (feet) */
  onTravel?(playerId: string, x: number, y: number, z: number): void
  /** content phase 10: a player opened trading with a townsperson (or the trades changed after a trade) */
  onTrade?(playerId: string, view: TradeView): void
  /** something to see and hear in the world (fangs, a hag drinking, a cure, a raid's horn...) */
  onSpell?(kind: string, x: number, y: number, z: number): void
  /** a player's job from the townsfolk changed (taken, a monster counted, handed in: null) */
  onJob?(playerId: string, job: Job | null): void
  /** Star Fall: a star falls to (x, y, z) tonight ('fall'), or a player (playerId) reached it first ('claim') */
  onStar?(kind: 'fall' | 'claim', x: number, y: number, z: number, playerId: string | null): void
  /** content phase 11: a player got onto a cart (mobId) or off it (null) */
  onRide?(playerId: string, mobId: number | null): void
  /** a player opened a cart's chest / funnel (key: its container) */
  onOpenCart?(playerId: string, key: string, size: number): void
  /** a hag's potion flies */
  onThrow?(fx: number, fy: number, fz: number, tx: number, ty: number, tz: number, t: number, color: string): void
  /** One Block: something happened on an island (owner: its player's key, '' in single player): its panel shows it */
  onIsland?(owner: string, view: IslandView, news: IsleNews): void
  /**
   * a player did something their achievements count: 'kill' / 'tame' (a creature type), 'job' (one
   * finished), 'star' (a fallen star reached first)
   */
  onFeat?(playerId: string, kind: string, what: number | string): void
}

/** what the trading screen shows: who, their level, experience, and the offers */
export type TradeView = { mobId: number; name: string; level: number; xp: number; next: number; peddler: boolean; offers: Offer[]; job?: JobView | null }

/** finds a player's inventory (server: per connected player; browser: the local one) */
export type InventoryLookup = (playerId: string) => Inventory | null

/** blocks a client may place directly: block items, the blocks other items place (seeds...), facings */
const PLACEABLE = new Uint8Array(BLOCK_LIMIT)
for (const d of BLOCK_DEFS) if (d && (d.item || (isFurnace(d.id) && !isLitFurnace(d.id)) || isChest(d.id) || PLACE_VARIANT[d.id])) PLACEABLE[d.id] = 1
for (const it of ITEM_REGISTRY.values()) if (it.block !== undefined) PLACEABLE[it.block] = 1
for (const d of BLOCK_DEFS) if (d && isBed(d.id) && !isBedHead(d.id)) PLACEABLE[d.id] = 1

/** wood type by id (saplings grow its tree) */
const WOOD_BY_ID = new Map(WOODS.map(w => [w.id, w]))
const FLOWER_BLOCKS = FLOWERS.map(f => f.block)

/** max distance from the player's eye to a block centre they edit (reach + latency) */
const MAX_REACH = 7

/** content phase 12: what a star beacon's pyramid may be built of */
const BEACON_BLOCK = new Uint8Array(BLOCK_LIMIT)
for (const d of BLOCK_DEFS) if (d && (BEACON_BASE as readonly string[]).includes(d.name)) BEACON_BLOCK[d.id] = 1

// (what a removed block becomes: removal.ts, so the browser need not load the session for it)
export { removalResult }

export class GameSession {
  constructor(world: SessionWorld, events: SessionEvents, inventories: InventoryLookup, random: () => number = Math.random) {
    this.world = world
    this.events = events
    this.inventories = inventories
    this.random = random
    this.sim = new MobSim(world, {
      onKill: (playerId, type) => {
        this.events.onFeat?.(playerId, 'kill', type)
        this.jobKill(playerId, type)
      },
      onTame: (playerId, type) => this.events.onFeat?.(playerId, 'tame', type),
      // nothing a creature does hurts a player in the calm after a (re)spawn (MobSim.safeSpawn)
      onHurt: (p, a, x, z, kind, mobId) => {
        if (!this.sim.isSafe(p)) this.defend(p, a, x, z, kind, mobId)
      },
      onExplosion: (x, y, z, blocks) => {
        for (const b of blocks) {
          if (isContainer(b.type)) this.lootFill(b.x, b.y, b.z)
          this.setBlock(b.x, b.y, b.z, B.air, true)
          // about a third of the blocks drop (no tool: stone etc. drop nothing)
          if (this.random() < 0.33) this.sim.spawnItems(b.x + 0.5, b.y + 0.3, b.z + 0.5, blockDrops(b.type, null, this.random), 0.5)
          if (isFurnace(b.type) || isCampfire(b.type)) this.dropFurnace(b.x, b.y, b.z)
          if (isContainer(b.type)) this.dropChest(b.x, b.y, b.z, b.type)
          if (isBed(b.type)) this.removeBedPartner(b.x, b.y, b.z, b.type)
        }
        events.onExplosion(x, y, z, blocks)
      },
      // items go into the player's inventory as far as there is room
      onPickup: (p, item, n, extra) => {
        const inv = this.inventories(p)
        if (!inv) return 0
        if (item === XP_ORB) {
          // (a Boxity event may multiply it: knobs xpMultiplier)
          inv.xp += this.mend(inv, rewardAmount(this.knobs, 'xp', n))
          inv.changed()
          events.onPickup(p, item, n)
          return n
        }
        const taken = extra ? n - inv.addStack({ id: item, count: n, ...extra }) : n - inv.add(item, Math.min(n, inv.room(item)))
        if (taken > 0) events.onPickup(p, item, taken)
        return taken
      },
      onArrow: (fx, fy, fz, tx, ty, tz, t) => events.onArrow(fx, fy, fz, tx, ty, tz, t),
      onFireball: (fx, fy, fz, tx, ty, tz, t, big) => events.onFireball?.(fx, fy, fz, tx, ty, tz, t, big),
      onEffect: (pid, effect, seconds, level = 0) => {
        const inv = this.inventories(pid)
        if (!inv) return
        // an Ill Omen grows a level with each captain (at most V); a stronger effect replaces a weaker one
        const amp = level < 0 ? Math.min(4, effectLevel(inv.effects, effect, this.time)) : level
        if (level < 0) delete inv.effects[effect]
        if (addEffect(inv.effects, effect, amp, seconds, this.time)) {
          inv.changed()
          events.onEffects?.(pid)
        }
      },
      onSpell: (kind, x, y, z) => events.onSpell?.(kind, x, y, z),
      onRide: (pid, mobId) => events.onRide?.(pid, mobId),
      onFull: (x, z) => this.isleFull(x, z),
      onGraze: (x, y, z, to) => this.setBlock(x, y, z, to),
      // the Wyrm fell: the exit gate and its egg rise in the middle of the main island; a great deal of experience
      onWyrmDead: (x, y, z) => {
        exitGate((bx, by, bz, id) => this.setBlock(bx, by, bz, id))
        for (let k = 0; k < 12; k++) this.sim.spawnOrbs(x + (this.random() - 0.5) * 4, y, z + (this.random() - 0.5) * 4, 50)
        events.onSpell?.('victory', x, y, z)
      },
      // One Block: the Wyrm circling an island fell: the reward, and the phases begin again
      onIsleWyrmDead: (owner, x, y, z) => this.isleVictory(owner, x, y, z),
      // a broken cart's chest / funnel spills
      onCartGone: (key, x, y, z) => {
        const stacks = this.chests.remove(key)
        if (stacks.length) this.sim.spawnItems(x, y + 0.5, z, stacks, 0.5)
      },
      onThrow: (fx, fy, fz, tx, ty, tz, t, color) => events.onThrow?.(fx, fy, fz, tx, ty, tz, t, color)
    })
    this.furnaces.onChange = (key, data) => events.onFurnace(key, data)
    // a campfire's cooked food pops out on top of it
    this.furnaces.onDrop = (key, stack) => {
      const [x, y, z] = parseEditKey(key)
      this.sim.spawnItems(x + 0.5, y + 0.6, z + 0.5, [stack], 0.3)
    }
    this.chests.onChange = (key, slots) => {
      events.onChest?.(key, slots)
      // gauges read how full a container is
      if (key[0] === 'c') return
      const [cx, cy, cz] = parseEditKey(key)
      this.circuits.containerChanged(cx, cy, cz)
    }
    this.circuits = new Circuits(this.circuitHost())
    // tamed wolves bite only players open to a hit (not just spawned)
    this.sim.canBite = id => this.pvpOpen(id)
    this.water = new WaterFlow(this.world, (x, y, z, id) => this.setBlock(x, y, z, id))
    this.furnaces.onLit = (key, lit) => {
      const [x, y, z] = parseEditKey(key)
      const id = this.world.getBlock(x, y, z)
      if (isFurnace(id)) this.setBlock(x, y, z, furnaceVariant(id, lit))
    }
  }

  world: SessionWorld
  events: SessionEvents
  inventories: InventoryLookup
  random: () => number
  sim: MobSim
  /** content phase 11: spark power, pistons, machines, rails */
  circuits: Circuits
  /** flowing water (water.ts) */
  water: WaterFlow
  furnaces = new FurnaceStore()
  chests = new ChestStore()
  /** what is written on signs ("x,y,z" -> lines) */
  signs = new SignStore()
  /** a creative world: broken blocks drop nothing and give no experience (the inventories are `infinite`) */
  creative = false
  /** the sky's clock (skyclock.ts): day and night go by it, not by `time` (they come round on their own) */
  sky: SkyClock = newSkyClock()
  /** the part of the day the world is in (the sky's time) */
  get skyTime() {
    return skyTimeOf(this.sky, this.time)
  }
  /**
   * A Peaceful world (its difficulty, chosen when it was made and never changed; set once as it starts,
   * before anything is loaded): no monsters come (the sim keeps them out), no raids, and players cannot
   * hurt each other (nor their pets bite). Hunger and healing are the player's own (client Survival).
   */
  get peaceful() {
    return this.sim.peaceful
  }
  set peaceful(on: boolean) {
    this.sim.peaceful = on
  }
  /**
   * Boxity events (knobs.ts): the values this world follows now. The game server sets them for its
   * worlds (events.ts), single player sets what the game server told it; all at their defaults otherwise.
   */
  knobs: KnobValues = { ...KNOB_DEFAULTS }
  setKnobs(values: KnobValues) {
    this.knobs = cleanKnobs(values)
    const c = BALANCE.creatures
    const monsters = knobNumber(this.knobs, 'monsterSpawns')
    const hostile = Math.round(c.maxHostile * monsters)
    const passive = Math.round(c.maxPassive * knobNumber(this.knobs, 'animalSpawns'))
    // Build Ground: no creatures at all (they would wander about the builds and the lobby)
    this.sim.options.maxHostile = this.ground ? 0 : hostile
    this.sim.options.maxPassive = this.ground ? 0 : passive
    // the world's monsters together grow with each player's share, but never past the per-model instance
    // budget with the animals (64: balance.ts checks the defaults the same way)
    this.sim.options.hostilePerWorld = this.ground ? 0 : Math.max(hostile, Math.min(Math.round(c.hostilePerWorld * monsters), 64 - passive))
  }
  /**
   * may this player be hurt by another player (or their pet) now? Never in a Peaceful world, nor in
   * One Block (an island each: players visit and look round, nobody fights; the user, 2026-12-08)
   */
  private pvpOpen(playerId: string) {
    return !this.sim.peaceful && !this.oneBlock && this.canBeHit(playerId)
  }
  /** planted things ("x,y,z") that may still grow: crops, stems, bushes, saplings, reeds, cacti */
  crops = new Set<string>()
  private cropTimer = 0
  /** the weather now (sim/weather.ts: from the seed and the clock), refreshed each tick */
  readonly weather: Weather = { rain: 0, storm: 0 }
  /** which twentieth of the crops gets its moisture checked this second */
  private cropPass = 0
  /** leaves that lost their tree: "x,y,z" -> world time they fall */
  private decay = new Map<string, number>()
  /** Thirsty Moss to look at after this step ("x,y,z"): put down, or poured water came to it (soak.ts) */
  private thirsty = new Set<string>()
  /** Soaked Moss drying ("x,y,z" -> world time it is dry): beside heat, or in the Cinderlands (soak.ts) */
  private drying = new Map<string, number>()
  /** dirt that may green ("x,y,z" -> world time it is looked at): put down, or uncovered (greenUp) */
  private greening = new Map<string, number>()
  /** world time in seconds (0 = first sunrise) */
  time = START_TIME
  /** One Block mode (a GEN_VOID world): the islands (null in other worlds; ensureIsland / loadOneBlock make it) */
  oneBlock: OneBlock | null = null
  /**
   * Build Ground (a GEN_GROUND world, ground.ts): set before anything else (false in other worlds). Anyone
   * builds, breaks and uses anything on the ground, and nothing in the world changes off it: water,
   * pistons, explosions and fire stop at its edge, so the lobby, the gate and the land round stay as they
   * are. No creatures come (none are spawned) and nobody can hurt anybody (the room makes the world Peaceful).
   */
  ground = false
  /** island blocks taken some other way than a break (blown up, pushed, washed away): owner -> world time it comes back */
  private isleRegen = new Map<string, number>()
  /** a new phase's monsters still to come, one by one (world time each comes) */
  private isleWaves: { owner: string; type: MobTypeId; at: number }[] = []
  /** when the Skyfarer may next land on each island (owner -> world time) */
  private isleVisitAt = new Map<string, number>()
  /** when an island may next be told an animal found no room on it (owner -> world time) */
  private isleCrowdedAt = new Map<string, number>()
  /** when an island may next be told it keeps all the animals it can (owner -> world time) */
  private isleFullAt = new Map<string, number>()
  /** the players of the last tick (where a hit came from, relative to them) */
  private players: SimPlayer[] = []
  /** alembics that may be brewing (checked once a second) */
  brewing = new Set<string>()
  /** players holding a shield up: since when (world time) */
  private guards = new Map<string, number>()
  /** each player's last swing at a mob (world time): the next one charges from there */
  private lastSwing = new Map<string, number>()
  /** Creative: when a blow last landed on each player (TAP_EVERY) */
  private tapped = new Map<string, number>()
  /** each player's last bow shot (world time): a bow cannot be drawn further than the time since */
  private lastShot = new Map<string, number>()
  private arrowPath: ArrowPath = { hit: 'none', x: 0, y: 0, z: 0, t: 0, mobId: -1 }
  /** survival multiplayer: may this player be hurt by other players now? (the room's spawn guard) */
  canBeHit: (playerId: string) => boolean = () => true
  /** the players an arrow may hit (their boxes go to the trace with ids -2, -3...), reused per shot */
  private arrowTargets: SimPlayer[] = []
  private targetBoxes: { id: number; x: number; y: number; z: number; w: number; h: number }[] = []
  /** arrows flying at players: the blow lands when the arrow arrives (if they are still about there) */
  private playerShots: { at: number; target: string; by: string; damage: number; x: number; z: number; fromX: number; fromZ: number; fire: boolean }[] = []

  tick(dt: number, players: SimPlayer[]) {
    this.time += dt
    this.players = players
    // a thunderstorm is dark enough for monsters out of doors (and townsfolk go in); rain puts out the undead
    const seed = this.world.seed
    if (seed !== undefined) weatherAt(seed, this.time, this.weather)
    this.sim.wet = this.weather.rain
    this.sim.tick(dt, players, isDaytime(this.skyTime) && this.weather.storm <= 0.5)
    if (this.oneBlock && (this.isleWaves.length || this.isleRegen.size)) this.tickIsles()
    if (this.playerShots.length) this.landPlayerShots()
    this.circuits.update(dt)
    this.water.tick(dt)
    if (this.thirsty.size) this.drinkUp()
    if (this.drying.size) this.dryOut()
    this.funnelCarts(dt)
    this.furnaces.tick(dt)
    this.cropTimer += dt
    if (this.cropTimer >= 1) {
      this.tickStar()
      this.landStar()
      this.growCrops(this.cropTimer)
      this.spreadGrass()
      if (this.greening.size) this.greenUp()
      this.cropTimer = 0
      this.pruneAllEffects()
      this.brewAll()
      this.omens()
      this.shrines()
      if (this.oneBlock) {
        this.isleWatch()
        this.isleTraders()
      }
    }
    if (this.decay.size) this.decayLeaves()
  }

  private setBlock(x: number, y: number, z: number, id: number, silent = false) {
    // Build Ground: nothing changes off the ground (flowing water, pistons, blasts stop at its edge)
    if (this.ground && !inGround(x, z)) return
    const old = this.world.getBlock(x, y, z)
    this.world.setBlock(x, y, z, id)
    // content phase 12: star beacons and tide hearts are watched
    if (id >= B.star_beacon && id < B.star_beacon + 12) this.beacons.add(editKey(x, y, z))
    if (id === B.tide_heart || id === B.tide_heart + 1) this.tideHearts.add(editKey(x, y, z))
    // circuits look again near circuit parts (and at what a watcher sees)
    if (old !== id) {
      let near = CIRCUIT_KIND[old] || CIRCUIT_KIND[id]
      for (let d = 0; d < 6 && !near; d++) near = CIRCUIT_KIND[this.world.getBlock(x + DIR6[d][0], y + DIR6[d][1], z + DIR6[d][2])]
      if (near) this.circuits.changed(x, y, z, old, id)
      this.water.changed(x, y, z, old, id)
    }
    const key = editKey(x, y, z)
    if (GROW[id]) this.crops.add(key)
    else this.crops.delete(key)
    // dirt put down, or the dirt under a block taken away, may green in the sun (greenUp)
    if (old !== id) {
      if (id === B.dirt) this.greenLater(x, z, key)
      else if (!OPAQUE[id] && y > 0 && this.world.getBlock(x, y - 1, z) === B.dirt) this.greenLater(x, z, editKey(x, y - 1, z))
    }
    // Thirsty Moss drinks the poured water it is put down by, or that comes to it; Soaked Moss dries on
    // heat put by it, or that comes to it (soak.ts)
    if (old !== id) {
      if (id === B.thirsty_moss) this.thirsty.add(key)
      else if (id === B.soaked_moss) this.dryLater(x, y, z, key)
      else if ((isWater(id) && !isWater(old)) || (isHeat(id) && !isHeat(old)))
        for (let d = 0; d < 6; d++) {
          const nx = x + DIR6[d][0]
          const ny = y + DIR6[d][1]
          const nz = z + DIR6[d][2]
          const n = this.world.getBlock(nx, ny, nz)
          if (n === B.thirsty_moss && isWater(id)) this.thirsty.add(editKey(nx, ny, nz))
          else if (n === B.soaked_moss && isHeat(id)) this.dryLater(nx, ny, nz, editKey(nx, ny, nz))
        }
    }
    // a sign that goes takes its writing with it
    if (old !== id && isSign(old)) this.signs.remove(key)
    // a 2 x 2 painting comes down whole (only the part broken drops the painting)
    if (old !== id && BIG_PART[old] >= 0) {
      const parts: number[] = []
      bigPaintingParts(old, x, y, z, parts)
      for (let k = 0; k < parts.length; k += 4) if (this.world.getBlock(parts[k], parts[k + 1], parts[k + 2]) === parts[k + 3]) this.setBlock(parts[k], parts[k + 1], parts[k + 2], 0)
    }
    // a model of several blocks (a car) goes whole, whichever part was taken
    if (old !== id && MODEL_PART[old] >= 0) {
      const parts: number[] = []
      modelParts(old, x, y, z, parts)
      for (let k = 0; k < parts.length; k += 4) if (this.world.getBlock(parts[k], parts[k + 1], parts[k + 2]) === parts[k + 3]) this.setBlock(parts[k], parts[k + 1], parts[k + 2], 0)
    }
    // One Block: an island's block taken some other way than a break (blown up, pushed, washed out) comes back
    if (this.oneBlock && y === ISLE_Y && (id === B.air || BLOCK_DEFS[id]?.liquid)) {
      const isle = this.oneBlock.atCell(x, y, z)
      if (isle) this.isleRegen.set(isle.owner, this.time + 1.5)
    }
    if (!silent) this.events.onBlock(x, y, z, id)
  }

  /**
   * Thirsty Moss drinks up the poured water joined to it (sources first: the rest of a stream dries by
   * itself) and turns into Soaked Moss; water joined to the world's own (the sea's) it leaves be (soak.ts)
   */
  private drinkUp() {
    const due = [...this.thirsty]
    this.thirsty.clear()
    for (const key of due) {
      const [x, y, z] = parseEditKey(key)
      if (this.world.getBlock(x, y, z) !== B.thirsty_moss) continue
      const cells = soakCells(this.world, x, y, z)
      if (cells === 'sea' || !cells.length) continue
      for (let k = 0; k < cells.length; k += 3) this.setBlock(cells[k], cells[k + 1], cells[k + 2], B.air)
      this.setBlock(x, y, z, B.soaked_moss)
      this.events.onSpell?.('soak', x + 0.5, y + 0.5, z + 0.5)
    }
  }

  /** dirt at (x, z) ("x,y,z": key) is looked at in a few seconds: green if the sky is open over it (not in the Cinderlands or the Drift: no sun) */
  private greenLater(x: number, z: number, key: string) {
    if (this.greening.size >= GREEN_MAX || this.greening.has(key) || isCinder(x) || isDrift(z)) return
    this.greening.set(key, this.time + GREEN_MIN + this.random() * GREEN_MORE)
  }

  /**
   * Waiting dirt whose time came turns to grass if it is the column's top (open sky: nothing solid over it;
   * a flower or a torch on it lets the light through) with no water on it. Covered again: forgotten. By night
   * it is looked at again a little later (one look in GREEN_NIGHT_ODDS greens it)
   */
  private greenUp() {
    const day = isDaytime(this.skyTime)
    for (const [key, at] of this.greening) {
      if (at > this.time) continue
      const [x, y, z] = parseEditKey(key)
      const over = this.world.getBlock(x, y + 1, z)
      if (this.world.getBlock(x, y, z) !== B.dirt || this.world.topY(x, z) !== y || BLOCK_DEFS[over]?.liquid || isWater(over)) {
        this.greening.delete(key)
        continue
      }
      if (!day && this.random() * GREEN_NIGHT_ODDS >= 1) {
        this.greening.set(key, this.time + GREEN_MIN + this.random() * GREEN_MORE)
        continue
      }
      this.greening.delete(key)
      this.setBlock(x, y, z, B.grass_block)
    }
  }

  /** Soaked Moss at (x, y, z) starts drying: at once in the Cinderlands, in DRY_SECONDS beside heat */
  private dryLater(x: number, y: number, z: number, key: string) {
    if (this.drying.has(key)) return
    if (isCinder(x)) this.drying.set(key, this.time)
    else if (heatNear(this.world, x, y, z)) this.drying.set(key, this.time + DRY_SECONDS)
  }

  /** Soaked Moss whose time came dries out in a puff of steam (if the heat is still there): thirsty again */
  private dryOut() {
    for (const [key, at] of this.drying) {
      if (at > this.time) continue
      this.drying.delete(key)
      const [x, y, z] = parseEditKey(key)
      if (this.world.getBlock(x, y, z) !== B.soaked_moss || (!isCinder(x) && !heatNear(this.world, x, y, z))) continue
      this.setBlock(x, y, z, B.thirsty_moss)
      this.events.onSpell?.('steam', x + 0.5, y + 0.5, z + 0.5)
    }
  }

  /** write on the sign at (x, y, z) (all lines empty: rubbed out); false when there is no sign there or the text is not lines */
  writeSign(x: number, y: number, z: number, lines: unknown): boolean {
    if (!isSign(this.world.getBlock(x, y, z))) return false
    const clean = cleanSign(lines)
    if (!clean) return false
    const key = editKey(x, y, z)
    // a world keeps at most MAX_SIGNS written signs
    if (!this.signs.get(key) && this.signs.signs.size >= MAX_SIGNS) return false
    this.signs.set(key, clean)
    return true
  }

  /**
   * find the crops of a loaded world (they are always edits), and its Soaked Moss (a look for heat by it
   * DRY_SECONDS on: saved while drying, it dries): call once after loading
   */
  loadCrops(chunkEdits: Map<number, Map<number, number>>) {
    this.crops.clear()
    this.drying.clear()
    const parts: [number, number, number, number][] = []
    for (const [key, list] of chunkEdits) {
      const [cx, cz] = chunkOf(key)
      for (const [i, id] of list) {
        if (CIRCUIT_KIND[id]) parts.push([cx * 16 + (i & 15), i >> 8, cz * 16 + ((i >> 4) & 15), id])
        if ((id >= B.star_beacon && id < B.star_beacon + 12) || id === B.tide_heart || id === B.tide_heart + 1)
          (id >= B.star_beacon && id < B.star_beacon + 12 ? this.beacons : this.tideHearts).add(editKey(cx * 16 + (i & 15), i >> 8, cz * 16 + ((i >> 4) & 15)))
        // Soaked Moss: dryOut looks for the heat (or the Cinderlands) again; none there, it stays soaked
        if (id === B.soaked_moss) this.drying.set(editKey(cx * 16 + (i & 15), i >> 8, cz * 16 + ((i >> 4) & 15)), this.time + DRY_SECONDS)
        if (!GROW[id]) continue
        this.crops.add(editKey(cx * 16 + (i & 15), i >> 8, cz * 16 + ((i >> 4) & 15)))
      }
    }
    // content phase 11: plates, funnels, detector rails are watched again; everything looks once
    this.circuits.loadEdits(parts)
  }

  /**
   * Each planted thing grows now and then by its rule (content: grow). Crops are faster on wet
   * farmland; moisture is re-checked for one crop in 20 each second (every crop every 20 s), so a big
   * farm costs a little every second instead of a spike. Crops and saplings need light; the light
   * check runs only when a plant is about to grow.
   */
  private growCrops(dt: number) {
    const pass = this.cropPass++ % 20
    // a Boxity event may speed every plant up (knobs cropGrowth)
    const speed = knobNumber(this.knobs, 'cropGrowth')
    let i = 0
    for (const key of this.crops) {
      const [x, y, z] = parseEditKey(key)
      const id = this.world.editAt(x, y, z)
      const rule = id === undefined ? undefined : GROW[id]
      if (id === undefined || !rule) {
        this.crops.delete(key)
        continue
      }
      let wet = false
      if (rule.kind === 'stage' && rule.farmland) {
        let below = this.world.editAt(x, y - 1, z)
        if (below === undefined || !isFarmland(below)) continue
        // farmland gets wet / dries out as water comes and goes (loaded ground only)
        if (i++ % 20 === pass && this.world.isLoaded(x, z)) {
          const want = this.waterNear(x, y - 1, z) ? B.farmland_wet : B.farmland
          if (want !== below) {
            this.setBlock(x, y - 1, z, want)
            below = want
          }
        }
        wet = below === B.farmland_wet
      }
      const seconds = rule.seconds * (rule.kind === 'stage' && rule.farmland && !wet ? DRY_SLOWDOWN : 1)
      if (this.random() >= (dt * speed) / seconds) continue
      this.growOnce(x, y, z, id)
    }
  }

  /**
   * Bare dirt under the open sky turns to grass (players' asks, 2026-12): from grass beside it (within
   * a block, a block up or down), or slowly on its own in grassy biomes. Random columns round each
   * player are looked at (their top from the heightmap), so it costs the same however much dirt there
   * is. Not in the Cinderlands or the Drift (no sun there); nothing under water or a block.
   */
  private spreadGrass() {
    const seed = this.world.seed
    for (const p of this.players) {
      if (p.dead) continue
      const px = Math.floor(p.x)
      const pz = Math.floor(p.z)
      if (isCinder(px) || isDrift(pz)) continue
      for (let k = 0; k < GRASS_TRIES; k++) {
        const x = px + Math.floor(this.random() * (GRASS_REACH * 2 + 1)) - GRASS_REACH
        const z = pz + Math.floor(this.random() * (GRASS_REACH * 2 + 1)) - GRASS_REACH
        if (!this.world.isLoaded(x, z)) continue
        const y = this.world.topY(x, z)
        if (y < 0 || y >= HEIGHT - 1 || this.world.getBlock(x, y, z) !== B.dirt || this.oneBlock?.atCell(x, y, z)) continue
        // what is over it: open air or a plant, never water, lava or a solid block
        const over = this.world.getBlock(x, y + 1, z)
        if (over !== B.air && (OPAQUE[over] || BLOCK_DEFS[over]?.liquid || isWater(over))) continue
        let near = false
        for (let dy = -1; dy <= 1 && !near; dy++)
          for (let dz = -1; dz <= 1 && !near; dz++)
            for (let dx = -1; dx <= 1; dx++) {
              if ((dx || dz) && this.world.getBlock(x + dx, y + dy, z + dz) === B.grass_block) {
                near = true
                break
              }
            }
        if (!near) {
          if (this.random() * GRASS_SELF_ODDS >= 1 || seed === undefined) continue
          if (!GRASSY.has(biomeAt(seed, x, z, this.world.genVersion ?? 1))) continue
        }
        this.setBlock(x, y, z, B.grass_block)
      }
    }
  }

  /** one growth step of the plant at (x, y, z) (from time or bone meal); true when something changed */
  private growOnce(x: number, y: number, z: number, id: number): boolean {
    const rule = GROW[id]
    if (!rule) return false
    const loaded = this.world.isLoaded(x, z)
    if (rule.kind === 'stage') {
      if (rule.farmland && loaded && !this.lit(x, y, z)) return false
      this.setBlock(x, y, z, rule.next)
      return true
    }
    if (rule.kind === 'age') {
      this.setBlock(x, y, z, rule.next)
      return true
    }
    if (!loaded) return false
    if (rule.kind === 'tree') {
      if (!this.lit(x, y, z)) return false
      return this.growTree(x, y, z, id, rule.wood)
    }
    if (rule.kind === 'fruit') {
      // a gourd on a free block beside the stem, with soil under it
      const [dx, dz] = [[1, 0], [-1, 0], [0, 1], [0, -1]][Math.floor(this.random() * 4)]
      const at = this.world.getBlock(x + dx, y, z + dz)
      if (at !== B.air && at !== B.short_grass) return false
      if (!SOIL[this.world.getBlock(x + dx, y - 1, z + dz)]) return false
      this.setBlock(x + dx, y, z + dz, rule.fruit)
      return true
    }
    // tall: grow on top while the column is shorter than max
    let base = y
    while (this.world.getBlock(x, base - 1, z) === id) base--
    let top = y
    while (this.world.getBlock(x, top + 1, z) === id) top++
    if (top - base + 1 >= rule.max || top + 1 >= HEIGHT || this.world.getBlock(x, top + 1, z) !== B.air) {
      this.crops.delete(editKey(x, y, z))
      return false
    }
    this.setBlock(x, top + 1, z, id)
    if (top !== y) this.crops.delete(editKey(x, y, z))
    return true
  }

  /** a sapling becomes its wood type's tree if the trunk has room (else it tries again later) */
  private growTree(x: number, y: number, z: number, sapling: number, woodId: string) {
    const wood = WOOD_BY_ID.get(woodId)
    if (!wood) return false
    const [lo, hi] = wood.height
    const height = lo + Math.floor(this.random() * (hi - lo + 1))
    if (y + height + 3 >= HEIGHT) return false
    for (let k = 1; k < height; k++) {
      const b = this.world.getBlock(x, y + k, z)
      if (b !== B.air && !LEAVES[b] && !REPLACEABLE[b]) return false
    }
    const seed = Math.floor(this.random() * 2147483647)
    this.setBlock(x, y, z, B.air, true)
    buildTree(wood, x, y, z, height, seed, (bx, by, bz, block, overwrite) => {
      if (by < 0 || by >= HEIGHT) return
      const cur = this.world.getBlock(bx, by, bz)
      const free = cur === B.air || (REPLACEABLE[cur] === 1 && !BLOCK_DEFS[cur]?.liquid) || (bx === x && by === y && bz === z)
      if (free || (overwrite && LEAVES[cur])) this.setBlock(bx, by, bz, block)
    })
    void sapling
    return true
  }

  /** light for plants: open sky above (nothing opaque) or a light source within LIGHT_REACH */
  private lit(x: number, y: number, z: number) {
    let open = true
    for (let k = y + 1; k < HEIGHT; k++) {
      if (OPAQUE[this.world.getBlock(x, k, z)]) {
        open = false
        break
      }
    }
    if (open) return true
    const r = LIGHT_REACH
    for (let dy = -r; dy <= r; dy++)
      for (let dz = -r; dz <= r; dz++)
        for (let dx = -r; dx <= r; dx++) {
          if (Math.abs(dx) + Math.abs(dy) + Math.abs(dz) > r) continue
          if (LIGHT_EMIT[this.world.getBlock(x + dx, y + dy, z + dz)] >= 10) return true
        }
    return false
  }

  // ------------------------------------------------------------ leaf decay

  /**
   * A log is gone: leaves around it that no longer reach a log through leaves (LEAF_REACH steps)
   * fall one by one over the next seconds, dropping what leaves drop (saplings, apples...).
   */
  private leavesLostLog(x: number, y: number, z: number) {
    if (!this.world.isLoaded(x, z)) return
    const R = DECAY_AREA
    const S = R + LEAF_REACH
    const size = 2 * S + 1
    const idx = (dx: number, dy: number, dz: number) => ((dy + S) * size + (dz + S)) * size + (dx + S)
    const dist = new Int8Array(size * size * size).fill(-1)
    const queue: number[] = []
    // every log in the wider box seeds the search
    for (let dy = -S; dy <= S; dy++)
      for (let dz = -S; dz <= S; dz++)
        for (let dx = -S; dx <= S; dx++) {
          if (!LOGS[this.world.getBlock(x + dx, y + dy, z + dz)]) continue
          dist[idx(dx, dy, dz)] = 0
          queue.push(dx, dy, dz)
        }
    for (let q = 0; q < queue.length; q += 3) {
      const [dx, dy, dz] = [queue[q], queue[q + 1], queue[q + 2]]
      const d = dist[idx(dx, dy, dz)]
      if (d >= LEAF_REACH) continue
      for (const [ox, oy, oz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
        const nx = dx + ox
        const ny = dy + oy
        const nz = dz + oz
        if (Math.abs(nx) > S || Math.abs(ny) > S || Math.abs(nz) > S || dist[idx(nx, ny, nz)] >= 0) continue
        if (!LEAVES[this.world.getBlock(x + nx, y + ny, z + nz)]) continue
        dist[idx(nx, ny, nz)] = d + 1
        queue.push(nx, ny, nz)
      }
    }
    for (let dy = -R; dy <= R; dy++)
      for (let dz = -R; dz <= R; dz++)
        for (let dx = -R; dx <= R; dx++) {
          if (dist[idx(dx, dy, dz)] >= 0 || !LEAVES[this.world.getBlock(x + dx, y + dy, z + dz)]) continue
          const key = editKey(x + dx, y + dy, z + dz)
          if (!this.decay.has(key) && this.decay.size < 4000) this.decay.set(key, this.time + 1 + this.random() * 14)
        }
  }

  /** leaves whose time has come fall (re-checked: a new log nearby saves them) */
  private decayLeaves() {
    let n = 0
    for (const [key, at] of this.decay) {
      if (at > this.time) continue
      this.decay.delete(key)
      const [x, y, z] = parseEditKey(key)
      const id = this.world.getBlock(x, y, z)
      // (One Block: leaves that came as an island's block stay: it is the island's to change)
      if (!LEAVES[id] || this.oneBlock?.atCell(x, y, z) || this.reachesLog(x, y, z)) continue
      this.setBlock(x, y, z, B.air)
      const drops = blockDrops(id, null, this.random)
      if (drops.length) this.sim.spawnItems(x + 0.5, y + 0.3, z + 0.5, drops, 0.5)
      if (++n >= 24) break
    }
  }

  /** do these leaves reach a log within LEAF_REACH steps through leaves? */
  private reachesLog(x: number, y: number, z: number) {
    const seen = new Set<string>([editKey(x, y, z)])
    let frontier: [number, number, number][] = [[x, y, z]]
    for (let d = 0; d < LEAF_REACH && frontier.length; d++) {
      const next: [number, number, number][] = []
      for (const [fx, fy, fz] of frontier)
        for (const [ox, oy, oz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
          const k = editKey(fx + ox, fy + oy, fz + oz)
          if (seen.has(k)) continue
          seen.add(k)
          const b = this.world.getBlock(fx + ox, fy + oy, fz + oz)
          if (LOGS[b]) return true
          if (LEAVES[b]) next.push([fx + ox, fy + oy, fz + oz])
        }
      frontier = next
    }
    return false
  }

  /** is there water within reach of farmland at (x, y, z)? (same level or one up, like Java) */
  private waterNear(x: number, y: number, z: number) {
    for (let dy = 0; dy <= 1; dy++)
      for (let dz = -WATER_REACH; dz <= WATER_REACH; dz++)
        for (let dx = -WATER_REACH; dx <= WATER_REACH; dx++) if (isWater(this.world.getBlock(x + dx, y + dy, z + dz))) return true
    return false
  }



  private inReach(p: SimPlayer, x: number, y: number, z: number) {
    const dx = p.x - (x + 0.5)
    const dy = p.y - (y + 0.5)
    const dz = p.z - (z + 0.5)
    return !p.dead && dx * dx + dy * dy + dz * dz <= MAX_REACH * MAX_REACH && this.isleLets(p, x, z) && this.groundLets(x, z)
  }

  /** Build Ground: everyone builds, breaks, opens and uses things on the ground, nobody anywhere else */
  groundLets(x: number, z: number) {
    return !this.ground || inGround(x, z)
  }

  /**
   * One Block: on an island's ground (ISLE_ZONE round its block) only its own players (its owner, its
   * team) build, break, open or use anything; visitors look. The void between is anyone's.
   */
  isleLets(p: SimPlayer, x: number, z: number) {
    const ob = this.oneBlock
    if (!ob || ob.islands.size < 2) return true
    const isle = ob.zoneAt(x, z)
    return !isle || isle.owner === '' || ob.belongs(isle, p.key ?? `guest:${p.id}`)
  }

  /**
   * One Block: a visitor stands on another island's ground (not its owner or team). Visitors are ghosts:
   * they fly, look, and are no one's business (not seen, not hit, not noticed by monsters, no pickups).
   */
  isleVisiting(x: number, z: number, key: string) {
    const ob = this.oneBlock
    if (!ob || ob.islands.size < 2) return false
    const isle = ob.zoneAt(x, z)
    return !!isle && isle.owner !== '' && !ob.belongs(isle, key)
  }

  private dropFurnace(x: number, y: number, z: number) {
    const stacks = this.furnaces.remove(editKey(x, y, z))
    if (stacks.length) this.sim.spawnItems(x + 0.5, y + 0.5, z + 0.5, stacks, 0.5)
  }

  /** a chest is gone: its contents drop; the other half of a double chest becomes a single chest */
  private dropChest(x: number, y: number, z: number, id: number) {
    // an alembic's brewing state is not an item to drop
    const stacks = this.chests.remove(editKey(x, y, z)).filter(s => !isHiddenItem(s.id))
    this.brewing.delete(editKey(x, y, z))
    if (stacks.length) this.sim.spawnItems(x + 0.5, y + 0.5, z + 0.5, stacks, 0.5)
    const partner = chestPartner(id, x, z)
    if (partner) {
      const pid = this.world.getBlock(partner[0], y, partner[1])
      if (isDoubleChest(pid) && chestFacingOf(pid) === chestFacingOf(id)) this.setBlock(partner[0], y, partner[1], B.chest_n + chestFacingOf(pid))
    }
  }

  /** a placed single chest joins a single chest beside it (same facing) into a double chest */
  private joinChest(x: number, y: number, z: number, id: number) {
    const f = chestFacingOf(id)
    const [rx, rz] = CHEST_RIGHT[f]
    const single = B.chest_n + f
    if (this.world.getBlock(x + rx, y, z + rz) === single) {
      this.setBlock(x, y, z, B.chest_l_n + f)
      this.setBlock(x + rx, y, z + rz, B.chest_r_n + f)
    } else if (this.world.getBlock(x - rx, y, z - rz) === single) {
      this.setBlock(x, y, z, B.chest_r_n + f)
      this.setBlock(x - rx, y, z - rz, B.chest_l_n + f)
    }
  }

  /** the chest at `key` if the player can use it (a chest within reach): both halves of a double chest, left first */
  openChest(p: SimPlayer, key: string): ChestView | null {
    // a cart's chest or funnel: the cart within reach
    if (key[0] === 'c') {
      const cart = this.cartByKey(key)
      if (!cart || (cart.x - p.x) ** 2 + (cart.y - p.y) ** 2 + (cart.z - p.z) ** 2 > 7 * 7) return null
      return this.viewChest(key)
    }
    const [x, y, z] = parseEditKey(key)
    if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(z) || !this.inReach(p, x, y, z)) return null
    return this.viewChest(key)
  }

  /** the chest view at `key` (no reach check: for sending updates to viewers), null when no chest is there */
  viewChest(key: string): ChestView | null {
    if (key[0] === 'c') return this.cartByKey(key) ? { keys: [key], slots: this.chests.ensure(key) } : null
    const [x, y, z] = parseEditKey(key)
    if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(z)) return null
    const id = this.world.getBlock(x, y, z)
    if (!isContainer(id)) return null
    this.lootFill(x, y, z)
    const partner = chestPartner(id, x, z)
    const pid = partner ? this.world.getBlock(partner[0], y, partner[1]) : 0
    if (!partner || !isDoubleChest(pid) || chestFacingOf(pid) !== chestFacingOf(id)) return { keys: [key], slots: this.chests.ensure(key) }
    const other = editKey(partner[0], y, partner[1])
    const keys = id < B.chest_r_n ? [key, other] : [other, key]
    return { keys, slots: [...this.chests.ensure(keys[0]), ...this.chests.ensure(keys[1])] }
  }

  /**
   * A structure's chest (world generation version 2) gets its loot the first time anyone opens it,
   * breaks it or blows it up. Rewriting the block as an edit marks it filled for good (saved with
   * the world like any edit; a chest a player placed is an edit already, so it never fills).
   */
  private lootFill(x: number, y: number, z: number) {
    const seed = this.world.seed
    if (seed === undefined || this.world.editAt(x, y, z) !== undefined) return
    const table = structureLootAt(seed, this.world.genVersion ?? 1, x, y, z)
    if (!table) return
    const id = this.world.getBlock(x, y, z)
    if (!isContainer(id)) return
    this.world.setBlock(x, y, z, id)
    this.stock(editKey(x, y, z), table)
  }

  /** a chest's loot (rolled from a table; a few tries at an empty roll), each stack in a random free slot */
  private stock(key: string, table: string) {
    const slots = this.chests.ensure(key)
    let rolled = rollLoot(table, this.random)
    for (let tries = 0; tries < 3 && !rolled.length; tries++) rolled = rollLoot(table, this.random)
    const loot = enchantFinds(rolled, this.random)
    for (const s of loot) {
      const stack = cleanStack(s)
      if (!stack) continue
      // each stack in a random free slot, so a chest looks rummaged rather than sorted
      const free: number[] = []
      for (let i = 0; i < slots.length; i++) if (!slots[i]) free.push(i)
      if (!free.length) break
      slots[free[Math.floor(this.random() * free.length)]] = stack
    }
    this.chests.touched(key)
  }

  /**
   * A right-click on an Ember Gate: the player crosses to the other side (the world <-> the
   * Cinderlands, 8 : 1), onto safe ground near the matching place; a gate is built beside the
   * arrival when none stands near, so the way back is right there. Returns where they stand, or null.
   */
  useGate(p: SimPlayer, x: number, y: number, z: number, gen = 1) {
    if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(z) || !this.inReach(p, x, y, z)) return null
    const gate = this.world.getBlock(x, y, z)
    if (gate !== B.ember_gate && gate !== B.drift_gate && gate !== B.sky_gate) return null
    // One Block: the realms are as empty as the rest of the void, the gates stay quiet (Build Ground: no realms either)
    if (isMadeWorld(gen)) return null
    const get = (bx: number, by: number, bz: number) => (this.world.probe ? this.world.probe(bx, by, bz) : this.world.getBlock(bx, by, bz))
    let dest: { x: number; y: number; z: number } | null
    // content phase 12: a Drift Gate goes to the Drift's main island, and from the Drift back to the world's
    // spawn; a Sky Gate (players' asks, 2026-12) the same with the Skylands' first island
    if (gate === B.drift_gate || gate === B.sky_gate) {
      const sky = gate === B.sky_gate
      if (sky ? isSky(x) : isDrift(z)) {
        const s = this.world.seed !== undefined ? findWorldSpawn(this.world.seed, gen) : null
        dest = s ? { x: Math.floor(s.x), y: Math.floor(s.y), z: Math.floor(s.z) } : null
        if (dest) while (dest.y < HEIGHT - 3 && (SOLID[get(dest.x, dest.y, dest.z)] || SOLID[get(dest.x, dest.y + 1, dest.z)])) dest.y++
      } else dest = (sky ? skyArrival : driftArrival)(get, id => SOLID[id] === 1)
      if (!dest) return null
      let back = false
      for (let dx = -6; dx <= 6 && !back; dx++) for (let dz = -6; dz <= 6 && !back; dz++) for (let dy = -3; dy <= 3; dy++) if (get(dest.x + dx, dest.y + dy, dest.z + dz) === gate) back = true
      if (!back) {
        const gx = dest.x + 2
        this.setBlock(gx, dest.y, dest.z, gate)
        if (SOLID[get(gx, dest.y - 1, dest.z)] !== 1) this.setBlock(gx, dest.y - 1, dest.z, isDrift(dest.z) ? B.driftstone_bricks : isSky(gx) ? B.skystone_bricks : B.cobblestone)
        if (SOLID[get(gx, dest.y + 1, dest.z)] === 1) this.setBlock(gx, dest.y + 1, dest.z, B.air)
      }
      this.events.onTravel?.(p.id, dest.x + 0.5, dest.y, dest.z + 0.5)
      return { x: dest.x + 0.5, y: dest.y, z: dest.z + 0.5 }
    }
    if (isCinder(x)) {
      const [wx, wz] = toWorld(x, z)
      const s = this.world.seed !== undefined ? findSpawn(this.world.seed, wx, wz, gen) : null
      dest = s ? { x: Math.floor(s.x), y: Math.floor(s.y), z: Math.floor(s.z) } : null
      // findSpawn reads the land as generated: step up over anything built since
      if (dest) while (dest.y < HEIGHT - 3 && (SOLID[get(dest.x, dest.y, dest.z)] || SOLID[get(dest.x, dest.y + 1, dest.z)])) dest.y++
    } else {
      const [cx, cz] = toCinder(x, z)
      dest = findCinderSpot(get, cx, cz, id => SOLID[id] === 1)
    }
    if (!dest) return null
    // the way back: a gate beside the arrival unless one is close
    let near = false
    for (let dx = -6; dx <= 6 && !near; dx++) for (let dz = -6; dz <= 6 && !near; dz++) for (let dy = -3; dy <= 3; dy++) if (get(dest.x + dx, dest.y + dy, dest.z + dz) === B.ember_gate) near = true
    if (!near) {
      const gx = dest.x + 2
      this.setBlock(gx, dest.y, dest.z, B.ember_gate)
      if (SOLID[get(gx, dest.y - 1, dest.z)] !== 1) this.setBlock(gx, dest.y - 1, dest.z, isCinder(gx) ? B.cinder_bricks : B.cobblestone)
      if (SOLID[get(gx, dest.y + 1, dest.z)] === 1) this.setBlock(gx, dest.y + 1, dest.z, B.air)
    }
    this.events.onTravel?.(p.id, dest.x + 0.5, dest.y, dest.z + 0.5)
    return { x: dest.x + 0.5, y: dest.y, z: dest.z + 0.5 }
  }

  /** the slot rule of the container at `key` (the alembic's; others take anything) */
  chestRuleAt(key: string) {
    if (key[0] === 'c') {
      const cart = this.cartByKey(key)
      return cart?.type === MobType.funnel_cart ? (i: number) => i < 5 : undefined
    }
    const [x, y, z] = parseEditKey(key)
    const id = this.world.getBlock(x, y, z)
    if (isAlembic(id)) return alembicAccepts
    const size = containerSize(id)
    return size < CHEST_SIZE ? (i: number) => i < size : undefined
  }

  /** after a change to an open chest view: back into each chest, marked for saving / viewers */
  commitChest(view: ChestView) {
    if (view.keys.length === 1) {
      this.chests.touched(view.keys[0])
      if (view.keys[0][0] === 'c') return
      // an alembic starts working when it has something to brew
      const [x, y, z] = parseEditKey(view.keys[0])
      if (isAlembic(this.world.getBlock(x, y, z))) this.brewing.add(view.keys[0])
      return
    }
    view.keys.forEach((key, h) => {
      const slots = this.chests.ensure(key)
      for (let i = 0; i < CHEST_SIZE; i++) slots[i] = view.slots[h * CHEST_SIZE + i] ?? null
      this.chests.touched(key)
    })
  }

  // ------------------------------------------------------------ beds

  /** removing one half of a bed removes the other (one bed drops, from the caller) */
  private removeBedPartner(x: number, y: number, z: number, id: number) {
    const [px, pz] = bedPartner(id, x, z)
    const pid = this.world.getBlock(px, y, pz)
    if (isBed(pid) && isBedHead(pid) !== isBedHead(id)) this.setBlock(px, y, pz, B.air)
  }

  /** the head block of the bed at (x, y, z), or null when there is no bed */
  bedHead(x: number, y: number, z: number): [number, number, number] | null {
    const id = this.world.getBlock(x, y, z)
    if (!isBed(id)) return null
    if (isBedHead(id)) return [x, y, z]
    const [hx, hz] = bedPartner(id, x, z)
    return isBedHead(this.world.getBlock(hx, y, hz)) ? [hx, y, hz] : null
  }

  /** can the player sleep in the bed at (x, y, z) now? (in reach, night, no monsters within 8 blocks) */
  canSleep(p: SimPlayer, x: number, y: number, z: number): SleepCheck {
    if (!this.bedHead(x, y, z) || !this.inReach(p, x, y, z)) return 'far'
    // by day only in a thunderstorm
    if (isDaytime(this.skyTime) && this.weather.storm <= 0.5) return 'day'
    for (const m of this.sim.mobs.values()) {
      if (!MOB_DEFS[m.type].hostile) continue
      if (Math.abs(m.x - (x + 0.5)) <= 8 && Math.abs(m.z - (z + 0.5)) <= 8 && Math.abs(m.y - y) <= 5) return 'monsters'
    }
    return 'ok'
  }

  /** everyone slept: on to the next sunrise */
  skipNight() {
    // a sky already moved on: the sky goes to the morning (the world's time stays)
    if (!skyPlain(this.sky)) return skyWake(this.sky, this.time, WAKE_TIME)
    const day = Math.floor(this.time / DAY_LENGTH)
    let t = day * DAY_LENGTH + WAKE_TIME
    if (t <= this.time) t += DAY_LENGTH
    this.time = t
  }

  // ------------------------------------------------------------ hoe and bone meal

  /**
   * Right-click a block with the held item (blocks.ts useAction decides what happens): a hoe tills
   * grass / dirt, an axe strips logs, bone meal grows plants (or flowers on grass), ripe berry bushes
   * are picked. False when nothing happened.
   */
  useOn(p: SimPlayer, x: number, y: number, z: number, inv: Inventory) {
    if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(z) || y < 0 || y >= HEIGHT - 1) return false
    if (!this.inReach(p, x, y, z)) return false
    const held = inv.held
    const id = this.world.getBlock(x, y, z)
    const action = useAction(id, held?.id, x, y, z, (bx, by, bz) => this.world.getBlock(bx, by, bz))
    if (action === 'till') {
      this.setBlock(x, y, z, this.waterNear(x, y, z) ? B.farmland_wet : B.farmland)
      inv.damageHeld(1)
      return true
    }
    if (action === 'brush') {
      // the find comes out, the block settles into plain sand / gravel
      const gravel = id === B.disturbed_gravel
      this.setBlock(x, y, z, gravel ? B.gravel : B.sand)
      const finds = enchantFinds(rollLoot(gravel ? 'archaeology/gravel' : 'archaeology/sand', this.random), this.random)
      if (finds.length) this.sim.spawnItems(x + 0.5, y + 1.05, z + 0.5, finds, 0.2)
      inv.damageHeld(1)
      this.events.onSpell?.('brush', x + 0.5, y + 1, z + 0.5)
      return true
    }
    if (action === 'strip') {
      this.setBlock(x, y, z, STRIP[id])
      inv.damageHeld(1)
      return true
    }
    if (action === 'toggle') {
      // doors swing both halves
      this.setBlock(x, y, z, TOGGLE[id])
      const dy = PARTNER_DY[id]
      if (dy) {
        const other = this.world.getBlock(x, y + dy, z)
        if (other === PARTNER_ID[id]) this.setBlock(x, y + dy, z, TOGGLE[other])
      }
      return true
    }
    if (action === 'harvest') {
      const h = HARVEST[id]!
      this.setBlock(x, y, z, h.into)
      const drops = rollLoot(h.loot, this.random)
      if (drops.length) this.sim.spawnItems(x + 0.5, y + 0.5, z + 0.5, drops, 0.25)
      return true
    }
    if (action === 'meal') {
      inv.use(1)
      if (id === B.grass_block) this.bloom(x, y, z)
      else this.boneMeal(x, y, z, id)
      return true
    }
    if (action === 'compost') {
      // ready: bone meal pops out and it starts again; else the item goes in and may raise the level
      if (id === B.composter_ready) {
        this.setBlock(x, y, z, B.composter_0)
        this.sim.spawnItems(x + 0.5, y + 1, z + 0.5, [{ id: 'bone_meal', count: 1 }], 0.25)
        return true
      }
      const chance = COMPOST[held!.id]
      inv.use(1)
      if (this.random() < chance) this.setBlock(x, y, z, id + 1)
      return true
    }
    if (action === 'pot') {
      if (id === B.flower_pot) {
        this.setBlock(x, y, z, POTTED.get(held!.id)!)
        inv.use(1)
      } else {
        // the plant comes back out
        const plant = POT_PLANT[id]!
        this.setBlock(x, y, z, B.flower_pot)
        if (inv.add(plant, 1) > 0) this.sim.spawnItems(x + 0.5, y + 0.6, z + 0.5, [{ id: plant, count: 1 }], 0.25)
      }
      return true
    }
    return false
  }

  /**
   * A bucket used on cell (x, y, z): an empty one scoops up water or lava (or a full cauldron's
   * water); a full one fills a cauldron or pours into the cell (air or a plant).
   */
  bucket(p: SimPlayer, x: number, y: number, z: number, inv: Inventory) {
    if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(z) || y < 0 || y >= HEIGHT) return false
    if (!this.inReach(p, x, y, z)) return false
    const here = this.world.getBlock(x, y, z)
    const r = bucketUse(inv.held?.id, here)
    if (!r) return false
    this.setBlock(x, y, z, r.block)
    if (r.block === B.water) this.hardenAround(x, y, z)
    // Soaked Moss squeezed out into the bucket: a spray of drops
    if (here === B.soaked_moss) this.events.onSpell?.('squeeze', x + 0.5, y + 0.5, z + 0.5)
    this.spillNear(x, y, z, swapHeld(inv, r.into))
    return true
  }

  private spillNear(x: number, y: number, z: number, stacks: ItemStack[]) {
    if (stacks.length) this.sim.spawnItems(x + 0.5, y + 0.5, z + 0.5, stacks, 0.5)
  }

  /** bone meal on a plant: stage plants jump ahead (rule.meal, default 2..5), saplings may grow */
  private boneMeal(x: number, y: number, z: number, id: number) {
    const rule = GROW[id]
    if (rule?.kind === 'tree') {
      if (this.random() < 0.45) this.growOnce(x, y, z, id)
      return
    }
    if (rule?.kind !== 'stage') return
    const [lo, hi] = rule.meal ?? [2, 5]
    let steps = lo + Math.floor(this.random() * (hi - lo + 1))
    let cur = id
    while (steps-- > 0) {
      const r = GROW[cur]
      if (r?.kind !== 'stage') break
      cur = r.next
    }
    this.setBlock(x, y, z, cur)
  }

  /** bone meal on grass: short grass and the odd flower spring up around it */
  private bloom(x: number, y: number, z: number) {
    for (let k = 0; k < 12; k++) {
      const bx = x + Math.floor(this.random() * 7) - 3
      const bz = z + Math.floor(this.random() * 7) - 3
      for (let by = y + 1; by >= y - 1; by--) {
        if (this.world.getBlock(bx, by, bz) !== B.grass_block || this.world.getBlock(bx, by + 1, bz) !== B.air) continue
        const flower = this.random() < 0.15 ? FLOWER_BLOCKS[Math.floor(this.random() * FLOWER_BLOCKS.length)] : B.short_grass
        this.setBlock(bx, by + 1, bz, flower)
        break
      }
    }
  }

  /** a player landed on farmland: it becomes dirt and a crop on it pops off (the browser reports it) */
  trample(p: SimPlayer, x: number, y: number, z: number) {
    if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(z) || p.dead) return false
    if (Math.abs(p.x - (x + 0.5)) > 1 || Math.abs(p.z - (z + 0.5)) > 1 || Math.abs(p.y - (y + 1)) > 1.5) return false
    // Build Ground: the land off the ground stays as it is
    if (!this.groundLets(x, z)) return false
    if (!isFarmland(this.world.getBlock(x, y, z))) return false
    this.setBlock(x, y, z, B.dirt)
    this.popUnsupported(x, y + 1, z)
    return true
  }

  /** blocks from (x, y, z) upwards that lost their support pop off with their drops (tall plants too) */
  private popUnsupported(x: number, y: number, z: number) {
    const get = (bx: number, by: number, bz: number) => this.world.getBlock(bx, by, bz)
    for (let k = y; k < HEIGHT; k++) {
      const id = get(x, k, z)
      if (id === B.air || canStand(id, x, k, z, get)) return
      this.setBlock(x, k, z, B.air)
      this.sim.spawnItems(x + 0.5, k + 0.2, z + 0.5, blockDrops(id, null, this.random), 0.25)
    }
  }

  /** wall torches and ladders hanging on (x, y, z), and a lantern hanging under it, fall off when it goes */
  private popAttached(x: number, y: number, z: number) {
    const get = (bx: number, by: number, bz: number) => this.world.getBlock(bx, by, bz)
    const pop = (bx: number, by: number, bz: number, id: number) => {
      this.setBlock(bx, by, bz, B.air)
      this.sim.spawnItems(bx + 0.5, by + 0.3, bz + 0.5, blockDrops(id, null, this.random), 0.25)
    }
    for (let d = 0; d < 4; d++) {
      const nx = x - DIRS[d][0]
      const nz = z - DIRS[d][1]
      const n = get(nx, y, nz)
      if (SUPPORT[n] === 'wall' && ATTACH[n] === d && !canStand(n, nx, y, nz, get)) pop(nx, y, nz, n)
    }
    const below = get(x, y - 1, z)
    if (SUPPORT[below] === 'ceiling' && !canStand(below, x, y - 1, z, get)) pop(x, y - 1, z, below)
  }

  /** stacks that did not fit anywhere fall at the player's feet */
  spill(p: SimPlayer, stacks: ItemStack[]) {
    if (stacks.length) this.sim.spawnItems(p.x, p.y - 1.2, p.z, stacks, 1.5)
  }

  /** A player finished mining (x, y, z) with the held item. Returns the new block id or -1 if refused. */
  breakBlock(p: SimPlayer, x: number, y: number, z: number, inv: Inventory) {
    if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(z) || y < 0 || y >= HEIGHT) return -1
    if (!this.inReach(p, x, y, z)) return -1
    const id = this.world.getBlock(x, y, z)
    const def = BLOCK_DEFS[id]
    if (!def || def.hardness < 0 || id === B.air || def.liquid) return -1
    const result = removalResult(this.world, x, y, z)
    if (id === B.heart_crystal) this.burstCrystal(x, y, z)
    if (isContainer(id)) this.lootFill(x, y, z)
    // One Block: an island's block is gone only for a moment (the next one comes at the end), so nobody is told
    const isle = this.oneBlock?.atCell(x, y, z)
    this.setBlock(x, y, z, result, isle !== undefined)
    const held = inv.held
    const gentle = enchLevel(held, 'featherhand') > 0
    const creative = this.creative
    const drops: ItemStack[] = creative ? [] : blockDrops(id, held?.id ?? null, this.random, { bounty: enchLevel(held, 'bounty'), gentle })
    // gems and minerals give experience (not when they drop as their ore block)
    const oreXp = ORE_XP[id]
    if (oreXp && !creative && !gentle && canHarvest(id, held?.id)) this.sim.spawnOrbs(x + 0.5, y + 0.5, z + 0.5, oreXp[0] + Math.floor(this.random() * (oreXp[1] - oreXp[0] + 1)))
    // a potted plant drops its plant too
    if (POT_PLANT[id] && !creative) drops.push({ id: POT_PLANT[id]!, count: 1 })
    if (isBed(id)) {
      // either half: both go, one bed drops
      this.removeBedPartner(x, y, z, id)
      if (!creative) drops.push({ id: BLOCK_DEFS[id].name, count: 1 })
    }
    wearForBreak(inv, id)
    if (drops.length) this.sim.spawnItems(x + 0.5, y + 0.25, z + 0.5, drops, 0.25)
    // a door's other half goes with it (one door drops)
    const pdy = PARTNER_DY[id]
    if (pdy) {
      const other = this.world.getBlock(x, y + pdy, z)
      if (PARTNER_ID[id] === other || TOGGLE[PARTNER_ID[id]] === other) this.setBlock(x, y + pdy, z, B.air)
    }
    if (isWater(result)) this.hardenAround(x, y, z)
    if (isFurnace(id) || isCampfire(id)) this.dropFurnace(x, y, z)
    if (isContainer(id)) this.dropChest(x, y, z, id)
    // One Block: the island's next block (before the pops: what stands on the block may stay on the new one)
    const next = isle ? this.nextIsleBlock(isle) : result
    // a torch / plant / crop with its support gone pops off with its drops (a whole reed column too),
    // and so do wall torches / ladders on its sides and a lantern hanging under it
    this.popUnsupported(x, y + 1, z)
    this.popAttached(x, y, z)
    if (LOGS[id]) this.leavesLostLog(x, y, z)
    return next
  }

  // ------------------------------------------------------------ One Block (oneblock.ts)

  /**
   * One Block: the island of `owner` ('' in single player), made in the next free slot (its wooden
   * platform and first block put down, and a wooden pickaxe into its player's inventory `inv`) when they
   * have none; a block missing from it comes back. Null when no slot is left; `made`: it is new.
   */
  ensureIsland(owner: string, inv?: Inventory): { isle: Island; made: boolean } | null {
    this.oneBlock ??= new OneBlock(this.random)
    // nobody walks up onto an island's block (mobs.ts moveTo); animals are kept by the island's own room
    this.sim.noStand = isIsleCell
    this.sim.keepRoomAt = (x, z) => this.isleKeepRoom(x, z)
    const got = this.oneBlock.ensure(owner)
    if (!got) return null
    const { isle } = got
    if (got.made) {
      // the platform a level under the block (only where nothing is: a new single player world's land
      // may not be loaded yet, and the void's is empty), then the block on its middle
      for (let dx = -PLATFORM_RADIUS; dx <= PLATFORM_RADIUS; dx++)
        for (let dz = -PLATFORM_RADIUS; dz <= PLATFORM_RADIUS; dz++) {
          const here = this.world.getBlock(isle.x + dx, isle.y - 1, isle.z + dz)
          if (here === B.air || here === B.unloaded) this.setBlock(isle.x + dx, isle.y - 1, isle.z + dz, OneBlock.PLATFORM_BLOCK)
        }
      this.setBlock(isle.x, isle.y, isle.z, OneBlock.FIRST_BLOCK)
      // its player starts with a wooden pickaxe (in hand: a new player's inventory is empty)
      inv?.add(OneBlock.STARTER_TOOL, 1)
    } else if (!this.isleSolid(isle)) this.setBlock(isle.x, isle.y, isle.z, this.oneBlock.refill(isle))
    return got
  }

  /** the islands, for a save (null: not a One Block world) */
  oneBlockJSON() {
    return this.oneBlock ? this.oneBlock.toJSON() : null
  }

  /** a save's islands (their blocks are edits, loaded with the world) */
  loadOneBlock(data: unknown) {
    ;(this.oneBlock ??= new OneBlock(this.random)).load(data)
    this.sim.noStand = isIsleCell
    this.sim.keepRoomAt = (x, z) => this.isleKeepRoom(x, z)
  }

  /**
   * One Block: how many more animals the island at (x, z) may keep (ISLE_KEEP: the block's, their young,
   * its pets), so every island's animals can have young however many islands the sky holds; null: no
   * island there (the world's limit)
   */
  private isleKeepRoom(x: number, z: number) {
    const isle = this.oneBlock?.zoneAt(x, z)
    if (!isle) return null
    let have = 0
    for (const m of this.sim.mobs.values())
      if (m.keep && !m.town && !m.cart && !MOB_DEFS[m.type].hostile && Math.abs(m.x - isle.x) <= ISLE_ZONE && Math.abs(m.z - isle.z) <= ISLE_ZONE) have++
    return ISLE_KEEP - have
  }

  /** feeding or taming found the island at (x, z) full (ISLE_KEEP): its panel says so, now and then */
  private isleFull(x: number, z: number) {
    const isle = this.oneBlock?.zoneAt(x, z)
    if (!isle || this.time < (this.isleFullAt.get(isle.owner) ?? 0)) return
    this.isleFullAt.set(isle.owner, this.time + ISLE_FULL_EVERY)
    this.isleNews(isle, 'full')
  }

  /** what a player's panel shows: the island they play (their team's, else their own; null: none) */
  islandView(key: string): IslandView | null {
    const isle = this.oneBlock?.homeOf(key)
    return isle ? islandView(isle) : null
  }

  /** the island a player plays (their team's, else their own) */
  isleHomeOf(key: string) {
    return this.oneBlock?.homeOf(key) ?? null
  }

  /** where a player stands on the island they play (feet; null: none) */
  isleSpot(key: string) {
    const isle = this.oneBlock?.homeOf(key)
    return isle ? isleStand((x, y, z) => this.world.isSolid(x, y, z), isle) : null
  }

  /** where a visitor lands on island slot `slot` (feet; null: no such island) */
  isleVisitSpot(slot: number) {
    for (const isle of this.oneBlock?.islands.values() ?? []) if (isle.slot === slot) return isleStand((x, y, z) => this.world.isSolid(x, y, z), isle)
    return null
  }

  /** One Block: the player was fetched back from the void (counted, the block put back if it is gone; their browser moves them) */
  recoverIsland(key: string) {
    const isle = this.oneBlock?.homeOf(key)
    if (!isle) return
    isle.recoveries++
    if (!this.isleSolid(isle)) this.setBlock(isle.x, isle.y, isle.z, this.oneBlock!.refill(isle))
    this.isleNews(isle, 'recover')
  }

  /** One Block: the panel's Repair: a block for the island's empty cell (false: it has one, nothing to do) */
  repairIsland(key: string) {
    const isle = this.oneBlock?.homeOf(key)
    if (!isle) return false
    if (this.isleSolid(isle)) {
      this.isleNews(isle, 'fine')
      return false
    }
    this.setBlock(isle.x, isle.y, isle.z, this.oneBlock!.refill(isle))
    this.events.onSpell?.('isle_pop', isle.x + 0.5, isle.y + 0.5, isle.z + 0.5)
    this.isleNews(isle, 'repair')
    return true
  }

  private isleSolid(isle: Island) {
    const id = this.world.getBlock(isle.x, isle.y, isle.z)
    return id !== B.air && !BLOCK_DEFS[id]?.liquid
  }

  /**
   * One Block: the phases list's Go: the island player `key` plays goes to phase `stage` (oneblock.ts
   * travel), its block turned into that phase's first (a chest there spills what it holds). False: not allowed.
   */
  travelIsland(key: string, stage: number) {
    const ob = this.oneBlock
    const isle = ob?.homeOf(key)
    if (!ob || !isle || !ob.travel(isle, stage)) return false
    const { x, y, z } = isle
    const here = this.world.getBlock(x, y, z)
    if (isContainer(here)) {
      this.lootFill(x, y, z)
      this.dropChest(x, y, z, here)
    }
    this.setBlock(x, y, z, ob.travelBlock(isle))
    this.events.onSpell?.('isle_phase', x + 0.5, y + 0.5, z + 0.5)
    this.isleNews(isle, 'travel')
    return true
  }

  /** One Block: player `key` (named `name`) joins the team of `owner`'s island (the room checked the invite). False: full, or theirs already */
  joinIsland(owner: string, key: string, name: string) {
    const ob = this.oneBlock
    const isle = ob?.islands.get(owner)
    if (!ob || !isle) return false
    const was = ob.homeOf(key)
    if (!ob.join(isle, key, name)) return false
    if (was && was !== isle && was.owner !== key) this.isleNews(was, 'team')
    this.isleNews(isle, 'team')
    return true
  }

  /**
   * One Block: an island handed to another key (a guest's progress carried to the account they signed in
   * with): its monsters, Wyrm, waves and timers go with it. False: nothing moved (see OneBlock.rekey)
   */
  rekeyIsland(from: string, to: string) {
    if (!this.oneBlock?.rekey(from, to)) return false
    for (const m of [this.isleRegen, this.isleVisitAt, this.isleCrowdedAt, this.isleFullAt]) {
      const v = m.get(from)
      if (v === undefined) continue
      m.delete(from)
      m.set(to, v)
    }
    for (const w of this.isleWaves) if (w.owner === from) w.owner = to
    for (const m of this.sim.mobs.values()) if (m.isle === from) m.isle = to
    return true
  }

  /** One Block: player `key` leaves the team they are on (they play their own island again). False: on none */
  leaveIsland(key: string) {
    const left = this.oneBlock?.leave(key)
    if (!left) return false
    this.isleNews(left, 'team')
    return true
  }

  /** One Block: the islands for the Islands list: each one's slot, players' names, phase, cycle and blocks broken */
  islandList() {
    const out: { slot: number; owner: string; names: string[]; s: number; c: number; b: number }[] = []
    for (const i of this.oneBlock?.islands.values() ?? [])
      out.push({ slot: i.slot, owner: i.owner, names: [i.names[i.owner] ?? 'Player', ...i.team.map(k => i.names[k] ?? 'Player')], s: i.stage, c: i.cycle, b: i.breaks })
    return out
  }

  /** a chest from the block: its phase's loot rolled once, twice or three times by rarity, a rare / an epic one with its own table on top */
  private isleChest(key: string, table: string, rarity: 0 | 1 | 2) {
    const [rolls, extra] = CHEST_ROLLS[rarity]
    for (let k = 0; k < rolls; k++) this.stock(key, table)
    if (extra) this.stock(key, extra)
  }

  /** reward: with a phase finished or the Wyrm fallen, where its chest went (IslandView.w); creature: what came (m, mn) */
  private isleNews(isle: Island, news: IsleNews, reward?: 1 | 2, creature?: Pick<IslandView, 'm' | 'mn'>) {
    this.events.onIsland?.(isle.owner, { ...islandView(isle), ...(reward ? { w: reward } : {}), ...creature }, news)
  }

  /** the island's block was broken (it is air for now): the next one, its chest, creature, phase (its reward chest), wave or Wyrm */
  private nextIsleBlock(isle: Island) {
    const ob = this.oneBlock!
    const r = ob.roll(isle, this.peaceful)
    const { x, y, z } = isle
    this.setBlock(x, y, z, r.block)
    if (r.chest) this.isleChest(editKey(x, y, z), r.chest, r.rarity)
    let news: IsleNews = r.chest ? (r.rarity === 2 ? 'chest_epic' : r.rarity === 1 ? 'chest_rare' : 'chest') : r.rare ? 'lucky' : 'block'
    // a creature with it (a chest's news stays: its sparkle and banner matter more); an animal the island
    // has no room for: now and then the panel says so (a bigger island has room for more)
    const came = r.mob !== null ? this.isleCreature(isle, r.mob) : 0
    if (came && !r.chest) news = 'mob'
    else if (r.mob !== null && !came && !MOB_DEFS[r.mob].hostile && news === 'block' && this.time >= (this.isleCrowdedAt.get(isle.owner) ?? 0)) {
      news = 'crowded'
      this.isleCrowdedAt.set(isle.owner, this.time + ISLE_CROWDED_EVERY)
    }
    // a phase finished: its reward chest beside the block, and a little experience (more each phase)
    const reward = r.reward ? this.isleReward(isle, r.reward, 4 + 3 * isle.stage) : undefined
    if (r.stage !== null) {
      news = r.wyrm ? 'wyrm' : 'phase'
      // the phase's monsters come one by one after a few seconds (time to get to the shelter)
      let at = this.time + 4
      for (const [type, n] of r.wave)
        for (let k = 0; k < n; k++) {
          this.isleWaves.push({ owner: isle.owner, type, at })
          at += 1.3
        }
      if (r.wave.length) this.events.onSpell?.('horn', x + 0.5, y + 1, z + 0.5)
    }
    // the Wyrm's stage: it comes (again, after a reload or after it flew off with nobody near)
    if (isle.stage === WYRM_STAGE && !this.isleWyrm(isle.owner)) {
      this.summonIsleWyrm(isle)
      if (!r.wyrm) news = 'wyrm_back'
    }
    const kind =
      news === 'phase' || news === 'wyrm'
        ? 'isle_phase'
        : r.chest
          ? (['isle_chest', 'isle_rare', 'isle_epic'] as const)[r.rarity]
          : r.rare
            ? 'isle_lucky'
            : 'isle_pop'
    this.events.onSpell?.(kind, x + 0.5, y + 0.5, z + 0.5)
    // a monster comes with the next block: the block smoulders red now (its growl, the panel's warning)
    if (r.warn !== null) this.events.onSpell?.('isle_warn', x + 0.5, y + 1.05, z + 0.5)
    this.isleNews(isle, news, reward, news === 'mob' && r.mob !== null ? { m: r.mob, mn: came } : undefined)
    return r.block
  }

  /**
   * a reward chest (`table`'s loot, rolled as it is first opened) beside the island's block: the first
   * group of REWARD_CELLS with a free cell (air, no player or creature in it), in it the cell nearest the
   * block, on the side of the nearest player when there is a choice; its front to that player (to the
   * block when nobody is about), a gold sparkle on it, `xp` experience on the block. No room anywhere: the loot drops on the block.
   * 1: a chest, 2: dropped (the panel says which).
   */
  private isleReward(isle: Island, table: string, xp: number): 1 | 2 {
    let near: SimPlayer | null = null
    let nearD = Infinity
    for (const p of this.players) {
      const d = (p.x - isle.x - 0.5) ** 2 + (p.z - isle.z - 0.5) ** 2
      if (!p.dead && d < nearD) {
        nearD = d
        near = p
      }
    }
    let at: [number, number, number] | null = null
    for (const group of REWARD_CELLS) {
      let best = Infinity
      for (const [dx, dy, dz] of group) {
        const cx = isle.x + dx
        const cy = isle.y + dy
        const cz = isle.z + dz
        if (cy < 1 || cy >= HEIGHT - 1 || this.world.getBlock(cx, cy, cz) !== B.air || this.cellTaken(cx, cy, cz)) continue
        const key = (dx * dx + dz * dz) * 1000 + (near ? Math.min(999, (near.x - cx - 0.5) ** 2 + (near.z - cz - 0.5) ** 2) : 0)
        if (key < best) {
          best = key
          at = [cx, cy, cz]
        }
      }
      if (at) break
    }
    if (xp > 0) this.sim.spawnOrbs(isle.x + 0.5, isle.y + 1, isle.z + 0.5, xp)
    if (at) {
      const [cx, cy, cz] = at
      this.setBlock(cx, cy, cz, near ? chestFacing(cx + 0.5 - near.x, cz + 0.5 - near.z) : chestFacing(cx - isle.x, cz - isle.z))
      this.stock(editKey(cx, cy, cz), table)
      this.events.onSpell?.('isle_reward', cx + 0.5, cy + 0.6, cz + 0.5)
      return 1
    }
    const s = isleStand((bx, by, bz) => this.world.isSolid(bx, by, bz), isle)
    this.sim.spawnItems(s.x, s.y + 0.5, s.z, enchantFinds(rollLoot(table, this.random), this.random), 0.5)
    this.events.onSpell?.('isle_reward', s.x, s.y + 0.5, s.z)
    return 2
  }

  /**
   * a living player or a creature in cell (x, y, z) (a player's y is their eyes); mobs: the creatures to
   * look at (every one; mobsBy: those near a few cells, as a sky of islands holds hundreds)
   */
  private cellTaken(x: number, y: number, z: number, mobs: Iterable<Mob> = this.sim.mobs.values()) {
    const w = PLAYER_HALF_WIDTH
    for (const p of this.players) {
      const feet = p.y - EYE_HEIGHT
      if (!p.dead && p.x + w > x && p.x - w < x + 1 && p.z + w > z && p.z - w < z + 1 && feet + PLAYER_HEIGHT > y && feet < y + 1) return true
    }
    for (const m of mobs) {
      const d = MOB_DEFS[m.type]
      const s = m.age < 0 ? 0.5 : 1
      const h = (d.width * s) / 2
      if (m.x + h > x && m.x - h < x + 1 && m.z + h > z && m.z - h < z + 1 && m.y + d.height * s > y && m.y < y + 1) return true
    }
    return false
  }

  /**
   * open places to stand within `radius` of the island's block: the top of each column (a roof counts,
   * the room under it does not: monsters come out of doors), feet cells as x, y, z. Never the top of the
   * block itself (it stays free to break) nor of leaves (a creature up a tree is stuck there).
   */
  private isleSpots(isle: Island, radius: number) {
    const out: number[] = []
    const top = Math.min(HEIGHT - 3, isle.y + 24)
    const bottom = Math.max(1, isle.y - 24)
    for (let dx = -radius; dx <= radius; dx++)
      for (let dz = -radius; dz <= radius; dz++) {
        const bx = isle.x + dx
        const bz = isle.z + dz
        // from the column's top (the heightmap: the void round an island is empty, nothing to walk down)
        for (let by = Math.min(top, this.world.topY(bx, bz)); by >= bottom; by--) {
          if (!this.world.isSolid(bx, by, bz)) continue
          if ((dx === 0 && dz === 0 && by === isle.y) || LEAVES[this.world.getBlock(bx, by, bz)]) break
          const b = this.world.getBlock(bx, by + 1, bz)
          if (!this.world.isSolid(bx, by + 1, bz) && !this.world.isSolid(bx, by + 2, bz) && !BLOCK_DEFS[b]?.liquid) out.push(bx, by + 1, bz)
          break
        }
      }
    return out
  }

  /**
   * a spot from isleSpots (k: its index / 3): one with nobody in it first, then away from the players,
   * then (`level`, for an animal) about that level, not up on a roof; the best there is (null: none)
   */
  private isleSpotPick(spots: number[], level?: number) {
    const n = spots.length / 3
    if (!n) return null
    const near = this.mobsBy(spots)
    let best: number[] = []
    let bestScore = -1
    for (let k = 0; k < n; k++) {
      const sx = spots[k * 3]
      const sy = spots[k * 3 + 1]
      const sz = spots[k * 3 + 2]
      const score =
        (this.cellTaken(sx, sy, sz, near) ? 0 : 4) +
        (this.players.some(p => (p.x - sx - 0.5) ** 2 + (p.z - sz - 0.5) ** 2 < 9) ? 0 : 2) +
        (level === undefined || Math.abs(sy - level) <= 3 ? 1 : 0)
      if (score > bestScore) {
        bestScore = score
        best = [k]
      } else if (score === bestScore) best.push(k)
    }
    const k = best[Math.floor(this.random() * best.length)]
    return [spots[k * 3], spots[k * 3 + 1], spots[k * 3 + 2]] as const
  }

  /** the creatures that may reach into a cell of the spots (x, y, z each): within 4 blocks of them (the Wyrm is 6 across) */
  private mobsBy(spots: number[]) {
    let x0 = Infinity
    let z0 = Infinity
    let x1 = -Infinity
    let z1 = -Infinity
    for (let k = 0; k < spots.length; k += 3) {
      x0 = Math.min(x0, spots[k])
      x1 = Math.max(x1, spots[k])
      z0 = Math.min(z0, spots[k + 2])
      z1 = Math.max(z1, spots[k + 2])
    }
    const out: Mob[] = []
    for (const m of this.sim.mobs.values()) if (m.x > x0 - 4 && m.x < x1 + 5 && m.z > z0 - 4 && m.z < z1 + 5) out.push(m)
    return out
  }

  /**
   * a creature that came with a block, on an open place of the island (isleSpotPick: not in another
   * creature, not on the block or on leaves; an animal about the block's level). Animals: while the island
   * has room for one more (one for each ISLE_ROOM_PER places to stand round the block, ISLE_ANIMALS at
   * most: the first 5 x 5 platform holds 6), and a farm animal new to the island brings its mate, so there
   * is a pair to breed. Monsters: ISLE_MONSTERS of the island's own at most. How many came (0: no room).
   */
  private isleCreature(isle: Island, type: MobTypeId) {
    const def = MOB_DEFS[type]
    const hostile = def.hostile
    let have = 0
    let kin = 0
    for (const m of this.sim.mobs.values()) {
      if (Math.abs(m.x - isle.x) > 32 || Math.abs(m.z - isle.z) > 32) continue
      if (hostile ? m.isle !== isle.owner : !m.keep || m.town || m.cart || MOB_DEFS[m.type].hostile) continue
      have++
      if (m.type === type) kin++
    }
    const spots = this.isleSpots(isle, ISLE_ROOM_RADIUS)
    const places = spots.length / 3
    const room = places < 4 ? 0 : hostile ? ISLE_MONSTERS : Math.min(ISLE_ANIMALS, Math.floor(places / ISLE_ROOM_PER))
    if (have >= room) return 0
    const n = !hostile && def.ai === 'passive' && !!def.breed?.size && kin === 0 && have + 2 <= room ? 2 : 1
    let came = 0
    for (let k = 0; k < n; k++) {
      const at = this.isleSpotPick(spots, hostile ? undefined : isle.y)
      if (!at) break
      const m = this.sim.spawnMob(type, at[0] + 0.5, at[1], at[2] + 0.5)
      // an animal from the block is the island's for good; a monster came for a fight
      if (hostile) m.isle = isle.owner
      else m.keep = true
      this.events.onSpell?.('blink', m.x, m.y + 0.6, m.z)
      came++
    }
    return came
  }

  private isleWyrm(owner: string) {
    for (const m of this.sim.mobs.values()) if (m.type === MobType.void_wyrm && m.isle === owner) return m
    return null
  }

  private summonIsleWyrm(isle: Island) {
    const w = this.sim.spawnMob(MobType.void_wyrm, isle.x + 26.5, isle.y + 30, isle.z + 0.5)
    w.isle = isle.owner
    w.wyrm = { mode: 0, t: 10, a: 0, target: null, cx: isle.x + 0.5, cy: isle.y + 22, cz: isle.z + 0.5 }
    this.events.onSpell?.('roar_wyrm', w.x, w.y, w.z)
  }

  /** the Wyrm over an island fell: experience, the reward chest beside the block, and the phases begin again (a cycle on) */
  private isleVictory(owner: string, x: number, y: number, z: number) {
    const isle = this.oneBlock?.islands.get(owner)
    for (let k = 0; k < 10; k++) this.sim.spawnOrbs(x + (this.random() - 0.5) * 4, y, z + (this.random() - 0.5) * 4, 40)
    if (!isle) return
    const reward = this.isleReward(isle, 'oneblock/victory', 0)
    this.oneBlock!.victory(isle)
    this.events.onSpell?.('victory', isle.x + 0.5, isle.y + 1, isle.z + 0.5)
    this.isleNews(isle, 'victory', reward)
  }

  /** island monsters whose time came, island blocks that come back */
  private tickIsles() {
    const ob = this.oneBlock!
    for (let i = 0; i < this.isleWaves.length; i++) {
      const w = this.isleWaves[i]
      if (w.at > this.time) continue
      this.isleWaves.splice(i--, 1)
      const isle = ob.islands.get(w.owner)
      if (!isle) continue
      // nobody about the island (left, or gone): the wave waits for them no longer
      if (!this.players.some(p => Math.hypot(p.x - isle.x, p.z - isle.z) < 64)) continue
      const at = this.isleSpotPick(this.isleSpots(isle, 10)) ?? [isle.x, isle.y + 1, isle.z]
      const m = this.sim.spawnMob(w.type, at[0] + 0.5, at[1], at[2] + 0.5)
      m.isle = isle.owner
      this.events.onSpell?.('blink', m.x, m.y + 0.8, m.z)
    }
    for (const [owner, at] of this.isleRegen) {
      if (at > this.time) continue
      this.isleRegen.delete(owner)
      const isle = ob.islands.get(owner)
      if (!isle || this.isleSolid(isle)) continue
      this.setBlock(isle.x, isle.y, isle.z, ob.refill(isle))
      this.events.onSpell?.('isle_pop', isle.x + 0.5, isle.y + 0.5, isle.z + 0.5)
      this.isleNews(isle, 'repair')
    }
  }

  /** (each second) an island's Wyrm with nobody near flies off (it comes back with the next block broken) */
  private isleWatch() {
    for (const m of this.sim.mobs.values()) {
      const w = m.wyrm
      if (m.isle === undefined || !w || w.cx === undefined || w.cz === undefined) continue
      if (!this.players.some(p => Math.hypot(p.x - w.cx!, p.z - w.cz!) < 140)) this.sim.mobs.delete(m.id)
    }
  }

  /**
   * (each second) the Skyfarer, a trader, lands on an island now and then: from the first phase done on
   * (not in the Wyrm's), by day, with someone on the island, on a free cell of it near the block (the
   * platform: never the block, a chest or where someone stands). He barters a few of ISLE_TRADES for the
   * island's phase for SKYFARER_STAYS s, then flies on (mobs.ts: leaveAt); the next one comes a while
   * after. Not now (night, nobody there, one there already, no room): another look in 20 s.
   */
  private isleTraders() {
    for (const isle of this.oneBlock!.islands.values()) {
      if (isle.stage < 1 || isle.stage >= WYRM_STAGE) continue
      const at = this.isleVisitAt.get(isle.owner)
      if (at === undefined) {
        this.isleVisitAt.set(isle.owner, this.time + SKYFARER_FIRST)
        continue
      }
      if (at > this.time) continue
      const here = this.players.some(p => !p.dead && Math.hypot(p.x - isle.x - 0.5, p.z - isle.z - 0.5) < 16)
      const spot = isDaytime(this.skyTime) && here && !this.isleTrader(isle) ? this.isleTraderSpot(isle) : null
      if (!spot) {
        this.isleVisitAt.set(isle.owner, this.time + 20)
        continue
      }
      const m = this.sim.spawnMob(MobType.peddler, spot[0] + 0.5, spot[1], spot[2] + 0.5)
      const t = m.town!
      t.isle = true
      t.wares = skyfarerWares(isle.stage, isle.cycle, this.random)
      // (the creatures' own clock, as mobs.ts reads it)
      t.leaveAt = this.sim.time + SKYFARER_STAYS
      this.events.onSpell?.('peddler', m.x, m.y + 1, m.z)
      this.isleNews(isle, 'trader')
      this.isleVisitAt.set(isle.owner, this.time + SKYFARER_STAYS + SKYFARER_GAP + this.random() * SKYFARER_GAP_EXTRA)
    }
  }

  /** the Skyfarer at this island now (null: none) */
  private isleTrader(isle: Island) {
    for (const m of this.sim.mobs.values()) if (m.type === MobType.peddler && m.town?.isle && Math.abs(m.x - isle.x) < 16 && Math.abs(m.z - isle.z) < 16) return m
    return null
  }

  /** where the Skyfarer lands: an open cell within 3 of the block, about its level, 2 out from it if it can be */
  private isleTraderSpot(isle: Island): [number, number, number] | null {
    const spots = this.isleSpots(isle, 3)
    const near = this.mobsBy(spots)
    let best: [number, number, number] | null = null
    let bestScore = -Infinity
    for (let k = 0; k < spots.length; k += 3) {
      const x = spots[k]
      const y = spots[k + 1]
      const z = spots[k + 2]
      if ((x === isle.x && z === isle.z) || Math.abs(y - isle.y) > 2) continue
      if (isChest(this.world.getBlock(x, y - 1, z)) || this.cellTaken(x, y, z, near)) continue
      const score = -Math.abs((x - isle.x) ** 2 + (z - isle.z) ** 2 - 4) + this.random()
      if (score > bestScore) {
        bestScore = score
        best = [x, y, z]
      }
    }
    return best
  }

  /** concrete powder next to water hardens into concrete */
  private hardenAround(x: number, y: number, z: number) {
    for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
      const n = this.world.getBlock(x + dx, y + dy, z + dz)
      if (HARDENS[n]) this.setBlock(x + dx, y + dy, z + dz, HARDENS[n])
    }
  }
  private touchesWater(x: number, y: number, z: number) {
    for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) if (isWater(this.world.getBlock(x + dx, y + dy, z + dz))) return true
    return false
  }

  /** A player places block `id` from the held stack. Returns true when accepted. */
  placeBlock(p: SimPlayer, x: number, y: number, z: number, id: number, inv: Inventory) {
    if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(z) || y < 0 || y >= HEIGHT) return false
    if (!Number.isInteger(id) || !PLACEABLE[id]) return false
    if (!this.inReach(p, x, y, z)) return false
    const here = this.world.getBlock(x, y, z)
    // a slab onto the other half of the same slab: a double slab
    if (MERGE[id] && MERGE[here] === MERGE[id] && here !== id) {
      if (!consumeForPlace(inv, id)) return false
      this.setBlock(x, y, z, MERGE[id])
      return true
    }
    if (!REPLACEABLE[here]) return false
    // a door needs the cell above too
    const pdy = PARTNER_DY[id]
    if (pdy > 0 && (y + pdy >= HEIGHT || !REPLACEABLE[this.world.getBlock(x, y + pdy, z)])) return false
    if (!canStand(id, x, y, z, (bx, by, bz) => this.world.getBlock(bx, by, bz))) return false
    // a 2 x 2 painting goes up from its bottom left part: the other three cells free, a wall behind each
    let bigParts: number[] | null = null
    if (BIG_PART[id] >= 0) {
      if (BIG_PART[id] !== 0) return false
      bigParts = []
      bigPaintingParts(id, x, y, z, bigParts)
      for (let k = 0; k < bigParts.length; k += 4) {
        const [px, py, pz, pid] = [bigParts[k], bigParts[k + 1], bigParts[k + 2], bigParts[k + 3]]
        if (py >= HEIGHT || !REPLACEABLE[this.world.getBlock(px, py, pz)] || !canStand(pid, px, py, pz, (bx, by, bz) => this.world.getBlock(bx, by, bz))) return false
      }
    }
    // a model (a car) goes down from its part 0: every other part's cell free (and on the Build Ground)
    if (MODEL_PART[id] >= 0) {
      if (MODEL_PART[id] !== 0) return false
      bigParts = []
      modelParts(id, x, y, z, bigParts)
      for (let k = 0; k < bigParts.length; k += 4) {
        const [px, py, pz] = [bigParts[k], bigParts[k + 1], bigParts[k + 2]]
        if (py < 0 || py >= HEIGHT || !REPLACEABLE[this.world.getBlock(px, py, pz)] || !this.groundLets(px, pz)) return false
      }
    }
    // a bed needs its head cell free too, and ground under both halves
    let head: [number, number] | null = null
    if (isBed(id)) {
      if (isBedHead(id)) return false
      head = bedPartner(id, x, z)
      if (!REPLACEABLE[this.world.getBlock(head[0], y, head[1])]) return false
      if (!SOLID[this.world.getBlock(x, y - 1, z)] || !SOLID[this.world.getBlock(head[0], y - 1, head[1])]) return false
    }
    if (!consumeForPlace(inv, id)) return false
    this.setBlock(x, y, z, HARDENS[id] && this.touchesWater(x, y, z) ? HARDENS[id] : id)
    if (pdy > 0) this.setBlock(x, y + pdy, z, PARTNER_ID[id])
    if (head) this.setBlock(head[0], y, head[1], id + (B.bed_head_n - B.bed_foot_n))
    if (bigParts) for (let k = 0; k < bigParts.length; k += 4) this.setBlock(bigParts[k], bigParts[k + 1], bigParts[k + 2], bigParts[k + 3])
    if (isFurnace(id) || isCampfire(id)) this.furnaces.ensure(editKey(x, y, z), furnaceKindOf(id) ?? 'furnace')
    if (isChest(id)) this.joinChest(x, y, z, id)
    if (id === B.husk_skull) this.summonRevenant(x, y, z)
    if (isRail(id)) shapeRail(x, y, z, Math.abs(p.x - (x + 0.5)) > Math.abs(p.z - (z + 0.5)) ? 1 : 0, (bx, by, bz) => this.world.getBlock(bx, by, bz), (bx, by, bz, b) => this.setBlock(bx, by, bz, b))
    return true
  }

  /**
   * A hit on a player from (x, z): a shield raised for a moment and facing it stops it all (the
   * shield wears), else armour takes its share (each piece wears).
   */
  private defend(playerId: string, amount: number, x: number, z: number, kind: HurtKind = 'melee', mobId?: number) {
    if (amount <= 0) return
    const inv = this.inventories(playerId)
    const p = this.players.find(q => q.id === playerId)
    // a full cinderinum set: fire neither hurts nor lights its wearer (and the armour does not wear for it)
    if (kind === 'fire' && inv && fireproofSet(inv.equip)) return
    if (inv && p) {
      const up = this.guards.get(playerId)
      if (up !== undefined && this.time - up >= GUARD_DELAY && shieldIn(inv.held, inv.offhand) && shieldStops(p.x, p.z, p.ry ?? 0, x, z)) {
        const w = shieldWear(amount)
        if (ITEM_REGISTRY.get(inv.held?.id ?? '')?.use === 'shield') inv.damageHeld(w)
        else inv.damageEquip(OFFHAND, w)
        this.events.onHurt(playerId, 0, x, z, true)
        return
      }
      const { points, toughness } = armorTotals(inv.equip)
      if (points > 0) {
        const w = armorWear(amount)
        amount = afterArmor(amount, points, toughness)
        for (let i = 0; i < 4; i++) if (inv.equip[i]) inv.damageEquip(i, w)
      }
      // Ward and the kind's own protection; Toughness; Fire Ward stops fire
      amount *= protectionFactor(inv.equip, kind === 'fire' ? 'fire' : kind) * resistanceFactor(inv.effects, this.time)
      if (kind === 'fire') {
        if (effectLevel(inv.effects, 'fire_resistance', this.time)) amount = 0
        else addEffect(inv.effects, 'burning', 0, 4, this.time)
      }
      // what the attacker's hit carries (a spider's poison, a husk's hunger...)
      const biter = mobId !== undefined ? this.sim.mobs.get(mobId) : undefined
      const carried = biter ? MOB_DATA[biter.type]?.inflicts : undefined
      if (carried && amount > 0) applyEffects(inv.effects, [carried], this.time, this.random)
      // Bramble: a chance per level to hurt whatever bit the player (the armour wears more for it)
      const bramble = brambleLevel(inv.equip)
      const mob = mobId !== undefined ? this.sim.mobs.get(mobId) : undefined
      if (bramble > 0 && kind === 'melee' && mob && this.random() < 0.15 * bramble) {
        this.sim.hurtMob(mob, 1 + Math.floor(this.random() * 4), playerId, mob.x - p.x, mob.z - p.z, 0.3)
        for (let i = 0; i < 4; i++) if (enchLevel(inv.equip[i], 'bramble')) inv.damageEquip(i, 2)
      }
    }
    this.events.onHurt(playerId, amount, x, z, false)
  }

  /** a player raises / lowers a shield (it must be in a hand) */
  setGuard(p: SimPlayer, on: boolean, inv: Inventory) {
    if (on && !p.dead && shieldIn(inv.held, inv.offhand)) {
      if (!this.guards.has(p.id)) this.guards.set(p.id, this.time)
    } else this.guards.delete(p.id)
  }

  /** a player left: forget their shield and swing */
  forget(playerId: string) {
    this.jobs.delete(playerId)
    this.guards.delete(playerId)
    this.lastSwing.delete(playerId)
    this.lastShot.delete(playerId)
  }

  /**
   * A melee hit with the held item. It charges up again after each swing (a quick tap is weak);
   * a fully charged hit while falling is critical (crit: the browser saw the player falling).
   */
  attack(p: SimPlayer, mobId: number, inv: Inventory, crit = false) {
    // striking a creature ends the calm after a (re)spawn
    this.sim.endSafe(p.id)
    const id = inv.held?.id ?? null
    // a little slack for the network (messages arrive in bunches)
    const charge = chargeOf(this.time - (this.lastSwing.get(p.id) ?? -1e9) + 0.1, id)
    this.lastSwing.set(p.id, this.time)
    const strength = strengthOf(charge)
    const held = inv.held
    const target = this.sim.mobs.get(mobId)
    // One Block: an island's own animals are not a visitor's to hurt
    if (target && (target.keep || target.owner) && !this.isleLets(p, Math.floor(target.x), Math.floor(target.z))) return false
    const def = target ? MOB_DEFS[target.type] : undefined
    const bonus = meleeBonus(held, !!def?.undead, def?.ai === 'spider' || def?.ai === 'gloop')
    const damage = Math.max(0, weaponDamage(id) + bonus + meleeEffectBonus(inv.effects, this.time)) * strength * (crit && charge >= CRIT_CHARGE ? CRIT : 1)
    const gale = enchLevel(held, 'gale')
    const ember = enchLevel(held, 'ember')
    const hit = this.sim.attack(p, mobId, damage, strength * (1 + 0.8 * gale), { plunder: enchLevel(held, 'plunder'), fire: ember ? 4 * ember : 0 })
    if (hit) wearForAttack(inv)
    // a full sword swing (not a critical one) sweeps: creatures right beside the one hit take a point (Java)
    if (hit && target && id?.endsWith('_sword') && charge >= CRIT_CHARGE && !crit) {
      const near = [...this.sim.mobs.values()].filter(o => {
        if (o === target || o.owner) return false
        const ai = MOB_DEFS[o.type].ai
        if (ai === 'cart' || ai === 'townsfolk') return false
        return Math.hypot(o.x - target.x, o.z - target.z) < 1.6 && Math.abs(o.y - target.y) < 1.2
      })
      for (const o of near) this.sim.hurtMob(o, 1, p.id, o.x - p.x, o.z - p.z, 0.4)
    }
    return hit
  }

  /**
   * A player strikes another (multiplayer): the same swing rules as a hit on a creature (the swing's
   * charge, the held weapon and its enchantments, a critical blow while falling); the one hit takes it
   * as any blow (a shield, armour, Ward), and is pushed back from the striker. Creative (the world, or
   * either of them): the blow lands (pushed back, a red flash and a cry) but hurts nobody and wears
   * nothing. Returns the damage before armour (0: none: out of reach, dead, hidden, Creative).
   */
  attackPlayer(p: SimPlayer, targetId: string, inv: Inventory, crit = false) {
    if (p.dead || targetId === p.id) return 0
    const target = this.players.find(q => q.id === targetId)
    if (!target || target.dead || target.hidden || !this.pvpOpen(targetId)) return 0
    // within reach (eye to eye: the client's reach to the body plus slack for the network)
    if ((target.x - p.x) ** 2 + (target.y - p.y) ** 2 + (target.z - p.z) ** 2 > PVP_REACH * PVP_REACH) return 0
    if (this.creative || p.creative || target.creative) {
      if (this.time - (this.tapped.get(target.id) ?? -1e9) < TAP_EVERY) return 0
      this.tapped.set(target.id, this.time)
      this.events.onHurt(target.id, 0, p.x, p.z, false, true)
      return 0
    }
    const id = inv.held?.id ?? null
    const charge = chargeOf(this.time - (this.lastSwing.get(p.id) ?? -1e9) + 0.1, id)
    this.lastSwing.set(p.id, this.time)
    const strength = strengthOf(charge)
    const blow = Math.max(0, weaponDamage(id) + meleeBonus(inv.held, false, false) + meleeEffectBonus(inv.effects, this.time)) * strength * (crit && charge >= CRIT_CHARGE ? CRIT : 1)
    const damage = Math.min(PVP_MOST, blow * PVP_DAMAGE)
    if (damage <= 0) return 0
    this.sim.endSafe(p.id)
    wearForAttack(inv)
    this.defend(target.id, damage, p.x, p.z, 'melee')
    this.petsJoin(p, target)
    this.events.onPvpHit?.(p.id, target.id)
    return damage
  }

  /**
   * Shoot the held bow along (dx, dy, dz) at `power` (0..1, from how long it was drawn): one arrow
   * is used (the off hand's first), the bow wears 1. The server traces the flight at once.
   */
  shoot(p: SimPlayer, dx: number, dy: number, dz: number, power: number, inv: Inventory) {
    if (p.dead || ![dx, dy, dz, power].every(Number.isFinite)) return false
    if (ITEM_REGISTRY.get(inv.held?.id ?? '')?.use !== 'bow') return false
    const len = Math.hypot(dx, dy, dz)
    if (len < 0.5 || len > 1.5 || power < 0.1) return false
    // never more than the time since the last shot allows (a little slack for the network)
    power = Math.min(1, power, bowPower(this.time - (this.lastShot.get(p.id) ?? -1e9) + 0.15))
    this.lastShot.set(p.id, this.time)
    this.sim.endSafe(p.id)
    const bow = inv.held
    // Endless Quiver: one arrow carried is enough (it is not used up, and cannot be picked up again)
    const endless = enchLevel(bow, 'endless') > 0
    if (inv.offhand?.id === 'arrow') {
      if (!endless && !inv.infinite) {
        inv.offhand.count--
        if (inv.offhand.count <= 0) inv.equip[OFFHAND] = null
      }
    } else {
      // creative: no arrow needed
      const at = inv.slots.findIndex(s => s?.id === 'arrow')
      if (at < 0 && !inv.infinite) return false
      if (!endless && at >= 0) inv.use(1, at)
    }
    const longshot = enchLevel(bow, 'longshot')
    const thrust = enchLevel(bow, 'thrust')
    const kindle = enchLevel(bow, 'kindle') > 0
    inv.damageHeld(1)
    const [ux, uy, uz] = [dx / len, dy / len, dz / len]
    // from just in front of the eye
    const fx = p.x + ux * 0.4
    const fy = p.y - 0.1 + uy * 0.4
    const fz = p.z + uz * 0.4
    const path = traceArrow(fx, fy, fz, ux, uy, uz, power, (x, y, z) => SOLID[this.world.getBlock(x, y, z)] === 1, this.arrowBoxes(p), this.arrowPath)
    const damage = arrowDamage(power, this.random) * longshotFactor(longshot)
    // survival multiplayer: it flies into another player (it lands when it gets there)
    if (path.mobId <= -2) {
      const target = this.arrowTargets[-path.mobId - 2]
      if (this.playerShots.length >= 64) this.playerShots.shift()
      this.playerShots.push({ at: this.time + path.t, target: target.id, by: p.id, damage: Math.min(PVP_MOST, damage * PVP_DAMAGE), x: target.x, z: target.z, fromX: p.x, fromZ: p.z, fire: kindle })
      this.sim.shoot(p, fx, fy, fz, { ...path, hit: 'player', mobId: -1 }, 0, { keep: true })
      return true
    }
    // content phase 12: an arrow bursts a heart crystal
    if (path.hit === 'block') {
      const bx = Math.floor(path.x + ux * 0.05)
      const by = Math.floor(path.y + uy * 0.05)
      const bz = Math.floor(path.z + uz * 0.05)
      if (this.world.getBlock(bx, by, bz) === B.heart_crystal) {
        this.setBlock(bx, by, bz, B.air)
        this.burstCrystal(bx, by, bz)
      }
    }
    this.sim.shoot(p, fx, fy, fz, path, damage, { fire: kindle, knock: 0.8 * thrust, keep: endless })
    return true
  }

  /**
   * What a player's arrow may hit: the creatures, and in a survival world the other players who can be
   * hurt now (alive, not hidden, not creative, not spawn-guarded), each a 0.6 x 1.8 box at their feet
   */
  private arrowBoxes(shooter: SimPlayer) {
    const boxes = this.targetBoxes
    boxes.length = 0
    for (const b of this.sim.boxes()) boxes.push(b)
    this.arrowTargets.length = 0
    if (this.creative || shooter.creative) return boxes
    for (const q of this.players) {
      if (q.id === shooter.id || q.dead || q.hidden || q.creative || !this.pvpOpen(q.id)) continue
      boxes.push({ id: -2 - this.arrowTargets.length, x: q.x, y: q.y - EYE_HEIGHT, z: q.z, w: 0.6, h: 1.8 })
      this.arrowTargets.push(q)
    }
    return boxes
  }

  /** arrows that reached a player: the blow (a shield, armour and Ward as for any arrow), a flaming one sets them alight */
  private landPlayerShots() {
    for (let i = this.playerShots.length - 1; i >= 0; i--) {
      const s = this.playerShots[i]
      if (this.time < s.at) continue
      this.playerShots.splice(i, 1)
      const q = this.players.find(o => o.id === s.target)
      // it flew for a while: they must still be about where it was aimed, alive and open to a hit
      if (!q || q.dead || Math.abs(q.x - s.x) > 1.5 || Math.abs(q.z - s.z) > 1.5 || !this.pvpOpen(q.id)) continue
      this.defend(q.id, s.damage, s.fromX, s.fromZ, 'arrow')
      if (s.fire) {
        const inv = this.inventories(q.id)
        if (inv && !effectLevel(inv.effects, 'fire_resistance', this.time) && !fireproofSet(inv.equip)) addEffect(inv.effects, 'burning', 0, 5, this.time)
      }
      const by = this.players.find(o => o.id === s.by)
      if (by) this.petsJoin(by, q)
      this.events.onPvpHit?.(s.by, q.id)
    }
  }

  /** a player hit another: each one's tamed wolves go for the other */
  private petsJoin(attacker: SimPlayer, target: SimPlayer) {
    this.sim.petFoe(attacker.key ?? attacker.id, target.id)
    this.sim.petFoe(target.key ?? target.id, attacker.id)
  }

  /**
   * A right-click on a mob with the held item (feed, tame, shear, make a tamed wolf sit): the food or
   * taming item is used up, shears wear. Returns true when something happened.
   */
  useMob(p: SimPlayer, mobId: number, inv: Inventory) {
    if (p.dead) return false
    // One Block: an island's own animals are its team's to milk, shear, feed, tame or ride (visitors look;
    // a trader trades with anyone)
    const target = this.sim.mobs.get(mobId)
    if (target && (target.keep || target.owner) && !target.town && !this.isleLets(p, Math.floor(target.x), Math.floor(target.z))) return false
    const r = this.sim.interact({ ...p, held: inv.held?.id }, mobId, inv.held?.id)
    if (r === 'take') inv.use(1)
    else if (r === 'wear') inv.damageHeld(1)
    else if (r === 'milk') this.spill(p, swapHeld(inv, 'milk_bucket'))
    else if (r === 'trade') {
      const view = this.tradeView(p, mobId, inv)
      if (view) this.events.onTrade?.(p.id, view)
    } else if (r === 'open') {
      const cart = this.sim.mobs.get(mobId)
      if (cart?.cart?.key) this.events.onOpenCart?.(p.id, cart.cart.key, cart.type === MobType.funnel_cart ? 5 : CHEST_SIZE)
    }
    return r !== null
  }

  /** eat the held food; returns its values (the browser applies hunger) or null */
  eat(p: SimPlayer, inv: Inventory) {
    if (p.dead) return null
    const was = inv.held?.id
    const r = eatHeld(inv, this.time, this.random)
    // content phase 12: starfruit takes whoever eats it somewhere close by
    if (r && was === 'starfruit') this.blinkPlayer(p)
    return r
  }

  /** a player jumps to a free spot up to 8 blocks away (starfruit) */
  private blinkPlayer(p: SimPlayer) {
    const fx = Math.floor(p.x)
    const fy = Math.floor(p.y - EYE_HEIGHT)
    const fz = Math.floor(p.z)
    for (let k = 0; k < 16; k++) {
      const x = fx + Math.floor((this.random() - 0.5) * 16)
      const z = fz + Math.floor((this.random() - 0.5) * 16)
      for (let y = fy + 8; y >= fy - 8; y--) {
        if (y < 1 || y >= HEIGHT - 2) continue
        if (SOLID[this.world.getBlock(x, y - 1, z)] && !SOLID[this.world.getBlock(x, y, z)] && !SOLID[this.world.getBlock(x, y + 1, z)]) {
          this.events.onSpell?.('blink', p.x, p.y - 1, p.z)
          this.events.onTravel?.(p.id, x + 0.5, y, z + 0.5)
          return
        }
      }
    }
  }

  /** a heart crystal bursts: everyone close is hurt */
  private burstCrystal(x: number, y: number, z: number) {
    for (const q of this.players) {
      const d = Math.hypot(q.x - (x + 0.5), q.y - EYE_HEIGHT + 0.9 - (y + 0.5), q.z - (z + 0.5))
      const reach = BALANCE.bosses.crystalReach
      if (!q.dead && d < reach) this.defend(q.id, Math.round(BALANCE.bosses.crystalBurst * (1 - d / reach)), x + 0.5, z + 0.5, 'blast')
    }
    this.events.onSpell?.('crystal', x + 0.5, y + 0.5, z + 0.5)
  }

  /**
   * (content phase 12) A husk skull placed: three of them on a T of four ember sand blocks (the top
   * row's middle holding the skulls' row) raise the Ashen Revenant; the effigy is used up.
   */
  private summonRevenant(x: number, y: number, z: number) {
    const get = (bx: number, by: number, bz: number) => this.world.getBlock(bx, by, bz)
    for (const [ax, az] of [[1, 0], [0, 1]]) {
      // the skull row along this axis, with (x, y, z) in it; under it: three sand, and one more under the middle
      for (let off = -2; off <= 0; off++) {
        const sx = x + ax * off
        const sz = z + az * off
        const skulls = [0, 1, 2].map(k => [sx + ax * k, sz + az * k])
        if (!skulls.every(([bx, bz]) => get(bx, y, bz) === B.husk_skull)) continue
        if (!skulls.every(([bx, bz]) => get(bx, y - 1, bz) === B.ember_sand)) continue
        const [mx, mz] = skulls[1]
        if (get(mx, y - 2, mz) !== B.ember_sand) continue
        for (const [bx, bz] of skulls) {
          this.setBlock(bx, y, bz, B.air)
          this.setBlock(bx, y - 1, bz, B.air)
        }
        this.setBlock(mx, y - 2, mz, B.air)
        const m = this.sim.spawnMob(MobType.ashen_revenant, mx + 0.5, y - 2, mz + 0.5)
        m.health = 300
        this.events.onSpell?.('roar_revenant', mx + 0.5, y, mz + 0.5)
        return true
      }
    }
    return false
  }

  /** star beacons and tide hearts in the world (found from edits, kept by setBlock) */
  beacons = new Set<string>()
  tideHearts = new Set<string>()

  /** (once a second) beacons light up over their pyramids and give their effect; tide hearts wake under water */
  private shrines() {
    if (++this.shrineTick % 4 !== 0) return
    const get = (bx: number, by: number, bz: number) => this.world.getBlock(bx, by, bz)
    for (const key of this.beacons) {
      const [x, y, z] = parseEditKey(key)
      if (!this.world.isLoaded(x, z)) continue
      const id = get(x, y, z)
      if (id < B.star_beacon || id >= B.star_beacon + 12) {
        this.beacons.delete(key)
        continue
      }
      const fx = (id - B.star_beacon) >> 1
      // the pyramid's levels (each a full square of metal or gem blocks, 3x3 .. 9x9)
      let level = 0
      for (let k = 1; k <= 4 && level === k - 1; k++) {
        let ok = true
        for (let dx = -k; dx <= k && ok; dx++) for (let dz = -k; dz <= k && ok; dz++) if (!BEACON_BLOCK[get(x + dx, y - k, z + dz)]) ok = false
        if (ok) level = k
      }
      // the beam needs the sky
      let open = true
      for (let ay = y + 1; ay < HEIGHT && open; ay++) if (OPAQUE[get(x, ay, z)]) open = false
      const lit = open && level >= BEACON_NEEDS[fx]
      const want = B.star_beacon + fx * 2 + (lit ? 1 : 0)
      if (want !== id) this.setBlock(x, y, z, want)
      if (!lit) continue
      const range = BALANCE.shrines.beaconRange + level * BALANCE.shrines.beaconRangePerLevel
      const amp = level >= 4 && fx !== 5 ? 1 : 0
      for (const q of this.players) {
        if (q.dead || Math.abs(q.x - x) > range || Math.abs(q.z - z) > range || q.y < y - 4) continue
        const inv = this.inventories(q.id)
        if (inv && addEffect(inv.effects, BEACON_EFFECTS[fx], amp, BALANCE.shrines.beaconSeconds + level * BALANCE.shrines.beaconSecondsPerLevel, this.time)) {
          inv.changed()
          this.events.onEffects?.(q.id)
        }
      }
    }
    for (const key of this.tideHearts) {
      const [x, y, z] = parseEditKey(key)
      if (!this.world.isLoaded(x, z)) continue
      const id = get(x, y, z)
      if (id !== B.tide_heart && id !== B.tide_heart + 1) {
        this.tideHearts.delete(key)
        continue
      }
      // water all round it, and its frame: tidestone or azurite blocks in the shell two blocks out
      let wet = true
      for (let dx = -1; dx <= 1 && wet; dx++) for (let dy = -1; dy <= 1 && wet; dy++) for (let dz = -1; dz <= 1 && wet; dz++) if ((dx || dy || dz) && get(x + dx, y + dy, z + dz) !== B.water) wet = false
      let frame = 0
      for (let dx = -2; dx <= 2; dx++)
        for (let dy = -2; dy <= 2; dy++)
          for (let dz = -2; dz <= 2; dz++) {
            if (Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) !== 2) continue
            const b = get(x + dx, y + dy, z + dz)
            if (b === B.tidestone || b === B.azurite_block) frame++
          }
      const awake = wet && frame >= BALANCE.shrines.tideFrame
      const want = awake ? B.tide_heart + 1 : B.tide_heart
      if (want !== id) this.setBlock(x, y, z, want)
      if (!awake) continue
      const range = BALANCE.shrines.tideRange + Math.floor(frame / 7) * BALANCE.shrines.tideRangePer7
      for (const q of this.players) {
        if (q.dead || Math.hypot(q.x - x, q.y - y, q.z - z) > range) continue
        if (get(Math.floor(q.x), Math.floor(q.y - EYE_HEIGHT + 0.5), Math.floor(q.z)) !== B.water) continue
        const inv = this.inventories(q.id)
        if (!inv) continue
        let changed = false
        for (const e of ['water_breathing', 'night_vision', 'haste']) changed = addEffect(inv.effects, e, 0, 14, this.time) || changed
        if (changed) {
          inv.changed()
          this.events.onEffects?.(q.id)
        }
      }
      // a full frame also strikes monsters in the water near it
      if (frame >= BALANCE.shrines.tideStrikeFrame)
        for (const m of [...this.sim.mobs.values()])
          if (MOB_DEFS[m.type].hostile && Math.hypot(m.x - x, m.y - y, m.z - z) < 8 && get(Math.floor(m.x), Math.floor(m.y + 0.5), Math.floor(m.z)) === B.water) this.sim.hurtMob(m, 4, '', 0, 0, 0)
    }
  }
  private shrineTick = 0

  /**
   * Throw the held splash potion along (dx, dy, dz): it arcs, bursts where it lands and its effect
   * reaches every player and creature within 4 blocks (less with distance). The undead take healing
   * as harm and harming as healing.
   */
  throwPotion(p: SimPlayer, dx: number, dy: number, dz: number, inv: Inventory) {
    if (p.dead || ![dx, dy, dz].every(Number.isFinite)) return false
    const def = ITEM_REGISTRY.get(inv.held?.id ?? '')
    if (def?.use !== 'throw' || (!def.effects && def.id !== 'egg')) return false
    const len = Math.hypot(dx, dy, dz)
    if (len < 0.5 || len > 1.5) return false
    inv.use(1)
    const [ux, uy, uz] = [dx / len, dy / len, dz / len]
    const fx = p.x + ux * 0.4
    const fy = p.y - 0.1 + uy * 0.4
    const fz = p.z + uz * 0.4
    if (def.id === 'egg') this.eggAt(fx, fy, fz, ux, uy, uz)
    else this.splashAt(fx, fy, fz, ux, uy, uz, def, p.id)
    return true
  }

  /** a thrown egg flies, breaks where it lands and now and then a chick (or four) comes out (sim.hatch) */
  private eggAt(fx: number, fy: number, fz: number, ux: number, uy: number, uz: number) {
    const path = traceArrow(fx, fy, fz, ux, uy, uz, 0.42, (x, y, z) => SOLID[this.world.getBlock(x, y, z)] === 1, this.sim.boxes(), this.arrowPath)
    this.events.onSplash?.(fx, fy, fz, path.x, path.y, path.z, path.t, '#f2e8d2')
    this.sim.hatch(path.x - ux * 0.3, path.y, path.z - uz * 0.3)
  }

  /** a splash potion flies from (fx, fy, fz) along (ux, uy, uz) and bursts where it lands (a player's throw, a launcher's) */
  private splashAt(fx: number, fy: number, fz: number, ux: number, uy: number, uz: number, def: NonNullable<ReturnType<typeof ITEM_REGISTRY.get>>, by: string) {
    if (!def.effects) return
    const path = traceArrow(fx, fy, fz, ux, uy, uz, 0.42, (x, y, z) => SOLID[this.world.getBlock(x, y, z)] === 1, this.sim.boxes(), this.arrowPath)
    const color = EFFECT_REGISTRY.get(def.effects[0].id)?.color ?? '#ffffff'
    this.events.onSplash?.(fx, fy, fz, path.x, path.y, path.z, path.t, color)
    const R = 4
    for (const q of this.players) {
      if (q.dead) continue
      const d = Math.hypot(q.x - path.x, q.y - 1 - path.y, q.z - path.z)
      if (d >= R) continue
      const qi = this.inventories(q.id)
      if (!qi) continue
      const scale = 1 - d / R
      for (const e of applyEffects(qi.effects, def.effects, this.time, this.random, scale)) this.events.onInstant?.(q.id, e.id, instantAmount(e.id, e.amp) * scale)
      qi.changed()
      this.events.onEffects?.(q.id)
    }
    for (const m of [...this.sim.mobs.values()]) {
      const d = Math.hypot(m.x - path.x, m.y + 0.5 - path.y, m.z - path.z)
      if (d >= R) continue
      const scale = 1 - d / R
      const undead = MOB_DEFS[m.type].undead
      for (const e of def.effects) {
        if (e.id === 'instant_health' || e.id === 'instant_damage') {
          const amount = instantAmount(e.id, e.amp ?? 0) * scale
          if ((e.id === 'instant_damage') !== undead) this.sim.hurtMob(m, amount, by, m.x - path.x, m.z - path.z, 0.3)
          else m.health = Math.min(MOB_DEFS[m.type].health, m.health + amount)
        } else if (e.id === 'poison' || e.id === 'wither' || e.id === 'regeneration' || e.id === 'slowness' || e.id === 'weakness') {
          m.fx ??= {}
          addEffect(m.fx, e.id, e.amp ?? 0, e.seconds * scale, this.sim.time)
        }
      }
    }
    return true
  }

  /** one second of every working alembic: its block bubbles while it brews */
  private brewAll() {
    for (const key of this.brewing) {
      const [x, y, z] = parseEditKey(key)
      if (!this.world.isLoaded(x, z)) continue
      const id = this.world.getBlock(x, y, z)
      const slots = this.chests.get(key)
      if (!isAlembic(id) || !slots) {
        this.brewing.delete(key)
        continue
      }
      const r = brewSecond(slots)
      if (r.changed) this.chests.touched(key)
      const want = r.brewing ? B.alembic + 1 : B.alembic
      if (id !== want) this.setBlock(x, y, z, want)
      if (!r.brewing && !r.changed) this.brewing.delete(key)
    }
  }

  /** after loading: alembics that were brewing go on */
  resumeBrewing() {
    for (const [key, slots] of this.chests.chests) if (slots.some(s => s && isHiddenItem(s.id))) this.brewing.add(key)
  }

  /** the cart whose chest / funnel has this key */
  cartByKey(key: string) {
    for (const m of this.sim.mobs.values()) if (m.cart?.key === key) return m
    return null
  }

  /** a cart item used on a rail: the cart stands there (one held item used) */
  placeCart(p: SimPlayer, x: number, y: number, z: number, inv: Inventory) {
    if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(z) || p.dead || !this.inReach(p, x, y, z)) return false
    const type = { minecart: MobType.cart, chest_minecart: MobType.chest_cart, funnel_minecart: MobType.funnel_cart }[inv.held?.id ?? '']
    if (type === undefined || !isRail(this.world.getBlock(x, y, z))) return false
    for (const m of this.sim.mobs.values()) if (m.cart && Math.floor(m.x) === x && Math.floor(m.z) === z && Math.abs(m.y - y) < 1) return false
    let carts = 0
    for (const m of this.sim.mobs.values()) if (m.cart) carts++
    if (carts >= BALANCE.carts.limit) return false
    const m = this.sim.spawnMob(type, x + 0.5, y, z + 0.5)
    m.ry = Math.atan2(x + 0.5 - p.x, z + 0.5 - p.z)
    inv.use(1)
    return true
  }

  /** funnel carts take in items lying near them and from a container just above (every 0.4 s) */
  private cartTimer = 0
  private funnelCarts(dt: number) {
    if ((this.cartTimer -= dt) > 0) return
    this.cartTimer = 0.4
    for (const m of this.sim.mobs.values()) {
      if (m.type !== MobType.funnel_cart || !m.cart?.key) continue
      const slots = this.chests.ensure(m.cart.key)
      const fx = Math.floor(m.x)
      const fy = Math.floor(m.y + 0.01)
      const fz = Math.floor(m.z)
      const room = (id: string) => {
        let n = 0
        for (let i = 0; i < 5; i++) {
          const s = slots[i]
          if (!s) n += ITEM_REGISTRY.get(id)?.stack ?? 64
          else if (s.id === id && !s.ench && !s.name) n += (ITEM_REGISTRY.get(id)?.stack ?? 64) - s.count
        }
        return n
      }
      const host = this.circuits.host
      const got = host.extractFrom(fx, fy + 1, fz, room) ?? host.absorbItem(fx, fy, fz, room) ?? host.absorbItem(fx, fy + 1, fz, room)
      if (!got) continue
      let left = got.count
      for (let i = 0; i < 5 && left > 0; i++) {
        const s = slots[i]
        if (s && s.id === got.id && !s.ench && !s.name && !got.ench) {
          const n = Math.min(left, (ITEM_REGISTRY.get(got.id)?.stack ?? 64) - s.count)
          s.count += n
          left -= n
        }
      }
      for (let i = 0; i < 5 && left > 0; i++)
        if (!slots[i]) {
          slots[i] = { ...(got as ItemStack), count: left }
          left = 0
        }
      this.chests.touched(m.cart.key)
    }
  }

  /** what the circuits need from the world (content phase 11) */
  private circuitHost() {
    const get = (x: number, y: number, z: number) => this.world.getBlock(x, y, z)
    const maxOf = (id: string) => ITEM_REGISTRY.get(id)?.stack ?? 64
    /** put one item into slots (merging into a stack of the same, else the first empty one) */
    const putIn = (slots: (ItemStack | null)[], size: number, st: Stack1) => {
      const plain = !st.ench && !st.name && !st.damage
      if (plain)
        for (let i = 0; i < size; i++) {
          const t = slots[i]
          if (t && t.id === st.id && !t.ench && !t.name && !t.damage && t.count + st.count <= maxOf(st.id)) {
            t.count += st.count
            return true
          }
        }
      for (let i = 0; i < size; i++)
        if (!slots[i]) {
          slots[i] = { ...(st as ItemStack) }
          return true
        }
      return false
    }
    return {
      getBlock: get,
      setBlock: (x: number, y: number, z: number, id: number) => this.setBlock(x, y, z, id),
      machineSlots: (x: number, y: number, z: number) => {
        const id = get(x, y, z)
        if (!isContainer(id) || isAlembic(id)) return null
        const key = editKey(x, y, z)
        return { key, slots: this.chests.ensure(key) as (Stack1 | null)[], size: containerSize(id) }
      },
      machineTouched: (key: string) => this.chests.touched(key),
      insertInto: (x: number, y: number, z: number, from: number, st: Stack1) => {
        const id = get(x, y, z)
        const key = editKey(x, y, z)
        if (isFurnace(id) && !isCampfire(id)) {
          const f = this.furnaces.ensure(key, furnaceKindOf(id) ?? 'furnace')
          const slot = from === 5 ? 'input' : 'fuel'
          if (slot === 'fuel' && !FUEL[st.id]) return false
          const cur = f[slot]
          if (cur && (cur.id !== st.id || cur.count >= maxOf(st.id))) return false
          f[slot] = cur ? { id: cur.id, count: cur.count + 1 } : { id: st.id, count: 1 }
          this.furnaces.onChange?.(key, f)
          return true
        }
        if (!isContainer(id) || isAlembic(id)) return false
        if (!putIn(this.chests.ensure(key), containerSize(id), st)) return false
        this.chests.touched(key)
        return true
      },
      extractFrom: (x: number, y: number, z: number, room: (id: string) => number) => {
        const id = get(x, y, z)
        const key = editKey(x, y, z)
        if (isFurnace(id) && !isCampfire(id)) {
          const f = this.furnaces.get(key)
          const out = f?.output
          if (!f || !out || room(out.id) < 1) return null
          out.count--
          if (out.count <= 0) f.output = null
          this.furnaces.onChange?.(key, f)
          return { id: out.id, count: 1 }
        }
        // a cart's chest or funnel standing in this cell
        let cartKey: string | null = null
        if (!isContainer(id))
          for (const m of this.sim.mobs.values()) if (m.cart?.key && Math.floor(m.x) === x && Math.floor(m.z) === z && Math.abs(m.y - y) < 1) cartKey = m.cart.key
        if ((!isContainer(id) && !cartKey) || isAlembic(id)) return null
        const ckey = cartKey ?? key
        const slots = this.chests.ensure(ckey)
        for (let i = 0; i < (cartKey ? CHEST_SIZE : containerSize(id)); i++) {
          const t = slots[i]
          if (!t || room(t.id) < 1) continue
          const one = { ...t, count: 1 }
          t.count--
          if (t.count <= 0) slots[i] = null
          this.chests.touched(ckey)
          return one as Stack1
        }
        return null
      },
      absorbItem: (x: number, y: number, z: number, room: (id: string) => number) => {
        for (const [eid, it] of this.sim.items) {
          if (it.item === XP_ORB || this.sim.time < it.pickupAt) continue
          if (Math.floor(it.x) !== x || Math.floor(it.z) !== z || it.y < y || it.y > y + 1.2) continue
          const n = Math.min(it.count, room(it.item))
          if (n < 1) continue
          it.count -= n
          if (it.count <= 0) this.sim.items.delete(eid)
          return { id: it.item, count: n, ...(it.extra ?? {}) } as Stack1
        }
        return null
      },
      launchItem: (x: number, y: number, z: number, st: Stack1, vx: number, vy: number, vz: number) => this.sim.launchItem(x, y, z, st as ItemStack, vx, vy, vz),
      shootArrow: (x: number, y: number, z: number, dx: number, dy: number, dz: number) => {
        const len = Math.hypot(dx, dy, dz) || 1
        const path = traceArrow(x, y, z, dx / len, dy / len, dz / len, 1, (bx, by, bz) => SOLID[get(bx, by, bz)] === 1, this.sim.boxes(), this.arrowPath)
        this.sim.shoot({ id: '', x, y, z, dead: false }, x, y, z, path, arrowDamage(1, this.random), { knock: 0.5 })
      },
      throwSplash: (x: number, y: number, z: number, dx: number, dy: number, dz: number, item: string) => {
        const def = ITEM_REGISTRY.get(item)
        const len = Math.hypot(dx, dy, dz) || 1
        if (item === 'egg') this.eggAt(x, y, z, dx / len, dy / len, dz / len)
        else if (def?.use === 'throw') this.splashAt(x, y, z, dx / len, dy / len, dz / len, def, '')
      },
      boneMeal: (x: number, y: number, z: number) => {
        const id = get(x, y, z)
        if (id === B.grass_block && get(x, y + 1, z) === B.air) {
          this.bloom(x, y, z)
          return true
        }
        if (!canBoneMeal(id)) return false
        this.boneMeal(x, y, z, id)
        return true
      },
      craft: (grid: (Stack1 | null)[]) => {
        const r = findRecipe(grid as (ItemStack | null)[], 3)
        return r ? { id: r.result.id, count: r.result.count } : null
      },
      pressedBy: (x: number, y: number, z: number, wood: boolean) => {
        const on = (ex: number, ey: number, ez: number) => Math.abs(ex - (x + 0.5)) < 0.7 && Math.abs(ez - (z + 0.5)) < 0.7 && ey >= y - 0.05 && ey < y + 0.5
        for (const q of this.players) if (!q.dead && on(q.x, q.y - EYE_HEIGHT, q.z)) return true
        for (const m of this.sim.mobs.values()) if (on(m.x, m.y, m.z)) return true
        if (wood) for (const it of this.sim.items.values()) if (it.item !== XP_ORB && on(it.x, it.y, it.z)) return true
        return false
      },
      cartOn: (x: number, y: number, z: number) => this.sim.cartAt(x, y, z),
      dropBlock: (x: number, y: number, z: number, id: number) => {
        this.setBlock(x, y, z, B.air)
        const drops = blockDrops(id, null, this.random)
        if (drops.length) this.sim.spawnItems(x + 0.5, y + 0.3, z + 0.5, drops, 0.25)
      },
      sound: (kind: string, x: number, y: number, z: number) => this.events.onSpell?.(kind, x, y, z)
    }
  }

  /** (once a second) a player with an Ill Omen who walks into a village where folk live brings a raid on it */
  private omens() {
    const seed = this.world.seed
    if ((this.world.genVersion ?? 1) < 3 || isMadeWorld(this.world.genVersion) || seed === undefined) return
    for (const q of this.players) {
      if (q.dead) continue
      const inv = this.inventories(q.id)
      const level = inv ? effectLevel(inv.effects, 'bad_omen', this.time) : 0
      if (!inv || !level) continue
      const v = villageAt(seed, q.x, q.z)
      if (!v || !this.sim.populated.has(v.id) || (q.x - v.x) ** 2 + (q.z - v.z) ** 2 > (VILLAGE_RADIUS - 8) ** 2) continue
      if (this.sim.startRaid(v.id, v.x + 0.5, v.z + 0.5, level)) {
        delete inv.effects.bad_omen
        inv.changed()
        this.events.onEffects?.(q.id)
      }
    }
  }

  /** the trading screen's view of a townsperson for this player (their hero level lowers prices) */
  tradeView(p: SimPlayer, mobId: number, inv: Inventory): TradeView | null {
    const m = this.sim.mobs.get(mobId)
    if (!m?.town || p.dead) return null
    const t = m.town
    const peddler = m.type === MobType.peddler
    if (!peddler && t.prof < 0) return null
    const hero = effectLevel(inv.effects, 'hero', this.time)
    return {
      mobId, name: peddler ? (t.isle ? 'Trader' : 'Peddler') : PROFESSIONS[t.prof].name, level: t.level, xp: t.xp, next: nextLevelXp(t), peddler, offers: offersOf(t, hero),
      job: peddler ? null : this.jobView(p.id, t.prof, mobId)
    }
  }

  // ------------------------------------------------------------ Star Fall

  /** the shard on the ground tonight (a Star Beacon block, its beam seen from afar), and which night it fell */
  private star: { x: number; y: number; z: number } | null = null
  private starNight = -1
  /** stars fallen so far tonight (more than one only in an event) */
  private starsTonight = 0
  /** the loot of a fallen star */
  static readonly STAR_LOOT: ItemStack[] = [
    { id: 'jade', count: 6 },
    { id: 'diamond', count: 1 },
    { id: 'glimmer_dust', count: 4 }
  ]

  /** once a second: around midnight a star falls near a player; the first player to reach it takes it; gone by day */
  private tickStar() {
    if (this.oneBlock || !this.players.length) return
    const s = this.star
    if (s) {
      // still falling: nothing to reach yet
      if (this.starLanding) return
      // claimed by the first player within reach; taken back by the day if nobody came
      for (const p of this.players) {
        if (p.dead || (p.x - s.x) ** 2 + (p.y - s.y) ** 2 + (p.z - s.z) ** 2 > 4.5 * 4.5) continue
        this.claimStar(p)
        return
      }
      if (isDaytime(this.skyTime) || this.world.getBlock(s.x, s.y, s.z) !== B.star_beacon) {
        if (this.world.getBlock(s.x, s.y, s.z) === B.star_beacon) this.setBlock(s.x, s.y, s.z, B.air)
        this.star = null
      }
      return
    }
    const sky = this.skyTime
    const tod = timeOfDay(sky)
    const night = Math.floor(sky / DAY_LENGTH)
    if (tod < STAR_OPEN || tod > STAR_CLOSE || isDaytime(sky)) return
    if (night !== this.starNight) {
      this.starNight = night
      this.starsTonight = 0
    }
    // one a night; a Boxity event may send more (knobs starFalls), spread over the night: the next once its turn comes
    const want = Math.max(1, Math.round(knobNumber(this.knobs, 'starFalls')))
    if (this.starsTonight >= want || tod < STAR_OPEN + this.starsTonight * ((STAR_CLOSE - STAR_OPEN) / want)) return
    // a spot 40 - 90 blocks from a player, on open ground
    const p = this.players[Math.floor(this.random() * this.players.length)]
    for (let tries = 0; tries < 12; tries++) {
      const a = this.random() * Math.PI * 2
      const d = 40 + this.random() * 50
      const x = Math.floor(p.x + Math.cos(a) * d)
      const z = Math.floor(p.z + Math.sin(a) * d)
      const top = this.world.topY(x, z)
      if (!(top > 2) || top > 200) continue
      const y = top + 1
      if (this.world.getBlock(x, y, z) !== B.air || !this.world.skyExposed(x, y, z)) continue
      this.star = { x, y, z }
      // (counted only once it falls: with no open ground round the player this time, it tries again next second)
      this.starsTonight++
      // it lands after the fall (3 s): the block then; the sky shows it coming meanwhile
      this.events.onStar?.('fall', x, y, z, null)
      this.starLanding = this.time + 3
      return
    }
  }
  private starLanding = 0

  /** the shard set down when the fall ends (tick: a second after at most) */
  private landStar() {
    const s = this.star
    if (!s || !this.starLanding || this.time < this.starLanding) return
    this.starLanding = 0
    if (this.world.getBlock(s.x, s.y, s.z) === B.air) this.setBlock(s.x, s.y, s.z, B.star_beacon)
    this.events.onSpell?.('star_land', s.x + 0.5, s.y + 0.5, s.z + 0.5)
  }

  private claimStar(p: SimPlayer) {
    const s = this.star
    if (!s) return
    this.star = null
    this.starLanding = 0
    if (this.world.getBlock(s.x, s.y, s.z) === B.star_beacon) this.setBlock(s.x, s.y, s.z, B.air)
    const inv = this.inventories(p.id)
    const left: ItemStack[] = []
    for (const st of GameSession.STAR_LOOT) {
      const n = inv ? inv.add(st.id, st.count) : st.count
      if (n > 0) left.push({ id: st.id, count: n })
    }
    if (left.length) this.sim.spawnItems(s.x + 0.5, s.y + 0.5, s.z + 0.5, left, 0.5)
    inv?.changed()
    this.sim.spawnOrbs(s.x + 0.5, s.y + 0.5, s.z + 0.5, 12)
    this.events.onSpell?.('star_claim', s.x + 0.5, s.y + 0.5, s.z + 0.5)
    this.events.onStar?.('claim', s.x, s.y, s.z, p.id)
    this.events.onFeat?.(p.id, 'star', 1)
  }

  // ------------------------------------------------------------ jobs (jobs.ts)

  /** each player's job from the townsfolk (one at a time) */
  private jobs = new Map<string, Job>()

  jobOf(playerId: string) {
    return this.jobs.get(playerId) ?? null
  }

  /** a saved job back (a player joining, a single-player world loaded) */
  setJob(playerId: string, job: unknown) {
    const j = cleanJob(job)
    if (j) this.jobs.set(playerId, j)
    else this.jobs.delete(playerId)
  }

  /** what this townsperson's screen says of jobs for this player */
  private jobView(playerId: string, prof: number, mobId: number): JobView | null {
    const mine = this.jobs.get(playerId)
    const by = (p: number) => PROFESSIONS[p]?.name ?? ''
    if (mine) {
      if (mine.prof !== prof) return { ...mine, by: by(mine.prof), state: 'other' }
      return { ...mine, by: by(prof), state: this.jobReady(mine, playerId) ? 'ready' : 'active' }
    }
    const offer = jobOffer(prof, mobId, this.time, this.peaceful)
    return offer ? { ...offer, by: by(prof), state: 'offer' } : null
  }

  private jobReady(j: Job, playerId: string) {
    if (j.kind === 'slay') return j.have >= j.need
    const inv = this.inventories(playerId)
    return !!inv && !!j.item && inv.count(j.item) >= j.need
  }

  /**
   * take: the townsperson's errand becomes the player's job; turn_in: hand it in to a townsperson of
   * its profession (the goods out of the inventory, jade in, the townsperson gains experience);
   * drop: give it up. Returns the townsperson's new view, or null when nothing could be done.
   */
  jobOp(p: SimPlayer, mobId: number, op: 'take' | 'turn_in' | 'drop', inv: Inventory): TradeView | null {
    const m = this.sim.mobs.get(mobId)
    if (!m?.town || p.dead || m.type !== MobType.townsfolk || m.town.prof < 0) return null
    if ((m.x - p.x) ** 2 + (m.z - p.z) ** 2 > 7 * 7) return null
    const t = m.town
    const mine = this.jobs.get(p.id)
    if (op === 'take') {
      if (mine) return null
      const offer = jobOffer(t.prof, mobId, this.time, this.peaceful)
      if (!offer) return null
      this.jobs.set(p.id, offer)
      this.events.onJob?.(p.id, offer)
      this.events.onSpell?.('work', m.x, m.y + 1.5, m.z)
    } else if (op === 'drop') {
      if (!mine) return null
      this.jobs.delete(p.id)
      this.events.onJob?.(p.id, null)
    } else {
      if (!mine || mine.prof !== t.prof || !this.jobReady(mine, p.id)) return null
      if (mine.kind === 'bring' && mine.item) inv.remove(mine.item, mine.need)
      // (a Boxity event may multiply it: knobs jadeMultiplier; trades never are)
      const left = inv.add('jade', rewardAmount(this.knobs, 'jade', mine.reward))
      if (left > 0) this.sim.spawnItems(p.x, p.y - 1.2, p.z, [{ id: 'jade', count: left }], 0)
      this.jobs.delete(p.id)
      // the townsperson is glad of it: experience like a good trade, maybe a level
      t.xp += 6
      if (t.level < 5 && t.xp >= LEVEL_XP[t.level - 1]) {
        t.level++
        this.events.onSpell?.('levelup', m.x, m.y + 2, m.z)
      } else this.events.onSpell?.('job_done', m.x, m.y + 2, m.z)
      m.keep = true
      this.sim.spawnOrbs(m.x, m.y + 1, m.z, 4 + Math.floor(this.random() * 4))
      this.events.onJob?.(p.id, null)
      this.events.onFeat?.(p.id, 'job', 1)
      inv.changed()
    }
    return this.tradeView(p, mobId, inv)
  }

  /** a monster brought down by a player on a slaying job counts */
  private jobKill(playerId: string, type: number) {
    const j = this.jobs.get(playerId)
    if (!j || j.kind !== 'slay' || j.have >= j.need || !MOB_DEFS[type as MobTypeId]?.hostile) return
    j.have++
    this.events.onJob?.(playerId, j)
  }

  /**
   * Make trade `index` with a townsperson: pay (jade or goods), take what they give (enchanted if the
   * trade says so; what does not fit drops), they gain experience (maybe a level), the player some
   * too. Returns the new view, or null when the trade cannot be made.
   */
  trade(p: SimPlayer, mobId: number, index: number, inv: Inventory): TradeView | null {
    const m = this.sim.mobs.get(mobId)
    if (!m?.town || p.dead || !Number.isInteger(index)) return null
    if ((m.x - p.x) ** 2 + (m.z - p.z) ** 2 > 7 * 7) return null
    const t = m.town
    const tr = tradeList(t)[index]
    if (!tr || (!t.wares && tr.lv > t.level) || (t.uses[index] ?? 0) >= tr.uses) return null
    const price = tradePrice(tr, t.demand[index] ?? 0, effectLevel(inv.effects, 'hero', this.time), t.cured)
    if (inv.count(tr.buy[0]) < price || (tr.buy2 && inv.count(tr.buy2[0]) < tr.buy2[1])) return null
    inv.remove(tr.buy[0], price)
    if (tr.buy2) inv.remove(tr.buy2[0], tr.buy2[1])
    const goods = tr.ench ? enchantFinds([{ id: tr.sell[0], count: tr.sell[1], enchant: tr.ench }], this.random)[0] : { id: tr.sell[0], count: tr.sell[1] }
    const left = inv.addStack(goods as ItemStack)
    if (left > 0) this.sim.spawnItems(p.x, p.y - 1.2, p.z, [{ ...goods, count: left }], 0)
    const up = tradeDone(t, index)
    if (m.type === MobType.townsfolk) m.keep = true
    this.sim.spawnOrbs(m.x, m.y + 1, m.z, 3 + Math.floor(this.random() * 4))
    if (up) this.events.onSpell?.('levelup', m.x, m.y + 2, m.z)
    inv.changed()
    return this.tradeView(p, mobId, inv)
  }

  /** effects run out (once a second): the owner's inventory goes back when one did */
  private pruneAllEffects() {
    for (const q of this.players) {
      const inv = this.inventories(q.id)
      if (inv && pruneEffects(inv.effects, this.time)) {
        inv.changed()
        this.events.onEffects?.(q.id)
      }
    }
  }

  /** what a furnace earned by smelting comes out as orbs for the player taking its output */
  private payFurnaceXp(p: SimPlayer, key: string) {
    const n = this.furnaces.takeXp(key, this.random)
    if (n > 0) for (const v of splitOrbs(n)) this.sim.spawnOrbs(p.x, p.y - 1.2, p.z, v)
  }

  /**
   * A player came into the world, or back from the dead, at (x, z): no monster waits there for them,
   * and for a few seconds none comes for them (MobSim.safeSpawn). Creative: monsters leave players be anyway.
   */
  playerSpawned(playerId: string, x: number, z: number) {
    if (this.creative || !Number.isFinite(x) || !Number.isFinite(z)) return
    this.sim.safeSpawn(playerId, x, z)
  }

  /** the player died: everything they carried falls where they stood */
  playerDied(p: SimPlayer, inv: Inventory) {
    // what carries the Curse of Fading is gone; half the experience (at most 200) drops as orbs
    const stacks = inv.takeEverything().filter(s => !enchLevel(s, 'fading'))
    if (stacks.length) this.sim.spawnItems(p.x, p.y - 1.2, p.z, stacks, 1.5)
    const xp = deathDrop(inv.xp)
    inv.xp = 0
    inv.changed()
    if (xp > 0) this.sim.spawnOrbs(p.x, p.y - 1, p.z, xp)
  }

  /**
   * Wellspring: experience picked up mends the player's worn tools and armour that carry it (two
   * uses per point) before the rest counts. Returns the points left for the player.
   */
  private mend(inv: Inventory, points: number) {
    const worn: ItemStack[] = []
    for (const s of [inv.held, ...inv.equip]) if (s && (s.damage ?? 0) > 0 && enchLevel(s, 'wellspring')) worn.push(s)
    if (!worn.length) return points
    const s = worn[Math.floor(this.random() * worn.length)]
    const fix = Math.min(s.damage ?? 0, points * 2)
    s.damage = (s.damage ?? 0) - fix
    if (!s.damage) delete s.damage
    return points - Math.ceil(fix / 2)
  }

  // ------------------------------------------------------------ enchanting altar, anvil, grindstone

  /** the workstation of a kind at `at` ([x, y, z]) if the player can use it (within reach) */
  stationAt(p: SimPlayer, at: unknown, kind: 'altar' | 'anvil' | 'grindstone' | 'smithing'): [number, number, number] | null {
    if (!Array.isArray(at) || at.length !== 3 || !at.every(v => Number.isInteger(v))) return null
    const [x, y, z] = at as [number, number, number]
    const id = this.world.getBlock(x, y, z)
    const ok = kind === 'altar' ? id === B.enchanting_altar : kind === 'anvil' ? isAnvil(id) : kind === 'smithing' ? id === B.smithing_table : isGrindstone(id)
    return ok && this.inReach(p, x, y, z) ? [x, y, z] : null
  }

  /**
   * Bookshelves powering an altar at (x, y, z): the ring two blocks out, at the altar's level and
   * one above, each with an open (air) block between it and the altar. At most 15 count.
   */
  shelvesAround(x: number, y: number, z: number) {
    return countShelves((bx, by, bz) => this.world.getBlock(bx, by, bz), x, y, z)
  }

  /** the altar the player enchants at (its bookshelves), or null when none is within reach there */
  altarFor(p: SimPlayer, at: unknown) {
    const s = this.stationAt(p, at, 'altar')
    return s ? { shelves: this.shelvesAround(s[0], s[1], s[2]) } : null
  }

  /** a job on the anvil at `at`: it may chip (anvil -> chipped -> damaged -> gone) */
  useAnvil(at: unknown) {
    if (!Array.isArray(at) || at.length !== 3 || !at.every(v => Number.isInteger(v))) return
    const [x, y, z] = at as [number, number, number]
    const id = this.world.getBlock(x, y, z)
    if (!isAnvil(id) || this.random() >= ANVIL_CHIP_CHANCE) return
    const state = Math.floor((id - B.anvil_n) / 4)
    const facing = (id - B.anvil_n) % 4
    this.setBlock(x, y, z, state >= 2 ? B.air : B.anvil_n + (state + 1) * 4 + facing)
  }

  /** the grindstone gives experience back: between half and all of `xp`, as orbs at it */
  grindXp(at: unknown, xp: number) {
    if (!Array.isArray(at) || at.length !== 3 || !at.every(v => Number.isInteger(v)) || !(xp > 0)) return
    const [x, y, z] = at as [number, number, number]
    const half = Math.ceil(xp / 2)
    this.sim.spawnOrbs(x + 0.5, y + 1, z + 0.5, half + Math.floor(this.random() * (xp - half + 1)))
  }

  /** is a crafting table within reach of the player (3x3 crafting)? */
  tableNear(p: SimPlayer) {
    return this.blockNear(p, B.crafting_table)
  }

  /** is a stonecutter within reach of the player? */
  cutterNear(p: SimPlayer) {
    return this.blockNear(p, B.stonecutter)
  }

  private blockNear(p: SimPlayer, id: number) {
    const cx = Math.floor(p.x)
    const cy = Math.floor(p.y)
    const cz = Math.floor(p.z)
    for (let y = cy - 6; y <= cy + 6; y++)
      for (let z = cz - 6; z <= cz + 6; z++)
        for (let x = cx - 6; x <= cx + 6; x++) if (this.world.getBlock(x, y, z) === id) return true
    return false
  }

  /**
   * Furnace slot interaction with the player's own cursor / inventory:
   * click / right use the cursor, insert moves inventory slot `invIndex` in,
   * take moves a furnace slot into the inventory. Returns false when refused.
   */
  furnace(p: SimPlayer, key: string, op: 'click' | 'right' | 'insert' | 'take', slot: FurnaceSlot | null, inv: Inventory, invIndex = -1) {
    const [x, y, z] = parseEditKey(key)
    const here = this.world.getBlock(x, y, z)
    if (!(isFurnace(here) || isCampfire(here)) || !this.inReach(p, x, y, z)) return false
    // a campfire only takes food put on it (right-click with the food)
    if (isCampfire(here) && op !== 'insert') return false
    if (op === 'insert') {
      const s = inv.slots[invIndex]
      if (!s) return false
      inv.slots[invIndex] = this.furnaces.insert(key, { id: s.id, count: s.count })
      if (inv.slots[invIndex]) inv.slots[invIndex]!.damage = s.damage
      inv.changed()
      return true
    }
    if (slot !== 'input' && slot !== 'fuel' && slot !== 'output') return false
    if (op === 'take') {
      const got = this.furnaces.takeAll(key, slot)
      if (!got) return true
      const left = inv.add(got.id, got.count)
      if (left > 0) this.furnaces.putBack(key, slot, { id: got.id, count: left })
      if (slot === 'output' && left < got.count) this.payFurnaceXp(p, key)
      return true
    }
    const before = slot === 'output' ? this.furnaces.get(key)?.output?.count ?? 0 : 0
    inv.cursor = this.furnaces.click(key, slot, inv.cursor, op === 'right')
    if (slot === 'output' && (this.furnaces.get(key)?.output?.count ?? 0) < before) this.payFurnaceXp(p, key)
    inv.changed()
    return true
  }
}

/** anvils in every wear state and facing */
export const isAnvil = (id: number) => id >= B.anvil_n && id < B.anvil_n + 12
export const isGrindstone = (id: number) => id >= B.grindstone_n && id < B.grindstone_n + 4
