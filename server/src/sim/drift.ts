/**
 * The Drift (content phase 12): islands of pale driftstone floating over the void. Like the
 * Cinderlands it lives in a far band of the same world (z from 393 216 on; never reached on foot), so
 * chunks, edits, saving and streaming need nothing new; a Drift Gate takes players there and back.
 * Shared by the server, the browser and the mesher worker.
 *
 *  - the main island (around DRIFT_X0, DRIFT_Z0): eight obsidian spires, each crowned with a heart
 *    crystal; the Void Wyrm circles them (sim/mobs.ts). When it falls, an exit gate and its egg rise
 *    in the middle (session.ts).
 *  - outer islands (one per 48-block cell or none, further than 110 blocks out): starbloom grows on
 *    them; on the big ones now and then a Drift Tower of bricks and void glass with a chest at the top
 *    (chests/drift_tower: glider wings, among other things).
 */
import { perlin } from './noise.ts'
import { B } from './blocks.ts'
import { CHUNK, HEIGHT } from './constants.ts'
import { hash3, hash32, rng } from './random.ts'

export const DRIFT_MIN_Z = 393_216
export const DRIFT_X0 = 0
export const DRIFT_Z0 = 400_000
/** the main island's top */
export const DRIFT_TOP = 64
const MAIN_R = 56
const CELL = 48

export const isDrift = (z: number) => z >= DRIFT_MIN_Z
export const isDriftChunk = (cz: number) => cz * CHUNK >= DRIFT_MIN_Z

const index = (lx: number, y: number, lz: number) => (y << 8) | (lz << 4) | lx
const seedInt = (seed: number) => Math.floor(seed * 4294967296) >>> 0

/** the eight spires round the main island: centre, radius, top (the crystal stands on it) */
export const spires = (seed: number) => {
  const r = rng(hash32(seedInt(seed) ^ 0x51ed))
  return Array.from({ length: 8 }, (_, k) => {
    const a = (k / 8) * Math.PI * 2 + 0.2
    return { x: DRIFT_X0 + Math.round(Math.cos(a) * 30), z: DRIFT_Z0 + Math.round(Math.sin(a) * 30), r: 2 + Math.floor(r() * 2), top: 80 + Math.floor(r() * 7) * 3 }
  })
}
/** where the heart crystals stand */
export const crystalSpots = (seed: number) => spires(seed).map(s => ({ x: s.x, y: s.top + 1, z: s.z }))

type Island = { x: number; z: number; y: number; r: number; tower: boolean; seed: number }
const islandCache = new Map<string, Island | null>()
/** the outer island of a cell, or null */
const cellIsland = (seed: number, gx: number, gz: number): Island | null => {
  const k = `${seed}:${gx}:${gz}`
  const hit = islandCache.get(k)
  if (hit !== undefined) return hit
  const r = rng(hash3(seedInt(seed), gx, gz, 9700))
  let isl: Island | null = null
  const x = gx * CELL + 12 + Math.floor(r() * (CELL - 24))
  const z = gz * CELL + 12 + Math.floor(r() * (CELL - 24))
  const rad = 6 + Math.floor(r() * 13)
  const y = 50 + Math.floor(r() * 28)
  const towerRoll = r()
  const s = Math.floor(r() * 4294967296) >>> 0
  if (r() < 0.6 && Math.hypot(x - DRIFT_X0, z - DRIFT_Z0) > 110 && z - rad > DRIFT_MIN_Z + 8) isl = { x, z, y, r: rad, tower: rad >= 13 && towerRoll < 0.35, seed: s }
  if (islandCache.size > 2048) islandCache.clear()
  islandCache.set(k, isl)
  return isl
}

/** a tower's chest (it stands on the top floor) */
const towerChest = (i: Island) => ({ x: i.x + 1, y: i.y + 13, z: i.z + 1 })

export const generateDrift = (seed: number, cx: number, cz: number, out: Uint16Array) => {
  out.fill(B.air)
  const ox = cx * CHUNK
  const oz = cz * CHUNK
  const so = (seedInt(seed) % 1000) + 0.37
  const put = (x: number, y: number, z: number, id: number) => {
    const lx = x - ox
    const lz = z - oz
    if (lx < 0 || lx >= CHUNK || lz < 0 || lz >= CHUNK || y < 1 || y >= HEIGHT - 1) return
    out[index(lx, y, lz)] = id
  }
  // the main island
  if (Math.abs(ox + 8 - DRIFT_X0) < MAIN_R + 16 && Math.abs(oz + 8 - DRIFT_Z0) < MAIN_R + 16)
    for (let lz = 0; lz < CHUNK; lz++)
      for (let lx = 0; lx < CHUNK; lx++) {
        const x = ox + lx
        const z = oz + lz
        const d = Math.hypot(x - DRIFT_X0, z - DRIFT_Z0) / (MAIN_R + perlin(x / 17, z / 17, so) * 6)
        if (d >= 1) continue
        const top = DRIFT_TOP + Math.round(perlin(x / 23, z / 23, so + 3) * 2)
        const depth = Math.round((1 - d * d) * 26 + perlin(x / 9, z / 9, so + 5) * 4)
        for (let y = top - depth; y <= top; y++) out[index(lx, y, lz)] = B.driftstone
      }
  for (const s of spires(seed)) {
    if (Math.abs(s.x - (ox + 8)) > 12 || Math.abs(s.z - (oz + 8)) > 12) continue
    for (let dx = -s.r; dx <= s.r; dx++)
      for (let dz = -s.r; dz <= s.r; dz++) {
        if (dx * dx + dz * dz > s.r * s.r + 1) continue
        for (let y = DRIFT_TOP - 2; y <= s.top; y++) put(s.x + dx, y, s.z + dz, B.obsidian)
      }
    put(s.x, s.top + 1, s.z, B.heart_crystal)
  }
  // outer islands (an island never reaches more than 18 + 1 blocks from its cell's inside: neighbours cover it)
  const g0x = Math.floor((ox - 20) / CELL)
  const g1x = Math.floor((ox + CHUNK + 20) / CELL)
  const g0z = Math.floor((oz - 20) / CELL)
  const g1z = Math.floor((oz + CHUNK + 20) / CELL)
  for (let gx = g0x; gx <= g1x; gx++)
    for (let gz = g0z; gz <= g1z; gz++) {
      const isl = cellIsland(seed, gx, gz)
      if (!isl) continue
      for (let lz = 0; lz < CHUNK; lz++)
        for (let lx = 0; lx < CHUNK; lx++) {
          const x = ox + lx
          const z = oz + lz
          const d = Math.hypot(x - isl.x, z - isl.z) / (isl.r + perlin(x / 7, z / 7, so + isl.seed % 97) * 2)
          if (d >= 1) continue
          const top = isl.y + Math.round(perlin(x / 11, z / 11, so + 7) * 1.5)
          const depth = Math.round((1 - d * d) * isl.r * 0.9) + 2
          for (let y = top - depth; y <= top; y++) out[index(lx, y, lz)] = B.driftstone
          // starbloom here and there (not on a tower's floor)
          const h = (hash3(isl.seed, x, z, 9701) >>> 0) / 4294967296
          if (h < 0.035 && d < 0.85 && !(isl.tower && Math.abs(x - isl.x) <= 4 && Math.abs(z - isl.z) <= 4)) out[index(lx, top + 1, lz)] = B.starbloom
        }
      if (!isl.tower) continue
      // a Drift Tower: 7 x 7 walls of bricks, void glass windows, a floor every 6 blocks, a chest at the top
      for (let dx = -3; dx <= 3; dx++)
        for (let dz = -3; dz <= 3; dz++) {
          const wall = Math.abs(dx) === 3 || Math.abs(dz) === 3
          for (let dy = 0; dy <= 18; dy++) {
            const y = isl.y + dy
            let id: number = B.air
            if (dy === 0 || dy === 6 || dy === 12 || dy === 18) id = !wall && dy !== 0 && dx === -2 && dz === -2 ? B.air : B.driftstone_bricks
            else if (wall) id = dy % 6 === 3 && (dx === 0 || dz === 0) ? B.void_glass : B.driftstone_bricks
            if (dy > 0 && dy < 18 && wall && dz === 3 && dx === 0 && dy <= 2) id = B.air
            put(isl.x + dx, y, isl.z + dz, id)
          }
        }
      // a ladder up the corner shaft
      for (let dy = 1; dy <= 17; dy++) put(isl.x - 2, isl.y + dy, isl.z - 2, B.ladder_n + 0)
      const c = towerChest(isl)
      put(c.x, c.y, c.z, B.chest_n + 2)
      put(isl.x, isl.y + 19, isl.z, B.heart_crystal)
    }
}

/** the loot table of a Drift Tower's chest at (x, y, z), or null */
export const driftLootAt = (seed: number, x: number, y: number, z: number) => {
  const gx = Math.floor(x / CELL)
  const gz = Math.floor(z / CELL)
  for (let dx = -1; dx <= 1; dx++)
    for (let dz = -1; dz <= 1; dz++) {
      const isl = cellIsland(seed, gx + dx, gz + dz)
      if (!isl?.tower) continue
      const c = towerChest(isl)
      if (c.x === x && c.y === y && c.z === z) return 'chests/drift_tower'
    }
  return null
}

/** where a traveller lands: the main island's southern rim (two blocks of air over solid ground) */
export const driftArrival = (get: (x: number, y: number, z: number) => number, solid: (id: number) => boolean) => {
  for (let k = 0; k < 40; k++) {
    const x = DRIFT_X0 + (k % 9) - 4
    const z = DRIFT_Z0 + 44 - Math.floor(k / 9) * 3
    for (let y = DRIFT_TOP + 6; y > DRIFT_TOP - 8; y--)
      if (solid(get(x, y - 1, z)) && get(x, y, z) === B.air && get(x, y + 1, z) === B.air) return { x, y, z }
  }
  return null
}

/** the exit the Wyrm leaves behind: a brick dais with a Drift Gate, and its egg on a pillar beside */
export const exitGate = (set: (x: number, y: number, z: number, id: number) => void) => {
  const y = DRIFT_TOP + 1
  for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) set(DRIFT_X0 + dx, y - 1, DRIFT_Z0 + dz, B.driftstone_bricks)
  set(DRIFT_X0, y, DRIFT_Z0, B.drift_gate)
  set(DRIFT_X0, y, DRIFT_Z0 + 2, B.driftstone_bricks)
  set(DRIFT_X0, y + 1, DRIFT_Z0 + 2, B.wyrm_egg)
}
