/**
 * The writing on signs (decoration, 2026-12): every sign near the camera in ONE mesh and one canvas
 * atlas (CAP slots of 128 x 64 px), so all the signs in view cost a single draw call. The text is lit
 * like the land (the terrain's daylight uniforms; open sky or under cover, and lamps nearby).
 *
 * The nearest signs are picked again once a second (or when one changes); the canvas and the geometry
 * are only redrawn when that set or a sign's text changed. Nothing is allocated per frame. LOW quality
 * shows fewer signs, nearer.
 */
import * as THREE from 'three'
import { terrainUniforms } from './material'
import { LIGHT_EMIT } from '../../../server/src/sim/blocks.ts'
import { DIRS, KIND_CODE, SHAPE_FACING, SHAPE_KIND } from '../../../server/src/sim/shapes.ts'
import { quality } from '../bloxity/quality'

const COLS = 8
const ROWS = 8
const CAP = COLS * ROWS
const CELL_W = 128
const CELL_H = 64
const RANGE = { LOW: 16, MEDIUM: 28, HIGH: 36 }
const SHOWN = { LOW: 16, MEDIUM: 40, HIGH: CAP }

const vertex = /* glsl */ `
attribute vec2 aLight;
varying vec2 vUv;
varying vec3 vColor;
uniform float uSky;
uniform vec3 uSkyColor;
uniform vec3 uAmbient;
#include <fog_pars_vertex>
vec3 lightCurve(float sky, float block) {
  vec3 l = min(max(vec3(sky * uSky) * uSkyColor, vec3(block) * vec3(1.0, 0.93, 0.82)), vec3(1.0));
  vec3 curve = mix(l / (4.0 - 3.0 * l), l, 0.55);
  return max(curve, max(vec3(0.07), uAmbient));
}
void main() {
  vUv = uv;
  vColor = lightCurve(aLight.x, aLight.y);
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`
const fragment = /* glsl */ `
uniform sampler2D map;
varying vec2 vUv;
varying vec3 vColor;
#include <fog_pars_fragment>
void main() {
  vec4 t = texture2D(map, vUv);
  if (t.a < 0.35) discard;
  gl_FragColor = vec4(t.rgb * vColor, 1.0);
  #include <fog_fragment>
}`

type Pick = { key: string; d: number; x: number; y: number; z: number }

export default class SignText {
  constructor(scene: THREE.Scene, getBlock: (x: number, y: number, z: number) => number, openSky: (x: number, y: number, z: number) => boolean) {
    this.getBlock = getBlock
    this.openSky = openSky
    this.canvas.width = COLS * CELL_W
    this.canvas.height = ROWS * CELL_H
    this.ctx = this.canvas.getContext('2d')!
    this.texture = new THREE.CanvasTexture(this.canvas)
    this.texture.magFilter = THREE.LinearFilter
    this.texture.minFilter = THREE.LinearFilter
    this.texture.generateMipmaps = false
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage))
    g.setAttribute('uv', new THREE.BufferAttribute(this.uv, 2).setUsage(THREE.DynamicDrawUsage))
    g.setAttribute('aLight', new THREE.BufferAttribute(this.light, 2).setUsage(THREE.DynamicDrawUsage))
    const index = new Uint16Array(CAP * 6)
    for (let i = 0; i < CAP; i++) index.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6)
    g.setIndex(new THREE.BufferAttribute(index, 1))
    g.setDrawRange(0, 0)
    this.geometry = g
    const mat = new THREE.ShaderMaterial({
      uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), map: { value: this.texture }, uSky: terrainUniforms.uSky, uSkyColor: terrainUniforms.uSkyColor, uAmbient: terrainUniforms.uAmbient },
      vertexShader: vertex,
      fragmentShader: fragment,
      fog: true,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1
    })
    this.material = mat
    this.mesh = new THREE.Mesh(g, mat)
    this.mesh.frustumCulled = false
    this.mesh.matrixAutoUpdate = false
    this.mesh.visible = false
    scene.add(this.mesh)
  }

  private getBlock: (x: number, y: number, z: number) => number
  private openSky: (x: number, y: number, z: number) => boolean
  private canvas = document.createElement('canvas')
  private ctx: CanvasRenderingContext2D
  private texture: THREE.CanvasTexture
  private geometry: THREE.BufferGeometry
  private material: THREE.ShaderMaterial
  private mesh: THREE.Mesh
  private pos = new Float32Array(CAP * 4 * 3)
  private uv = new Float32Array(CAP * 4 * 2)
  private light = new Float32Array(CAP * 4 * 2)
  /** every sign's lines ("x,y,z" -> lines) */
  private texts = new Map<string, string[]>()
  /** what the mesh shows now: "key|text" per slot, joined (to see whether anything changed) */
  private shown = ''
  private changed = false
  private timer = 1

  /** a sign's writing changed (null: gone) */
  set(key: string, lines: string[] | null) {
    if (lines && lines.some(Boolean)) this.texts.set(key, lines)
    else if (!this.texts.delete(key)) return
    this.changed = true
  }

  get(key: string) {
    return this.texts.get(key) ?? null
  }

  keys() {
    return this.texts.keys()
  }

  /** a world ended: no signs */
  clear() {
    this.texts.clear()
    this.shown = ''
    this.geometry.setDrawRange(0, 0)
    this.mesh.visible = false
  }

  /** once a frame: every second (or after a change) the nearest signs are picked again */
  update(dt: number, cx: number, cy: number, cz: number) {
    this.timer += dt
    if (!this.changed && this.timer < 1) return
    this.timer = 0
    this.changed = false
    if (!this.texts.size) {
      if (this.shown) this.clear()
      return
    }
    const preset = quality.get().name
    const range = RANGE[preset]
    const picks: Pick[] = []
    for (const key of this.texts.keys()) {
      const [x, y, z] = key.split(',').map(Number)
      const d = (x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 + (z + 0.5 - cz) ** 2
      if (d > range * range) continue
      const k = SHAPE_KIND[this.getBlock(x, y, z)]
      if (k !== KIND_CODE.sign && k !== KIND_CODE.wall_sign) continue
      picks.push({ key, d, x, y, z })
    }
    picks.sort((a, b) => a.d - b.d)
    picks.length = Math.min(picks.length, SHOWN[preset])
    const shown = picks.map(p => `${p.key}|${this.texts.get(p.key)!.join('\n')}`).join('\u0001')
    if (shown === this.shown) return
    this.shown = shown
    this.draw(picks)
  }

  private draw(picks: Pick[]) {
    const ctx = this.ctx
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height)
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = '#2a1c0e'
    ctx.font = `700 15px 'Pixelify Sans', Avenir, Helvetica, Arial, sans-serif`
    picks.forEach((p, i) => {
      const col = i % COLS
      const row = Math.floor(i / COLS)
      const lines = this.texts.get(p.key)!
      for (let l = 0; l < lines.length; l++) {
        const text = lines[l]
        if (!text) continue
        const w = ctx.measureText(text).width
        const sx = Math.min(1, (CELL_W - 6) / Math.max(1, w))
        ctx.save()
        ctx.translate(col * CELL_W + CELL_W / 2, row * CELL_H + 8 + l * 16)
        ctx.scale(sx, 1)
        ctx.fillText(text, 0, 0)
        ctx.restore()
      }
      this.quad(i, p, col, row)
    })
    this.texture.needsUpdate = true
    const g = this.geometry
    g.attributes.position.needsUpdate = true
    g.attributes.uv.needsUpdate = true
    g.attributes.aLight.needsUpdate = true
    g.setDrawRange(0, picks.length * 6)
    this.mesh.visible = picks.length > 0
  }

  /** slot i: a quad just in front of the sign's board, facing out of it; its light */
  private quad(i: number, p: Pick, col: number, row: number) {
    const id = this.getBlock(p.x, p.y, p.z)
    const wall = SHAPE_KIND[id] === KIND_CODE.wall_sign
    const f = SHAPE_FACING[id]
    const [dx, dz] = DIRS[f]
    // out of the board: away from the wall it hangs on / towards the player who put it up
    const nx = -dx
    const nz = -dz
    // the board's face: 2/16 out from the wall (6/16 from the middle), or 1/16 in front of the post's middle
    const out = wall ? -(6 / 16 - 0.006) : 1 / 16 + 0.006
    const x = p.x + 0.5 + nx * out
    const z = p.z + 0.5 + nz * out
    const y = p.y + (wall ? 8 : 12.5) / 16
    // to the right, as seen from in front
    const rx = nz
    const rz = -nx
    const hw = 7 / 16
    const hh = 3.5 / 16
    const P = this.pos
    const o = i * 12
    // bottom left, bottom right, top right, top left
    P[o] = x - rx * hw
    P[o + 1] = y - hh
    P[o + 2] = z - rz * hw
    P[o + 3] = x + rx * hw
    P[o + 4] = y - hh
    P[o + 5] = z + rz * hw
    P[o + 6] = x + rx * hw
    P[o + 7] = y + hh
    P[o + 8] = z + rz * hw
    P[o + 9] = x - rx * hw
    P[o + 10] = y + hh
    P[o + 11] = z - rz * hw
    const u0 = col / COLS
    const u1 = (col + 1) / COLS
    const v1 = 1 - row / ROWS
    const v0 = 1 - (row + 1) / ROWS
    this.uv.set([u0, v0, u1, v0, u1, v1, u0, v1], i * 8)
    // light: open sky (or a little under cover), and the brightest lamp within 7 blocks
    const sky = this.openSky(p.x + 0.5, p.y + 1, p.z + 0.5) ? 1 : 0.3
    let block = 0
    for (let ox = -7; ox <= 7; ox++)
      for (let oy = -7; oy <= 7; oy++)
        for (let oz = -7; oz <= 7; oz++) {
          const e = LIGHT_EMIT[this.getBlock(p.x + ox, p.y + oy, p.z + oz)]
          if (e) block = Math.max(block, e - Math.abs(ox) - Math.abs(oy) - Math.abs(oz))
        }
    const b = Math.max(0, block) / 15
    for (let k = 0; k < 4; k++) {
      this.light[i * 8 + k * 2] = sky
      this.light[i * 8 + k * 2 + 1] = b
    }
  }

  dispose() {
    this.mesh.removeFromParent()
    this.geometry.dispose()
    this.material.dispose()
    this.texture.dispose()
  }
}
