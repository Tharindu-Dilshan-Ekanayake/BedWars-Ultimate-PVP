/**
 * Local player: input, physics (control/physics.ts), mining, placing, using
 * items, survival damage sources (fall, drowning, lava, cactus).
 *
 * Combat (rules in sim/combat.ts): a swing charges up again after each one (the attack indicator),
 * a fully charged hit while falling is critical, right-click held draws a bow / raises a shield /
 * eats (1.6 s). Touch screens: a tap on a mob hits it, a tap draws the bow and the next lets it go,
 * a tap raises / lowers the shield, a tap starts eating (it finishes by itself).
 *
 * The camera is the player's eye; `pos` is the feet. Physics only runs while
 * `active` (a world is loaded and the game has started), so nothing happens
 * to the player in the title menu.
 */
import * as THREE from 'three'
import PointerLockControls from './pointerLock'
import Player, { Mode } from '../player'
import VoxelTerrain from '../voxel'
import BlockHighlight from '../voxel/highlight'
import Audio from '../audio'
import { isMobile } from '../utils'
import Inventory from '../inventory'
import Survival from '../survival'
import { getItem } from '../items'
import { moveBody, liquidAt, touchingCactus, boxBlocked, hasSupport, supportBlock, type Body } from './physics'
import { STEP_EVERY, STEP_FIRST, stepKindOf } from '../audio/underfoot'
import { STEP_KINDS } from '../audio/sfx'
import {
  B,
  BLOCK_DEFS,
  REPLACEABLE,
  SOLID,
  breakSeconds,
  furnaceFacing,
  chestFacing,
  isBed,
  bedFoot,
  isFarmland,
  lookFacing,
  bedPartner,
  isChest,
  isFurnace,
  ITEM_TO_BLOCK,
  canStand,
  useAction,
  MERGE,
  PARTNER_DY,
  TOGGLE
} from '../../../server/src/sim/blocks.ts'
import { BIG_PART, KIND_CODE, MODEL_PART, SHAPE_FACING, SHAPE_KIND, SHAPE_OPEN, SHAPE_TOP, TURN_FIRST, WALL_ONLY, bigPaintingParts, isSign, modelParts, shapeVariant, turnedId } from '../../../server/src/sim/shapes.ts'
import { CIRCUIT_KIND, circuitPlace } from '../../../server/src/sim/circuits.ts'
import { isRail } from '../../../server/src/sim/rails.ts'
import { enchLevel, protectionFactor, skySet, wornLevel } from '../../../server/src/sim/enchant.ts'
import { effectLevel, jumpBonus, miningFactor, speedFactor } from '../../../server/src/sim/effects.ts'
import { EYE_HEIGHT, PLAYER_HALF_WIDTH, PLAYER_HEIGHT } from '../../../server/src/sim/constants.ts'
import { BACKPACK, durabilityOf } from '../../../server/src/sim/items.ts'
import { ITEM_REGISTRY } from '../../../server/src/sim/content/index.ts'
import { CRIT_CHARGE, bowPower, chargeOf } from '../../../server/src/sim/combat.ts'
import { DIRS } from '../../../server/src/sim/shapes.ts'
import { FURNACE_BASE, LIQUID, isCampfire, isContainer, isLadder } from '../../../server/src/sim/blocks.ts'
import type { ItemStack } from '../inventory'
import { actionsOfEvent, type Action } from '../keybinds'
import { waterPush } from '../../../server/src/sim/water.ts'

const GRAVITY = 32
/** footsteps on a ladder: a rung every this far (up, down or across), like the classic games */
const LADDER_EVERY = 1.67
const LADDER_STEP = STEP_KINDS.indexOf('wood')
/** a drop this high (blocks) lands with a thud: a jump's landing (its top is 1.25 up), a fall */
const LAND_DROP = 1.1
/** a drop this high lands with a cartoon bonk too (audio/effects.ts: the funny sounds) */
const BONK_DROP = 4
/** in another player (a teleport, a respawn, their step into us), we ease out at this speed (blocks / s) */
const PART_SPEED = 2.5
const JUMP_VELOCITY = 8.95 // 1.25 blocks
const TERMINAL = 78.4
/** the fall speed a full skymond set holds a player to (blocks / s; Feather Fall: 2) */
const SKY_FALL = 7
/** blocks a right-click uses to cross between the world and a realm (the world decides where to) */
/** blocks / s: a quarter faster than the classic 4.317 / 5.612 (players asked for brisker movement) */
const WALK = 5.4
const SPRINT = 7.0
const SNEAK = 1.31
/** the longest physics step (s): longer frames run several */
const MAX_STEP = 0.05
/** a teleport further than this (blocks, along x or z) may land where the land is not drawn yet (onFar) */
const FAR_JUMP = 16
/** how deep inside blocks the body must be to count as stuck (a brush against a wall is not) */
const UNSTICK_INSET = 0.05
/** small push-out distances tried first, shortest first, and their directions (up first) */
const NUDGES = [0.06, 0.12, 0.2, 0.3, 0.45, 0.6]
const NUDGE_DIRS = [[0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]] as const
const FLY = 10.92
const FLY_SPRINT = 21.6
const REACH = 4.5
/** blocks / s flowing water carries the player */
const WATER_CURRENT = 1.6
const ENTITY_REACH = 3.5
const AIR_MAX = 15 // seconds of breath
const SNEAK_EYE = 1.32
/** eating takes this long (Java: 32 ticks) */
const EAT_TIME = 1.6
/** walking speed while drawing a bow, holding a shield up or eating (Java: 20 %) */
const USE_SLOW = 0.25
/** the bow zooms the view in by up to this much at full draw */
const BOW_ZOOM = 0.12

/** what a held item does on a held right-click ('bow' | 'shield'), from the registry */
const itemUse = (id: string | null | undefined) => (id ? ITEM_REGISTRY.get(id)?.use : undefined)
const isArmor = (id: string | null | undefined) => !!id && !!ITEM_REGISTRY.get(id)?.armor
/** a worn item about to break (a few uses left): its going is a snap */
const nearBreak = (s: ItemStack | null | undefined) => !!s && s.damage !== undefined && s.damage >= durabilityOf(s.id) - 4

// scratch (no allocation per frame)
const CENTER = new THREE.Vector2(0, 0)
/** touch aim assist: the view turns towards the creature struck (reused, no allocation) */
const turnEuler = new THREE.Euler(0, 0, 0, 'YXZ')
const look = new THREE.Vector3()
/** a 2 x 2 painting's other parts (bigPaintingParts) */
const partsTmp: number[] = []

export type BlockAction = (x: number, y: number, z: number, id: number, tool: string | null) => void

export default class Control {
  constructor(scene: THREE.Scene, camera: THREE.PerspectiveCamera, player: Player, terrain: VoxelTerrain, audio: Audio) {
    this.scene = scene
    this.camera = camera
    this.player = player
    this.terrain = terrain
    this.audio = audio
    this.control = new PointerLockControls(camera, document.body)
    this.highlight = new BlockHighlight(scene, (x, y, z) => terrain.getBlock(x, y, z))
    this.raycaster.far = ENTITY_REACH
    this.initEventListeners()
  }

  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  player: Player
  terrain: VoxelTerrain
  audio: Audio
  control: PointerLockControls
  highlight: BlockHighlight
  raycaster = new THREE.Raycaster()
  inventory = new Inventory()
  survival = new Survival()

  /** physics + interaction run only while true */
  active = false
  /** single player pause menu: everything frozen */
  paused = false

  body: Body = { x: 8, y: 80, z: 8, vx: 0, vy: 0, vz: 0, onGround: false, hitWall: false, hitCeiling: false }

  // input state
  keys = { forward: false, back: false, left: false, right: false, jump: false, sneak: false, sprint: false, flyDown: false }
  /** touch thumbstick: x right, y forward, -1..1 (used while `active`) */
  stick = { x: 0, y: 0, active: false }
  private lastForwardTap = 0
  /** a block of the world (for helpers that take a lookup) */
  private getBlockAt = (x: number, y: number, z: number) => this.terrain.getBlock(x, y, z)
  /** the Sprint key (Shift) is down / forward was double-tapped: either one runs (keys.sprint) */
  private sprintHeld = false
  private sprintTap = false
  sprinting = false

  // environment
  inWater = false
  inLava = false
  eyeInWater = false
  eyeInLava = false
  air = AIR_MAX
  private drownTimer = 0
  private eyeHeight = EYE_HEIGHT
  /**
   * Stepping up onto a slab or a stair lifts the body up to 0.6 at once; the eye follows over about a
   * tenth of a second instead of jumping (this is how far below the body's eye it still is, eased to 0)
   */
  private stepOffset = 0
  private fallStart = 0
  private wasAirborne = false
  private lastTime = performance.now()

  // targeting / mining
  target = { x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, id: 0, distance: 0, valid: false }
  mining = false
  /** world seconds (status effects end by it; the world sets it) */
  now: () => number = () => 0
  /** content phase 9: a splash potion is thrown along (dx, dy, dz) */
  onThrow: ((dx: number, dy: number, dz: number) => void) | null = null
  /** an instant effect from a drink (Healing, Harming, Saturation) */
  onInstant: ((effect: string, amount: number) => void) | null = null
  private miningProgress = 0
  private miningKey = ''
  private breakCooldown = 0
  private placeInterval?: ReturnType<typeof setInterval>
  attackCd = 0
  /** a held right-click in progress: drawing the bow, holding a shield up, eating ('' = none) */
  using: '' | 'bow' | 'shield' | 'eat' = ''
  /** seconds into it */
  useTime = 0
  private useSlot = -1
  private useId = ''
  private biteTimer = 0
  private baseFov = 70
  /** the speed FOV: a little wider while sprinting or flying fast (eased in and out; a share of the FOV) */
  private speedFov = 0
  /** Options: Speed FOV */
  speedFovOn = true
  /**
   * Boxity events (knobs, main.ts sets them; 1 = as usual): walking and running speed, jump height,
   * gravity (lower: floatier jumps, slower falls, a fall hurts as from that much lower), mining speed,
   * the share of fall damage taken. The same in single player and multiplayer.
   */
  readonly rules = { moveSpeed: 1, jumpPower: 1, gravity: 1, miningSpeed: 1, fallDamage: 1 }
  /** when the arm last swung (ms): the next hit charges up from there */
  private swungAt = 0
  // a worn tool / armour piece about to break (its going plays a snap)
  private heldWorn = false
  private heldSlot = -1
  private equipWorn = [false, false, false, false, false]

  // hooks (wired by the world / UI)
  onBreak: BlockAction | null = null
  /** a block the player mined broke (bits fly: particles) */
  onBroken: ((x: number, y: number, z: number, id: number) => void) | null = null
  /** the player stands in the world after a (re)spawn (the chunks round them in) */
  onPlayable: (() => void) | null = null
  /** a block was put down (the dust round its foot) */
  onPlaced: ((x: number, y: number, z: number, id: number) => void) | null = null
  /** creative: the middle mouse button on a block (its item into the hotbar) */
  onPickBlock: ((id: number) => void) | null = null
  private stepDist = 0
  private digTimer = 0
  onPlace: BlockAction | null = null
  /**
   * Build Ground: may the player build, break or use things at block column (x, z)? (null: everywhere). The
   * server decides; this keeps a refused block from flickering in and says why at once (onRefused).
   */
  mayEdit: ((x: number, z: number) => boolean) | null = null
  /** a block the player may not touch was mined, placed or used (Build Ground: off the ground) */
  onRefused: (() => void) | null = null
  onOpenCrafting: (() => void) | null = null
  /** a sign to write on (put up, or right-clicked) */
  onEditSign: ((x: number, y: number, z: number) => void) | null = null
  onOpenBackpack: (() => void) | null = null
  onOpenChest: ((x: number, y: number, z: number) => void) | null = null
  /** content phase 11: a cart item used on a rail; riding a cart (where it is: the world sets it each frame) */
  onPlaceCart: ((x: number, y: number, z: number) => void) | null = null
  riding: { x: number; y: number; z: number } | null = null
  /**
   * the other players near, solid to us (multiplayer; main wires the remote players' list): for each of
   * the first `count`, x, feet, z and height
   */
  others: { data: Float32Array; count: number } | null = null
  /** where falling out of the world brings the player (Build Ground: the lobby); null: the sky above */
  voidSpot: { x: number; y: number; z: number } | null = null
  /** content phase 12: gliding on glider wings; the jump key as it was last frame */
  gliding = false
  private jumpWas = false
  onRidePush: ((push: [number, number] | null) => void) | null = null
  onDismount: (() => void) | null = null
  /** right-click a bed (respawn point, sleep at night) */
  /** right-click a block with a hoe / bone meal: true when something happened */
  onUse: ((x: number, y: number, z: number) => boolean) | null = null
  /** landed on farmland from a jump or fall: it turns back into dirt (the world decides) */
  onTrample: ((x: number, y: number, z: number) => void) | null = null
  /** the arm swings (mining, placing, using): the first-person hand plays it */
  onSwing: (() => void) | null = null
  /** left click: true when a mob under the crosshair within maxDistance took the hit (crit: falling, fully charged) */
  onAttack: ((raycaster: THREE.Raycaster, maxDistance: number, crit: boolean, assist: boolean) => boolean) | null = null
  /**
   * touch: actions come from the screen itself (tap = use / place, hold = mine / attack) instead of the
   * Attack and Use buttons (then a tap on the world only looks)
   */
  tapActions = false
  /** touch aim assist: turning towards (yaw, pitch) for `turnLeft` more seconds */
  private turnYaw = 0
  private turnPitch = 0
  private turnLeft = 0
  /** let go of a drawn bow: the look direction and the draw (0..1) */
  onShoot: ((dx: number, dy: number, dz: number, power: number) => void) | null = null
  /** a shield goes up / down */
  onGuard: ((on: boolean) => void) | null = null
  /** right-click with armour: put it on */
  onWear: (() => void) | null = null
  /** right-click on the mob under the crosshair (feed, tame, shear, sit): true when it was used */
  onUseMob: ((raycaster: THREE.Raycaster, maxDistance: number) => boolean) | null = null
  /** a bucket used at a cell (scoop up / pour); true when something happened */
  onBucket: ((x: number, y: number, z: number) => boolean) | null = null
  /** eat the held food (the world uses it up); returns its values or null */
  /** digging at a block: a few chips off its face (nx, ny, nz: the face's normal) */
  onDig: ((x: number, y: number, z: number, id: number, nx: number, ny: number, nz: number) => void) | null = null
  private chipTimer = 0
  onEat: (() => { hunger: number; saturation: number; instant?: { id: string; amp: number; scale: number }[] } | null) | null = null

  // ------------------------------------------------------------ keys

  /** keyboard: the key's actions (Options > Key Binds, keybinds.ts) */
  setMovementHandler = (e: { key: string; code?: string; repeat?: boolean }) => {
    if (e.repeat) return
    for (const a of actionsOfEvent(e)) this.press(a)
  }

  resetMovementHandler = (e: { key: string; code?: string; repeat?: boolean }) => {
    for (const a of actionsOfEvent(e)) this.release(a)
  }

  /** an action starts (a key or a touch button) */
  press(a: Action) {
    switch (a) {
      case 'forward': {
        const now = performance.now()
        if (!this.keys.forward && now - this.lastForwardTap < 300) this.sprintTap = true
        this.lastForwardTap = now
        this.keys.forward = true
        this.keys.sprint = this.sprintHeld || this.sprintTap
        break
      }
      case 'back':
        this.keys.back = true
        break
      case 'left':
        this.keys.left = true
        break
      case 'right':
        this.keys.right = true
        break
      case 'jump': {
        // creative: jump twice quickly to fly, twice again to drop (landing also ends it)
        const t = performance.now()
        if (this.inventory.infinite && this.active && !this.survival.dead && t - this.jumpTapAt < 320) {
          this.setFlying(this.player.mode !== Mode.flying)
          this.jumpTapAt = 0
        } else this.jumpTapAt = t
        this.keys.jump = true
        break
      }
      case 'sneak':
        this.keys.sneak = true
        break
      case 'flyDown':
        this.keys.flyDown = true
        break
      case 'sprint':
        this.sprintHeld = true
        this.keys.sprint = true
        break
    }
  }

  /** sitting on a chair: the chair's cell (null: not sitting); jump or sneak stands up */
  sitting: { x: number; y: number; z: number } | null = null
  /** sat down / stood up (the screen says how to get up) */
  onSit: ((on: boolean) => void) | null = null

  /** sit on the chair at (x, y, z): not while flying or riding, nor with something solid over the seat */
  sit(x: number, y: number, z: number) {
    if (this.flying || this.riding || this.survival.dead || SOLID[this.terrain.getBlock(x, y + 1, z)]) return
    this.sitting = { x, y, z }
    this.keys.jump = this.keys.sneak = false
    this.audio.playSound('wood')
    this.onSit?.(true)
  }

  /** get up: in front of the chair when there is room, else on top of it */
  standUp() {
    const s = this.sitting
    if (!s) return
    this.sitting = null
    const [dx, dz] = DIRS[SHAPE_FACING[this.terrain.getBlock(s.x, s.y, s.z)] ?? 0]
    const fx = s.x - dx
    const fz = s.z - dz
    const free = (x: number, y: number, z: number) => !SOLID[this.terrain.getBlock(x, y, z)]
    if (free(fx, s.y, fz) && free(fx, s.y + 1, fz)) this.teleport(fx + 0.5, s.y, fz + 0.5)
    else this.teleport(s.x + 0.5, s.y + 1, s.z + 0.5)
    this.onSit?.(false)
  }

  /** creative flight on or off (jump rises, sneak goes down; see update) */
  setFlying(on: boolean) {
    if ((this.player.mode === Mode.flying) === on) return
    this.player.setMode(on ? Mode.flying : Mode.walking)
    this.fallStart = this.body.y
    // a slide whistle up, and down again
    this.audio.playEffect(on ? 'whee' : 'whoop', (Math.random() - 0.5) * 200)
    this.onFly?.(on)
  }
  get flying() {
    return this.player.mode === Mode.flying
  }
  /** flight started or ended (the screen says so) */
  onFly: ((on: boolean) => void) | null = null
  private jumpTapAt = 0

  /** an action ends */
  release(a: Action) {
    switch (a) {
      // letting go of forward ends a double-tap run; Shift still held keeps running on the next press
      case 'forward':
        this.keys.forward = false
        this.sprintTap = false
        this.keys.sprint = this.sprintHeld
        break
      case 'back':
        this.keys.back = false
        break
      case 'left':
        this.keys.left = false
        break
      case 'right':
        this.keys.right = false
        break
      case 'jump':
        this.keys.jump = false
        break
      case 'sneak':
        this.keys.sneak = false
        break
      case 'flyDown':
        this.keys.flyDown = false
        break
      // Shift is held to run: letting go walks again
      case 'sprint':
        this.sprintHeld = false
        this.keys.sprint = this.sprintTap
        break
    }
  }

  private releaseKeys() {
    for (const k in this.keys) (this.keys as Record<string, boolean>)[k] = false
    this.sprintHeld = this.sprintTap = false
  }

  // ------------------------------------------------------------ mouse

  mousedownHandler = (e: { button: number; preventDefault: () => void }) => {
    e.preventDefault()
    if (!this.active || this.survival.dead) return
    if (e.button === 0) {
      // no swinging while drawing / blocking / eating (a touch hold stops it and goes on)
      if (this.using) {
        if (!isMobile) return
        this.endUse(false)
      }
      // hit a mob in reach (closer than the targeted block), otherwise mine
      if (this.tryAttack()) return
      this.onSwing?.()
      this.swungAt = performance.now()
      this.mining = true
      this.miningProgress = 0
      this.miningKey = ''
    } else if (e.button === 1) {
      // creative: the middle button picks the targeted block into the hotbar
      if (this.survival.creative && this.target.valid) this.onPickBlock?.(this.target.id)
    } else if (e.button === 2) {
      if (isMobile && this.using) {
        // touch: the next tap lets the bow go / lowers the shield (eating finishes by itself)
        if (this.using !== 'eat') this.endUse(true)
        return
      }
      // a mob that wants what we hold (food, bones, shears) or our own wolf: use it on the mob
      if (this.tryUseMob()) return
      // touch: a tap on a mob hits it
      if (isMobile && this.tapActions && this.tryAttack()) return
      if (this.startHeldUse()) return
      this.useItem()
      if (!isMobile && !this.placeInterval && !this.using) this.placeInterval = setInterval(() => this.useItem(), 250)
    }
  }

  mouseupHandler = (e?: { button: number }) => {
    if (!e || e.button === 0) {
      this.mining = false
      this.miningProgress = 0
      this.highlight.setProgress(0)
    }
    if (!e || e.button === 2) {
      this.placeInterval && clearInterval(this.placeInterval)
      this.placeInterval = undefined
      // a mouse lets go on release; touch screens toggle (and a lost pointer lock just stops)
      if (e) this.endUse(true)
      else if (!isMobile) this.endUse(false)
    }
  }

  // ------------------------------------------------------------ combat

  /** 0..1: how charged the next swing is (the attack indicator under the crosshair) */
  get attackCharge() {
    return chargeOf((performance.now() - this.swungAt) / 1000, this.inventory.held?.id)
  }

  /** 0..1: how far the bow is drawn */
  get bowDraw() {
    return this.using === 'bow' ? bowPower(this.useTime) : 0
  }

  /**
   * how far a creature can be struck / used: the reach, or less when a block is in the way. Blocks you
   * walk through (grass, flowers, crops, torches) don't count: a zombie in tall grass can be hit.
   */
  private entityReach() {
    const t = this.target
    return t.valid && SOLID[t.id] ? Math.min(ENTITY_REACH, t.distance) : ENTITY_REACH
  }

  /** hit the mob under the crosshair (closer than the targeted block); false when there is none */
  private tryAttack() {
    if (this.attackCd > 0 || !this.onAttack) return false
    const charge = this.attackCharge
    this.raycaster.setFromCamera(CENTER, this.camera)
    const maxD = this.entityReach()
    const b = this.body
    const crit = charge >= CRIT_CHARGE && !b.onGround && b.vy < 0 && !this.inWater && !this.inLava && this.player.mode !== Mode.flying
    if (!this.onAttack(this.raycaster, maxD, crit, isMobile)) return false
    this.swungAt = performance.now()
    this.attackCd = 0.08
    this.survival.exhaust(0.1)
    this.audio.playEffect(crit ? 'crit' : 'hit')
    this.onSwing?.()
    return true
  }

  // ------------------------------------------------------------ touch buttons (ui/joystick)

  /** the Attack button: like holding the left mouse button (mine the block, or strike) */
  attackDown() {
    this.mousedownHandler({ button: 0, preventDefault() {} })
  }
  attackUp() {
    this.mouseupHandler({ button: 0 })
  }
  /** Attack held, not mining: strike again once the swing is fully charged (a creature in reach) */
  strikeIfReady() {
    if (this.mining || this.using || this.survival.dead || this.attackCharge < 0.95) return false
    return this.tryAttack()
  }
  /** the Use button: like the right mouse button (place, use, eat, draw the bow, raise the shield) */
  useDown() {
    this.mousedownHandler({ button: 2, preventDefault() {} })
  }
  useUp() {
    if (this.using) this.mouseupHandler({ button: 2 })
  }
  /** Use held: place again (building a wall or a bridge), unless something is being used */
  useAgain() {
    if (this.using || this.survival.dead || !this.active || this.paused) return
    this.useItem()
  }

  /** touch aim assist: turn the view towards (x, y, z) over a moment */
  faceToward(x: number, y: number, z: number) {
    const p = this.camera.position
    const dx = x - p.x
    const dy = y - p.y
    const dz = z - p.z
    this.turnYaw = Math.atan2(-dx, -dz)
    this.turnPitch = Math.atan2(dy, Math.hypot(dx, dz))
    this.turnLeft = 0.15
  }
  private updateTurn(dt: number) {
    if (this.turnLeft <= 0) return
    const k = Math.min(1, dt / this.turnLeft)
    this.turnLeft -= dt
    turnEuler.setFromQuaternion(this.camera.quaternion)
    let dy = this.turnYaw - turnEuler.y
    dy = Math.atan2(Math.sin(dy), Math.cos(dy))
    turnEuler.y += dy * k
    turnEuler.x += (Math.max(-1.4, Math.min(1.4, this.turnPitch)) - turnEuler.x) * k
    this.camera.quaternion.setFromEuler(turnEuler)
  }

  /** right-click on a mob (closer than the targeted block) */
  private tryUseMob() {
    if (!this.onUseMob) return false
    this.raycaster.setFromCamera(CENTER, this.camera)
    const maxD = this.entityReach()
    if (!this.onUseMob(this.raycaster, maxD)) return false
    this.onSwing?.()
    return true
  }

  /** knocked away from (x, z): h blocks/s sideways, v up (a hit, an explosion, a blocked blow) */
  knockback(fromX: number, fromZ: number, h: number, v: number) {
    const b = this.body
    if (this.player.mode === Mode.flying || this.survival.dead) return
    let dx = b.x - fromX
    let dz = b.z - fromZ
    const l = Math.hypot(dx, dz)
    if (l < 0.01) {
      const a = Math.random() * Math.PI * 2
      dx = Math.cos(a)
      dz = Math.sin(a)
    } else {
      dx /= l
      dz /= l
    }
    b.vx = b.vx * 0.5 + dx * h
    b.vz = b.vz * 0.5 + dz * h
    if (v > 0 && !this.inWater) b.vy = Math.max(b.vy, v)
  }

  /** where a bucket acts: an empty one on the first liquid (or full cauldron) along the view, a full one on a cauldron or beside the block */
  private bucketCell(held: string): [number, number, number] | null {
    const t = this.target
    const full = B.water_cauldron_1 + 2
    // a glass bottle dips into any cauldron with water, else water like an empty bucket
    if (held === 'glass_bottle' && t.valid && t.id >= B.water_cauldron_1 && t.id <= full) return [t.x, t.y, t.z]
    if (held === 'glass_bottle') held = 'bucket'
    if (held !== 'bucket') {
      if (!t.valid) return null
      if (t.id === B.cauldron || (t.id >= B.water_cauldron_1 && t.id <= full)) return [t.x, t.y, t.z]
      return [t.x + t.nx, t.y + t.ny, t.z + t.nz]
    }
    // a full cauldron, or Soaked Moss to squeeze out (a glass bottle does nothing to it: bucketUse)
    if (t.valid && (t.id === full || t.id === B.soaked_moss)) return [t.x, t.y, t.z]
    // march along the view (liquids are not targeted) until a liquid or the targeted block
    this.camera.getWorldDirection(look)
    const eye = this.camera.position
    const far = t.valid ? t.distance : REACH
    for (let d = 0.2; d <= far; d += 0.1) {
      const x = Math.floor(eye.x + look.x * d)
      const y = Math.floor(eye.y + look.y * d)
      const z = Math.floor(eye.z + look.z * d)
      if (LIQUID[this.terrain.getBlock(x, y, z)]) return [x, y, z]
    }
    return null
  }

  /** a footstep on what the body stands on (`loud`, `rate`: a landing's thud); nothing under it: none */
  private footstep(b: Body, loud: number, rate: number) {
    const kind = stepKindOf(supportBlock(this.terrain, b.x, b.y, b.z))
    if (kind >= 0) this.audio.playStep(kind, loud, rate)
  }

  /** the body is in a ladder's cell (feet or middle) */
  private onLadder() {
    const b = this.body
    const x = Math.floor(b.x)
    const z = Math.floor(b.z)
    return isLadder(this.terrain.getBlock(x, Math.floor(b.y + 0.1), z)) || isLadder(this.terrain.getBlock(x, Math.floor(b.y + 1), z))
  }

  private hasArrows() {
    const inv = this.inventory
    // creative: the bow needs no arrows
    if (inv.infinite || inv.offhand?.id === 'arrow') return true
    // a plain loop: checked every frame while drawing
    for (let i = 0; i < inv.slots.length; i++) if (inv.slots[i]?.id === 'arrow') return true
    return false
  }

  /** the targeted block opens or is used by a right-click (that comes before a bow or shield) */
  private targetOpens() {
    const t = this.target
    return t.valid && (t.id === B.crafting_table || isContainer(t.id))
  }

  /** a bow (with arrows) draws, a shield goes up: in the hand, or in the off hand when the hand has no use */
  private startHeldUse() {
    if (this.targetOpens()) return false
    const inv = this.inventory
    const use = itemUse(inv.held?.id)
    if (use === 'bow') {
      if (this.hasArrows()) this.beginUse('bow')
      return true
    }
    // potions and milk: drunk like food is eaten; splash potions fly at once
    if (use === 'drink') {
      this.beginUse('eat')
      return true
    }
    if (use === 'throw') {
      this.camera.getWorldDirection(look)
      this.onThrow?.(look.x, look.y + 0.12, look.z)
      this.audio.playEffect('shoot')
      this.onSwing?.()
      return true
    }
    if (use === 'shield') {
      this.beginUse('shield')
      return true
    }
    if (itemUse(inv.offhand?.id) !== 'shield') return false
    // the off hand's shield: only when the held item does nothing here
    const def = getItem(inv.held?.id)
    if (def && (ITEM_TO_BLOCK.has(def.id) || def.food || def.id === BACKPACK || isArmor(def.id))) return false
    const t = this.target
    if (t.valid && useAction(t.id, def?.id, t.x, t.y, t.z, (x, y, z) => this.terrain.getBlock(x, y, z))) return false
    this.beginUse('shield')
    return true
  }

  private beginUse(kind: 'bow' | 'shield' | 'eat') {
    this.using = kind
    this.useTime = 0
    this.useSlot = this.inventory.selected
    this.useId = this.inventory.held?.id ?? ''
    this.biteTimer = 0.25
    this.mining = false
    if (kind === 'bow') {
      this.baseFov = this.camera.fov / (1 + this.speedFov)
      this.audio.playEffect('draw')
    }
    if (kind === 'shield') this.onGuard?.(true)
  }

  /** Options: FOV (a drawn bow zooms in from it) */
  setFov(fov: number) {
    this.baseFov = fov
    if (this.using === 'bow') return
    this.camera.fov = fov * (1 + this.speedFov)
    this.camera.updateProjectionMatrix()
  }

  /** stop drawing / blocking / eating; release: a drawn bow shoots */
  private endUse(release: boolean) {
    const kind = this.using
    if (!kind) return
    this.using = ''
    if (kind === 'bow') {
      this.camera.fov = this.baseFov * (1 + this.speedFov)
      this.camera.updateProjectionMatrix()
      const power = bowPower(this.useTime)
      if (release && power >= 0.1 && !this.survival.dead) {
        this.camera.getWorldDirection(look)
        this.onShoot?.(look.x, look.y, look.z, power)
        this.audio.playEffect('shoot')
      }
    }
    if (kind === 'shield') this.onGuard?.(false)
  }

  /** stop whatever the right-click was doing (a screen opened, the world closed) */
  cancelUse() {
    this.endUse(false)
  }

  /**
   * sprinting widens the view a little (7 %), fast flight more (14 %), eased in and out so speed is felt,
   * not jolted (Options: Speed FOV). The projection is touched only while it changes.
   */
  private updateSpeedFov(dt: number) {
    const b = this.body
    const moving = b.vx * b.vx + b.vz * b.vz > 9
    const want = this.speedFovOn && moving && this.sprinting ? (this.player.mode === Mode.flying ? 0.14 : 0.07) : 0
    if (want === this.speedFov) return
    this.speedFov += (want - this.speedFov) * (1 - Math.exp(-dt * 6))
    if (Math.abs(want - this.speedFov) < 0.001) this.speedFov = want
    // a drawn bow sets its own zoom
    if (this.using === 'bow') return
    this.camera.fov = this.baseFov * (1 + this.speedFov)
    this.camera.updateProjectionMatrix()
  }

  private updateUse(dt: number) {
    if (!this.using) return
    const inv = this.inventory
    const fromOffhand = this.using === 'shield' && itemUse(inv.held?.id) !== 'shield'
    // the item went (slot switched, broke, used up) or there is nothing left to shoot
    if (
      this.survival.dead ||
      inv.selected !== this.useSlot ||
      (inv.held?.id ?? '') !== this.useId ||
      (fromOffhand && itemUse(inv.offhand?.id) !== 'shield') ||
      (this.using === 'bow' && !this.hasArrows())
    ) {
      this.endUse(false)
      return
    }
    this.useTime += dt
    if (this.using === 'bow') {
      const fov = this.baseFov * (1 - BOW_ZOOM * bowPower(this.useTime))
      if (Math.abs(this.camera.fov - fov) > 0.05) {
        this.camera.fov = fov
        this.camera.updateProjectionMatrix()
      }
    } else if (this.using === 'eat') {
      if ((this.biteTimer -= dt) <= 0) {
        this.biteTimer = 0.21
        this.audio.playEffect('munch')
      }
      if (this.useTime >= EAT_TIME) {
        this.using = ''
        const food = this.onEat?.()
        if (food) {
          if (food.hunger > 0) this.survival.eat(food)
          for (const e of food.instant ?? []) this.onInstant?.(e.id, (e.id === 'instant_health' ? 4 : e.id === 'instant_damage' ? 6 : 4) * 2 ** e.amp)
          this.audio.playEffect('pop')
        }
      }
    }
  }

  /** a tool in the hand or a piece of armour wore out: snap */
  private watchBreaks() {
    const inv = this.inventory
    if (this.heldWorn && inv.selected === this.heldSlot && !inv.held) this.audio.playEffect('snap')
    this.heldWorn = nearBreak(inv.held)
    this.heldSlot = inv.selected
    for (let i = 0; i < 5; i++) {
      if (this.equipWorn[i] && !inv.equip[i]) this.audio.playEffect('snap')
      this.equipWorn[i] = nearBreak(inv.equip[i])
    }
  }

  // ------------------------------------------------------------ actions

  /** right click: open a container, use the held item on a block, eat, or place the held block */
  useItem = () => {
    if (!this.active || this.survival.dead || this.using) return
    const stack = this.inventory.held
    const def = getItem(stack?.id)
    const t = this.target
    const get = (x: number, y: number, z: number) => this.terrain.getBlock(x, y, z)
    // containers open unless sneaking with a block in hand (Java)
    const placingBlock = !!def && ITEM_TO_BLOCK.has(def.id)
    // Build Ground: what stands off the ground (the lobby, the gate) is not anyone's to open or use
    const mine = !t.valid || !this.mayEdit || this.mayEdit(t.x, t.z)
    if (t.valid && !mine && !placingBlock) this.onRefused?.()
    if (t.valid && mine && !(this.keys.sneak && placingBlock)) {
      // a chair: sit on it (sneak + right-click places instead)
      if (SHAPE_KIND[t.id] === KIND_CODE.chair && !this.keys.sneak) {
        this.sit(t.x, t.y, t.z)
        return
      }
      // a sign: write on it
      if (isSign(t.id)) {
        this.onEditSign?.(t.x, t.y, t.z)
        return
      }
      if (t.id === B.crafting_table) {
        this.onOpenCrafting?.()
        return
      }
      if (isContainer(t.id)) {
        this.onOpenChest?.(t.x, t.y, t.z)
        return
      }
    }
    // a cart goes onto the rail looked at
    if (def && (def.id === 'minecart' || def.id === 'chest_minecart' || def.id === 'funnel_minecart')) {
      if (t.valid && isRail(t.id)) {
        this.onPlaceCart?.(t.x, t.y, t.z)
        this.audio.playSound('stone')
        this.onSwing?.()
      }
      return
    }
    // buckets: scoop up the water / lava looked at (or a full cauldron), or pour (into a cauldron, else beside the block)
    if (def && (def.id === 'bucket' || def.id === 'water_bucket' || def.id === 'lava_bucket' || def.id === 'glass_bottle')) {
      const cell = this.bucketCell(def.id)
      // squeezing Soaked Moss out sounds with the squeeze (the world's spell, heard by those near)
      const squeeze = !!cell && this.terrain.getBlock(cell[0], cell[1], cell[2]) === B.soaked_moss
      if (cell && this.onBucket?.(cell[0], cell[1], cell[2])) {
        if (!squeeze) this.audio.playSound(def.id === 'bucket' ? 'sand' : 'grass')
        this.onSwing?.()
      }
      return
    }
    // a hoe tills, an axe strips logs, bone meal grows plants, ripe berries are picked (the world checks)
    const action = t.valid && mine ? useAction(t.id, def?.id, t.x, t.y, t.z, get) : null
    if (action) {
      const opens = action === 'toggle' && SHAPE_OPEN[TOGGLE[t.id]] === 1
      if (this.onUse?.(t.x, t.y, t.z)) {
        if (action === 'toggle') this.audio.playEffect(CIRCUIT_KIND[t.id] ? 'click' : opens ? 'open' : 'close')
        else this.audio.playSound(action === 'strip' ? 'wood' : action === 'till' ? 'dirt' : action === 'harvest' ? 'leaf' : 'grass')
        this.onSwing?.()
      }
      return
    }
    // armour: put on (swapped with what is worn there)
    if (isArmor(def?.id)) {
      this.onWear?.()
      this.audio.playEffect('equip')
      this.onSwing?.()
      return
    }
    // food: eaten, unless it is planted (carrot, potato, berries) where it can grow
    if (def?.food) {
      const block = ITEM_TO_BLOCK.get(def.id)
      const px = t.x + t.nx
      const py = t.y + t.ny
      const pz = t.z + t.nz
      const plants = block !== undefined && t.valid && REPLACEABLE[get(px, py, pz)] === 1 && canStand(block, px, py, pz, get)
      if (!plants) {
        // eating takes a moment (the world uses the food up at the end)
        if (this.survival.hunger < 20) this.beginUse('eat')
        return
      }
    }
    // a held backpack opens anywhere else
    if (def?.id === BACKPACK) {
      this.onOpenBackpack?.()
      return
    }
    if (!t.valid) return
    // a hand with no use here (a pickaxe, a sword, nothing): the off-hand block is placed instead (a torch)
    let place = placingBlock ? def : null
    if (!place) {
      const off = getItem(this.inventory.offhand?.id)
      if (off && ITEM_TO_BLOCK.has(off.id)) place = off
    }
    if (!place) return
    const pdef = place

    let id = ITEM_TO_BLOCK.get(pdef.id)!
    let x = t.x + t.nx
    let y = t.y + t.ny
    let z = t.z + t.nz
    let merging = false
    // ladders and torches go on the side of the block clicked (a torch on top stands); a lantern
    // clicked onto a block's underside hangs
    let hung = false
    // circuit parts: on the face clicked / facing the player (sim/circuits.ts circuitPlace)
    this.camera.getWorldDirection(look)
    const circuit = circuitPlace(pdef.id, t.nx, t.ny, t.nz, look.x, look.y, look.z)
    if (circuit !== null) {
      if (circuit < 0) return
      id = circuit
      hung = true
    } else if (pdef.id === 'ladder' || pdef.id === 'torch') {
      if (t.ny === 0) {
        const f = DIRS.findIndex(([dx, dz]) => dx === -t.nx && dz === -t.nz)
        id = (pdef.id === 'ladder' ? B.ladder_n : B.wall_torch_n) + f
        hung = true
      } else if (pdef.id === 'ladder' || t.ny < 0) return
    } else if (pdef.id === 'lantern' && t.ny < 0) {
      id = B.hanging_lantern
      hung = true
    } else if (pdef.id === 'sign' || WALL_ONLY[id]) {
      // a sign on the side of a block goes on the wall, on top it stands facing the player; paintings and
      // banners only hang on walls
      if (t.ny === 0) {
        const f = DIRS.findIndex(([dx, dz]) => dx === -t.nx && dz === -t.nz)
        id = pdef.id === 'sign' ? B.wall_sign_n + f : id - SHAPE_FACING[id] + f
        hung = true
        // a 2 x 2 painting: the clicked cell is its bottom left; the other three free, a wall behind each
        if (BIG_PART[id] >= 0) {
          bigPaintingParts(id, x, y, z, partsTmp)
          for (let k = 0; k < partsTmp.length; k += 4) {
            const [px, py, pz, pid] = [partsTmp[k], partsTmp[k + 1], partsTmp[k + 2], partsTmp[k + 3]]
            if (!REPLACEABLE[get(px, py, pz)] || !canStand(pid, px, py, pz, get)) return
          }
        }
      } else if (pdef.id === 'sign' && t.ny > 0) {
        this.camera.getWorldDirection(look)
        id = B.sign_0 + lookFacing(look.x, look.z)
        hung = true
      } else return
    }
    const kind = hung ? 0 : SHAPE_KIND[id]
    if (kind) {
      // stairs, slabs, doors...: turned the way the player looks; the upper half of a side (or a
      // block's underside) makes the top variant
      this.camera.getWorldDirection(look)
      const hitY = this.camera.position.y + look.y * t.distance
      const fy = hitY - Math.floor(hitY)
      const top = t.ny === -1 || (t.ny === 0 && fy > 0.5)
      const facing = lookFacing(look.x, look.z)
      if (MERGE[id]) {
        // a slab onto the other half of the same slab: the world makes a double slab
        const sameSlab = (b: number) => MERGE[b] === MERGE[id]
        if (sameSlab(t.id) && ((SHAPE_TOP[t.id] === 0 && t.ny === 1) || (SHAPE_TOP[t.id] === 1 && t.ny === -1))) {
          x = t.x
          y = t.y
          z = t.z
          id = shapeVariant(pdef.id, kind, 0, SHAPE_TOP[t.id] === 0)
          merging = true
        } else {
          const there = this.terrain.getBlock(x, y, z)
          if (sameSlab(there)) {
            id = shapeVariant(pdef.id, kind, 0, SHAPE_TOP[there] === 0)
            merging = true
          } else id = shapeVariant(pdef.id, kind, 0, top)
        }
      } else id = shapeVariant(pdef.id, kind, facing, top)
      if (id < 0) return
      // a door needs the cell above too
      if (PARTNER_DY[id] > 0 && (!REPLACEABLE[this.terrain.getBlock(x, y + 1, z)] || this.blockOverlapsPlayer(x, y + 1, z))) return
    }
    if (!merging && !REPLACEABLE[this.terrain.getBlock(x, y, z)]) return
    // road markings lie the way the player looks
    if (TURN_FIRST[id] >= 0) {
      this.camera.getWorldDirection(look)
      id = turnedId(id, lookFacing(look.x, look.z))
    }
    // a model of several blocks (a car, turned the way the player looks above): every other part's cell
    // free, off the player, where building is allowed
    if (MODEL_PART[id] >= 0) {
      if (MODEL_PART[id] !== 0) return
      modelParts(id, x, y, z, partsTmp)
      for (let k = 0; k < partsTmp.length; k += 4) {
        const [px, py, pz] = [partsTmp[k], partsTmp[k + 1], partsTmp[k + 2]]
        if (!REPLACEABLE[get(px, py, pz)] || this.blockOverlapsPlayer(px, py, pz)) return
        if (this.mayEdit && !this.mayEdit(px, pz)) return this.onRefused?.()
      }
    }
    const below = this.terrain.getBlock(x, y - 1, z)
    // what it stands on: torches on solid blocks, seeds on farmland, saplings and flowers on soil...
    if (!canStand(id, x, y, z, get)) return
    // furnaces, smokers, blast furnaces, chests and jack o'lanterns face the player
    if (isFurnace(id) || isChest(id) || (id >= B.jack_o_lantern_n && id < B.jack_o_lantern_n + 4)) {
      this.camera.getWorldDirection(look)
      id = isChest(id) ? chestFacing(look.x, look.z) : furnaceFacing(look.x, look.z, isFurnace(id) ? FURNACE_BASE[id] : B.jack_o_lantern_n)
    }
    if (isBed(id)) {
      // the head goes the way the player looks; both cells free, ground under both
      this.camera.getWorldDirection(look)
      id = bedFoot(id, lookFacing(look.x, look.z))
      const [hx, hz] = bedPartner(id, x, z)
      if (!REPLACEABLE[this.terrain.getBlock(hx, y, hz)] || !SOLID[below] || !SOLID[this.terrain.getBlock(hx, y - 1, hz)]) return
      if (this.mayEdit && !this.mayEdit(hx, hz)) return this.onRefused?.()
      if (this.blockOverlapsPlayer(hx, y, hz)) return
    }
    // never place a solid block inside the player
    if (SOLID[id] && !merging && this.blockOverlapsPlayer(x, y, z)) return
    // Build Ground: blocks go only on the ground
    if (this.mayEdit && !this.mayEdit(x, z)) return this.onRefused?.()
    // the world uses up the held block (server-side in multiplayer)
    this.onPlace?.(x, y, z, id, null)
    this.onPlaced?.(x, y, z, id)
    this.audio.playSound(BLOCK_DEFS[id].sound, stepKindOf(id))
    this.onSwing?.()
    // a sign just put up: write on it
    if (isSign(id)) this.onEditSign?.(x, y, z)
  }

  /** a block at (x, y, z) would be inside a player: this one, or another near (solid to us too) */
  private blockOverlapsPlayer(x: number, y: number, z: number) {
    const b = this.body
    if (
      x < b.x + PLAYER_HALF_WIDTH && x + 1 > b.x - PLAYER_HALF_WIDTH &&
      z < b.z + PLAYER_HALF_WIDTH && z + 1 > b.z - PLAYER_HALF_WIDTH &&
      y < b.y + PLAYER_HEIGHT && y + 1 > b.y
    )
      return true
    const o = this.others
    if (o) {
      const d = o.data
      for (let k = 0; k < o.count * 4; k += 4) {
        if (
          x < d[k] + PLAYER_HALF_WIDTH && x + 1 > d[k] - PLAYER_HALF_WIDTH &&
          z < d[k + 2] + PLAYER_HALF_WIDTH && z + 1 > d[k + 2] - PLAYER_HALF_WIDTH &&
          y < d[k + 1] + d[k + 3] && y + 1 > d[k + 1]
        )
          return true
      }
    }
    return false
  }

  /**
   * Players are solid to each other, as in the classic games: walking into another stops at their body
   * (sliding round it); being in one (a teleport, a respawn, their step into us) eases out at PART_SPEED
   * (each game moves only its own player: two in one place part from both sides). Never into a wall, nor
   * off an edge while sneaking. Their place is as drawn here (a moment behind their own).
   */
  private bumpPlayers(b: Body, x0: number, z0: number, dt: number, sneakEdges: boolean) {
    const o = this.others
    if (!o || !o.count) return
    const d = o.data
    const apart = PLAYER_HALF_WIDTH * 2
    for (let k = 0; k < o.count * 4; k += 4) {
      // above or below each other: no touch
      if (b.y >= d[k + 1] + d[k + 3] || b.y + PLAYER_HEIGHT <= d[k + 1]) continue
      const ox = d[k]
      const oz = d[k + 2]
      const dist = Math.hypot(b.x - ox, b.z - oz)
      if (dist >= apart) continue
      // out from their middle (right in it: any way; their game picks its own)
      let nx: number
      let nz: number
      if (dist > 1e-4) {
        nx = (b.x - ox) / dist
        nz = (b.z - oz) / dist
      } else {
        const a = Math.random() * Math.PI * 2
        nx = Math.cos(a)
        nz = Math.sin(a)
      }
      // how deep in we were before this move (they as they are now) and are now: our own step in is
      // undone at once (as a wall would), what was there already eases out
      const deep0 = Math.max(0, apart - Math.hypot(x0 - ox, z0 - oz))
      const deep = apart - dist
      const out = Math.min(deep, Math.max(0, deep - deep0) + Math.min(deep0, PART_SPEED * dt))
      if (out <= 0) continue
      let tx = b.x + nx * out
      let tz = b.z + nz * out
      if (this.cannotStand(tx, b.y, tz, sneakEdges)) {
        // a wall (or the edge) that way: along it, or stay
        if (!this.cannotStand(tx, b.y, b.z, sneakEdges)) tz = b.z
        else if (!this.cannotStand(b.x, b.y, tz, sneakEdges)) tx = b.x
        else continue
      }
      b.x = tx
      b.z = tz
      // no speed on into them
      const vn = b.vx * nx + b.vz * nz
      if (vn < 0) {
        b.vx -= vn * nx
        b.vz -= vn * nz
      }
    }
  }

  /** the body can't be at (x, y, z): in a block, or (sneaking at an edge) over nothing */
  private cannotStand(x: number, y: number, z: number, edges: boolean) {
    return boxBlocked(this.terrain, x, y, z) || (edges && !hasSupport(this.terrain, x, y, z, false))
  }

  private updateTarget() {
    this.camera.getWorldDirection(look)
    const eye = this.camera.position
    const hit = this.active && !this.survival.dead ? this.terrain.raycast(eye.x, eye.y, eye.z, look.x, look.y, look.z, REACH) : null
    const t = this.target
    if (hit) {
      t.x = hit.x
      t.y = hit.y
      t.z = hit.z
      t.nx = hit.nx
      t.ny = hit.ny
      t.nz = hit.nz
      t.id = hit.id
      t.distance = hit.distance
      t.valid = true
    } else {
      t.valid = false
    }
    this.highlight.set(t.x, t.y, t.z, t.valid && (isMobile || !!document.pointerLockElement))
  }

  private updateMining(dt: number) {
    if (this.breakCooldown > 0) this.breakCooldown -= dt
    const t = this.target
    // Build Ground: blocks off the ground never break (said once per press: onRefused)
    const refused = this.mining && t.valid && !!this.mayEdit && !this.mayEdit(t.x, t.z)
    if (refused) this.onRefused?.()
    if (!this.mining || !t.valid || this.breakCooldown > 0 || refused) {
      this.highlight.setProgress(0)
      if (!t.valid) this.miningProgress = 0
      return
    }
    const key = `${t.x},${t.y},${t.z}`
    if (key !== this.miningKey) {
      this.miningKey = key
      this.miningProgress = 0
    }
    const tool = this.inventory.held?.id ?? null
    const base = breakSeconds(t.id, tool, enchLevel(this.inventory.held, 'swiftcut'))
    if (!Number.isFinite(base)) return
    // creative: every block (that can be broken at all) goes at once
    const seconds = this.survival.creative ? 0 : base / (miningFactor(this.inventory.effects, this.now()) * this.rules.miningSpeed)
    // every block takes its time to break (flying too), the same in single player and multiplayer
    this.miningProgress += seconds === 0 ? 1 : dt / seconds
    this.highlight.setProgress(Math.min(0.999, this.miningProgress))
    const def = BLOCK_DEFS[t.id]
    if (this.miningProgress < 1) {
      // the dig ticks while working at a block
      if ((this.digTimer -= dt) <= 0) {
        this.digTimer = 0.25
        this.audio.playDig(def.sound, stepKindOf(t.id))
        this.highlight.pulse()
      }
      // chips fly off the face being dug
      if ((this.chipTimer -= dt) <= 0) {
        this.chipTimer = 0.11
        this.onDig?.(t.x, t.y, t.z, t.id, t.nx, t.ny, t.nz)
      }
      return
    }
    this.digTimer = 0
    // the world wears the tool and spawns the drops
    this.onBreak?.(t.x, t.y, t.z, t.id, tool)
    this.onBroken?.(t.x, t.y, t.z, t.id)
    this.survival.exhaust(0.005)
    this.audio.playBreak(def.sound, stepKindOf(t.id))
    this.miningProgress = 0
    this.miningKey = ''
    this.highlight.setProgress(0)
    // creative: a little quicker one after another (still one at a time while held)
    this.breakCooldown = this.survival.creative ? 0.18 : 0.25
  }

  // ------------------------------------------------------------ physics

  /** put the player at feet position (x, y, z) with full stats */
  /** waiting for the chunks around a (re)spawn (marks 'mb:playable' when they are in) */
  private spawnWait = false
  /** a (re)spawn still waits for the chunks round it (it lands on its block once they are in) */
  get landWait() {
    return this.spawnWait
  }
  /** a jump (jumpTo) lands on a free block once the land there is in */
  private jumpWait = false
  /**
   * A jump somewhere (Build Ground: through the gate, back to the lobby): put at feet (x, y, z), then onto
   * free cells with footing there once its land is in (settle: never inside a build that stands there now)
   */
  jumpTo(x: number, y: number, z: number) {
    this.teleport(x, y, z)
    this.jumpWait = true
  }
  /** look along yaw (0: north, -z), level */
  face(yaw: number) {
    this.turnLeft = 0
    turnEuler.set(0, yaw, 0)
    this.camera.quaternion.setFromEuler(turnEuler)
  }
  /**
   * The world-entering screen is up (ui/enterScreen.ts): the land round the player is still being
   * drawn, so the player waits where they are (looking round only), nothing moves or mines.
   */
  held = false
  /** a jump far from where the player was (a respawn, a gate, another island): the land there may not be drawn yet */
  onFar: ((x: number, z: number) => void) | null = null

  respawn = (x: number, y: number, z: number) => {
    this.spawnWait = true
    performance.clearMarks('mb:enter')
    performance.mark('mb:enter')
    this.teleport(x, y, z)
    this.survival.respawn()
    this.air = AIR_MAX
    this.player.setMode(Mode.walking)
  }

  /**
   * After a (re)spawn, once the ground there is loaded: the player stands on a real block. Inside the
   * ground (a trunk, a hill the map's estimate missed): up to the first two free cells with footing;
   * in the air: down onto the first block below (no fall, so no fall damage); a cave stays a cave. No
   * safe footing in this column (water, lava, cactus, fire, nothing at all): the nearest column round it
   * that has one (out to 8 blocks), else the column's top.
   */
  private settle() {
    const b = this.body
    const t = this.terrain
    const get = (x: number, y: number, z: number) => t.getBlock(x, y, z)
    const bad = (id: number) => id === B.unloaded || !!LIQUID[id] || /cactus|magma|fire|lava/.test(BLOCK_DEFS[id]?.name ?? '')
    // two free cells (no liquid either) over a solid, safe block
    const ok = (x: number, y: number, z: number) => {
      const below = get(x, y - 1, z)
      const feet = get(x, y, z)
      const head = get(x, y + 1, z)
      return SOLID[below] && !bad(below) && !SOLID[feet] && !SOLID[head] && !bad(feet) && !bad(head)
    }
    const footing = (x: number, z: number, y0: number) => {
      if (SOLID[get(x, y0, z)] || SOLID[get(x, y0 + 1, z)]) {
        for (let y = y0 + 1; y <= y0 + 64; y++) if (ok(x, y, z)) return y
        return -1
      }
      for (let y = y0; y >= Math.max(1, y0 - 64); y--) {
        if (ok(x, y, z)) return y
        // something unsafe on the way down (water, lava): not this column
        if (SOLID[get(x, y - 1, z)] || bad(get(x, y, z))) return -1
      }
      return -1
    }
    const fx = Math.floor(b.x)
    const fz = Math.floor(b.z)
    const y0 = Math.floor(b.y + 0.01)
    const here = footing(fx, fz, y0)
    if (here >= 0) {
      if (here !== y0 || b.y - y0 > 0.05) this.teleport(b.x, here, b.z)
      return
    }
    for (let r = 1; r <= 8; r++)
      for (let dx = -r; dx <= r; dx++)
        for (let dz = -r; dz <= r; dz++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue
          const y = footing(fx + dx, fz + dz, y0)
          if (y >= 0) {
            this.teleport(fx + dx + 0.5, y, fz + dz + 0.5)
            return
          }
        }
    // nothing near: the top of this column
    this.teleport(b.x, t.world.topY(fx, fz) + 1, b.z)
  }

  teleport(x: number, y: number, z: number) {
    const b = this.body
    const far = Math.abs(x - b.x) > FAR_JUMP || Math.abs(z - b.z) > FAR_JUMP
    this.sitting = null
    b.x = x
    b.y = y
    b.z = z
    b.vx = b.vy = b.vz = 0
    b.onGround = false
    this.fallStart = y
    this.wasAirborne = false
    this.stepOffset = 0
    this.syncCamera()
    if (far) this.onFar?.(x, z)
  }

  private syncCamera() {
    const b = this.body
    this.camera.position.set(b.x, b.y + this.eyeHeight + this.stepOffset, b.z)
  }

  private updateBody(dt: number) {
    const b = this.body
    const k = this.keys
    const flying = this.player.mode === Mode.flying
    const dead = this.survival.dead

    // liquids around the body / eye
    const midLiquid = liquidAt(this.terrain, b.x, b.y + 0.4, b.z)
    const feetLiquid = liquidAt(this.terrain, b.x, b.y + 0.05, b.z)
    this.inWater = midLiquid === 1 || feetLiquid === 1
    this.inLava = midLiquid === 2 || feetLiquid === 2
    const eyeLiquid = liquidAt(this.terrain, b.x, this.camera.position.y, b.z)
    this.eyeInWater = eyeLiquid === 1
    this.eyeInLava = eyeLiquid === 2

    // sprint needs food and forward movement
    // flying, Shift goes down (as in the classic games): a double-tapped forward (or the touch stick's
    // double push) flies fast
    this.sprinting = !dead && (flying ? k.sprint && !this.sprintHeld : k.sprint) && k.forward && !k.sneak && !this.using && (this.survival.hunger > 6 || flying)
    const sneaking = k.sneak && !flying
    let speed = flying ? (this.sprinting ? FLY_SPRINT : FLY) : sneaking ? SNEAK * (1 + 0.5 * wornLevel(this.inventory.equip, 'hushstep')) : this.sprinting ? SPRINT : WALK
    if (this.using && !flying) speed *= USE_SLOW
    if (!flying) speed *= speedFactor(this.inventory.effects, this.now()) * this.rules.moveSpeed
    if (this.inWater && !flying) speed *= 0.55 * (1 + wornLevel(this.inventory.equip, 'tidestride') / 3)
    if (this.inLava && !flying) speed *= 0.35

    // wish direction from the camera yaw
    this.camera.getWorldDirection(look)
    let fx = look.x
    let fz = look.z
    const fl = Math.hypot(fx, fz) || 1
    fx /= fl
    fz /= fl
    const st = this.stick
    const f = dead ? 0 : st.active ? st.y : (k.forward ? 1 : 0) - (k.back ? 1 : 0)
    const s = dead ? 0 : st.active ? st.x : (k.right ? 1 : 0) - (k.left ? 1 : 0)
    // (a thumbstick past its dead zone walks at the keyboard's speed: the same game on every screen)
    let wx = fx * f - fz * s
    let wz = fz * f + fx * s
    const wl = Math.hypot(wx, wz)
    if (wl > 0) {
      wx = (wx / wl) * speed
      wz = (wz / wl) * speed
    }
    // flowing water carries the player along (sim/water.ts: towards lower water and drops)
    if (this.inWater && !flying) {
      const [px, pz] = waterPush(this.getBlockAt, Math.floor(b.x), Math.floor(b.y + 0.4), Math.floor(b.z))
      wx += px * WATER_CURRENT
      wz += pz * WATER_CURRENT
    }
    // flying: fast flight builds up over a moment (a glide, not a jolt); slowing and turning stay quick
    const accel = flying ? (this.sprinting && wx * wx + wz * wz > b.vx * b.vx + b.vz * b.vz ? 3.5 : 9) : this.inWater || this.inLava ? 8 : b.onGround ? 18 : 2.5
    const a = 1 - Math.exp(-dt * accel)
    // content phase 12: glider wings: jump again while falling to glide (landing or water ends it); a
    // full skymond set glides the same (players' asks, 2026-12: no flying in Survival)
    const skymond = skySet(this.inventory.equip)
    const wings = skymond || this.inventory.equip[1]?.id === 'glider_wings'
    if (this.gliding && (b.onGround || this.inWater || this.inLava || flying || !wings || dead)) this.gliding = false
    else if (!this.gliding && wings && !b.onGround && !flying && !this.inWater && b.vy < -1 && k.jump && !this.jumpWas && !dead) this.gliding = true
    if (!this.gliding) {
      b.vx += (wx - b.vx) * a
      b.vz += (wz - b.vz) * a
    }

    // vertical (a ladder holds the player: no falling)
    const ladder = !flying && this.onLadder()
    if (flying) {
      // up: Space (held); down: Shift, the Fly Down key (V) or Sneak
      const down = k.sneak || k.flyDown || this.sprintHeld
      const target = ((k.jump ? 1 : 0) - (down ? 1 : 0)) * (this.sprinting ? 12 : 7.5)
      b.vy += (target - b.vy) * (1 - Math.exp(-dt * 10))
    } else if (ladder) {
      // climbing: forward or jump goes up, sneaking holds on, else a slow slide down
      b.vy = dead ? Math.max(b.vy - GRAVITY * dt, -2.6) : k.jump || k.forward ? 2.35 : k.sneak ? 0 : Math.max(b.vy - GRAVITY * dt, -2.6)
    } else if (this.inWater || this.inLava) {
      if (k.jump && !dead) {
        b.vy = Math.min(b.vy + 22 * dt, this.inLava ? 2 : 3.4)
        // climb out over a ledge
        if (b.hitWall && this.inWater) b.vy = 6
      } else {
        b.vy = Math.max(b.vy - (this.inLava ? 4 : 7) * dt, this.inLava ? -1.5 : -2.6)
      }
    } else {
      const now = this.now()
      const lev = effectLevel(this.inventory.effects, 'levitation', now)
      if (lev) {
        // Levitation lifts, whatever the player does
        b.vy = 0.9 * lev
        this.fallStart = b.y
      } else if (this.gliding) {
        // diving gains speed, climbing loses it; the wings sink slowly, less the faster they fly
        const len = Math.hypot(look.x, look.y, look.z) || 1
        const lx = look.x / len
        const ly = look.y / len
        const lz = look.z / len
        let sp = Math.hypot(b.vx, b.vy, b.vz)
        sp = Math.max(4, Math.min(32, sp + (-ly * 18 - 1.2) * dt))
        const sink = 3 * (1 - Math.min(1, sp / 20))
        const g = 1 - Math.exp(-dt * 3)
        b.vx += (lx * sp - b.vx) * g
        b.vz += (lz * sp - b.vz) * g
        b.vy += (ly * sp - sink - b.vy) * g
        this.fallStart = b.y
        // flying into a wall hurts
        if (b.hitWall && sp > 12) {
          this.survival.damage(Math.floor((sp - 12) / 2))
          this.gliding = false
        }
      } else if (b.onGround && k.jump && !dead) {
        // an event's jump power and gravity: 1.25 blocks x power / sqrt(gravity) (2.65 at the most; a weaker
        // jump drops only 40 % as fast, 1.15 blocks at the least, so a block can always be climbed); in low
        // gravity the jump also floats longer
        const jp = this.rules.jumpPower
        const height = jp >= 1 ? jp : 1 - (1 - jp) * 0.4
        b.vy = (JUMP_VELOCITY + jumpBonus(this.inventory.effects, now)) * Math.sqrt(height) * Math.sqrt(Math.sqrt(this.rules.gravity))
        this.survival.exhaust(this.sprinting ? 0.2 : 0.05)
        // a spring's boing (a little higher or lower each time)
        this.audio.playEffect('boing', (Math.random() - 0.5) * 260)
      } else {
        b.vy = Math.max(b.vy - GRAVITY * this.rules.gravity * dt, -TERMINAL * this.rules.gravity)
        // Feather Fall: a slow drift down, no fall damage
        if (effectLevel(this.inventory.effects, 'slow_falling', now) && b.vy < -2) {
          b.vy = -2
          this.fallStart = b.y
        } else if (skymond && !k.sneak && b.vy < -SKY_FALL) {
          // a full skymond set: a soft fall (sneak to drop like a stone)
          b.vy = -SKY_FALL
          this.fallStart = b.y
        }
      }
    }

    const x0 = b.x
    const y0 = b.y
    const z0 = b.z
    // on the ground and not jumping: any rise in this move is a step up; on a ladder, any rise past the climb
    // (off the top rung onto the floor)
    const grounded = b.onGround && b.vy <= 0
    const climbRise = ladder ? Math.max(0, b.vy) * dt : 0
    moveBody(this.terrain, b, dt, sneaking && b.onGround, ladder && !dead, false)
    if (!dead) this.bumpPlayers(b, x0, z0, dt, sneaking && b.onGround)
    // flying down onto the ground lands
    if (flying && b.onGround && b.vy <= 0) this.setFlying(false)
    const stepped = b.y - y0 - climbRise
    if ((grounded || ladder) && stepped > 1e-4 && stepped <= 0.61) this.stepOffset = Math.max(-1, this.stepOffset - stepped)
    // footsteps, as in the classic games: one every STEP_EVERY blocks walked (more often sprinting), the
    // sound of what is underfoot. The distance counts in the air too (a running jump lands on a step); a
    // drop of more than a block lands with a thud; on a ladder, the rungs. None while sneaking (as in
    // Java: creeping up is silent), flying, swimming or gliding.
    const moved = Math.hypot(b.x - x0, b.z - z0)
    const fell = b.onGround && this.wasAirborne ? this.fallStart - b.y : 0
    if (flying || sneaking || this.inWater || this.inLava || this.gliding || dead) this.stepDist = STEP_EVERY - STEP_FIRST
    else if (ladder) {
      this.stepDist += moved + Math.abs(b.y - y0)
      if (this.stepDist >= LADDER_EVERY) {
        this.stepDist = 0
        this.audio.playStep(LADDER_STEP)
      }
    } else {
      this.stepDist += moved
      if (fell > LAND_DROP) {
        this.stepDist = 0
        this.footstep(b, Math.min(1.6, 1 + fell * 0.15), 0.85)
        if (fell > BONK_DROP) this.audio.playEffect('bonk', (Math.random() - 0.5) * 200)
      } else if (b.onGround && this.stepDist >= STEP_EVERY) {
        this.stepDist = 0
        this.footstep(b, this.sprinting ? 1.1 : 1, 1)
      }
      // standing still: the next walk starts with a step
      if (moved < 0.001 && b.onGround) this.stepDist = Math.max(this.stepDist, STEP_EVERY - STEP_FIRST)
    }
    if (this.sprinting && !flying) this.survival.exhaust(Math.hypot(b.x - x0, b.z - z0) * 0.1)

    // fall damage from the highest airborne point (water and flying reset it)
    if (flying || this.inWater || this.inLava || ladder) {
      this.fallStart = b.y
      this.wasAirborne = false
    } else if (b.onGround) {
      if (this.wasAirborne) {
        const fell = this.fallStart - b.y
        // a cloud is soft: nobody is hurt falling onto one (the Skylands)
        // (an event's gravity: a fall lands as softly as one from that much lower; its fall damage: a share of the harm)
        if (this.terrain.getBlock(Math.floor(b.x), Math.floor(b.y - 0.05), Math.floor(b.z)) !== B.cloud_block) this.survival.fall(fell * this.rules.gravity, protectionFactor(this.inventory.equip, 'fall') * this.rules.fallDamage)
        // landing on farmland from a jump or higher tramples it (Java)
        if (fell > 0.75) {
          const fx = Math.floor(b.x)
          const fy = Math.floor(b.y - 0.05)
          const fz = Math.floor(b.z)
          if (isFarmland(this.terrain.getBlock(fx, fy, fz))) this.onTrample?.(fx, fy, fz)
        }
      }
      this.fallStart = b.y
      this.wasAirborne = false
    } else {
      if (!this.wasAirborne) this.fallStart = b.y
      else if (b.y > this.fallStart) this.fallStart = b.y
      this.wasAirborne = true
    }

    // the void: back up into the sky above (Build Ground: back to the lobby)
    if (b.y < -64) {
      this.survival.damage(4)
      const s = this.voidSpot
      if (s) this.teleport(s.x, s.y, s.z)
      else if (!this.survival.dead) this.teleport(b.x, 100, b.z)
    }

    this.jumpWas = k.jump
    // eye height (sneaking lowers the camera)
    const targetEye = sneaking ? SNEAK_EYE : EYE_HEIGHT
    this.eyeHeight += (targetEye - this.eyeHeight) * (1 - Math.exp(-dt * 14))
    // the eye catches up with a step (a staircase: one smooth climb, not a jolt per stair)
    if (this.stepOffset !== 0) {
      this.stepOffset *= Math.exp(-dt * 16)
      if (this.stepOffset > -1e-3) this.stepOffset = 0
    }
    this.syncCamera()
  }

  private updateHazards(dt: number) {
    if (this.survival.dead || this.player.mode === Mode.flying) {
      this.air = AIR_MAX
      return
    }
    // drowning: 15 s of air, then 2 damage per second
    if (this.eyeInWater && effectLevel(this.inventory.effects, 'water_breathing', this.now())) {
      this.air = AIR_MAX
      this.drownTimer = 0
    } else if (this.eyeInWater) {
      this.air = Math.max(0, this.air - dt / (1 + wornLevel(this.inventory.equip, 'deep_breath')))
      if (this.air <= 0) {
        this.drownTimer += dt
        if (this.drownTimer >= 1) {
          this.drownTimer = 0
          this.survival.damage(2)
        }
      }
    } else {
      this.air = Math.min(AIR_MAX, this.air + dt * 4)
      this.drownTimer = 0
    }
    // lava: 4 damage per half second (survival's hurt cooldown sets the pace); Emberward and Ward lessen it
    const fire = effectLevel(this.inventory.effects, 'fire_resistance', this.now()) ? 0 : protectionFactor(this.inventory.equip, 'fire')
    if (this.inLava && fire > 0) this.survival.damage(Math.max(1, Math.round(4 * fire)))
    // a smoulder block burns feet (not while sneaking, not with Fire Ward)
    if (fire > 0 && !this.keys.sneak && this.body.onGround && this.terrain.getBlock(Math.floor(this.body.x), Math.floor(this.body.y - 0.05), Math.floor(this.body.z)) === B.smoulder_block) this.survival.damage(1)
    // cactus
    const b = this.body
    if (touchingCactus(this.terrain, b.x, b.y, b.z)) this.survival.damage(1)
    // standing in a campfire burns
    if (isCampfire(this.terrain.getBlock(Math.floor(b.x), Math.floor(b.y), Math.floor(b.z))) && fire > 0.5) this.survival.damage(1)
  }

  /**
   * Really stuck inside blocks (placed by someone else, loaded late): push out the shortest way (a
   * few centimetres up to half a block, sideways or up), else to a free cell beside, else up. A body
   * touching a wall by a rounding error is not stuck (that used to teleport the player a block).
   */
  private unstick() {
    const b = this.body
    const t = this.terrain
    if (!boxBlocked(t, b.x, b.y, b.z, UNSTICK_INSET)) return
    for (const d of NUDGES) {
      for (const [dx, dy, dz] of NUDGE_DIRS) {
        if (boxBlocked(t, b.x + dx * d, b.y + dy * d, b.z + dz * d)) continue
        b.x += dx * d
        b.y += dy * d
        b.z += dz * d
        return
      }
    }
    const y = Math.floor(b.y)
    const cx = Math.floor(b.x) + 0.5
    const cz = Math.floor(b.z) + 0.5
    const sides = [[1, 0], [-1, 0], [0, 1], [0, -1]]
    for (const [dx, dz] of sides) {
      if (!boxBlocked(this.terrain, cx + dx, y, cz + dz) && boxBlocked(this.terrain, cx + dx, y - 1, cz + dz)) {
        b.x = cx + dx
        b.z = cz + dz
        b.y = y
        return
      }
    }
    for (let up = 1; up <= 24; up++) {
      if (!boxBlocked(this.terrain, b.x, y + up, b.z)) {
        b.y = y + up
        this.fallStart = b.y
        return
      }
    }
  }

  /** frameTime: the frame's own timestamp (requestAnimationFrame's): steady from frame to frame */
  update = (frameTime?: number) => {
    const now = frameTime ?? performance.now()
    // the whole frame's time (a long stall, a hidden tab: at most a quarter second); physics runs it in
    // steps of at most 1/20 s, so a slow frame (a busy village, a weak phone) moves the player as far
    // as fast frames do: no slow motion where the frame rate drops. Measured between the frames' own
    // timestamps, not when this code happens to run: the code starts a varying few ms into each frame
    // (chunks arriving first), and that variation made the steps uneven - a judder at a steady walk
    const dt = Math.max(0, Math.min((now - this.lastTime) / 1000, 0.25))
    const steps = Math.max(1, Math.ceil(dt / MAX_STEP))
    this.lastTime = now
    if (!this.active || this.paused) return
    // wait until the chunks around the player are loaded
    if (!this.terrain.isReady(this.body.x, this.body.z)) return
    if (this.spawnWait) {
      // boot timeline: the player can move (read by the load-time test)
      this.spawnWait = false
      // on a real block: never in the air (a fall that could kill) or inside the ground
      this.settle()
      performance.clearMarks('mb:playable')
      performance.mark('mb:playable')
      this.onPlayable?.()
    } else if (this.jumpWait) {
      this.jumpWait = false
      this.settle()
    }
    // the land round the player still being drawn behind the world-entering screen: wait on the block
    if (this.held) return

    // sitting on a chair: the body rests on the seat (feet a quarter block below the chair's cell, the eye
    // 0.87 over the seat); jump or sneak gets up; the chair gone, the player is up too
    if (this.sitting && SHAPE_KIND[this.terrain.getBlock(this.sitting.x, this.sitting.y, this.sitting.z)] !== KIND_CODE.chair) this.standUp()
    if (this.sitting) {
      const b = this.body
      const s = this.sitting
      b.x = s.x + 0.5
      b.y = s.y - 0.25
      b.z = s.z + 0.5
      b.vx = b.vy = b.vz = 0
      b.onGround = true
      this.fallStart = b.y
      this.stepOffset = 0
      this.syncCamera()
      if (this.keys.jump || this.keys.sneak) {
        this.keys.jump = this.keys.sneak = false
        this.standUp()
      }
      this.updateTarget()
      this.updateMining(dt)
      this.updateUse(dt)
      this.updateSpeedFov(dt)
      this.watchBreaks()
      if (this.attackCd > 0) this.attackCd -= dt
      this.survival.tick(dt)
      return
    }
    // riding a cart: the body goes with it; forward pushes it the way the player looks, sneak gets off
    if (this.riding) {
      const b = this.body
      b.x = this.riding.x
      b.y = this.riding.y + 0.35
      b.z = this.riding.z
      b.vx = b.vy = b.vz = 0
      b.onGround = true
      this.fallStart = b.y
      this.stepOffset = 0
      this.syncCamera()
      this.camera.getWorldDirection(look)
      const l = Math.hypot(look.x, look.z) || 1
      this.onRidePush?.(this.keys.forward ? [look.x / l, look.z / l] : null)
      if (this.keys.sneak) {
        this.keys.sneak = false
        this.onDismount?.()
      }
      this.updateTarget()
      this.updateMining(dt)
      this.updateUse(dt)
      this.updateSpeedFov(dt)
      this.watchBreaks()
      if (this.attackCd > 0) this.attackCd -= dt
      this.survival.tick(dt)
      return
    }
    for (let i = 0; i < steps; i++) {
      this.unstick()
      this.updateBody(dt / steps)
      this.updateHazards(dt / steps)
    }
    this.updateTarget()
    this.updateMining(dt)
    this.updateUse(dt)
    this.updateSpeedFov(dt)
    this.watchBreaks()
    if (this.attackCd > 0) this.attackCd -= dt
    this.updateTurn(dt)
    this.survival.tick(dt)
  }

  // ------------------------------------------------------------ listeners

  initEventListeners = () => {
    document.addEventListener('pointerlockchange', () => {
      if (document.pointerLockElement) {
        document.body.addEventListener('keydown', this.setMovementHandler)
        document.body.addEventListener('keyup', this.resetMovementHandler)
        document.body.addEventListener('mousedown', this.mousedownHandler)
        document.body.addEventListener('mouseup', this.mouseupHandler)
      } else {
        document.body.removeEventListener('keydown', this.setMovementHandler)
        document.body.removeEventListener('keyup', this.resetMovementHandler)
        document.body.removeEventListener('mousedown', this.mousedownHandler)
        document.body.removeEventListener('mouseup', this.mouseupHandler)
        this.mouseupHandler()
        this.releaseKeys()
      }
    })
  }
}
