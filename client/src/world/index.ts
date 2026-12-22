/**
 * The playable world around the local player (a BedWars match room: always a server's): sends block,
 * inventory, chest and combat actions to the server, shows them at once (prediction), and draws dropped
 * items, arrows, blasts and signs.
 *
 * Multiplayer inventory: the server owns it. Every change is applied here at
 * once (prediction) and sent with a sequence number; the server answers with
 * its inventory and the last number it applied, and any newer predictions
 * are replayed on top. The result always converges to the server's state.
 */
import * as THREE from 'three'
import EntityRenderer from '../mobs'
import VoxelTerrain from '../voxel'
import Control from '../control'
import Network from '../network'
import { removalResult } from '../../../server/src/sim/removal.ts'
import { B, SOLID, isBed } from '../../../server/src/sim/blocks.ts'
import { FOOD } from '../../../server/src/sim/items.ts'
import { ITEM_REGISTRY } from '../../../server/src/sim/content/index.ts'
import { GEN_BEDWARS, GEN_LOBBY } from '../../../server/src/sim/gens.ts'
import { bwBedTeam, bwLayout, bwMayPlace, bwPlaced } from '../../../server/src/sim/bedwars.ts'
import NameTags from '../network/nameTags'
import IslandSigns from './islandSigns'
import LocalEffects from '../effects'
import SignText from '../voxel/signText'
import { packSign, unpackSign } from '../../../server/src/sim/signs.ts'
import Inventory, { applyInvOp, consumeForPlace, eatHeld, wearForAttack, wearForBreak, type InvOp, type Slots } from '../inventory'
import { cleanSlots } from '../../../server/src/sim/chests.ts'
import { SUN_RISES, SUN_SETS } from '../../../server/src/sim/time.ts'

/** midday, the sun high: the hour over the BedWars islands */
export const LOCAL_SKY_TIME = (SUN_RISES + SUN_SETS) / 2

export default class GameWorld {
  constructor(scene: THREE.Scene, camera: THREE.PerspectiveCamera, terrain: VoxelTerrain, control: Control, network: Network) {
    this.camera = camera
    this.terrain = terrain
    this.control = control
    this.network = network
    this.renderer = new EntityRenderer(scene, camera)
    this.scene = scene
    this.renderer.openSky = (x, y, z) => terrain.world.topY(Math.floor(x), Math.floor(z)) < y
    this.signs = new SignText(scene, (x, y, z) => terrain.getBlock(x, y, z), this.renderer.openSky)
    // items picked up (the server says so) pop
    network.onPickup = item => this.pickupSound(item)
    // content phase 9: status effects at work on the local player
    this.effects = new LocalEffects(control.inventory, control.survival, () => this.time, () => control.inWater)
    control.now = () => this.time
    network.onSplash = (fx, fy, fz, tx, ty, tz, t, color) => this.renderer.potion(fx, fy, fz, tx, ty, tz, t, color)

    // server events
    network.onBlock = (x, y, z, id) => terrain.setBlock(x, y, z, id)
    // the world streams per chunk: edits first, then the chunk (see Terrain remote mode)
    terrain.requestEdits = flat => network.requestChunks(flat)
    network.onChunkEdits = buf => terrain.receiveEdits(buf)
    // BedWars: only blocks players put down break (and the other teams' beds); blocks go in the build area.
    // The lobby: nothing breaks, nothing is built
    control.mayBreakAt = (x, y, z, id) => (this.bedwars ? this.bwInPlay && (isBed(id) ? bwBedTeam(x, y, z, terrain.genLayout) !== this.bwTeam : bwPlaced(x, y, z, terrain.genMap, terrain.genLayout)) : !this.lobby)
    control.mayPlaceAt = (x, y, z) => (this.bedwars ? this.bwInPlay && bwMayPlace(x, y, z, terrain.genLayout) : !this.lobby)
    // BedWars: the shop stand opens the shop; a bed is not for sleeping
    control.onUseBlock = (_x, _y, _z, id) => {
      if (!this.bedwars) return false
      if (id === B.lectern) this.onShop?.()
      return id === B.lectern || isBed(id)
    }
    // reconnected (maybe to another room), edits may have changed meanwhile. The same world: the land stays
    // on screen and only what changed comes in (resync); restarting the land here left the player standing
    // in an empty sky for seconds after every drop. Another world: streamed from the start
    network.onReattach = (seed, gen, map, layout) => {
      if (!terrain.active) return
      if (seed === terrain.seed && gen === terrain.genVersion && map === terrain.genMap && layout === terrain.genLayout) terrain.resync()
      else terrain.newWorld(seed, [], true, gen, map, layout)
    }
    network.onHurt = (amount, x, z, kb) => this.hitLocal(amount, x, z, kb)
    // (BedWars' blast orbs and TNT; the pooled flights of the entity renderer)
    network.onFireball = (fx, fy, fz, tx, ty, tz, t, big) => this.renderer.fireball(fx, fy, fz, tx, ty, tz, t, big)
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
    // BedWars: a blow on another player (not a teammate) under the crosshair within reach
    control.onAttack = (raycaster, maxDistance, crit, assist) => this.bedwars && this.bwInPlay && this.attackPlayer(raycaster.ray, maxDistance, crit, assist)
    control.onShoot = (dx, dy, dz, power) => this.shoot(dx, dy, dz, power)
    control.onWear = () => this.invOp({ op: 'wear' })
    control.onBreak = (x, y, z, id) => this.breakBlock(x, y, z, id)
    control.onPlace = (x, y, z, id) => this.placeBlock(x, y, z, id)
    control.onEat = () => this.eat()
    control.onThrow = (dx, dy, dz) => this.throwHeld(dx, dy, dz)
  }

  /** the local player's status effects (ticked by the game loop) */
  effects: LocalEffects

  /** throw the held item along (dx, dy, dz): a blast orb, bridge egg, warp pearl, pop-up tower, splash potion */
  throwHeld(dx: number, dy: number, dz: number) {
    if (ITEM_REGISTRY.get(this.inventory.held?.id ?? '')?.use !== 'throw' || !this.online) return
    this.predict(inv => void inv.take(1), seq => this.network.sendThrow(seq, dx, dy, dz))
  }

  camera: THREE.PerspectiveCamera
  terrain: VoxelTerrain
  control: Control
  network: Network
  renderer: EntityRenderer
  /** the chest the player has open (a team chest): the server's copy */
  chest: { key: string; slots: Slots } | null = null
  // inventory prediction
  private seq = 0
  private pending: { seq: number; apply: (inv: Inventory) => void }[] = []
  /**
   * What an inventory action may reach: the open chest (no crafting table or other work block in BedWars).
   * One object, its chest set before each (re)play: replays read the latest server copy.
   */
  private invContext = { chest: null as Slots | null }

  get online() {
    return this.network.connected
  }

  get inventory() {
    return this.control.inventory
  }

  /** world seconds, smooth from frame to frame (status effects end by it; the weather follows it) */
  get time() {
    return this.online ? this.network.worldTime : 0
  }

  /** the part of the day shown (sun, light, birdsong): always midday over the islands (an event may hold another hour: main.ts) */
  get skyTime() {
    return this.online ? LOCAL_SKY_TIME : 0
  }

  // ------------------------------------------------------------ BedWars

  /** a BedWars match room (server/src/sim/bedwars.ts): islands, beds, a shop */
  get bedwars() {
    return this.online && this.terrain.genVersion === GEN_BEDWARS
  }
  /** the lobby (server/src/sim/lobby.ts): an island with a portal for each match type */
  get lobby() {
    return this.online && this.terrain.genVersion === GEN_LOBBY
  }
  /** BedWars: the player's team (0 none) and whether they play the match now (not waiting, dead or watching); ui/bedwars sets them */
  bwTeam = 0
  bwInPlay = false
  /** BedWars: watching (out of the match, or came in while it ran): unseen by the others (the server's ghosts) and by themselves (no hand) */
  bwWatching = false
  /** BedWars: the shop stand was right-clicked */
  onShop: (() => void) | null = null
  private solidAt = (x: number, y: number, z: number) => SOLID[this.terrain.getBlock(x, y, z)] === 1

  /** BedWars: strike the player under the crosshair (touch: near it); false when there is none or a teammate */
  private attackPlayer(ray: THREE.Ray, maxDistance: number, crit: boolean, assist: boolean) {
    const players = this.network.remotePlayers
    const id = players.pick(ray, maxDistance) ?? (assist ? players.pickNear(ray, maxDistance, this.solidAt) : null)
    if (!id || (this.bwTeam && players.teamOf(id) === this.bwTeam)) return false
    this.predict(inv => wearForAttack(inv), seq => this.network.sendAttackPlayer(seq, id, crit))
    players.struck(id)
    return true
  }

  /** BedWars: the player died (the match takes what they carried; it says when they come back) */
  bwDied() {
    if (!this.online) return
    this.predict(inv => inv.clear(), seq => this.network.sendDead(seq, true))
  }
  /** BedWars: back in the game (on their island, or watching) */
  bwRevived() {
    if (this.online) this.predict(() => {}, seq => this.network.sendDead(seq, false))
  }

  stop() {
    this.signs.clear()
    this.chest = null
    this.renderer.clear()
    this.seq = 0
    this.pending = []
  }

  /** the writing drawn on signs (the room state's: the lobby labels its ways in) */
  signs: SignText
  private signSync = 0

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

  /** the local player was hit from (x, z): damage (after armour), knockback, the sound */
  private hitLocal(amount: number, x: number, z: number, kb = 1) {
    const c = this.control
    // the lift: a push of 2 or more is a blast's (the knockback stick's is 1.9), and throws higher (the fireball jump)
    const lift = 5.5 * Math.min(kb, kb >= 2 ? 2.6 : 1.8)
    // (a blast orb throws without harm too: its thrower's jump)
    if (amount <= 0 && kb !== 1 && !c.survival.dead) {
      c.knockback(x, z, 6 * kb, lift)
      return
    }
    if (amount <= 0 || c.survival.dead) return
    const before = c.survival.health
    c.survival.damage(amount)
    // the survival cooldown may have swallowed it: no knockback then (a stronger push always lands)
    if (c.survival.health < before || kb > 1) {
      if (c.survival.health < before) c.audio.playEffect('hurt')
      c.knockback(x, z, 6 * kb, lift)
    }
  }

  scene: THREE.Scene
  private bwTags: NameTags | null = null
  /**
   * Labels floating in the world, all in one draw call: BedWars' over the generators (their level and
   * clock; the lobby has boards on its portals instead: ui/lobby.ts). Written only when a label changes (once a second at most),
   * nothing per frame. Freed with freeLabels().
   */
  bwLabels() {
    const at: number[] = []
    const cells: number[] = []
    const tags = (this.bwTags ??= new NameTags(this.scene, 4))
    const draw = () => {
      tags.begin()
      for (let i = 0; i < cells.length; i++) if (cells[i] >= 0) tags.add(cells[i], at[i * 3], at[i * 3 + 1], at[i * 3 + 2])
      tags.end()
    }
    return {
      set: (i: number, text: string, color: string, x: number, y: number, z: number) => {
        if (cells[i] === undefined) cells[i] = tags.take(text, color)
        else {
          tags.recolor(cells[i], color)
          tags.rename(cells[i], text)
        }
        at[i * 3] = x
        at[i * 3 + 1] = y
        at[i * 3 + 2] = z
        draw()
      },
      clear: () => {
        for (const c of cells) tags.release(c)
        cells.length = 0
        draw()
      }
    }
  }
  private bwSigns: IslandSigns | null = null
  /** BedWars: the boards over every island's shop and chest for a map of `layout` islands (made again only when it changes) */
  showSigns(layout: number) {
    const l = bwLayout(layout)
    if (this.bwSigns?.layout === l) return
    this.bwSigns?.dispose()
    this.bwSigns = new IslandSigns(this.scene, l)
  }
  /** out of the room: the labels' and the boards' atlases and meshes go */
  freeLabels() {
    this.bwTags?.dispose()
    this.bwTags = null
    this.bwSigns?.dispose()
    this.bwSigns = null
  }

  /** apply now, send with a sequence number, replay until acknowledged */
  private predict(apply: (inv: Inventory) => void, send: (seq: number) => void) {
    const seq = ++this.seq
    apply(this.inventory)
    this.inventory.changed()
    this.pending.push({ seq, apply })
    send(seq)
  }

  /** an item picked up flies into the player and pops */
  private pickupSound(item: string) {
    this.renderer.pickedUp(item)
    this.control.audio.playEffect('pop')
  }

  /** an inventory screen / hotbar action */
  invOp(op: InvOp) {
    if (!this.online) return
    const ctx = this.invContext
    this.predict(
      inv => {
        ctx.chest = this.chest?.slots ?? null
        applyInvOp(inv, op, ctx)
      },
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
   * The player's own action: the blocks it changes skip the terrain's burst delays and upload queue
   * (terrain.urgent), so a placed / broken block shows the next frame.
   */
  private own<T>(f: () => T): T {
    this.terrain.urgent = true
    try {
      return f()
    } finally {
      this.terrain.urgent = false
    }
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
    this.predict(inv => void consumeForPlace(inv, id), seq => this.network.sendPlace(seq, x, y, z, id))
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

  /** eat the held food (or drink the held potion); returns its values (hunger is applied by the caller) */
  eat() {
    const held = this.inventory.held
    if (!held || (!FOOD[held.id] && ITEM_REGISTRY.get(held.id)?.use !== 'drink') || !this.online) return null
    let r: ReturnType<typeof eatHeld> = null
    this.predict(inv => void (r = eatHeld(inv, this.time)), seq => this.network.sendEat(seq))
    return r
  }

  // ------------------------------------------------------------ frame

  update(delta: number) {
    const cam = this.camera.position
    this.signs.update(delta, cam.x, cam.y, cam.z)
    const room = this.network.room
    if (room) this.syncRoomSigns(room.state.signs, delta)
    this.renderer.update(room?.state.items ?? null, delta)
  }
}
