/**
 * Dropped items in a match: what the generators give, what spills from a full inventory, an arrow that
 * stuck in a block, a ladder that lost its wall. They fall, lie a while and go to the first player who
 * walks over them. The room mirrors them into the room state (WorldRoom), a fixed number at most.
 */
import { EYE_HEIGHT } from './constants.ts'

/** what the sim reads of the world */
export type SimWorld = {
  getBlock(x: number, y: number, z: number): number
  isSolid(x: number, y: number, z: number): boolean
  groundY(x: number, z: number, fromY: number): number
  seed?: number
}

/**
 * x, y, z = the player's eye (camera) position; ry = the yaw they look at (sin ry, cos ry). key: who
 * they are across reconnects; held: the item in their hand; hidden: invisible (a potion).
 */
export type SimPlayer = { id: string; x: number; y: number; z: number; dead: boolean; ry?: number; key?: string; held?: string; hidden?: boolean }

/** what hurt a player (armour enchantments reduce some kinds more) */
export type HurtKind = 'melee' | 'arrow' | 'blast' | 'fire'

/** a single item's wear and enchantments (kept when picked up again) */
export type ItemExtra = { damage?: number; ench?: Record<string, number> }
/** a stack to drop: an id and count, maybe with its extras */
export type ItemDrop = { id: string; count: number } & ItemExtra

export type ItemEntity = {
  id: number
  x: number
  y: number
  z: number
  vy: number
  item: string
  count: number
  bornAt: number
  pickupAt: number
  extra?: ItemExtra
}

export type DropEvents = {
  /** a player walked over items: how many they took (as many as fit) */
  onPickup(playerId: string, item: string, count: number, extra?: ItemExtra): number
  /** an arrow flew from (fx..) to (tx..) in t s (everyone near sees it) */
  onArrow(fx: number, fy: number, fz: number, tx: number, ty: number, tz: number, t?: number): void
}

const GRAVITY = 25
/** an item lies this long (s) */
const ITEM_LIFETIME = 300
/** items on the ground at most (the oldest goes first) */
const MAX_ITEMS = 256
/** arrows in flight at most */
const MAX_SHOTS = 64

export class DropSim {
  constructor(world: SimWorld, events: DropEvents, random: () => number = Math.random) {
    this.world = world
    this.events = events
    this.random = random
  }

  world: SimWorld
  events: DropEvents
  random: () => number
  items = new Map<number, ItemEntity>()
  time = 0
  private nextId = 1
  /** arrows on their way to a block: one lies there once it arrives (unless an Endless Quiver shot it) */
  private shots: { at: number; x: number; y: number; z: number; drop: boolean }[] = []

  tick(dt: number, players: SimPlayer[]) {
    this.time += dt
    this.tickItems(dt, players)
    for (let i = this.shots.length - 1; i >= 0; i--) {
      const s = this.shots[i]
      if (this.time < s.at) continue
      this.shots.splice(i, 1)
      if (s.drop) this.spawnItems(s.x, s.y, s.z, [{ id: 'arrow', count: 1 }], 0.2)
    }
  }

  /** an arrow flies (everyone near sees it); one that hits a block lies there when it arrives */
  shoot(fx: number, fy: number, fz: number, hit: { hit: string; x: number; y: number; z: number; t: number }, keep = false) {
    this.events.onArrow(fx, fy, fz, hit.x, hit.y, hit.z, hit.t)
    if (this.shots.length >= MAX_SHOTS) this.shots.shift()
    this.shots.push({ at: this.time + hit.t, x: hit.x, y: hit.y, z: hit.z, drop: hit.hit === 'block' && !keep })
  }

  /** items at (x, y, z), popping up and scattered a little; picked up after `delay` s */
  spawnItems(x: number, y: number, z: number, stacks: ItemDrop[], delay = 0.5) {
    for (const s of stacks) {
      if (!s || s.count <= 0) continue
      if (this.items.size >= MAX_ITEMS) this.dropOldestItem()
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
      if (s.damage || s.ench) {
        it.extra = {}
        if (s.damage) it.extra.damage = s.damage
        if (s.ench) it.extra.ench = { ...s.ench }
      }
      this.items.set(it.id, it)
    }
  }

  private dropOldestItem() {
    let oldest: ItemEntity | null = null
    for (const it of this.items.values()) if (!oldest || it.bornAt < oldest.bornAt) oldest = it
    if (oldest) this.items.delete(oldest.id)
  }

  private tickItems(dt: number, players: SimPlayer[]) {
    for (const [id, it] of this.items) {
      // (lifetime over, or fallen into the void)
      if (this.time - it.bornAt > ITEM_LIFETIME || it.y < -20) {
        this.items.delete(id)
        continue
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
        if (p.dead) continue
        const dx = p.x - it.x
        const dz = p.z - it.z
        // the player's box grown by a block sideways, and a little downwards (drops that fell into a
        // hole dug beside the player are collected)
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
