/**
 * A world as data, with none of the game around it: the types the saves use and the backup file
 * (one JSON text: what the list shows of the world, plus the world itself with its edits as base64).
 * A world kept in the player's account is the same text, gzipped (saves/cloud.worker.ts), so a backup
 * file and an account copy are one format. No game code here: the account worker imports this file.
 */
import { difficultyOf, type Difficulty } from '../../../server/src/sim/difficulty.ts'

/** 'plots': Build Ground (server/src/sim/ground.ts; the id is the first version's), the game's one mode since 2026-12-16 */
export type GameMode = 'survival' | 'creative' | 'oneblock' | 'plots'
/** a saved world's game mode (anything unknown is survival) */
export const modeOf = (w: { mode?: unknown }): GameMode => (w.mode === 'creative' || w.mode === 'oneblock' || w.mode === 'plots' ? w.mode : 'survival')
/** a game mode's name on screen */
export const modeName = (m: GameMode) => (m === 'creative' ? 'Creative' : m === 'oneblock' ? 'One Block' : m === 'plots' ? 'Build Ground' : 'Survival')
/** a saved world's difficulty (only a Survival world can be Peaceful; anything else is Normal) */
export const difficultyOfWorld = (w: { mode?: unknown; difficulty?: unknown }): Difficulty => (modeOf(w) === 'survival' ? difficultyOf(w.difficulty) : 'normal')

export type WorldMeta = {
  id: string
  /** who it belongs to: "user:<Bloxity userId>" or "guest" */
  owner: string
  name: string
  /** the game mode it was made in (worlds from before creative have survival) */
  mode: GameMode
  /** a Survival world's difficulty, chosen when it was made and never changed (none: Normal) */
  difficulty?: Difficulty
  seed: number
  created: number
  lastPlayed: number
  /** seconds played */
  playTime: number
  /** small JPEG data URL of the last view ('' = none yet) */
  thumb: string
  /** the account copy this device last matched: its time on the server (none: never in the account) */
  cloudAt?: number
  /** lastPlayed when it last matched the account copy (played since then: lastPlayed is past it) */
  syncedPlay?: number
}

/** what the world list shows of a world: a backup file and the account keep this much */
export type WorldInfo = Pick<WorldMeta, 'name' | 'mode' | 'difficulty' | 'seed' | 'created' | 'lastPlayed' | 'playTime' | 'thumb'>

export type Spot = { x: number; y: number; z: number }
export type WorldSave = {
  v: 3
  seed: number
  /** world generation version: 2 = finer biomes and structures (content phase 7); older saves have none = 1 */
  gen?: number
  /** VoxelWorld.packAllEdits() */
  edits: Uint8Array
  pos: Spot
  spawn: Spot
  inventory: unknown
  survival: unknown
  time: number
  /** the sky's clock when a night slept through moved it (server/src/sim/skyclock.ts; none: the plain clock) */
  sky?: unknown
  furnaces: unknown
  chests: unknown
  waypoints: unknown
  /** fed, bred and tamed animals (content phase 6; older saves have none) */
  mobs?: unknown
  /** what is written on signs (2026-12; older saves have none) */
  signs?: unknown
  /** One Block worlds: the island (sim/oneblock.ts OneBlock.toJSON) */
  oneblock?: unknown
  /** head block of the player's bed (respawn point) */
  bed?: Spot | null
  /** the job taken from the townsfolk (server/src/sim/jobs.ts Job) */
  job?: unknown
}

export const toBase64 = (b: Uint8Array) => {
  let s = ''
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000))
  return btoa(s)
}
export const fromBase64 = (s: string) => {
  const bin = atob(s)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export const MAX_NAME = 32
/** a world name as shown in the list (no control characters / markup, 32 characters at most) */
export const cleanWorldName = (v: string, fallback = 'New World') => v.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, MAX_NAME) || fallback

/** a new world id (sortable, unique enough: the account's worlds from every device share one list) */
export const newWorldId = () => `w${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`

/** what a backup file says it is */
export const BACKUP_KIND = 'minebuild-world'
/** a backup file bigger than this is not a world (the biggest real worlds are a few MB) */
export const BACKUP_MAX = 64 * 1024 * 1024
type Backup = {
  kind: typeof BACKUP_KIND
  v: 1
  name: string
  mode: GameMode
  /** none in backups made before difficulties: Normal */
  difficulty?: Difficulty
  seed: number
  created: number
  lastPlayed: number
  playTime: number
  thumb: string
  /** the WorldSave, its edits as base64 */
  save: Omit<WorldSave, 'edits'> & { edits: string }
}
const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)
/** a picture only when it is one */
const cleanThumb = (v: unknown) => (typeof v === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v) ? v : '')

/** a world (saved, or the one being played) as the text of a backup file */
export const encodeBackup = (meta: WorldInfo, save: WorldSave) =>
  JSON.stringify({
    kind: BACKUP_KIND,
    v: 1,
    name: meta.name,
    mode: modeOf(meta),
    difficulty: difficultyOfWorld(meta),
    seed: meta.seed,
    created: meta.created,
    lastPlayed: meta.lastPlayed,
    playTime: meta.playTime,
    thumb: meta.thumb,
    save: { ...save, edits: toBase64(save.edits) }
  } satisfies Backup)

/** a backup file's text as a world (null: it is not one); a backup without a name gets fallbackName */
export const decodeBackup = (text: string, fallbackName = 'Imported World'): { info: WorldInfo; save: WorldSave } | null => {
  let b: Backup
  let edits: Uint8Array
  try {
    b = JSON.parse(text) as Backup
    if (!b || b.kind !== BACKUP_KIND || !b.save || typeof b.save.seed !== 'number' || !Number.isFinite(b.save.seed) || typeof b.save.edits !== 'string') return null
    edits = fromBase64(b.save.edits)
  } catch {
    return null
  }
  // a place to stand only when it is one (else the world's spawn, as for a save without one)
  const spot = (s: unknown) => {
    const o = s as Spot | null
    return o && [o.x, o.y, o.z].every(v => typeof v === 'number' && Number.isFinite(v)) ? { x: o.x, y: o.y, z: o.z } : undefined
  }
  const now = Date.now()
  const info: WorldInfo = {
    name: cleanWorldName(String(b.name ?? ''), fallbackName),
    mode: modeOf(b),
    // a backup keeps the difficulty the world was made with
    difficulty: difficultyOfWorld(b),
    seed: b.save.seed,
    created: num(b.created, now),
    lastPlayed: num(b.lastPlayed, now),
    playTime: Math.max(0, num(b.playTime, 0)),
    thumb: cleanThumb(b.thumb)
  }
  const save: WorldSave = { ...b.save, v: 3, edits, pos: spot(b.save.pos) as Spot, spawn: spot(b.save.spawn) as Spot }
  return { info, save }
}
