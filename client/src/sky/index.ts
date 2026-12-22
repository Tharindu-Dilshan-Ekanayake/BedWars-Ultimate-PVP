/**
 * Day / night: sky and fog colour, terrain daylight, entity lights, sun,
 * moon, stars and clouds. Six draw calls at most (sky dome, sun, moon, stars, clouds);
 * clouds are skipped on the LOW preset. No allocation per frame.
 *
 * The sky dome: a low sphere round the camera (24 x 12, about 550 triangles) drawn first, with a
 * gradient from the horizon to the top of the sky, and at sunrise and sunset a warm glow on the
 * sun's side: orange near the sun, peach and pink along the horizon, a deep violet blue above. The
 * fog takes the horizon's colour, so the land fades into it. A few multiplies per pixel, one draw,
 * and only for the pixels where the sky shows: it sits on the far plane and is drawn after the land
 * (like a skybox), so the depth test skips everything already covered.
 *
 * Below the horizon: the void deepens the further down one looks, and a sea of clouds drifts far under
 * the islands (a layer at SEA_Y, seen with parallax as the camera moves): one small noise texture made in code, read once a pixel on LOW and twice above it, in the
 * same draw. Lit like the clouds above: white by day, pink and orange at sunset, dim blue at night.
 *
 * Night to sunrise and sunset to night are smooth all the way: every colour, light and fade here follows
 * eased curves of the time (time.ts: daylight, twilight, the sun's eased speed), never a step, so the
 * sky never jumps from one look to the next.
 */
import * as THREE from 'three'
import { terrainUniforms } from '../voxel/material'
import { daylight, dayPhase, hump, moonAngle, smoother, sunHeight, timeOfDay, twilight } from '../../../server/src/sim/time.ts'
import { perlin } from '../../../server/src/sim/noise.ts'
import { quality } from '../bloxity/quality'
import type { SkyWeather } from '../weather'

const DAY_SKY = new THREE.Color(0x76b6f2)
const WATER_FOG = new THREE.Color(0x173a8a)
const LAVA_FOG = new THREE.Color(0xb8400c)
const DAY_LIGHT = new THREE.Color(1, 0.985, 0.95)
// content phase 9: Night Sight, Darkness
const VISION_AMBIENT = new THREE.Color(0.6, 0.62, 0.7)
const BLACK = new THREE.Color(0x050505)
/** what the player's eyes change about the sky (content phase 9) */
/** cave: how deep under rock the eye is (0 open air .. 1 deep; main.ts eases it) */
export type SkyMood = { vision: boolean; dark: boolean; cave?: number }
const PLAIN: SkyMood = { vision: false, dark: false }
/**
 * Caves: deep under rock the fog turns to near black and closes in to CAVE_FOG_FAR, so tunnels sink into
 * the dark with distance (the light itself is the terrain's flood-filled sky and block light); the far
 * plane comes in behind it (CAVE_VIEW_FAR), so the GPU skips every chunk out there, and the sky, sun,
 * moon, stars and clouds are not drawn. One lerp per frame, no new objects.
 */
const CAVE_FOG = new THREE.Color(0x040507)
const CAVE_FOG_NEAR = 6
const CAVE_FOG_FAR = 40
const CAVE_VIEW_FAR = 56
const OPEN_VIEW_FAR = 500
const NIGHT_LIGHT = new THREE.Color(0.72, 0.8, 1)
const DUSK_LIGHT = new THREE.Color(1, 0.8, 0.64)
// the dome: top of the sky and horizon by day, by night and at sunset; the glow round a low sun
const DAY_ZENITH = new THREE.Color(0x4f8fe2)
const DAY_HORIZON = new THREE.Color(0x9ccdf6)
const NIGHT_ZENITH = new THREE.Color(0x020409)
const NIGHT_HORIZON = new THREE.Color(0x0a1222)
const DUSK_ZENITH = new THREE.Color(0x34407e)
const DUSK_HORIZON = new THREE.Color(0xe39a86)
/** after the sun has gone: the horizon turns violet blue (the glow stays only on the sun's side) */
const TWILIGHT_HORIZON = new THREE.Color(0x4a3f78)
const TWILIGHT_ZENITH = new THREE.Color(0x1a1f48)
/** scratch (no allocation per frame) */
const duskHorizon = new THREE.Color()
const duskZenith = new THREE.Color()
const DUSK_GLOW = new THREE.Color(0xff7b34)
const DUSK_CORE = new THREE.Color(0xffd27c)
const DUSK_CLOUD = new THREE.Color(0xffa48a)
const DUSK_SUN = new THREE.Color(1, 0.62, 0.36)
const WHITE = new THREE.Color(1, 1, 1)
// weather (weather/index.ts): a grey sky in rain, darker in a storm, a lightning flash
const RAIN_ZENITH = new THREE.Color(0x6f7a88)
const RAIN_HORIZON = new THREE.Color(0x9aa3ad)
const STORM_ZENITH = new THREE.Color(0x3a414c)
const STORM_HORIZON = new THREE.Color(0x5d656f)
const RAIN_LIGHT = new THREE.Color(0.8, 0.85, 0.92)
const FLASH = new THREE.Color(0.86, 0.9, 1)
const CLEAR_SKY: SkyWeather = { overcast: 0, storm: 0, flash: 0 }
const greyZenith = new THREE.Color()
const greyHorizon = new THREE.Color()
const eventFog = new THREE.Color()

/**
 * Boxity events (sim/knobs.ts, main.ts applies them): what a live event changes about the look. Each
 * field at its "as usual" value (null, 0, 1) leaves the sky exactly as it is without an event. Only in
 * the open-sky world (the Cinderlands and the Drift keep their own skies).
 *  sky: the day's sky colour (its zenith and horizon made from it: setSkyColor); night still darkens it
 *  fog: the haze's colour by day (darker by night); fogDensity 0..1: thicker, down to about 20 blocks
 *  tint: the sunlight's colour; light: how bright the day is (0.4..1.4)
 *  tod: the time of day the sky shows (null: the world's clock); the clouds keep the real clock
 */
export type SkyEvent = {
  sky: boolean
  zenith: THREE.Color
  horizon: THREE.Color
  fog: THREE.Color | null
  tint: THREE.Color | null
  fogDensity: number
  light: number
  tod: number | null
}
export const NO_SKY_EVENT: SkyEvent = { sky: false, zenith: new THREE.Color(), horizon: new THREE.Color(), fog: null, tint: null, fogDensity: 0, light: 1, tod: null }
/** an event's sky colour: a deeper top and a paler horizon from it (like the usual day sky round 0x76b6f2) */
export const setSkyColor = (ev: SkyEvent, color: THREE.Color | null) => {
  ev.sky = !!color
  if (!color) return
  ev.zenith.copy(color).multiplyScalar(0.8)
  ev.horizon.copy(color).lerp(WHITE, 0.28)
}
/** thick event fog closes in to this (blocks) */
const EVENT_FOG_FAR = 20
const EVENT_FOG_NEAR = 2

/** the sea of clouds' layer (world y): far under the islands (theirs are at 40, the void's floor at 10) */
const SEA_Y = -12

const domeVertex = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  // on the far plane (depth 1): drawn after the land, only where no land is (the depth test skips the rest)
  gl_Position = (projectionMatrix * modelViewMatrix * vec4(position, 1.0)).xyww;
}`
const domeFragment = /* glsl */ `
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uBelow;
uniform vec3 uGlow;
uniform vec3 uCore;
uniform vec3 uSunDir;
uniform float uGlowAmt;
uniform vec3 uDeep;
uniform vec3 uSeaLit;
uniform vec3 uSeaShade;
uniform vec3 uCam;
uniform float uTime;
uniform float uSea;
uniform float uDetail;
uniform sampler2D uNoise;
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  // horizon to the top: most of the change low down
  vec3 col = mix(uHorizon, uZenith, sqrt(clamp(d.y, 0.0, 1.0)));
  // a low sun: a wide warm glow along the horizon on its side, a bright core round it
  float s = max(dot(d, uSunDir), 0.0);
  float band = 1.0 - smoothstep(0.0, 0.5, abs(d.y));
  float s2 = s * s;
  float s8 = s2 * s2;
  s8 *= s8;
  float wide = s2 * s * (0.3 + 0.7 * band);
  float core = s8 * s8 * s8;
  col = mix(col, uGlow, clamp(wide * uGlowAmt, 0.0, 1.0));
  col = mix(col, uCore, clamp(core * uGlowAmt, 0.0, 1.0));
  // below the horizon: the fog's colour at first (what the land fades into), deeper further down
  float down = max(-d.y, 0.0);
  vec3 under = mix(uBelow, uDeep, smoothstep(0.03, 0.6, down));
  if (uSea > 0.0 && down > 0.002) {
    // the sea of clouds, far under the islands: where the ray meets its layer
    float h = max(uCam.y - (${SEA_Y.toFixed(1)}), 4.0);
    float dist = h / down;
    vec2 p = uCam.xz + d.xz * dist;
    vec2 uv = p * 0.0042 + vec2(uTime * 0.0016, 0.0);
    float n = texture2D(uNoise, uv).r;
    if (uDetail > 0.5) n = n * 0.62 + texture2D(uNoise, uv * 2.3 + vec2(0.37, uTime * 0.001)).r * 0.38;
    float c = smoothstep(0.44, 0.66, n);
    // the thick parts lit, the thin edges in shade; a low sun's glow on its side
    vec3 cloud = mix(uSeaShade, uSeaLit, smoothstep(0.5, 0.8, n));
    cloud = mix(cloud, uGlow, clamp(wide * uGlowAmt * 0.55, 0.0, 1.0));
    // into the haze far off (and so at the horizon)
    under = mix(under, cloud, c * uSea * exp(-dist * 0.0024));
  }
  col = mix(col, under, smoothstep(0.0, -0.06, d.y));
  gl_FragColor = vec4(col, 1.0);
}`

/**
 * The sea's noise: tileable value noise in four octaves (64 x 64 cells... 8 x 8), 128 x 128, made once in
 * code (about 2 ms); repeated, smooth and mipmapped (its far side blurs instead of shimmering).
 */
const seaNoise = () => {
  const N = 128
  const data = new Uint8Array(N * N * 4)
  const lattice = (period: number, seed: number) => {
    const v = new Float32Array(period * period)
    let s = seed
    for (let i = 0; i < v.length; i++) {
      s = (s * 16807) % 2147483647
      v[i] = s / 2147483647
    }
    return v
  }
  const octaves = [8, 16, 32, 64].map((p, i) => ({ p, v: lattice(p, 7919 * (i + 3)), w: 0.5 ** i }))
  const total = octaves.reduce((a, o) => a + o.w, 0)
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      let n = 0
      for (const o of octaves) {
        const fx = (x / N) * o.p
        const fy = (y / N) * o.p
        const x0 = Math.floor(fx)
        const y0 = Math.floor(fy)
        const tx = fx - x0
        const ty = fy - y0
        const sx = tx * tx * (3 - 2 * tx)
        const sy = ty * ty * (3 - 2 * ty)
        const at = (a: number, b: number) => o.v[(b % o.p) * o.p + (a % o.p)]
        const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx
        const bottom = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx
        n += (top + (bottom - top) * sy) * o.w
      }
      const b = Math.round((n / total) * 255)
      const i = (y * N + x) * 4
      data[i] = data[i + 1] = data[i + 2] = b
      data[i + 3] = 255
    }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.magFilter = THREE.LinearFilter
  t.minFilter = THREE.LinearMipmapLinearFilter
  t.generateMipmaps = true
  t.needsUpdate = true
  return t
}
const DUSK_SEA = new THREE.Color(0xffb08f)
const NIGHT_SEA = new THREE.Color(0x26324e)

const CLOUD_CELL = 12
const CLOUD_RANGE = 20 // cells each way
const CLOUD_Y = 112
const MAX_CLOUDS = 700

const squareTexture = (inner: string, outer: string, moon: boolean) => {
  const c = document.createElement('canvas')
  c.width = 32
  c.height = 32
  const g = c.getContext('2d')!
  g.fillStyle = outer
  g.fillRect(4, 4, 24, 24)
  g.fillStyle = inner
  g.fillRect(8, 8, 16, 16)
  if (moon) {
    g.fillStyle = 'rgba(120,130,150,0.6)'
    g.fillRect(10, 11, 4, 4)
    g.fillRect(17, 17, 5, 3)
    g.fillRect(15, 10, 2, 2)
  }
  const t = new THREE.CanvasTexture(c)
  t.magFilter = THREE.NearestFilter
  t.minFilter = THREE.NearestFilter
  t.generateMipmaps = false
  return t
}

export type EyeMedium = 'air' | 'water' | 'lava'

export default class Sky {
  constructor(scene: THREE.Scene, camera: THREE.PerspectiveCamera, ambient: THREE.AmbientLight, sun: THREE.DirectionalLight) {
    this.scene = scene
    this.camera = camera
    this.ambient = ambient
    this.sunLight = sun
    this.background = new THREE.Color().copy(DAY_SKY)
    scene.background = this.background
    this.fog = new THREE.Fog(this.background.getHex(), 40, 64)
    scene.fog = this.fog

    const sunMat = new THREE.MeshBasicMaterial({ map: squareTexture('#fffbe0', '#ffe27a', false), transparent: true, fog: false, depthWrite: false })
    const moonMat = (this.moonMaterial = new THREE.MeshBasicMaterial({ map: squareTexture('#e6ebf5', '#b9c2d6', true), transparent: true, fog: false, depthWrite: false }))
    this.sunMaterial = sunMat
    this.sun = new THREE.Mesh(new THREE.PlaneGeometry(70, 70), sunMat)
    this.moon = new THREE.Mesh(new THREE.PlaneGeometry(50, 50), moonMat)
    this.sun.renderOrder = -2
    this.moon.renderOrder = -2
    scene.add(this.sun, this.moon)

    // the sky dome: opaque, on the far plane, drawn after the other opaque things (the land) and before
    // the transparent ones (sun, moon, stars, clouds, water), which still show in front of it
    this.domeUniforms = {
      uZenith: { value: new THREE.Color().copy(DAY_ZENITH) },
      uHorizon: { value: new THREE.Color().copy(DAY_HORIZON) },
      uBelow: { value: new THREE.Color().copy(DAY_HORIZON) },
      uGlow: { value: new THREE.Color().copy(DUSK_GLOW) },
      uCore: { value: new THREE.Color().copy(DUSK_CORE) },
      uSunDir: { value: new THREE.Vector3(1, 0, 0) },
      uGlowAmt: { value: 0 },
      uDeep: { value: new THREE.Color().copy(DAY_ZENITH) },
      uSeaLit: { value: new THREE.Color(1, 1, 1) },
      uSeaShade: { value: new THREE.Color().copy(DAY_HORIZON) },
      uCam: { value: new THREE.Vector3() },
      uTime: { value: 0 },
      uSea: { value: 1 },
      uDetail: { value: 1 },
      uNoise: { value: seaNoise() }
    }
    const domeMat = new THREE.ShaderMaterial({ uniforms: this.domeUniforms, vertexShader: domeVertex, fragmentShader: domeFragment, side: THREE.BackSide, depthWrite: false, depthTest: true, fog: false })
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(300, 24, 12), domeMat)
    this.dome.renderOrder = 1000
    this.dome.frustumCulled = false
    scene.add(this.dome)

    // stars: fixed points on a sphere that turns with the sky
    const n = 450
    const pos = new Float32Array(n * 3)
    let s = 99991
    const rnd = () => {
      s = (s * 16807) % 2147483647
      return s / 2147483647
    }
    for (let i = 0; i < n; i++) {
      const u = rnd() * 2 - 1
      const a = rnd() * Math.PI * 2
      const r = Math.sqrt(1 - u * u)
      pos[i * 3] = r * Math.cos(a) * 300
      pos[i * 3 + 1] = u * 300
      pos[i * 3 + 2] = r * Math.sin(a) * 300
    }
    const sg = new THREE.BufferGeometry()
    sg.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    this.starMaterial = new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false, transparent: true, fog: false, depthWrite: false })
    this.stars = new THREE.Points(sg, this.starMaterial)
    this.stars.renderOrder = -3
    this.stars.frustumCulled = false
    scene.add(this.stars)

    this.cloudMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.82, fog: false, depthWrite: false })
    // flat cloud cells (Java's fast clouds): no overlapping faces, so no seams
    const cloudGeo = new THREE.PlaneGeometry(CLOUD_CELL, CLOUD_CELL)
    cloudGeo.rotateX(-Math.PI / 2)
    // one side only: three draws a transparent double-sided mesh twice (and re-checks its program each
    // time). update() shows the underside from below the layer and the top from above.
    this.cloudMaterial.side = THREE.BackSide
    this.clouds = new THREE.InstancedMesh(cloudGeo, this.cloudMaterial, MAX_CLOUDS)
    this.clouds.count = 0
    this.clouds.frustumCulled = false
    this.clouds.renderOrder = -1
    scene.add(this.clouds)
  }

  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  ambient: THREE.AmbientLight
  sunLight: THREE.DirectionalLight
  background: THREE.Color
  fog: THREE.Fog
  sun: THREE.Mesh
  sunMaterial: THREE.MeshBasicMaterial
  moonMaterial: THREE.MeshBasicMaterial
  moon: THREE.Mesh
  dome: THREE.Mesh
  domeUniforms: {
    uZenith: { value: THREE.Color }
    uHorizon: { value: THREE.Color }
    uBelow: { value: THREE.Color }
    uGlow: { value: THREE.Color }
    uCore: { value: THREE.Color }
    uSunDir: { value: THREE.Vector3 }
    uGlowAmt: { value: number }
    uDeep: { value: THREE.Color }
    uSeaLit: { value: THREE.Color }
    uSeaShade: { value: THREE.Color }
    uCam: { value: THREE.Vector3 }
    uTime: { value: number }
    uSea: { value: number }
    uDetail: { value: number }
    uNoise: { value: THREE.DataTexture }
  }
  stars: THREE.Points
  starMaterial: THREE.PointsMaterial
  clouds: THREE.InstancedMesh
  /** Options: Clouds */
  cloudsOn = true
  cloudMaterial: THREE.MeshBasicMaterial
  daylight = 1
  private cloudCx = NaN
  private cloudCz = NaN
  private cloudDummy = new THREE.Object3D()

  /** time = world seconds; radius = render distance in chunks */
  update(time: number, radius: number, eye: EyeMedium, mood: SkyMood = PLAIN, wx: SkyWeather = CLEAR_SKY, ev: SkyEvent = NO_SKY_EVENT) {
    // the clouds keep the real clock (they drift with it); everything else may show an event's hour
    const cloudTime = time
    if (ev.tod !== null) time = time - timeOfDay(time) + ev.tod
    const d = daylight(time)
    this.daylight = d
    const phase = dayPhase(time)
    const angle = phase * Math.PI * 2
    const h = sunHeight(time)
    // the warm light of sunrise and sunset: swells in before it, fades out after it (eased, never a jump)
    const dusk = twilight(time)
    // the glow round the sun: from a little before it touches the horizon to a while after it has gone
    const glow = hump((h + 0.04) * 3.2)

    // sky colour: the dome's top and horizon; the background (and the fog) take the horizon,
    // a little warmer at sunset (the glow side)
    const u = this.domeUniforms
    u.uZenith.value.copy(NIGHT_ZENITH).lerp(ev.sky ? ev.zenith : DAY_ZENITH, d)
    u.uHorizon.value.copy(NIGHT_HORIZON).lerp(ev.sky ? ev.horizon : DAY_HORIZON, d)
    if (dusk > 0) {
      // peach and violet while the sun is up; violet blue once it has gone (eased over daylight 0.05 .. 0.65)
      const up = smoother((d - 0.05) / 0.6)
      duskHorizon.copy(TWILIGHT_HORIZON).lerp(DUSK_HORIZON, up)
      duskZenith.copy(TWILIGHT_ZENITH).lerp(DUSK_ZENITH, up)
      u.uZenith.value.lerp(duskZenith, dusk * 0.6)
      u.uHorizon.value.lerp(duskHorizon, dusk * 0.75)
    }
    // rain: the sky clouds over grey (a storm darker), the sunset glow hides behind it
    const oc = wx.overcast
    const storm = oc > 0 ? wx.storm : 0
    if (oc > 0) {
      greyZenith.copy(RAIN_ZENITH).lerp(STORM_ZENITH, storm).multiplyScalar(0.08 + 0.92 * d)
      greyHorizon.copy(RAIN_HORIZON).lerp(STORM_HORIZON, storm).multiplyScalar(0.1 + 0.9 * d)
      u.uZenith.value.lerp(greyZenith, oc * 0.9)
      u.uHorizon.value.lerp(greyHorizon, oc * 0.9)
    }
    u.uGlowAmt.value = glow * (1 - oc)
    // an event's haze: the horizon leans to its colour (no seam where the land meets the sky); thick fog
    // hides the sky too
    if (ev.fog) {
      eventFog.copy(ev.fog).multiplyScalar(0.1 + 0.9 * d)
      u.uHorizon.value.lerp(eventFog, 0.6)
    }
    if (ev.fogDensity > 0) {
      const fogCol = ev.fog ? eventFog : u.uHorizon.value
      u.uZenith.value.lerp(fogCol, ev.fogDensity * 0.75)
      u.uHorizon.value.lerp(fogCol, ev.fogDensity * 0.85)
    }
    this.background.copy(u.uHorizon.value)
    if (dusk > 0) this.background.lerp(DUSK_GLOW, dusk * 0.18 * (1 - oc))

    // terrain light (a moonlit night: dim and blue, but the land and the way can be seen)
    terrainUniforms.uSky.value = 0.44 + 0.56 * d
    terrainUniforms.uNight.value = 1 - d
    const lightCol = terrainUniforms.uSkyColor.value as THREE.Color
    lightCol.copy(NIGHT_LIGHT).lerp(DAY_LIGHT, d)
    if (dusk > 0) lightCol.lerp(DUSK_LIGHT, dusk * 0.6 * (1 - oc))
    // under rain clouds the land is dimmer and cooler (a storm darker still)
    const dim = 1 - oc * (0.22 + 0.2 * storm)
    if (oc > 0) {
      terrainUniforms.uSky.value *= dim
      lightCol.lerp(RAIN_LIGHT, oc * 0.6)
    }

    // entity lights (mobs, players, items)
    this.ambient.intensity = 0.42 + 0.38 * d
    this.sunLight.intensity = (0.15 + 0.6 * d) * dim
    this.ambient.intensity *= dim
    // an event's light: its colour on the land and on everything lit, and how bright the day is
    if (ev.tint) {
      lightCol.multiply(ev.tint)
      this.ambient.color.copy(ev.tint)
      this.sunLight.color.copy(ev.tint)
    } else if (this.ambient.color.r !== 1 || this.ambient.color.g !== 1 || this.ambient.color.b !== 1) {
      this.ambient.color.copy(WHITE)
      this.sunLight.color.copy(WHITE)
    }
    // (the daylight only: a night stays as dark as ever, its land still seen)
    if (ev.light !== 1) {
      const lk = 1 + (ev.light - 1) * d
      terrainUniforms.uSky.value *= lk
      this.ambient.intensity *= lk
      this.sunLight.intensity *= lk
    }
    // (always from above: about 0.2 up at the lowest, rounded off there so it never turns sharply)
    const sa = Math.sin(angle)
    this.sunLight.position.set(Math.cos(angle) * 100, Math.sqrt(sa * sa + 0.04) * 100, 30)

    // fog
    if (eye === 'water') {
      this.fog.color.copy(WATER_FOG).multiplyScalar(0.3 + 0.7 * d)
      this.fog.near = 0.5
      this.fog.far = 14
      this.background.copy(this.fog.color)
    } else if (eye === 'lava') {
      this.fog.color.copy(LAVA_FOG)
      this.fog.near = 0.1
      this.fog.far = 2.5
      this.background.copy(this.fog.color)
    } else {
      this.fog.color.copy(this.background)
      this.fog.far = Math.max(24, radius * 16 - 2)
      this.fog.near = this.fog.far * 0.6
      // rain closes the view in a little (a storm more)
      if (oc > 0) {
        this.fog.far *= 1 - oc * (0.1 + 0.12 * storm)
        this.fog.near *= 1 - oc * 0.3
      }
      // an event's haze: its colour, and as thick as it asks (1: about 20 blocks)
      if (ev.fog) this.fog.color.copy(eventFog)
      if (ev.fogDensity > 0) {
        this.fog.far += (Math.min(this.fog.far, EVENT_FOG_FAR) - this.fog.far) * ev.fogDensity
        this.fog.near += (Math.min(this.fog.near, EVENT_FOG_NEAR) - this.fog.near) * ev.fogDensity
      }
    }
    // lightning: the sky lights up for a moment, the open land a little; under rock and down a pit hardly
    // at all. Kept soft: a flash that turned the night to day (land, fog and sky near white, a torch's warm
    // light drowned in blue) read as the world vanishing and coming back, the far land melting into the fog
    const flash = eye !== 'air' ? 0 : wx.flash * (1 - Math.min(1, mood.cave ?? 0))
    if (flash > 0) {
      u.uZenith.value.lerp(FLASH, flash * 0.35)
      u.uHorizon.value.lerp(FLASH, flash * 0.4)
      this.background.lerp(FLASH, flash * 0.35)
      // (the fog hardly: the land stays darker than the sky behind it)
      this.fog.color.lerp(FLASH, flash * 0.1)
      terrainUniforms.uSky.value = Math.min(1, terrainUniforms.uSky.value + flash * 0.22)
      lightCol.lerp(FLASH, flash * 0.25)
      this.ambient.intensity += flash * 0.18
    }
    // the least light: Night Sight lifts it; Darkness closes the fog in
    const amb = terrainUniforms.uAmbient.value as THREE.Color
    amb.setRGB(0, 0, 0)
    if (mood.vision) {
      amb.copy(VISION_AMBIENT)
      this.ambient.intensity = Math.max(this.ambient.intensity, 0.75)
    }
    // under rock: the fog sinks to black and closes in; the far plane follows it (never in front of the fog)
    const cave = eye === 'air' ? (mood.cave ?? 0) : 0
    if (cave > 0.001) {
      this.fog.color.lerp(CAVE_FOG, cave)
      this.background.lerp(CAVE_FOG, cave)
      this.fog.far += (Math.min(this.fog.far, CAVE_FOG_FAR) - this.fog.far) * cave
      this.fog.near += (Math.min(this.fog.near, CAVE_FOG_NEAR) - this.fog.near) * cave
    }
    // (the far plane only comes in once the eye is half way under: a cave mouth still shows the sky)
    const viewFar = OPEN_VIEW_FAR + (CAVE_VIEW_FAR - OPEN_VIEW_FAR) * Math.max(0, cave * 2 - 1)
    if (Math.abs(this.camera.far - viewFar) > 1) {
      this.camera.far = viewFar
      this.camera.updateProjectionMatrix()
    }
    // the dome (300 blocks out) and the sun and moon (320) only while the far plane is past them
    const open = viewFar >= 330
    if (mood.dark) {
      this.fog.color.copy(BLACK)
      this.background.copy(BLACK)
      this.fog.near = 1
      this.fog.far = 9
    }
    // the dome only in open air (under water, in lava and Darkness the flat colour)
    this.dome.visible = eye === 'air' && open && !mood.dark
    if (this.dome.visible) {
      u.uBelow.value.copy(this.fog.color)
      this.dome.position.copy(this.camera.position)
      // the void below: deeper than the top of the sky; the sea of clouds in it (the Clouds option; its
      // second, finer layer above LOW), lit like the clouds above
      u.uDeep.value.copy(u.uZenith.value).multiplyScalar(0.8)
      u.uCam.value.copy(this.camera.position)
      u.uTime.value = cloudTime % 100000
      u.uSea.value = this.cloudsOn ? 1 : 0
      u.uDetail.value = quality.get().seaDetail ? 1 : 0
      const lit = u.uSeaLit.value
      lit.copy(NIGHT_SEA).lerp(WHITE, d)
      if (dusk > 0) lit.lerp(DUSK_SEA, dusk * 0.65 * (1 - oc))
      if (oc > 0) lit.multiplyScalar(1 - oc * (0.3 + 0.3 * storm))
      if (flash > 0) lit.lerp(FLASH, flash * 0.5)
      u.uSeaShade.value.copy(lit).lerp(u.uDeep.value, 0.45)
    }

    // sun, moon, stars follow the camera; the moon and the stars keep their own calm pace (time.ts moonAngle:
    // the short night would make them race across the sky if they turned with the sun)
    const cam = this.camera.position
    const dx = Math.cos(angle)
    const dy = Math.sin(angle)
    const moonTurn = moonAngle(time)
    const my = Math.sin(moonTurn)
    this.sun.position.set(cam.x + dx * 320, cam.y + dy * 320, cam.z)
    this.moon.position.set(cam.x + Math.cos(moonTurn) * 320, cam.y + my * 320, cam.z)
    this.sun.lookAt(cam)
    this.moon.lookAt(cam)
    this.domeUniforms.uSunDir.value.set(dx, dy, 0)
    // a low sun is orange
    this.sunMaterial.color.copy(WHITE)
    // behind rain clouds: sun, moon and stars fade; at the horizon the sun and moon sink into the haze
    // (fading out a little below it) instead of vanishing at once
    const clear = 1 - oc * 0.95
    this.sunMaterial.opacity = clear * smoother((dy + 0.2) / 0.18)
    // (the moon is up a while before sunset and after sunrise: faint by day, bright as the light goes)
    this.moonMaterial.opacity = clear * smoother((my + 0.2) / 0.18) * (1 - 0.85 * d)
    if (dusk > 0) this.sunMaterial.color.lerp(DUSK_SUN, dusk * 0.9)
    this.sun.visible = eye === 'air' && open && dy > -0.2
    this.moon.visible = eye === 'air' && open && my > -0.2
    const starAlpha = (1 - smoother(d / 0.7)) * (1 - oc)
    this.starMaterial.opacity = starAlpha
    this.stars.visible = eye === 'air' && open && starAlpha > 0.02
    this.stars.position.copy(cam)
    this.stars.rotation.set(0, 0, moonTurn)

    // clouds drift east; hidden on LOW and when the options turn them off
    const showClouds = this.cloudsOn && quality.get().name !== 'LOW' && eye === 'air' && open
    this.clouds.visible = showClouds
    if (showClouds) {
      this.cloudMaterial.color.setScalar(0.1 + 0.9 * d)
      // lit pink and orange from below by a low sun
      // (only while the sky is still light: after sunset / before sunrise they stay dark, not glowing
      // pink over a night sky)
      if (dusk > 0) this.cloudMaterial.color.lerp(DUSK_CLOUD, dusk * 0.7 * (1 - oc) * smoother(d * 2.5))
      // rain clouds: grey, a storm's dark
      if (oc > 0) this.cloudMaterial.color.multiplyScalar(1 - oc * (0.35 + 0.3 * storm))
      if (flash > 0) this.cloudMaterial.color.lerp(FLASH, flash * 0.7)
      this.cloudMaterial.opacity = 0.82 + 0.13 * oc
      this.layoutClouds(cloudTime)
      const side = cam.y < CLOUD_Y ? THREE.BackSide : THREE.FrontSide
      if (this.cloudMaterial.side !== side) {
        this.cloudMaterial.side = side
        this.cloudMaterial.needsUpdate = true
      }
    }
  }

  private layoutClouds(time: number) {
    const drift = time * 0.5
    const cam = this.camera.position
    const ocx = Math.floor((cam.x - drift) / CLOUD_CELL)
    const ocz = Math.floor(cam.z / CLOUD_CELL)
    // re-layout when crossing a cell; in between only the drift moves
    if (ocx !== this.cloudCx || ocz !== this.cloudCz) {
      this.cloudCx = ocx
      this.cloudCz = ocz
      let n = 0
      const dummy = this.cloudDummy
      for (let gz = -CLOUD_RANGE; gz <= CLOUD_RANGE; gz++)
        for (let gx = -CLOUD_RANGE; gx <= CLOUD_RANGE; gx++) {
          if (n >= MAX_CLOUDS) break
          const cx = ocx + gx
          const cz = ocz + gz
          if (perlin(cx / 5.3, cz / 5.3, 3.71) < 0.18) continue
          dummy.position.set(cx * CLOUD_CELL + CLOUD_CELL / 2, CLOUD_Y, cz * CLOUD_CELL + CLOUD_CELL / 2)
          dummy.updateMatrix()
          this.clouds.setMatrixAt(n++, dummy.matrix)
        }
      this.clouds.count = n
      this.clouds.instanceMatrix.needsUpdate = true
    }
    this.clouds.position.x = drift
  }
}
