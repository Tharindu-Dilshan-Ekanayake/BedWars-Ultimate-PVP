/**
 * Boxity avatars for other players.
 *
 * Preferred path: the platform character kit (Legion.SDK.character.dress)
 * draws the whole look on a cloned player.glb rig. Fallback (kit off, old
 * SDK, custom character): the manual path below draws skin texture (with
 * pants/shirt/face/makeup), the six body parts, proportions, hat, back and
 * every accessory slot from getAccessorySlots(), or the player's own
 * uploaded character GLB.
 *
 * Also plays Boxity emotes (degree deltas over the bind pose) on the rig.
 *
 * Performance: player.glb is loaded once and cloned per player; OBJ meshes
 * and textures are cached by URL; no allocation in per-frame code.
 */
import * as THREE from 'three'
import type { GLTF, GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader'
import type { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader'
import * as SkeletonUtilsModule from 'three/examples/jsm/utils/SkeletonUtils'

// the r137 typings declare a namespace, the runtime exports `clone` directly
const skeletonClone = (SkeletonUtilsModule as unknown as { clone(o: THREE.Object3D): THREE.Object3D }).clone
import { avatarCdn } from './env'
import { ACT_BOW, ACT_EAT, ACT_GUARD, ACT_MINE, ACT_SIT, ACT_SPRINT } from '../../../server/src/sim/constants.ts'

const sdk = () => window.Legion?.SDK ?? null

/** player.glb is a 6.4-unit rig with feet at y 0; the game's player is 1.8 */
export const RIG_SCALE = 1.8 / 6.4
/** yaw offset if player.glb faces -Z in model space (0 = faces +Z) */
const MODEL_YAW_OFFSET = 0

export const isEquippedId = (id: unknown): id is string =>
  typeof id === 'string' && id !== '' && id !== '-1' && id !== 'undefined'

// ---------------------------------------------------------------- caches

/**
 * The model loaders (~50 KB): a chunk of their own, fetched just after the menu shows (main.ts:
 * preloadAvatarLoaders) or when the first avatar is built, not in the code that loads before the menu.
 */
type Loaders = { GLTFLoader: typeof GLTFLoader; gltf: GLTFLoader; obj: OBJLoader }
let loadersPromise: Promise<Loaders> | null = null
const loaders = () => {
  if (!loadersPromise) {
    loadersPromise = Promise.all([import('three/examples/jsm/loaders/GLTFLoader'), import('three/examples/jsm/loaders/OBJLoader')]).then(([g, o]) => ({
      GLTFLoader: g.GLTFLoader,
      gltf: new g.GLTFLoader(),
      obj: new o.OBJLoader()
    }))
    // (the chunk did not come: the next avatar asks again)
    loadersPromise.catch(() => (loadersPromise = null))
  }
  return loadersPromise
}
/** fetch the loaders ahead (after the menu shows): the first avatar does not wait for them */
export const preloadAvatarLoaders = () => void loaders().catch(() => {})
const textureLoader = new THREE.TextureLoader()

/** an item as held: its mesh (shared geometry and material, from the first-person hand's cache) */
export type HeldModel = { mesh: THREE.Mesh; flat: boolean; stem?: boolean }
let heldModelOf: ((id: string) => HeldModel | null) | null = null
/** where other players' held items come from (main: the first-person hand builds and caches them) */
export const setHeldModels = (fn: (id: string) => HeldModel | null) => {
  heldModelOf = fn
}

/** what another player is doing (RemotePlayers fills it from the room state every frame) */
export type AvatarPose = {
  /** horizontal speed (blocks / s) */
  speed: number
  /** look pitch (radians, up +) */
  pitch: number
  /** ACT_* flags */
  act: number
  /** swing counter: a new value plays one swing */
  swing: number
  /** 0..1, eased: how far into a sneak */
  crouch: number
  held: string
  off: string
}

/** bones turned by the walk / swing / sneak / look animations (player.glb names) */
const POSE_BONES = ['Spine1', 'Neck1', 'ArmR1', 'ArmL1', 'LegR1', 'LegL1']
/** rig units: the fist, from the shoulder (the arm hangs 2.4 down) */
const FIST_DOWN = 2.15
/** held items' size (rig units; the rig is 6.4 tall for the game's 1.8) */
const HELD_FLAT = 1.9
const HELD_BLOCK = 0.95
const SWING_SECS = 0.3

let basePromise: Promise<GLTF> | null = null
/** rest transform inverses of every player.glb bone, captured once before any animation */
let baseRestInverse: Record<string, THREE.Matrix4> = {}
let baseBindPos: Map<string, THREE.Vector3> = new Map()

const loadBase = () => {
  if (!basePromise) {
    basePromise = loaders().then(l => l.gltf.loadAsync(`${avatarCdn()}/player.glb`)).then(gltf => {
      const model = gltf.scene
      model.updateMatrixWorld(true)
      const modelInverse = model.matrixWorld.clone().invert()
      baseRestInverse = {}
      model.traverse(c => {
        if ((c as THREE.Bone).isBone) {
          baseRestInverse[c.name] = modelInverse.clone().multiply(c.matrixWorld).invert()
        }
        const sm = c as THREE.SkinnedMesh
        if (sm.isSkinnedMesh && sm.skeleton && baseBindPos.size === 0) {
          sm.skeleton.bones.forEach((b, i) => {
            const p = new THREE.Vector3()
            p.setFromMatrixPosition(sm.skeleton.boneInverses[i].clone().invert())
            baseBindPos.set(b.name, p)
          })
        }
      })
      return gltf
    })
    basePromise.catch(() => {
      basePromise = null
    })
  }
  return basePromise
}

const MAX_CACHE = 64
const objCache = new Map<string, Promise<THREE.Group>>()
const texCache = new Map<string, THREE.Texture>()
const glbCache = new Map<string, Promise<GLTF>>()

const lru = <V>(map: Map<string, V>, key: string, make: () => V): V => {
  const hit = map.get(key)
  if (hit) {
    map.delete(key)
    map.set(key, hit)
    return hit
  }
  const v = make()
  map.set(key, v)
  if (map.size > MAX_CACHE) {
    const oldest = map.keys().next().value as string
    const old = map.get(oldest)
    map.delete(oldest)
    if (old instanceof THREE.Texture) old.dispose()
  }
  return v
}

const loadObj = (url: string) =>
  lru(objCache, url, () => {
    const p = loaders().then(l => l.obj.loadAsync(url))
    p.catch(() => objCache.delete(url))
    return p
  })

const loadTexture = (url: string) =>
  lru(texCache, url, () => {
    const t = textureLoader.load(url)
    t.magFilter = THREE.NearestFilter
    t.minFilter = THREE.NearestFilter
    return t
  })

const loadGlb = (url: string) =>
  lru(glbCache, url, () => {
    const p = loaders().then(l => l.gltf.loadAsync(url))
    p.catch(() => glbCache.delete(url))
    return p
  })

// ---------------------------------------------------------------- emotes

export type EmoteClip = LegionEmoteClip

const emoteClips = new Map<string, EmoteClip>()
let emotesLoaded = false

/** Fetch {apiUrl}/v1/avatar/emotes once at startup. */
export const loadEmotes = async (apiUrl: string) => {
  if (emotesLoaded) return
  emotesLoaded = true
  try {
    const res = await fetch(`${apiUrl}/v1/avatar/emotes`)
    if (!res.ok) return
    const data = await res.json()
    const list: LegionEmote[] = Array.isArray(data) ? data : data?.emotes ?? []
    for (const e of list) {
      if (e && typeof e.id === 'string' && e.clip && e.clip.tracks) emoteClips.set(e.id, e.clip)
    }
  } catch (e) {
    console.warn('[bloxity] emotes unavailable', e)
  }
}

export const getEmoteClip = (id: string) => emoteClips.get(id) ?? null

// ---------------------------------------------------------------- walks (Boxity walking animations)

/** a walk's clip by its id (getWalkById, asked once per id); null: the game's own walk (unknown id, a failed fetch) */
const walkClips = new Map<string, Promise<EmoteClip | null>>()
const walkClipOf = (id: string): Promise<EmoteClip | null> => {
  let p = walkClips.get(id)
  if (!p) {
    const avatar = window.Legion?.SDK?.avatar
    p = (avatar?.getWalkById ? avatar.getWalkById(id) : Promise.resolve(null)).then(w => (w?.clip?.tracks ? w.clip : null)).catch(() => null)
    walkClips.set(id, p)
  }
  return p
}
/** the walking speed a walk clip is authored at (one stride a second; blocks / s: the game's own walk speed) */
const WALK_SPEED = 4.3

const BLEND_IN = 0.1
const _eul = new THREE.Euler(0, 0, 0, 'XYZ')
const _q = new THREE.Quaternion()
const _q2 = new THREE.Quaternion()
const DEG = Math.PI / 180

/** Plays one emote clip on a set of bones; unknown bones are ignored. */
class EmotePlayer {
  clip: EmoteClip | null = null
  startedAt = 0
  private bones: Map<string, THREE.Bone>
  private bind: Map<string, THREE.Quaternion>

  constructor(bones: Map<string, THREE.Bone>, bind: Map<string, THREE.Quaternion>) {
    this.bones = bones
    this.bind = bind
  }

  play(clip: EmoteClip | null, now: number) {
    this.clip = clip
    this.startedAt = now
  }

  stop() {
    if (!this.clip) return
    this.clip = null
    for (const [name, bone] of this.bones) {
      const b = this.bind.get(name)
      if (b) bone.quaternion.copy(b)
    }
  }

  update(now: number) {
    const clip = this.clip
    if (!clip) return
    const elapsed = (now - this.startedAt) / 1000
    const len = clip.len > 0 ? clip.len : 1
    let t = elapsed
    if (clip.loop) t = elapsed % len
    else if (t > len) t = len
    this.pose(clip, t, Math.min(1, elapsed / BLEND_IN), false)
  }

  /** every bone back to its bind pose (a walk ended: the bones it moved and the game does not) */
  reset() {
    for (const [name, bone] of this.bones) {
      const b = this.bind.get(name)
      if (b) bone.quaternion.copy(b)
    }
  }

  /**
   * The clip's pose at `t` s on the bones, `blend` of the way from where they are. A walk keeps the head's
   * look (Neck1) and, while the arms are busy (a swing, a bow, eating, a shield), the arms.
   */
  pose(clip: EmoteClip, t: number, blend: number, walk: boolean, armsBusy = false) {
    for (const name in clip.tracks) {
      if (walk && (name === 'Neck1' || (armsBusy && name.startsWith('Arm')))) continue
      const bone = this.bones.get(name)
      const bind = this.bind.get(name)
      if (!bone || !bind) continue
      const keys = clip.tracks[name]
      if (!keys || keys.length === 0) continue

      let x: number, y: number, z: number
      if (t <= keys[0][0]) {
        x = keys[0][1]
        y = keys[0][2]
        z = keys[0][3]
      } else if (t >= keys[keys.length - 1][0]) {
        const k = keys[keys.length - 1]
        x = k[1]
        y = k[2]
        z = k[3]
      } else {
        let i = 0
        while (i < keys.length - 2 && keys[i + 1][0] <= t) i++
        const k0 = keys[i]
        const k1 = keys[i + 1]
        const span = k1[0] - k0[0]
        let s = span > 0 ? (t - k0[0]) / span : 1
        s = s * s * (3 - 2 * s)
        x = k0[1] + (k1[1] - k0[1]) * s
        y = k0[2] + (k1[2] - k0[2]) * s
        z = k0[3] + (k1[3] - k0[3]) * s
      }
      _eul.set(x * DEG, y * DEG, z * DEG)
      _q.setFromEuler(_eul)
      _q2.copy(bind).multiply(_q)
      if (blend < 1) bone.quaternion.slerp(_q2, blend)
      else bone.quaternion.copy(_q2)
    }
  }
}

// ---------------------------------------------------------------- rig

type Look = { equipped: LegionEquipped; proportions: Partial<LegionProportions> }

type AccessoryEntry = {
  object: THREE.Object3D
  bone: string
  side: 1 | -1
  mirrored: boolean
  local: THREE.Matrix4
  followOnly: boolean
  type: string
  origin: [number, number, number]
  torso: boolean
  widen: number
}

const _m = new THREE.Matrix4()
const _p = new THREE.Vector3()
const _wq = new THREE.Quaternion()
const _one = new THREE.Vector3(1, 1, 1)
const _q3 = new THREE.Quaternion()
const _s = new THREE.Vector3()
const _top = new THREE.Box3()
const _s2 = new THREE.Vector3()
const _poseEul = new THREE.Euler(0, 0, 0, 'XYZ')
const _dx = new THREE.Vector3()
const PART_MESH_NAMES: Record<string, string> = {
  head: 'default_head',
  arm_L: 'default_arm_L',
  arm_R: 'default_arm_R',
  leg_L: 'default_leg_L',
  leg_R: 'default_leg_R',
  torso: 'default_torso'
}
const PART_SLOT: Record<string, { dir: string; suffix: string; field: string }> = {
  head: { dir: 'head', suffix: '', field: 'headId' },
  arm_L: { dir: 'arms', suffix: '_L', field: 'armLId' },
  arm_R: { dir: 'arms', suffix: '_R', field: 'armRId' },
  leg_L: { dir: 'legs', suffix: '_L', field: 'legLId' },
  leg_R: { dir: 'legs', suffix: '_R', field: 'legRId' },
  torso: { dir: 'torso', suffix: '', field: 'torsoId' }
}
// ------------------------------------------------------------ shader warm-up

/**
 * The avatars' kinds of material, made once and kept: they hold their compiled shaders (three throws a
 * shader away when the last material using it is disposed, so these are never disposed).
 */
let warmKit: THREE.Group | null = null

/**
 * Meshes for compiling the avatars' shaders while a world is entered: put in the scene for the terrain's
 * warm-up (one renderer.compile for all). A dressed player's first skin otherwise compiled its shader
 * mid-play, the first time someone came near: a 100 ms stall on a phone. Covers the shapes three tells
 * apart: a skinned body with its skin (one texture), clothes and hats cut out of their texture (alpha
 * test, both sides) on a skinned or a rigid mesh, and the first-person arm (a rigid mesh with the skin,
 * no fog, in the transparent list: hand/index.ts; 'transparent' is part of three's shader key).
 * (On the rare GPU without float vertex textures the skinned shaders depend on the rig's bone count, so
 * they may still compile on first sight.)
 */
export const avatarWarmKit = () => {
  if (!warmKit) {
    const tex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1)
    const skin = new THREE.MeshLambertMaterial({ map: tex })
    const cut = new THREE.MeshLambertMaterial({ map: tex, alphaTest: 0.5, side: THREE.DoubleSide })
    const arm = new THREE.MeshLambertMaterial({ map: tex, fog: false, transparent: true })
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(9, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(9, 3))
    g.setAttribute('uv', new THREE.Float32BufferAttribute(6, 2))
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(12, 4))
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(12, 4))
    const skeleton = new THREE.Skeleton([new THREE.Bone()])
    warmKit = new THREE.Group()
    for (const m of [skin, cut]) {
      const s = new THREE.SkinnedMesh(g, m)
      s.bind(skeleton)
      warmKit.add(s, new THREE.Mesh(g, m))
    }
    warmKit.add(new THREE.Mesh(g, arm))
  }
  return warmKit
}

// ------------------------------------------------------------ one draw per texture

/** layer 0 off: an original part the merged mesh draws instead (its own `visible` stays the owner's) */
const MERGED_AWAY = 1 << 30

type Part = THREE.SkinnedMesh & { material: THREE.Material }

/** parts drawn alike: the same kind of material with the same texture and settings (each part has its own copy) */
const looksKey = (m: THREE.Material) => {
  const map = (m as THREE.MeshLambertMaterial).map
  return m.type + ':' + (map ? map.id : 0) + ':' + m.alphaTest + ':' + m.side + ':' + m.transparent + ':' + ((m as THREE.MeshLambertMaterial).color?.getHex() ?? 0)
}

/**
 * one attribute of a part into the merged array from vertex v0: a block copy when the attribute is its
 * own plain array (the usual case; per-vertex getX calls made a merge cost 10+ ms on a phone), else
 * value by value (raw values both ways, as getX gives them)
 */
const copyAttr = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, out: Float32Array | Uint16Array, v0: number, size: number) => {
  const n = a.count
  if (!(a as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute && a.itemSize === size && a.array.length === n * size) {
    out.set(a.array, v0 * size)
    return
  }
  for (let i = 0; i < n; i++) {
    const o = (v0 + i) * size
    out[o] = a.getX(i)
    if (size > 1) out[o + 1] = a.getY(i)
    if (size > 2) out[o + 2] = a.getZ(i)
    if (size > 3) out[o + 3] = a.getW(i)
  }
}

/** the parts' shapes (rest pose) in one geometry: position, normal, uv, skin indices and weights */
const mergeParts = (parts: Part[]) => {
  let verts = 0
  let idx = 0
  for (const p of parts) {
    const g = p.geometry
    verts += g.getAttribute('position').count
    idx += g.index ? g.index.count : g.getAttribute('position').count
  }
  const pos = new Float32Array(verts * 3)
  const nor = new Float32Array(verts * 3)
  const uv = new Float32Array(verts * 2)
  const si = new Uint16Array(verts * 4)
  const sw = new Float32Array(verts * 4)
  const index = verts > 65535 ? new Uint32Array(idx) : new Uint16Array(idx)
  let v0 = 0
  let i0 = 0
  for (const p of parts) {
    const g = p.geometry
    const P = g.getAttribute('position')
    copyAttr(P, pos, v0, 3)
    copyAttr(g.getAttribute('normal'), nor, v0, 3)
    copyAttr(g.getAttribute('uv'), uv, v0, 2)
    copyAttr(g.getAttribute('skinIndex'), si, v0, 4)
    copyAttr(g.getAttribute('skinWeight'), sw, v0, 4)
    const src = g.index ? g.index.array : null
    if (src) for (let k = 0; k < src.length; k++) index[i0 + k] = src[k] + v0
    else for (let k = 0; k < P.count; k++) index[i0 + k] = v0 + k
    i0 += g.index ? g.index.count : P.count
    v0 += P.count
  }
  const out = new THREE.BufferGeometry()
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3))
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  out.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4))
  out.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4))
  out.setIndex(new THREE.BufferAttribute(index, 1))
  return out
}

/** a part that can join a merge: one material, the attributes a merge copies, no morphs */
const mergeable = (o: THREE.Object3D): o is Part => {
  const m = o as THREE.SkinnedMesh
  if (!m.isSkinnedMesh || Array.isArray(m.material) || !m.visible) return false
  const g = m.geometry
  return !!(g.getAttribute('position') && g.getAttribute('normal') && g.getAttribute('uv') && g.getAttribute('skinIndex') && g.getAttribute('skinWeight')) && !g.morphAttributes.position
}

const ABOVE_SPINE = new Set([
  'Spine2', 'ArmL_Offset', 'ArmL1', 'ArmL2', 'ArmR_Offset', 'ArmR1', 'ArmR2', 'Neck_Offset', 'Neck1'
])
const CS = 0.8

/**
 * One other player's visible avatar. `root` is positioned by RemotePlayers
 * (feet position + yaw); the rig lives in a scaled child group.
 */
/** hurt: green and blue down to this, and a red glow (seen in the dark too) */
const HURT_GB = 0.42
const HURT_GLOW = 0.3
/**
 * the frame time of the last merge any avatar made: one merge a frame. A new avatar's rig, its merge
 * and its first draw (geometry and material set-up on the GPU) in one frame were a 60+ ms frame on a
 * phone; now each is a frame of its own, and two players arriving together do not add up
 */
let mergedAt = -1

export class RemoteAvatar {
  root: THREE.Group
  model: THREE.Group | null = null
  private holder = new THREE.Group()
  /** the rig is drawn (built, merged once, shown the frame after): till then the player is a box */
  get drawn() {
    return !!this.model && this.holder.visible
  }
  private disposed = false
  private revision = 0
  private look: Look | null = null
  private handle: LegionDressHandle | null = null
  private manual = false
  private customCharacterId: string | null = null
  private bones = new Map<string, THREE.Bone>()
  private bind = new Map<string, THREE.Quaternion>()
  private boneRest = new Map<string, { p: THREE.Vector3; q: THREE.Quaternion; s: THREE.Vector3 }>()
  private emote: EmotePlayer | null = null
  /** the player's Boxity walk (walkId), played instead of the game's walk while walking (not sprinting) */
  private walker: EmotePlayer | null = null
  private walkId = ''
  private walkClip: EmoteClip | null = null
  /** where in the walk clip (s), and how long it has played (its blend in) */
  private walkT = 0
  private walkFor = 0
  private skeleton: THREE.Skeleton | null = null
  private partMeshes: Record<string, THREE.SkinnedMesh> = {}
  private origGeos: Record<string, THREE.BufferGeometry> = {}
  private materials: THREE.Material[] = []
  private hat: THREE.Object3D | null = null
  private back: THREE.Object3D | null = null
  private accessories: Record<string, AccessoryEntry[] | null> = {}
  private current: LegionEquipped = {}
  /** the rig the current look was put on (a new rig is dressed from scratch) */
  private dressedModel: THREE.Group | null = null
  private props: Partial<LegionProportions> = {}
  private neckOffsetBindY = 0
  private character: LegionCharacter | null = null
  /** set while an emote is playing so the owner can stop it on movement */
  emoteId = ''
  /** how far above the feet the top of the avatar is (head, hair, hat; blocks), 0 until measured */
  headTop = 0
  private topAt = -1e9
  /** the head bone's scale at rest, relative to the rig (a bigger head now = a taller top) */
  private neckRest = 1
  /** the body parts drawn as one mesh per texture (an avatar is 6+ parts: 6+ draw calls otherwise) */
  private merged: THREE.SkinnedMesh[] = []
  private mergedFrom: Part[] = []
  private mergeKey = ''
  private mergeAt = 0

  // ---- animation (walk, swing, sneak, look, items in the hands)
  /** each posed bone's parent turn at rest (model space), and its inverse */
  private poseParent = new Map<string, { q: THREE.Quaternion; inv: THREE.Quaternion }>()
  /** at the fists, in the model's axes (children of the arm bones) */
  private fistR: THREE.Group | null = null
  private fistL: THREE.Group | null = null
  private heldR = ''
  private heldL = ''
  private heldMeshR: THREE.Mesh | null = null
  private heldMeshL: THREE.Mesh | null = null
  private walkPhase = 0
  private walkAmp = 0
  private swingT = 1
  private lastSwing = -1

  constructor(root: THREE.Group) {
    this.root = root
    this.holder.scale.setScalar(RIG_SCALE)
    this.holder.rotation.y = MODEL_YAW_OFFSET
    root.add(this.holder)
  }

  /**
   * The top of the avatar above its feet, measured about once a second (avatars differ: tall bodies,
   * big heads, spiky hair, hats, custom characters), so a name tag can sit above it. The meshes' rest
   * shapes give the box; a head made bigger through its bone (headScale) is allowed for on top.
   */
  measureTop(now: number) {
    if (!this.model || now - this.topAt < 1000) return this.headTop
    this.topAt = now
    _top.setFromObject(this.holder)
    if (_top.isEmpty() || !Number.isFinite(_top.max.y)) return this.headTop
    const feet = this.root.getWorldPosition(_p).y
    let top = _top.max.y - feet
    // a head made bigger through its bone (any dressing path): the mesh box is its rest size
    const neck = this.bones.get('Neck1')
    const hs = neck ? neck.getWorldScale(_s).y / this.holder.getWorldScale(_s2).y / this.neckRest : 1
    if (neck && hs > 1.02) {
      const n = neck.getWorldPosition(_p).y - feet
      if (top > n) top = n + (top - n) * hs
    }
    // a sane range (a broken model must not throw the tag across the sky)
    this.headTop = Math.max(1, Math.min(4, top))
    return this.headTop
  }

  /** Apply a (possibly new) look. Safe to call often; no-op when unchanged. */
  setLook(equipped: LegionEquipped, proportions: Partial<LegionProportions>) {
    const next: Look = { equipped: { ...equipped }, proportions: { ...proportions } }
    const same =
      this.look &&
      JSON.stringify(this.look.equipped) === JSON.stringify(next.equipped) &&
      JSON.stringify(this.look.proportions) === JSON.stringify(next.proportions)
    this.look = next
    if (same) return
    // the walk (ids only; its clip asked from Boxity once per id)
    const walkId = isEquippedId(next.equipped.walkId) ? next.equipped.walkId : ''
    if (walkId !== this.walkId) {
      this.walkId = walkId
      this.walkClip = null
      if (walkId) void walkClipOf(walkId).then(c => this.walkId === walkId && (this.walkClip = c))
    }
    // a new look: measure the top again soon (once the parts are on)
    this.topAt = -1e9
    void this.apply(next, ++this.revision)
  }

  /**
   * the look could not go on yet (the SDK still on its way, the base model did not load): tried again a
   * little later (2 s, then longer, at most 30 s), so the player never stays a box for good
   */
  private retryLater(rev: number) {
    if (this.retryTimer || this.disposed || rev !== this.revision) return
    this.retryMs = Math.min(30000, this.retryMs * 2)
    this.retryTimer = setTimeout(() => {
      this.retryTimer = 0
      if (this.disposed || rev !== this.revision || !this.look) return
      void this.apply(this.look, ++this.revision)
    }, this.retryMs)
  }
  private retryTimer: ReturnType<typeof setTimeout> | 0 = 0
  private retryMs = 1000

  private async apply(look: Look, rev: number) {
    const s = sdk()
    if (this.disposed) return
    if (!s) return this.retryLater(rev)
    const characterId = look.equipped.characterId
    const custom = isEquippedId(characterId) ? characterId : null

    // custom character: its own GLB instead of player.glb
    if (custom !== this.customCharacterId || !this.model) {
      await this.buildRig(custom, rev)
      if (rev !== this.revision || this.disposed) return
      if (!this.model) return this.retryLater(rev)
    }

    if (!custom) {
      const key = this.outfitKey(look)
      if (key && s.character?.canDress(key)) {
        if (this.manual) this.clearManual()
        this.manual = false
        if (this.handle) {
          await this.handle.update(key)
        } else {
          const handle = await s.character.dress({
            THREE,
            GLTFLoader: (await loaders()).GLTFLoader,
            root: this.model,
            outfitKey: key
          })
          if (rev !== this.revision || this.disposed) {
            handle?.dispose()
            return
          }
          this.handle = handle
        }
        if (this.handle) return
      }
    }

    // manual path
    if (this.handle) {
      this.handle.dispose()
      this.handle = null
    }
    this.manual = true
    this.props = look.proportions
    this.applyEquipped(look.equipped, rev)
  }

  private outfitKey(look: Look) {
    const s = sdk()
    if (!s?.avatar.getOutfitKeyFor) return ''
    try {
      return s.avatar.getOutfitKeyFor({ ...look.equipped, proportions: look.proportions } as unknown as LegionEquipped) || ''
    } catch {
      return ''
    }
  }

  private async buildRig(customId: string | null, rev: number) {
    const s = sdk()
    this.teardownRig()
    let scene: THREE.Group | null = null
    this.character = null

    if (customId && s) {
      try {
        const ch = await s.avatar.getCharacterFor({ characterId: customId })
        if (ch?.glbUrl) {
          const gltf = await loadGlb(ch.glbUrl)
          scene = skeletonClone(gltf.scene) as THREE.Group
          this.character = ch
        }
      } catch (e) {
        console.warn('[bloxity] custom character failed, using regular avatar', e)
      }
    }
    if (!scene) {
      try {
        const base = await loadBase()
        scene = skeletonClone(base.scene) as THREE.Group
        customId = null
      } catch (e) {
        console.warn('[bloxity] player.glb failed to load', e)
        return
      }
    }
    if (rev !== this.revision || this.disposed) return

    this.customCharacterId = customId
    this.model = scene
    this.holder.add(scene)
    // hidden till its parts are merged (update): not built, merged and drawn all in one frame
    this.holder.visible = false
    this.mergeAt = -1e9

    scene.traverse(c => {
      const b = c as THREE.Bone
      if (b.isBone) {
        this.bones.set(b.name, b)
        this.bind.set(b.name, b.quaternion.clone())
        this.boneRest.set(b.name, { p: b.position.clone(), q: b.quaternion.clone(), s: b.scale.clone() })
        if (b.name === 'Neck_Offset') this.neckOffsetBindY = b.position.y
      }
      const sm = c as THREE.SkinnedMesh
      if (sm.isSkinnedMesh) {
        sm.frustumCulled = false
        if (!this.skeleton) this.skeleton = sm.skeleton
        const mat = new THREE.MeshLambertMaterial({ color: 0xffffff })
        sm.material = mat
        this.materials.push(mat)
        for (const slot in PART_MESH_NAMES) {
          if (sm.name.toLowerCase() === PART_MESH_NAMES[slot].toLowerCase()) {
            this.partMeshes[slot] = sm
            this.origGeos[slot] = sm.geometry
          }
        }
      }
    })
    if (this.skeleton) this.shareSkeleton(scene, this.skeleton)
    if (this.skeleton && !this.character) this.patchSkeleton(this.skeleton)
    this.emote = new EmotePlayer(this.bones, this.bind)
    this.walker = new EmotePlayer(this.bones, this.bind)
    this.preparePose(scene)
    // the custom character gets its own texture, nothing else
    if (this.character?.textureUrl) {
      const tex = loadTexture(this.character.textureUrl)
      tex.flipY = false
      for (const m of this.materials) {
        ;(m as THREE.MeshLambertMaterial).map = tex
        m.needsUpdate = true
      }
    }
  }

  // ------------------------------------------------------------ manual look

  private applyEquipped(eq: LegionEquipped, rev: number) {
    const s = sdk()
    if (!s || !this.model) return
    // a new rig (first look, or back from a custom character) gets the whole look: an empty look
    // (a guest) still needs its default skin, or the avatar stays plain white
    const fresh = this.dressedModel !== this.model
    this.dressedModel = this.model
    const prev: LegionEquipped = fresh ? { skinId: '(new rig)' } : this.current
    this.current = { ...eq }
    const custom = !!this.character

    if (!custom) {
      if (fresh || ['skinId', 'pantsId', 'shirtId', 'faceId', 'makeupId'].some(f => eq[f] !== prev[f])) {
        const tex = loadTexture(s.avatar.getSkinTextureUrlFor(eq))
        tex.flipY = false
        for (const m of this.materials) {
          ;(m as THREE.MeshLambertMaterial).map = tex
          m.needsUpdate = true
        }
      }
      for (const slot in PART_SLOT) {
        const f = PART_SLOT[slot].field
        if (fresh || eq[f] !== prev[f]) this.swapPart(slot, eq[f], rev)
      }
    }
    if (eq.hatId !== prev.hatId || !this.hat) this.loadHeadItem('hat', eq.hatId, rev)
    if (eq.backId !== prev.backId || !this.back) this.loadBack(eq.backId, rev)
    for (const slot of s.avatar.getAccessorySlots()) {
      if (eq[slot.field] !== prev[slot.field] || !(slot.field in this.accessories)) {
        this.loadAccessory(slot, eq[slot.field], rev)
      }
    }
  }

  private material(url: string) {
    const tex = loadTexture(url)
    // alphaTest cuts the holes; not 'transparent' (three draws transparent double-sided meshes twice,
    // recompiling the material state each time)
    const mat = new THREE.MeshLambertMaterial({ map: tex, alphaTest: 0.5, side: THREE.DoubleSide })
    this.materials.push(mat)
    return mat
  }

  private swapPart(slot: string, itemId: string | null | undefined, rev: number) {
    const target = this.partMeshes[slot]
    if (!target) return
    if (!isEquippedId(itemId)) {
      target.geometry = this.origGeos[slot]
      return
    }
    const info = PART_SLOT[slot]
    loadGlb(`${avatarCdn()}/parts/${info.dir}/${itemId}${info.suffix}.glb`)
      .then(gltf => {
        if (rev !== this.revision || this.disposed || this.current[info.field] !== itemId) return
        let sm: THREE.SkinnedMesh | null = null
        let rm: THREE.Mesh | null = null
        gltf.scene.traverse(c => {
          if ((c as THREE.SkinnedMesh).isSkinnedMesh && !sm) sm = c as THREE.SkinnedMesh
          else if ((c as THREE.Mesh).isMesh && !rm) rm = c as THREE.Mesh
        })
        const skinned = sm as THREE.SkinnedMesh | null
        if (!skinned) {
          if (rm) target.geometry = (rm as THREE.Mesh).geometry
          return
        }
        if (this.skeleton && skinned.skeleton) {
          const geo = skinned.geometry.clone()
          const nameMap = new Map<string, number>()
          this.skeleton.bones.forEach((b, i) => nameMap.set(b.name, i))
          const idxMap = new Map<number, number>()
          skinned.skeleton.bones.forEach((b, i) => {
            const ci = nameMap.get(b.name)
            if (ci !== undefined) idxMap.set(i, ci)
          })
          const si = geo.getAttribute('skinIndex') as THREE.BufferAttribute | undefined
          if (si) {
            const arr = si.array as unknown as number[]
            for (let i = 0; i < arr.length; i++) {
              const m = idxMap.get(arr[i])
              if (m !== undefined) arr[i] = m
            }
            si.needsUpdate = true
          }
          target.geometry = geo
        } else {
          target.geometry = skinned.geometry
        }
      })
      .catch(e => console.warn(`[bloxity] part ${slot} failed`, e))
  }

  /** hat / hair / mask share placement: Neck1, local (0, 0.8, 0) in player.glb */
  private loadHeadItem(kind: 'hat', id: string | null | undefined, rev: number) {
    if (this.hat) {
      this.hat.parent?.remove(this.hat)
      this.hat = null
    }
    if (!isEquippedId(id)) return
    const cdn = avatarCdn()
    loadObj(`${cdn}/items/hats/${id}.obj`)
      .then(src => {
        if (rev !== this.revision || this.disposed || this.current.hatId !== id) return
        const obj = src.clone()
        const mat = this.material(`${cdn}/textures/hats/${id}.png`)
        obj.traverse(c => {
          if ((c as THREE.Mesh).isMesh) (c as THREE.Mesh).material = mat
        })
        this.attachHeadOrTorso(obj, 'Neck1', [0, 5.6, 0], [0, 0.8, 0])
        this.hat = obj
        void kind
      })
      .catch(e => console.warn('[bloxity] hat failed', e))
  }

  private loadBack(id: string | null | undefined, rev: number) {
    if (this.back) {
      this.back.parent?.remove(this.back)
      this.back = null
    }
    if (!isEquippedId(id)) return
    const cdn = avatarCdn()
    loadObj(`${cdn}/items/back/${id}.obj`)
      .then(src => {
        if (rev !== this.revision || this.disposed || this.current.backId !== id) return
        const obj = src.clone()
        const mat = this.material(`${cdn}/textures/back/${id}.png`)
        obj.traverse(c => {
          if ((c as THREE.Mesh).isMesh) (c as THREE.Mesh).material = mat
        })
        this.attachHeadOrTorso(obj, 'Spine2', [0, 4.2, 0], [0, 0, 0])
        this.back = obj
      })
      .catch(e => console.warn('[bloxity] back item failed', e))
  }

  /**
   * Regular rig: child of the bone at the standard local offset.
   * Custom character: local = characterAccessoryMatrix(character, bone) *
   * modelPlacement, or scale(anchor) * standard local when M is null.
   */
  private attachHeadOrTorso(
    obj: THREE.Object3D,
    boneName: string,
    modelPlacement: [number, number, number],
    standardLocal: [number, number, number]
  ) {
    const bone = this.bones.get(boneName)
    if (!bone) return
    const ch = this.character
    if (ch) {
      const s = sdk()
      const M = s?.avatar.characterAccessoryMatrix?.(ch, boneName) ?? null
      obj.matrixAutoUpdate = false
      if (M && M.length === 16) {
        obj.matrix.fromArray(M).multiply(_m.makeTranslation(...modelPlacement))
      } else {
        const a = ch.rig.anchors?.[boneName] ?? 1
        obj.matrix.makeScale(a, a, a).multiply(_m.makeTranslation(...standardLocal))
      }
    } else {
      obj.position.set(...standardLocal)
    }
    bone.add(obj)
  }

  private accessoryLocal(boneName: string, origin: [number, number, number], mirrored: boolean, widen = 1) {
    const rest = baseRestInverse[boneName]
    const local = rest ? rest.clone() : new THREE.Matrix4()
    if (mirrored || widen !== 1) local.multiply(new THREE.Matrix4().makeScale(mirrored ? -widen : widen, 1, 1))
    local.multiply(new THREE.Matrix4().makeTranslation(origin[0], origin[1], origin[2]))
    if (this.character) {
      const a = this.character.rig.anchors?.[boneName] ?? 1
      local.premultiply(new THREE.Matrix4().makeScale(a, a, a))
    }
    return local
  }

  private loadAccessory(slot: LegionAccessorySlot, id: string | null | undefined, rev: number) {
    const old = this.accessories[slot.field]
    if (old) for (const e of old) e.object.parent?.remove(e.object)
    this.accessories[slot.field] = null
    const s = sdk()
    const urls = s?.avatar.getAccessoryUrls(slot.field, id)
    if (!urls || !isEquippedId(id)) return
    loadObj(urls.mesh)
      .then(src => {
        if (rev !== this.revision || this.disposed || this.current[slot.field] !== id) return
        const mat = this.material(urls.texture)
        const make = () => {
          const o = src.clone()
          o.traverse(c => {
            if ((c as THREE.Mesh).isMesh) (c as THREE.Mesh).material = mat
          })
          return o
        }
        const torso = slot.bone === 'Spine1' || slot.bone === 'Spine2'
        const head = slot.bone === 'Neck1'
        const entries: AccessoryEntry[] = [
          {
            object: make(), bone: slot.bone, side: 1, mirrored: false,
            local: this.accessoryLocal(slot.bone, slot.origin, false),
            followOnly: !slot.inheritScale, type: slot.type, origin: slot.origin, torso, widen: 1
          }
        ]
        if (slot.mirrorBone) {
          entries.push({
            object: make(), bone: slot.mirrorBone, side: -1, mirrored: !slot.mirroredFile,
            local: this.accessoryLocal(slot.mirrorBone, slot.origin, !slot.mirroredFile),
            followOnly: !slot.inheritScale, type: slot.type, origin: slot.origin, torso, widen: 1
          })
        }
        for (const e of entries) {
          e.object.matrixAutoUpdate = false
          if (e.followOnly) {
            this.holder.add(e.object)
          } else if (this.character && (torso || head)) {
            // custom character head/torso items: M * modelPlacement
            const M = s?.avatar.characterAccessoryMatrix?.(this.character, e.bone) ?? null
            if (M && M.length === 16) {
              e.local = new THREE.Matrix4().fromArray(M).multiply(
                new THREE.Matrix4().makeTranslation(slot.origin[0], slot.origin[1], slot.origin[2])
              )
            }
            e.object.matrix.copy(e.local)
            this.bones.get(e.bone)?.add(e.object)
          } else {
            e.object.matrix.copy(e.local)
            this.bones.get(e.bone)?.add(e.object)
          }
        }
        this.accessories[slot.field] = entries
      })
      .catch(e => console.warn(`[bloxity] ${slot.label} failed`, e))
  }

  /**
   * shoulderWidth / torsoScaleX / legOffsetX move vertices (not bones) by
   * patching skeleton.boneMatrices, like Boxity's own renderer.
   */
  /**
   * Every body part of the rig comes with its own copy of the same skeleton; each copy works out and
   * uploads its bone matrices every frame (a phone-sized cost per avatar). Parts with the same bones
   * share the first one instead: one skeleton per avatar.
   */
  private shareSkeleton(scene: THREE.Object3D, skel: THREE.Skeleton) {
    const same = (o: THREE.Skeleton) => {
      if (o.bones.length !== skel.bones.length) return false
      for (let i = 0; i < o.bones.length; i++) {
        if (o.bones[i] !== skel.bones[i]) return false
        const a = o.boneInverses[i].elements
        const b = skel.boneInverses[i].elements
        for (let k = 0; k < 16; k++) if (Math.abs(a[k] - b[k]) > 1e-4) return false
      }
      return true
    }
    scene.traverse(c => {
      const sm = c as THREE.SkinnedMesh
      if (!sm.isSkinnedMesh || sm.skeleton === skel || !same(sm.skeleton)) return
      sm.skeleton.dispose()
      sm.bind(skel, sm.bindMatrix)
    })
  }

  private patchSkeleton(skel: THREE.Skeleton) {
    const orig = skel.update.bind(skel)
    const spine1X = baseBindPos.get('Spine1')?.x ?? 0
    const self = this
    skel.update = function () {
      orig()
      if (!self.manual) return
      const p = self.props
      const sw = p.shoulderWidth ?? 1
      const lox = p.legOffsetX ?? 1
      const tsx = p.torsoScaleX ?? 1
      if (sw === 1 && lox === 1 && tsx === 1) return
      const bm = this.boneMatrices
      for (let i = 0; i < this.bones.length; i++) {
        const name = this.bones[i].name
        const off = i * 16
        if ((name === 'Spine1' || name === 'Spine2') && tsx !== 1) {
          bm[off] *= tsx
          bm[off + 1] *= tsx
          bm[off + 2] *= tsx
          bm[off + 3] *= tsx
        }
        if (ABOVE_SPINE.has(name) && tsx !== 1) {
          const bp = baseBindPos.get(name)
          if (bp) bm[off + 12] += (bp.x - spine1X) * (tsx - 1) * CS
        }
        if (sw !== 1 && name.startsWith('Arm')) {
          const refX = baseBindPos.get(name.startsWith('ArmL') ? 'ArmL_Offset' : 'ArmR_Offset')?.x ?? 0
          if (refX) bm[off + 12] += refX * (sw - 1) * CS
        }
        if (lox !== 1 && name.startsWith('Leg')) {
          const refX = baseBindPos.get(name.startsWith('LegL') ? 'LegL_Offset' : 'LegR_Offset')?.x ?? 0
          if (refX) bm[off + 12] += refX * (lox - 1) * CS
        }
      }
    }
  }

  private clearManual() {
    if (this.hat) this.hat.parent?.remove(this.hat)
    if (this.back) this.back.parent?.remove(this.back)
    this.hat = this.back = null
    for (const k in this.accessories) {
      const es = this.accessories[k]
      if (es) for (const e of es) e.object.parent?.remove(e.object)
    }
    this.accessories = {}
    this.current = {}
    for (const slot in this.partMeshes) this.partMeshes[slot].geometry = this.origGeos[slot]
    this.props = {}
  }

  // ------------------------------------------------------------ per frame

  /** Called every frame by RemotePlayers. `moving` stops a running emote. */
  update(now: number, moving: boolean) {
    if (!this.model) return
    if (now - this.mergeAt > 500 && now !== mergedAt) {
      this.mergeAt = now
      if (this.remerge()) mergedAt = now
    } else if (!this.holder.visible && now !== this.mergeAt) this.holder.visible = true
    if (this.emote) {
      if (moving && this.emote.clip) {
        this.emote.stop()
        this.emoteId = ''
      }
      this.emote.update(now)
    }
    if (this.manual && !this.character) this.applyProportions()
    if (this.manual) this.followAccessories()
  }

  private applyProportions() {
    const p = this.props
    const h = p.height ?? 1
    const al = p.armLength ?? 1
    const hs = p.headScale ?? 1
    const nh = p.neckHeight ?? 1
    if (this.model) this.model.scale.set(1, h, 1)
    for (const [name, bone] of this.bones) {
      const d = this.boneRest.get(name)
      if (!d) continue
      bone.position.copy(d.p)
      bone.scale.copy(d.s)
      if (name.startsWith('Arm')) bone.scale.y = d.s.y * al
      if (name === 'Neck_Offset') {
        bone.position.y += (h - hs) * d.p.y
        bone.position.y += this.neckOffsetBindY * (nh - 1) * 0.8
      }
      if (name === 'Neck1') bone.scale.set(d.s.x * hs, (d.s.y * hs) / h, d.s.z * hs)
    }
    if (this.back) this.back.scale.x = h
  }

  private followAccessories() {
    const p = this.props
    const sw = p.shoulderWidth ?? 1
    const tsx = p.torsoScaleX ?? 1
    const lox = p.legOffsetX ?? 1
    for (const k in this.accessories) {
      const entries = this.accessories[k]
      if (!entries) continue
      for (const e of entries) {
        const bone = this.bones.get(e.bone)
        if (!bone) continue
        if (!e.followOnly) {
          if (e.torso && !this.character && e.widen !== tsx) {
            e.widen = tsx
            e.object.matrix.copy(this.accessoryLocal(e.bone, e.origin, e.mirrored, tsx))
          }
          continue
        }
        // hands / shoes: follow bone position + rotation only (scale 1)
        bone.getWorldPosition(_p)
        bone.getWorldQuaternion(_wq)
        const dx = e.type === 'shoes' ? CS * 0.6 * (lox - 1) : CS * (2 * (sw - 1) + 2 * (tsx - 1))
        if (dx && !this.character) {
          _dx.set(e.side * dx * RIG_SCALE, 0, 0).applyQuaternion(this.root.quaternion)
          _p.add(_dx)
        }
        // into holder-local space (holder is scaled; the local matrix is in rig units)
        this.holder.worldToLocal(_p)
        _wq.premultiply(_q.copy(this.holder.getWorldQuaternion(_q2)).invert())
        e.object.matrix.compose(_p, _wq, _one).multiply(e.local)
      }
    }
  }

  // ------------------------------------------------------------ animation

  /** the posed bones' rest frames and the fists (once per rig, while it is still at rest) */
  private preparePose(scene: THREE.Object3D) {
    this.poseParent.clear()
    this.fistR = this.fistL = null
    this.heldR = this.heldL = ''
    this.heldMeshR = this.heldMeshL = null
    this.lastSwing = -1
    scene.updateMatrixWorld(true)
    const toModel = new THREE.Matrix4().copy(scene.matrixWorld).invert()
    const m = new THREE.Matrix4()
    for (const name of POSE_BONES) {
      const bone = this.bones.get(name)
      if (!bone?.parent) continue
      const q = new THREE.Quaternion()
      m.multiplyMatrices(toModel, bone.parent.matrixWorld).decompose(_p, q, _s)
      this.poseParent.set(name, { q, inv: q.clone().invert() })
    }
    // a fist: a group under the arm bone that undoes the bone's rest turn (model axes), at the hand
    const fist = (name: string) => {
      const bone = this.bones.get(name)
      if (!bone) return null
      const world = new THREE.Quaternion()
      m.multiplyMatrices(toModel, bone.matrixWorld).decompose(_p, world, _s)
      const g = new THREE.Group()
      g.quaternion.copy(world).invert()
      g.position.set(0, -FIST_DOWN, 0).applyQuaternion(g.quaternion).divide(_s)
      bone.add(g)
      return g
    }
    const neck = this.bones.get('Neck1')
    this.neckRest = neck ? neck.getWorldScale(_s).y / this.holder.getWorldScale(_s2).y || 1 : 1
    this.fistR = fist('ArmR1')
    this.fistL = fist('ArmL1')
  }

  /** turn a bone by a model-space rotation from its rest pose (about its own pivot) */
  private turn(name: string, x: number, z: number) {
    const bone = this.bones.get(name)
    const pp = this.poseParent.get(name)
    const rest = this.boneRest.get(name)
    if (!bone || !pp || !rest) return
    _q3.setFromEuler(_poseEul.set(x, 0, z))
    // local = parent^-1 * R * parent * rest
    bone.quaternion.copy(pp.inv).multiply(_q3).multiply(pp.q).multiply(rest.q)
  }

  /** an item into a fist (a new mesh on the shared geometry; still loading: tried again next frame) */
  private hold(right: boolean, id: string) {
    const fist = right ? this.fistR : this.fistL
    if (!fist) return
    const old = right ? this.heldMeshR : this.heldMeshL
    if (old) fist.remove(old)
    let mesh: THREE.Mesh | null = null
    const model = id && heldModelOf ? heldModelOf(id) : null
    if (model) {
      mesh = new THREE.Mesh(model.mesh.geometry, model.mesh.material)
      if (id === 'shield') {
        // the shield's face forwards, on the forearm
        mesh.scale.setScalar(HELD_FLAT * 1.1)
        mesh.position.set(right ? 0.25 : -0.25, 0.7, 0.55)
      } else if (!model.flat) {
        // a block in front of the fist
        mesh.scale.setScalar(HELD_BLOCK)
        mesh.position.set(0, -0.35, 0.55)
      } else {
        // a sprite held edge-on to the player's sides: its tip (the icon's top right) forwards and
        // up, its handle (bottom left) in the fist; upright ones (a torch) point forwards out of it
        mesh.scale.setScalar(HELD_FLAT)
        if (model.stem) {
          mesh.rotation.set(Math.PI / 2 - 0.35, -Math.PI / 2, 0, 'XYZ')
          mesh.position.set(0, -0.1, 0.45)
        } else {
          mesh.rotation.set(0, -Math.PI / 2, 0)
          mesh.position.set(0, 0.3 * HELD_FLAT, 0.3 * HELD_FLAT)
        }
      }
      fist.add(mesh)
    }
    if (right) {
      this.heldMeshR = mesh
      this.heldR = model || !id ? id : ''
    } else {
      this.heldMeshL = mesh
      this.heldL = model || !id ? id : ''
    }
  }

  /**
   * Called every frame for a dressed player near enough to see: walking legs and arms, the head's
   * pitch, a sneak's lean, the arm swing (hits, placing, mining), eating, a drawn bow, a raised
   * shield, and the items in both hands. No allocation (only when the held item changes).
   */
  animate(dt: number, now: number, st: AvatarPose) {
    if (!this.model || !this.poseParent.size) return
    if (st.held !== this.heldR || (st.held && !this.heldMeshR)) this.hold(true, st.held)
    if (st.off !== this.heldL || (st.off && !this.heldMeshL)) this.hold(false, st.off)
    // an emote moves the bones itself
    if (this.emote?.clip) return
    const k = 1 - Math.exp(-dt * 10)
    this.walkAmp += (Math.min(1, st.speed / 4.3) - this.walkAmp) * k
    this.walkPhase = (this.walkPhase + dt * st.speed * 2.6) % (Math.PI * 2)
    const sprint = st.act & ACT_SPRINT ? 1.25 : 1
    // the player's Boxity walk while walking (the game's own run, idle, sitting and jumps stay)
    const walk = this.walker && this.walkClip && st.speed > 0.5 && !(st.act & (ACT_SPRINT | ACT_SIT)) ? this.walkClip : null
    if (!walk && this.walkFor > 0) {
      this.walkFor = 0
      this.walker?.reset()
    }
    const leg = walk ? 0 : Math.sin(this.walkPhase) * 0.75 * this.walkAmp * sprint
    if (st.swing !== this.lastSwing) {
      if (this.lastSwing >= 0) this.swingT = 0
      this.lastSwing = st.swing
    }
    if (st.act & ACT_MINE && this.swingT >= 1) this.swingT = 0
    if (this.swingT < 1) this.swingT = Math.min(1, this.swingT + dt / SWING_SECS)
    const sw = this.swingT < 1 ? Math.sin(Math.sqrt(this.swingT) * Math.PI) : 0
    const lean = 0.45 * st.crouch
    const pitch = Math.max(-1.2, Math.min(1.2, st.pitch))

    // sitting on a chair: both legs out in front, resting on the seat (the body is lowered by the eye's height)
    const sit = st.act & ACT_SIT
    this.turn('Spine1', sit ? 0 : lean, 0)
    this.turn('Neck1', -pitch - (sit ? 0 : lean), 0)
    this.turn('LegR1', sit ? -1.45 : leg, 0)
    this.turn('LegL1', sit ? -1.45 : -leg, 0)

    // arms: the walk's counter swing; the right one forwards a little when it holds something
    let rx = -leg * 0.8 + (st.held ? -0.3 : 0)
    let rz = 0
    let lx = leg * 0.8 + (st.off ? -0.2 : 0)
    let lz = 0
    const shieldLeft = st.off === 'shield'
    if (st.act & ACT_BOW) {
      rx = lx = -1.45 - pitch
      rz = 0.15
      lz = -0.45
    } else if (st.act & ACT_EAT) {
      rx = -1.2 + Math.sin(now * 0.02) * 0.12
      rz = 0.45
    } else if (st.act & ACT_GUARD) {
      if (shieldLeft) {
        lx = -0.9
        lz = -0.35
      } else {
        rx = -0.9
        rz = 0.35
      }
    }
    // the swing: up and across, then back down
    rx -= sw * 1.5
    rz += sw * 0.4
    this.turn('ArmR1', rx, rz)
    this.turn('ArmL1', lx, lz)
    if (walk && this.walker) {
      // played at the speed walked: one stride a second at the walk speed
      const len = walk.len > 0 ? walk.len : 1
      this.walkT = (this.walkT + (dt * st.speed) / WALK_SPEED) % len
      this.walkFor += dt
      this.walker.pose(walk, this.walkT, Math.min(1, this.walkFor / BLEND_IN), true, sw > 0 || (st.act & (ACT_BOW | ACT_EAT | ACT_GUARD)) !== 0)
    }
  }

  // ------------------------------------------------------------ emotes

  playEmote(id: string, now: number) {
    const clip = getEmoteClip(id)
    this.emoteId = clip ? id : ''
    if (this.emote) this.emote.play(clip, now)
  }

  stopEmote() {
    this.emoteId = ''
    this.emote?.stop()
  }

  // ------------------------------------------------------------ teardown

  /**
   * Draw the body parts that share a texture, a skeleton and a place as ONE skinned mesh (the parts
   * stay, out of the camera's layer, for whoever dresses them: the Boxity SDK or the manual path).
   * Checked twice a second; rebuilt only when a part, its shape, material or visibility changed.
   */
  /** true when the merged meshes were made again */
  private remerge() {
    const model = this.model
    if (!model) return false
    const parts: Part[] = []
    model.traverse(o => {
      if (mergeable(o) && !this.merged.includes(o)) parts.push(o)
    })
    let key = ''
    for (const p of parts) key += p.id + ':' + p.geometry.id + ':' + looksKey(p.material) + ':' + p.skeleton.uuid + ':' + (p.parent?.id ?? 0) + ';'
    if (key === this.mergeKey) return false
    this.mergeKey = key
    this.unmerge()
    // groups: same look, skeleton, parent, bind matrix and place
    const groups = new Map<string, Part[]>()
    for (const p of parts) {
      const k = looksKey(p.material) + '|' + p.skeleton.uuid + '|' + (p.parent?.id ?? 0) + '|' + p.bindMatrix.elements.map(e => e.toFixed(4)).join(',') + '|' + p.matrix.elements.map(e => e.toFixed(4)).join(',')
      const g = groups.get(k)
      if (g) g.push(p)
      else groups.set(k, [p])
    }
    for (const g of groups.values()) {
      const first = g[0]
      const parent = first.parent
      if (g.length < 2 || !parent) continue
      const mesh = new THREE.SkinnedMesh(mergeParts(g), first.material)
      mesh.name = 'merged-parts'
      mesh.frustumCulled = false
      mesh.position.copy(first.position)
      mesh.quaternion.copy(first.quaternion)
      mesh.scale.copy(first.scale)
      mesh.bindMode = first.bindMode
      parent.add(mesh)
      mesh.bind(first.skeleton, first.bindMatrix)
      for (const p of g) {
        p.layers.mask = MERGED_AWAY
        this.mergedFrom.push(p)
      }
      this.merged.push(mesh)
    }
    return true
  }

  private unmerge() {
    for (const m of this.merged) {
      m.parent?.remove(m)
      m.geometry.dispose()
    }
    for (const p of this.mergedFrom) p.layers.set(0)
    this.merged = []
    this.mergedFrom = []
  }

  private teardownRig() {
    this.unmerge()
    this.mergeKey = ''
    this.handle?.dispose()
    this.handle = null
    this.clearManual()
    if (this.model) this.holder.remove(this.model)
    for (const m of this.materials) m.dispose()
    this.materials = []
    this.model = null
    this.skeleton = null
    this.bones.clear()
    this.bind.clear()
    this.boneRest.clear()
    this.partMeshes = {}
    this.origGeos = {}
    this.emote = null
    this.walker = null
    this.manual = false
  }

  /** hurt: drawn red for a moment (a blow, an arrow, a fall...): every part, hat and accessory (no new draw call) */
  setHurt(on: boolean) {
    for (const m of this.materials) {
      const l = m as THREE.MeshLambertMaterial
      l.color.setRGB(1, on ? HURT_GB : 1, on ? HURT_GB : 1)
      l.emissive?.setRGB(on ? HURT_GLOW : 0, 0, 0)
    }
  }

  dispose() {
    this.disposed = true
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = 0
    this.revision++
    this.teardownRig()
    this.root.remove(this.holder)
  }
}
