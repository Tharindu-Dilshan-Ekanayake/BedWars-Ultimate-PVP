/**
 * Rain, snow and thunderstorms in the browser (the weather itself: server/src/sim/weather.ts, the same
 * for everyone of a world, from its seed and clock).
 *
 * Cheap on every preset:
 *  - all the drops (or flakes) are ONE draw call. They are made once; each frame only a few uniforms
 *    change: the drops fall, drift, wrap round the player and stop at roofs and the ground in the vertex
 *    shader (no per-drop work on the CPU, nothing allocated). LOW 900 drops, MEDIUM 2200, HIGH 3600
 *    (2 triangles each); light showers draw fewer.
 *  - roofs: a small height picture (64 x 64 columns round the player, 16 KB) refreshed 8 rows a
 *    frame while it rains, from the terrain's own height cache: no rain indoors or under trees.
 *  - lightning: a jagged ribbon (one more draw call for a third of a second), a flash of the sky and
 *    the land, then thunder (main.ts: the audio).
 */
import * as THREE from 'three'
import { weatherAt, precipAt, strikeBetween, strikeRoll, type Weather as WeatherNow, type Precip } from '../../../server/src/sim/weather.ts'
import { HEIGHT } from '../../../server/src/sim/constants.ts'
import { GEN_GROUND } from '../../../server/src/sim/gens.ts'
import { GROUND_LOOK_SEED } from '../../../server/src/sim/ground.ts'
import { quality, type Quality } from '../bloxity/quality'
import type { EventWeather } from '../../../server/src/sim/knobs.ts'

/** drops (or flakes) and the box round the player they fall in (blocks across, high), per preset */
const LOOK: Record<Quality, { drops: number; box: number; height: number }> = {
  LOW: { drops: 900, box: 22, height: 16 },
  MEDIUM: { drops: 2200, box: 30, height: 22 },
  HIGH: { drops: 3600, box: 36, height: 26 }
}
const MAX_DROPS = LOOK.HIGH.drops
/** the height picture: columns across (the player in the middle), rows refreshed per frame */
const TOPS = 64
const TOPS_ROWS = 8
/** the shader's clock wraps after this many seconds (every drop's fall then lines up: no jump) */
const LOOP = 100

const vertex = /* glsl */ `
uniform vec3 uCam;
uniform float uTime;
uniform float uBox;
uniform float uHeight;
uniform float uSnow;
uniform float uRise;
uniform float uSize;
uniform vec2 uDrift;
uniform vec2 uWind;
uniform sampler2D uTops;
uniform vec2 uTopsOrigin;
// position: the drop's column (x, z) and height (0..1); aCorner: the quad's corner (x, y) and the drop's own random number
attribute vec3 aCorner;
varying vec2 vUv;
varying float vFade;
varying float vR;
const float LOOP = ${LOOP.toFixed(1)};
void main() {
  float r = aCorner.z;
  // falling speed: rain 16..24 blocks a second, snow about 2 (whole steps of uHeight per LOOP: the
  // wrap of the clock lines up)
  float raw = mix(16.0 + 8.0 * r, 1.4 + 1.0 * r, uSnow);
  float speed = max(1.0, floor(raw * LOOP / uHeight)) * uHeight / LOOP;
  // snow sways (whole turns per LOOP too)
  float w1 = 6.2831853 * (14.0 + floor(r * 6.0)) / LOOP;
  vec2 sway = uSnow * vec2(sin(uTime * w1 + r * 40.0), cos(uTime * w1 * 0.8 + r * 31.0)) * 0.45;
  // each drop's column is fixed in the world (the wind carries them all): wrapped round the player
  vec2 xz = position.xy * uBox + uDrift + sway;
  xz = uCam.xz + mod(xz - uCam.xz + uBox * 0.5, uBox) - uBox * 0.5;
  float lo = uCam.y - uHeight * 0.5;
  // (embers rise instead of falling: uRise 1)
  float y = lo + mod(position.z * uHeight - uTime * speed * (1.0 - 2.0 * uRise) - lo, uHeight);
  vR = r;
  // the highest block of its column (roofs, leaves, the ground): nothing falls below it
  float top = texture2D(uTops, (floor(xz) - uTopsOrigin + 0.5) / ${TOPS.toFixed(1)}).r * 255.0;
  vec3 base = vec3(xz.x, y, xz.y);
  float dist = length(base - cameraPosition);
  // fade near the eye, at the box's edges and the top and bottom of the fall (where drops wrap)
  float hdist = length(xz - uCam.xz);
  // (a streak right by the eye would cross the whole screen: they start a few blocks out)
  vFade = smoothstep(mix(1.5, 0.8, uSnow), mix(4.0, 2.2, uSnow), dist) * (1.0 - smoothstep(uBox * 0.3, uBox * 0.5, hdist))
    * smoothstep(0.0, 0.15, (y - lo) / uHeight) * (1.0 - smoothstep(0.8, 1.0, (y - lo) / uHeight));
  if (y < top || vFade <= 0.0) {
    gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
    vUv = vec2(0.0);
    vR = 0.0;
    return;
  }
  // rain: a thin streak along its fall, turned to face the eye; snow: a small square facing the eye
  vec3 fall = normalize(vec3(uWind.x, -speed, uWind.y));
  // (this order keeps the quad's front towards the eye: back faces are not drawn)
  vec3 across = normalize(cross(normalize(cameraPosition - base), fall));
  vec3 rainPos = base + across * aCorner.x * 0.045 - fall * aCorner.y * (0.5 + 0.4 * r);
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  float size = (0.11 + 0.09 * r) * uSize;
  vec3 snowPos = base + (right * aCorner.x + up * (aCorner.y - 0.5)) * size;
  vUv = aCorner.xy;
  gl_Position = projectionMatrix * viewMatrix * vec4(mix(rainPos, snowPos, uSnow), 1.0);
}`

const fragment = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uColor1;
uniform vec3 uColor2;
uniform vec3 uColor3;
uniform float uAlpha;
uniform float uSnow;
uniform float uSquare;
varying vec2 vUv;
varying float vFade;
varying float vR;
void main() {
  // rain: brightest at its head, fading up the streak; snow: a soft round flake (leaves, confetti: a square)
  float streak = mix(1.0, 0.1, vUv.y) * (1.0 - abs(vUv.x) * 1.6);
  vec2 q = vec2(vUv.x, vUv.y - 0.5) * 2.0;
  float flake = mix(1.0 - smoothstep(0.3, 1.0, length(q)), 1.0 - step(0.78, max(abs(q.x), abs(q.y))), uSquare);
  float a = mix(streak, flake, uSnow) * uAlpha * vFade;
  if (a < 0.01) discard;
  // each flake one of four colours (all four the same for rain, snow and an island's flakes)
  float pick = floor(vR * 4.0);
  vec3 col = pick < 1.0 ? uColor : pick < 2.0 ? uColor1 : pick < 3.0 ? uColor2 : uColor3;
  gl_FragColor = vec4(col, a);
}`

const RAIN_COLOR = new THREE.Color(0.62, 0.7, 0.84)
const SNOW_COLOR = new THREE.Color(1, 1, 1)
const BOLT_SEGMENTS = 18

/**
 * Boxity events (knobs `weather`): what falls everywhere under the open sky while the event runs, over
 * the world's own weather (rain: the world's rain wherever it can rain, without the storms). Flakes in
 * four colours, one draw call as ever. amount: share of the preset's drops; size: flake size; square:
 * square flakes; rise: drifting up (embers); glow: lit at night too.
 */
type FlakeLook = { colors: [number, number, number, number]; amount: number; size: number; square: boolean; rise: boolean; glow: boolean }
const EVENT_FLAKES: Partial<Record<EventWeather, FlakeLook>> = {
  snow: { colors: [0xffffff, 0xf4f8ff, 0xffffff, 0xeaf2ff], amount: 1, size: 1, square: false, rise: false, glow: false },
  leaves: { colors: [0xc8452c, 0xe07a23, 0xe8b23a, 0x9c5a2a], amount: 0.45, size: 1.15, square: true, rise: false, glow: false },
  confetti: { colors: [0xff4d6d, 0xffd23f, 0x3bceac, 0x4d8bff], amount: 0.6, size: 0.95, square: true, rise: false, glow: false },
  petals: { colors: [0xffb7d0, 0xffd6e5, 0xffffff, 0xf49ac1], amount: 0.45, size: 1.15, square: false, rise: false, glow: false },
  embers: { colors: [0xff8a26, 0xffb347, 0xff5a1f, 0xffd27a], amount: 0.4, size: 0.75, square: false, rise: true, glow: true }
}
/** an event's rain: at least this much wherever rain can fall */
const EVENT_RAIN = 0.75
const flakeColors = [new THREE.Color(), new THREE.Color(), new THREE.Color(), new THREE.Color()]

/** what the sky needs (sky/index.ts) */
export type SkyWeather = { overcast: number; storm: number; flash: number }

/** the terrain's world (heights of columns, the seed) */
type TopsWorld = { topY(x: number, z: number): number; seed: number; genVersion: number }

export default class Weather {
  constructor(scene: THREE.Scene, camera: THREE.Camera) {
    this.camera = camera
    // the drops: 4 corners each, a random column, height and speed
    const n = MAX_DROPS
    // (everything is in attributes the shader uses: some drivers draw nothing when attribute 0, the
    // position, is left unused)
    const drop = new Float32Array(n * 12)
    const corner = new Float32Array(n * 12)
    const index = new Uint16Array(n * 6)
    let s = 4242
    const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647
    for (let i = 0; i < n; i++) {
      const x = rnd()
      const z = rnd()
      const h = rnd()
      const r = rnd()
      for (let c = 0; c < 4; c++) {
        const v = (i * 4 + c) * 3
        drop[v] = x
        drop[v + 1] = z
        drop[v + 2] = h
        corner[v] = c & 1 ? 0.5 : -0.5
        corner[v + 1] = c & 2 ? 1 : 0
        corner[v + 2] = r
      }
      index.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 2, i * 4 + 1, i * 4 + 3], i * 6)
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(drop, 3))
    g.setAttribute('aCorner', new THREE.BufferAttribute(corner, 3))
    g.setIndex(new THREE.BufferAttribute(index, 1))
    g.setDrawRange(0, 0)
    // RGBA (the height in red): the one format every WebGL takes for a texture read in a vertex shader
    this.topsData = new Uint8Array(TOPS * TOPS * 4)
    this.topsBack = new Uint8Array(TOPS * TOPS * 4)
    this.tops = new THREE.DataTexture(this.topsData, TOPS, TOPS, THREE.RGBAFormat, THREE.UnsignedByteType)
    this.tops.magFilter = THREE.NearestFilter
    this.tops.minFilter = THREE.NearestFilter
    this.tops.generateMipmaps = false
    this.tops.needsUpdate = true
    this.uniforms = {
      uCam: { value: new THREE.Vector3() },
      uTime: { value: 0 },
      uBox: { value: LOOK.LOW.box },
      uHeight: { value: LOOK.LOW.height },
      uSnow: { value: 0 },
      uRise: { value: 0 },
      uSize: { value: 1 },
      uSquare: { value: 0 },
      uDrift: { value: new THREE.Vector2() },
      uWind: { value: new THREE.Vector2() },
      uTops: { value: this.tops },
      uTopsOrigin: { value: new THREE.Vector2() },
      uColor: { value: new THREE.Color().copy(RAIN_COLOR) },
      uColor1: { value: new THREE.Color().copy(RAIN_COLOR) },
      uColor2: { value: new THREE.Color().copy(RAIN_COLOR) },
      uColor3: { value: new THREE.Color().copy(RAIN_COLOR) },
      uAlpha: { value: 0.5 }
    }
    const mat = new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: vertex, fragmentShader: fragment, transparent: true, depthWrite: false, fog: false })
    this.drops = new THREE.Mesh(g, mat)
    this.drops.frustumCulled = false
    this.drops.renderOrder = 20
    this.drops.visible = false
    scene.add(this.drops)

    // the lightning bolt: a ribbon of BOLT_SEGMENTS pieces (laid out on each strike, into the same array)
    const bg = new THREE.BufferGeometry()
    this.boltPos = new Float32Array((BOLT_SEGMENTS + 1) * 2 * 3)
    bg.setAttribute('position', new THREE.BufferAttribute(this.boltPos, 3))
    const bi: number[] = []
    for (let i = 0; i < BOLT_SEGMENTS; i++) bi.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3)
    bg.setIndex(bi)
    this.boltMat = new THREE.MeshBasicMaterial({ color: 0xe8ecff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide })
    this.bolt = new THREE.Mesh(bg, this.boltMat)
    this.bolt.frustumCulled = false
    this.bolt.renderOrder = 21
    this.bolt.visible = false
    scene.add(this.bolt)
  }

  camera: THREE.Camera
  drops: THREE.Mesh
  bolt: THREE.Mesh
  private boltMat: THREE.MeshBasicMaterial
  private boltPos: Float32Array
  private uniforms: {
    uCam: { value: THREE.Vector3 }
    uTime: { value: number }
    uBox: { value: number }
    uHeight: { value: number }
    uSnow: { value: number }
    uRise: { value: number }
    uSize: { value: number }
    uSquare: { value: number }
    uDrift: { value: THREE.Vector2 }
    uWind: { value: THREE.Vector2 }
    uTops: { value: THREE.DataTexture }
    uTopsOrigin: { value: THREE.Vector2 }
    uColor: { value: THREE.Color }
    uColor1: { value: THREE.Color }
    uColor2: { value: THREE.Color }
    uColor3: { value: THREE.Color }
    uAlpha: { value: number }
  }
  private tops: THREE.DataTexture
  /** the picture the shader reads, and the one being filled (copied over when complete) */
  private topsData: Uint8Array<ArrayBuffer>
  private topsBack: Uint8Array
  private topsRow = 0
  private topsX = 0
  private topsZ = 0
  /** the world's weather now */
  readonly now: WeatherNow = { rain: 0, storm: 0 }
  private scratch: WeatherNow = { rain: 0, storm: 0 }
  /** what falls where the player is (checked twice a second) */
  precip: Precip = 'rain'
  private precipTimer = 0
  /** what is shown here: rain and snow 0..1 (they ease in and out as the player walks into a desert or onto snow) */
  rain = 0
  snow = 0
  /**
   * One Block (main.ts sets it near the island): its phase's flakes drifting down whatever the weather
   * (snow, petals, ash, spores: their colour, 0..1), and a dry phase (no rain)
   */
  readonly isle = { color: new THREE.Color(1, 1, 1), amount: 0, dry: false }
  /** the island's flakes shown now (eased like the rest) */
  flakes = 0
  /** for the sky */
  readonly sky: SkyWeather = { overcast: 0, storm: 0, flash: 0 }
  private lastTime = NaN
  private strikeAge = 99
  /** the last strike's flash strength (a far one is fainter) */
  private flashK = 1
  /** a strike: how far (blocks); main.ts plays the thunder */
  onStrike: ((distance: number) => void) | null = null
  /** tests and screenshots: a fixed weather instead of the world's (dev tooling) */
  force: { rain: number; storm: number; precip?: Precip } | null = null
  /** Boxity events: what an event lets fall (main.ts sets it; 'none': the world's own weather) */
  event: EventWeather = 'none'
  /** the event's flakes shown now (eased in and out like the rest) */
  private eventFlakes = 0
  /** the last event flakes (kept while they ease out) */
  private eventLook: FlakeLook | null = null

  /**
   * Every frame. `active`: in a world under an open sky realm (not on the title, the Cinderlands or the
   * Drift); `eyeInAir`: not under water or in lava (no drops then).
   */
  update(dt: number, frameMs: number, time: number, world: TopsWorld, active: boolean, eyeInAir: boolean) {
    const now = this.now
    if (!active) {
      now.rain = now.storm = 0
      this.rain = this.snow = this.flakes = this.eventFlakes = 0
      this.sky.overcast = this.sky.storm = this.sky.flash = 0
      this.drops.visible = this.bolt.visible = false
      this.lastTime = NaN
      return
    }
    const cam = this.camera.position
    if (this.force) {
      now.rain = this.force.rain
      now.storm = this.force.storm
    } else weatherAt(world.seed, time, now)
    if ((this.precipTimer -= dt) <= 0) {
      this.precipTimer = 0.5
      // (Build Ground: rain or snow by its one climate, the one its grass is coloured by: voxel/worker.ts)
      this.precip = this.force?.precip ?? precipAt(world.genVersion === GEN_GROUND ? GROUND_LOOK_SEED : world.seed, cam.x, cam.y, cam.z, world.genVersion)
    }
    // an event's rain: rain everywhere it can (snow on snowy ground), never a storm of its own
    const ev = this.force ? 'none' : this.event
    if (ev === 'rain') now.rain = Math.max(now.rain, EVENT_RAIN)
    const evLook = EVENT_FLAKES[ev] ?? null
    if (evLook) this.eventLook = evLook
    // ease towards what falls here (about 3 s)
    const k = Math.min(1, dt * 0.7)
    const dry = this.isle.dry
    const wet = this.precip === 'rain' || (ev === 'rain' && this.precip === 'none')
    this.rain += ((wet && !dry ? now.rain : 0) - this.rain) * k
    this.snow += ((this.precip === 'snow' && !dry ? now.rain : 0) - this.snow) * k
    this.flakes += (this.isle.amount - this.flakes) * k
    this.eventFlakes += ((evLook ? evLook.amount : 0) - this.eventFlakes) * k
    if (this.rain < 0.002) this.rain = 0
    if (this.snow < 0.002) this.snow = 0
    if (this.flakes < 0.002) this.flakes = 0
    if (this.eventFlakes < 0.002) this.eventFlakes = 0
    // the sky: grey wherever it rains in the world (lighter over dry land)
    this.sky.overcast = now.rain * (this.precip === 'none' || dry ? 0.55 : 1)
    this.sky.storm = now.storm

    // lightning
    if (!this.force && Number.isFinite(this.lastTime)) {
      const at = strikeBetween(world.seed, this.lastTime, time, this.scratch)
      if (at >= 0) this.strike(world, at)
    } else if (this.force && this.force.storm > 0.6 && Math.random() < dt / 6) this.strike(world, time + Math.random())
    this.lastTime = time
    this.strikeAge += dt
    const t = this.strikeAge
    // the flash: one soft pulse (up in 50 ms, gone in about half a second), fainter for a far strike. It
    // used to flicker bright, dim, bright: at night that read as the world vanishing and coming back
    const pulse = t < 0.05 ? t / 0.05 : t < 0.7 ? Math.exp(-(t - 0.05) * 6.5) : 0
    this.sky.flash = pulse * this.flashK
    this.bolt.visible = t < 0.34
    if (this.bolt.visible) this.boltMat.opacity = Math.max(pulse, 0.15)

    // the drops (an event's flakes over everything else: one kind of drop is drawn at a time)
    const evOn = this.eventFlakes > 0 && !!this.eventLook
    const amount = evOn ? this.eventFlakes : Math.max(this.rain, this.snow, this.flakes)
    this.drops.visible = eyeInAir && amount > 0.01
    if (!this.drops.visible) return
    const look = LOOK[quality.get().name]
    const u = this.uniforms
    const fl = evOn ? this.eventLook! : null
    const flaky = !!fl || (this.flakes > this.snow && this.flakes > this.rain)
    const snowy = flaky || this.snow > this.rain
    u.uSnow.value = snowy ? 1 : 0
    u.uRise.value = fl?.rise ? 1 : 0
    u.uSize.value = fl ? fl.size : 1
    u.uSquare.value = fl?.square ? 1 : 0
    u.uBox.value = look.box
    u.uHeight.value = look.height
    u.uTime.value = (frameMs / 1000) % LOOP
    u.uCam.value.copy(cam)
    // the wind: a breeze in rain, gusty in a storm, a drift for snow (kept small: the numbers stay exact)
    const wind = snowy ? 0.6 : 1 + 3.5 * now.storm
    u.uWind.value.set(wind, wind * 0.35)
    u.uDrift.value.set((u.uDrift.value.x + wind * dt) % look.box, (u.uDrift.value.y + wind * 0.35 * dt) % look.box)
    // lit by the day (main.ts gives the sky's daylight through `light`; embers glow at night too)
    const lit = fl?.glow ? 1 : this.light + this.sky.flash * 0.6
    if (fl) for (let i = 0; i < 4; i++) flakeColors[i].setHex(fl.colors[i]).multiplyScalar(lit)
    else for (let i = 0; i < 4; i++) flakeColors[i].copy(flaky ? this.isle.color : snowy ? SNOW_COLOR : RAIN_COLOR).multiplyScalar(lit)
    u.uColor.value.copy(flakeColors[0])
    u.uColor1.value.copy(flakeColors[1])
    u.uColor2.value.copy(flakeColors[2])
    u.uColor3.value.copy(flakeColors[3])
    u.uAlpha.value = snowy ? 0.9 : 0.55
    ;(this.drops.geometry as THREE.BufferGeometry).setDrawRange(0, Math.round(look.drops * Math.min(1, amount * 1.1)) * 6)
    this.refreshTops(world)
  }

  /** how lit the drops are (the sky's daylight, set by main.ts each frame) */
  light = 1

  /** a few rows of the height picture round the player; the finished picture replaces the shown one */
  private refreshTops(world: TopsWorld) {
    const cam = this.camera.position
    if (this.topsRow === 0) {
      this.topsX = Math.floor(cam.x) - TOPS / 2
      this.topsZ = Math.floor(cam.z) - TOPS / 2
    }
    const back = this.topsBack
    const end = Math.min(TOPS, this.topsRow + TOPS_ROWS)
    for (let r = this.topsRow; r < end; r++) {
      const z = this.topsZ + r
      for (let c = 0; c < TOPS; c++) {
        // the cell above the highest block (unloaded columns: 0, rain to the bottom of the box)
        const top = world.topY(this.topsX + c, z)
        back[(r * TOPS + c) * 4] = top < 0 ? 0 : Math.min(255, top + 1)
      }
    }
    this.topsRow = end
    if (end < TOPS) return
    this.topsRow = 0
    this.topsData.set(back)
    this.tops.needsUpdate = true
    this.uniforms.uTopsOrigin.value.set(this.topsX, this.topsZ)
  }

  /** lightning somewhere round the player (the same place for everyone near: from the strike's numbers) */
  private strike(world: TopsWorld, at: number) {
    const cam = this.camera.position
    const roll = (k: number) => (this.force ? Math.random() : strikeRoll(world.seed, at, k))
    const angle = roll(0) * Math.PI * 2
    const dist = 30 + roll(1) * 80
    const gx = cam.x + Math.cos(angle) * dist
    const gz = cam.z + Math.sin(angle) * dist
    const top = world.topY(Math.floor(gx), Math.floor(gz))
    const ground = top >= 0 ? top + 1 : Math.max(0, cam.y - 6)
    const sky = Math.min(HEIGHT + 60, Math.max(ground + 50, cam.y + 70))
    // a jagged line down, as a ribbon turned to the eye
    const p = this.boltPos
    let x = gx + (roll(2) - 0.5) * 12
    let z = gz + (roll(3) - 0.5) * 12
    const dx = cam.x - gx
    const dz = cam.z - gz
    const len = Math.hypot(dx, dz) || 1
    // across the line of sight (horizontal)
    const ax = -dz / len
    const az = dx / len
    for (let i = 0; i <= BOLT_SEGMENTS; i++) {
      const tt = i / BOLT_SEGMENTS
      const y = sky + (ground - sky) * tt
      if (i > 0) {
        x += (roll(10 + i) - 0.5) * 5 + (gx - x) * 0.25
        z += (roll(40 + i) - 0.5) * 5 + (gz - z) * 0.25
      }
      if (i === BOLT_SEGMENTS) {
        x = gx
        z = gz
      }
      const w = 0.45 + 0.5 * (1 - tt)
      const o = i * 6
      p[o] = x - ax * w
      p[o + 1] = y
      p[o + 2] = z - az * w
      p[o + 3] = x + ax * w
      p[o + 4] = y
      p[o + 5] = z + az * w
    }
    const g = this.bolt.geometry as THREE.BufferGeometry
    g.attributes.position.needsUpdate = true
    this.strikeAge = 0
    // 30 blocks off: the full flash; 110: under half
    this.flashK = 1 - 0.55 * Math.min(1, Math.max(0, (dist - 30) / 80))
    this.onStrike?.(dist)
  }
}
