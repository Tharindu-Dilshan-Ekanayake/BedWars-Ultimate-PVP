/**
 * What a removed block becomes, on its own (no GameSession): the browser shows a break at once with
 * it, and the browser must not load the whole session for that.
 */
import { B, BREAKS_INTO } from './blocks.ts'
import { waterWants } from './water.ts'

/**
 * what a removed block becomes: what it breaks into (ice: water), else what the water around would
 * make of an empty cell there (water.ts: falling from above, flowing in from the side, a source between
 * two sources), else air. The same answer in the browser (it shows the break at once) and the sim.
 */
export const removalResult = (w: { getBlock(x: number, y: number, z: number): number }, x: number, y: number, z: number) => {
  const into = BREAKS_INTO[w.getBlock(x, y, z)]
  if (into >= 0) return into
  const empty = { getBlock: (bx: number, by: number, bz: number) => (bx === x && by === y && bz === z ? B.air : w.getBlock(bx, by, bz)) }
  return waterWants(empty, x, y, z)
}
