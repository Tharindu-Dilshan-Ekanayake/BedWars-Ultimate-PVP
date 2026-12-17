/**
 * Quality presets. LOW / MEDIUM / HIGH, auto-detected on start (phones, few cores, little memory or a
 * weak graphics chip -> LOW; a mid integrated chip -> MEDIUM), driven by Boxity's graphics_quality
 * setting afterwards, and kept smooth while playing:
 *  - the render resolution follows the frame rate first (a weak GPU is the usual low-end PC limit):
 *    under 50 fps it steps down (to 60 % on a LOW PC, 75 % elsewhere), with room to spare it comes back;
 *  - under 45 fps for 3 s the preset drops a step (under 30 fps: straight to LOW);
 *  - LOW at its lowest resolution and still slow: the view distance shortens;
 *  - an auto-detected preset climbs a step when there is plenty of room (never back to one it left).
 *
 * Every visual feature asks this store before rendering.
 */
import { isMobile } from '../utils'
import { ROOM_SEATS } from '../../../server/src/sim/ground.ts'

export type Quality = 'LOW' | 'MEDIUM' | 'HIGH'

export type QualityPreset = {
  name: Quality
  /** device pixel ratio cap */
  dpr: number
  /**
   * terrain render distance in 16-block chunks: the default of the Options' distance for this preset
   * (LOW 4, MEDIUM 6, HIGH 8; each one the player can change, up to `maxDistance`)
   */
  renderDistance: number
  /** LOW's short view (a slow phone, or a slow PC at its lowest resolution): 3 chunks whatever the Options say */
  short?: boolean
  /**
   * the longest render distance the Options may choose (its triangle budget; worst of 8 views on a
   * hilly world): LOW 5 (phone, 91k of 100k), MEDIUM 8 (195k of 300k), HIGH 8 (far meshes from 6)
   */
  maxDistance: number
  /**
   * chunks this far away get far meshes (LOD): flat light, faces merged, no plants. LOW 3 / MEDIUM 4
   * let both see 5 chunks: a hilly view on LOW was 114k triangles at 5 chunks, 91k with far meshes.
   * HIGH 6: none at its own 5 chunks; at 8 (Options) a view was 307k triangles without them
   */
  lodChunks: number
  /**
   * how far past the render distance chunks still get a mesh (in chunks). LOW: 0.15 - the outer
   * ring lies inside the fog anyway and was a quarter of all terrain triangles on a phone
   */
  meshMargin: number
  /**
   * how many nearby players get a fully dressed Boxity avatar (rest: boxes). Each avatar shares one
   * skeleton between its body parts (6 used to upload their bones every frame). Build Ground seats 8: LOW
   * and MEDIUM dress all the others too ("everyone with their real avatar, even on low graphics",
   * 2026-12-16; never boxes, the user again, 2026-12-16), the far ones posed every 4th frame
   * (remotePlayers.ts ANIMATE_FAR); a phone that cannot keep up poses them all every 4th frame for a
   * while (avatarsSlow)
   */
  dressedAvatars: number
  /** grass, flowers, saplings and crops are drawn this far (blocks): see-through plants cost a weak GPU most */
  plantDistance: number
  /**
   * short grass drawn at all. It is most of the plants (thousands of see-through quads in a meadow):
   * LOW and MEDIUM leave it out of the terrain meshes (flowers, crops and saplings stay)
   */
  grass: boolean
  /** flowers as small 3D models (stem, leaves, petals): MEDIUM and HIGH; LOW keeps the flat pictures */
  flowers3d: boolean
  /** beyond this distance (blocks) remote players are plain boxes */
  avatarDistance: number
  /**
   * terrain regions (2 x 2 chunks) re-merged per frame at most. LOW: 1 - with players building nearby
   * the merges came in bursts that made long frames on a phone-speed CPU (load test, content phase
   * 7); spread out, the edits to one region also merge once
   */
  regionRebuilds: number
}

const PRESETS: Record<Quality, QualityPreset> = {
  LOW: { name: 'LOW', dpr: 1, renderDistance: 4, maxDistance: 5, lodChunks: 3, meshMargin: 0.15, dressedAvatars: ROOM_SEATS - 1, plantDistance: 24, grass: false, flowers3d: false, avatarDistance: 16, regionRebuilds: 1 },
  MEDIUM: { name: 'MEDIUM', dpr: 1.5, renderDistance: 6, maxDistance: 8, lodChunks: 4, meshMargin: 0.5, dressedAvatars: ROOM_SEATS - 1, plantDistance: 40, grass: false, flowers3d: true, avatarDistance: 28, regionRebuilds: 3 },
  HIGH: { name: 'HIGH', dpr: 2, renderDistance: 8, maxDistance: 8, lodChunks: 6, meshMargin: 0.5, dressedAvatars: 10, plantDistance: 64, grass: true, flowers3d: true, avatarDistance: 40, regionRebuilds: 8 }
}

/** what the graphics chip is like, from its name (a short-lived WebGL context; 'unknown' if hidden) */
const gpuTier = (): 'low' | 'mid' | 'high' | 'unknown' => {
  try {
    const gl = document.createElement('canvas').getContext('webgl')
    if (!gl) return 'low'
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    const name = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)).toLowerCase()
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    // software drawing, older Intel and phone-class chips
    if (/swiftshader|llvmpipe|softpipe|software|basic render|gma |intel.*hd graphics|intel.*uhd graphics|mali|adreno|powervr|videocore/.test(name)) return 'low'
    // newer integrated chips
    if (/iris|radeon.*graphics|radeon\(tm\) graphics|vega \d|apple m\d/.test(name)) return 'mid'
    if (/nvidia|geforce|quadro|rtx|gtx|radeon rx|radeon pro|arc\(tm\)|arc a\d/.test(name)) return 'high'
  } catch {
    // no WebGL info: decide by cores and memory
  }
  return 'unknown'
}

const detect = (): Quality => {
  const cores = navigator.hardwareConcurrency || 4
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory
  if (isMobile || cores <= 4 || (memory !== undefined && memory <= 4)) return 'LOW'
  const tier = gpuTier()
  if (tier === 'low') return 'LOW'
  if (tier === 'mid') return 'MEDIUM'
  return 'HIGH'
}
const ORDER: Quality[] = ['LOW', 'MEDIUM', 'HIGH']

type Listener = (preset: QualityPreset) => void

/** the player's choice in the settings ('auto' / a preset), kept on this device */
const SAVED_KEY = 'mc-graphics'
/** the graphics a new player starts on (Options > Video Settings > Graphics; Auto is a choice) */
export const DEFAULT_GRAPHICS: Quality | 'auto' = 'LOW'
const savedChoice = (): Quality | 'auto' => {
  try {
    const v = localStorage.getItem(SAVED_KEY)
    return v === 'LOW' || v === 'MEDIUM' || v === 'HIGH' || v === 'auto' ? v : DEFAULT_GRAPHICS
  } catch {
    return DEFAULT_GRAPHICS
  }
}

class QualityStore {
  current: QualityPreset = PRESETS[savedChoice() === 'auto' ? detect() : (savedChoice() as Quality)]
  private listeners = new Set<Listener>()
  private scaleListeners = new Set<(scale: number) => void>()
  private lowFpsSince = 0
  /** render resolution, a share of the preset's (0.6 .. 1) */
  scale = 1
  private slowSince = 0
  private roomSince = 0
  private scaledUpAt = 0
  private scaleCeil = 1
  /** an explicit choice (settings) is never raised; a preset that was left is never climbed back to */
  private manual = savedChoice() !== 'auto'
  private ceiling: Quality = savedChoice() === 'auto' ? 'HIGH' : (savedChoice() as Quality)
  private climbSince = 0
  private shortSince = 0
  private short = false
  /** when the player last went into a world (a phone's short view waits out its first 10 s) */
  private playSince = 0

  /** a world was entered: its first seconds (chunks still being made) do not count as a slow device */
  playStarted = () => {
    this.playSince = performance.now()
  }

  get = () => this.current

  /** Explicit choice (settings menu or Boxity graphics_quality). */
  set = (q: Quality) => {
    this.manual = true
    this.ceiling = q
    this.short = false
    this.apply(q)
  }

  /** the player's graphics choice ('auto': detected, and kept smooth automatically) */
  choice = (): Quality | 'auto' => savedChoice()

  /** the settings: a preset (kept on this device), or 'auto' (detect again; climbs when there is room) */
  choose = (c: Quality | 'auto') => {
    try {
      if (c === DEFAULT_GRAPHICS) localStorage.removeItem(SAVED_KEY)
      else localStorage.setItem(SAVED_KEY, c)
    } catch {
      // storage blocked: the choice holds for this visit
    }
    if (c === 'auto') {
      this.manual = false
      this.ceiling = 'HIGH'
      this.short = false
      this.apply(detect())
    } else this.set(c)
    this.setScale(1)
  }

  /** the render resolution changes (renderer pixel ratio = device ratio capped by the preset, times this) */
  onScale = (cb: (scale: number) => void) => {
    this.scaleListeners.add(cb)
    return () => {
      this.scaleListeners.delete(cb)
    }
  }

  private setScale(v: number) {
    const s = Math.round(v * 100) / 100
    if (s === this.scale) return
    this.scale = s
    for (const l of this.scaleListeners) l(s)
  }

  onChange = (cb: Listener) => {
    this.listeners.add(cb)
    cb(this.current)
    return () => {
      this.listeners.delete(cb)
    }
  }

  /** the last seconds' FPS (smoothed) */
  fps = 60
  /** LOW: the other players' avatars are posed sparingly until this time (ms): the phone had no frame time to spare */
  private avatarsSlowUntil = 0

  /** dressed avatars allowed (the preset's; the room's players keep their real avatars: never boxes for being slow) */
  dressedNow = (_now: number) => this.current.dressedAvatars

  /**
   * A phone (LOW) below 48 fps poses every other player only every 4th frame (near ones too) for at least
   * 30 s, until it is back at 57 fps or more: their real avatars stay, the work of moving them drops
   */
  avatarsSlow = (now: number) => this.current.name === 'LOW' && now < this.avatarsSlowUntil

  /** Call once a second with the measured FPS: resolution, preset and distance follow it. */
  reportFps = (fps: number, now: number) => {
    // 1. resolution first: down a step after 2 s under 50 fps, up again after 6 s at 58 or more (not
    // above a level that just proved too much)
    // a LOW PC may go down to about 560 000 drawn pixels (60 % of a small laptop screen, ~52 % of 1080p)
    const pixels = window.innerWidth * window.innerHeight * Math.min(window.devicePixelRatio || 1, this.current.dpr) ** 2
    const floor = !isMobile && this.current.name === 'LOW' ? Math.max(0.5, Math.min(0.6, Math.sqrt(560000 / pixels))) : 0.75
    // (phones: their limit is the processor, fewer pixels would only blur)
    if (isMobile) {
      // nothing
    } else if (fps < 50) {
      this.roomSince = 0
      if (!this.slowSince) this.slowSince = now
      if (now - this.slowSince >= 2000 && this.scale > floor + 0.011) {
        if (now - this.scaledUpAt < 12000) this.scaleCeil = Math.max(floor, Math.round((this.scale - 0.01) * 100) / 100)
        this.setScale(Math.max(floor, this.scale * 0.85))
        this.slowSince = now
      }
    } else if (fps >= 58) {
      this.slowSince = 0
      if (!this.roomSince) this.roomSince = now
      if (now - this.roomSince >= 6000 && this.scale < this.scaleCeil) {
        this.setScale(Math.min(this.scaleCeil, this.scale / 0.85))
        this.scaledUpAt = now
        this.roomSince = now
      }
    } else {
      this.slowSince = 0
      this.roomSince = 0
    }
    // 2. LOW at its lowest resolution and still slow: a shorter view. Phones never lower the resolution
    // (their limit is the processor), so there being slow is enough: before, a slow phone could never get
    // the shorter view meant for it. Not in a world's first 10 s (the land is still being made)
    const lowest = isMobile ? this.playSince > 0 && now - this.playSince > 10000 : this.scale <= floor + 0.011
    if (this.current.name === 'LOW' && !this.short && lowest && fps < 45) {
      if (!this.shortSince) this.shortSince = now
      if (now - this.shortSince > 4000) {
        this.short = true
        this.current = { ...PRESETS.LOW, renderDistance: 3, short: true }
        for (const l of this.listeners) l(this.current)
      }
    } else this.shortSince = 0
    // 3. plenty of room at full resolution: an auto-detected preset climbs a step
    const at = ORDER.indexOf(this.current.name)
    if (!this.manual && fps >= 58 && this.scale >= 1 && at < ORDER.indexOf(this.ceiling)) {
      if (!this.climbSince) this.climbSince = now
      if (now - this.climbSince > 10000) {
        this.climbSince = 0
        this.apply(ORDER[at + 1])
      }
    } else this.climbSince = 0
    // 4. the preset: a step down after 3 s under 45 fps (under 30: straight to LOW)
    this.fps = this.fps * 0.5 + fps * 0.5
    if (this.current.name === 'LOW') {
      if (this.fps < 48) this.avatarsSlowUntil = Math.max(this.avatarsSlowUntil, now + 30000)
      else if (this.fps < 57 && now < this.avatarsSlowUntil) this.avatarsSlowUntil = now + 5000
    }
    if (fps >= 45) {
      this.lowFpsSince = 0
      return
    }
    if (!this.lowFpsSince) this.lowFpsSince = now
    if (now - this.lowFpsSince > 3000 && this.current.name !== 'LOW') {
      this.lowFpsSince = 0
      const next: Quality = fps < 30 || this.current.name === 'MEDIUM' ? 'LOW' : 'MEDIUM'
      // never climb back to the preset that was too much
      this.ceiling = ORDER[ORDER.indexOf(this.current.name) - 1]
      this.apply(next)
    }
  }

  private apply(q: Quality) {
    if (this.current.name === q && !(q === 'LOW' && this.current !== PRESETS.LOW && !this.short)) return
    this.current = PRESETS[q]
    for (const l of this.listeners) l(this.current)
  }
}

export const quality = new QualityStore()

/** a preset's numbers (the Options' render distance defaults and tops) */
export const presetOf = (q: Quality): Readonly<QualityPreset> => PRESETS[q]

/** Boxity graphics_quality ('Low'|'Medium'|'High'|'Ultra') -> preset */
export const qualityFromSetting = (value: string): Quality => {
  switch ((value || '').toLowerCase()) {
    case 'low':
      return 'LOW'
    case 'medium':
      return 'MEDIUM'
    default:
      return 'HIGH'
  }
}
