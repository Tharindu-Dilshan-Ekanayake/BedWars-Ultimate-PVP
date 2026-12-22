// first: the stand-ins older browsers need (before any other module runs)
import './polyfills'
import { boxity } from './bloxity'
import { bootFail, bootStep } from './boot'
import Core from './core'
import Control from './control'
import Player from './player'
import VoxelTerrain from './voxel'
import { blockIcon, paintAtlasIdle } from './voxel/atlas'
import { setWaterView, terrainUniforms, warmTerrain } from './voxel/material'
import LampHalos from './voxel/halos'
import { addHeldLight, beginHeldLights, endHeldLights, heldGlow } from './voxel/heldLight'
import Sky, { NO_SKY_EVENT, setSkyColor, type SkyEvent } from './sky'
import { eventKnobs } from './events'
import { knobNumber, knobString, knobTurned, type EventWeather, type KnobValues } from '../../server/src/sim/knobs.ts'
import Weather from './weather'
import UI from './ui'
import Audio from './audio'
import Network, { warmJoin } from './network'
import { startOnlineCount } from './network/online'
import FirstPersonHand, { type HandState } from './hand'
import BlockParticles from './particles'
import ComicWords, { WORD } from './fx/comic'
import { OPAQUE } from '../../server/src/sim/blocks.ts'
import { ACT_BOW, ACT_EAT, ACT_HURT, ACT_MINE, ACT_SNEAK, ACT_SPRINT, DAY_LENGTH, HEIGHT, SEA_LEVEL } from '../../server/src/sim/constants.ts'
import { MIDNIGHT, SUN_SETS, daylight, isDaytime, timeOfDay } from '../../server/src/sim/time.ts'
import GameWorld from './world'
import { setBlockIconPainter, warmIcons } from './items'
import { SHOP, TEAM_LOOKS } from '../../server/src/sim/bedwars.ts'
import { quality } from './bloxity/quality'
import { avatarWarmKit, preloadAvatarLoaders, setHeldModels } from './bloxity/avatar'
import { options } from './ui/options/store'

// the UI font: Pixelify Sans (SIL Open Font License 1.1), ~8 KB woff2 for Latin
import '@fontsource/pixelify-sans/400.css'
import './style.css'
import { frameClock, isMobile, loadPixelFont } from './utils'
import { stepKindOf } from './audio/underfoot'
import { supportBlock } from './control/physics'
import { Color, WebGLRenderTarget, type BufferGeometry, type Mesh, type Object3D } from 'three'

// boot timeline (performance marks 'mb:*': read by the load-time test; a handful, once)
performance.mark('mb:main')
// block item icons: drawn from the atlas when first shown (none at boot)
setBlockIconPainter(blockIcon)
// the way into a match starts now, beside the engine's start (network warmJoin: no title page)
warmJoin()

/**
 * The platform SDK's script loads beside this one (index.html: async). The engine and the terrain worker
 * start meanwhile. The menu waits for it SDK_MENU_WAIT_MS at most (from the third-party server it can
 * take seconds more on a slow phone); later it is taken in when it comes (boxity.init), and joining a
 * room waits for it (boxity.ready). Failed, blocked or 15 s: the game runs without it.
 */
const SDK_MENU_WAIT_MS = 1500
const sdkLoad = Promise.race([
  (window as unknown as { __sdkLoad?: Promise<boolean> }).__sdkLoad ?? Promise.resolve(false),
  new Promise<boolean>(resolve => setTimeout(() => resolve(false), 15000))
])
// (a script that loaded but made no SDK is the same as none: giveUp after init is a no-op only once it took)
void sdkLoad.then(() => {
  boxity.init()
  boxity.giveUp()
})
const sdkArrived = () => Promise.race([sdkLoad, new Promise<boolean>(resolve => setTimeout(() => resolve(false), SDK_MENU_WAIT_MS))])
bootStep('Starting engine...', 75)
// boot yields to the browser between its big steps: the loading bar moves, and the terrain worker
// (which can only start loading once the page yields) generates the title world while the menu is built
const nextTask = () => new Promise<void>(resolve => setTimeout(resolve, 0))
await nextTask()

let core: Core
try {
  core = new Core()
} catch (e) {
  // no 3D graphics (WebGL blocked or switched off, or a very old device): the boot screen says so and
  // what to try, instead of a blank page (the platform is told the loading is over)
  bootFail('webgl')
  await sdkArrived()
  boxity.init()
  boxity.loadingEnd()
  throw e
}
const camera = core.camera
const scene = core.scene
const renderer = core.renderer
performance.mark('mb:engine')

const player = new Player()
const audio = new Audio(camera)
// the terrain worker: its script downloads and starts while the SDK is still on its way
const terrain = new VoxelTerrain(scene, camera)
// the block pictures: this device's copy from last time, else painted by the terrain worker (off this
// thread) while the room is joined
paintAtlasIdle(terrain.paintAtlas)

// Boxity: init() once, before any other SDK namespace is used
await sdkArrived()
boxity.init()
boxity.loadingStep('Preparing the world...')
bootStep('Preparing the world...', 85)
const sky = new Sky(scene, camera, core.ambient, core.sun)
// rain, snow and thunderstorms (one draw call for all the drops; the same weather for everyone of a world)
const weather = new Weather(scene, camera)
weather.onStrike = distance => audio.thunder(distance)
const control = new Control(scene, camera, player, terrain, audio)

// no title page (the user, 2026-12-16): nothing is generated or drawn until the BedWars room comes in
await nextTask()

// multiplayer (Colyseus through the Boxity matchmaker)
const network = new Network(scene, camera)
// blocks, items, blows: the room's server keeps the rules, the browser shows them at once
const world = new GameWorld(scene, camera, terrain, control, network)

boxity.loadingStep('Preparing menu...')
bootStep('Preparing menu...', 95)
const ui = new UI(terrain, control, network, world, renderer)
performance.mark('mb:ui')

// the first-person hand: the avatar's own arm and the held item, drawn over the world
const hand = new FirstPersonHand(renderer, (x, y, z) => terrain.getBlock(x, y, z), camera)
scene.add(hand.anchor)
// other players hold the same item models as the first-person hand
setHeldModels(id => hand.heldModel(id))
// the hotbar's items: their hand models are built ahead in idle moments (no hitch when one is picked); in a
// BedWars room the sword every match starts with too (it was built in the match's first frame)
control.inventory.onChange(() => hand.warm([...control.inventory.slots.slice(0, 9).map(s => s?.id), world.bedwars ? 'wooden_sword' : null]))
control.onSwing = () => {
  hand.swingOnce()
  // others see the swing (a counter, mod 256)
  network.swings = (network.swings + 1) & 255
}
const handState: HandState = {
  visible: false,
  heldId: null,
  mining: false,
  speed: 0,
  onGround: false,
  eye: camera.position,
  yaw: 0,
  pitch: 0,
  use: '',
  useTime: 0,
  draw: 0,
  offId: null
}
// two render passes a frame (world, hand): the draw call / triangle counters cover both
renderer.info.autoReset = false

// crumbs fall off broken blocks on every preset (HIGH 64, MEDIUM 48, LOW 32: one draw call, 2 triangles
// each); splashes and a placed block's dust on MEDIUM / HIGH only. Options: Particles All / Fewer / OFF
const PARTICLE_SHARE = { all: 1, fewer: 0.4, off: 0 } as const
const particles = new BlockParticles(
  scene,
  (x, y, z) => terrain.getBlock(x, y, z),
  () => {
    const q = quality.get().name
    return Math.round((q === 'LOW' ? 32 : q === 'MEDIUM' ? 48 : 64) * PARTICLE_SHARE[options.get().particles])
  },
  () => {
    const q = quality.get().name
    return Math.round((q === 'LOW' ? 0 : q === 'MEDIUM' ? 8 : 14) * PARTICLE_SHARE[options.get().particles])
  }
)
// lamps glow at night (MEDIUM / HIGH: one draw call, at most 64 halos; none by day)
const halos = new LampHalos(terrain)
scene.add(halos.mesh)
control.onBroken = (x, y, z, id) => particles.burst(x, y, z, id)
// a block put down: a little dust puffs out round its foot
control.onPlaced = (x, y, z, id) => particles.settle(x, y, z, id)
// chips fly off the face being dug
control.onDig = (x, y, z, id, nx, ny, nz) => particles.chips(x, y, z, id, nx, ny, nz)
// comic words where blows land and things go off (a small pool: quality's share; only near the camera)
const comic = new ComicWords(scene, camera)
// a fireball in flight leaves embers (MEDIUM / HIGH)
world.renderer.onEmber = (x, y, z) => particles.ember(x, y, z)
// fireballs, TNT, bridge eggs and splash potions burst (drops of colour, a sound near the player); a
// fireball's fire and smoke, and a KABOOM!
world.renderer.onBurst = (x, y, z, color, big, potion) => {
  particles.splash(x, y, z, color, big)
  if (!potion) {
    particles.fire(x, y, z)
    comic.show(WORD.kaboom, x, y + 0.9, z, big ? 1.35 : 1)
  }
  const p = camera.position
  if ((x - p.x) ** 2 + (y - p.y) ** 2 + (z - p.z) ** 2 < 24 * 24) audio.playEffect(potion ? 'splash' : 'fireball')
}
/** what the player's eyes do to the sky (no allocation per frame) */
const skyMood = { vision: false, dark: false, cave: 0 }
// how deep under rock the eye is (sky/index.ts: cave fog, a nearer far plane, no sky): measured 4x a second
// from the height map (the eye 3+ blocks under the land's top over it and round it), eased
let caveTarget = 0
let caveTimer = 0
const CAVE_SAMPLES = [0, 0, 4, 0, -4, 0, 0, 4, 0, -4]
/**
 * The sky worlds (BedWars' islands, the lobby) have no caves: a roof overhead (the middle island's hall, a
 * bridge, an island over the player) changes nothing. Under the hall the sky went black like a night (the
 * cave's fog and near view) and the place's sounds went quiet (the user, 2026-12-22)
 */
const skyWorld = () => world.bedwars || world.lobby
const caveDepth = (x: number, y: number, z: number) => {
  let sum = 0
  for (let k = 0; k < CAVE_SAMPLES.length; k += 2) sum += Math.min(1, Math.max(0, (terrain.world.topY(Math.floor(x + CAVE_SAMPLES[k]), Math.floor(z + CAVE_SAMPLES[k + 1])) - y - 3) / 10))
  return sum / (CAVE_SAMPLES.length / 2)
}
/** the ambience follows the place: a cave (no sky above, below sea level), else day or night */
let placeTimer = 0
const updatePlace = () => {
  const x = Math.floor(camera.position.x)
  const y = Math.floor(camera.position.y)
  const z = Math.floor(camera.position.z)
  let open = true
  if (!skyWorld())
    for (let k = y + 1; k < HEIGHT; k++)
      if (OPAQUE[terrain.getBlock(x, k, z)]) {
        open = false
        break
      }
  const cave = !open && y < SEA_LEVEL + 2
  audio.setPlace(cave ? 'cave' : !open ? 'none' : isDaytime(world.skyTime) ? 'day' : 'night', daylight(world.skyTime))
  // the rain overhead: muffled under a roof, faint deep in a cave
  const far = cave ? 0.2 : 1
  audio.setWeather(weather.rain * far, weather.snow * far, weather.now.storm * far, !open)
}
/**
 * Every preset keeps under its triangle budget (on screen: LOW 100k, MEDIUM / HIGH 300k): a view
 * that stays heavy for a second (big builds all round) pulls the render distance in by half a chunk,
 * again each second while it stays heavy (the fog follows). So does the busiest way the camera could
 * turn from here (terrain.busiestView, twice a second), before the turn: a room full of builds behind
 * the player never draws past the budget when they look round. It steps back out half a chunk at a time
 * once the larger view would fit well every way round (80 % of the budget, for 4 s), up to the player's
 * own distance. It lets go when anything else changes the distance or the preset.
 */
// a little under the hard budgets (100k / 300k): the guard sees a frame only after it was drawn, and
// a quick turn towards a busy view went 1 % past it for a frame before the trim
const TRI_BUDGET = { LOW: 95_000, MEDIUM: 285_000, HIGH: 285_000 } as const
const TRI_FLOOR = 2
let triHeavy = 0
let triLight = 0
/** the player's distance before the guard pulled in (0: the guard holds nothing) */
let trimmedFrom = 0
let trimmedPreset = ''
/** the distance the guard set */
let guardRadius = 0
/** the busiest turn from where the camera is (terrain.busiestView), looked at twice a second */
let busiest = 0
let busiestTimer = 0
const guardTriangles = (dt: number) => {
  const preset = quality.get()
  if (trimmedFrom && (preset.name !== trimmedPreset || terrain.radius !== guardRadius)) {
    // the preset or the distance changed: the guard lets go (and gives the distance back if it still holds it)
    if (terrain.radius === guardRadius) terrain.setRadius(trimmedFrom)
    trimmedFrom = 0
  }
  if (!ui.playing) return
  const budget = TRI_BUDGET[preset.name]
  const tris = renderer.info.render.triangles
  const r = terrain.radius
  // (after a trim the next look waits half a second: the meshes out of reach are gone by then)
  let turnHeavy = false
  if ((busiestTimer -= dt) <= 0) {
    busiestTimer = 0.5
    const halfFov = Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect)
    busiest = terrain.busiestView(camera.position.x, camera.position.z, halfFov)
    turnHeavy = busiest > budget
  }
  triHeavy = tris > budget * 0.9 ? triHeavy + dt : 0
  // near the budget for a second, past it in any frame, or a turn that would be: trim
  if ((triHeavy > 1 || tris > budget || turnHeavy) && r > TRI_FLOOR) {
    if (!trimmedFrom) {
      trimmedFrom = r
      trimmedPreset = preset.name
    }
    guardRadius = Math.max(TRI_FLOOR, r - 0.5)
    terrain.setRadius(guardRadius)
    triHeavy = 0
    triLight = 0
    return
  }
  if (!trimmedFrom) return
  // what the busiest view would cost half a chunk further out (the area grows with the square)
  const grown = Math.max(tris, busiest) * ((r + 0.5) / r) ** 2
  triLight = grown < budget * 0.8 ? triLight + dt : 0
  if (triLight > 4) {
    guardRadius = Math.min(trimmedFrom, r + 0.5)
    terrain.setRadius(guardRadius)
    if (guardRadius === trimmedFrom) trimmedFrom = 0
    triLight = 0
  }
}

// The shaders, compiled ahead: each new kind of thing's first draw was otherwise a stall in the first
// seconds of play (and the first dive). renderer.compile does them all in one go, and waits there for the
// GPU to link each new program: about 30, a second in one piece on a slow phone (2026-12-16), right while
// the room was being joined. So they go in small tasks from the first frame (warmShadersSoon), the page
// free in between: the boot screen and the entering screen are up meanwhile, and the entering screen
// waits for them (no all-at-once compile when the match room comes in).
let shadersWarm = false
let warmLeft: Object3D[] | null = null
let warmGeometry: BufferGeometry | null = null
/** the fireball's sprite (every blast orb and TNT blast), drawn once while loading (warmFirstDraws) */
let fireKit: Object3D[] = []
/** what will be drawn: the scene's meshes (the hand's too), the terrain's, the other players' avatars (they come later) and the blasts' glow */
const warmObjects = () => {
  hand.setWarm(true)
  const list: Object3D[] = []
  scene.traverse(o => {
    if ((o as Mesh).material) list.push(o)
  })
  hand.setWarm(false)
  const terrainKit = warmTerrain()
  warmGeometry = terrainKit[0].geometry
  fireKit = world.renderer.warmKit()
  return list.concat(terrainKit, avatarWarmKit().children, fireKit, hand.warmKit())
}
/**
 * A linked program is not all of a first draw: the first skinned mesh drawn made its bone texture, and the
 * GPU did its own first-draw work, a late frame (over 50 ms) on a phone when the first other player's
 * avatar was dressed in play (2026-12-17); the first blast uploaded its glow texture. So the avatar kit and
 * the fireball sprite are drawn once here, while loading, into a 1 x 1 target, in the scene (its lights: the
 * programs are the ones play uses). Once per page.
 */
const warmFirstDraws = () => {
  const kit = [...avatarWarmKit().children, ...fireKit]
  const culled = kit.map(o => o.frustumCulled)
  const parents = kit.map(o => o.parent)
  const target = new WebGLRenderTarget(1, 1)
  const before = renderer.getRenderTarget()
  for (const o of kit) {
    o.frustumCulled = false
    scene.add(o)
  }
  try {
    renderer.setRenderTarget(target)
    renderer.render(scene, camera)
  } finally {
    renderer.setRenderTarget(before)
    kit.forEach((o, i) => {
      o.frustumCulled = culled[i]
      const p = parents[i]
      if (p) p.add(o)
      else scene.remove(o)
    })
    target.dispose()
    fireKit = []
  }
}
/**
 * renderer.compile walks the scene twice: its lights (all of them: the program made is the one drawing
 * will use), then every material. For this one call the second walk sees only `o`. (Put back by
 * assignment, never `delete`: a deleted property turns the scene into a slow dictionary object for V8,
 * and the renderer reads the scene every frame.)
 */
const walkAll = scene.traverse
const compileOne = (o: Object3D) => {
  scene.traverse = (visit: (o: Object3D) => void) => visit(o)
  try {
    renderer.compile(scene, camera)
  } finally {
    scene.traverse = walkAll
  }
}
/** compile what is left, a task's worth: new programs until `budget` ms have gone (at least one; Infinity: all). More to do: true */
const warmStep = (budget: number) => {
  if (shadersWarm) return false
  const list = (warmLeft ??= warmObjects())
  const t0 = performance.now()
  let programs = renderer.info.programs?.length ?? 0
  while (list.length) {
    compileOne(list.pop()!)
    const now = renderer.info.programs?.length ?? 0
    if (now === programs) continue
    programs = now
    if (performance.now() - t0 >= budget) break
  }
  if (list.length) return true
  shadersWarm = true
  warmLeft = null
  warmGeometry?.dispose()
  warmFirstDraws()
  performance.mark('mb:warm')
  return false
}
/**
 * the shaders a task at a time: before play (the boot screen, the entering screen, which waits for them)
 * up to 40 ms of programs a task, back to back; in play one program a task, a frame apart
 */
const warmShadersSoon = () => {
  const step = () => {
    const loading = ui.enterScreen.open || !ui.playing
    if (warmStep(loading ? 40 : 0)) setTimeout(step, loading ? 0 : 16)
  }
  step()
}
// no all-at-once compile (a second's stall on a slow phone): the entering screen waits for the programs
// compiled a task at a time (warmShadersSoon) instead
ui.enterScreen.waitFor = () => shadersWarm


// Boxity ad breaks: freeze the simulation and mute; resume afterwards
boxity.onAdBreak.on(active => {
  audio.setMuted(active)
})

// Boxity emote picker: replicate it to other players
boxity.onEmote.on(id => {
  network.localEmote = id
  network.sendEmote(id)
})

// the local look changed in Boxity's customizer: replicate ids
boxity.onAvatar.on(() => network.sendAvatar())
boxity.onProportions.on(() => network.sendAvatar())

// another player hurt (a blow, an arrow, a fall...): their cry from where they are (they flash red: remotePlayers)
network.remotePlayers.onHurt = (x, y, z) => {
  audio.playEffectAt('hurt', x, y, z, 16)
  // and a POW! / BAM! / BONK! over them
  comic.hit(x, y, z)
}
// BedWars' funny moments (the server says where): a poof and a honk, a final kill's confetti, a bed's feathers
ui.onBwFx = (f, x, y, z) => {
  if (f === 'poof') {
    particles.poof(x, y, z)
    comic.show(WORD.poof, x, y + 0.6, z)
    audio.playEffectAt('honk', x, y, z, 24)
  } else if (f === 'final') {
    particles.poof(x, y, z)
    particles.confetti(x, y, z)
    comic.show(WORD.final, x, y + 0.8, z, 1.2)
    audio.playEffectAt('popper', x, y, z, 32)
  } else if (f === 'bed') {
    particles.feathers(x, y, z)
    comic.show(WORD.bed, x, y + 1, z, 1.3)
  }
}
network.onJoined = () => audio.playEffect('bloop')
// BedWars' waiting room: the player comes in falling from the sky (a whee), and lands with a poof and a boing
control.onDropStart = () => audio.playEffect('whee')
control.onSoftLand = (x, y, z) => {
  particles.poof(x, y + 0.1, z)
  audio.playEffect('boing')
}
// another player's footstep, on what they walk on (their position is eased between updates: a little slack)
network.remotePlayers.onStep = (x, y, z) => {
  const kind = stepKindOf(supportBlock(terrain, x, y, z, 0.3))
  if (kind >= 0) audio.playStepAt(kind, x, y, z)
}
// other players are solid to this one: we bump into them (no walking through), no block is put inside them
control.others = network.remotePlayers.solids

// chat bubbles above the sender's head (Boxity draws the chat box; Options: Chat Bubbles)
boxity.onChat.on(m => {
  if (!m.isLocalPlayer && options.get().bubbles) network.remotePlayers.showChat(m)
})

// ------------------------------------------------------------ Boxity events (knobs)
/**
 * What a live Boxity event sets (events/index.ts, server/src/sim/knobs.ts): the look (sky, haze, light,
 * what falls, the hour the sky shows) and the player's rules (the room's server follows its own). Applied when the values change; per frame only
 * the shown hour eases (no allocation: the colours are set, not made). Boxity draws the events' screens.
 */
const skyEvent: SkyEvent = { ...NO_SKY_EVENT, zenith: new Color(), horizon: new Color() }
const eventSkyColor = new Color()
const eventFogColor = new Color()
const eventTint = new Color()
/** where an event holds the sky (time of day, s): the sun on the horizon at dusk, midnight */
const EVENT_HOURS: Record<string, number> = { sunset: SUN_SETS, night: MIDNIGHT }
let eventHour: number | null = null
const applyKnobs = (v: KnobValues) => {
  setSkyColor(skyEvent, knobTurned(v, 'skyColor') ? eventSkyColor.set(knobString(v, 'skyColor')) : null)
  skyEvent.fog = knobTurned(v, 'fogColor') ? eventFogColor.set(knobString(v, 'fogColor')) : null
  skyEvent.tint = knobTurned(v, 'lightTint') ? eventTint.set(knobString(v, 'lightTint')) : null
  skyEvent.fogDensity = knobNumber(v, 'fogDensity')
  skyEvent.light = knobNumber(v, 'lightIntensity')
  eventHour = EVENT_HOURS[knobString(v, 'timeOfDay')] ?? null
  weather.event = knobString(v, 'weather') as EventWeather
  const r = control.rules
  r.moveSpeed = knobNumber(v, 'moveSpeed')
  r.jumpPower = knobNumber(v, 'jumpPower')
  r.gravity = knobNumber(v, 'gravity')
  r.miningSpeed = knobNumber(v, 'miningSpeed')
  r.fallDamage = knobNumber(v, 'fallDamage')
}
eventKnobs.onChange(applyKnobs)
network.onKnobs = m => eventKnobs.fromRoom(m)
/**
 * The hour the sky shows: the world's clock, or the event's hour. A change mid-game sweeps the sky
 * there over a few seconds (fast at first, settling gently); entering a world it is there at once.
 */
let shownHour: number | null = null
const easeEventHour = (realTime: number, delta: number, snap: boolean) => {
  const real = timeOfDay(realTime)
  if (shownHour === null) {
    if (eventHour === null) return (skyEvent.tod = null)
    shownHour = snap ? eventHour : real
  }
  const target = eventHour ?? real
  let diff = (((target - shownHour) % DAY_LENGTH) + DAY_LENGTH) % DAY_LENGTH
  if (diff > DAY_LENGTH / 2) diff -= DAY_LENGTH
  const step = Math.max(30 * delta, Math.abs(diff) * Math.min(1, delta * 0.9))
  if (snap || Math.abs(diff) <= step) shownHour = eventHour === null ? null : target
  else shownHour = (shownHour + Math.sign(diff) * step + DAY_LENGTH) % DAY_LENGTH
  return (skyEvent.tod = shownHour)
}

// the options the world draws (the rest: ui/index.ts)
const applyWorldOptions = () => {
  const o = options.get()
  sky.cloudsOn = o.clouds
  hand.bobbing = o.bobbing
  control.speedFovOn = o.speedFov
  network.remotePlayers.tags.hidden = !o.nameTags
}
applyWorldOptions()
options.onChange(applyWorldOptions)

// mid-game sign-in: rejoin the same room with the new identity
boxity.onUser.on(() => void network.onUserChanged())

// dev-only handle for local tooling (perf readouts, headless tests); stripped from production builds
if (import.meta.env.DEV) {
  ;(window as unknown as { __game: unknown }).__game = { renderer, scene, camera, terrain, control, network, ui, world, sky, weather, quality, hand, boxity, options, eventKnobs }
}

let loadingEnded = false
let lastFrame = performance.now()
/** the time between the screen's refreshes (ms), smoothed from the frames' timestamps */
let refreshMs = 1000 / 60
let lastTick = 0

// animation
;(function animate(frameTime?: number) {
  requestAnimationFrame(animate)

  // paused during ad breaks and while the WebGL context is lost
  if (boxity.adBreak || core.contextLost) return

  // the frame's own timestamp: frames are shown evenly, so moving by it keeps a walk smooth (the
  // moment this code runs varies by a few ms per frame)
  const now = frameTime ?? performance.now()
  const tick = now - lastTick
  lastTick = now
  if (tick > 2 && tick < 50) refreshMs += (tick - refreshMs) * 0.1
  // a phone with a fast screen (120 / 144 Hz): Android draws every refresh, twice the work of 60 Hz, so
  // the phone heats up within minutes and then slows itself down (the lag that comes after a while).
  // There at most every other refresh is drawn: 60 / 72 evenly spaced frames. A frame that took longer
  // than one refresh is never held back; 90 Hz phones and computers draw every refresh.
  if (isMobile && refreshMs < 10 && now - lastFrame < refreshMs * 1.5) return
  const delta = Math.max(0, Math.min(0.1, (now - lastFrame) / 1000))
  lastFrame = now
  frameClock.now = now

  control.update(now)
  terrain.update()
  network.update()
  world.update(delta)
  if (ui.playing) world.effects.tick(delta)
  skyMood.vision = world.effects.level('night_vision') > 0
  skyMood.dark = world.effects.level('darkness') > 0
  const eye = control.eyeInWater ? 'water' : control.eyeInLava ? 'lava' : 'air'
  if ((caveTimer -= delta) <= 0) {
    caveTimer = 0.25
    const p = camera.position
    caveTarget = ui.playing && !skyWorld() && terrain.isReady(p.x, p.z) ? caveDepth(p.x, p.y, p.z) : 0
  }
  skyMood.cave += (caveTarget - skyMood.cave) * Math.min(1, delta * 1.5)
  if (skyMood.cave < 0.001) skyMood.cave = 0
  // Boxity events: the room's server's values
  eventKnobs.use(!ui.playing ? 'none' : world.online ? 'room' : 'local')
  easeEventHour(world.skyTime, delta, !ui.playing)
  weather.light = 0.3 + 0.7 * sky.daylight
  weather.update(delta, now, world.time, terrain.world, ui.playing && terrain.active, eye === 'air')
  // (the sky's clock: day and night come round on their own; a night slept through moves it apart from the world's time)
  sky.update(world.skyTime, terrain.radius, eye, skyMood, weather.sky, skyEvent)
  halos.update(camera.position, terrainUniforms.uNight.value as number, ui.playing && quality.get().name !== 'LOW', now / 1000)
  setWaterView(control.eyeInWater)
  ui.setBurning(world.effects.burning)
  ui.update()

  particles.update(delta)
  comic.update(delta)
  audio.setPlaying(ui.playing && !control.survival.dead)
  if ((placeTimer -= delta) <= 0) {
    placeTimer = 0.5
    updatePlace()
  }

  // lights carried in hands: your own (a little below the eye, where the hand is), then other players'
  beginHeldLights(delta, quality.get().name === 'LOW' ? 1 : 4)
  if (ui.playing && !control.survival.dead) {
    const glow = Math.max(heldGlow(control.inventory.held?.id), heldGlow(control.inventory.offhand?.id))
    if (glow) addHeldLight(camera.position.x, camera.position.y - 0.45, camera.position.z, glow)
  }
  if (ui.playing) network.remotePlayers.addHeldLights()
  endHeldLights()

  const b = control.body
  const screenOpen = ui.anyScreenOpen()
  // (no hand while watching a match: the spectator is unseen, by themselves too)
  handState.visible = ui.playing && !control.survival.dead && !screenOpen && !ui.menuView && !world.bwWatching
  handState.heldId = control.inventory.held?.id ?? null
  handState.mining = control.mining
  handState.speed = Math.hypot(b.vx, b.vz)
  handState.onGround = b.onGround
  handState.yaw = camera.rotation.y
  handState.pitch = camera.rotation.x
  handState.use = control.using
  handState.useTime = control.useTime
  handState.draw = control.bowDraw
  handState.offId = control.inventory.offhand?.id ?? null
  hand.update(delta, handState)
  // what others see this player doing (sent with the position)
  network.act =
    (control.keys.sneak ? ACT_SNEAK : 0) |
    (control.sprinting ? ACT_SPRINT : 0) |
    (control.mining ? ACT_MINE : 0) |
    (control.using === 'eat' ? ACT_EAT : 0) |
    (control.using === 'bow' ? ACT_BOW : 0) |
    (control.survival.hurtFlash ? ACT_HURT : 0)

  renderer.info.reset()
  // between rooms (no world: under the boot or connect screen) there is nothing to draw
  const idleTitle = !ui.playing && !terrain.active
  // the hand is drawn in the same pass, last (one render call a frame)
  hand.prepare()
  if (!idleTitle) renderer.render(scene, camera)
  guardTriangles(delta)
  // the world-entering screen: away once the land round the player is drawn (counted in drawn frames)
  ui.enterScreen.update()

  if (!loadingEnded) {
    loadingEnded = true
    performance.mark('mb:frame')
    // the avatar model loaders (their own chunk): the game joins a match at once, avatars come right after
    preloadAvatarLoaders()
    // the pixel font asked for once, here: the canvases drawing text (name tags, boards) wait on it, never asking in play
    void loadPixelFont()
    // the sound system once the menu is up (the browser's audio engine held the menu back about 0.4 s
    // on a slow phone, and it stays silent until the first tap anyway; a tap before this makes it)
    setTimeout(() => audio.start(), 1000)
    // the shop's icons: built in idle moments, in the menus (pause) and screens (the inventory); in play only when a frame leaves plenty of idle time on a computer above LOW: a few icons
    // take longer than a frame on a slow phone
    const mayWarm = (idle?: IdleDeadline) =>
      !ui.playing || ui.menuOpen || ui.anyScreenOpen() || (quality.get().name !== 'LOW' && !!idle && !idle.didTimeout && idle.timeRemaining() >= 10)
    // the shaders, a task at a time from now: the entering screen waits for them (the land comes from
    // the worker meanwhile)
    setTimeout(warmShadersSoon, 0)
    setTimeout(() => warmIcons([...new Set(SHOP.flatMap(s => TEAM_LOOKS.map(t => s.item.replace('{c}', t.dye))))], mayWarm), 3000)
    // "N playing now" in the pause menu: asked while it is open (or no match is on)
    const onlineEl = document.querySelector<HTMLElement>('#online-count')
    if (onlineEl) {
      startOnlineCount(
        () => ui.playing && !ui.menuOpen,
        n => {
          onlineEl.classList.toggle('hidden', !n || n < 1)
          if (n && n >= 1) onlineEl.querySelector('span')!.textContent = `${n} playing now`
        }
      )
    }
    boxity.loadingEnd()
    // the boot screen goes once the match room is in too (ui: no title page)
    ui.firstFrame()
  }
})()
