import * as THREE from 'three'
import { RemoteAvatar, type AvatarPose } from '../bloxity/avatar'
import { boxity } from '../bloxity'
import { quality } from '../bloxity/quality'
import { ACT_HURT, ACT_SNEAK, EYE_HEIGHT as SHARED_EYE, PLAYER_HEIGHT, SNEAK_EYE_HEIGHT } from '../../../server/src/sim/constants.ts'
import { STEP_EVERY, STEP_FIRST } from '../audio/underfoot'
import NameTags from './nameTags'
import { addHeldLight, heldGlow } from '../voxel/heldLight'
import { Track, type Pose } from './interp'
import { frameNow, isMobile, uploadFirst } from '../utils'
import { AVATAR_SEATS as ROOM_SEATS } from '../../../server/src/sim/modes.ts'

// Rendering for other players.
//  - Everybody: 2 instanced meshes (body + head) = 2 draw calls, always.
//  - The nearest N players (N from the quality preset) get a fully dressed
//    Boxity avatar instead; the box instance is hidden for them.
// Each player also owns a lightweight Group (no draw call) at their feet that
// carries the rig and chat bubbles.
const MAX_PLAYERS = 25
const BODY_HEIGHT = 1.35
const HEAD_SIZE = 0.45
const EYE_HEIGHT = SHARED_EYE
/** others' footsteps are worked out this near (blocks; audio hears them to 16) */
const STEP_NEAR = 17
/** others this near (blocks, eye to eye) are solid to us: we bump into them, no block is put inside them */
const SOLID_NEAR = 8
/** a sneaking player's eye is this much lower: their feet stay on the ground */
const SNEAK_DROP = SHARED_EYE - SNEAK_EYE_HEIGHT
// re-evaluate who gets a dressed avatar this often
const LOD_INTERVAL = 1000
/** name tags: within this distance (blocks; they fade out before it, nameTags.ts) */
const NAME_FAR = 48
/**
 * dressed players further than this (blocks) are posed every 4th frame only (small on screen); LOW
 * (phones), where all of a room's players are dressed: from nearer
 */
const ANIMATE_FAR = { LOW: 16, MEDIUM: 40, HIGH: 40 } as const
/**
 * Real avatars for everyone inside the view distance, as many as the frame can carry: the count goes
 * up one a second while the drawn frame is well under the draw-call and triangle budgets (and the
 * frame rate holds), down one when it is near them. Never more than HARD_MAX, never fewer than the
 * preset's own number while there is room.
 */
const HARD_MAX = { LOW: 10, MEDIUM: 16, HIGH: 24 } as const
const CALL_BUDGET = isMobile ? 80 : 150
const TRI_BUDGET = { LOW: 100_000, MEDIUM: 300_000, HIGH: 300_000 } as const
/**
 * a player whose real avatar is still on its way (rigs are built one a second, their parts come from
 * Boxity) is not drawn as a box for this long (ms): only their name shows. The box is the last resort,
 * for an avatar that never came (it keeps trying: bloxity/avatar.ts retryLater)
 */
const BOX_AFTER_MS = 10000
/** the tag floats this far above the eye (over the head) */
const NAME_UP = 0.48

// shared, module-level resources
const bodyGeometry = new THREE.BoxGeometry(0.6, BODY_HEIGHT, 0.3)
const headGeometry = new THREE.BoxGeometry(HEAD_SIZE, HEAD_SIZE, HEAD_SIZE)
// (white: each box's own colour is its instance colour, red for a moment when hurt)
const bodyMaterial = new THREE.MeshLambertMaterial({ color: 0xffffff })
const headMaterial = new THREE.MeshLambertMaterial({ color: 0xffffff })
const BODY_COLOR = new THREE.Color(0x2f6fd6)
const HEAD_COLOR = new THREE.Color(0xe0b48a)
const HURT_RED = new THREE.Color(0xff2a2a)
const BODY_HURT = BODY_COLOR.clone().lerp(HURT_RED, 0.65)
const HEAD_HURT = HEAD_COLOR.clone().lerp(HURT_RED, 0.65)
/** a blow we strike shows on them at once for this long (ms; their own browser's word comes a moment later) */
const STRUCK_MS = 400
/** within this long of the last flash they cannot be hurt again (their hurt cooldown: no new flash) */
const HURT_COOLDOWN_MS = 500

// scratch objects reused every frame (no allocation in the render loop)
const dummy = new THREE.Object3D()
const hidden = new THREE.Matrix4().makeScale(0, 0, 0)
const ndc = new THREE.Vector3()
// scratch for picking a player under the crosshair
const pickBox = new THREE.Box3()
const pickHit = new THREE.Vector3()
/** where a player is drawn this frame (reused) */
const drawn: Pose = { x: 0, y: 0, z: 0, ry: 0 }

export type PlayerSnapshot = {
  x: number
  y: number
  z: number
  ry: number
  playerId?: string
  username?: string
  displayName?: string
  equipped?: string
  proportions?: string
  emote?: string
  emoteAt?: number
  rx?: number
  held?: string
  off?: string
  act?: number
  swing?: number
  dead?: boolean
  /** BedWars: their team (0 none) */
  team?: number
}

type Tracked = {
  x: number
  y: number
  z: number
  ry: number
  /** the server's snapshots: drawn a little in the past, evenly between two (network/interp.ts) */
  track: Track
  seen: number
  /** when this player was first tracked (ms): no box for them before BOX_AFTER_MS */
  since: number
  root: THREE.Group
  avatar: RemoteAvatar | null
  dist: number
  equipped: string
  proportions: string
  emote: string
  emoteAt: number
  playerId: string
  moving: boolean
  /** the name over the head: its cell in the name tag atlas (-1 none), the name drawn there */
  cell: number
  name: string
  /** what the dressed avatar shows (walk, look, actions, held items); filled every frame */
  pose: AvatarPose
  /** hurt: when our blow landed (frameNow), their own word (ACT_HURT) as last seen, drawn red now */
  struckAt: number
  hurtBit: boolean
  hurtShown: boolean
  /** when the last flash began (frameNow) */
  hurtFrom: number
  /** walked since their last footstep (blocks) */
  stepDist: number
  /** how bright what they hold glows (a torch, a lantern...: heldLight.ts; 0 none) */
  glow: number
  /** BedWars: their team (the name tag's colour) */
  team: number
}

const parseJson = (s: string | undefined): Record<string, never> => {
  if (!s) return {}
  try {
    return JSON.parse(s)
  } catch {
    return {}
  }
}

export default class RemotePlayers {
  constructor(scene: THREE.Scene, camera: THREE.Camera) {
    this.scene = scene
    this.camera = camera
    this.body = new THREE.InstancedMesh(bodyGeometry, bodyMaterial, MAX_PLAYERS)
    this.head = new THREE.InstancedMesh(headGeometry, headMaterial, MAX_PLAYERS)
    this.body.count = 0
    this.head.count = 0
    // (hidden while empty: three still sets up an instanced mesh's buffers for a draw of none)
    this.body.visible = this.head.visible = false
    // instances move around the whole world, skip per-mesh frustum culling
    this.body.frustumCulled = false
    this.head.frustumCulled = false
    // the instances are placed: the meshes stay at the origin (no matrix work per frame)
    this.body.matrixAutoUpdate = this.head.matrixAutoUpdate = false
    // every box has its colour from the start (the same shader all along: no compile at the first blow)
    for (let i = 0; i < MAX_PLAYERS; i++) {
      this.body.setColorAt(i, BODY_COLOR)
      this.head.setColorAt(i, HEAD_COLOR)
    }
    scene.add(this.body, this.head)
    this.tags = new NameTags(scene)
  }

  /** every player's name over their head: one draw call */
  tags: NameTags
  /** another player was hurt (their cry, from where they are) */
  onHurt: ((x: number, y: number, z: number) => void) | null = null
  /** another player near took a step (their feet) */
  onStep: ((x: number, y: number, z: number) => void) | null = null
  /**
   * the bodies of the others near, solid to us (control: we bump into them, no block is put inside
   * them): for each of the first `count`, x, feet, z and height, as drawn this frame
   */
  readonly solids = { data: new Float32Array(MAX_PLAYERS * 4), count: 0 }

  scene: THREE.Scene
  camera: THREE.Camera
  body: THREE.InstancedMesh
  head: THREE.InstancedMesh
  tracked = new Map<string, Tracked>()
  frame = 0
  index = 0
  alpha = 0
  delta = 0
  selfId = ''
  now = 0
  lastLod = 0
  // sorted scratch list for LOD selection (reused)
  private byDistance: Tracked[] = []
  /** dressed avatars allowed now (the governor moves it; -1: not started) */
  private dressCap = -1
  /** the busiest frame drawn since the last choice: draw calls, triangles */
  private peakCalls = 0
  private peakTris = 0

  /** after each frame is drawn (main): what it cost, for the avatar governor */
  drawn(calls: number, tris: number) {
    if (calls > this.peakCalls) this.peakCalls = calls
    if (tris > this.peakTris) this.peakTris = tris
  }

  /**
   * Smoothly move every remote player toward its latest server position.
   * `players` is the Colyseus MapSchema (anything with forEach works).
   */
  update(
    players: { forEach(cb: (p: PlayerSnapshot, id: string) => void): void },
    selfId: string,
    delta: number
  ) {
    this.frame++
    this.index = 0
    this.selfId = selfId
    this.now = frameNow()
    this.delta = delta
    // (a phone short of frame time: everyone every 4th frame, near ones too: quality.avatarsSlow)
    const far = quality.avatarsSlow(this.now) ? 0 : ANIMATE_FAR[quality.get().name]
    this.animateFar2 = far * far
    // frame-rate independent smoothing
    this.alpha = 1 - Math.exp(-delta * 12)
    this.tags.begin()
    this.solids.count = 0
    players.forEach(this.updateOne)
    this.tags.end()

    // forget players that left
    if (this.tracked.size > this.index) {
      for (const [id, s] of this.tracked) {
        if (s.seen !== this.frame) this.remove(id, s)
      }
    }

    if (this.now - this.lastLod > LOD_INTERVAL) {
      this.lastLod = this.now
      this.chooseDressed()
    }

    this.body.count = this.index
    this.head.count = this.index
    this.body.visible = this.head.visible = this.index > 0
    uploadFirst(this.body.instanceMatrix, this.index)
    uploadFirst(this.head.instanceMatrix, this.index)
    if (this.body.instanceColor) uploadFirst(this.body.instanceColor, this.index)
    if (this.head.instanceColor) uploadFirst(this.head.instanceColor, this.index)
  }

  /**
   * Our blow landed on this player: they flash red at once (their own browser says so a moment later,
   * for everyone). Not while they are still in the hurt cooldown of the last one (it would do nothing).
   */
  struck(id: string) {
    const s = this.tracked.get(id)
    if (!s || this.now - s.hurtFrom < HURT_COOLDOWN_MS) return
    s.struckAt = this.now
  }

  /** other players near holding a light light the ground round them (heldLight.ts; as many as it takes) */
  addHeldLights() {
    this.tracked.forEach(this.addHeldLightOf)
  }

  private addHeldLightOf = (s: Tracked) => {
    if (s.glow && s.seen === this.frame && s.dist < 40 * 40) addHeldLight(s.x, s.y - 0.45, s.z, s.glow, s.x * 0.37 + s.z)
  }

  // class-field arrow so forEach doesn't allocate a closure each frame
  updateOne = (p: PlayerSnapshot, id: string) => {
    if (id === this.selfId || this.index >= MAX_PLAYERS) return

    let s = this.tracked.get(id)
    if (!s) {
      const root = new THREE.Group()
      this.scene.add(root)
      s = {
        x: p.x, y: p.y, z: p.z, ry: p.ry, track: new Track(this.now, p.x, p.y, p.z, p.ry), seen: 0, since: this.now, root, avatar: null, dist: Infinity,
        equipped: '', proportions: '', emote: '', emoteAt: 0, playerId: p.playerId || id, moving: false,
        cell: -1, name: '', glow: 0, team: 0,
        pose: { speed: 0, pitch: 0, act: 0, swing: 0, crouch: 0, held: '', off: '' },
        struckAt: -1e9, hurtBit: false, hurtShown: false, hurtFrom: -1e9, stepDist: STEP_EVERY - STEP_FIRST
      }
      this.tracked.set(id, s)
    }
    s.seen = this.frame
    s.playerId = p.playerId || id
    s.glow = Math.max(heldGlow(p.held), heldGlow(p.off))

    const a = this.alpha
    // a new snapshot from the server; then the place to draw, evenly between two snapshots
    if (s.track.changed(p.x, p.y, p.z, p.ry)) s.track.push(this.now, p.x, p.y, p.z, p.ry)
    s.track.sample(this.now, drawn)
    const dx = p.x - drawn.x
    const dy = p.y - drawn.y
    const dz = p.z - drawn.z
    s.moving = dx * dx + dy * dy + dz * dz > 0.0004
    // walking speed (blocks / s, eased) from how far it is drawn moving, and the sneak (eased like the eye's own drop)
    const pose = s.pose
    const walked = Math.hypot(drawn.x - s.x, drawn.z - s.z)
    const run = this.delta > 0 ? walked / this.delta : 0
    pose.speed += (Math.min(8, run) - pose.speed) * a
    pose.crouch += ((p.act ?? 0) & ACT_SNEAK ? 1 - pose.crouch : -pose.crouch) * a
    const lift = pose.crouch * SNEAK_DROP
    s.x = drawn.x
    s.y = drawn.y
    s.z = drawn.z
    s.ry = drawn.ry

    // squared distance to the local camera (for LOD)
    const cx = this.camera.position.x - s.x
    const cy = this.camera.position.y - s.y
    const cz = this.camera.position.z - s.z
    s.dist = cx * cx + cy * cy + cz * cz

    // their body, solid to us when near (not the dead): its feet and height as drawn (lower sneaking)
    if (!p.dead && s.dist < SOLID_NEAR * SOLID_NEAR) {
      const d = this.solids.data
      const k = this.solids.count++ * 4
      d[k] = s.x
      d[k + 1] = s.y - EYE_HEIGHT + lift
      d[k + 2] = s.z
      d[k + 3] = PLAYER_HEIGHT - lift
    }

    // their footsteps when near, in our rhythm: main plays them on what they stand on (nothing in the
    // air or the water). None sneaking; a jump across the map is not a walk
    if ((p.act ?? 0) & ACT_SNEAK || walked > 1.5 || s.dist > STEP_NEAR * STEP_NEAR) s.stepDist = STEP_EVERY - STEP_FIRST
    else if ((s.stepDist += walked) >= STEP_EVERY) {
      s.stepDist = 0
      this.onStep?.(s.x, s.y - EYE_HEIGHT, s.z)
    } else if (walked < 0.001) s.stepDist = Math.max(s.stepDist, STEP_EVERY - STEP_FIRST)

    // feet-anchored root carries the rig and the chat bubbles
    s.root.position.set(s.x, s.y - EYE_HEIGHT + lift, s.z)
    s.root.rotation.y = s.ry
    // hurt: red for a moment (their own word, or our blow at once), and their cry from where they are
    const bit = ((p.act ?? 0) & ACT_HURT) !== 0
    if (bit && !s.hurtBit) this.onHurt?.(s.x, s.y - 0.6, s.z)
    s.hurtBit = bit
    const hurt = bit || this.now - s.struckAt < STRUCK_MS
    if (hurt !== s.hurtShown) {
      s.hurtShown = hurt
      if (hurt) s.hurtFrom = this.now
      s.avatar?.setHurt(hurt)
    }
    // a dressed avatar out of view is not drawn (its skeleton is not worked out either)
    ndc.set(s.x, s.y - 0.8, s.z).project(this.camera)
    s.root.visible = s.dist < 9 || (ndc.z < 1 && ndc.x > -1.3 && ndc.x < 1.3 && ndc.y > -1.4 && ndc.y < 1.4)
    this.nameTag(s, p)

    // look / emote replication (ids only)
    if (s.avatar) {
      if (p.equipped !== s.equipped || p.proportions !== s.proportions) {
        s.equipped = p.equipped || ''
        s.proportions = p.proportions || ''
        s.avatar.setLook(parseJson(s.equipped), parseJson(s.proportions))
      }
      const emote = p.emote || ''
      const emoteAt = p.emoteAt || 0
      if (emote !== s.emote || emoteAt !== s.emoteAt) {
        s.emote = emote
        s.emoteAt = emoteAt
        if (emote) s.avatar.playEmote(emote, this.now)
        else s.avatar.stopEmote()
      }
      s.avatar.update(this.now, s.moving)
      const far = s.dist >= this.animateFar2
      if (s.root.visible && (!far || (this.frame + this.index) % 4 === 0)) {
        // the head's tilt arrives 10 times a second like the position: eased, not jumping between them
        pose.pitch += ((p.rx ?? 0) - pose.pitch) * a
        pose.act = p.act ?? 0
        pose.swing = p.swing ?? 0
        pose.held = p.held ?? ''
        pose.off = p.off ?? ''
        s.avatar.animate(far ? this.delta * 4 : this.delta, this.now, pose)
      }
    }

    // positions are the remote camera (eye); build the body below it
    if ((s.avatar && s.avatar.drawn) || this.now - s.since < BOX_AFTER_MS) {
      // dressed (and its rig shown), or its real avatar still coming: no box
      this.body.setMatrixAt(this.index, hidden)
      this.head.setMatrixAt(this.index, hidden)
    } else {
      dummy.rotation.set(0, s.ry, 0)
      dummy.position.set(s.x, s.y + lift - HEAD_SIZE - BODY_HEIGHT / 2, s.z)
      dummy.updateMatrix()
      this.body.setMatrixAt(this.index, dummy.matrix)

      dummy.position.set(s.x, s.y - HEAD_SIZE / 2, s.z)
      dummy.updateMatrix()
      this.head.setMatrixAt(this.index, dummy.matrix)
      this.body.setColorAt(this.index, s.hurtShown ? BODY_HURT : BODY_COLOR)
      this.head.setColorAt(this.index, s.hurtShown ? HEAD_HURT : HEAD_COLOR)
    }

    this.index++
  }

  /** the name over a player's head (the GPU places, sizes and fades it) */
  private nameTag(s: Tracked, p: PlayerSnapshot) {
    const name = p.displayName || p.username || ''
    const team = p.team ?? 0
    if (team !== s.team) {
      s.team = team
      this.tags.recolor(s.cell, this.teamColors[team] ?? '#fff')
    }
    if (name !== s.name) {
      s.name = name
      if (!name) {
        this.tags.release(s.cell)
        s.cell = -1
      } else if (s.cell < 0) s.cell = this.tags.take(name, this.teamColors[s.team] ?? '#fff')
      else this.tags.rename(s.cell, name)
    }
    if (s.cell < 0 || s.dist >= NAME_FAR * NAME_FAR) return
    // above the avatar's own head (tall, big-headed or hatted avatars reach above the usual height)
    let y = s.y + NAME_UP
    const top = s.avatar?.root.visible ? s.avatar.measureTop(this.now) : 0
    if (top > 0) y = Math.max(y, s.root.position.y + top + 0.22)
    this.tags.add(s.cell, s.x, y, s.z)
  }

  /** dressed players this far away or more (squared blocks) are posed every 4th frame (the preset's ANIMATE_FAR) */
  private animateFar2 = ANIMATE_FAR.HIGH * ANIMATE_FAR.HIGH
  /** how far the world is drawn (blocks; 0: the preset's distance). Build Ground: the whole layout */
  viewRange = 0

  /** The nearest players inside the view distance get a real avatar, as many as the budgets allow. */
  private chooseDressed() {
    const preset = quality.get()
    const base = quality.dressedNow(this.now)
    const hard = HARD_MAX[preset.name]
    if (this.dressCap < 0) this.dressCap = base
    let wearing = 0
    for (const s of this.tracked.values()) if (s.avatar) wearing++
    const calls = this.peakCalls
    const tris = this.peakTris
    this.peakCalls = this.peakTris = 0
    const triBudget = TRI_BUDGET[preset.name]
    // (never fewer than a Doubles room's other players: they keep their real avatar, the user 2026-12-16;
    // in the bigger rooms the farthest are drawn simpler while a phone is busy)
    const floor = Math.min(base, ROOM_SEATS - 1)
    if (base === 0) this.dressCap = 0
    else if (calls > CALL_BUDGET * 0.92 || tris > triBudget * 0.92 || quality.fps < 45) this.dressCap = Math.max(floor, this.dressCap - 1)
    else if (calls < CALL_BUDGET - 14 && tris < triBudget * 0.8 && quality.fps >= 55 && wearing >= this.dressCap) this.dressCap = Math.min(hard, this.dressCap + 1)
    else if (this.dressCap < floor) this.dressCap = floor
    const dressed = this.dressCap
    // as far as the world is drawn (the chunks in view; Build Ground: the whole layout), not a shorter avatar range
    const range = Math.max(preset.avatarDistance, this.viewRange || preset.renderDistance * 16)
    const maxDist = range * range
    // building a rig is the costly part: at most one new avatar per second
    let built = 0
    const list = this.byDistance
    list.length = 0
    for (const s of this.tracked.values()) list.push(s)
    list.sort((a, b) => a.dist - b.dist)
    for (let i = 0; i < list.length; i++) {
      const s = list[i]
      const want = i < dressed && s.dist <= maxDist * 1.2
      if (want && !s.avatar && built < 1) {
        built++
        s.avatar = new RemoteAvatar(s.root)
        s.equipped = ''
        s.proportions = ''
        s.emote = ''
      } else if (!want && s.avatar && (dressed === 0 || i >= dressed + 1 || s.dist > maxDist * 1.5)) {
        // hysteresis: only undress when clearly out of range (a preset without avatars undresses everyone)
        s.avatar.dispose()
        s.avatar = null
      }
    }
  }

  /** Chat: bubble above the sender's head (keyed by Boxity account id). */
  showChat(m: LegionChatMessage) {
    const wanted = `legion_${m.userId}`
    for (const s of this.tracked.values()) {
      if (s.playerId === wanted || s.playerId === m.userId) {
        boxity.attachBubble(THREE, s.root, m)
        return
      }
    }
  }

  /** a world chat line over the speaker's head (session id; Boxity draws the bubble) */
  showLine(sessionId: string, name: string, text: string) {
    const s = this.tracked.get(sessionId)
    if (!s) return
    boxity.attachBubble(THREE, s.root, { userId: '', username: name, text, isGif: false, at: Date.now(), isLocalPlayer: false })
  }

  /** BedWars: the name tag colour of each team (index: team id; none: white) */
  teamColors: readonly string[] = []
  /** a player's team as last drawn (0 none or unknown) */
  teamOf(id: string) {
    return this.tracked.get(id)?.team ?? 0
  }

  /** how far along the ray the last pick hit (blocks) */
  pickedDistance = Infinity

  /** the player whose body (a box round where they are drawn) the ray hits first within maxDistance; null none */
  pick(ray: THREE.Ray, maxDistance: number): string | null {
    let best: string | null = null
    let bestD = maxDistance
    for (const [id, s] of this.tracked) {
      const feet = s.y - EYE_HEIGHT
      pickBox.min.set(s.x - 0.4, feet, s.z - 0.4)
      pickBox.max.set(s.x + 0.4, feet + 1.9, s.z + 0.4)
      if (!ray.intersectBox(pickBox, pickHit)) continue
      const d = pickHit.distanceTo(ray.origin)
      if (d < bestD) {
        bestD = d
        best = id
      }
    }
    this.pickedDistance = best ? bestD : Infinity
    return best
  }

  /**
   * Touch: another player close to the crosshair (within about 25 degrees, in reach, nothing solid in
   * between) counts as aimed at, as monsters do: aiming at someone on the move by dragging is hard.
   * Sets pickedDistance like pick().
   */
  pickNear(ray: THREE.Ray, maxDistance: number, solidAt: (x: number, y: number, z: number) => boolean): string | null {
    const o = ray.origin
    const d = ray.direction
    let best: string | null = null
    let bestCos = 0.906
    let bestD = Infinity
    for (const [id, s] of this.tracked) {
      const tx = s.x - o.x
      // the middle of the body
      const ty = s.y - EYE_HEIGHT + 0.95 - o.y
      const tz = s.z - o.z
      const dist = Math.hypot(tx, ty, tz)
      if (dist > maxDistance + 0.4 || dist < 0.01) continue
      const cos = (tx * d.x + ty * d.y + tz * d.z) / dist
      if (cos < bestCos) continue
      let clear = true
      for (let k = 0.5; k < dist - 0.4 && clear; k += 0.5) {
        const f = k / dist
        if (solidAt(Math.floor(o.x + tx * f), Math.floor(o.y + ty * f), Math.floor(o.z + tz * f))) clear = false
      }
      if (!clear) continue
      bestCos = cos
      best = id
      bestD = dist
    }
    this.pickedDistance = best ? bestD : Infinity
    return best
  }

  private remove(id: string, s: Tracked) {
    s.avatar?.dispose()
    this.tags.release(s.cell)
    this.scene.remove(s.root)
    this.tracked.delete(id)
  }

  clear() {
    for (const [id, s] of this.tracked) this.remove(id, s)
    this.solids.count = 0
    this.body.count = 0
    this.head.count = 0
    this.body.visible = this.head.visible = false
    this.tags.begin()
    this.tags.end()
  }

  dispose() {
    this.clear()
    this.body.parent?.remove(this.body)
    this.head.parent?.remove(this.head)
    this.body.dispose()
    this.head.dispose()
    this.tags.dispose()
  }
}
