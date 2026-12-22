/**
 * A broken block falls apart: a shower of tiny crumbs through the whole block (a 4 x 4 x 4 grid:
 * HIGH 64, MEDIUM 48, LOW 32), each showing 3 x 3 pixels of the block's own texture (leaves and grass
 * tops tinted), always facing the camera. They drift out a little, fall, rest on the ground in a heap
 * and blink out one by one (most within a second, a few nearer two). Digging knocks a crumb or two off
 * the face being dug. Splashes (fireballs, bridge eggs) are plain coloured squares from the same pool
 * (MEDIUM / HIGH only), and so are BedWars' funny moments (the user, 2026-12-22): a fireball's embers and
 * its fire and smoke, a player's poof, a final kill's confetti, a broken bed's feathers. One instanced mesh with a fixed pool (no allocation per frame, no new objects
 * per break): one draw call while anything is in the air, two triangles a piece.
 */
import * as THREE from 'three'
import { uploadFirst } from '../utils'
import { FACE_TILES, SOLID, TINT, TINT_BIRCH, TINT_FOLIAGE, TINT_GRASS, TINT_PLANT, TINT_SPRUCE } from '../../../server/src/sim/blocks.ts'
import { atlasTexture, tilePixels } from '../voxel/atlas'
import { ATLAS_TILES } from '../voxel/atlasTiles'

const MAX = 320
/** one atlas tile in uv, and a piece of it (3 of its 16 pixels: small crumbs, smaller than the dropped block) */
const TILE_UV = 1 / ATLAS_TILES
const PIECE_UV = (TILE_UV * 3) / 16
/** leaf / plant / grass-top tints for the pieces */
const TINT_RGB: Record<number, number> = { [TINT_GRASS]: 0x91bd59, [TINT_PLANT]: 0x91bd59, [TINT_FOLIAGE]: 0x77ab2f, [TINT_BIRCH]: 0x80a755, [TINT_SPRUCE]: 0x619961 }
const WHITE = new THREE.Color(1, 1, 1)
/** the funny moments' colours (made once) */
const rgb = (list: number[]) => list.map(c => new THREE.Color(c))
const FIRE = rgb([0xfff2a8, 0xffc23c, 0xff8a1e, 0xff4d1e])
const SMOKE = rgb([0x4a4a4a, 0x6a6a6a, 0x8c8c8c])
const CONFETTI = rgb([0xff4d6d, 0xffd23c, 0x4cd964, 0x4da6ff, 0xc77dff, 0xff8a1e, 0x5ee8e8])
const FEATHER = rgb([0xfffdf6, 0xf3efe6, 0xffffff])
const POOF = rgb([0xffffff, 0xe6e6e6, 0xcfcfcf])
const GRAVITY = 16
/** air drag per second (velocity kept after one second) */
const DRAG = 0.67

export default class BlockParticles {
  readonly mesh: THREE.InstancedMesh
  private readonly pos = new Float32Array(MAX * 3)
  private readonly vel = new Float32Array(MAX * 3)
  private readonly life = new Float32Array(MAX)
  private readonly size = new Float32Array(MAX)
  /** gravity per piece (a splash falls slower) */
  private readonly grav = new Float32Array(MAX).fill(1)
  /** per piece: the atlas uv of its texture piece, and 1 when it shows one (0: a plain colour) */
  private readonly tex = new Float32Array(MAX * 3)
  private readonly texAttr = new THREE.InstancedBufferAttribute(this.tex, 3)
  private readonly tints = new Map<number, THREE.Color>()
  private next = 0
  private alive = 0
  private readonly colors = new Map<number, THREE.Color[]>()
  private readonly m = new THREE.Matrix4()
  private splashColor = new THREE.Color()

  constructor(
    scene: THREE.Scene,
    private readonly getBlock: (x: number, y: number, z: number) => number,
    /** crumbs per broken block (0: off) */
    private readonly pieces: () => number,
    /** how many splash drops, in shares (0: off, the LOW preset) */
    private readonly perBreak: () => number
  ) {
    const geo = new THREE.PlaneGeometry(1, 1)
    this.texAttr.setUsage(THREE.DynamicDrawUsage)
    geo.setAttribute('aTex', this.texAttr)
    const mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide })
    // a square turned to the camera (size from the instance scale), lit from above like a block's top;
    // the texture piece sampled from the block atlas where aTex.z says so (plain colour otherwise)
    mat.onBeforeCompile = shader => {
      shader.uniforms.tAtlas = { value: atlasTexture }
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
attribute vec3 aTex;
varying vec3 vTex;`)
        .replace('#include <defaultnormal_vertex>', `#include <defaultnormal_vertex>
transformedNormal = normalize(mat3(viewMatrix) * vec3(0.0, 1.0, 0.0));`)
        .replace('#include <project_vertex>', `vTex = vec3(aTex.xy + vec2(uv.x, 1.0 - uv.y) * ${PIECE_UV.toFixed(8)}, aTex.z);
vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
mvPosition.xy += position.xy * length(instanceMatrix[0].xyz);
gl_Position = projectionMatrix * mvPosition;`)
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
uniform sampler2D tAtlas;
varying vec3 vTex;`)
        .replace('#include <color_fragment>', `#include <color_fragment>
if (vTex.z > 0.5) {
  vec4 piece = texture2D(tAtlas, vTex.xy);
  if (piece.a < 0.5) discard;
  diffuseColor.rgb *= piece.rgb;
}`)
    }
    mat.customProgramCacheKey = () => 'block-bits-flat'
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX)
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.mesh.count = 0
    this.mesh.visible = false
    this.mesh.frustumCulled = false
    // stays at the origin (the instances are placed): no matrix work per frame
    this.mesh.matrixAutoUpdate = false
    for (let i = 0; i < MAX; i++) this.mesh.setColorAt(i, WHITE)
    scene.add(this.mesh)
  }

  /** the next piece of the pool (the oldest goes first), a plain colour until told otherwise */
  private slot() {
    const i = this.next
    this.next = (this.next + 1) % MAX
    this.tex[i * 3 + 2] = 0
    this.texAttr.needsUpdate = true
    return i
  }

  /** the atlas tile of block id's face f (the side when that face has none) */
  private tileOf(id: number, f: number) {
    const t = FACE_TILES[id * 6 + f]
    return t >= 0 ? t : FACE_TILES[id * 6 + 4] >= 0 ? FACE_TILES[id * 6 + 4] : FACE_TILES[id * 6]
  }

  /** piece i shows a random 3 x 3 pixel piece of block id's face f (tinted leaves / plants / grass top) */
  private textured(i: number, id: number, f: number) {
    const tile = this.tileOf(id, f)
    if (tile < 0) return false
    const px = Math.floor(Math.random() * 14)
    const py = Math.floor(Math.random() * 14)
    this.tex[i * 3] = (tile % ATLAS_TILES) * TILE_UV + (px / 16) * TILE_UV
    this.tex[i * 3 + 1] = Math.floor(tile / ATLAS_TILES) * TILE_UV + (py / 16) * TILE_UV
    this.tex[i * 3 + 2] = 1
    // a grass block's tint is only on its top
    this.mesh.setColorAt(i, TINT[id] === TINT_GRASS && f !== 2 ? WHITE : this.tintOf(id))
    return true
  }

  private tintOf(id: number) {
    let c = this.tints.get(id)
    if (!c) {
      const rgb = TINT_RGB[TINT[id]]
      c = rgb !== undefined ? new THREE.Color(rgb) : WHITE
      this.tints.set(id, c)
    }
    return c
  }

  /** a few colours from the block's side texture (cached; for blocks without a texture) */
  private colorsOf(id: number) {
    let list = this.colors.get(id)
    if (list) return list
    list = []
    const tile = this.tileOf(id, 4)
    if (tile >= 0) {
      // (only this tile is painted, if the atlas is not done yet)
      const d = tilePixels(tile)
      for (let k = 0; k < 6; k++) {
        const i = ((3 + k * 2) * 16 + (2 + k * 2)) * 4
        if (d[i + 3] < 128) continue
        list.push(new THREE.Color(d[i] / 255, d[i + 1] / 255, d[i + 2] / 255))
      }
    }
    if (!list.length) list.push(new THREE.Color(0.5, 0.5, 0.5))
    this.colors.set(id, list)
    return list
  }

  /** a splash potion or a fireball burst at (x, y, z): drops of its colour fly out (none on LOW) */
  splash(x: number, y: number, z: number, color: string, big: boolean) {
    const n = Math.min(big ? 18 : 12, this.perBreak() + 2)
    if (this.perBreak() <= 0) return
    this.splashColor.set(color)
    for (let k = 0; k < n; k++) {
      const i = this.slot()
      const a = Math.random() * Math.PI * 2
      const sp = (big ? 4 : 2.5) + Math.random() * 2
      this.pos[i * 3] = x
      this.pos[i * 3 + 1] = y + 0.2
      this.pos[i * 3 + 2] = z
      this.vel[i * 3] = Math.cos(a) * sp
      this.vel[i * 3 + 1] = 1.5 + Math.random() * 3
      this.vel[i * 3 + 2] = Math.sin(a) * sp
      this.life[i] = 0.5 + Math.random() * 0.3
      this.size[i] = (big ? 0.15 : 0.09) + Math.random() * 0.06
      this.mesh.setColorAt(i, this.splashColor)
      this.grav[i] = 0.6
    }
    this.alive = MAX
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true
  }

  /**
   * n plain pieces from (x, y, z), out every way at about `speed` and up at about `up`, living about
   * `life` s, about `size` big, falling at `grav` of the usual (below 0: rising), coloured in turn from `cols`
   */
  private spray(n: number, x: number, y: number, z: number, cols: readonly THREE.Color[], speed: number, up: number, life: number, size: number, grav: number) {
    for (let k = 0; k < n; k++) {
      const i = this.slot()
      const a = Math.random() * Math.PI * 2
      const sp = speed * (0.35 + Math.random() * 0.65)
      this.pos[i * 3] = x + (Math.random() - 0.5) * 0.4
      this.pos[i * 3 + 1] = y + (Math.random() - 0.5) * 0.4
      this.pos[i * 3 + 2] = z + (Math.random() - 0.5) * 0.4
      this.vel[i * 3] = Math.cos(a) * sp
      this.vel[i * 3 + 1] = up * (0.5 + Math.random() * 0.7)
      this.vel[i * 3 + 2] = Math.sin(a) * sp
      this.life[i] = life * (0.7 + Math.random() * 0.6)
      this.size[i] = size * (0.7 + Math.random() * 0.6)
      this.mesh.setColorAt(i, cols[k % cols.length])
      this.grav[i] = grav
    }
    this.alive = MAX
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true
  }

  /** a fireball in flight leaves an ember now and then (none on LOW) */
  ember(x: number, y: number, z: number) {
    if (this.perBreak() <= 0) return
    this.spray(1, x, y, z, FIRE, 0.5, 0.6, 0.35, 0.12, -0.08)
  }

  /** a fireball or TNT went off: fire bursting out, smoke rolling up (none on LOW) */
  fire(x: number, y: number, z: number) {
    const share = this.perBreak()
    if (share <= 0) return
    this.spray(Math.min(26, share * 2), x, y, z, FIRE, 6, 4, 0.55, 0.2, 0.35)
    this.spray(Math.min(12, share), x, y + 0.3, z, SMOKE, 1.6, 1.5, 1.1, 0.34, -0.12)
  }

  /** a player poofed (died): a puff of white (none on LOW) */
  poof(x: number, y: number, z: number) {
    const share = this.perBreak()
    if (share <= 0) return
    this.spray(Math.min(18, share + 6), x, y, z, POOF, 2.4, 1.2, 0.6, 0.22, -0.15)
  }

  /** a final kill: confetti thrown up, fluttering down (none on LOW) */
  confetti(x: number, y: number, z: number) {
    const share = this.perBreak()
    if (share <= 0) return
    this.spray(Math.min(42, share * 3), x, y, z, CONFETTI, 3.2, 8, 1.8, 0.11, 0.18)
  }

  /** a bed broke: feathers burst out and float down (none on LOW) */
  feathers(x: number, y: number, z: number) {
    const share = this.perBreak()
    if (share <= 0) return
    this.spray(Math.min(30, share * 2), x, y, z, FEATHER, 2.4, 3.6, 2.2, 0.09, 0.07)
  }

  /** digging: a crumb or two off the face of block (x, y, z) with normal (nx, ny, nz) */
  chips(x: number, y: number, z: number, id: number, nx: number, ny: number, nz: number) {
    const pieces = this.pieces()
    const n = pieces >= 48 ? 2 : pieces > 0 ? 1 : 0
    if (!n) return
    const cols = this.colorsOf(id)
    // the face being dug (block face order: +x -x +y -y +z -z)
    const f = nx > 0 ? 0 : nx < 0 ? 1 : ny > 0 ? 2 : ny < 0 ? 3 : nz > 0 ? 4 : 5
    for (let k = 0; k < n; k++) {
      const i = this.slot()
      // on the face, a little out from it (the face's own axis fixed, the other two anywhere on it)
      const r = () => 0.1 + Math.random() * 0.8
      this.pos[i * 3] = x + (nx ? 0.5 + nx * 0.55 : r())
      this.pos[i * 3 + 1] = y + (ny ? 0.5 + ny * 0.55 : r())
      this.pos[i * 3 + 2] = z + (nz ? 0.5 + nz * 0.55 : r())
      this.vel[i * 3] = nx * 0.8 + (Math.random() - 0.5) * 1.2
      this.vel[i * 3 + 1] = ny * 0.8 + 0.6 + Math.random() * 1.2
      this.vel[i * 3 + 2] = nz * 0.8 + (Math.random() - 0.5) * 1.2
      this.life[i] = 0.25 + Math.random() * 0.35
      this.size[i] = 0.035 + Math.random() * 0.025
      if (!this.textured(i, id, f)) this.mesh.setColorAt(i, cols[(Math.random() * cols.length) | 0])
      this.grav[i] = 1
    }
    this.alive = MAX
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true
  }

  /** a block put down at (x, y, z): a little dust puffs out round its foot (MEDIUM / HIGH, as the splashes) */
  settle(x: number, y: number, z: number, id: number) {
    const n = this.perBreak() > 0 ? 6 : 0
    if (!n) return
    const cols = this.colorsOf(id)
    for (let k = 0; k < n; k++) {
      const i = this.slot()
      const a = (k / n) * Math.PI * 2 + Math.random() * 0.7
      const ca = Math.cos(a)
      const sa = Math.sin(a)
      this.pos[i * 3] = x + 0.5 + ca * 0.6
      this.pos[i * 3 + 1] = y + 0.05
      this.pos[i * 3 + 2] = z + 0.5 + sa * 0.6
      const sp = 0.9 + Math.random() * 0.7
      this.vel[i * 3] = ca * sp
      this.vel[i * 3 + 1] = 0.6 + Math.random() * 0.7
      this.vel[i * 3 + 2] = sa * sp
      this.life[i] = 0.3 + Math.random() * 0.25
      this.size[i] = 0.04 + Math.random() * 0.03
      if (!this.textured(i, id, 0)) this.mesh.setColorAt(i, cols[(Math.random() * cols.length) | 0])
      this.grav[i] = 0.5
    }
    this.alive = MAX
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true
  }

  /**
   * a block broke at (x, y, z): crumbs through it, one in each of `pieces()` cells of a 4 x 4 x 4 grid
   * (all 64, or a spread-out part of them), drifting out from its middle and a little up; the top
   * layer shows the top face (a grass block's green bits), the rest its sides
   */
  burst(x: number, y: number, z: number, id: number) {
    const n = Math.min(64, this.pieces())
    if (n <= 0) return
    const cols = this.colorsOf(id)
    let k = 0
    for (let gx = 0; gx < 4; gx++)
      for (let gy = 0; gy < 4; gy++)
        for (let gz = 0; gz < 4; gz++) {
          // a spread-out part of the cells (37 is coprime with 64: every cell once, well mixed)
          if (((gx * 16 + gy * 4 + gz) * 37) % 64 >= n) continue
          const i = this.slot()
          // its cell of the grid, anywhere in it (no neat rows)
          const ox = (gx + Math.random()) / 4
          const oy = (gy + Math.random()) / 4
          const oz = (gz + Math.random()) / 4
          this.pos[i * 3] = x + ox
          this.pos[i * 3 + 1] = y + oy
          this.pos[i * 3 + 2] = z + oz
          // out from the middle, gently, plus a random nudge and a small hop
          this.vel[i * 3] = (ox - 0.5) * 2 + (Math.random() - 0.5) * 1.4
          this.vel[i * 3 + 1] = (oy - 0.5) * 2 + 0.8 + Math.random() * 1.4
          this.vel[i * 3 + 2] = (oz - 0.5) * 2 + (Math.random() - 0.5) * 1.4
          // a heap that thins out: most go within a second, a few linger (0.5 .. 1.9 s)
          this.life[i] = 0.3 + Math.min(1.6, 0.25 / (Math.random() * 0.9 + 0.1))
          this.size[i] = 0.04 + Math.random() * 0.035
          if (!this.textured(i, id, gy === 3 ? 2 : 4)) this.mesh.setColorAt(i, cols[k % cols.length])
          this.grav[i] = 1
          k++
        }
    this.alive = MAX
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true
  }

  update(dt: number) {
    if (this.alive) this.updatePieces(dt)
  }

  private updatePieces(dt: number) {
    const get = this.getBlock
    const drag = Math.pow(DRAG, dt)
    let live = 0
    let count = 0
    for (let i = 0; i < MAX; i++) {
      if (this.life[i] <= 0) continue
      this.life[i] -= dt
      if (this.life[i] <= 0) {
        // gone: draws nothing (scaled to zero)
        this.m.makeScale(0, 0, 0)
        this.mesh.setMatrixAt(i, this.m)
        continue
      }
      live++
      count = i + 1
      const o = i * 3
      const px = this.pos[o]
      const py = this.pos[o + 1]
      const pz = this.pos[o + 2]
      const half = this.size[i] * 0.5
      this.vel[o] *= drag
      this.vel[o + 1] = this.vel[o + 1] * drag - GRAVITY * this.grav[i] * dt
      this.vel[o + 2] *= drag
      let nx = px + this.vel[o] * dt
      let ny = py + this.vel[o + 1] * dt
      let nz = pz + this.vel[o + 2] * dt
      // falling onto a block: rest on its top and slide to a stop
      if (this.vel[o + 1] < 0 && SOLID[get(Math.floor(px), Math.floor(ny - half), Math.floor(pz))]) {
        const top = Math.floor(ny - half) + 1
        if (top <= py + 0.01) {
          ny = top + half
          this.vel[o + 1] = 0
          this.vel[o] *= 0.5
          this.vel[o + 2] *= 0.5
        }
      }
      // into a wall or a ceiling: stop that way
      if (SOLID[get(Math.floor(nx), Math.floor(ny), Math.floor(nz))]) {
        nx = px
        nz = pz
        this.vel[o] = 0
        this.vel[o + 2] = 0
        if (SOLID[get(Math.floor(px), Math.floor(ny), Math.floor(pz))]) {
          ny = py
          this.vel[o + 1] = 0
        }
      }
      this.pos[o] = nx
      this.pos[o + 1] = ny
      this.pos[o + 2] = nz
      const s = this.size[i]
      this.m.makeScale(s, s, s).setPosition(nx, ny, nz)
      this.mesh.setMatrixAt(i, this.m)
    }
    this.mesh.count = count
    // nothing in the air: skip the mesh entirely
    this.mesh.visible = count > 0
    // (up to the last piece in the air, not the whole pool: see uploadFirst)
    uploadFirst(this.mesh.instanceMatrix, count)
    if (!live) this.alive = 0
  }
}
