import * as THREE from 'three'
import { uploadFirst } from '../utils'
import { quality } from '../bloxity/quality'

/**
 * Dropped items and experience orbs, all in TWO draw calls (they used to be one sprite, one draw call,
 * each). Item pictures are drawn into a 512 px atlas the first time an item is seen; every item on the
 * ground is an instanced quad that faces the camera, showing its cell. Orbs are a second instanced
 * mesh (additive glow, colour pulsing in a uniform). How many are drawn, and how far, follows the
 * quality preset. No allocation per frame.
 */
const ATLAS = 512
const CELL = 16
const PER_ROW = ATLAS / CELL
const CELLS = PER_ROW * PER_ROW
/** most items / orbs drawn and how far (blocks), per preset */
const LIMITS = { LOW: { n: 96, far: 24 }, MEDIUM: { n: 160, far: 36 }, HIGH: { n: 256, far: 48 } }

const vertexShader = /* glsl */ `
attribute vec2 aCell;
varying vec2 vUv;
#include <fog_pars_vertex>
void main() {
  vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  float size = length(instanceMatrix[0].xyz);
  mvPosition.xy += position.xy * size;
  vUv = (aCell + vec2(uv.x, 1.0 - uv.y)) * ${(CELL / ATLAS).toFixed(6)};
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`
const itemFragment = /* glsl */ `
uniform sampler2D map;
varying vec2 vUv;
#include <fog_pars_fragment>
void main() {
  vec4 t = texture2D(map, vUv);
  if (t.a < 0.5) discard;
  gl_FragColor = vec4(t.rgb, 1.0);
  #include <fog_fragment>
}`
const orbFragment = /* glsl */ `
uniform sampler2D map;
uniform vec3 tint;
varying vec2 vUv;
#include <fog_pars_fragment>
void main() {
  vec4 t = texture2D(map, vUv);
  gl_FragColor = vec4(t.rgb * tint, t.a);
  #include <fog_fragment>
}`

const dummy = new THREE.Object3D()

export default class ItemBillboards {
  constructor(scene: THREE.Scene, orbTexture: THREE.Texture) {
    this.canvas.width = this.canvas.height = ATLAS
    this.ctx = this.canvas.getContext('2d')!
    this.ctx.imageSmoothingEnabled = false
    this.atlas = new THREE.CanvasTexture(this.canvas)
    this.atlas.magFilter = THREE.NearestFilter
    this.atlas.minFilter = THREE.NearestFilter
    this.atlas.generateMipmaps = false
    this.atlas.flipY = false
    const make = (fragmentShader: string, map: THREE.Texture, extra: Partial<THREE.ShaderMaterialParameters>, uniforms: Record<string, THREE.IUniform> = {}) => {
      const geo = new THREE.PlaneGeometry(1, 1)
      const cells = new THREE.InstancedBufferAttribute(new Float32Array(256 * 2), 2)
      cells.setUsage(THREE.DynamicDrawUsage)
      geo.setAttribute('aCell', cells)
      const mat = new THREE.ShaderMaterial({
        uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), map: { value: map }, ...uniforms },
        vertexShader,
        fragmentShader,
        fog: true,
        ...extra
      })
      const mesh = new THREE.InstancedMesh(geo, mat, 256)
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
      mesh.count = 0
      mesh.frustumCulled = false
      // stays at the origin (the instances are placed): no matrix work per frame
      mesh.matrixAutoUpdate = false
      scene.add(mesh)
      return { mesh, cells }
    }
    const items = make(itemFragment, this.atlas, {})
    this.items = items.mesh
    this.itemCells = items.cells
    // the orb texture is a whole picture: cell (0, 0) at the size of the whole texture
    const orbs = make(orbFragment.replace('texture2D(map, vUv)', 'texture2D(map, vUv * 32.0)'), orbTexture, { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }, { tint: { value: new THREE.Color(1, 1, 1) } })
    this.orbs = orbs.mesh
    this.orbTint = (this.orbs.material as THREE.ShaderMaterial).uniforms.tint.value as THREE.Color
  }

  private canvas = document.createElement('canvas')
  private ctx: CanvasRenderingContext2D
  private atlas: THREE.CanvasTexture
  items: THREE.InstancedMesh
  orbs: THREE.InstancedMesh
  private itemCells: THREE.InstancedBufferAttribute
  private orbTint: THREE.Color
  /** item id -> atlas cell (-1: its picture is still loading) */
  private cellOf = new Map<string, number>()
  private nextCell = 0
  private nItems = 0
  private nOrbs = 0
  private camX = 0
  private camY = 0
  private camZ = 0
  private limit = LIMITS.HIGH

  /** the atlas cell of an item's picture (loads it the first time) */
  private cell(id: string, icon: string) {
    const known = this.cellOf.get(id)
    if (known !== undefined) return known
    if (this.nextCell >= CELLS) return -1
    const c = this.nextCell++
    this.cellOf.set(id, -1)
    const img = new Image()
    img.onload = () => {
      this.ctx.drawImage(img, (c % PER_ROW) * CELL, Math.floor(c / PER_ROW) * CELL, CELL, CELL)
      this.atlas.needsUpdate = true
      this.cellOf.set(id, c)
    }
    img.src = icon
    return -1
  }

  /** the frame starts (camera position for the distance limit) */
  begin(camera: THREE.Camera, now: number) {
    this.nItems = 0
    this.nOrbs = 0
    this.camX = camera.position.x
    this.camY = camera.position.y
    this.camZ = camera.position.z
    this.limit = LIMITS[quality.get().name]
    const k = 0.5 + 0.5 * Math.sin(now / 220)
    this.orbTint.setRGB(0.75 + 0.25 * k, 1, 0.45 + 0.25 * (1 - k))
  }

  /** an item on the ground at (x, y, z) (y: its bobbing height already in) */
  addItem(id: string, icon: string, x: number, y: number, z: number, size: number) {
    if (this.nItems >= this.limit.n || this.far(x, y, z)) return
    const c = this.cell(id, icon)
    if (c < 0) return
    const i = this.nItems++
    dummy.position.set(x, y, z)
    dummy.scale.setScalar(size)
    dummy.updateMatrix()
    this.items.setMatrixAt(i, dummy.matrix)
    this.itemCells.setXY(i, c % PER_ROW, Math.floor(c / PER_ROW))
  }

  addOrb(x: number, y: number, z: number, size: number) {
    if (this.nOrbs >= this.limit.n || this.far(x, y, z)) return
    const i = this.nOrbs++
    dummy.position.set(x, y, z)
    dummy.scale.setScalar(size)
    dummy.updateMatrix()
    this.orbs.setMatrixAt(i, dummy.matrix)
  }

  private far(x: number, y: number, z: number) {
    const dx = x - this.camX, dy = y - this.camY, dz = z - this.camZ
    return dx * dx + dy * dy + dz * dz > this.limit.far * this.limit.far
  }

  end() {
    this.items.count = this.nItems
    this.orbs.count = this.nOrbs
    this.items.visible = this.nItems > 0
    this.orbs.visible = this.nOrbs > 0
    // (only those drawn go to the GPU: see uploadFirst)
    uploadFirst(this.items.instanceMatrix, this.nItems)
    uploadFirst(this.itemCells, this.nItems)
    uploadFirst(this.orbs.instanceMatrix, this.nOrbs)
  }

  /** draw calls in use */
  get drawCalls() {
    return (this.nItems ? 1 : 0) + (this.nOrbs ? 1 : 0)
  }

  clear() {
    this.nItems = this.nOrbs = 0
    this.end()
  }
}
