/**
 * Terrain shader: texture x (tint * face shade * AO) x light, where light is
 * max(sky light * daylight, warm block light) through a Minecraft-like curve.
 * No scene lights are used for terrain, so day / night is one uniform. A light carried in the hand
 * (heldLight.ts) adds its own, per pixel (greedy quads are too big for it per vertex), only while
 * there is one.
 */
import * as THREE from 'three'
import { atlasTexture } from './atlas'
import { ATLAS_TILES } from './atlasTiles'

/** packed uvs: 256 units per tile (16 texels x 16) */
const UV_SCALE = (1 / (ATLAS_TILES * 256)).toFixed(10)
/** a tile without its 2-unit insets on both sides, in texture space (greedy quads wrap inside it) */
const SPAN = ((256 - 4) / (ATLAS_TILES * 256)).toFixed(10)
/** lights carried in hands at once (heldLight.ts MAX_HELD_LIGHTS) */
const MAX_HELD = 4

/**
 * sky light (x, times daylight) and warm block light (y), both 0-1, through the curve; at least uAmbient.
 * At night in the open (uNight times the sky light there) a lamp's light is warmer and a little stronger
 * near it, still reaching well out round it ("the lamps should light the lobby nicely at night",
 * 2026-12-16: the earlier squared fall-off left the space between lamps dark); under rock (no sky light) a
 * torch lights as it always did.
 */
const LIGHT_CURVE = /* glsl */ `
uniform float uSky;
uniform vec3 uSkyColor;
uniform vec3 uAmbient;
uniform float uNight;
vec3 lightCurve(float sky, float block) {
  float k = uNight * sky;
  float b = mix(block, min(pow(block, 1.2) * 1.12, 1.0), k);
  // (a lamp's own faces, at full light, keep their colour: only what it shines on turns warm)
  vec3 warm = mix(vec3(1.0, 0.93, 0.82), vec3(1.0, 0.82, 0.6), k * step(block, 0.99));
  // at most full light: a lightning flash pushes uSky past 1, and the curve (and the grade after it)
  // turn colours neon and then dark past that
  vec3 l = min(max(vec3(sky * uSky) * uSkyColor, vec3(b) * warm), vec3(1.0));
  vec3 curve = mix(l / (4.0 - 3.0 * l), l, 0.55);
  // uAmbient: the least light anywhere (the Cinderlands' glow, Night Sight); a cave is dark, not black
  return max(curve, max(vec3(0.07), uAmbient));
}
`

const vertexShader = /* glsl */ `
attribute vec2 uvp;
attribute vec2 rep;
attribute float kind;
attribute vec3 tint;
/** plants (grass, flowers, crops) shrink away from this distance (blocks; the quality preset sets it) */
uniform float uPlantFar;
attribute vec2 light;
${LIGHT_CURVE}
varying vec2 vUv;
varying vec2 vRep;
varying vec3 vColor;
varying vec2 vLight;
varying vec3 vTint;
varying vec3 vWorld;
#include <fog_pars_vertex>
void main() {
  vUv = uvp * ${UV_SCALE};
  vRep = rep;
  vColor = tint * lightCurve(light.x, light.y);
  vLight = light;
  vTint = tint;
  // a plant past uPlantFar shrinks into its block's foot (no pixels at all), growing back over 3 blocks;
  // the whole plant decides together (its block, not each corner)
  vec3 p = position;
  if (kind > 0.5 && kind < 1.5) {
    vec3 foot = floor((position - 0.5) / 16.0) * 16.0 + vec3(8.0, 0.0, 8.0);
    float d = length((modelViewMatrix * vec4(foot, 1.0)).xyz);
    p = foot + (position - foot) * clamp((uPlantFar - d) / 3.0, 0.0, 1.0);
  }
  vWorld = (modelMatrix * vec4(p, 1.0)).xyz;
  vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`

const fragmentShader = /* glsl */ `
uniform sampler2D map;
/** lights carried in hands: xyz where, w its level (0-15); uHeldN how many (0: the check is skipped) */
uniform vec4 uHeld[${MAX_HELD}];
uniform float uHeldN;
${LIGHT_CURVE}
varying vec2 vUv;
varying vec2 vRep;
varying vec3 vColor;
varying vec2 vLight;
varying vec3 vTint;
varying vec3 vWorld;
#include <fog_pars_fragment>
// colour grade (a few multiplies, no extra pass): saturation up, a soft S-curve, sunlit warmth
vec3 grade(vec3 c) {
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  c = clamp(mix(vec3(l), c, 1.18), 0.0, 1.0);
  c = mix(c, c * c * (3.0 - 2.0 * c), 0.22);
  return c * mix(vec3(1.0), vec3(1.04, 1.0, 0.95), clamp(l * 1.6 - 0.4, 0.0, 1.0));
}
void main() {
  // a greedy quad repeats its tile once per block (vUv is the tile's corner there)
  vec2 uv = vUv;
  if (vRep.x + vRep.y > 0.0) uv += fract(vRep) * ${SPAN};
  vec4 t = texture2D(map, uv);
  vec3 color = vColor;
  // a light in someone's hand: its level less the distance, if that beats the block's own light
  if (uHeldN > 0.5) {
    float h = 0.0;
    for (int i = 0; i < ${MAX_HELD}; i++) {
      if (float(i) >= uHeldN) break;
      h = max(h, uHeld[i].w - distance(vWorld, uHeld[i].xyz));
    }
    h = clamp(h / 15.0, 0.0, 1.0);
    if (h > vLight.y) color = vTint * lightCurve(vLight.x, h);
  }
  #ifdef WATER
    gl_FragColor = vec4(grade(t.rgb * color), 0.78);
  #else
    // only see-through tiles test alpha (the solid mesh has no discard: the GPU skips hidden pixels early)
    #ifdef CUTOUT
      if (t.a < 0.5) discard;
    #endif
    gl_FragColor = vec4(grade(t.rgb * color), 1.0);
  #endif
  #include <fog_fragment>
}
`

/** shared by both materials: one write updates all terrain */
export const terrainUniforms: { [k: string]: THREE.IUniform } = {
  ...THREE.UniformsUtils.merge([THREE.UniformsLib.fog]),
  map: { value: atlasTexture },
  uSky: { value: 1 },
  uSkyColor: { value: new THREE.Color(1, 1, 1) },
  uAmbient: { value: new THREE.Color(0, 0, 0) },
  /** how much night it is (0 day .. 1), for the lamps' pools (sky/index.ts) */
  uNight: { value: 0 },
  uPlantFar: { value: 64 },
  // a flat array, not Vector4s: three would copy those into a new flat array at every upload
  uHeld: { value: new Float32Array(MAX_HELD * 4) },
  uHeldN: { value: 0 }
}

export const opaqueMaterial = new THREE.ShaderMaterial({
  uniforms: terrainUniforms,
  vertexShader,
  fragmentShader,
  fog: true
})

/** leaves, plants, glass, panes, doors, ladders, rails...: the same shader with the alpha test */
export const cutoutMaterial = new THREE.ShaderMaterial({
  uniforms: terrainUniforms,
  vertexShader,
  fragmentShader,
  fog: true,
  defines: { CUTOUT: 1 }
})

/**
 * Water: drawn from the side the camera sees (`setWaterView`): the faces' fronts from above, their
 * backs with the eye under water (the surface seen from below). Not DoubleSide: three.js draws a
 * transparent DoubleSide mesh twice a frame (backs, then fronts) and re-checks its shader program
 * before each pass; with a sea in view that was a quarter of a slow phone's frame.
 */
export const waterMaterial = new THREE.ShaderMaterial({
  uniforms: terrainUniforms,
  vertexShader,
  fragmentShader,
  fog: true,
  transparent: true,
  depthWrite: false,
  side: THREE.FrontSide,
  defines: { WATER: 1 }
})

/** the eye went under water or came out: water shows the other side of its faces (changes only then) */
export const setWaterView = (underwater: boolean) => {
  const side = underwater ? THREE.BackSide : THREE.FrontSide
  if (waterMaterial.side === side) return
  waterMaterial.side = side
  waterMaterial.needsUpdate = true
}

/** water seen from below: kept (never disposed) so its shader, compiled at entry, stays cached for the
 *  first dive (three frees a program when the last material using it goes) */
const waterBelow = waterMaterial.clone()
waterBelow.side = THREE.BackSide

/**
 * Stand-ins for the terrain's meshes, for the shader warm-up (main.ts): the land's meshes arrive with the
 * first chunks, after it, and each of its shaders was then a stall in the first seconds of play (and on
 * the first dive). One empty geometry for all: disposed once they are compiled.
 */
export const warmTerrain = () => {
  const g = new THREE.BufferGeometry()
  return [opaqueMaterial, cutoutMaterial, waterMaterial, waterBelow].map(m => new THREE.Mesh(g, m))
}
