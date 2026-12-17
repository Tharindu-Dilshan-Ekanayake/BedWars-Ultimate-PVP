/**
 * Structures (world generation version 2, content phase 7): small original buildings generated with
 * the world. Each is planned from its origin chunk's own random stream and built into every chunk it
 * overlaps (a chunk writes only its own cells, so the result never depends on which chunk is
 * generated first). Shared by the server, the browser and the mesher worker.
 *
 *  - well (plains, meadows, deserts): a cobblestone ring over a water shaft, a slab roof on posts
 *  - ruined watchtower (plains, meadows, forests, mountains): crumbling stone bricks, a ladder, a chest
 *  - woodcutter's camp (forests, groves): a log cabin with a crafting table, a barrel, a campfire
 *  - sun shrine (deserts, canyons): a sandstone platform with pillars; a chest hidden under the altar
 *  - stilt hut (marshes): a hut on log stilts with a cauldron, a potted mushroom and a chest
 *  - snow hut (snowy lands, glaciers): a snow dome with a lantern and a chest
 *  - vault (underground anywhere on land): a mossy cobblestone room with two chests, in the dark
 *
 * Chests are ordinary chest blocks: their loot is rolled the first time a player opens (or breaks)
 * one (session.ts lootFill, with `structureLootAt`).
 */
import { B } from './blocks.ts'
import { BLOCK_DATA } from './content/index.ts'
import { KIND_CODE, shapeVariant } from './shapes.ts'
import { POTTED } from './blocks.ts'
import { rng } from './random.ts'

export type StructureKind = 'well' | 'watchtower' | 'camp' | 'shrine' | 'stilt_hut' | 'snow_hut' | 'vault'
/** a planned structure: its kind, origin (x, z centre; y = its floor), turn (0..3), own random seed */
export type Structure = { kind: StructureKind; x: number; y: number; z: number; rot: number; seed: number; wood: number }
/** what a builder writes: blocks relative to the origin (turned), chests with their loot table */
type Put = { block(dx: number, dy: number, dz: number, id: number): void; chest(dx: number, dy: number, dz: number, facing: number, table: string, barrel?: boolean): void; faced(base: number, facing: number): number }

const byName = (name: string, kind = 0, top = false) => {
  const v = kind ? shapeVariant(name, kind, 0, top) : -1
  if (v >= 0) return v
  return BLOCK_DATA.find(b => b?.name === name)?.id ?? B.air
}
const OAK_SLAB = byName('oak_slab', KIND_CODE.slab)
const SPRUCE_SLAB = byName('spruce_slab', KIND_CODE.slab)
const OAK_FENCE = byName('oak_fence', KIND_CODE.fence)
const SPRUCE_FENCE = byName('spruce_fence', KIND_CODE.fence)
const COBBLE_SLAB = byName('cobblestone_slab', KIND_CODE.slab)
const SANDSTONE_SLAB = byName('sandstone_slab', KIND_CODE.slab)
const GLASS_PANE = B.glass_pane
const ORANGE_TERRACOTTA = byName('orange_terracotta')
const POTTED_TOADSTOOL = POTTED.get('toadstool') ?? B.flower_pot
const BOOKSHELF = byName('bookshelf')
/** woods a structure may be built of: [log, planks, slab, fence] */
const WOODS_FOR: [number, number, number, number][] = [
  [B.oak_log, B.oak_planks, OAK_SLAB, OAK_FENCE],
  [B.spruce_log, B.spruce_planks, SPRUCE_SLAB, SPRUCE_FENCE],
  [B.maple_log, B.maple_planks, byName('maple_slab', KIND_CODE.slab), byName('maple_fence', KIND_CODE.fence)]
]

/** how far a structure reaches from its origin (blocks): planning keeps origins this far inside their chunk */
export const STRUCTURE_REACH: Record<StructureKind, number> = { well: 2, watchtower: 3, camp: 4, shrine: 3, stilt_hut: 3, snow_hut: 3, vault: 3 }

const BUILDERS: Record<StructureKind, (put: Put, r: () => number, s: Structure) => void> = {
  well: (put, _r, s) => {
    const [, , slab, fence] = WOODS_FOR[s.wood]
    for (let dx = -2; dx <= 2; dx++)
      for (let dz = -2; dz <= 2; dz++) {
        const ring = Math.abs(dx) === 2 || Math.abs(dz) === 2
        put.block(dx, -1, dz, ring ? B.cobblestone : B.water)
        for (let dy = -5; dy <= -2; dy++) put.block(dx, dy, dz, ring || dy === -5 ? B.cobblestone : B.water)
        put.block(dx, 0, dz, ring ? (Math.abs(dx) === 2 && Math.abs(dz) === 2 ? B.cobblestone : COBBLE_SLAB) : B.air)
        for (let dy = 1; dy <= 2; dy++) put.block(dx, dy, dz, Math.abs(dx) === 2 && Math.abs(dz) === 2 ? fence : B.air)
        put.block(dx, 3, dz, slab)
      }
  },
  watchtower: (put, r) => {
    for (let dx = -2; dx <= 2; dx++)
      for (let dz = -2; dz <= 2; dz++) {
        put.block(dx, -1, dz, r() < 0.3 ? B.mossy_cobblestone : B.cobblestone)
        const wall = Math.abs(dx) === 2 || Math.abs(dz) === 2
        // each wall column crumbles to its own height
        const top = wall ? 4 + Math.floor(r() * 5) : 0
        for (let dy = 0; dy <= 8; dy++) {
          if (!wall) put.block(dx, dy, dz, B.air)
          else if (dy <= top) {
            const k = r()
            put.block(dx, dy, dz, k < 0.25 ? B.mossy_stone_bricks : k < 0.4 ? B.cracked_stone_bricks : B.stone_bricks)
          } else put.block(dx, dy, dz, B.air)
        }
      }
    // a doorway, a ladder up the inside of the north wall, a chest in the corner
    put.block(0, 0, 2, B.air)
    put.block(0, 1, 2, B.air)
    for (let dy = 0; dy <= 3; dy++) put.block(0, dy, -1, put.faced(B.ladder_n, 0))
    put.chest(1, 0, 1, 0, 'chests/watchtower')
    // fallen stones around it
    for (let k = 0; k < 6; k++) {
      const a = r() * Math.PI * 2
      put.block(Math.round(Math.cos(a) * 3.2), 0, Math.round(Math.sin(a) * 3.2), B.mossy_cobblestone)
    }
  },
  camp: (put, r, s) => {
    const [log, planks, slab] = WOODS_FOR[s.wood]
    for (let dx = -2; dx <= 2; dx++)
      for (let dz = -2; dz <= 2; dz++) {
        put.block(dx, -1, dz, planks)
        const corner = Math.abs(dx) === 2 && Math.abs(dz) === 2
        const wall = Math.abs(dx) === 2 || Math.abs(dz) === 2
        for (let dy = 0; dy <= 2; dy++) {
          const window = wall && !corner && dy === 1 && (dx === 0 || dz === 0)
          put.block(dx, dy, dz, corner ? log : wall ? (window ? GLASS_PANE : planks) : B.air)
        }
        put.block(dx, 3, dz, planks)
        if (Math.abs(dx) <= 1 && Math.abs(dz) <= 1) put.block(dx, 4, dz, slab)
      }
    // the door side: south
    put.block(0, 0, 2, B.air)
    put.block(0, 1, 2, B.air)
    put.block(-1, 0, -1, B.crafting_table)
    put.chest(1, 0, -1, 2, 'chests/camp', true)
    put.block(-1, 0, 1, B.lantern)
    // outside: a campfire and two logs to sit on
    put.block(0, -1, 4, B.dirt)
    put.block(0, 0, 4, B.campfire)
    if (r() < 0.8) put.block(-2, 0, 4, log)
    if (r() < 0.8) put.block(2, 0, 4, log)
  },
  shrine: (put, r) => {
    for (let dx = -3; dx <= 3; dx++)
      for (let dz = -3; dz <= 3; dz++) {
        const edge = Math.abs(dx) === 3 || Math.abs(dz) === 3
        const inlay = (dx === 0 || dz === 0) && !edge
        put.block(dx, -1, dz, edge ? B.smooth_sandstone : inlay ? ORANGE_TERRACOTTA : B.sandstone)
        put.block(dx, -2, dz, B.sandstone)
        const pillar = Math.abs(dx) === 3 && Math.abs(dz) === 3
        for (let dy = 0; dy <= 3; dy++) put.block(dx, dy, dz, pillar ? B.smooth_sandstone : B.air)
        // a beam all round on top of the pillars (a few stones fallen), caps over the corners
        put.block(dx, 4, dz, edge && (pillar || r() > 0.15) ? B.smooth_sandstone : B.air)
        put.block(dx, 5, dz, pillar ? SANDSTONE_SLAB : B.air)
      }
    // the altar with a lantern, and under it (dig!) the chest
    put.block(0, 0, 0, B.chiseled_stone_bricks)
    put.block(0, 1, 0, B.lantern)
    put.block(0, -2, 0, B.air)
    put.chest(0, -3, 0, 2, 'chests/shrine')
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) if (dx || dz) put.block(dx, -3, dz, B.sandstone)
    if (r() < 0.5) put.block(2, 0, -2, B.flower_pot)
  },
  stilt_hut: (put, _r, s) => {
    const [log, planks, slab] = WOODS_FOR[s.wood]
    for (let dx = -2; dx <= 2; dx++)
      for (let dz = -2; dz <= 2; dz++) {
        const corner = Math.abs(dx) === 2 && Math.abs(dz) === 2
        const wall = Math.abs(dx) === 2 || Math.abs(dz) === 2
        for (let dy = 0; dy <= 2; dy++) put.block(dx, dy, dz, corner ? log : B.air)
        put.block(dx, 3, dz, planks)
        for (let dy = 4; dy <= 5; dy++) put.block(dx, dy, dz, corner ? log : wall ? planks : B.air)
        put.block(dx, 6, dz, slab)
      }
    put.block(0, 4, 2, B.air)
    put.block(0, 5, 2, B.air)
    // a post and a ladder up to the door
    for (let dy = 0; dy <= 2; dy++) put.block(0, dy, 2, log)
    for (let dy = 0; dy <= 3; dy++) put.block(0, dy, 3, put.faced(B.ladder_n, 0))
    put.block(-1, 4, -1, B.water_cauldron_1 + 2)
    put.chest(1, 4, -1, 2, 'chests/stilt_hut')
    put.block(-1, 4, 1, POTTED_TOADSTOOL)
  },
  snow_hut: put => {
    for (let dx = -3; dx <= 3; dx++)
      for (let dz = -3; dz <= 3; dz++) {
        const d = Math.hypot(dx, dz)
        if (d > 3.6) continue
        put.block(dx, -1, dz, B.snow_block)
        for (let dy = 0; dy <= 3; dy++) {
          // a dome: the shell where the distance from the centre (squashed in height) is about 3
          const r = Math.hypot(dx, dz, dy * 1.15)
          put.block(dx, dy, dz, r > 2.4 && r <= 3.6 ? B.snow_block : r <= 2.4 ? B.air : B.air)
        }
      }
    put.block(0, 0, 3, B.air)
    put.block(0, 1, 3, B.air)
    put.block(0, 0, 2, B.air)
    put.block(0, 1, 2, B.air)
    put.chest(0, 0, -2, 2, 'chests/snow_hut')
    put.block(-1, 0, -1, B.lantern)
  },
  vault: (put, r) => {
    for (let dx = -3; dx <= 3; dx++)
      for (let dz = -3; dz <= 3; dz++)
        for (let dy = -1; dy <= 4; dy++) {
          const shell = Math.abs(dx) === 3 || Math.abs(dz) === 3 || dy === -1 || dy === 4
          put.block(dx, dy, dz, shell ? (r() < 0.35 ? B.mossy_cobblestone : B.cobblestone) : B.air)
        }
    // a lantern still burning under the ceiling, old bookshelves along the west wall
    put.block(0, 3, 0, B.hanging_lantern)
    for (let dz = -1; dz <= 1; dz++) for (let dy = 0; dy <= 1; dy++) if (r() < 0.85) put.block(-2, dy, dz, BOOKSHELF)
    put.chest(-2, 0, -2, 2, 'chests/vault')
    put.chest(2, 0, 2, 0, 'chests/vault')
  }
}

/**
 * Build one structure through `write(x, y, z, id)` in world coordinates (the caller clips to its
 * chunk). Returns its chests ({x, y, z, table}).
 */
export const buildStructure = (s: Structure, write: ((x: number, y: number, z: number, id: number) => void) | null) => {
  const chests: { x: number; y: number; z: number; table: string }[] = []
  // turn (dx, dz) by s.rot quarter turns (clockwise seen from above: north -> east)
  const at = (dx: number, dz: number): [number, number] =>
    s.rot === 1 ? [s.x - dz, s.z + dx] : s.rot === 2 ? [s.x - dx, s.z - dz] : s.rot === 3 ? [s.x + dz, s.z - dx] : [s.x + dx, s.z + dz]
  const put: Put = {
    block(dx, dy, dz, id) {
      if (!write) return
      const [x, z] = at(dx, dz)
      write(x, s.y + dy, z, id)
    },
    chest(dx, dy, dz, facing, table, barrel) {
      const [x, z] = at(dx, dz)
      write?.(x, s.y + dy, z, barrel ? B.barrel : B.chest_n + ((facing + s.rot) % 4))
      chests.push({ x, y: s.y + dy, z, table })
    },
    faced: (base, facing) => base + ((facing + s.rot) % 4)
  }
  BUILDERS[s.kind](put, rng(s.seed), s)
  return chests
}

/** which structures may stand in a biome, with their weights (surface ones) */
export const STRUCTURES_IN: Record<string, [StructureKind, number][]> = {
  plains: [['well', 3], ['watchtower', 2]],
  meadow: [['well', 3], ['watchtower', 2]],
  forest: [['camp', 3], ['watchtower', 1]],
  autumn_forest: [['camp', 3], ['watchtower', 1]],
  redwood_grove: [['camp', 3]],
  mountains: [['watchtower', 2]],
  desert: [['shrine', 3], ['well', 1]],
  canyon: [['shrine', 3]],
  marsh: [['stilt_hut', 3]],
  snowy: [['snow_hut', 3]],
  glacier: [['snow_hut', 3]]
}
/** the wood a structure is built of, by biome */
export const WOOD_IN: Record<string, number> = { redwood_grove: 1, snowy: 1, glacier: 1, autumn_forest: 2 }
