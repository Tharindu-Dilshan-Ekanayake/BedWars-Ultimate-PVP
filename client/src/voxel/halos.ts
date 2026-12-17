/**
 * Lamps glow at night: a soft halo round each lamp, lantern, torch and candle near the player (the lamp's
 * own colour: a red glow lamp glows red), fading in with the dusk and out with the morning. Flames flicker.
 *
 * Cost: one draw call (an instanced quad, at most MAX_HALOS = 64 of them, the nearest within
 * HALO_RANGE), additive, no depth writes, nothing drawn by day. The list is gathered again only when a
 * chunk's lamps change or the player has moved a few blocks (from the lamps the mesher found: no block
 * search here); nothing is allocated per frame. Off on the LOW preset (no glow sprites there).
 */
import * as THREE from 'three'
import { SOLID } from '../../../server/src/sim/blocks.ts'
import { CHUNK } from '../../../server/src/sim/constants.ts'
import { chunkKey } from '../../../server/src/sim/voxel.ts'
import { GLOW_FLAME, GLOW_R, GLOW_RGB, GLOW_Y } from './glows'
import type VoxelTerrain from '.'

const MAX_HALOS = 64
/** blocks: halos further away are not drawn (they fade out over the last third) */
const HALO_RANGE = 40
const CHUNK_REACH = Math.ceil(HALO_RANGE / CHUNK)
/** lamps looked at to find the nearest (beyond these the furthest are left out) */
const CANDIDATES = 512
/** the list is gathered again after the player moves this far (blocks) */
const MOVE_AGAIN = 3

const vertexShader = /* glsl */ `
attribute vec4 aGlow;
attribute vec4 aTint;
uniform float uTime;
uniform float uAmt;
varying vec2 vQ;
varying vec3 vCol;
varying float vA;
void main() {
  vec4 mv = viewMatrix * vec4(aGlow.xyz, 1.0);
  float d = length(mv.xyz);
  // a little toward the eye: the glow lies over its lamp instead of being cut through by it
  mv.xyz += mv.xyz * (-min(0.55, d * 0.5) / max(d, 0.001));
  // a flame flickers (aTint.w: its phase; 0 steady)
  float f = aTint.w > 0.0 ? 1.0 + 0.07 * sin(uTime * 8.3 + aTint.w) + 0.04 * sin(uTime * 21.0 + aTint.w * 2.7) : 1.0;
  mv.xy += position.xy * aGlow.w * f;
  vQ = position.xy;
  vCol = aTint.rgb;
  vA = uAmt * f * (1.0 - smoothstep(${(HALO_RANGE * 0.66).toFixed(1)}, ${HALO_RANGE.toFixed(1)}, d));
  gl_Position = projectionMatrix * mv;
}
`

const fragmentShader = /* glsl */ `
varying vec2 vQ;
varying vec3 vCol;
varying float vA;
void main() {
  // soft to the edge: a bright heart, a wide faint skirt
  float q = max(0.0, 1.0 - dot(vQ, vQ));
  float a = q * q * (0.35 + 0.65 * q);
  gl_FragColor = vec4(vCol, a * vA);
}
`

export default class LampHalos {
  readonly mesh: THREE.Mesh
  private readonly geometry: THREE.InstancedBufferGeometry
  private readonly material: THREE.ShaderMaterial
  private readonly glow = new Float32Array(MAX_HALOS * 4)
  private readonly tint = new Float32Array(MAX_HALOS * 4)
  private readonly glowAttr: THREE.InstancedBufferAttribute
  private readonly tintAttr: THREE.InstancedBufferAttribute
  // the lamps near: where, which block; and the order by distance (distance in the high bits)
  private readonly candPos = new Float32Array(CANDIDATES * 3)
  private readonly candId = new Uint16Array(CANDIDATES)
  private readonly order = new Uint32Array(CANDIDATES)
  private version = -1
  private atX = Infinity
  private atY = Infinity
  private atZ = Infinity

  constructor(private terrain: VoxelTerrain) {
    const g = new THREE.InstancedBufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3))
    g.setIndex([0, 1, 2, 0, 2, 3])
    this.glowAttr = new THREE.InstancedBufferAttribute(this.glow, 4).setUsage(THREE.DynamicDrawUsage)
    this.tintAttr = new THREE.InstancedBufferAttribute(this.tint, 4).setUsage(THREE.DynamicDrawUsage)
    g.setAttribute('aGlow', this.glowAttr)
    g.setAttribute('aTint', this.tintAttr)
    g.instanceCount = 0
    this.geometry = g
    this.material = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uAmt: { value: 0 } },
      vertexShader,
      fragmentShader,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    })
    this.mesh = new THREE.Mesh(g, this.material)
    // (the halos are placed in the shader: no bounding volume to cull by)
    this.mesh.frustumCulled = false
    // after the terrain and the water, before the rain
    this.mesh.renderOrder = 10
    this.mesh.visible = false
  }

  /**
   * Once a frame. night: how much night it is (0 day .. 1); on: the preset allows glow sprites; time: seconds
   */
  update(eye: THREE.Vector3, night: number, on: boolean, time: number) {
    // from deep dusk to the night (none by day)
    const amt = on ? Math.min(1, Math.max(0, (night - 0.15) / 0.55)) : 0
    if (amt <= 0) {
      this.mesh.visible = false
      // gathered again when it is needed (lamps placed by day are found then)
      this.version = -1
      return
    }
    const moved = Math.abs(eye.x - this.atX) + Math.abs(eye.y - this.atY) + Math.abs(eye.z - this.atZ) > MOVE_AGAIN
    if (moved || this.version !== this.terrain.glowVersion) this.gather(eye)
    const u = this.material.uniforms
    u.uAmt.value = amt
    u.uTime.value = time
    this.mesh.visible = this.geometry.instanceCount > 0
  }

  /** the block at (x, y, z) has solid blocks under it and on its four sides */
  private flushInFloor(x: number, y: number, z: number) {
    const t = this.terrain
    return !!(SOLID[t.getBlock(x, y - 1, z)] && SOLID[t.getBlock(x + 1, y, z)] && SOLID[t.getBlock(x - 1, y, z)] && SOLID[t.getBlock(x, y, z + 1)] && SOLID[t.getBlock(x, y, z - 1)])
  }

  /** the nearest lamps (up to MAX_HALOS within HALO_RANGE) into the instance buffers */
  private gather(eye: THREE.Vector3) {
    this.version = this.terrain.glowVersion
    this.atX = eye.x
    this.atY = eye.y
    this.atZ = eye.z
    const ecx = Math.floor(eye.x / CHUNK)
    const ecz = Math.floor(eye.z / CHUNK)
    const r2 = HALO_RANGE * HALO_RANGE
    let n = 0
    for (let dz = -CHUNK_REACH; dz <= CHUNK_REACH && n < CANDIDATES; dz++)
      for (let dx = -CHUNK_REACH; dx <= CHUNK_REACH && n < CANDIDATES; dx++) {
        const list = this.terrain.glows.get(chunkKey(ecx + dx, ecz + dz))
        if (!list) continue
        const ox = (ecx + dx) * CHUNK
        const oz = (ecz + dz) * CHUNK
        for (let i = 0; i < list.length && n < CANDIDATES; i += 4) {
          const id = list[i + 3]
          const x = ox + list[i] + 0.5
          const y = list[i + 1] + GLOW_Y[id] / 16
          const z = oz + list[i + 2] + 0.5
          const d2 = (x - eye.x) ** 2 + (y - eye.y) ** 2 + (z - eye.z) ** 2
          if (d2 > r2) continue
          // a lamp block set flush in a floor (solid under it and on all four sides: the lobby's star) glows
          // through its own face: a halo there lay on the floor as a white blot where players stand
          if (SOLID[id] && this.flushInFloor(ox + list[i], list[i + 1], oz + list[i + 2])) continue
          this.candPos[n * 3] = x
          this.candPos[n * 3 + 1] = y
          this.candPos[n * 3 + 2] = z
          this.candId[n] = id
          // nearest first: the distance (in 1/4 blocks) high, the candidate low
          this.order[n] = (Math.min(4095, Math.floor(Math.sqrt(d2) * 4)) << 9) | n
          n++
        }
      }
    const order = this.order.subarray(0, n)
    if (n > MAX_HALOS) order.sort()
    const count = Math.min(n, MAX_HALOS)
    for (let k = 0; k < count; k++) {
      const c = order[k] & (CANDIDATES - 1)
      const id = this.candId[c]
      const x = this.candPos[c * 3]
      const y = this.candPos[c * 3 + 1]
      const z = this.candPos[c * 3 + 2]
      this.glow[k * 4] = x
      this.glow[k * 4 + 1] = y
      this.glow[k * 4 + 2] = z
      this.glow[k * 4 + 3] = GLOW_R[id] / 16
      this.tint[k * 4] = GLOW_RGB[id * 3]
      this.tint[k * 4 + 1] = GLOW_RGB[id * 3 + 1]
      this.tint[k * 4 + 2] = GLOW_RGB[id * 3 + 2]
      // a flame's phase from where it is (each its own flicker, the same every time)
      this.tint[k * 4 + 3] = GLOW_FLAME[id] ? 1 + Math.abs((x * 12.9898 + z * 78.233 + y * 3.7) % 6.283) : 0
    }
    this.geometry.instanceCount = count
    if (count > 0) {
      this.glowAttr.needsUpdate = true
      this.tintAttr.needsUpdate = true
    }
  }

  dispose() {
    this.geometry.dispose()
    this.material.dispose()
  }
}
