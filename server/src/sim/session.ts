/**
 * A BedWars match's rules (the room runs it, authoritative): breaking and placing blocks, the team
 * chests, players' blows and arrows (armour and enchantments), eating and drinking, throwing, dropped
 * items and the clock. The match itself (teams, beds, generators, shop) is rooms/bedwars.ts.
 */
import { B, BLOCK_DEFS, BLOCK_LIMIT, PLACE_VARIANT, REPLACEABLE, SOLID, ATTACH, SUPPORT, blockDrops, canStand, chestFacingOf, chestPartner, isContainer, isDoubleChest } from './blocks.ts'
import { BALANCE } from './content/data/balance.ts'
import { ITEM_REGISTRY } from './content/index.ts'
import { CRIT, CRIT_CHARGE, afterArmor, armorTotals, armorWear, arrowDamage, bowPower, chargeOf, strengthOf, traceArrow, type ArrowPath, OFFHAND } from './combat.ts'
import { enchLevel, fireproofSet, longshotFactor, meleeBonus, protectionFactor } from './enchant.ts'
import { addEffect, effectLevel, meleeEffectBonus, pruneEffects, resistanceFactor } from './effects.ts'
import { CHEST_SIZE, ChestStore } from './chests.ts'
import { EYE_HEIGHT, HEIGHT } from './constants.ts'
import { DIRS } from './shapes.ts'
import Inventory, { consumeForPlace, eatHeld, wearForAttack, wearForBreak, type ItemStack, type Slots } from './inventory.ts'
import { DropSim, type HurtKind, type SimPlayer, type SimWorld } from './drops.ts'
import { START_TIME } from './time.ts'
import { editKey, parseEditKey } from './voxel.ts'
import { removalResult } from './removal.ts'

/** how far apart two players' eyes may be for a hit (the browser's reach, 3.5 to the body, and slack) */
const PVP_REACH = 5.5
/**
 * Player against player: blows and arrows hit harder (BALANCE.combat.pvpDamage), but no single one does
 * more than PVP_MOST before armour, so nobody falls to one hit from full health (20)
 */
const PVP_DAMAGE = BALANCE.combat.pvpDamage
const PVP_MOST = 19
/** max distance from the player's eye to a block centre they edit (reach + latency) */
const MAX_REACH = 7
/** arrows flying at players at most */
const MAX_PLAYER_SHOTS = 64

/** a weapon's blow (the item's attack; a bare hand or anything else: 1) */
const WEAPON_DAMAGE: Record<string, number> = Object.fromEntries([...ITEM_REGISTRY.values()].filter(i => i.attack !== undefined).map(i => [i.id, i.attack!]))
const weaponDamage = (itemId: string | null | undefined) => (itemId && WEAPON_DAMAGE[itemId]) || 1

export type SessionWorld = SimWorld & {
  setBlock(x: number, y: number, z: number, id: number): void
}

/** an open chest: one or two (double) chests, their slots side by side */
export type ChestView = { keys: string[]; slots: Slots }

export type SessionEvents = {
  /** a block changed (broadcast it) */
  onBlock(x: number, y: number, z: number, id: number): void
  /**
   * a player was hit from (x, z) (after armour); knock: how hard the hit pushes (1 as usual; the
   * knockback stick, a blast orb more)
   */
  onHurt(playerId: string, amount: number, x: number, z: number, blocked?: boolean, tap?: boolean, knock?: number): void
  /** a player's blow or arrow hurt another player (the kill names them) */
  onPvpHit?(attackerId: string, targetId: string): void
  /** a player picked items up (already added to their inventory) */
  onPickup(playerId: string, item: string, count: number): void
  onArrow(fx: number, fy: number, fz: number, tx: number, ty: number, tz: number, t?: number): void
  /** a chest's contents changed (null = the chest is gone) */
  onChest?(key: string, slots: Slots | null): void
  /** a player's effects changed (their inventory goes back to them) */
  onEffects?(playerId: string): void
}

/** finds a player's inventory (per connected player) */
export type InventoryLookup = (playerId: string) => Inventory | null

/** blocks a client may place directly: block items, the blocks other items place, facings */
const PLACEABLE = new Uint8Array(BLOCK_LIMIT)
for (const d of BLOCK_DEFS) if (d && (d.item || PLACE_VARIANT[d.id])) PLACEABLE[d.id] = 1
for (const it of ITEM_REGISTRY.values()) if (it.block !== undefined) PLACEABLE[it.block] = 1

export class GameSession {
  constructor(world: SessionWorld, events: SessionEvents, inventories: InventoryLookup, random: () => number = Math.random) {
    this.world = world
    this.events = events
    this.inventories = inventories
    this.random = random
    this.sim = new DropSim(
      world,
      {
        // items go into the player's inventory as far as there is room
        onPickup: (p, item, n, extra) => {
          const inv = this.inventories(p)
          if (!inv) return 0
          const taken = extra ? n - inv.addStack({ id: item, count: n, ...extra }) : n - inv.add(item, Math.min(n, inv.room(item)))
          if (taken > 0) events.onPickup(p, item, taken)
          return taken
        },
        onArrow: (fx, fy, fz, tx, ty, tz, t) => events.onArrow(fx, fy, fz, tx, ty, tz, t)
      },
      random
    )
    this.chests.onChange = (key, slots) => events.onChest?.(key, slots)
  }

  world: SessionWorld
  events: SessionEvents
  inventories: InventoryLookup
  random: () => number
  /** dropped items and arrows in flight to blocks */
  sim: DropSim
  chests = new ChestStore()
  /** world time in seconds (0 = first sunrise): day and night in the browser */
  time = START_TIME
  /** are these two players on the same team? (then neither blows nor arrows hurt) */
  friendly: (a: string, b: string) => boolean = () => false
  /** a thrown item (blast orb, warp pearl, bridge egg, pop-up tower): the match flies it; true: it flew (used up) */
  thrown: ((p: SimPlayer, item: string, fx: number, fy: number, fz: number, ux: number, uy: number, uz: number) => boolean) | null = null
  /** may this player be hurt by another player now? (the room: in the match, and the spawn guard) */
  canBeHit: (playerId: string) => boolean = () => true
  /** the players of the last tick (where a hit came from, relative to them) */
  private players: SimPlayer[] = []
  /** each player's last swing (world time): the next one charges from there */
  private lastSwing = new Map<string, number>()
  /** each player's last bow shot (world time): a bow cannot be drawn further than the time since */
  private lastShot = new Map<string, number>()
  private effectTimer = 0
  private arrowPath: ArrowPath = { hit: 'none', x: 0, y: 0, z: 0, t: 0, mobId: -1 }
  /** the players an arrow may hit (their boxes go to the trace with ids -2, -3...), reused per shot */
  private arrowTargets: SimPlayer[] = []
  private targetBoxes: { id: number; x: number; y: number; z: number; w: number; h: number }[] = []
  /** arrows flying at players: the blow lands when the arrow arrives (if they are still about there) */
  private playerShots: { at: number; target: string; by: string; damage: number; x: number; z: number; fromX: number; fromZ: number; fire: boolean }[] = []

  tick(dt: number, players: SimPlayer[]) {
    this.time += dt
    this.players = players
    this.sim.tick(dt, players)
    if (this.playerShots.length) this.landPlayerShots()
    // effects that ran out go (once a second)
    this.effectTimer += dt
    if (this.effectTimer >= 1) {
      this.effectTimer = 0
      this.pruneAllEffects()
    }
  }

  private setBlock(x: number, y: number, z: number, id: number) {
    this.world.setBlock(x, y, z, id)
    this.events.onBlock(x, y, z, id)
  }

  private inReach(p: SimPlayer, x: number, y: number, z: number) {
    const dx = p.x - (x + 0.5)
    const dy = p.y - (y + 0.5)
    const dz = p.z - (z + 0.5)
    return !p.dead && dx * dx + dy * dy + dz * dz <= MAX_REACH * MAX_REACH
  }

  // ------------------------------------------------------------ chests

  /** a chest is gone: its contents drop; the other half of a double chest becomes a single chest */
  private dropChest(x: number, y: number, z: number, id: number) {
    const stacks = this.chests.remove(editKey(x, y, z))
    if (stacks.length) this.sim.spawnItems(x + 0.5, y + 0.5, z + 0.5, stacks, 0.5)
    const partner = chestPartner(id, x, z)
    if (partner) {
      const pid = this.world.getBlock(partner[0], y, partner[1])
      if (isDoubleChest(pid) && chestFacingOf(pid) === chestFacingOf(id)) this.setBlock(partner[0], y, partner[1], B.chest_n + chestFacingOf(pid))
    }
  }

  /** the chest at `key` if the player can use it (a chest within reach): both halves of a double chest, left first */
  openChest(p: SimPlayer, key: string): ChestView | null {
    const [x, y, z] = parseEditKey(key)
    if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(z) || !this.inReach(p, x, y, z)) return null
    return this.viewChest(key)
  }

  /** the chest view at `key` (no reach check: for sending updates to viewers), null when no chest is there */
  viewChest(key: string): ChestView | null {
    const [x, y, z] = parseEditKey(key)
    if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(z)) return null
    const id = this.world.getBlock(x, y, z)
    if (!isContainer(id)) return null
    const partner = chestPartner(id, x, z)
    const pid = partner ? this.world.getBlock(partner[0], y, partner[1]) : 0
    if (!partner || !isDoubleChest(pid) || chestFacingOf(pid) !== chestFacingOf(id)) return { keys: [key], slots: this.chests.ensure(key) }
    const other = editKey(partner[0], y, partner[1])
    const keys = id < B.chest_r_n ? [key, other] : [other, key]
    return { keys, slots: [...this.chests.ensure(keys[0]), ...this.chests.ensure(keys[1])] }
  }

  /** after a change to an open chest view: back into each chest, marked for viewers */
  commitChest(view: ChestView) {
    if (view.keys.length === 1) {
      this.chests.touched(view.keys[0])
      return
    }
    view.keys.forEach((key, h) => {
      const slots = this.chests.ensure(key)
      for (let i = 0; i < CHEST_SIZE; i++) slots[i] = view.slots[h * CHEST_SIZE + i] ?? null
      this.chests.touched(key)
    })
  }

  // ------------------------------------------------------------ blocks

  /** what stands on (x, y, z) without its support pops off with its drops (a whole column of such) */
  private popUnsupported(x: number, y: number, z: number) {
    const get = (bx: number, by: number, bz: number) => this.world.getBlock(bx, by, bz)
    for (let k = y; k < HEIGHT; k++) {
      const id = get(x, k, z)
      if (id === B.air || canStand(id, x, k, z, get)) return
      this.setBlock(x, k, z, B.air)
      this.sim.spawnItems(x + 0.5, k + 0.2, z + 0.5, blockDrops(id, null, this.random), 0.25)
    }
  }

  /** ladders (and wall torches) hanging on (x, y, z), and a lantern hanging under it, fall off when it goes */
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

  /** put a block (a bed taken away, a team's unused bed at the start, TNT gone off) the way any change goes out */
  putBlock(x: number, y: number, z: number, id: number) {
    this.setBlock(x, y, z, id)
  }

  /** stacks that did not fit anywhere fall at the player's feet */
  spill(p: SimPlayer, stacks: ItemStack[]) {
    if (stacks.length) this.sim.spawnItems(p.x, p.y - 1.2, p.z, stacks, 1.5)
  }

  /**
   * A player finished mining (x, y, z) with the held item (the match checked it may go). Nothing drops
   * (the match hands the block back); the tool wears. Returns the new block id or -1 if refused.
   */
  breakBlock(p: SimPlayer, x: number, y: number, z: number, inv: Inventory) {
    if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(z) || y < 0 || y >= HEIGHT) return -1
    if (!this.inReach(p, x, y, z)) return -1
    const id = this.world.getBlock(x, y, z)
    const def = BLOCK_DEFS[id]
    if (!def || def.hardness < 0 || id === B.air || def.liquid) return -1
    const result = removalResult(this.world, x, y, z)
    this.setBlock(x, y, z, result)
    wearForBreak(inv, id)
    if (isContainer(id)) this.dropChest(x, y, z, id)
    // what stood on it pops off, and so do ladders on its sides
    this.popUnsupported(x, y + 1, z)
    this.popAttached(x, y, z)
    return result
  }

  /** A player places block `id` from the held stack. Returns true when accepted. */
  placeBlock(p: SimPlayer, x: number, y: number, z: number, id: number, inv: Inventory) {
    if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(z) || y < 0 || y >= HEIGHT) return false
    if (!Number.isInteger(id) || !PLACEABLE[id]) return false
    if (!this.inReach(p, x, y, z)) return false
    if (!REPLACEABLE[this.world.getBlock(x, y, z)]) return false
    if (!canStand(id, x, y, z, (bx, by, bz) => this.world.getBlock(bx, by, bz))) return false
    if (!consumeForPlace(inv, id)) return false
    this.setBlock(x, y, z, id)
    return true
  }

  // ------------------------------------------------------------ fighting

  /** A hit on a player from (x, z): armour takes its share (each piece wears), then Ward and resistance. */
  private defend(playerId: string, amount: number, x: number, z: number, kind: HurtKind = 'melee', knock = 1) {
    if (amount <= 0) return
    const inv = this.inventories(playerId)
    // a full cinderinum set: fire neither hurts nor lights its wearer (and the armour does not wear for it)
    if (kind === 'fire' && inv && fireproofSet(inv.equip)) return
    if (inv) {
      const { points, toughness } = armorTotals(inv.equip)
      if (points > 0) {
        const w = armorWear(amount)
        amount = afterArmor(amount, points, toughness)
        for (let i = 0; i < 4; i++) if (inv.equip[i]) inv.damageEquip(i, w)
      }
      // Ward and the kind's own protection; Toughness; Fire Ward stops fire
      amount *= protectionFactor(inv.equip, kind) * resistanceFactor(inv.effects, this.time)
      if (kind === 'fire') {
        if (effectLevel(inv.effects, 'fire_resistance', this.time)) amount = 0
        else addEffect(inv.effects, 'burning', 0, 4, this.time)
      }
    }
    this.events.onHurt(playerId, amount, x, z, false, false, knock)
  }

  /**
   * A blast orb or TNT bursting near a player hurts them as any blast (armour, Ward and Blastward count)
   * and throws them away from (x, z) (knock: how hard). by: the thrower, named for the kill.
   */
  blastPlayer(playerId: string, amount: number, x: number, z: number, knock: number, by: string | null) {
    const q = this.players.find(o => o.id === playerId)
    if (!q || q.dead || q.hidden || !this.canBeHit(playerId) || (by && by !== playerId && this.friendly(by, playerId))) return
    // (no harm at all: still thrown, as a blast orb jump)
    if (amount <= 0) this.events.onHurt(playerId, 0, x, z, false, false, knock)
    else this.defend(playerId, amount, x, z, 'blast', knock)
    if (by && by !== playerId) this.events.onPvpHit?.(by, playerId)
  }

  /** a player left: forget their swing and shot */
  forget(playerId: string) {
    this.lastSwing.delete(playerId)
    this.lastShot.delete(playerId)
  }

  /**
   * A blow on another player with the held item. It charges up again after each swing (a quick tap is
   * weak); a fully charged hit while falling is critical (crit: the browser saw the player falling).
   */
  attackPlayer(p: SimPlayer, targetId: string, inv: Inventory, crit = false) {
    if (p.dead || targetId === p.id) return 0
    const target = this.players.find(q => q.id === targetId)
    if (!target || target.dead || target.hidden || !this.canBeHit(targetId) || this.friendly(p.id, targetId)) return 0
    // within reach (eye to eye: the client's reach to the body plus slack for the network)
    if ((target.x - p.x) ** 2 + (target.y - p.y) ** 2 + (target.z - p.z) ** 2 > PVP_REACH * PVP_REACH) return 0
    const id = inv.held?.id ?? null
    const charge = chargeOf(this.time - (this.lastSwing.get(p.id) ?? -1e9) + 0.1, id)
    this.lastSwing.set(p.id, this.time)
    const strength = strengthOf(charge)
    const blow = Math.max(0, weaponDamage(id) + meleeBonus(inv.held, false, false) + meleeEffectBonus(inv.effects, this.time)) * strength * (crit && charge >= CRIT_CHARGE ? CRIT : 1)
    const damage = Math.min(PVP_MOST, blow * PVP_DAMAGE)
    if (damage <= 0) return 0
    wearForAttack(inv)
    // Gale (the knockback stick) throws the one hit further
    this.defend(target.id, damage, p.x, p.z, 'melee', 1 + 0.9 * enchLevel(inv.held, 'gale'))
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
    const bow = inv.held
    // Endless Quiver: one arrow carried is enough (it is not used up, and cannot be picked up again)
    const endless = enchLevel(bow, 'endless') > 0
    if (inv.offhand?.id === 'arrow') {
      if (!endless) {
        inv.offhand.count--
        if (inv.offhand.count <= 0) inv.equip[OFFHAND] = null
      }
    } else {
      const at = inv.slots.findIndex(s => s?.id === 'arrow')
      if (at < 0) return false
      if (!endless) inv.take(1, at)
    }
    const kindle = enchLevel(bow, 'kindle') > 0
    inv.damageHeld(1)
    const [ux, uy, uz] = [dx / len, dy / len, dz / len]
    // from just in front of the eye
    const fx = p.x + ux * 0.4
    const fy = p.y - 0.1 + uy * 0.4
    const fz = p.z + uz * 0.4
    const path = traceArrow(fx, fy, fz, ux, uy, uz, power, (x, y, z) => SOLID[this.world.getBlock(x, y, z)] === 1, this.arrowBoxes(p), this.arrowPath)
    const damage = arrowDamage(power, this.random) * longshotFactor(enchLevel(bow, 'longshot'))
    // it flies into another player (the blow lands when it gets there)
    if (path.mobId <= -2) {
      const target = this.arrowTargets[-path.mobId - 2]
      if (this.playerShots.length >= MAX_PLAYER_SHOTS) this.playerShots.shift()
      this.playerShots.push({ at: this.time + path.t, target: target.id, by: p.id, damage: Math.min(PVP_MOST, damage * PVP_DAMAGE), x: target.x, z: target.z, fromX: p.x, fromZ: p.z, fire: kindle })
      this.sim.shoot(fx, fy, fz, { ...path, hit: 'player' }, true)
      return true
    }
    this.sim.shoot(fx, fy, fz, path, endless)
    return true
  }

  /** what a player's arrow may hit: the other players who can be hurt now, each a 0.6 x 1.8 box at their feet */
  private arrowBoxes(shooter: SimPlayer) {
    const boxes = this.targetBoxes
    boxes.length = 0
    this.arrowTargets.length = 0
    for (const q of this.players) {
      if (q.id === shooter.id || q.dead || q.hidden || !this.canBeHit(q.id) || this.friendly(shooter.id, q.id)) continue
      boxes.push({ id: -2 - this.arrowTargets.length, x: q.x, y: q.y - EYE_HEIGHT, z: q.z, w: 0.6, h: 1.8 })
      this.arrowTargets.push(q)
    }
    return boxes
  }

  /** arrows that reached a player: the blow (armour and Ward as for any arrow), a flaming one sets them alight */
  private landPlayerShots() {
    for (let i = this.playerShots.length - 1; i >= 0; i--) {
      const s = this.playerShots[i]
      if (this.time < s.at) continue
      this.playerShots.splice(i, 1)
      const q = this.players.find(o => o.id === s.target)
      // it flew for a while: they must still be about where it was aimed, alive and open to a hit
      if (!q || q.dead || Math.abs(q.x - s.x) > 1.5 || Math.abs(q.z - s.z) > 1.5 || !this.canBeHit(q.id) || this.friendly(s.by, q.id)) continue
      this.defend(q.id, s.damage, s.fromX, s.fromZ, 'arrow')
      if (s.fire) {
        const inv = this.inventories(q.id)
        if (inv && !effectLevel(inv.effects, 'fire_resistance', this.time) && !fireproofSet(inv.equip)) addEffect(inv.effects, 'burning', 0, 5, this.time)
      }
      this.events.onPvpHit?.(s.by, q.id)
    }
  }

  // ------------------------------------------------------------ eating, drinking, throwing

  /** eat or drink the held item; returns its values (the browser applies hunger) or null */
  eat(p: SimPlayer, inv: Inventory) {
    if (p.dead) return null
    return eatHeld(inv, this.time, this.random)
  }

  /** throw the held item along (dx, dy, dz): the match's own (blast orb, bridge egg, warp pearl, pop-up tower) */
  throwItem(p: SimPlayer, dx: number, dy: number, dz: number, inv: Inventory) {
    if (p.dead || !this.thrown || ![dx, dy, dz].every(Number.isFinite)) return false
    const def = ITEM_REGISTRY.get(inv.held?.id ?? '')
    if (def?.use !== 'throw') return false
    const len = Math.hypot(dx, dy, dz)
    if (len < 0.5 || len > 1.5) return false
    const [ux, uy, uz] = [dx / len, dy / len, dz / len]
    if (!this.thrown(p, def.id, p.x + ux * 0.4, p.y - 0.1 + uy * 0.4, p.z + uz * 0.4, ux, uy, uz)) return false
    inv.take(1)
    return true
  }

  /** effects that ran out are taken off (the inventory, which carries them, goes back to its player) */
  private pruneAllEffects() {
    for (const q of this.players) {
      const inv = this.inventories(q.id)
      if (inv && pruneEffects(inv.effects, this.time)) {
        inv.changed()
        this.events.onEffects?.(q.id)
      }
    }
  }
}
