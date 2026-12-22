/**
 * World generation, shared by the server (VoxelWorld: what is where) and the browser's terrain worker
 * (rendering). Two worlds, both over the void and the same in every room: the lobby (sim/lobby.ts) and
 * the BedWars map (sim/bedwars.ts). The grass and leaf tints still follow a gentle climate field
 * from the room's seed (the mesher), so each match's islands look a little different.
 */
import { perlin } from './noise.ts'
import { B } from './blocks.ts'
import { hash32 } from './random.ts'
import { GEN_BEDWARS, GEN_LOBBY } from './gens.ts'
import { BW_LOOK_SEED, WAIT_SPOT, bwChunkUsed, bwLayout, generateBedwars } from './bedwars.ts'
import { LOBBY_SPAWN, generateLobby, lobbyChunkUsed } from './lobby.ts'
// (the generation versions: gens.ts)
export { GEN_BEDWARS, GEN_LOBBY } from './gens.ts'

// ------------------------------------------------------------ seed context (the climate field)

type Ctx = { seed: number; o: Float64Array }
let lastCtx: Ctx | null = null

const ctx = (seed: number): Ctx => {
  if (lastCtx && lastCtx.seed === seed) return lastCtx
  const si = Math.floor(seed * 4294967296) >>> 0
  // fractional offsets in [0, 256): each picks an independent slice of the periodic noise
  // (each offset depends only on its index, as when the world generator used the first ones)
  const o = new Float64Array(6)
  for (let i = 0; i < 6; i++) o[i] = (hash32(si + Math.imul(i + 1, 0x9e3779b9)) / 4294967296) * 256 + 0.37
  lastCtx = { seed, o }
  return lastCtx
}

const fbm2 = (x: number, z: number, off: number, octaves: number) => {
  let sum = 0
  let amp = 1
  let freq = 1
  let norm = 0
  for (let i = 0; i < octaves; i++) {
    sum += perlin(x * freq, z * freq, off + i * 17.31) * amp
    norm += amp
    amp *= 0.5
    freq *= 2
  }
  return sum / norm
}

/** temperature and humidity, both roughly in [-0.5, 0.5] (the mesher's grass and leaf tints) */
export const climate = (seed: number, x: number, z: number) => {
  const c = ctx(seed)
  return {
    t: fbm2(x / 620, z / 620, c.o[4], 2),
    m: fbm2(x / 500, z / 500, c.o[5], 2)
  }
}

// ------------------------------------------------------------ chunks

/** version: the generation version (sim/gens.ts); map: the BedWars map (sim/bedwars.ts BW_MAPS); layout: its islands (4 or 8) */
export type GenOptions = { version?: number; map?: number; layout?: number }

const index = (lx: number, y: number, lz: number) => (y << 8) | (lz << 4) | lx

/** Generate chunk (cx, cz) into `out` (CHUNK * CHUNK * HEIGHT, index = y<<8 | z<<4 | x). */
export const generateChunk = (_seed: number, cx: number, cz: number, out: Uint16Array, opts: GenOptions = {}) => {
  // BedWars: the islands over the void (the room's map: the same islands, made of its own blocks)
  if (opts.version === GEN_BEDWARS) return generateBedwars(cx, cz, out, index, opts.map ?? 0, bwLayout(opts.layout))
  // the lobby: its island and portals
  if (opts.version === GEN_LOBBY) return generateLobby(cx, cz, out, index)
  out.fill(B.air)
}

/** where a newcomer stands before the room says otherwise: the lobby's plaza, or the BedWars waiting room */
export const findWorldSpawn = (_seed: number, gen = GEN_BEDWARS) => (gen === GEN_LOBBY ? { ...LOBBY_SPAWN } : { ...WAIT_SPOT })

/** the chunks a world has (the rest is void: never generated, loaded or drawn); null: no limit */
export const chunkInMap = (version: number | undefined) => (version === GEN_BEDWARS ? bwChunkUsed : version === GEN_LOBBY ? lobbyChunkUsed : null)
/** the look of grass and leaves in a world with no seed of its own (null: the room's seed) */
export const lookSeedOf = (version: number | undefined) => (version === GEN_BEDWARS || version === GEN_LOBBY ? BW_LOOK_SEED : null)
