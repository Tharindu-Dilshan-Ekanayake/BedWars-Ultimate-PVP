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
import LobbyBoards from './lobby/boards'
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
import Drips from './world/drips'
import Beams from './beams'
import type { EffectName } from './audio/effects'
import { OPAQUE } from '../../server/src/sim/blocks.ts'
import { ACT_BOW, ACT_EAT, ACT_GUARD, ACT_HURT, ACT_MINE, ACT_SIT, ACT_SNEAK, ACT_SPRINT, DAY_LENGTH, HEIGHT, SEA_LEVEL } from '../../server/src/sim/constants.ts'
import { MIDNIGHT, SUN_SETS, daylight, isDaytime, timeOfDay } from '../../server/src/sim/time.ts'
import GameWorld, { LOCAL_SKY_TIME } from './world'
import { setBlockIconPainter, warmIcons } from './items'
import { quality } from './bloxity/quality'
import { avatarWarmKit, preloadAvatarLoaders, setHeldModels } from './bloxity/avatar'
import { options } from './ui/options/store'

// the UI font: Pixelify Sans (SIL Open Font License 1.1), ~8 KB woff2 for Latin
import '@fontsource/pixelify-sans/400.css'
import './style.css'
import { frameClock, isMobile } from './utils'
import { stepKindOf } from './audio/underfoot'
import { supportBlock } from './control/physics'
import { Color, type BufferGeometry, type Mesh, type Object3D } from 'three'
import { publicWayIn } from './ui/rooms'

// boot timeline (performance marks 'mb:*': read by the load-time test; a handful, once)
performance.mark('mb:main')
// block item icons: drawn from the atlas when first shown (none at boot)
setBlockIconPainter(blockIcon)
// the way into a room starts now, beside the engine's start (network warmJoin: no title page)
warmJoin(publicWayIn())

// content is data (server/src/sim/content): every recipe, drop and item reference must resolve.
// Checked in dev only (and by the server at every start): left out of the production bundle.
if (import.meta.env.DEV) {
  void import('../../server/src/sim/checkContent.ts').then(({ checkContent, contentSummary }) => {
    const problems = checkContent()
    if (problems.length) console.error(`[content] ${problems.length} problem(s):` + ['', ...problems].join(String.fromCharCode(10) + '  '))
    else console.log(`[content] ${contentSummary()}`)
  })
}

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

// no title page (the user, 2026-12-16): nothing is generated or drawn until the room's lobby comes in
await nextTask()

// multiplayer (Colyseus through the Boxity matchmaker)
const network = new Network(scene, camera)
// blocks, carts, items: the room's server keeps the rules, the browser shows them at once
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
// the hotbar's items: their hand models are built ahead in idle moments (no hitch when one is picked)
control.inventory.onChange(() => hand.warm(control.inventory.slots.slice(0, 9).map(s => s?.id)))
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
// each); sparks, hearts, splashes and motes on MEDIUM / HIGH only. Options: Particles All / Fewer / OFF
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
// the lobby's big boards ("BUILD YOUR OWN THING"): one mesh, painted after the first frame
const boards = new LobbyBoards(scene)
control.onBroken = (x, y, z, id) => particles.burst(x, y, z, id)
// a block put down: a little dust puffs out round its foot
control.onPlaced = (x, y, z, id) => particles.settle(x, y, z, id)
// chips fly off the face being dug
control.onDig = (x, y, z, id, nx, ny, nz) => particles.chips(x, y, z, id, nx, ny, nz)
// content phase 12: star beacon beams
const beams = new Beams(scene, terrain)
// Soaked Moss drips now and then (looks only: off with the particles); a drop that lands near plinks
const drips = new Drips(terrain, particles, (x, y, z) => audio.playEffectAt('drip', x, y, z, 7))
world.onHitMob = (x, y, z, crit) => crit && particles.sparks(x, y, z)
// creatures: hearts when in love, their sounds near the player
world.renderer.onHearts = (x, y, z) => particles.hearts(x, y, z)
// a killed mob, after it tipped over: a little white puff (none on LOW)
world.renderer.onPoof = (x, y, z) => particles.motes(x, y, z, '#ececec', 12, false)
// content phase 9: splash potions and fireballs burst (drops of colour, a sound near the player)
world.renderer.onBurst = (x, y, z, color, big, potion) => {
  particles.splash(x, y, z, color, big)
  const p = camera.position
  if ((x - p.x) ** 2 + (y - p.y) ** 2 + (z - p.z) ** 2 < 24 * 24) audio.playEffect(potion ? 'splash' : 'fireball')
}
// machines, moss and puffs: a few motes and a sound near the player
const SPELLS: Record<string, [string, number, boolean, EffectName | null]> = {
  piston: ['#9a9a9a', 0, false, 'piston'],
  click: ['#9a9a9a', 0, false, 'click'],
  launch: ['#9a9a9a', 0, false, 'launch'],
  craft: ['#84b0ec', 6, false, 'craft'],
  fizz: ['#606870', 8, false, 'fizz'],
  blink: ['#b070ff', 10, false, 'blink'],
  brush: ['#d8c890', 6, false, 'brush'],
  // a puff where a player (re)spawns (its sound below: once for the lot)
  poof: ['#d4d4d4', 12, true, null],
  // Thirsty Moss drinking (its drops below); Soaked Moss squeezed into a bucket (a spray, below), drying on heat
  soak: ['#5290ea', 0, false, 'slurp'],
  squeeze: ['#5290ea', 0, false, 'squeeze'],
  steam: ['#e6ecf0', 16, false, 'steam']
}
let poofAt = 0
world.onSpell = (kind, x, y, z) => {
  if (kind === 'poof' && performance.now() - poofAt > 250) {
    poofAt = performance.now()
    audio.playEffect('fizz')
  }
  if (kind === 'soak') particles.drink(x, y, z)
  if (kind === 'squeeze') particles.splash(x, y + 0.2, z, '#5290ea', false)
  const s = SPELLS[kind]
  if (!s) return
  if (s[1]) particles.motes(x, y, z, s[0], s[1], s[2])
  const p = camera.position
  if (s[3] && (x - p.x) ** 2 + (y - p.y) ** 2 + (z - p.z) ** 2 < 24 * 24) audio.playEffect(s[3])
}
/** what the player's eyes do to the sky (no allocation per frame; Build Ground has no realms or tints) */
const skyMood = { cinder: false, vision: false, dark: false, drift: false, cave: 0, tint: new Color(1, 1, 1), tintK: 0 }
// how deep under rock the eye is (sky/index.ts: cave fog, a nearer far plane, no sky): measured 4x a second
// from the height map (the eye 3+ blocks under the land's top over it and round it), eased
let caveTarget = 0
let caveTimer = 0
const CAVE_SAMPLES = [0, 0, 4, 0, -4, 0, 0, 4, 0, -4]
const caveDepth = (x: number, y: number, z: number) => {
  let sum = 0
  for (let k = 0; k < CAVE_SAMPLES.length; k += 2) sum += Math.min(1, Math.max(0, (terrain.world.topY(Math.floor(x + CAVE_SAMPLES[k]), Math.floor(z + CAVE_SAMPLES[k + 1])) - y - 3) / 10))
  return sum / (CAVE_SAMPLES.length / 2)
}
world.renderer.onSound = (type, kind, x, y, z) => audio.playMobSound(type, kind, x, y, z)
/** the ambience follows the place: a cave (no sky above, below sea level), else day or night */
let placeTimer = 0
const updatePlace = () => {
  const x = Math.floor(camera.position.x)
  const y = Math.floor(camera.position.y)
  const z = Math.floor(camera.position.z)
  let open = true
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
// free in between: the local lobby's entering screen waits for them, and entering another world finishes
// what is left at once (ui.warmShaders).
let shadersWarm = false
let warmLeft: Object3D[] | null = null
let warmGeometry: BufferGeometry | null = null
/** what will be drawn: the scene's meshes (the hand's too), the terrain's and the other players' avatars (they come later) */
const warmObjects = () => {
  hand.setWarm(true)
  const list: Object3D[] = []
  scene.traverse(o => {
    if ((o as Mesh).material) list.push(o)
  })
  hand.setWarm(false)
  const terrainKit = warmTerrain()
  warmGeometry = terrainKit[0].geometry
  return list.concat(terrainKit, avatarWarmKit().children)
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
  performance.mark('mb:warm')
  return false
}
/**
 * the shaders a task at a time: under the entering screen (the local lobby waits for them) up to 40 ms of
 * programs a task, back to back; in play one program a task, a frame apart
 */
const warmShadersSoon = () => {
  const step = () => {
    const loading = ui.enterScreen.open
    if (warmStep(loading ? 40 : 0)) setTimeout(step, loading ? 0 : 16)
  }
  step()
}
ui.warmShaders = () => warmStep(Infinity)
// the local lobby opens at boot without the all-at-once compile (a second's stall on a slow phone): its
// entering screen waits for the programs compiled a task at a time (warmShadersSoon) instead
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
network.remotePlayers.onHurt = (x, y, z) => audio.playEffectAt('hurt', x, y, z, 16)
network.onJoined = () => audio.playEffect('bloop')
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
/** the local lobby was on (its midday sky): once the room is in, the sky sweeps to the room's hour */
let skyLocal = false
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
    caveTarget = ui.playing && terrain.isReady(p.x, p.z) ? caveDepth(p.x, p.y, p.z) : 0
  }
  skyMood.cave += (caveTarget - skyMood.cave) * Math.min(1, delta * 1.5)
  if (skyMood.cave < 0.001) skyMood.cave = 0
  // Boxity events: the room's server's values
  eventKnobs.use(!ui.playing ? 'none' : world.online ? 'room' : 'local')
  if (world.local !== skyLocal) {
    if (skyLocal && world.online) shownHour ??= timeOfDay(LOCAL_SKY_TIME)
    skyLocal = world.local
  }
  easeEventHour(world.skyTime, delta, !ui.playing)
  weather.light = 0.3 + 0.7 * sky.daylight
  weather.update(delta, now, world.time, terrain.world, ui.playing && terrain.active, eye === 'air')
  // (the sky's clock: day and night come round on their own; a night slept through moves it apart from the world's time)
  sky.update(world.skyTime, terrain.radius, eye, skyMood, weather.sky, skyEvent)
  world.renderer.entityLight = Math.max(0.2, sky.ambient.intensity + sky.sunLight.intensity)
  halos.update(camera.position, terrainUniforms.uNight.value as number, ui.playing && quality.get().name !== 'LOW', now / 1000)
  boards.update(camera.position.x, camera.position.z, ui.playing && world.ground, terrain.radius, sky.daylight)
  setWaterView(control.eyeInWater)
  ui.setBurning(world.effects.burning)
  ui.update()

  particles.update(delta)
  drips.update(delta, camera.position.x, camera.position.y, camera.position.z, ui.playing && terrain.active)
  beams.update(delta, camera.position.x, camera.position.z)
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
  handState.visible = ui.playing && !control.survival.dead && !screenOpen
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
    (control.using === 'shield' ? ACT_GUARD : 0) |
    (control.sitting ? ACT_SIT : 0) |
    (control.survival.hurtFlash ? ACT_HURT : 0)

  renderer.info.reset()
  // between rooms (no world: under the boot or connect screen) there is nothing to draw
  const idleTitle = !ui.playing && !terrain.active
  // the hand is drawn in the same pass, last (one render call a frame)
  hand.prepare()
  if (!idleTitle) renderer.render(scene, camera)
  if (ui.playing) network.remotePlayers.drawn(renderer.info.render.calls, renderer.info.render.triangles)
  guardTriangles(delta)
  // the world-entering screen: away once the land round the player is drawn (counted in drawn frames)
  ui.enterScreen.update()

  if (!loadingEnded) {
    loadingEnded = true
    performance.mark('mb:frame')
    // the lobby's boards: painted and put on the GPU while the room is joined (under the boot screen)
    setTimeout(() => void boards.paint(renderer), 300)
    // the avatar model loaders (their own chunk): Build Ground joins a room at once, avatars come right after
    preloadAvatarLoaders()
    // the sound system once the menu is up (the browser's audio engine held the menu back about 0.4 s
    // on a slow phone, and it stays silent until the first tap anyway; a tap before this makes it)
    setTimeout(() => audio.start(), 1000)
    // the icons and creature models nobody has shown yet: built in idle moments once the title has settled
    // in the menus (pause) and screens (the inventory); in play only when a frame leaves plenty of idle
    // time on a computer above LOW: one model or a few icons take longer than a frame on a slow phone (with
    // 1500+ items the warming went on for most of a minute of play there, 2026-12-16)
    const mayWarm = (idle?: IdleDeadline) =>
      !ui.playing || ui.menuOpen || ui.anyScreenOpen() || (quality.get().name !== 'LOW' && !!idle && !idle.didTimeout && idle.timeRemaining() >= 10)
    // the creature models: none in Build Ground (sim/session.ts: no creatures come; the local lobby is a
    // Build Ground world from the start), elsewhere in idle moments (a model wanted is built when first seen)
    if (!world.ground) setTimeout(() => world.renderer.warmModels(mayWarm), 600)
    // the shaders, one new program per task from now: the local lobby's entering screen waits for them
    // (the land comes from the worker meanwhile), a room entered later finishes the rest at once
    setTimeout(warmShadersSoon, 0)
    setTimeout(() => warmIcons(mayWarm), 3000)
    // "N playing now" on the title: ask while on the menu, say hello once a minute while in a world
    const onlineEl = document.querySelector<HTMLElement>('#online-count')
    if (onlineEl) {
      startOnlineCount(
        () => ui.playing,
        () => false,
        n => {
          onlineEl.classList.toggle('hidden', !n || n < 1)
          if (n && n >= 1) onlineEl.querySelector('span')!.textContent = `${n} playing now`
        }
      )
    }
    boxity.loadingEnd()
    // the boot screen goes once the room's lobby is in too (ui: no title page)
    ui.firstFrame()
  }
})()
