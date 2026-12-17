/**
 * Villages (world generation version 3, content phase 10). The world is cut into cells of
 * VILLAGE_CELL blocks; about half the cells hold a village somewhere inside, where the land is
 * flat and dry plains, meadow, desert or snow. A village: a well on the plaza with lamp posts round
 * it, 5..8 houses facing the plaza (each with a bed and one profession's workstation, so the
 * townsfolk who live there find work), a field or two of crops, gravel paths from the plaza to every
 * door. Planned from the cell's own random stream; every chunk writes only its own cells, so the
 * result never depends on which chunk is generated first. Townsfolk move in when a player first
 * comes near (sim/townsfolk.ts). Shared by the server, the browser and the mesher worker.
 */
import { B } from './blocks.ts'
import { BLOCK_DATA, CROPS } from './content/index.ts'
import { PROFESSIONS } from './content/data/townsfolk.ts'
import { SEA_LEVEL } from './constants.ts'
import { KIND_CODE, doorVariant, shapeVariant } from './shapes.ts'
import { hash3, rng } from './random.ts'

/** a village cell's size (blocks; a multiple of the chunk size, so each chunk is in one cell) */
export const VILLAGE_CELL = 384
/** a village never reaches further than this from its plaza */
export const VILLAGE_RADIUS = 44

export type PartKind = 'house' | 'farm' | 'well' | 'lamp'
/** one building: centre x, z; y = its floor (where one stands); rot = quarter turns; prof = the house's workstation (-1 none) */
export type VillagePart = { kind: PartKind; x: number; y: number; z: number; rot: number; prof: number; seed: number }
/** style: 0 oak (plains, meadows), 1 spruce and stone (snow), 2 sandstone and palm (desert) */
export type Village = { id: string; x: number; y: number; z: number; style: number; parts: VillagePart[]; paths: [number, number, number, number][] }

const REACH: Record<PartKind, number> = { house: 4, farm: 4, well: 2, lamp: 0 }
const BIOMES_OK: Record<string, number> = { plains: 0, meadow: 0, autumn_forest: 0, snowy: 1, desert: 2 }

const id = (name: string) => BLOCK_DATA.find(b => b?.name === name)?.id ?? B.air
const slab = (name: string) => shapeVariant(name, KIND_CODE.slab, 0, false)
const fence = (name: string) => shapeVariant(name, KIND_CODE.fence, 0, false)

type Style = { log: number; wall: number; roof: number; roofSlab: number; base: number; door: string; fence: number; flat: boolean; floor: number; ground: number }
const STYLES: Style[] = [
  { log: B.oak_log, wall: B.oak_planks, roof: B.spruce_planks, roofSlab: slab('spruce_slab'), base: B.cobblestone, door: 'oak_door', fence: fence('oak_fence'), flat: false, floor: B.oak_planks, ground: B.grass_block },
  { log: B.spruce_log, wall: B.spruce_planks, roof: B.cobblestone, roofSlab: slab('cobblestone_slab'), base: B.cobblestone, door: 'spruce_door', fence: fence('spruce_fence'), flat: false, floor: B.spruce_planks, ground: B.snowy_grass },
  { log: B.smooth_sandstone, wall: B.sandstone, roof: B.smooth_sandstone, roofSlab: slab('sandstone_slab'), base: B.sandstone, door: 'palm_door', fence: fence('palm_fence'), flat: true, floor: B.smooth_sandstone, ground: B.sand }
]

/** each profession's workstation block (the first of its family; turned ones get a facing) */
export const JOB_BLOCK = PROFESSIONS.map(p => id(p.job))
const TURNED = new Set(['smoker', 'blast_furnace', 'grindstone'])

/** what the planner needs to know of the land */
export type Land = { si: number; height(x: number, z: number): number; biome(x: number, z: number): string; dry(x: number, z: number): boolean }

/** the village in cell (gx, gz), or null */
export const planVillage = (land: Land, gx: number, gz: number): Village | null => {
  const r = rng(hash3(land.si, gx, gz, 8100))
  if (r() > 0.55) return null
  const x = gx * VILLAGE_CELL + 56 + Math.floor(r() * (VILLAGE_CELL - 112))
  const z = gz * VILLAGE_CELL + 56 + Math.floor(r() * (VILLAGE_CELL - 112))
  const style = BIOMES_OK[land.biome(x, z)]
  if (style === undefined) return null
  const h0 = land.height(x, z)
  if (h0 <= SEA_LEVEL + 1 || !land.dry(x, z)) return null
  // flat enough round the plaza
  let rough = 0
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2
    if (Math.abs(land.height(Math.round(x + Math.cos(a) * 22), Math.round(z + Math.sin(a) * 22)) - h0) > 5) rough++
  }
  if (rough > 2) return null
  const v: Village = { id: `${gx},${gz}`, x, y: h0 + 1, z, style, parts: [], paths: [] }
  v.parts.push({ kind: 'well', x, y: h0 + 1, z, rot: 0, prof: -1, seed: 0 })
  for (const [dx, dz] of [[-4, -4], [4, -4], [-4, 4], [4, 4]]) v.parts.push({ kind: 'lamp', x: x + dx, y: land.height(x + dx, z + dz) + 1, z: z + dz, rot: 0, prof: -1, seed: 0 })
  const free = (px: number, pz: number, reach: number) => v.parts.every(p => Math.abs(p.x - px) > reach + REACH[p.kind] + 2 || Math.abs(p.z - pz) > reach + REACH[p.kind] + 2)
  // a spot of flat dry land: its corners within 3 of its middle
  const flat = (px: number, pz: number, reach: number) => {
    const h = land.height(px, pz)
    if (h <= SEA_LEVEL || !land.dry(px, pz)) return -1
    for (const [dx, dz] of [[-reach, -reach], [reach, -reach], [-reach, reach], [reach, reach]]) {
      if (Math.abs(land.height(px + dx, pz + dz) - h) > 3 || !land.dry(px + dx, pz + dz)) return -1
    }
    return h
  }
  // the professions in a shuffled order: each house takes the next
  const jobs = PROFESSIONS.map((_, i) => i)
  for (let i = jobs.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1))
    ;[jobs[i], jobs[j]] = [jobs[j], jobs[i]]
  }
  const houses = 5 + Math.floor(r() * 4)
  const a0 = r() * Math.PI * 2
  let job = 0
  for (let i = 0; i < houses; i++) {
    const a = a0 + (i / houses) * Math.PI * 2 + (r() - 0.5) * 0.4
    const d = 13 + r() * 10
    const hx = Math.round(x + Math.cos(a) * d)
    const hz = Math.round(z + Math.sin(a) * d)
    const seed = Math.floor(r() * 4294967296) >>> 0
    if (!free(hx, hz, REACH.house)) continue
    const h = flat(hx, hz, 3)
    if (h < 0) continue
    // the door (local south, +z) faces the plaza
    const ddx = x - hx
    const ddz = z - hz
    const rot = Math.abs(ddx) > Math.abs(ddz) ? (ddx > 0 ? 3 : 1) : ddz > 0 ? 0 : 2
    const part: VillagePart = { kind: 'house', x: hx, y: h + 1, z: hz, rot, prof: jobs[job++ % jobs.length], seed }
    v.parts.push(part)
    const [doorX, doorZ] = turn(part, 0, 5)
    v.paths.push([x, z, doorX, doorZ])
  }
  if (v.parts.filter(p => p.kind === 'house').length < 3) return null
  // fields between the houses, further out
  for (let i = 0; i < 2; i++) {
    const a = a0 + ((i * 2 + 1) / houses) * Math.PI + r() * 0.3
    const d = 27 + r() * 8
    const fx = Math.round(x + Math.cos(a) * d)
    const fz = Math.round(z + Math.sin(a) * d)
    const seed = Math.floor(r() * 4294967296) >>> 0
    const h = flat(fx, fz, 4)
    if (h < 0 || !free(fx, fz, REACH.farm)) continue
    v.parts.push({ kind: 'farm', x: fx, y: h + 1, z: fz, rot: Math.floor(r() * 2), prof: -1, seed })
    v.paths.push([x, z, fx, fz])
  }
  return v
}

/** a part's local (dx, dz) in the world: turned by its rot (clockwise seen from above) */
const turn = (p: VillagePart, dx: number, dz: number): [number, number] =>
  p.rot === 1 ? [p.x - dz, p.z + dx] : p.rot === 2 ? [p.x - dx, p.z - dz] : p.rot === 3 ? [p.x + dz, p.z - dx] : [p.x + dx, p.z + dz]

/** where a house's bed and workstation are (townsfolk move in there) */
export const houseSpots = (p: VillagePart) => {
  const [jx, jz] = turn(p, -2, -2)
  const [bx, bz] = turn(p, 2, 0)
  const [sx, sz] = turn(p, 0, 1)
  return { job: [jx, p.y, jz] as [number, number, number], bed: [bx, p.y, bz] as [number, number, number], stand: [sx + 0.5, p.y, sz + 0.5] as [number, number, number] }
}

/** how far (squared) (x, z) is from a path segment */
const segDist2 = (x: number, z: number, s: [number, number, number, number]) => {
  const [ax, az, bx, bz] = s
  const vx = bx - ax
  const vz = bz - az
  const l = vx * vx + vz * vz || 1
  const t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / l))
  const dx = ax + vx * t - x
  const dz = az + vz * t - z
  return dx * dx + dz * dz
}

/** is (x, z) on one of the village's paths? */
export const onPath = (v: Village, x: number, z: number) => {
  for (const s of v.paths) if (segDist2(x, z, s) <= 0.7) return true
  return false
}

/** is (x, z) within `margin` of a building (or on a path)? trees keep away */
export const nearVillagePart = (v: Village, x: number, z: number, margin: number) => {
  if (Math.abs(x - v.x) > VILLAGE_RADIUS + margin || Math.abs(z - v.z) > VILLAGE_RADIUS + margin) return false
  for (const p of v.parts) {
    const r = REACH[p.kind] + 1 + margin
    if (Math.abs(x - p.x) <= r && Math.abs(z - p.z) <= r) return true
  }
  for (const s of v.paths) if (segDist2(x, z, s) <= 2.5) return true
  return false
}

export type Write = (x: number, y: number, z: number, id: number) => void
/** what fills the ground under a part's floor where the land dips */
export const partFoundation = (v: Village, p: VillagePart) => (p.kind === 'farm' ? B.dirt : STYLES[v.style].base)

/** build one part through `write` (world coordinates; the caller clips to its chunk); floor: (x, z) pairs of its lowest layer */
export const buildPart = (v: Village, p: VillagePart, write: Write, floor: number[]) => {
  const st = STYLES[v.style]
  const put = (dx: number, dy: number, dz: number, b: number) => {
    const [x, z] = turn(p, dx, dz)
    if (dy === -1) floor.push(x, z)
    write(x, p.y + dy, z, b)
  }
  const faced = (base: number, f: number) => base + ((f + p.rot) % 4)
  const r = rng(p.seed)
  if (p.kind === 'lamp') {
    put(0, -1, 0, st.base)
    put(0, 0, 0, st.fence)
    put(0, 1, 0, st.fence)
    put(0, 2, 0, B.lantern)
    return
  }
  if (p.kind === 'well') {
    for (let dx = -2; dx <= 2; dx++)
      for (let dz = -2; dz <= 2; dz++) {
        const ring = Math.abs(dx) === 2 || Math.abs(dz) === 2
        const corner = Math.abs(dx) === 2 && Math.abs(dz) === 2
        put(dx, -1, dz, ring ? st.base : B.water)
        for (let dy = -5; dy <= -2; dy++) put(dx, dy, dz, ring || dy === -5 ? st.base : B.water)
        put(dx, 0, dz, ring ? (corner ? st.base : st.roofSlab) : B.air)
        for (let dy = 1; dy <= 2; dy++) put(dx, dy, dz, corner ? st.fence : B.air)
        put(dx, 3, dz, st.roofSlab)
        put(dx, 4, dz, B.air)
      }
    // the plaza round it: a ring of the paths' gravel
    for (let dx = -3; dx <= 3; dx++)
      for (let dz = -3; dz <= 3; dz++) if (Math.abs(dx) === 3 || Math.abs(dz) === 3) {
        put(dx, -1, dz, B.gravel)
        put(dx, 0, dz, B.air)
      }
    return
  }
  if (p.kind === 'farm') {
    const crop = CROPS[Math.floor(r() * CROPS.length)]
    for (let dx = -4; dx <= 4; dx++)
      for (let dz = -3; dz <= 3; dz++) {
        const edge = Math.abs(dx) === 4 || Math.abs(dz) === 3
        put(dx, -1, dz, edge ? st.log : dz === 0 ? B.water : B.farmland_wet)
        put(dx, 0, dz, edge || dz === 0 ? B.air : crop.base + Math.min(crop.stages - 1, Math.floor(r() * crop.stages * 1.4)))
        for (let dy = 1; dy <= 2; dy++) put(dx, dy, dz, B.air)
      }
    return
  }
  // a house: 7 x 7 walls (logs at the corners), a door to the plaza (local south), windows, a roof
  for (let dx = -4; dx <= 4; dx++)
    for (let dz = -4; dz <= 4; dz++) {
      const ax = Math.abs(dx)
      const az = Math.abs(dz)
      if (ax === 4 || az === 4) {
        // the yard round the walls: open ground at floor level
        put(dx, -1, dz, st.ground)
        for (let dy = 0; dy <= 2; dy++) put(dx, dy, dz, B.air)
        continue
      }
      const wall = ax === 3 || az === 3
      const corner = ax === 3 && az === 3
      put(dx, -1, dz, wall ? st.base : st.floor)
      for (let dy = 0; dy <= 2; dy++) {
        let b: number = B.air
        if (corner) b = st.log
        else if (wall) b = dy === 1 && ((ax === 3 && dz === 0) || (dz === -3 && dx === 0)) ? B.glass_pane : st.wall
        put(dx, dy, dz, b)
      }
    }
  // the roof: a flat one with a lip (desert) or a stepped hip
  for (let dx = -4; dx <= 4; dx++)
    for (let dz = -4; dz <= 4; dz++) {
      const m = Math.max(Math.abs(dx), Math.abs(dz))
      if (st.flat) {
        put(dx, 3, dz, m === 4 ? B.air : m === 3 ? st.log : st.roof)
        if (m === 3) put(dx, 4, dz, (dx + dz) % 2 === 0 ? st.roofSlab : B.air)
        continue
      }
      put(dx, 3, dz, m === 4 ? st.roofSlab : m === 3 ? st.log : st.roof)
      put(dx, 4, dz, m === 3 ? st.roofSlab : m <= 2 ? st.roof : B.air)
      put(dx, 5, dz, m === 2 ? st.roofSlab : m <= 1 ? st.roof : B.air)
      put(dx, 6, dz, m === 0 ? st.roofSlab : B.air)
    }
  // the door (it opens inwards: facing north seen from the plaza)
  put(0, 0, 3, doorVariant(st.door, (0 + p.rot) % 4, false))
  put(0, 1, 3, doorVariant(st.door, (0 + p.rot) % 4, true))
  put(0, -1, 4, B.gravel)
  // inside: a bed by the east wall (head to the north), the workstation in the back corner, a lantern
  put(2, 0, 1, faced(B.bed_foot_n, 0))
  put(2, 0, 0, faced(B.bed_head_n, 0))
  if (p.prof >= 0) {
    const job = PROFESSIONS[p.prof].job
    put(-2, 0, -2, TURNED.has(job) ? faced(JOB_BLOCK[p.prof], 2) : JOB_BLOCK[p.prof])
  }
  put(-2, 0, 2, B.lantern)
  if (r() < 0.6) put(2, 0, -2, B.crafting_table)
}
