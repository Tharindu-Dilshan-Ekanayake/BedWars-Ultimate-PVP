/**
 * The playable world around the local player (Build Ground: always a server's room): sends block,
 * inventory and chest actions to the server, shows them at once (prediction), and draws carts and
 * dropped items.
 *
 * Multiplayer inventory: the server owns it. Every change is applied here at
 * once (prediction) and sent with a sequence number; the server answers with
 * its inventory and the last number it applied, and any newer predictions
 * are replayed on top. The result always converges to the server's state.
 */
import * as THREE from 'three'
import MobRenderer from '../mobs'
import VoxelTerrain from '../voxel'
import Control from '../control'
import Network from '../network'
import { removalResult } from '../../../server/src/sim/removal.ts'
import { FLAG_BABY, FLAG_SHEARED, FLAG_TAMED, MOB_DEFS } from '../../../server/src/sim/mobs.ts'
import { B, LIGHT_EMIT, SOLID } from '../../../server/src/sim/blocks.ts'
import { FOOD } from '../../../server/src/sim/items.ts'
import { XP_ORB } from '../../../server/src/sim/xp.ts'
import { ITEM_REGISTRY } from '../../../server/src/sim/content/index.ts'
import { editKey } from '../../../server/src/sim/voxel.ts'
import { GEN_GROUND } from '../../../server/src/sim/gens.ts'
import { inGround } from '../../../server/src/sim/ground.ts'
import LocalEffects from '../effects'
import SignText from '../voxel/signText'
import { packSign, unpackSign } from '../../../server/src/sim/signs.ts'
import Inventory, { applyInvOp, consumeForPlace, eatHeld, wearForAttack, wearForBreak, type InvOp, type Slots } from '../inventory'
import { cleanSlots } from '../../../server/src/sim/chests.ts'
import { STRIP, bedPartner, isBed, isBedHead, useAction, bucketUse, POTTED, POT_PLANT } from '../../../server/src/sim/blocks.ts'
import { swapHeld, pickItemFor, HOTBAR_SIZE } from '../inventory'
import { skyTimeOf } from '../../../server/src/sim/skyclock.ts'
import { SUN_RISES, SUN_SETS } from '../../../server/src/sim/time.ts'

/** the local lobby's hour (no room yet): midday, the sun high (main.ts sweeps the sky to the room's hour once it is in) */
export const LOCAL_SKY_TIME = (SUN_RISES + SUN_SETS) / 2

const STATS_EVERY = 5

export default class GameWorld {
  constructor(scene: THREE.Scene, camera: THREE.PerspectiveCamera, terrain: VoxelTerrain, control: Control, network: Network) {
    this.camera = camera
    this.terrain = terrain
    this.control = control
    this.network = network
    this.renderer = new MobRenderer(scene, camera)
    this.renderer.openSky = (x, y, z) => terrain.world.topY(Math.floor(x), Math.floor(z)) < y
    this.renderer.underRock = (x, y, z) => Math.min(1, Math.max(0, (terrain.world.topY(Math.floor(x), Math.floor(z)) - y - 3) / 10))
    // a mob in a cave: the light of the brightest lamp within 4 blocks (torches, lanterns, lava...), less the way to it
    this.renderer.lampAt = (x, y, z) => {
      const fx = Math.floor(x)
      const fy = Math.floor(y)
      const fz = Math.floor(z)
      let best = 0
      for (let dy = -4; dy <= 4; dy++)
        for (let dz = -4; dz <= 4; dz++)
          for (let dx = -4; dx <= 4; dx++) {
            const e = LIGHT_EMIT[terrain.getBlock(fx + dx, fy + dy, fz + dz)]
            if (e) best = Math.max(best, e - Math.abs(dx) - Math.abs(dy) - Math.abs(dz))
          }
      return best
    }
    this.signs = new SignText(scene, (x, y, z) => terrain.getBlock(x, y, z), this.renderer.openSky)
    // items picked up (multiplayer: the server says so) pop
    network.onPickup = item => this.pickupSound(item)
    // content phase 9: status effects at work on the local player
    this.effects = new LocalEffects(control.inventory, control.survival, () => this.time, () => control.inWater)
    control.now = () => this.time
    network.onSplash = (fx, fy, fz, tx, ty, tz, t, color) => this.renderer.potion(fx, fy, fz, tx, ty, tz, t, color)
    network.onInstant = (effect, amount) => this.effects.instant(effect, amount)
    network.onSpell = (k, x, y, z) => this.onSpell?.(k, x, y, z)
    network.onRide = mobId => this.ride(mobId)
    network.onCartOpen = (key, size, slots) => {
      this.chest = { key, slots: cleanSlots(slots, 54) }
      this.onCartOpen?.(size)
    }
    // content phase 11: carts onto rails, riding them
    control.onPlaceCart = (x, y, z) => this.placeCart(x, y, z)
    control.onRidePush = push => this.ridePush(push)
    control.onDismount = () => {
      if (this.riding !== null) this.useMob(String(this.riding), 27, 0, 0)
    }
    this.hurtNetwork = m => Date.now() - m.hurtAt < 300

    // server events
    // (the answer to the player's own use of a block - a door, a lever - shows first: urgent)
    network.onBlock = (x, y, z, id) => terrain.setBlock(x, y, z, id, this.awaited(x, y, z))
    // the world streams per chunk: edits first, then the chunk (see Terrain remote mode)
    terrain.requestEdits = flat => network.requestChunks(flat)
    network.onChunkEdits = buf => terrain.receiveEdits(buf)
    control.mayEdit = (x, z) => this.mayEdit(x, z)
    // reconnected (maybe to another room), edits may have changed meanwhile. The same world: the land stays
    // on screen and only what changed comes in (resync); restarting the land here left the player standing
    // in an empty sky for seconds after every drop. Another world: streamed from the start
    network.onReattach = (seed, gen) => {
      if (!terrain.active) return
      if (seed === terrain.seed && gen === terrain.genVersion) terrain.resync()
      else terrain.newWorld(seed, [], true, gen)
    }
    network.onHurt = (amount, x, z, blocked, tap) => this.hitLocal(amount, x, z, blocked, tap)
    network.onExplosion = (_x, _y, _z, blocks) => {
      for (let i = 0; i < blocks.length; i += 3) terrain.setBlock(blocks[i], blocks[i + 1], blocks[i + 2], B.air)
      control.audio.playSound('stone')
    }
    network.onArrow = (fx, fy, fz, tx, ty, tz, t) => this.renderer.arrow(fx, fy, fz, tx, ty, tz, t)
    this.renderer.onArrowLand = (x, y, z) => {
      const p = this.camera.position
      if ((x - p.x) ** 2 + (y - p.y) ** 2 + (z - p.z) ** 2 < 24 * 24) control.audio.playEffect('thunk')
    }
    network.onAttach = () => {
      this.seq = 0
      this.pending = []
    }
    network.onInvState = (seq, snap, chest) => {
      const inv = this.inventory
      inv.loadSnapshot(snap)
      // the server's copy of the open chest, then our newer actions on top of both
      if (chest && this.chest && chest.key === this.chest.key) {
        if (chest.slots) this.chest.slots = cleanSlots(chest.slots, 54)
        else this.chest = null
      }
      this.pending = this.pending.filter(p => p.seq > seq)
      for (const p of this.pending) p.apply(inv)
      inv.changed()
    }
    // another player changed the chest we have open, or it is gone
    network.onChest = (key, slots) => {
      if (!this.chest || this.chest.key !== key) return
      if (slots) this.chest.slots = cleanSlots(slots, 54)
      else this.chest = null
      this.inventory.changed()
    }
    // attacks: a cart (or another thing of the room's) under the crosshair within reach. Build Ground has no
    // fights between players
    control.onAttack = (raycaster, maxDistance, crit, assist) => {
      // touch: a creature close to the crosshair counts as aimed at (aiming by dragging is hard)
      const id = this.renderer.pick(raycaster, maxDistance) ?? (assist ? this.assistTarget(raycaster.ray, maxDistance) : null)
      if (!id) return false
      this.attack(id, crit)
      const m = this.renderer.smoothed.get(id)
      if (m) {
        // if this blow kills it, it falls over (the snapshot with the hit often never comes)
        m.hurtAt = performance.now()
        this.onHitMob?.(m.x, m.y, m.z, crit)
        if (assist) control.faceToward(m.x, m.y + (MOB_DEFS[m.type as keyof typeof MOB_DEFS]?.height ?? 1.6) * 0.6, m.z)
      }
      return true
    }
    // right-click on a mob: feed, tame, shear, sit
    control.onUseMob = (raycaster, maxDistance) => {
      const id = this.renderer.pick(raycaster, maxDistance)
      if (!id) return false
      const m = this.mobSnapshot(id)
      return !!m && this.useMob(id, m.type, m.flags ?? 0, m.v ?? 0)
    }
    control.onShoot = (dx, dy, dz, power) => this.shoot(dx, dy, dz, power)
    control.onGuard = on => this.guard(on)
    control.onWear = () => this.invOp({ op: 'wear' })
    control.onBucket = (x, y, z) => this.bucket(x, y, z)
    control.onBreak = (x, y, z, id) => this.breakBlock(x, y, z, id)
    control.onPickBlock = id => this.pickBlock(id)
    control.onPlace = (x, y, z, id) => this.placeBlock(x, y, z, id)
    control.onEat = () => this.eat()
    control.onThrow = (dx, dy, dz) => this.throwPotion(dx, dy, dz)
    control.onInstant = (effect, amount) => this.effects.instant(effect, amount)
  }

  /** the local player's status effects (ticked by the game loop) */
  effects: LocalEffects
  /** something to see and hear at (x, y, z): machines (pistons, buttons, launchers), moss, a puff */
  onSpell?: (kind: string, x: number, y: number, z: number) => void
  /** content phase 11: the cart the player rides (null: none); a cart's chest / funnel opened (its size) */
  riding: number | null = null
  onCartOpen?: (size: number) => void
  private pushSent = ''

  /** on a cart or off it: off, the player stands up beside it */
  private ride(mobId: number | null) {
    const was = this.riding
    this.riding = mobId
    if (mobId === null) {
      this.control.riding = null
      if (was !== null) {
        const b = this.control.body
        this.control.teleport(b.x, b.y + 0.7, b.z)
      }
      this.ridePush(null)
    }
  }

  /** the push on the cart one rides (sent when it changes) */
  private ridePush(push: [number, number] | null) {
    if (!this.online) return
    const k = push ? `${push[0].toFixed(1)},${push[1].toFixed(1)}` : ''
    if (k === this.pushSent) return
    this.pushSent = k
    this.network.sendRide(push)
  }

  /** a cart item onto the rail at (x, y, z) */
  placeCart(x: number, y: number, z: number) {
    if (this.online) this.predict(() => {}, seq => this.network.sendCart(seq, x, y, z))
  }

  /** throw the held splash potion along (dx, dy, dz) */
  throwPotion(dx: number, dy: number, dz: number) {
    if (ITEM_REGISTRY.get(this.inventory.held?.id ?? '')?.use !== 'throw' || !this.online) return
    this.predict(inv => void inv.take(1), seq => this.network.sendThrow(seq, dx, dy, dz))
  }

  /** a mob's latest state (the room's copy) */
  private mobSnapshot(id: string): { type: number; flags?: number; v?: number } | null {
    return (this.network.room?.state?.mobs?.get(id) as { type: number; flags?: number; v?: number } | undefined) ?? null
  }

  /** the local player hit a mob standing at (x, y, z) (sparks on a critical hit) */
  onHitMob: ((x: number, y: number, z: number, crit: boolean) => void) | null = null
  camera: THREE.PerspectiveCamera
  terrain: VoxelTerrain
  control: Control
  network: Network
  renderer: MobRenderer
  private statsTimer = 0
  private hurtNetwork: (m: { hurtAt: number }) => boolean
  /** the chest the player has open (both halves of a double chest): the server's copy */
  chest: { key: string; slots: Slots } | null = null
  // inventory prediction
  private seq = 0
  private pending: { seq: number; apply: (inv: Inventory) => void }[] = []

  get online() {
    return this.network.connected
  }

  get inventory() {
    return this.control.inventory
  }

  /** world seconds (day / night), smooth from frame to frame: the sim steps a tenth of a second at a time,
   *  the time not yet stepped (the accumulator) is added, so the sun, the light and the clouds glide */
  get time() {
    return this.online ? this.network.worldTime : this.local ? LOCAL_SKY_TIME : 0
  }

  /** the part of the day shown (sun, moon, light, birdsong): the sky's clock, which runs on its own (skyclock.ts) */
  get skyTime() {
    return this.online ? skyTimeOf(this.network.skyClock, this.network.worldTime) : this.local ? LOCAL_SKY_TIME : 0
  }

  // ------------------------------------------------------------ Build Ground

  /**
   * The local lobby: as the game starts, the Build Ground lobby is made on this device and walked in while
   * a room is joined (the user, 2026-12-16; ui/index.ts openLocalLobby). Nothing is built, broken or used
   * then (the room has the say): the room's lobby takes its place, the land staying (voxel goRemote).
   */
  local = false

  /** a Build Ground world (sim/ground.ts): the lobby, the gate and the one ground the whole room builds on */
  get ground() {
    return (this.online || this.local) && this.terrain.genVersion === GEN_GROUND
  }
  /** may the player build, break or use things at column (x, z)? In Build Ground only on the ground (anyone's), once in the room */
  mayEdit(x: number, z: number) {
    return !this.ground || (this.online && inGround(x, z))
  }

  /**
   * The world's game mode (Build Ground rooms: creative): nothing is used up or wears, broken blocks drop
   * nothing, no damage or hunger. Off again when a world stops.
   */
  setCreative(on: boolean) {
    this.creative = on
    this.inventory.infinite = on
    this.control.survival.setCreative(on)
    if (!on) this.control.setFlying(false)
    document.body.classList.toggle('creative', on)
  }
  creative = false

  /** creative pick block: the block's item selected in the hotbar (into a free slot, else the held one) */
  pickBlock(blockId: number) {
    if (!this.creative) return
    const item = pickItemFor(blockId)
    if (!item) return
    const slots = this.inventory.slots
    let empty = -1
    for (let i = 0; i < HOTBAR_SIZE; i++) {
      if (slots[i]?.id === item) {
        this.invOp({ op: 'select', i })
        return
      }
      if (empty < 0 && !slots[i]) empty = i
    }
    this.invOp({ op: 'creative', id: item, slot: empty >= 0 ? empty : this.inventory.selected })
  }

  stop() {
    if (this.creative) this.setCreative(false)
    this.signs.clear()
    this.chest = null
    this.renderer.clear()
    this.seq = 0
    this.pending = []
  }

  /** the writing drawn on signs */
  signs: SignText
  private signSync = 0

  /** what is written on the sign at (x, y, z) (null: nothing) */
  signLines(x: number, y: number, z: number) {
    return this.signs.get(editKey(x, y, z))
  }

  /** write on the sign at (x, y, z): the server checks it */
  writeSign(x: number, y: number, z: number, lines: string[]) {
    this.network.room?.send('sign', { x, y, z, lines })
  }

  /** the signs in the room state, twice a second (a few strings; nothing when unchanged) */
  private syncRoomSigns(signs: { forEach(cb: (v: string, k: string) => void): void; has(k: string): boolean } | undefined, delta: number) {
    this.signSync += delta
    if (this.signSync < 0.5 || !signs) return
    this.signSync = 0
    signs.forEach((v, k) => {
      const cur = this.signs.get(k)
      if (!cur || packSign(cur) !== v) this.signs.set(k, unpackSign(v))
    })
    for (const k of this.signs.keys()) if (!signs.has(k)) this.signs.set(k, null)
  }

  // ------------------------------------------------------------ actions

  /**
   * Right-click on the mob under the crosshair: only when the held item means something to it (its
   * food, a taming item, shears on a woolly sheep) or it is a tamed wolf (sit / stand). True when used.
   */
  useMob(mobId: string, type: number, flags: number, variant = 0) {
    const def = MOB_DEFS[type as keyof typeof MOB_DEFS]
    const held = this.inventory.held?.id
    if (!def) return false
    // a townsperson without work has nothing to trade: it shakes its head
    if (type === 19 && !(variant & 15)) {
      this.control.audio.playEffect('deny')
      return true
    }
    const relevant =
      (held !== undefined && def.breed.has(held)) ||
      (!!def.tame && held === def.tame.item && !(flags & FLAG_TAMED)) ||
      (held === 'shears' && !!def.shear && !(flags & FLAG_SHEARED) && !(flags & FLAG_BABY)) ||
      (held === 'bucket' && type === 3 && !(flags & FLAG_BABY)) ||
      (type === 5 && !!held?.endsWith('_dye')) ||
      def.ai === 'townsfolk' ||
      (type === 20 && held === 'gilded_apple') ||
      def.ai === 'cart' ||
      !!(flags & FLAG_TAMED)
    if (!relevant || !this.online) return false
    // the server decides (the inventory comes back with its answer)
    this.predict(() => {}, seq => this.network.sendUseMob(seq, Number(mobId)))
    return true
  }

  /** the local player was hit from (x, z): damage (after armour), knockback, the sound; tap: a Creative blow */
  private hitLocal(amount: number, x: number, z: number, blocked: boolean, tap = false) {
    const c = this.control
    if (tap) {
      // pushed back with a cry, red for everyone for a moment (ACT_HURT): no harm
      if (c.survival.tap()) {
        c.audio.playEffect('hurt')
        c.knockback(x, z, 6, 5.5)
      }
      return
    }
    if (blocked) {
      c.audio.playEffect('block')
      c.knockback(x, z, 2.5, 0)
      return
    }
    if (amount <= 0 || c.survival.dead) return
    const before = c.survival.health
    c.survival.damage(amount)
    // the survival cooldown may have swallowed it: no knockback then
    if (c.survival.health < before) {
      c.audio.playEffect('hurt')
      c.knockback(x, z, 6, 5.5)
    }
  }

  /** apply now, send with a sequence number, replay until acknowledged */
  private predict(apply: (inv: Inventory) => void, send: (seq: number) => void) {
    const seq = ++this.seq
    apply(this.inventory)
    this.inventory.changed()
    this.pending.push({ seq, apply })
    send(seq)
  }

  /** an item picked up pops; experience chimes (a little higher or lower each time) */
  private pickupSound(item: string) {
    // the item flies into the player
    this.renderer.pickedUp(item)
    if (item === XP_ORB) this.control.audio.playEffect('xp', (Math.random() - 0.5) * 700)
    else this.control.audio.playEffect('pop')
  }

  /** an inventory screen / hotbar action */
  invOp(op: InvOp) {
    if (!this.online) return
    // replays read the chest at that moment (the latest server copy)
    this.predict(
      inv => applyInvOp(inv, op, { tableNear: true, cutterNear: true, altar: null, anvilNear: true, grindstoneNear: true, smithingNear: true, chest: this.chest?.slots ?? null }),
      seq => this.network.sendInv(seq, op)
    )
    if (op.op === 'close') this.chest = null
  }

  /** open the chest at (x, y, z): false when it is not usable (gone, out of reach, refused) */
  async openChest(x: number, y: number, z: number) {
    const key = `${x},${y},${z}`
    if (!this.online) return false
    const slots = await this.network.openChest(key)
    this.chest = slots ? { key, slots: cleanSlots(slots, 54) } : null
    return !!this.chest
  }

  /**
   * right-click a block: till (hoe), strip (axe), bone meal, pick berries (blocks.ts useAction).
   * False when nothing happens.
   */
  /**
   * The player's own action: the blocks it changes skip the terrain's burst delays and upload queue
   * (terrain.urgent), so a placed / broken block, a door or a bucket of water shows the next frame.
   */
  private own<T>(f: () => T): T {
    this.terrain.urgent = true
    try {
      return f()
    } finally {
      this.terrain.urgent = false
    }
  }

  /** multiplayer: the cell the player last used (the server's answer for it, a door's other half too, is urgent) */
  private awaitCell: [number, number, number] | null = null
  private awaitUntil = 0
  private awaited(x: number, y: number, z: number) {
    const c = this.awaitCell
    if (!c || performance.now() > this.awaitUntil) return false
    return Math.abs(x - c[0]) <= 1 && Math.abs(y - c[1]) <= 1 && Math.abs(z - c[2]) <= 1
  }

  useOn(x: number, y: number, z: number) {
    return this.own(() => this.useOnNow(x, y, z))
  }

  private useOnNow(x: number, y: number, z: number) {
    const held = this.inventory.held
    const id = this.terrain.getBlock(x, y, z)
    const action = useAction(id, held?.id, x, y, z, (bx, by, bz) => this.terrain.getBlock(bx, by, bz))
    if (!action || !this.online) return false
    {
      // till and strip at once (the server decides dry / wet farmland); bone meal and picking wait
      // for the server's result
      if (action === 'till') this.terrain.setBlock(x, y, z, B.farmland)
      if (action === 'strip') this.terrain.setBlock(x, y, z, STRIP[id])
      // a plant into / out of a pot shows at once (composting is up to chance: the server says)
      const potting = action === 'pot' && id === B.flower_pot && held ? POTTED.get(held.id) : undefined
      if (potting) this.terrain.setBlock(x, y, z, potting)
      const unpotting = action === 'pot' ? POT_PLANT[id] : undefined
      if (unpotting) this.terrain.setBlock(x, y, z, B.flower_pot)
      // a door, a lever, picked berries...: the server's answer shows first when it comes
      this.awaitCell = [x, y, z]
      this.awaitUntil = performance.now() + 2000
      this.predict(
        inv => {
          if (action === 'till' || action === 'strip') inv.damageHeld(1)
          else if (action === 'meal' || potting || (action === 'compost' && id !== B.composter_ready)) inv.take(1)
          else if (unpotting) inv.add(unpotting, 1)
        },
        seq => this.network.sendUse(seq, x, y, z)
      )
      return true
    }
  }

  /** a bucket at cell (x, y, z): scoop up water / lava, pour, fill or empty a cauldron (the server checks in multiplayer) */
  bucket(x: number, y: number, z: number) {
    return this.own(() => this.bucketNow(x, y, z))
  }

  private bucketNow(x: number, y: number, z: number) {
    const r = bucketUse(this.inventory.held?.id, this.terrain.getBlock(x, y, z))
    if (!r || !this.online) return false
    this.terrain.setBlock(x, y, z, r.block)
    this.predict(inv => void swapHeld(inv, r.into), seq => this.network.sendBucket(seq, x, y, z))
    return true
  }

  /** the player landed on farmland: it becomes dirt (the server checks) */
  trample(x: number, y: number, z: number) {
    if (this.online) this.network.sendTrample(x, y, z)
  }

  breakBlock(x: number, y: number, z: number, id: number) {
    this.own(() => this.breakNow(x, y, z, id))
  }

  private breakNow(x: number, y: number, z: number, id: number) {
    if (!this.online) return
    // apply at once; the server echoes the final block (or corrects us)
    this.terrain.setBlock(x, y, z, removalResult(this.terrain, x, y, z))
    this.predict(inv => wearForBreak(inv, id), seq => this.network.sendBreak(seq, x, y, z))
  }

  placeBlock(x: number, y: number, z: number, id: number) {
    this.own(() => this.placeNow(x, y, z, id))
  }

  private placeNow(x: number, y: number, z: number, id: number) {
    if (!this.online) return
    this.terrain.setBlock(x, y, z, id)
    if (isBed(id) && !isBedHead(id)) {
      const [hx, hz] = bedPartner(id, x, z)
      this.terrain.setBlock(hx, y, hz, id + (B.bed_head_n - B.bed_foot_n))
    }
    this.predict(inv => void consumeForPlace(inv, id), seq => this.network.sendPlace(seq, x, y, z, id))
  }

  /**
   * touch aim assist: the hostile creature nearest the crosshair (within 25 degrees) and within reach,
   * with nothing solid in between; null when there is none. No allocation.
   */
  private assistTarget(ray: THREE.Ray, reach: number): string | null {
    const o = ray.origin
    const d = ray.direction
    let best: string | null = null
    let bestCos = 0.906
    for (const [id, m] of this.renderer.smoothed) {
      const def = MOB_DEFS[m.type as keyof typeof MOB_DEFS]
      if (!def?.hostile || m.dieAt) continue
      const tx = m.x - o.x
      const ty = m.y + def.height * 0.5 - o.y
      const tz = m.z - o.z
      const dist = Math.hypot(tx, ty, tz)
      if (dist > reach + def.width * 0.5 || dist < 0.01) continue
      const cos = (tx * d.x + ty * d.y + tz * d.z) / dist
      if (cos < bestCos) continue
      // nothing solid between the eye and the creature
      let clear = true
      for (let s = 0.5; s < dist - 0.4 && clear; s += 0.5) {
        const k = s / dist
        if (SOLID[this.terrain.getBlock(Math.floor(o.x + tx * k), Math.floor(o.y + ty * k), Math.floor(o.z + tz * k))]) clear = false
      }
      if (!clear) continue
      bestCos = cos
      best = id
    }
    return best
  }

  attack(mobId: string, crit = false) {
    if (this.online) this.predict(inv => wearForAttack(inv), seq => this.network.sendAttack(seq, Number(mobId), crit))
  }

  /** let go of the bow (the server traces the arrow; the browser predicts the arrow used up) */
  shoot(dx: number, dy: number, dz: number, power: number) {
    if (this.online)
      this.predict(
        inv => {
          const off = inv.offhand
          if (off?.id === 'arrow') {
            off.count--
            if (off.count <= 0) inv.equip[4] = null
          } else {
            const at = inv.slots.findIndex(s => s?.id === 'arrow')
            if (at < 0) return
            inv.take(1, at)
          }
          inv.damageHeld(1)
        },
        seq => this.network.sendShoot(seq, dx, dy, dz, power)
      )
  }

  /** a shield up / down */
  guard(on: boolean) {
    if (this.online) this.network.sendGuard(on)
  }

  /** eat the held food; returns its values (hunger is applied by the caller) */
  eat() {
    const held = this.inventory.held
    if (!held || (!FOOD[held.id] && ITEM_REGISTRY.get(held.id)?.use !== 'drink') || !this.online) return null
    // the prediction gives the instant effects; the server's answer brings the lasting ones
    let r: ReturnType<typeof eatHeld> = null
    this.predict(inv => void (r = eatHeld(inv, this.time)), seq => this.network.sendEat(seq))
    return r
  }


  /** every mob around (the room's), for the minimap */
  forEachMob(cb: (type: number, x: number, z: number) => void) {
    this.network.room?.state.mobs?.forEach((m: { type: number; x: number; z: number }) => cb(m.type, m.x, m.z))
  }

  // ------------------------------------------------------------ frame

  update(delta: number) {
    const cam = this.camera.position
    this.signs.update(delta, cam.x, cam.y, cam.z)
    // riding: the body follows the cart as drawn (smoothed)
    if (this.riding !== null) {
      const s = this.renderer.smoothed.get(String(this.riding))
      if (s) {
        // one seat object, moved each frame (not a new one per frame); a horse's saddle sits higher than a cart's seat
        const seat = (this.control.riding ??= { x: 0, y: 0, z: 0 })
        seat.x = s.x
        seat.y = s.y + (s.type === 33 ? 0.62 : 0)
        seat.z = s.z
      }
    }
    const room = this.network.room
    if (room) {
      // health / hunger live in the browser; the server keeps them
      this.statsTimer += delta
      if (this.statsTimer >= STATS_EVERY && this.control.active) {
        this.statsTimer = 0
        this.network.sendStats(this.control.survival.toJSON())
      }
      this.renderer.hurtRecent = this.hurtNetwork
      this.syncRoomSigns(room.state.signs, delta)
      this.renderer.update(room.state.mobs ?? null, room.state.items ?? null, delta)
      return
    }
    this.renderer.update(null, null, delta)
  }
}
