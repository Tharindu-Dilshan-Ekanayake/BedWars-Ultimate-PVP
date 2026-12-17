import * as THREE from 'three'
import { uploadFirst } from '../utils'
import { BLOCK_DEFS, FACE_TILES, RENDER, TINT, TINT_BIRCH, TINT_FOLIAGE, TINT_GRASS, TINT_PLANT, TINT_SPRUCE } from '../../../server/src/sim/blocks.ts'
import { RENDER_CACTUS, RENDER_CUBE } from '../../../server/src/sim/content/ids.ts'
import { atlasTexture } from '../voxel/atlas'
import { ATLAS_TILES } from '../voxel/atlasTiles'
import { terrainUniforms } from '../voxel/material'
import { quality } from '../bloxity/quality'

/**
 * Dropped blocks as little 3D cubes (a quarter of a block) with the block's own tiles on every face,
 * spinning slowly and bobbing; a stack shows two or three. Under every dropped item a soft round
 * shadow. All the cubes are ONE draw call (an instanced cube reading the terrain atlas; each face picks
 * its tile in the shader) and all the shadows another. Lit like the land: daylight under open sky, a
 * dimmer warm light under cover. No allocation per frame.
 */
/** most cubes / shadows drawn per preset (a stack of three is three cubes) */
const MAX = { LOW: 160, MEDIUM: 280, HIGH: 420 } as const
const CAP = MAX.HIGH
/** block id -> drawn as a cube (a full block that is its own item) */
const CUBE = new Uint8Array(BLOCK_DEFS.length)
for (const d of BLOCK_DEFS) if (d && d.item && (RENDER[d.id] === RENDER_CUBE || RENDER[d.id] === RENDER_CACTUS)) CUBE[d.id] = 1
export const isCubeItem = (block: number | undefined, id: string) => block !== undefined && CUBE[block] === 1 && BLOCK_DEFS[block]?.name === id

const TINT_RGB: Record<number, number> = { [TINT_GRASS]: 0x91bd59, [TINT_PLANT]: 0x91bd59, [TINT_FOLIAGE]: 0x77ab2f, [TINT_BIRCH]: 0x80a755, [TINT_SPRUCE]: 0x619961 }

const cubeVertex = /* glsl */ `
attribute float aFace;
attribute vec3 aTilesA;
attribute vec3 aTilesB;
attribute vec4 aTint;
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
  // the face's tile (faces in BoxGeometry order: +x, -x, +y, -y, +z, -z)
  float tile = aFace < 0.5 ? aTilesA.x : aFace < 1.5 ? aTilesA.y : aFace < 2.5 ? aTilesA.z : aFace < 3.5 ? aTilesB.x : aFace < 4.5 ? aTilesB.y : aTilesB.z;
  vec2 cell = vec2(mod(tile, ${ATLAS_TILES.toFixed(1)}), floor(tile / ${ATLAS_TILES.toFixed(1)}));
  // a hair inside the tile: no bleeding from the next one
  vUv = (cell + 0.004 + vec2(uv.x, 1.0 - uv.y) * 0.992) / ${ATLAS_TILES.toFixed(1)};
  // the land's face shading: top full, sides 0.8 / 0.6, bottom 0.5
  float shade = aFace < 1.5 ? 0.6 : aFace < 2.5 ? 1.0 : aFace < 3.5 ? 0.5 : 0.8;
  // tint: aTint.w 1 = every face (leaves), 2 = the top only (grass)
  vec3 tint = (aTint.w > 1.5 ? (aFace > 1.5 && aFace < 2.5) : aTint.w > 0.5) ? aTint.rgb : vec3(1.0);
  vColor = tint * shade * lightCurve(aLight.x, aLight.y);
  vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`
const cubeFragment = /* glsl */ `
uniform sampler2D map;
varying vec2 vUv;
varying vec3 vColor;
#include <fog_pars_fragment>
void main() {
  vec4 t = texture2D(map, vUv);
  if (t.a < 0.5) discard;
  gl_FragColor = vec4(t.rgb * vColor, 1.0);
  #include <fog_fragment>
}`

const shadowVertex = /* glsl */ `
attribute float aShade;
varying vec2 vUv;
varying float vShade;
#include <fog_pars_vertex>
void main() {
  vUv = uv;
  vShade = aShade;
  vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`
const shadowFragment = /* glsl */ `
varying vec2 vUv;
varying float vShade;
#include <fog_pars_fragment>
void main() {
  // a soft round blob, darkest in the middle
  float d = length(vUv - 0.5) * 2.0;
  float a = (1.0 - smoothstep(0.35, 1.0, d)) * vShade;
  if (a < 0.01) discard;
  gl_FragColor = vec4(0.0, 0.0, 0.0, a);
  #include <fog_fragment>
}`

const dummy = new THREE.Object3D()
const tintColor = new THREE.Color()
/** offsets of the 2nd and 3rd cube of a stack (in cube sizes, before the spin) */
const STACK = [
  [0, 0, 0],
  [0.45, 0.3, 0.35],
  [-0.4, 0.55, -0.3]
]

export default class DroppedBlocks {
  constructor(scene: THREE.Scene) {
    // the cube: 24 corners, each knowing its face
    const g = new THREE.BoxGeometry(1, 1, 1)
    const face = new Float32Array(24)
    for (let i = 0; i < 24; i++) face[i] = Math.floor(i / 4)
    g.setAttribute('aFace', new THREE.BufferAttribute(face, 1))
    g.deleteAttribute('normal')
    const inst = (n: number) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(CAP * n), n)
      a.setUsage(THREE.DynamicDrawUsage)
      return a
    }
    this.tilesA = inst(3)
    this.tilesB = inst(3)
    this.tint = inst(4)
    this.light = inst(2)
    g.setAttribute('aTilesA', this.tilesA)
    g.setAttribute('aTilesB', this.tilesB)
    g.setAttribute('aTint', this.tint)
    g.setAttribute('aLight', this.light)
    const mat = new THREE.ShaderMaterial({
      uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), map: { value: atlasTexture }, uSky: terrainUniforms.uSky, uSkyColor: terrainUniforms.uSkyColor, uAmbient: terrainUniforms.uAmbient },
      vertexShader: cubeVertex,
      fragmentShader: cubeFragment,
      fog: true
    })
    this.cubes = new THREE.InstancedMesh(g, mat, CAP)
    this.cubes.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.cubes.count = 0
    this.cubes.frustumCulled = false
    this.cubes.matrixAutoUpdate = false
    scene.add(this.cubes)

    // the shadows: flat quads on the ground
    const sg = new THREE.PlaneGeometry(1, 1)
    sg.rotateX(-Math.PI / 2)
    this.shade = new THREE.InstancedBufferAttribute(new Float32Array(CAP), 1)
    this.shade.setUsage(THREE.DynamicDrawUsage)
    sg.setAttribute('aShade', this.shade)
    const smat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      vertexShader: shadowVertex,
      fragmentShader: shadowFragment,
      fog: true,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2
    })
    this.shadows = new THREE.InstancedMesh(sg, smat, CAP)
    this.shadows.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.shadows.count = 0
    this.shadows.frustumCulled = false
    this.shadows.matrixAutoUpdate = false
    scene.add(this.shadows)
  }

  cubes: THREE.InstancedMesh
  shadows: THREE.InstancedMesh
  private tilesA: THREE.InstancedBufferAttribute
  private tilesB: THREE.InstancedBufferAttribute
  private tint: THREE.InstancedBufferAttribute
  private light: THREE.InstancedBufferAttribute
  private shade: THREE.InstancedBufferAttribute
  private nCubes = 0
  private nShadows = 0
  private max: number = MAX.HIGH

  begin() {
    this.nCubes = 0
    this.nShadows = 0
    this.max = MAX[quality.get().name]
  }

  /**
   * A dropped block: centre (x, y, z), cube size, turned `spin` radians, `count` items (1, 2 or 3
   * cubes), lit by sky (0..1, times daylight) and block light (0..1).
   */
  add(block: number, x: number, y: number, z: number, size: number, spin: number, count: number, sky: number, blockLight: number) {
    const cubes = count >= 17 ? 3 : count >= 2 ? 2 : 1
    if (this.nCubes + cubes > this.max) return
    const cos = Math.cos(spin)
    const sin = Math.sin(spin)
    const tint = TINT_RGB[TINT[block]]
    const mode = tint === undefined ? 0 : TINT[block] === TINT_GRASS ? 2 : 1
    if (tint !== undefined) tintColor.setHex(tint)
    const f = block * 6
    for (let k = 0; k < cubes; k++) {
      const i = this.nCubes++
      const o = STACK[k]
      dummy.position.set(x + (o[0] * cos + o[2] * sin) * size, y + o[1] * size, z + (-o[0] * sin + o[2] * cos) * size)
      dummy.rotation.set(0, spin + k * 0.4, 0)
      dummy.scale.setScalar(size)
      dummy.updateMatrix()
      this.cubes.setMatrixAt(i, dummy.matrix)
      this.tilesA.setXYZ(i, FACE_TILES[f], FACE_TILES[f + 1], FACE_TILES[f + 2])
      this.tilesB.setXYZ(i, FACE_TILES[f + 3], FACE_TILES[f + 4], FACE_TILES[f + 5])
      if (mode) this.tint.setXYZW(i, tintColor.r, tintColor.g, tintColor.b, mode)
      else this.tint.setXYZW(i, 1, 1, 1, 0)
      this.light.setXY(i, sky, blockLight)
    }
  }

  /** a soft shadow on the ground at (x, groundY, z), `size` across, `darkness` 0..1 */
  addShadow(x: number, groundY: number, z: number, size: number, darkness: number) {
    if (this.nShadows >= this.max) return
    const i = this.nShadows++
    dummy.position.set(x, groundY + 0.01, z)
    dummy.rotation.set(0, 0, 0)
    dummy.scale.set(size, 1, size)
    dummy.updateMatrix()
    this.shadows.setMatrixAt(i, dummy.matrix)
    this.shade.setX(i, darkness)
  }

  end() {
    this.cubes.count = this.nCubes
    this.shadows.count = this.nShadows
    this.cubes.visible = this.nCubes > 0
    this.shadows.visible = this.nShadows > 0
    // (only the cubes and shadows drawn go to the GPU, not the whole pool: see uploadFirst)
    const n = this.nCubes
    uploadFirst(this.cubes.instanceMatrix, n)
    uploadFirst(this.tilesA, n)
    uploadFirst(this.tilesB, n)
    uploadFirst(this.tint, n)
    uploadFirst(this.light, n)
    uploadFirst(this.shadows.instanceMatrix, this.nShadows)
    uploadFirst(this.shade, this.nShadows)
  }

  get drawCalls() {
    return (this.nCubes ? 1 : 0) + (this.nShadows ? 1 : 0)
  }

  clear() {
    this.nCubes = this.nShadows = 0
    this.end()
  }
}
