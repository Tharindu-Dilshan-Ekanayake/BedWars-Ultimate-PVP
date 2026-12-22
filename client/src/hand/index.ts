/**
 * The first-person hand: the player's own Boxity avatar right arm (its real mesh and skin / shirt
 * texture, frozen in its rest pose), seen from the lower right like in block games, holding the
 * selected item: blocks as a small cube with their atlas faces, everything else (tools, food,
 * plants) as a pixel sprite with depth. Swings when mining / placing / using, dips when the item
 * changes, bobs when walking, lags a little behind the view. Drawing a bow pulls it in to the middle
 * (it trembles at full draw), food goes to the mouth and bobs with each bite. The off hand's item shows
 * at the lower left.
 *
 * Drawn in the world's own pass (a second render call cost ~1.8 ms a frame on a slow phone for its one
 * or two draws): held in front of the eye and scaled so it keeps its own fixed field of view, drawn last
 * over a cleared depth buffer, lit by the world's lights (daylight, darker in caves). Cost: 1-2 draw
 * calls, a few hundred triangles; no allocation per frame (item meshes are built once per item and cached).
 */
import * as THREE from 'three'
import { RemoteAvatar, RIG_SCALE } from '../bloxity/avatar'
import { boxity } from '../bloxity'
import { BLOCK_DEFS, BOX_TILES, FACE_TILES, LIGHT_EMIT, bedPartner, isBed, isBedHead, OPAQUE, RENDER, RENDER_CROSS, RENDER_TORCH, TINT, TINT_BIRCH, TINT_FOLIAGE, TINT_GRASS, TINT_PLANT, TINT_SPRUCE } from '../../../server/src/sim/blocks.ts'
import { HEIGHT } from '../../../server/src/sim/constants.ts'
import { getItem } from '../items'
import { HELD_SHARE, heldGlow } from '../voxel/heldLight'

import { CONNECT_GROUP, KIND_CODE, SHAPE_KIND, modelParts, shapeBoxes } from '../../../server/src/sim/shapes.ts'

const FLAT_IN_HAND = new Set([KIND_CODE.ladder, KIND_CODE.pot, KIND_CODE.campfire, KIND_CODE.paper, KIND_CODE.door, KIND_CODE.pane, KIND_CODE.rail, KIND_CODE.lever, KIND_CODE.button, KIND_CODE.wire, KIND_CODE.skull])
import { atlasTexture, tilePixels as atlasTilePixels } from '../voxel/atlas'
import { ATLAS_TILES } from '../voxel/atlasTiles'

/**
 * The pose, in the hand camera's space (camera at the origin, looking down -z): the shoulder sits off
 * the view's lower right corner, the arm points forwards and up (dir) so it rises from the corner at
 * about 45 degrees with the fist near (0.7, 0.7) of the screen, turned about its own length by roll (its
 * top and inner side show, the cuff and the hand at its end). Held items sit at the fist. (the user,
 * 2026-12-20: the arm had been a big flat slab low across the corner, the fist out of sight; laid out
 * from where the fist and the corner fall on screen, then tuned on screenshots)
 */
export const HAND_POSE = {
  shoulder: [0.355, -0.336, -0.3],
  dir: [-0.137, 0.532, -1],
  roll: 1.4,
  scale: 0.52,
  /** the arm's thickness to its length (the avatar's arm is a chunky box: a slab when this close) */
  slim: 0.7,
  /** a block: on the fist (`at` from the arm's end, a little up and nearer the eye), turned to show three faces */
  block: { at: [-0.04, 0.08, 0.06], rot: [0.45, 0.75, 0.12], size: 0.14 },
  /**
   * tools, food, ingots...: gripped in the fist. `grip` is the point of the sprite held (a tool's
   * handle end: its lower left), `at` nudges it from the fist (blocks), rot turns it ('YXZ'); `pos` is
   * where the off hand holds its item.
   */
  // turned well round (about 80 degrees) so the tool reaches forward out of the fist and shows its
  // side and depth, like the classic held tool (a face-on sprite looked pasted onto the hand)
  flat: { pos: [0.27, -0.24, -0.64], rot: [0.1, -1.0, 0.8], size: 0.38, grip: [-0.3, -0.3], at: [0, 0, 0] },
  /**
   * a held right-click, added at full blend: eating brings the hand in towards the mouth (move: x, y, z;
   * turn about the shoulder: pitch, yaw), bobbing with each bite; drawing a bow pulls it in to the middle
   * (z: back as it draws; roll tips the bow upright)
   */
  // (the food beside the crosshair, not over it; the bow just right of it)
  eat: { x: -0.08, y: -0.02, z: 0.02, pitch: 0.05, yaw: 0.3 },
  bow: { x: -0.08, y: 0, z: 0, draw: 0.04, yaw: 0.3, roll: -0.1 }
}
/** items that face forward instead (a shield, a bow): seen edge-on they are a thin line */
const FLAT_ROT: Record<string, [number, number, number]> = { shield: [-0.3, -0.75, 0.8], bow: [-0.15, -0.95, 0.65] }
/** items held somewhere other than their lower left corner: a shield by its centre */
const FLAT_GRIP: Record<string, [number, number]> = { shield: [0, -0.05] }
/** a torch, a sapling, a flower, a block's icon (a lantern, a door): held upright at its bottom middle */
const STEM_GRIP: [number, number] = [0, -0.4]
/** ...turned only a little, so it faces the eye (edge-on, a thin torch disappears) */
const STEM_ROT: [number, number, number] = [0.08, -0.55, 0.32]
/** ...and made this tall (sprite units), however little of its 16 x 16 tile it fills */
const STEM_HEIGHT = 0.86
const STEM_WIDTH = 0.56
/** narrow (portrait) screens: the pose moves in towards the middle and shrinks a little */
const WIDE = 1.5
const BLOCK_SIZE = 1
const FLAT_SIZE = 1
const SWING_TIME = 0.3
/**
 * the strike: the item pitches forward about the fist along this axis (the diagonal towards the middle
 * of the view), by up to SWING_PITCH; the arm turns in from the shoulder and the hand moves in by SWING_IN
 */
const CHOP_AXIS = new THREE.Vector3(1, 0, -0.3).normalize()
const SWING_PITCH = 1.0
const SWING_IN = 0.13
const EQUIP_TIME = 0.18
/**
 * The arm's size (rig units: across, long, front to back), the Boxity default avatar's. Every avatar's arm
 * is made this size: a custom character's arm came in its own units, a huge slab over the corner of the
 * view with the held sword hidden inside it (the user, 2026-12-21)
 */
const ARM_W = 1.2
const ARM_LEN = 2.4
const ARM_D = 1.6
/** default arm when the avatar is not loaded (yet): skin and a sleeve */
const SKIN = 0xc69067
const SLEEVE = 0x4d8fd6
/** leaf / grass tints for held blocks (as in the inventory icons) */
const TINT_RGB: Record<number, number> = { [TINT_GRASS]: 0x91bd59, [TINT_PLANT]: 0x91bd59, [TINT_FOLIAGE]: 0x77ab2f, [TINT_BIRCH]: 0x80a755, [TINT_SPRUCE]: 0x619961 }

/**
 * One 16 x 16 canvas that drawn icons are read back from (the held sprite is built from its pixels). Kept
 * on the CPU (willReadFrequently): a plain canvas lives on the GPU, and reading it back stalled a phone's
 * frame for about 100 ms the first time another player held a new item.
 */
let iconCtx: CanvasRenderingContext2D | null = null
const iconReader = () => {
  if (!iconCtx) {
    const c = document.createElement('canvas')
    c.width = c.height = 16
    iconCtx = c.getContext('2d', { willReadFrequently: true })!
  }
  return iconCtx
}

/** stem: a sprite made from a block texture (torch, plant), held at its foot */
type Item = { mesh: THREE.Mesh; flat: boolean; stem?: boolean }

export type HandState = {
  /** shown at all (playing, alive, awake, first person) */
  visible: boolean
  heldId: string | null
  /** holding the mine button: the arm keeps swinging */
  mining: boolean
  /** horizontal speed (blocks / s) and whether the feet are on the ground (bobbing) */
  speed: number
  onGround: boolean
  /** eye position (light checks) and the view's yaw / pitch (sway) */
  eye: THREE.Vector3
  yaw: number
  pitch: number
  /** a held right-click: '' | 'bow' | 'eat', for how long, and the bow's draw (0..1) */
  use: string
  useTime: number
  draw: number
  /** the off hand's item */
  offId: string | null
}

export default class FirstPersonHand {
  /** the pose in use (dev tools tune it, then call applyPose) */
  readonly pose = HAND_POSE
  /** in the world's scene: follows the world camera, scaled to this camera's view (prepare) */
  readonly anchor = new THREE.Group()
  /** the hand's own view (never rendered with: its field of view and aspect shape the pose) */
  readonly camera = new THREE.PerspectiveCamera(70, 1, 0.01, 10)
  private readonly root = new THREE.Group()
  /** at the shoulder: swings turn the arm and the item about it */
  private readonly pivot = new THREE.Group()
  private readonly armHolder = new THREE.Group()
  private readonly itemHolder = new THREE.Group()
  /** the held item's resting turn (applyPose); the strike turns it from there */
  private readonly itemRest = new THREE.Quaternion()
  /** the off hand's item, at the lower left (no arm, like the classic games) */
  private readonly offRoot = new THREE.Group()
  private readonly offHolder = new THREE.Group()
  private offX = 0
  private offY = 0
  private offId: string | null = null
  private offMesh: THREE.Mesh | null = null
  private offMeshes = new Map<string, THREE.Mesh>()
  /** 0..1 into the pose of a held right-click, and which one (kept while it blends out) */
  private useBlend = 0
  private useKind = ''
  /** the world's lights scale by this on the hand (a bit softer: it is right in front of the eye) */
  private shade = 0.64
  private shownShade = -1
  private frame = 0
  private clearedAt = -1
  private arm: THREE.Mesh | null = null
  /** the arm's length (mesh units, before its scale) */
  private armLen = 0.15
  private avatar: RemoteAvatar | null = null
  private avatarRoot = new THREE.Group()
  private armFromAvatar = false
  /** this look's avatar arm was looked at and refused (laid out another way): the box arm stays */
  private armRefused = false
  private item: Item | null = null
  private heldId: string | null = null
  private items = new Map<string, Item | null>()
  /**
   * The items' two shared materials (flat items, blocks), dressed for the hand from the start (dress: in the
   * transparent list, no blending, no fog) and so one shader each, warmed while loading (warmKit). Dressed only
   * when first held, a match's first sword (and a bot's first wool block, avatars hold the same) compiled a
   * shader in play: an 80 ms frame on a slow phone as the match started.
   */
  private flatMaterial = handDressed(new THREE.MeshLambertMaterial({ vertexColors: true }))
  private blockMaterial = handDressed(new THREE.MeshLambertMaterial({ map: atlasTexture, vertexColors: true, alphaTest: 0.5 }))
  /** meshes with the items' materials for the shader warm-up (main.ts warmObjects): their programs as in play */
  warmKit(): THREE.Object3D[] {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(9, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(9, 3))
    g.setAttribute('uv', new THREE.Float32BufferAttribute(6, 2))
    g.setAttribute('color', new THREE.Float32BufferAttribute(9, 3))
    return [new THREE.Mesh(g, this.flatMaterial), new THREE.Mesh(g, this.blockMaterial)]
  }
  // animation state
  private swing = 1
  private equip = 1
  /** how far down the hand still is after an item change (0..1, eased) */
  private equipDip = 0
  private walk = 0
  private bob = 0
  /** Options: Hand Bobbing */
  bobbing = true
  private swayX = 0
  private swayY = 0
  private lastYaw = 0
  private lastPitch = 0
  private exposure = 1
  private exposureTarget = 1
  private lightTimer = 0
  private lookTimer = 0
  private lookKey = ''
  /** 1 on wide screens, less on narrow ones (applyPose) */
  private fit = 1

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly getBlock: (x: number, y: number, z: number) => number,
    private readonly worldCamera: THREE.PerspectiveCamera
  ) {
    this.anchor.matrixAutoUpdate = false
    this.anchor.add(this.root, this.offRoot)
    this.root.add(this.pivot)
    this.offRoot.add(this.offHolder)
    this.pivot.add(this.armHolder, this.itemHolder)
    this.applyPose()
    this.setArm(this.boxArm(), false)
    this.refreshLook()
    boxity.onAvatar.on(() => this.refreshLook())
    boxity.onProportions.on(() => this.refreshLook())
  }

  /** place the arm and the held item from HAND_POSE (also after tuning it) */
  applyPose() {
    const P = this.pose
    const fit = this.fit
    this.pivot.position.fromArray(P.shoulder)
    this.pivot.position.x *= fit
    this.pivot.position.y += (1 - fit) * 0.14
    const dir = TMP_V.fromArray(P.dir).normalize()
    this.armHolder.quaternion.setFromUnitVectors(DOWN, dir)
    this.armHolder.quaternion.premultiply(TMP_Q.setFromAxisAngle(dir, P.roll))
    if (this.arm) this.sizeArm(this.arm)
    const it = this.item?.flat ? P.flat : P.block
    // the fist: the end of the arm (its direction * its length, from the shoulder)
    const len = this.armLen * (this.arm?.scale.y ?? P.scale)
    if (this.item?.flat) {
      // in the fist: the sprite's grip point there
      this.itemHolder.position.copy(dir).multiplyScalar(len * 0.97)
      this.itemHolder.position.x += P.flat.at[0]
      this.itemHolder.position.y += P.flat.at[1]
      this.itemHolder.position.z += P.flat.at[2]
      const grip = (this.heldId && FLAT_GRIP[this.heldId]) || (this.item.stem ? STEM_GRIP : P.flat.grip)
      this.item.mesh.position.set(-grip[0] * FLAT_SIZE, -grip[1] * FLAT_SIZE, 0)
    } else {
      // on the fist
      const k = 0.5 + 0.5 * fit
      this.itemHolder.position.copy(dir).multiplyScalar(len)
      this.itemHolder.position.x += P.block.at[0] * k
      this.itemHolder.position.y += P.block.at[1] * k
      this.itemHolder.position.z += P.block.at[2] * k
      if (this.item) this.item.mesh.position.set(0, 0, 0)
    }
    const own = this.item?.flat && this.heldId ? (FLAT_ROT[this.heldId] ?? (this.item.stem ? STEM_ROT : undefined)) : undefined
    const rot = own ?? it.rot
    // narrow (portrait) screens see the hand from a steeper angle: turn a held tool back towards the
    // camera there, or it shows edge-on as a thin line
    const yaw = this.item?.flat && !own ? rot[1] + (1 - fit) * 0.8 : rot[1]
    this.itemHolder.rotation.set(rot[0], yaw, rot[2], 'YXZ')
    this.itemRest.copy(this.itemHolder.quaternion)
    this.itemHolder.scale.setScalar(it.size * (0.5 + 0.5 * fit))
    // the off hand: the flat pose mirrored to the left
    // (a bit smaller and further out than the main hand: it should not cover the view)
    this.offX = -(P.flat.pos[0] + 0.07) * fit
    this.offY = P.flat.pos[1] + (1 - fit) * 0.14 - 0.07
    this.offHolder.position.set(this.offX, this.offY, P.flat.pos[2])
    this.offHolder.rotation.set(P.flat.rot[0], -P.flat.rot[1], -P.flat.rot[2], 'YXZ')
    this.offHolder.scale.setScalar(P.flat.size * 0.78 * (0.6 + 0.4 * fit))
  }

  /** the off hand's item: its own mesh (sharing the main hand's geometry), built once the icon is ready */
  private setOff(id: string | null) {
    if (id === this.offId && (this.offMesh || !id)) return
    this.offId = id
    if (this.offMesh) this.offHolder.remove(this.offMesh)
    this.offMesh = null
    if (!id) return
    let mesh = this.offMeshes.get(id)
    if (!mesh) {
      const item = this.itemFor(id)
      // still decoding its icon: try again next frame
      if (!item) return
      mesh = new THREE.Mesh(item.mesh.geometry, item.mesh.material)
      if (!item.flat) mesh.scale.setScalar(0.62)
      this.offMeshes.set(id, mesh)
    }
    this.offMesh = mesh
    this.offHolder.add(mesh)
  }

  /**
   * build the hand models of these items ahead (the hotbar), one per idle moment: the first time an
   * item was picked its model was built in that frame (a 40 ms hitch on a slow phone)
   */
  warm(ids: (string | null | undefined)[]) {
    const todo = ids.filter((id): id is string => !!id && !this.items.has(id))
    if (!todo.length) return
    const idle = (cb: () => void) => ('requestIdleCallback' in window ? requestIdleCallback(cb, { timeout: 2000 }) : setTimeout(cb, 50))
    const step = () => {
      const id = todo.shift()
      if (id === undefined) return
      if (!this.items.has(id)) this.itemFor(id)
      idle(step)
    }
    idle(step)
  }

  /** an item's model for other players' hands (cached; null while its icon still decodes) */
  heldModel(id: string): Item | null {
    return this.itemFor(id)
  }

  /** the arm swings once (placing, using, hitting); mining swings on its own */
  swingOnce() {
    if (this.swing >= 0.5) this.swing = 0
  }

  // ------------------------------------------------------------ arm

  /** a box arm in the Boxity proportions (shoulder at the origin, hanging down -y) with a sleeve */
  private boxArm() {
    const w = ARM_W * RIG_SCALE
    const d = ARM_D * RIG_SCALE
    const len = ARM_LEN * RIG_SCALE
    const g = new THREE.BoxGeometry(w, len, d, 1, 3, 1)
    g.translate(0, -len / 2, 0)
    const pos = g.getAttribute('position') as THREE.BufferAttribute
    const colors = new Float32Array(pos.count * 3)
    const skin = new THREE.Color(SKIN)
    const sleeve = new THREE.Color(SLEEVE)
    for (let i = 0; i < pos.count; i++) {
      const c = pos.getY(i) > -len * 0.4 ? sleeve : skin
      colors.set([c.r, c.g, c.b], i * 3)
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    return new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true }))
  }

  /** the arm's size: the pose's (smaller on a phone held upright: the hand and block filled a third of the narrow view), slimmer across */
  private sizeArm(mesh: THREE.Mesh) {
    const s = this.pose.scale * (0.5 + 0.5 * this.fit)
    mesh.scale.set(s * this.pose.slim, s, s * this.pose.slim)
  }

  private setArm(mesh: THREE.Mesh, fromAvatar: boolean) {
    if (this.arm) {
      this.armHolder.remove(this.arm)
      this.arm.geometry.dispose()
      // both arms own their material (the avatar arm's is made in pickArm; its skin texture is the avatar's)
      ;(this.arm.material as THREE.Material).dispose()
    }
    this.sizeArm(mesh)
    mesh.frustumCulled = false
    // its length (it hangs from the shoulder down -y): the fist is at its end
    mesh.geometry.computeBoundingBox()
    this.armLen = -(mesh.geometry.boundingBox?.min.y ?? -0.15)
    this.arm = mesh
    this.armFromAvatar = fromAvatar
    this.armHolder.add(mesh)
  }

  /**
   * Build the player's own avatar off screen and take its right arm: the arm part's mesh (in its
   * rest pose) with the avatar's skin texture (skin, shirt sleeve...). Re-done when the look changes.
   */
  private refreshLook() {
    const equipped = boxity.getEquipped()
    const proportions = boxity.getProportions()
    const key = JSON.stringify([equipped, proportions])
    if (key === this.lookKey) return
    this.lookKey = key
    this.avatar?.dispose()
    this.avatar = new RemoteAvatar(this.avatarRoot)
    this.avatar.setLook(equipped, proportions)
    this.lookTimer = 0
    this.armRefused = false
    // the old look's arm goes (its texture went with that avatar): the box arm until the new one is picked
    if (this.armFromAvatar) {
      this.setArm(this.boxArm(), false)
      this.applyPose()
    }
  }

  /** once the off-screen avatar has its arm and texture, copy them (checked a few times a second) */
  private pickArm() {
    const model = this.avatar?.model
    if (!model) return false
    let arm: THREE.Mesh | null = null
    model.traverse(o => {
      const m = o as THREE.Mesh
      if (!arm && m.isMesh && /arm_?r$|armr|right_?arm/i.test(m.name)) arm = m
    })
    const src = arm as THREE.Mesh | null
    if (!src) return false
    const mat = (Array.isArray(src.material) ? src.material[0] : src.material) as THREE.MeshLambertMaterial
    const tex = mat?.map
    if (!tex || !tex.image) return false
    const g = src.geometry.clone()
    for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name)
    g.computeBoundingBox()
    const bb = g.boundingBox!
    const w = bb.max.x - bb.min.x
    const len = bb.max.y - bb.min.y
    const d = bb.max.z - bb.min.z
    // an arm hangs down y, longer than it is thick; one laid out another way keeps the box arm
    if (!(w > 0 && d > 0 && len > Math.max(w, d))) {
      g.dispose()
      this.armRefused = true
      return false
    }
    // shoulder (top centre) to the origin, and the default arm's size in the game's units (whatever units
    // and thickness the avatar came in: the held item sits at its end, in view)
    g.translate(-(bb.min.x + bb.max.x) / 2, -bb.max.y, -(bb.min.z + bb.max.z) / 2)
    g.scale((ARM_W / w) * RIG_SCALE, (ARM_LEN / len) * RIG_SCALE, (ARM_D / d) * RIG_SCALE)
    g.computeVertexNormals()
    this.setArm(new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map: tex })), true)
    // the held item moves to the new arm's fist
    this.applyPose()
    return true
  }

  // ------------------------------------------------------------ held item

  private setHeld(id: string | null) {
    if (id === this.heldId) return
    this.heldId = id
    this.equip = 0
    if (this.item) this.itemHolder.remove(this.item.mesh)
    this.item = id ? this.itemFor(id) : null
    if (this.item) {
      this.itemHolder.add(this.item.mesh)
      this.applyPose()
    }
  }

  private itemFor(id: string): Item | null {
    if (this.items.has(id)) return this.items.get(id) ?? null
    const def = getItem(id)
    let item: Item | null = null
    if (def) {
      const block = def.block
      // small shapes (lanterns, ladders, chains, pots, campfires, paper lanterns) are held as their icon
      const own = block !== undefined && BLOCK_DEFS[block]?.name === id && !FLAT_IN_HAND.has(SHAPE_KIND[block])
      const render = block !== undefined ? RENDER[block] : -1
      if (own && render !== RENDER_CROSS && render !== RENDER_TORCH) {
        const geo = SHAPE_KIND[block!] ? this.shapeGeometry(block!) : this.cubeGeometry(block!)
        item = { mesh: new THREE.Mesh(geo, this.blockMaterial), flat: false }
      } else if (own && block !== undefined) {
        item = this.flatFromPixels(this.tilePixels(FACE_TILES[block * 6]), TINT[block], true)
        if (item) item.stem = true
      }
      else {
        // drawn icon: decode it once, then build the sprite
        this.items.set(id, null)
        const img = new Image()
        // a small block (lantern, door, rail, lever) held as its icon: upright, like a torch
        const blockIcon = block !== undefined && BLOCK_DEFS[block]?.name === id
        img.onload = () => {
          const g = iconReader()
          g.clearRect(0, 0, 16, 16)
          g.drawImage(img, 0, 0, 16, 16)
          const built = this.flatFromPixels(g.getImageData(0, 0, 16, 16).data, 0, blockIcon)
          if (built && blockIcon) built.stem = true
          this.items.set(id, built)
          if (this.heldId === id && built) {
            this.heldId = null
            this.setHeld(id)
          }
        }
        img.src = def.icon
        return null
      }
    }
    this.items.set(id, item)
    return item
  }

  /** a cube with each face's atlas tile (tinted grass / leaves) */
  private cubeGeometry(block: number) {
    const s = BLOCK_SIZE
    const g = new THREE.BoxGeometry(s, s, s)
    const uv = g.getAttribute('uv') as THREE.BufferAttribute
    const colors = new Float32Array(uv.count * 3).fill(1)
    const tint = TINT_RGB[TINT[block]]
    const tc = tint ? new THREE.Color(tint) : null
    // BoxGeometry faces: +x, -x, +y, -y, +z, -z: the same order as block faces
    for (let f = 0; f < 6; f++) {
      const tile = FACE_TILES[block * 6 + f]
      const u0 = (tile % ATLAS_TILES) / ATLAS_TILES
      const v0 = Math.floor(tile / ATLAS_TILES) / ATLAS_TILES
      const t = 1 / ATLAS_TILES
      for (let k = 0; k < 4; k++) {
        const i = f * 4 + k
        // atlas flipY is off: v grows downwards
        uv.setXY(i, u0 + uv.getX(i) * t, v0 + (1 - uv.getY(i)) * t)
        if (tc && (TINT[block] !== TINT_GRASS || f === 2)) colors.set([tc.r, tc.g, tc.b], i * 3)
      }
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    return g
  }

  /**
   * a shaped block (stairs, slab, fence, wall, anvil...) from the boxes the world draws it with, each
   * face showing its part of the block's tiles (or its box's own: beds). Fences, walls and panes are
   * shown joined both ways. A model (a car) or a bed is held whole, every part from its own cell, made
   * small enough to hold.
   */
  private shapeGeometry(block: number) {
    const group = CONNECT_GROUP[block]
    const get = (x: number, y: number, z: number) => (group && y === 0 && z === 0 && (x === -1 || x === 1) ? block : 0)
    const boxes: number[] = []
    /** each box's block and cell (x, y, z) */
    const owners: number[] = []
    /** each box's own tile (-1: its block's face tiles) */
    const boxTile: number[] = []
    const add = (id: number, cx: number, cy: number, cz: number) => {
      const n = boxes.length
      shapeBoxes(id, 0, 0, 0, get, false, boxes)
      const own = BOX_TILES[id]
      for (let k = n; k < boxes.length; k += 6) {
        owners.push(id, cx, cy, cz)
        boxTile.push(own ? own[(k - n) / 6] : -1)
      }
    }
    add(block, 0, 0, 0)
    const parts: number[] = []
    modelParts(block, 0, 0, 0, parts)
    // a bed's foot half: its head half too (4 ids on)
    if (isBed(block) && !isBedHead(block)) {
      const [hx, hz] = bedPartner(block, 0, 0)
      parts.push(hx, 0, hz, block + 4)
    }
    for (let p = 0; p < parts.length; p += 4) add(parts[p + 3], parts[p], parts[p + 1], parts[p + 2])
    if (!boxes.length) return this.cubeGeometry(block)
    const pos: number[] = []
    const nor: number[] = []
    const uvs: number[] = []
    const col: number[] = []
    const tint = TINT_RGB[TINT[block]]
    const tc = tint ? new THREE.Color(tint) : null
    const t = 1 / ATLAS_TILES
    for (let b = 0; b < boxes.length; b += 6) {
      const o = (b / 6) * 4
      const part = owners[o]
      const [x0, y0, z0, x1, y1, z1] = boxes.slice(b, b + 6).map(v => v / 16)
      const g = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).toNonIndexed()
      g.translate((x0 + x1) / 2 - 0.5 + owners[o + 1], (y0 + y1) / 2 - 0.5 + owners[o + 2], (z0 + z1) / 2 - 0.5 + owners[o + 3])
      const P = g.getAttribute('position')
      const N = g.getAttribute('normal')
      const U = g.getAttribute('uv')
      // each face covers its part of the tile: (u, v) ranges along the face's two axes
      const ranges: [number, number, number, number][] = [
        [z0, z1, y0, y1], [z0, z1, y0, y1], [x0, x1, z0, z1], [x0, x1, z0, z1], [x0, x1, y0, y1], [x0, x1, y0, y1]
      ]
      for (let i = 0; i < P.count; i++) {
        const f = Math.floor(i / 6)
        const tile = boxTile[b / 6] >= 0 ? boxTile[b / 6] : FACE_TILES[part * 6 + f]
        const [a0, a1, b0, b1] = ranges[f]
        const u = a0 + (a1 - a0) * U.getX(i)
        const v = b0 + (b1 - b0) * U.getY(i)
        pos.push(P.getX(i), P.getY(i), P.getZ(i))
        nor.push(N.getX(i), N.getY(i), N.getZ(i))
        // atlas flipY is off: v grows downwards
        uvs.push(((tile % ATLAS_TILES) + u) * t, (Math.floor(tile / ATLAS_TILES) + 1 - v) * t)
        if (tc && (TINT[block] !== TINT_GRASS || f === 2)) col.push(tc.r, tc.g, tc.b)
        else col.push(1, 1, 1)
      }
      g.dispose()
    }
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
    // small shapes (a lantern, a chain, a fence post) are held bigger, centred in the hand
    geo.computeBoundingBox()
    const bb = geo.boundingBox!
    const big = Math.max(bb.max.x - bb.min.x, bb.max.y - bb.min.y, bb.max.z - bb.min.z)
    geo.translate(-(bb.min.x + bb.max.x) / 2, -(bb.min.y + bb.max.y) / 2, -(bb.min.z + bb.max.z) / 2)
    if (big < 0.8) geo.scale(0.8 / big, 0.8 / big, 0.8 / big)
    else if (parts.length && big > 1.2) geo.scale(1.2 / big, 1.2 / big, 1.2 / big)
    return geo
  }

  /** (only this tile is painted, if the atlas is not done yet) */
  private tilePixels(tile: number) {
    return atlasTilePixels(tile)
  }

  /** a 16 x 16 sprite with depth: a front and back quad per opaque pixel, sides where it borders air */
  private flatFromPixels(px: Uint8ClampedArray, tintCode: number, upright = false): Item | null {
    const tint = TINT_RGB[tintCode] ? new THREE.Color(TINT_RGB[tintCode]) : null
    const solid = (x: number, y: number) => x >= 0 && y >= 0 && x < 16 && y < 16 && px[(y * 16 + x) * 4 + 3] >= 128
    const pos: number[] = []
    const nor: number[] = []
    const col: number[] = []
    const P = FLAT_SIZE / 16
    const T = P * 0.9
    const quad = (a: number[], b: number[], c: number[], d: number[], n: number[], rgb: number[]) => {
      pos.push(...a, ...b, ...c, ...a, ...c, ...d)
      for (let k = 0; k < 6; k++) {
        nor.push(...n)
        col.push(...rgb)
      }
    }
    for (let y = 0; y < 16; y++)
      for (let x = 0; x < 16; x++) {
        if (!solid(x, y)) continue
        const i = (y * 16 + x) * 4
        let r = px[i] / 255
        let g = px[i + 1] / 255
        let b = px[i + 2] / 255
        if (tint) {
          r *= tint.r
          g *= tint.g
          b *= tint.b
        }
        const rgb = [r, g, b]
        const x0 = (x - 8) * P
        const x1 = x0 + P
        const y1 = (8 - y) * P
        const y0 = y1 - P
        quad([x0, y0, T / 2], [x1, y0, T / 2], [x1, y1, T / 2], [x0, y1, T / 2], [0, 0, 1], rgb)
        quad([x1, y0, -T / 2], [x0, y0, -T / 2], [x0, y1, -T / 2], [x1, y1, -T / 2], [0, 0, -1], rgb)
        const side = [r * 0.8, g * 0.8, b * 0.8]
        if (!solid(x - 1, y)) quad([x0, y0, -T / 2], [x0, y0, T / 2], [x0, y1, T / 2], [x0, y1, -T / 2], [-1, 0, 0], side)
        if (!solid(x + 1, y)) quad([x1, y0, T / 2], [x1, y0, -T / 2], [x1, y1, -T / 2], [x1, y1, T / 2], [1, 0, 0], side)
        if (!solid(x, y - 1)) quad([x0, y1, T / 2], [x1, y1, T / 2], [x1, y1, -T / 2], [x0, y1, -T / 2], [0, 1, 0], side)
        if (!solid(x, y + 1)) quad([x0, y0, -T / 2], [x1, y0, -T / 2], [x1, y0, T / 2], [x0, y0, T / 2], [0, -1, 0], side)
      }
    if (!pos.length) return null
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    if (upright) {
      // only the drawn pixels count (a torch is 2 x 10 of its 16 x 16): made STEM_HEIGHT tall, its
      // foot at the grip point, its middle on the grip line
      let minX = 16, maxX = -1, minY = 16, maxY = -1
      for (let y = 0; y < 16; y++)
        for (let x = 0; x < 16; x++)
          if (solid(x, y)) {
            minX = Math.min(minX, x)
            maxX = Math.max(maxX, x)
            minY = Math.min(minY, y)
            maxY = Math.max(maxY, y)
          }
      const h = ((maxY - minY + 1) * P) / FLAT_SIZE
      const w = ((maxX - minX + 1) * P) / FLAT_SIZE
      // wide ones (a ladder, a rail, a lantern) are held smaller: never wider than STEM_WIDTH
      const k = Math.min(2.2, STEM_HEIGHT / h, STEM_WIDTH / w)
      const cx = ((minX + maxX + 1) / 2 - 8) * P
      const bottom = (8 - (maxY + 1)) * P
      geo.translate(-cx, -bottom, 0)
      geo.scale(k, k, 1)
      geo.translate(0, STEM_GRIP[1] * FLAT_SIZE, 0)
    }
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
    return { mesh: new THREE.Mesh(geo, this.flatMaterial), flat: true }
  }

  // ------------------------------------------------------------ per frame

  /** light at the eye: daylight when the sky is open above, else the nearest light source (checked 4x / s) */
  private measureLight(eye: THREE.Vector3) {
    const x = Math.floor(eye.x)
    const y = Math.floor(eye.y)
    const z = Math.floor(eye.z)
    let open = true
    for (let k = y + 1; k < HEIGHT; k++)
      if (OPAQUE[this.getBlock(x, k, z)]) {
        open = false
        break
      }
    let lamp = 0
    for (let dy = -3; dy <= 3; dy++)
      for (let dz = -3; dz <= 3; dz++)
        for (let dx = -3; dx <= 3; dx++) {
          const e = LIGHT_EMIT[this.getBlock(x + dx, y + dy, z + dz)]
          if (e) lamp = Math.max(lamp, e - (Math.abs(dx) + Math.abs(dy) + Math.abs(dz)))
        }
    // a light in either hand lights the arm too
    const held = Math.max(heldGlow(this.heldId), heldGlow(this.offId)) * HELD_SHARE
    this.exposureTarget = Math.max(open ? 1 : 0.18, Math.max(lamp, held) / 15)
  }

  update(dt: number, s: HandState) {
    this.root.visible = s.visible
    this.offRoot.visible = s.visible
    if (!s.visible) return
    // the avatar's arm arrives a moment after its look
    if (this.avatar && !this.armFromAvatar && !this.armRefused && (this.lookTimer += dt) > 0.25) {
      this.lookTimer = 0
      this.pickArm()
    }
    this.setHeld(s.heldId)
    this.setOff(s.offId)
    if ((this.lightTimer -= dt) <= 0) {
      this.lightTimer = 0.25
      this.measureLight(s.eye)
    }
    this.exposure += (this.exposureTarget - this.exposure) * Math.min(1, dt * 4)
    // a bit softer than the mobs' lights: the arm is right in front of the eye
    this.shade = 0.64 * this.exposure

    // swing: mining keeps it going
    if (s.mining && this.swing >= 1) this.swing = 0
    if (this.swing < 1) this.swing = Math.min(1, this.swing + dt / SWING_TIME)
    if (this.equip < 1) this.equip = Math.min(1, this.equip + dt / EQUIP_TIME)
    // the new item rises fast and settles gently (a straight line stopped dead at the top)
    this.equipDip = (1 - this.equip) * (1 - this.equip)
    // walking bob (Options: Hand Bobbing), a little sway behind the view
    const moving = this.bobbing && s.onGround ? Math.min(1, s.speed / 4.3) : 0
    this.bob += (moving - this.bob) * Math.min(1, dt * 8)
    this.walk += dt * (6 + s.speed * 1.5) * this.bob
    let dyaw = s.yaw - this.lastYaw
    if (dyaw > Math.PI) dyaw -= Math.PI * 2
    if (dyaw < -Math.PI) dyaw += Math.PI * 2
    this.swayX += (Math.max(-0.4, Math.min(0.4, (s.pitch - this.lastPitch) * 3)) - this.swayX) * Math.min(1, dt * 10)
    this.swayY += (Math.max(-0.4, Math.min(0.4, dyaw * 3)) - this.swayY) * Math.min(1, dt * 10)
    this.lastYaw = s.yaw
    this.lastPitch = s.pitch
    this.swayX *= 1 - Math.min(1, dt * 6)
    this.swayY *= 1 - Math.min(1, dt * 6)

    // the strike: fast out (its peak a quarter of the way in), slow back. sp: in towards the crosshair and
    // the forward pitch; s2: up while striking, then a dip on the way back; s1: the reach forward
    const p = this.swing
    const sp = Math.sin(Math.sqrt(p) * Math.PI)
    const s1 = Math.sin(p * Math.PI)
    const s2 = Math.sin(Math.sqrt(p) * Math.PI * 2)
    // the whole hand: walking bob, the dip when the item changes, the strike's path
    this.root.position.set(
      -sp * SWING_IN + Math.sin(this.walk) * 0.025 * this.bob,
      s2 * 0.06 - Math.abs(Math.cos(this.walk)) * 0.035 * this.bob - this.equipDip * 0.4,
      -s1 * 0.1
    )
    // about the shoulder: the arm reaches up and in towards the crosshair, and sways behind the view
    this.pivot.rotation.set(sp * 0.08 - s1 * 0.05 + this.swayX * 0.5, sp * 0.18 - this.swayY * 0.5, sp * 0.08, 'YXZ')
    // about the fist: the item pitches forward (its tip towards the crosshair) and comes back up
    TMP_Q.setFromAxisAngle(CHOP_AXIS, -sp * SWING_PITCH * (this.item?.flat ? 1 : 0.6))
    this.itemHolder.quaternion.multiplyQuaternions(TMP_Q, this.itemRest)

    // a held right-click: blend into its pose and out again
    if (s.use) this.useKind = s.use
    this.useBlend += ((s.use ? 1 : 0) - this.useBlend) * Math.min(1, dt * 12)
    const u = this.useBlend
    // the off hand: its own walking bob (not the main hand's swing or pose), dips with the main hand's change
    this.offRoot.position.set(-Math.sin(this.walk) * 0.02 * this.bob, -Math.abs(Math.cos(this.walk)) * 0.03 * this.bob - this.equipDip * 0.08, 0)
    this.offHolder.position.x = this.offX
    this.offHolder.position.y = this.offY
    if (u > 0.002) {
      const r = this.root.position
      const k = this.useKind
      if (k === 'eat') {
        // to the mouth, bobbing with each bite
        const E = this.pose.eat
        const chew = Math.abs(Math.sin(s.useTime * 15)) * 0.03 * u
        r.x += E.x * u
        r.y += E.y * u + chew
        r.z += E.z * u
        this.pivot.rotation.x += E.pitch * u
        this.pivot.rotation.y += E.yaw * u
      } else if (k === 'bow') {
        // pulled in towards the middle and back a little; trembling at full draw
        const B = this.pose.bow
        const d = s.draw
        const shake = d >= 1 ? Math.sin(s.useTime * 57) * 0.004 : 0
        r.x += B.x * u + shake
        r.y += B.y * u + shake * 0.6
        r.z += (B.z + d * B.draw) * u
        this.pivot.rotation.y += B.yaw * u
        this.pivot.rotation.z += B.roll * u
      }
    }
  }


  /** shown for a moment so the world's shader warm-up compiles the hand's materials too */
  setWarm(on: boolean) {
    if (on) this.prepare(true)
    this.root.visible = this.offRoot.visible = on
  }

  /** before the world is drawn: in front of the world camera, drawn last over a cleared depth buffer */
  prepare(force = false) {
    if (!this.root.visible && !force) return
    this.frame++
    const size = this.renderer.getSize(TMP_SIZE)
    const aspect = size.x / Math.max(1, size.y)
    if (Math.abs(this.camera.aspect - aspect) > 1e-3) {
      this.camera.aspect = aspect
      this.camera.updateProjectionMatrix()
      this.fit = Math.min(1, aspect / WIDE)
      this.applyPose()
    }
    // the world camera's view, then x / y scaled so the hand looks as through its own 70 degree view
    // (same aspect, so one factor: the ratio of the two focal lengths)
    const cam = this.worldCamera
    cam.updateMatrixWorld()
    const k = Math.tan((cam.fov * Math.PI) / 360) / Math.tan((this.camera.fov * Math.PI) / 360)
    this.anchor.matrix.copy(cam.matrixWorld).multiply(TMP_M.makeScale(k, k, 1))
    this.anchor.matrixWorldNeedsUpdate = true
    const shadeChanged = Math.abs(this.shade - this.shownShade) > 0.004
    if (shadeChanged) this.shownShade = this.shade
    this.shadeNow = shadeChanged
    this.root.traverse(this.dress)
    this.offRoot.traverse(this.dress)
  }

  private shadeNow = false
  /** every mesh of the hand: last in the frame, over cleared depth, no fog, the world's light scaled */
  private readonly dress = (o: THREE.Object3D) => {
    const m = o as THREE.Mesh
    if (!m.isMesh) return
    if (m.renderOrder !== HAND_ORDER) {
      // the transparent list is drawn after everything else (world, water, glass, particles); with no
      // blending it looks just as opaque
      m.renderOrder = HAND_ORDER
      m.frustumCulled = false
      m.onBeforeRender = this.clearDepth
    }
    const mat = m.material as THREE.MeshLambertMaterial
    if (!mat.userData.hand) {
      handDressed(mat).needsUpdate = true
      mat.color.setScalar(this.shownShade)
    } else if (this.shadeNow) mat.color.setScalar(this.shownShade)
  }

  /** the first hand mesh drawn in a frame clears the world's depth (the hand never sinks into a wall) */
  private readonly clearDepth = () => {
    if (this.clearedAt === this.frame) return
    this.clearedAt = this.frame
    this.renderer.state.buffers.depth.setMask(true)
    this.renderer.clearDepth()
  }
}

const HAND_ORDER = 1e9
/** a material as the hand draws it: in the transparent list (after the world), with no blending (it looks opaque), no fog */
const handDressed = <M extends THREE.MeshLambertMaterial>(mat: M) => {
  mat.userData.hand = true
  mat.transparent = true
  mat.blending = THREE.NoBlending
  mat.fog = false
  return mat
}
const TMP_M = new THREE.Matrix4()

const TMP_SIZE = new THREE.Vector2()
const TMP_V = new THREE.Vector3()
const TMP_Q = new THREE.Quaternion()
const DOWN = new THREE.Vector3(0, -1, 0)
