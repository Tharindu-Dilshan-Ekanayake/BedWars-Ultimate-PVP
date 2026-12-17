/**
 * Thirsty Moss: a sponge of dried moss. Put down by water a player poured (or reached by it later), it
 * drinks that water up and turns into Soaked Moss. Soaked Moss turns thirsty again squeezed into an
 * empty bucket (the bucket comes out full: blocks.ts bucketUse), dried in a furnace, or after DRY_SECONDS
 * beside heat (lava, a campfire, a lit furnace); in the Cinderlands it dries at once (GameSession).
 *
 * Only poured water: the water cells (sources, flowing, falling) that are world edits, joined to the
 * moss through water (the four sides, up and down). Water joined to the world's own water (seas, lakes,
 * rivers: as generated, no edit) is the sea's, and the moss leaves all of it alone, poured or not: a
 * stream that ran into the sea is part of it now, and the sea would only run back in.
 *
 * It follows the water up to SOAK_PATH blocks (path) and SOAK_LOOK cells, and drinks SOAK_MOST cells at
 * most: the poured sources first (what is left of a stream then dries up by itself, as when a bucket
 * scoops its source up), then the nearest. Server and single player run the same code (GameSession).
 */
import { B, isCampfire, isLitFurnace } from './blocks.ts'
import { HEIGHT } from './constants.ts'
import { isLava, isWater } from './water.ts'

/** how far through the water the moss reaches (blocks of path; under 32, see `soakCells`) */
export const SOAK_PATH = 24
/** water cells looked at at most */
export const SOAK_LOOK = 4096
/** cells drunk at most */
export const SOAK_MOST = 640
/** seconds Soaked Moss takes to dry beside heat */
export const DRY_SECONDS = 4

/** what dries Soaked Moss beside it: lava (still or flowing), a campfire, a lit furnace, smoker or blast furnace */
export const isHeat = (id: number) => isLava(id) || isCampfire(id) || isLitFurnace(id)

export type SoakWorld = {
  getBlock(x: number, y: number, z: number): number
  /** the edit at a position (undefined: the block is as generated) */
  editAt(x: number, y: number, z: number): number | undefined
}

const DIR6 = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1]
] as const

/** is there heat beside (x, y, z) (the four sides, above, below)? */
export const heatNear = (w: { getBlock(x: number, y: number, z: number): number }, x: number, y: number, z: number) => {
  for (const [dx, dy, dz] of DIR6) if (isHeat(w.getBlock(x + dx, y + dy, z + dz))) return true
  return false
}

/**
 * What moss at (x, y, z) drinks: the cells to dry as x, y, z triples (the poured sources first, then the
 * nearest first; empty when no water touches it), or 'sea' when that water is joined to the world's own.
 * One breadth-first walk through the water (it runs when moss is put down or water comes to it, not
 * every frame).
 */
export const soakCells = (w: SoakWorld, x: number, y: number, z: number): number[] | 'sea' => {
  // cells seen, by their offset from the moss (6 bits an axis: a path of 24 stays within 24 of it)
  const seen = new Set<number>()
  const key = (cx: number, cy: number, cz: number) => (cx - x + 32) | ((cy - y + 32) << 6) | ((cz - z + 32) << 12)
  // the walk: x, y, z, path length
  const q: number[] = []
  const look = (cx: number, cy: number, cz: number, d: number) => {
    if (cy < 0 || cy >= HEIGHT) return
    const k = key(cx, cy, cz)
    if (seen.has(k)) return
    seen.add(k)
    // (a browser's unloaded chunk reads as a block of its own, not water; the server generates it)
    if (!isWater(w.getBlock(cx, cy, cz))) return
    q.push(cx, cy, cz, d)
  }
  seen.add(key(x, y, z))
  for (const [dx, dy, dz] of DIR6) look(x + dx, y + dy, z + dz, 1)
  const sources: number[] = []
  const rest: number[] = []
  for (let i = 0; i < q.length && i < SOAK_LOOK * 4; i += 4) {
    const cx = q[i]
    const cy = q[i + 1]
    const cz = q[i + 2]
    const d = q[i + 3]
    const edit = w.editAt(cx, cy, cz)
    // the world's own water: all of it is the sea's
    if (edit === undefined) return 'sea'
    if (edit === B.water) sources.push(cx, cy, cz)
    else rest.push(cx, cy, cz)
    if (d < SOAK_PATH) for (const [dx, dy, dz] of DIR6) look(cx + dx, cy + dy, cz + dz, d + 1)
  }
  const out = sources.length ? sources.concat(rest) : rest
  return out.length > SOAK_MOST * 3 ? out.slice(0, SOAK_MOST * 3) : out
}
