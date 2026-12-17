/**
 * Draws mobs (one InstancedMesh per model: a mob type or a variant such as a shorn sheep), dropped
 * items (sprites) and arrows. Reads any `forEach`-able map of snapshots: the Colyseus MapSchema in
 * multiplayer or the local sim's Map in single player. Legs swing with each mob's speed (vertex
 * shader, models.ts), babies are half size, gloops squash and stretch as they hop; mobs in love show
 * hearts, and now and then a mob makes its sound (hooks: the world plays them).
 * No allocation in the per-frame path.
 */
import ItemBillboards from './itemBillboards'
import DroppedBlocks, { isCubeItem } from './droppedBlocks'
import * as THREE from 'three'
import { buildMobModel, MOB_MODELS, modelKey } from './models'
import { getItem } from '../items'
import { FLAG_BABY, FLAG_CURING, FLAG_LOVE, FLAG_SITTING, MOB_DEFS, VARIANT_GRAZE, mobFlags, mobVariant, type Mob } from '../../../server/src/sim/mobs.ts'
import { XP_ORB } from '../../../server/src/sim/xp.ts'
import { Track, type Pose } from '../network/interp'
import { frameNow, uploadFirst } from '../utils'
import { quality } from '../bloxity/quality'
import NameTags from '../network/nameTags'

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
type Flight = { s: THREE.Sprite; fx: number; fy: number; fz: number; tx: number; ty: number; tz: number; t: number; dur: number; arc: number; color: string; big: boolean; potion: boolean }
/** fireballs and potions in flight at once (pooled) */
const MAX_FLIGHTS = 24

/** an experience orb's picture: a soft glowing ball (drawn once; the material's colour pulses) */
const makeOrbTexture = () => {
  const c = document.createElement('canvas')
  c.width = c.height = 32
  const g = c.getContext('2d')!
  const grad = g.createRadialGradient(16, 16, 1, 16, 16, 15)
  grad.addColorStop(0, 'rgba(255,255,230,1)')
  grad.addColorStop(0.3, 'rgba(210,255,120,0.95)')
  grad.addColorStop(0.65, 'rgba(110,220,40,0.45)')
  grad.addColorStop(1, 'rgba(60,160,20,0)')
  g.fillStyle = grad
  g.fillRect(0, 0, 32, 32)
  const tex = new THREE.CanvasTexture(c)
  return tex
}

export type MobSnapshot = {
  type: number
  x: number
  y: number
  z: number
  ry: number
  health: number
  fuse: number
  hurtAt: number
  burning?: boolean
  /** baby, tamed, sitting, sheared, in love, angry (sim/mobs.ts FLAG_*) */
  flags?: number
  /** townsfolk: profession + 1 (low 4 bits), level - 1 (sim/mobs.ts mobVariant) */
  v?: number
}
/** what a mob sound is for */
export type MobSound = 'idle' | 'hurt' | 'fuse'
export type ItemSnapshot = { x: number; y: number; z: number; item: string; count: number }
type Source<T> = { forEach(cb: (v: T, key: string | number) => void): void }

const MAX_PER_TYPE = 24
/** a mob that dies tips over on its side (TIP_TIME s), lies there, then goes up in a puff at DIE_TIME */
const TIP_TIME = 0.4
const DIE_TIME = 0.8
/**
 * A mob gone from the snapshots counts as killed when it was hurt this recently (ms; the local player's
 * own blows count at once) or was burning. Not a boomer that blew up, a cured or departing townsperson,
 * one out of range or despawned: those simply go.
 */
const DIED_HURT_MS = 1500
/** an item gone within this distance of the eye may have been picked up: it waits for the word (ms) */
const PICK_NEAR2 = 3.2 * 3.2
const PICK_WAIT_MS = 300
/** an item picked up flies into the player (s) */
const PICK_FLY = 0.15
/** pickups remembered (the word can come before the item is gone) */
const PICKS = 8
const dummy = new THREE.Object3D()
/** where a mob is drawn this frame (reused) */
const drawn: Pose = { x: 0, y: 0, z: 0, ry: 0 }
/** text ids of number keys (the single player sim's): made once each, not every frame for every mob */
const idTexts = new Map<number, string>()
const idText = (key: string | number) => {
  if (typeof key === 'string') return key
  let s = idTexts.get(key)
  if (s === undefined) {
    if (idTexts.size > 8192) idTexts.clear()
    s = String(key)
    idTexts.set(key, s)
  }
  return s
}
const white = new THREE.Color(1, 1, 1)
const red = new THREE.Color(1, 0.3, 0.3)
const flash = new THREE.Color(2, 2, 2)
const fire = new THREE.Color(1.6, 0.8, 0.3)
/** a mob's colour times its light (no new colour per frame) */
const litColor = new THREE.Color()
/** a mob deep under rock with no lamp near looks this bright (of full light; a cave is dark, the mob just seen), day or night */
const CAVE_LIT = 0.2
/** near a lamp in a cave it can look brighter than the entity lights alone (a torch at night), up to this */
const LAMP_LIT_MAX = 1.5
/** block light 0-15 to the share of full light (the terrain's curve, voxel/material.ts) */
const lampShare = (level: number) => {
  const l = Math.min(1, level / 15)
  return (l / (4 - 3 * l)) * 0.45 + l * 0.55
}

type Smoothed = {
  /** the snapshots it moved through: drawn a little in the past, evenly between two (network/interp.ts) */
  track: Track
  x: number
  y: number
  z: number
  ry: number
  seen: number
  type: number
  /** walking: stride phase, smoothed speed (blocks / s), vertical speed (hops) */
  phase: number
  speed: number
  vy: number
  /** seconds to its next sound / hearts; was it hurt / fusing last frame */
  soundT: number
  heartT: number
  hurt: boolean
  fusing: boolean
  /** the last time it was seen hurt (ms), burning; its model, skin column and size (to draw it dying) */
  hurtAt: number
  burning: boolean
  mk: string
  col: number
  k: number
  /** when it died (ms; 0: alive) */
  dieAt: number
  /** its light (1: the entity lights as they are; under rock: CAVE_LIT, more near a lamp), eased; where it heads; seconds to the next check */
  lit: number
  litTo: number
  litT: number
  /** a grazing sheep's head: 0 up .. 1 down (eased) */
  head: number
}

/** a dropped item or experience orb, drawn evenly between its snapshots; after it is gone, maybe flying to the player */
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
/** the trader (the peddler; One Block's Skyfarer): "Trader" over his head; at most this many tagged */
const TRADER = 26
const TRADER_TAGS = 4
const ARROWS = 12
/** gravity a player's arrow arcs with (combat.ts ARROW_GRAVITY) */
const ARROW_ARC_G = 20
// scratch
const arrowDir = new THREE.Vector3()
const arrowAim = new THREE.Vector3()

export default class MobRenderer {
  constructor(scene: THREE.Scene, camera: THREE.Camera) {
    this.scene = scene
    this.camera = camera
    this.itemDraw = new ItemBillboards(scene, makeOrbTexture())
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

  /**
   * A model's instanced mesh, built the first time one of its mobs is seen (painting every skin at
   * boot cost a second on a phone before the title showed); `warmModels` builds the rest when idle.
   */
  private model(key: string): THREE.InstancedMesh | null {
    const known = this.meshes[key]
    if (known) return known
    if (!(key in MOB_MODELS)) return null
    {
      const scene = this.scene
      const { geometry, material } = buildMobModel(key)
      // stride phase and amplitude per instance (the walk in the vertex shader)
      // (and the skin cell: townsfolk professions, sheep's wool; and a grazing sheep's bowed head)
      const walk = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PER_TYPE * 4), 4)
      walk.setUsage(THREE.DynamicDrawUsage)
      geometry.setAttribute('aWalk', walk)
      const mesh = new THREE.InstancedMesh(geometry, material, MAX_PER_TYPE)
      mesh.count = 0
      mesh.frustumCulled = false
      // instances carry their own matrices: the mesh stays at the origin (no matrix work per frame)
      mesh.matrixAutoUpdate = false
      mesh.userData.key = key
      // instance colours (hurt tint / boomer flash)
      for (let i = 0; i < MAX_PER_TYPE; i++) mesh.setColorAt(i, white)
      scene.add(mesh)
      this.meshes[key] = mesh
      this.walks[key] = walk
      this.ids[key] = new Array(MAX_PER_TYPE).fill('')
      this.counts[key] = 0
      this.modelKeys.push(key)
      return mesh
    }
  }

  /**
   * Build the models not seen yet, one per idle moment while `may()` allows (menus, not play: one
   * model takes longer than a frame on a slow phone), so a new creature first shows without a stall.
   */
  /**
   * Build every model not built yet, now (entering a world: a moment that waits anyway). Usually the
   * title's idle moments built them all already; a player who starts at once would otherwise meet
   * each new creature with a stall mid-walk (a sheep's 16 coats took 18 ms, all of them 150 ms).
   */
  buildAll() {
    for (const k of Object.keys(MOB_MODELS)) if (!this.meshes[k]) this.model(k)
  }

  /**
   * The same, in slices of a frame's worth (24 ms) with the browser given its turn between them: the
   * terrain worker's chunks come in meanwhile (one long task held them all back on a slow phone, and
   * the player stood waiting a second longer than the land took). A creature seen before its turn
   * gets its model then, as ever.
   */
  buildAllSoon() {
    const keys = Object.keys(MOB_MODELS).filter(k => !this.meshes[k])
    const step = () => {
      const t = performance.now()
      while (keys.length && performance.now() - t < 24) {
        const k = keys.shift()!
        if (!this.meshes[k]) this.model(k)
      }
      if (keys.length) setTimeout(step, 0)
    }
    step()
  }

  warmModels(may: (idle?: IdleDeadline) => boolean = () => true) {
    const keys = Object.keys(MOB_MODELS).filter(k => !this.meshes[k])
    const idle = (cb: (d?: IdleDeadline) => void) => ('requestIdleCallback' in window ? requestIdleCallback(cb, { timeout: 3000 }) : setTimeout(cb, 100))
    const step = (d?: IdleDeadline) => {
      if (!may(d)) {
        setTimeout(() => idle(step), 2000)
        return
      }
      const k = keys.shift()
      if (k === undefined) return
      this.model(k)
      idle(step)
    }
    idle(step)
  }

  scene: THREE.Scene
  meshes: Record<string, THREE.InstancedMesh> = {}
  walks: Record<string, THREE.InstancedBufferAttribute> = {}
  /** mob id per instance slot, for attack raycasts */
  ids: Record<string, string[]> = {}
  counts: Record<string, number> = {}
  /** the models built so far (an array to walk each frame: for...in over ~50 keys twice a frame cost
   *  ~0.4 ms on a slow phone) */
  private readonly modelKeys: string[] = []
  /** a mob in love: hearts rise from (x, y, z) */
  onHearts: ((x: number, y: number, z: number) => void) | null = null
  /** a mob makes its sound at (x, y, z) */
  onSound: ((type: number, kind: MobSound, x: number, y: number, z: number) => void) | null = null
  private dt = 0
  smoothed = new Map<string, Smoothed>()
  /** dropped items by id */
  private itemTracks = new Map<string, ItemTrack>()
  /** the last pickups (ring): the item and when (ms) */
  private picks = Array.from({ length: PICKS }, () => ({ item: '', at: 0 }))
  private pickHead = 0
  /** how much of the way to its heading a mob turns this frame */
  private turnA = 0
  /** a mob died at (x, y, z): a puff */
  onPoof: ((x: number, y: number, z: number) => void) | null = null
  /** "Trader" in gold over the traders in view (nameTags.ts: one draw call), made when the first is seen */
  private traderTags: NameTags | null = null
  private traderCell = -1
  /** this frame's traders: where their tags go (x, y, z) */
  private traderAt = new Float32Array(TRADER_TAGS * 3)
  private traders = 0
  frame = 0
  now = 0
  /** squared distance (blocks) past which mobs are not drawn this frame: the view's fog hides them */
  private farSq = 0
  /** tells whether a mob was hit within the last 0.3 s (differs per source) */
  hurtRecent: (m: MobSnapshot) => boolean = () => false

  /** the view (items far from it are not drawn) */
  camera: THREE.Camera
  // dropped items and experience orbs: two instanced meshes (itemBillboards.ts)
  private itemDraw!: ItemBillboards
  // dropped blocks as little spinning cubes, and every dropped item's shadow (droppedBlocks.ts)
  private blockDraw!: DroppedBlocks
  /** open sky over a place (world/index.ts sets it: the terrain's height cache); lights dropped blocks */
  openSky: (x: number, y: number, z: number) => boolean = () => true
  /** how strong the entity lights are now (ambient + sun intensity; main.ts sets it after the sky): a cave mob's light is divided by it */
  entityLight = 1.5
  /** how deep under rock a place is: 0 (open, under a tree or a roof) .. 1 (10+ blocks under the land's top; world/index.ts sets it) */
  underRock: (x: number, y: number, z: number) => number = () => 0
  /** the strongest block light reaching a place from lamps near it (0-15; world/index.ts sets it) */
  lampAt: (x: number, y: number, z: number) => number = () => 0
  // content phase 9: fireballs and splash potions in flight
  private flights: Flight[] = []
  private flightPool: THREE.Sprite[] = []
  private fireMaterial: THREE.SpriteMaterial | null = null
  private potionMaterials = new Map<string, THREE.SpriteMaterial>()
  /** something burst at (x, y, z): a fireball (orange), a splash potion (its colour) */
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
    this.flights.push({ s, fx, fy, fz, tx, ty, tz, t: 0, dur: Math.max(0.05, t), arc, color, big, potion })
  }

  /** "Trader" over each trader in view this frame (the tags' mesh made the first time one is seen) */
  private tagTraders() {
    if (!this.traderTags) {
      this.traderTags = new NameTags(this.scene, 1)
      this.traderCell = this.traderTags.take('Trader', '#ffd84a')
    }
    const tags = this.traderTags
    tags.begin()
    for (let i = 0; i < this.traders; i++) tags.add(this.traderCell, this.traderAt[i * 3], this.traderAt[i * 3 + 1], this.traderAt[i * 3 + 2])
    tags.end()
  }

  /** a fireball flies (a cinderwisp's; big: a wailer's) */
  fireball(fx: number, fy: number, fz: number, tx: number, ty: number, tz: number, t: number, big: boolean) {
    this.fireMaterial ??= new THREE.SpriteMaterial({ map: makeGlowTexture('rgba(255,255,220,1)', 'rgba(255,150,30,0.95)', 'rgba(200,40,0,0)'), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })
    this.flight(fx, fy, fz, tx, ty, tz, t, this.fireMaterial, big ? 1.4 : 0.55, 0, '#ff8a1e', big, false)
  }

  /** Star Fall: a bright shard streaks down from the sky to (tx, ty, tz) over t seconds */
  star(tx: number, ty: number, tz: number, t: number) {
    this.starMaterial ??= new THREE.SpriteMaterial({ map: makeGlowTexture('rgba(255,255,255,1)', 'rgba(170,220,255,0.95)', 'rgba(60,120,255,0)'), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })
    this.flight(tx + 70, ty + 110, tz - 50, tx + 0.5, ty + 0.5, tz + 0.5, t, this.starMaterial, 2.2, 0, '#bfe8ff', true, false)
  }
  private starMaterial: THREE.SpriteMaterial | null = null

  /** a splash potion flies in an arc and bursts */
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

  get mobMeshes() {
    return Object.values(this.meshes)
  }

  update(mobs: Source<MobSnapshot> | null, items: Source<ItemSnapshot> | null, delta: number) {
    this.frame++
    this.now = frameNow()
    this.dt = Math.max(1e-3, delta)
    this.turnA = 1 - Math.exp(-this.dt * 12)
    // (the farthest view the preset allows: the Options may set it past the preset's own)
    const far = quality.get().maxDistance * 16 + 8
    this.farSq = far * far
    const keys = this.modelKeys
    for (let k = 0; k < keys.length; k++) this.counts[keys[k]] = 0

    this.traders = 0
    mobs?.forEach(this.updateMob)
    if (this.traders || this.traderTags) this.tagTraders()

    // (forEach, not for...of: that makes a little [id, value] array per mob, every frame)
    if (this.smoothed.size > 0) this.smoothed.forEach(this.sweepMob)
    for (let k = 0; k < keys.length; k++) {
      const t = keys[k]
      const mesh = this.meshes[t]
      mesh.count = this.counts[t]
      // models with no mob this frame are skipped entirely (three still sets up an empty mesh per frame)
      mesh.visible = mesh.count > 0
      if (!mesh.visible) continue
      // (only the creatures drawn go to the GPU: see uploadFirst)
      uploadFirst(mesh.instanceMatrix, mesh.count)
      if (mesh.instanceColor) uploadFirst(mesh.instanceColor, mesh.count)
      uploadFirst(this.walks[t], mesh.count)
    }

    this.itemDraw.begin(this.camera, this.now)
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

  /** a mob not in this frame's list: it tips over and puffs away (killed), or simply goes */
  private sweepMob = (s: Smoothed, id: string) => {
    if (s.seen === this.frame) return
    if (!s.dieAt) {
      // gone: killed (it tips over) or anything else (it simply goes)
      if (s.fusing || !(s.burning || this.now - s.hurtAt < DIED_HURT_MS)) {
        this.smoothed.delete(id)
        return
      }
      s.dieAt = this.now
      // the blow that killed it often comes with its removal: its cry was not heard yet
      if (!s.hurt) this.onSound?.(s.type, 'hurt', s.x, s.y, s.z)
    }
    const t = (this.now - s.dieAt) / 1000
    if (t >= DIE_TIME) {
      this.onPoof?.(s.x, s.y + (MOB_DEFS[s.type as keyof typeof MOB_DEFS]?.height ?? 1) * s.k * 0.4, s.z)
      this.smoothed.delete(id)
      return
    }
    this.drawDying(s, t)
  }

  private sweepItem = (it: ItemTrack, id: string) => {
    if (it.seen !== this.frame && !this.itemGone(it)) this.itemTracks.delete(id)
  }

  private updateMob = (m: MobSnapshot, key: string | number) => {
    const id = idText(key)
    // past the view (in the fog): not drawn, not animated, nothing heard; its track starts afresh
    // when it comes near (forgotten here, it is not taken for gone: no dying, no puff)
    const cx = m.x - this.camera.position.x
    const cz = m.z - this.camera.position.z
    if (cx * cx + cz * cz > this.farSq) {
      if (this.smoothed.size) this.smoothed.delete(id)
      return
    }
    const type = m.type
    // single player draws the sim's own mobs: their flags and skin come from their state
    const own = 'age' in m
    const flags = own ? mobFlags(m as unknown as Mob) : m.flags ?? 0
    const variant = own ? mobVariant(m as unknown as Mob) : m.v ?? 0
    const mk = modelKey(type, flags, variant)
    const mesh = this.model(mk)
    if (!mesh) return
    const i = this.counts[mk]
    if (i >= MAX_PER_TYPE) return

    let s = this.smoothed.get(id)
    if (!s) {
      s = {
        track: new Track(this.now, m.x, m.y, m.z, m.ry), x: m.x, y: m.y, z: m.z, ry: m.ry, seen: 0, type, phase: 0, speed: 0, vy: 0,
        soundT: 3 + Math.random() * 10, heartT: 0, hurt: false, fusing: false, hurtAt: 0, burning: false, mk, col: 0, k: 1, dieAt: 0, head: 0,
        lit: 1, litTo: 1, litT: 0
      }
      this.smoothed.set(id, s)
    }
    s.seen = this.frame
    s.dieAt = 0
    const px = s.x
    const py = s.y
    const pz = s.z
    // the simulation moves mobs 10 times a second: drawn evenly between its steps, not chasing the newest
    if (s.track.changed(m.x, m.y, m.z, m.ry)) s.track.push(this.now, m.x, m.y, m.z, m.ry)
    s.track.sample(this.now, drawn)
    s.x = drawn.x
    s.y = drawn.y
    s.z = drawn.z
    // the simulation turns a mob at once (a new heading, a target): it swings round over a few frames
    let turn = drawn.ry - s.ry
    turn = Math.atan2(Math.sin(turn), Math.cos(turn))
    s.ry += turn * this.turnA
    // walking: the stride follows the distance covered
    const dt = this.dt
    const moved = Math.hypot(s.x - px, s.z - pz)
    s.speed += (moved / dt - s.speed) * Math.min(1, dt * 8)
    s.phase += moved * 4.2
    s.vy += ((s.y - py) / dt - s.vy) * Math.min(1, dt * 10)

    dummy.position.set(s.x, s.y, s.z)
    // a hollow townsperson being cured shakes
    dummy.rotation.set(0, s.ry, flags & FLAG_CURING ? Math.sin(this.now * 0.05) * 0.08 : 0)
    // a boomer swells while its fuse burns; babies are half size; gloops squash and stretch
    const k = (m.fuse > 0 ? 1 + m.fuse * 0.3 : 1) * (flags & FLAG_BABY ? 0.5 : 1)
    if (type === 10 || type === 11) {
      const st = 1 + Math.max(-0.18, Math.min(0.22, s.vy * 0.04))
      dummy.scale.set(k / Math.sqrt(st), k * st, k / Math.sqrt(st))
    } else dummy.scale.set(k, k, k)
    dummy.updateMatrix()
    mesh.setMatrixAt(i, dummy.matrix)
    if (type === TRADER && this.traders < TRADER_TAGS) {
      const t = this.traders++ * 3
      this.traderAt[t] = s.x
      // (over his hat)
      this.traderAt[t + 1] = s.y + (MOB_DEFS[TRADER]?.height ?? 1.95) * k + 0.55
      this.traderAt[t + 2] = s.z
    }
    const walk = this.walks[mk].array as Float32Array
    walk[i * 4] = s.phase
    walk[i * 4 + 1] = flags & FLAG_SITTING ? 0 : Math.min(1, s.speed / 2.5)
    // a grazing sheep, cow, pig, deer or horse (or a wolf at its meat) bows its head (eased down and up) and chews (a little nod while it is down);
    // a chicken pecks instead: quick dips to the grass and half way back up, each bird to its own beat
    const grazing = (type === 5 || type === 3 || type === 4 || type === 6 || type === 7 || type === 8 || type === 33 || type === 34) && variant & VARIANT_GRAZE ? 1 : 0
    if (type === 6) {
      const peck = grazing && Math.sin(this.now * 0.014 + (s.x + s.z) * 7) > -0.3 ? 1 : grazing * 0.35
      s.head += (peck - s.head) * Math.min(1, dt * 20)
      if (s.head < 0.002) s.head = 0
      walk[i * 4 + 3] = s.head * 1.1
    } else {
      s.head += (grazing - s.head) * Math.min(1, dt * 7)
      if (s.head < 0.002) s.head = 0
      walk[i * 4 + 3] = s.head * ((MOB_MODELS[mk].headBow ?? 1.1) + grazing * 0.12 * Math.sin(this.now * 0.02))
    }
    // the skin cell: its column as a fraction, its row as tenths above (models.ts addWalk)
    const model = MOB_MODELS[mk]
    const cols = model.variants
    if (cols) {
      const rows = model.variantRows ?? 1
      const perRow = cols / rows
      const c = (variant & 15) % cols
      walk[i * 4 + 2] = (c % perRow) / perRow + 10 * (Math.floor(c / perRow) / rows)
    } else walk[i * 4 + 2] = 0
    s.mk = mk
    s.col = walk[i * 4 + 2]
    s.k = k
    s.burning = !!m.burning
    const hurt = this.hurtRecent(m)
    if (hurt) s.hurtAt = this.now
    const blink = Math.floor(this.now / 120) % 2 === 0
    // deep under rock it is as dark as the cave round it (a lamp near lights it; under a tree or a roof
    // hardly darker): checked 3x a second
    if ((s.litT -= this.dt) <= 0) {
      s.litT = 0.3 + Math.random() * 0.1
      const under = this.underRock(s.x, s.y + 1, s.z)
      const cave = under > 0 ? Math.min(LAMP_LIT_MAX, Math.max(CAVE_LIT, lampShare(this.lampAt(s.x, s.y + 0.5, s.z))) / this.entityLight) : 1
      s.litTo = 1 + (cave - 1) * under
    }
    s.lit += (s.litTo - s.lit) * Math.min(1, this.dt * 5)
    if (m.burning && blink) mesh.setColorAt(i, fire)
    else if (m.fuse > 0 && blink) mesh.setColorAt(i, flash)
    else mesh.setColorAt(i, s.lit > 0.995 ? (hurt ? red : white) : litColor.copy(hurt ? red : white).multiplyScalar(s.lit))
    this.ids[mk][i] = id
    this.counts[mk] = i + 1

    // hearts over a mob in love; its sounds now and then, when hurt, when a boomer's fuse starts
    if (flags & FLAG_LOVE && (s.heartT -= dt) <= 0) {
      s.heartT = 0.7
      this.onHearts?.(s.x, s.y + (MOB_DEFS[type as keyof typeof MOB_DEFS]?.height ?? 1) * k, s.z)
    }
    if (hurt && !s.hurt) this.onSound?.(type, 'hurt', s.x, s.y, s.z)
    s.hurt = hurt
    if (m.fuse > 0 && !s.fusing) this.onSound?.(type, 'fuse', s.x, s.y, s.z)
    s.fusing = m.fuse > 0
    if ((s.soundT -= dt) <= 0) {
      s.soundT = 7 + Math.random() * 12
      this.onSound?.(type, 'idle', s.x, s.y, s.z)
    }
  }

  private updateItem = (it: ItemSnapshot, key: string | number) => {
    const id = idText(key)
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
    // the simulation moves items 10 times a second (falling, sliding, an orb drawn to a player): drawn evenly between
    if (s.track.changed(it.x, it.y, it.z, 0)) s.track.push(this.now, it.x, it.y, it.z, 0)
    s.track.sample(this.now, drawn)
    s.x = drawn.x
    s.y = drawn.y
    s.z = drawn.z
    this.drawItem(s.item, s.count, s.x, s.y, s.z, 1)
  }

  /** bob like Java's dropped items (orbs bob quicker, a little higher; an orb's size follows its points) */
  private drawItem(item: string, count: number, x: number, y: number, z: number, size: number) {
    if (item === XP_ORB) {
      this.itemDraw.addOrb(x, y + 0.3 + Math.sin(this.now / 180 + x * 3) * 0.05, z, (0.16 + Math.min(0.2, Math.log2(count + 1) * 0.04)) * size)
      return
    }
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

  /** the local player picked up `item` (the server or the simulation says so) */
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

  /** a killed mob: red, tipping over onto its side (like Java), then a puff (see update) */
  private drawDying(s: Smoothed, t: number) {
    const mesh = this.meshes[s.mk]
    if (!mesh) return
    const i = this.counts[s.mk]
    if (i >= MAX_PER_TYPE) return
    dummy.position.set(s.x, s.y, s.z)
    dummy.rotation.set(0, s.ry, Math.sqrt(Math.min(1, t / TIP_TIME)) * Math.PI * 0.5)
    // it shrinks away in the last moment, as the puff comes
    const k = s.k * Math.min(1, (DIE_TIME - t) / 0.12)
    dummy.scale.set(k, k, k)
    dummy.updateMatrix()
    mesh.setMatrixAt(i, dummy.matrix)
    const walk = this.walks[s.mk].array as Float32Array
    walk[i * 4] = s.phase
    walk[i * 4 + 1] = 0
    walk[i * 4 + 2] = s.col
    walk[i * 4 + 3] = 0
    mesh.setColorAt(i, red)
    // not a target any more
    this.ids[s.mk][i] = ''
    this.counts[s.mk] = i + 1
  }

  /** Mob id under a ray (within `maxDistance`), or null. */
  pick(raycaster: THREE.Raycaster, maxDistance: number): string | null {
    const hits = raycaster.intersectObjects(this.mobMeshes)
    const hit = hits[0]
    if (!hit || hit.distance > maxDistance || hit.instanceId === undefined) return null
    const key = hit.object.userData.key as string
    return this.ids[key]?.[hit.instanceId] || null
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
    this.smoothed.clear()
    this.itemTracks.clear()
    for (const t in this.meshes) {
      this.meshes[t].count = 0
      this.counts[t] = 0
    }
    this.itemDraw.clear()
    this.blockDraw.clear()
    for (const a of this.arrows) {
      a.t = 1
      a.mesh.visible = a.mesh.matrixAutoUpdate = false
    }
    this.traders = 0
    this.traderTags?.begin()
    this.traderTags?.end()
  }

  /** draw calls currently used by mobs (for the perf overlay) */
  get drawCalls() {
    let n = 0
    for (const t in this.meshes) if (this.counts[t] > 0) n += Array.isArray(this.meshes[t].material) ? 2 : 1
    return n + this.itemDraw.drawCalls + this.blockDraw.drawCalls + (this.traderTags?.mesh.visible ? 1 : 0)
  }
}
