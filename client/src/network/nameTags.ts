import * as THREE from 'three'
import { uploadFirst } from '../utils'

/**
 * Other players' names over their heads, all in ONE draw call: the names are drawn once into a
 * 512 px atlas (again only when a name changes) and an instanced quad per player shows its cell,
 * always facing the camera. World-sized up close, never smaller on screen than at NEAR blocks,
 * fading out from FADE to FAR blocks. No DOM work per frame. Fixed labels (BedWars' generators: world
 * bwLabels) take a smaller atlas (`rows`), and a tag may have its own colour.
 */
const ATLAS = 512
const CELL_W = 256
const CELL_H = 32
const COLS = ATLAS / CELL_W
const ROWS = ATLAS / CELL_H
/** tag height (blocks) up close */
const HEIGHT = 0.3
const NEAR = 14
const FADE = 36
const FAR = 48

const vertexShader = /* glsl */ `
attribute vec4 aUV;
attribute float aAspect;
varying vec2 vUv;
varying float vFade;
void main() {
  vec4 mv = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  float d = -mv.z;
  float h = ${HEIGHT.toFixed(2)} * max(1.0, d / ${NEAR.toFixed(1)});
  mv.xy += vec2(position.x * h * aAspect, (position.y + 0.5) * h);
  vUv = vec2(aUV.x + uv.x * aUV.z, aUV.y + (1.0 - uv.y) * aUV.w);
  vFade = 1.0 - smoothstep(${FADE.toFixed(1)}, ${FAR.toFixed(1)}, d);
  gl_Position = projectionMatrix * mv;
}`
const fragmentShader = /* glsl */ `
uniform sampler2D map;
varying vec2 vUv;
varying float vFade;
void main() {
  vec4 c = texture2D(map, vUv);
  c.a *= vFade;
  if (c.a < 0.02) discard;
  gl_FragColor = c;
}`

const dummy = new THREE.Object3D()

export default class NameTags {
  /** rows: the atlas's rows of two tags (ROWS: every player's; fewer for a few fixed labels) */
  constructor(scene: THREE.Scene, rows = ROWS) {
    this.max = COLS * rows
    this.canvas.width = ATLAS
    this.canvas.height = rows * CELL_H
    this.ctx = this.canvas.getContext('2d')!
    this.texture = new THREE.CanvasTexture(this.canvas)
    this.texture.flipY = false
    this.texture.generateMipmaps = false
    this.texture.minFilter = THREE.LinearFilter
    const geo = new THREE.PlaneGeometry(1, 1)
    this.uv = new THREE.InstancedBufferAttribute(new Float32Array(this.max * 4), 4)
    this.aspect = new THREE.InstancedBufferAttribute(new Float32Array(this.max), 1)
    this.uv.setUsage(THREE.DynamicDrawUsage)
    this.aspect.setUsage(THREE.DynamicDrawUsage)
    geo.setAttribute('aUV', this.uv)
    geo.setAttribute('aAspect', this.aspect)
    const mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: this.texture } },
      vertexShader,
      fragmentShader,
      transparent: true,
      depthWrite: false
    })
    this.mesh = new THREE.InstancedMesh(geo, mat, this.max)
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.mesh.count = 0
    this.mesh.visible = false
    this.mesh.frustumCulled = false
    this.mesh.matrixAutoUpdate = false
    this.mesh.renderOrder = 10
    scene.add(this.mesh)
    for (let i = this.max - 1; i >= 0; i--) this.free.push(i)
    // the game font may still be loading: draw the names again once it is in
    void document.fonts?.ready.then(() => this.redrawAll())
  }

  private canvas = document.createElement('canvas')
  private ctx: CanvasRenderingContext2D
  private texture: THREE.CanvasTexture
  private uv: THREE.InstancedBufferAttribute
  private aspect: THREE.InstancedBufferAttribute
  mesh: THREE.InstancedMesh
  private free: number[] = []
  /** the tags this atlas holds */
  private readonly max: number
  /** per atlas cell: its name, its drawn width (px), its text colour */
  private names: string[] = []
  private widths: number[] = []
  private colors: string[] = []
  private n = 0

  /** a cell for a new player (-1: none left); color: the text's (white) */
  take(name: string, color = '#fff') {
    const cell = this.free.pop() ?? -1
    if (cell >= 0) {
      this.colors[cell] = color
      this.draw(cell, name)
    }
    return cell
  }

  release(cell: number) {
    if (cell < 0) return
    this.names[cell] = ''
    this.free.push(cell)
  }

  rename(cell: number, name: string) {
    if (cell >= 0 && this.names[cell] !== name) this.draw(cell, name)
  }

  /** the text's colour changed (BedWars: the player's team): drawn again only when it differs */
  recolor(cell: number, color: string) {
    if (cell < 0 || this.colors[cell] === color) return
    this.colors[cell] = color
    if (this.names[cell]) this.draw(cell, this.names[cell])
  }

  /** the frame starts: no tags yet */
  begin() {
    this.n = 0
  }

  /** Options: Player Name Tags hidden */
  hidden = false

  /** a tag at (x, y, z) (its bottom middle) */
  add(cell: number, x: number, y: number, z: number) {
    if (this.hidden || cell < 0 || this.n >= this.max || !this.names[cell]) return
    const i = this.n++
    dummy.position.set(x, y, z)
    dummy.updateMatrix()
    this.mesh.setMatrixAt(i, dummy.matrix)
    const col = cell % COLS
    const row = Math.floor(cell / COLS)
    const w = this.widths[cell]
    const h = this.canvas.height
    this.uv.setXYZW(i, (col * CELL_W) / ATLAS, (row * CELL_H) / h, w / ATLAS, CELL_H / h)
    this.aspect.setX(i, w / CELL_H)
  }

  /** the frame's tags are in */
  end() {
    this.mesh.count = this.n
    // (hidden while empty: three still sets up an instanced mesh's buffers for a draw of none)
    this.mesh.visible = this.n > 0
    if (!this.n) return
    uploadFirst(this.mesh.instanceMatrix, this.n)
    uploadFirst(this.uv, this.n)
    uploadFirst(this.aspect, this.n)
  }

  private draw(cell: number, name: string) {
    const g = this.ctx
    const x0 = (cell % COLS) * CELL_W
    const y0 = Math.floor(cell / COLS) * CELL_H
    g.clearRect(x0, y0, CELL_W, CELL_H)
    g.font = `22px 'Pixelify Sans', Avenir, Helvetica, Arial, sans-serif`
    g.textBaseline = 'middle'
    let text = name
    while (text.length > 1 && g.measureText(text).width > CELL_W - 20) text = text.slice(0, -1)
    if (text !== name) text = text.slice(0, -1) + '…'
    const w = Math.min(CELL_W, Math.ceil(g.measureText(text).width) + 16)
    g.fillStyle = 'rgba(0, 0, 0, 0.5)'
    g.beginPath()
    const r = 6
    g.moveTo(x0 + r, y0 + 1)
    g.arcTo(x0 + w, y0 + 1, x0 + w, y0 + CELL_H - 1, r)
    g.arcTo(x0 + w, y0 + CELL_H - 1, x0, y0 + CELL_H - 1, r)
    g.arcTo(x0, y0 + CELL_H - 1, x0, y0 + 1, r)
    g.arcTo(x0, y0 + 1, x0 + w, y0 + 1, r)
    g.fill()
    g.fillStyle = '#000'
    g.fillText(text, x0 + 9, y0 + CELL_H / 2 + 2)
    g.fillStyle = this.colors[cell] ?? '#fff'
    g.fillText(text, x0 + 8, y0 + CELL_H / 2 + 1)
    this.names[cell] = name
    this.widths[cell] = w
    this.texture.needsUpdate = true
  }

  private redrawAll() {
    for (let c = 0; c < this.max; c++) if (this.names[c]) this.draw(c, this.names[c])
  }

  dispose() {
    this.mesh.parent?.remove(this.mesh)
    this.mesh.geometry.dispose()
    ;(this.mesh.material as THREE.Material).dispose()
    this.texture.dispose()
  }
}
