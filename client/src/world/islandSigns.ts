import * as THREE from 'three'
import { BW_Y, TEAM_LOOKS, bwTeams, teamChest, teamShop, type BwLayout } from '../../../server/src/sim/bedwars.ts'
import { BOARD_FONT, CHEST, FRAME, GEM, INGOT, bigText, drawFrame, drawPixels, whenFontIn } from '../ui/boardArt'

/**
 * A board's picture (px) in the atlas (512 x 512 on every preset: two pictures, one over the other with a gap,
 * mipmaps never mix them), and its size over the island (blocks): its middle this high over the stand's floor
 */
const CELL_W = 480
const CELL_H = 176
const CELL_X = 16
const CELL_Y = [16, 272] as const
const ATLAS = 512
const SIGN_W = 2.8
const SIGN_H = (SIGN_W * CELL_H) / CELL_W
const SIGN_Y = 2.9
/** the team's colour along the board's top (the picture's white there, tinted in the shader): its part of the board */
const STRIPE_X0 = FRAME / CELL_W
const STRIPE_X1 = 1 - FRAME / CELL_W
const STRIPE_Y1 = 1 - FRAME / CELL_H
const STRIPE_Y0 = 1 - (FRAME + 6) / CELL_H
/** drawn whole up to FADE blocks away, fading out (dithered: no blending, no sorting) to gone at FAR */
const FADE = 40
const FAR = 52

const vertexShader = /* glsl */ `
attribute vec3 aCenter;
attribute vec3 aTint;
varying vec2 vUv;
varying vec2 vLocal;
varying vec3 vTint;
varying float vFade;
#include <fog_pars_vertex>
void main() {
  // turned round the up axis to face the camera: read from every side, always upright
  vec3 toCam = cameraPosition - aCenter;
  vec2 d = toCam.xz;
  float l = length(d);
  d = l > 0.0001 ? d / l : vec2(0.0, 1.0);
  vec3 p = aCenter + vec3(d.y * position.x, position.y, -d.x * position.x);
  vec4 mvPosition = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  vUv = uv;
  vLocal = position.xy / vec2(${SIGN_W.toFixed(3)}, ${SIGN_H.toFixed(3)}) + 0.5;
  vTint = aTint;
  vFade = 1.0 - smoothstep(${FADE.toFixed(1)}, ${FAR.toFixed(1)}, length(toCam));
  #include <fog_vertex>
}`
const fragmentShader = /* glsl */ `
uniform sampler2D map;
varying vec2 vUv;
varying vec2 vLocal;
varying vec3 vTint;
varying float vFade;
#include <fog_pars_fragment>
void main() {
  if (vFade < 1.0) {
    vec2 q = mod(floor(gl_FragCoord.xy), 2.0);
    if (vFade < (q.x * 2.0 + abs(q.x - q.y) + 0.5) * 0.25) discard;
  }
  vec3 c = texture2D(map, vUv).rgb;
  if (vLocal.x > ${STRIPE_X0.toFixed(4)} && vLocal.x < ${STRIPE_X1.toFixed(4)} && vLocal.y > ${STRIPE_Y0.toFixed(4)} && vLocal.y < ${STRIPE_Y1.toFixed(4)}) c *= vTint;
  gl_FragColor = vec4(c, 1.0);
  #include <fog_fragment>
}`

/** the two pictures: the shop (its name in gold between a gold bar and a diamond) and the team's chest */
const paint = (canvas: HTMLCanvasElement) => {
  const g = canvas.getContext('2d')!
  g.clearRect(0, 0, ATLAS, ATLAS)
  const W = CELL_W
  const H = CELL_H
  const sign = (cell: number, name: string, color: string, sub: string, art: (left: boolean) => void, room: number) => {
    g.setTransform(1, 0, 0, 1, CELL_X, CELL_Y[cell])
    drawFrame(g, W, H, '#fff')
    art(true)
    art(false)
    bigText(g, name, W / 2, 80, 88, room, color)
    g.font = `24px ${BOARD_FONT}`
    g.fillStyle = '#efe6cf'
    g.fillText(sub, W / 2, 140)
  }
  sign(0, 'SHOP', '#ffd84a', 'ITEMS · UPGRADES', left => (left ? drawPixels(g, INGOT, 12, 34, 58, 5) : drawPixels(g, GEM, 12, W - 94, 56, 5)), W - 2 * 112)
  sign(1, 'CHEST', '#ffad5c', 'TEAM ONLY', left => drawPixels(g, CHEST, 14, left ? 32 : W - 88, 52, 4, '#fff', !left), W - 2 * 104)
  g.setTransform(1, 0, 0, 1, 0, 0)
}

/**
 * The boards over every island's shop stand and team chest (sim/bedwars.ts teamShop, teamChest): what is
 * there, big, read from every side (each board turns round its up axis to the camera, in the vertex shader),
 * with the island's team colour along its top. All of them one mesh (one draw call) and one 512 px atlas drawn
 * once, with mipmaps; nothing runs per frame. Fogged like the land, and gone from FAR blocks away. Made for
 * a map's layout when a BedWars room shows it, freed when the room is left.
 */
export default class IslandSigns {
  constructor(scene: THREE.Scene, layout: BwLayout) {
    this.scene = scene
    this.layout = layout
    this.canvas.width = this.canvas.height = ATLAS
    paint(this.canvas)
    this.texture = new THREE.CanvasTexture(this.canvas)
    this.texture.anisotropy = 4
    whenFontIn(() => {
      if (this.disposed) return
      paint(this.canvas)
      this.texture.needsUpdate = true
    })
    const teams = bwTeams(layout)
    const n = teams.length * 2
    const pos = new Float32Array(n * 12)
    const center = new Float32Array(n * 12)
    const tint = new Float32Array(n * 12)
    const uv = new Float32Array(n * 8)
    const index: number[] = []
    const c = new THREE.Color()
    const hw = SIGN_W / 2
    const hh = SIGN_H / 2
    teams.forEach((t, k) => {
      c.set(TEAM_LOOKS[t.id - 1]?.css ?? '#fff')
      for (const [cell, at] of [[0, teamShop(t)], [1, teamChest(t)]] as const) {
        const i = k * 2 + cell
        pos.set([-hw, -hh, 0, hw, -hh, 0, hw, hh, 0, -hw, hh, 0], i * 12)
        for (let v = 0; v < 4; v++) {
          center.set([at.x + 0.5, BW_Y + 1 + SIGN_Y, at.z + 0.5], (i * 4 + v) * 3)
          tint.set([c.r, c.g, c.b], (i * 4 + v) * 3)
        }
        const u0 = CELL_X / ATLAS
        const u1 = (CELL_X + CELL_W) / ATLAS
        const vt = 1 - CELL_Y[cell] / ATLAS
        const vb = 1 - (CELL_Y[cell] + CELL_H) / ATLAS
        uv.set([u0, vb, u1, vb, u1, vt, u0, vt], i * 8)
        index.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3)
      }
    })
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    g.setAttribute('aCenter', new THREE.BufferAttribute(center, 3))
    g.setAttribute('aTint', new THREE.BufferAttribute(tint, 3))
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
    g.setIndex(index)
    this.geometry = g
    this.material = new THREE.ShaderMaterial({
      uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), map: { value: this.texture } },
      vertexShader,
      fragmentShader,
      fog: true
    })
    this.mesh = new THREE.Mesh(g, this.material)
    // (its corners are offsets from the boards' middles: the shader places them)
    this.mesh.frustumCulled = false
    this.mesh.matrixAutoUpdate = false
    scene.add(this.mesh)
  }

  readonly layout: BwLayout
  private scene: THREE.Scene
  private canvas = document.createElement('canvas')
  private texture: THREE.CanvasTexture
  private geometry: THREE.BufferGeometry
  private material: THREE.ShaderMaterial
  private mesh: THREE.Mesh
  private disposed = false

  /** out of the room: the mesh, its geometry, material and atlas go */
  dispose() {
    this.disposed = true
    this.scene.remove(this.mesh)
    this.geometry.dispose()
    this.material.dispose()
    this.texture.dispose()
    this.canvas.width = this.canvas.height = 0
  }
}
