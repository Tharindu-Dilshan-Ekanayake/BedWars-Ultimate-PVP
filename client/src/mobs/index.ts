/**
 * Draws what is in the match besides the players and the land: dropped items (the generators' piles:
 * itemBillboards.ts, droppedBlocks.ts), arrows in flight, and blast orbs, TNT blasts, bridge eggs and
 * splash potions flying to where they burst. Reads the room state's `items` map (a Colyseus MapSchema).
 * No allocation in the per-frame path.
 */
import ItemBillboards from './itemBillboards'
import DroppedBlocks, { isCubeItem } from './droppedBlocks'
import * as THREE from 'three'
import { getItem } from '../items'
import { Track, type Pose } from '../network/interp'
import { frameNow } from '../utils'

/** a glowing ball picture (fireballs, flying potions): white hot in the middle */
const makeGlowTexture = (inner: string, mid: string, outer: string) => {
  const c = document.createElement('canvas')
  c.width = c.height = 32
  const g = c.getContext('2d')!
  const grad = g.createRadialGradient(16, 16, 1, 16, 16, 15)
  grad.addColorStop(0, inner)
  grad.addColorStop(0.4, mid)
  grad.addColorStop(1, outer)
  g.fillStyle = grad
  g.fillRect(0, 0, 32, 32)
  return new THREE.CanvasTexture(c)
}
type Flight = { s: THREE.Sprite; size: number; fx: number; fy: number; fz: number; tx: number; ty: number; tz: number; t: number; dur: number; arc: number; color: string; big: boolean; potion: boolean }
/** fireballs and potions in flight at once (pooled) */
const MAX_FLIGHTS = 24

export type ItemSnapshot = { x: number; y: number; z: number; item: string; count: number }
type Source<T> = { forEach(cb: (v: T, key: string) => void): void }

/** an item gone within this distance of the eye may have been picked up: it waits for the word (ms) */
const PICK_NEAR2 = 3.2 * 3.2
const PICK_WAIT_MS = 300
/** an item picked up flies into the player (s) */
const PICK_FLY = 0.15
/** pickups remembered (the word can come before the item is gone) */
const PICKS = 8
/** where an item is drawn this frame (reused) */
const drawn: Pose = { x: 0, y: 0, z: 0, ry: 0 }

/** a dropped item, drawn evenly between its snapshots; after it is gone, maybe flying to the player */
type ItemTrack = {
  track: Track
  item: string
  count: number
  x: number
  y: number
  z: number
  seen: number
  /** gone from the snapshots (ms; 0: still there): waiting to hear whether it was picked up */
  goneAt: number
  /** picked up: flying into the player since (ms; 0: not) from where it was */
  flyAt: number
}

/** an arrow: a wooden shaft, a stone head and pale fletching (one mesh, vertex colours; points along +z) */
const arrowGeometry = (() => {
  const parts: [number, number, number, number, number, number, number][] = [
    // w, h, d, x, y, z, colour
    [0.04, 0.04, 0.62, 0, 0, 0, 0x8a6a42],
    [0.08, 0.08, 0.1, 0, 0, 0.33, 0x9a9da3],
    [0.14, 0.012, 0.14, 0, 0, -0.25, 0xe8e2d6],
    [0.012, 0.14, 0.14, 0, 0, -0.25, 0xe8e2d6]
  ]
  const pos: number[] = []
  const nor: number[] = []
  const col: number[] = []
  const idx: number[] = []
  const c = new THREE.Color()
  for (const [w, h, d, x, y, z, hex] of parts) {
    const g = new THREE.BoxGeometry(w, h, d).toNonIndexed()
    g.translate(x, y, z)
    c.setHex(hex)
    const base = pos.length / 3
    const p = g.getAttribute('position')
    const n = g.getAttribute('normal')
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i))
      nor.push(n.getX(i), n.getY(i), n.getZ(i))
      col.push(c.r, c.g, c.b)
      idx.push(base + i)
    }
    g.dispose()
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  geo.setIndex(idx)
  return geo
})()
const arrowMaterial = new THREE.MeshLambertMaterial({ vertexColors: true })
const ARROWS = 12
/** gravity a player's arrow arcs with (combat.ts ARROW_GRAVITY) */
const ARROW_ARC_G = 20
// scratch
const arrowDir = new THREE.Vector3()
const arrowAim = new THREE.Vector3()

export default class EntityRenderer {
  constructor(scene: THREE.Scene, camera: THREE.Camera) {
    this.scene = scene
    this.camera = camera
    this.itemDraw = new ItemBillboards(scene)
    this.blockDraw = new DroppedBlocks(scene)
    for (let i = 0; i < ARROWS; i++) {
      const a = new THREE.Mesh(arrowGeometry, arrowMaterial)
      a.visible = false
      // pooled: its matrix is worked out only while it flies (matrixAutoUpdate follows visible)
      a.matrixAutoUpdate = false
      scene.add(a)
      this.arrows.push({ mesh: a, from: new THREE.Vector3(), to: new THREE.Vector3(), t: 1, dur: 0.45, arc: 0 })
    }
  }

  scene: THREE.Scene
  /** dropped items by id */
  private itemTracks = new Map<string, ItemTrack>()
  /** the last pickups (ring): the item and when (ms) */
  private picks = Array.from({ length: PICKS }, () => ({ item: '', at: 0 }))
  private pickHead = 0
  frame = 0
  now = 0

  /** the view (items far from it are not drawn) */
  camera: THREE.Camera
  // dropped items: one instanced mesh (itemBillboards.ts)
  private itemDraw!: ItemBillboards
  // dropped blocks as little spinning cubes, and every dropped item's shadow (droppedBlocks.ts)
  private blockDraw!: DroppedBlocks
  /** open sky over a place (world/index.ts sets it: the terrain's height cache); lights dropped blocks */
  openSky: (x: number, y: number, z: number) => boolean = () => true
  // content phase 9: blast orbs and splash potions in flight
  private flights: Flight[] = []
  private flightPool: THREE.Sprite[] = []
  private fireMaterial: THREE.SpriteMaterial | null = null
  private potionMaterials = new Map<string, THREE.SpriteMaterial>()
  /** a fireball in flight is at (x, y, z) (every other frame: its embers) */
  onEmber: ((x: number, y: number, z: number) => void) | null = null
  /** something burst at (x, y, z): a fireball (orange), a splash (its colour) */
  onBurst: ((x: number, y: number, z: number, color: string, big: boolean, potion: boolean) => void) | null = null

  private flight(fx: number, fy: number, fz: number, tx: number, ty: number, tz: number, t: number, mat: THREE.SpriteMaterial, scale: number, arc: number, color: string, big: boolean, potion: boolean) {
    let s = this.flightPool.pop()
    if (!s) {
      if (this.flights.length >= MAX_FLIGHTS) return
      s = new THREE.Sprite(mat)
      this.scene.add(s)
    }
    s.material = mat
    s.scale.setScalar(scale)
    s.position.set(fx, fy, fz)
    s.visible = s.matrixAutoUpdate = true
    this.flights.push({ s, size: scale, fx, fy, fz, tx, ty, tz, t: 0, dur: Math.max(0.05, t), arc, color, big, potion })
  }

  /** a fireball flies (every blast orb and TNT blast; big: a blast's) */
  fireball(fx: number, fy: number, fz: number, tx: number, ty: number, tz: number, t: number, big: boolean) {
    this.flight(fx, fy, fz, tx, ty, tz, t, this.fireGlow(), big ? 1.4 : 0.55, 0, '#ff8a1e', big, false)
  }
  private fireGlow() {
    return (this.fireMaterial ??= new THREE.SpriteMaterial({ map: makeGlowTexture('rgba(255,255,220,1)', 'rgba(255,150,30,0.95)', 'rgba(200,40,0,0)'), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }))
  }
  /**
   * What the first blast would otherwise compile and upload in play (main.ts warms it while loading): a
   * sprite with the fireball's material, never drawn itself.
   */
  warmKit(): THREE.Object3D[] {
    return [new THREE.Sprite(this.fireGlow())]
  }

  /** a splash flies in an arc and bursts (a bridge egg, a pop-up tower, a splash potion: its colour) */
  potion(fx: number, fy: number, fz: number, tx: number, ty: number, tz: number, t: number, color: string) {
    let mat = this.potionMaterials.get(color)
    if (!mat) {
      mat = new THREE.SpriteMaterial({ map: makeGlowTexture('rgba(255,255,255,1)', color, 'rgba(0,0,0,0)'), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })
      this.potionMaterials.set(color, mat)
    }
    this.flight(fx, fy, fz, tx, ty, tz, t, mat, 0.32, Math.min(3, t * 6), color, false, true)
  }

  arrows: { mesh: THREE.Mesh; from: THREE.Vector3; to: THREE.Vector3; t: number; dur: number; arc: number }[] = []
  /** a player's arrow came down at (x, y, z) (a sound) */
  onArrowLand: ((x: number, y: number, z: number) => void) | null = null

  update(items: Source<ItemSnapshot> | null, delta: number) {
    this.frame++
    this.now = frameNow()

    this.itemDraw.begin(this.camera)
    this.blockDraw.begin()
    items?.forEach(this.updateItem)
    if (this.itemTracks.size > 0) {
      this.itemTracks.forEach(this.sweepItem)
    }
    this.itemDraw.end()
    this.blockDraw.end()

    for (let i = this.flights.length - 1; i >= 0; i--) {
      const f = this.flights[i]
      f.t = Math.min(1, f.t + delta / f.dur)
      f.s.position.set(f.fx + (f.tx - f.fx) * f.t, f.fy + (f.ty - f.fy) * f.t + f.arc * f.t * (1 - f.t), f.fz + (f.tz - f.fz) * f.t)
      if (!f.potion) {
        // a fireball flickers and leaves embers behind
        f.s.scale.setScalar(f.size * (0.82 + Math.random() * 0.36))
        if ((this.frame & 1) === 0) this.onEmber?.(f.s.position.x, f.s.position.y, f.s.position.z)
      }
      if (f.t >= 1) {
        f.s.visible = f.s.matrixAutoUpdate = false
        this.flightPool.push(f.s)
        this.flights.splice(i, 1)
        this.onBurst?.(f.tx, f.ty, f.tz, f.color, f.big, f.potion)
      }
    }

    for (const a of this.arrows) {
      if (a.t >= 1) continue
      a.t = Math.min(1, a.t + delta / a.dur)
      a.mesh.position.lerpVectors(a.from, a.to, a.t)
      if (a.arc > 0) {
        // the straight line plus the parabola's lift; the arrow points along its path
        a.mesh.position.y += a.arc * a.t * (1 - a.t)
        arrowDir.subVectors(a.to, a.from)
        arrowDir.y += a.arc * (1 - 2 * a.t)
        a.mesh.lookAt(arrowAim.copy(a.mesh.position).add(arrowDir))
      }
      if (a.t >= 1) {
        a.mesh.visible = a.mesh.matrixAutoUpdate = false
        if (a.arc > 0) this.onArrowLand?.(a.to.x, a.to.y, a.to.z)
      }
    }
  }

  private sweepItem = (it: ItemTrack, id: string) => {
    if (it.seen !== this.frame && !this.itemGone(it)) this.itemTracks.delete(id)
  }

  private updateItem = (it: ItemSnapshot, id: string) => {
    let s = this.itemTracks.get(id)
    if (!s) {
      s = { track: new Track(this.now, it.x, it.y, it.z, 0), item: it.item, count: it.count, x: it.x, y: it.y, z: it.z, seen: 0, goneAt: 0, flyAt: 0 }
      this.itemTracks.set(id, s)
    }
    s.seen = this.frame
    s.goneAt = 0
    s.flyAt = 0
    s.item = it.item
    s.count = it.count
    // the simulation moves items 10 times a second (falling, sliding): drawn evenly between
    if (s.track.changed(it.x, it.y, it.z, 0)) s.track.push(this.now, it.x, it.y, it.z, 0)
    s.track.sample(this.now, drawn)
    s.x = drawn.x
    s.y = drawn.y
    s.z = drawn.z
    this.drawItem(s.item, s.count, s.x, s.y, s.z, 1)
  }

  /** bob like Java's dropped items */
  private drawItem(item: string, count: number, x: number, y: number, z: number, size: number) {
    const def = getItem(item)
    if (!def) return
    const bob = Math.sin(this.now / 400 + x) * 0.06
    // on the ground (not flying to a player): a soft shadow under it
    if (size === 1) this.blockDraw.addShadow(x, y, z, 0.46, 0.55 - bob)
    if (isCubeItem(def.block, item)) {
      // a block: a little cube of it, turning slowly (each its own way), lit by the sky or a dimmer cover
      const sky = this.openSky(x, y + 0.2, z)
      this.blockDraw.add(def.block!, x, y + 0.2 + bob, z, 0.25 * size, this.now / 1000 + x * 1.7 + z * 0.9, count, sky ? 1 : 0.15, sky ? 0 : 0.55)
      return
    }
    this.itemDraw.addItem(item, def.icon, x, y + 0.25 + bob, z, 0.35 * size)
  }

  /**
   * An item no longer in the snapshots: picked up near the player (it flies in), else just gone. The
   * word of a pickup can come a little before or after the item goes. Returns whether to keep it.
   */
  private itemGone(s: ItemTrack) {
    const cam = this.camera.position
    if (!s.goneAt) {
      if ((s.x - cam.x) ** 2 + (s.y - cam.y) ** 2 + (s.z - cam.z) ** 2 > PICK_NEAR2) return false
      s.goneAt = this.now
      if (this.takePick(s.item)) s.flyAt = this.now
    }
    if (!s.flyAt) {
      if (this.now - s.goneAt > PICK_WAIT_MS) return false
      // waiting for the word: it stays where it was
      this.drawItem(s.item, s.count, s.x, s.y, s.z, 1)
      return true
    }
    const t = (this.now - s.flyAt) / 1000 / PICK_FLY
    if (t >= 1) return false
    // into the player, quicker towards the end; from where it was (s.x...) to just below the eye
    const e = t * t
    this.drawItem(s.item, s.count, s.x + (cam.x - s.x) * e, s.y + (cam.y - 0.9 - s.y) * e, s.z + (cam.z - s.z) * e, 1 - t * 0.4)
    return true
  }

  /** the local player picked up `item` (the server says so) */
  pickedUp(item: string) {
    // an item of that kind already gone near the player and waiting: it flies in now
    for (const s of this.itemTracks.values()) {
      if (s.goneAt && !s.flyAt && s.item === item) {
        s.flyAt = this.now || performance.now()
        return
      }
    }
    const p = this.picks[this.pickHead]
    p.item = item
    p.at = performance.now()
    this.pickHead = (this.pickHead + 1) % PICKS
  }

  /** a pickup of `item` heard in the last moment (used up) */
  private takePick(item: string) {
    for (const p of this.picks) {
      if (p.item === item && this.now - p.at < PICK_WAIT_MS) {
        p.item = ''
        return true
      }
    }
    return false
  }

  /** an arrow flies from -> to; t = flight seconds (a player's arrow: it arcs under gravity) */
  arrow(fx: number, fy: number, fz: number, tx: number, ty: number, tz: number, t?: number) {
    const a = this.arrows.find(a => a.t >= 1) ?? this.arrows[0]
    a.from.set(fx, fy, fz)
    a.to.set(tx, ty, tz)
    a.t = 0
    a.dur = t !== undefined && t > 0.02 ? t : 0.45
    a.arc = t !== undefined ? 0.5 * ARROW_ARC_G * a.dur * a.dur : 0
    a.mesh.visible = a.mesh.matrixAutoUpdate = true
    a.mesh.position.copy(a.from)
    a.mesh.lookAt(a.to)
  }

  clear() {
    this.itemTracks.clear()
    this.itemDraw.clear()
    this.blockDraw.clear()
    for (const a of this.arrows) {
      a.t = 1
      a.mesh.visible = a.mesh.matrixAutoUpdate = false
    }
  }
}
