/**
 * Players' asks (2026-12): autumn colours. In the autumn forest (generation 5 on: worldgen.ts) oaks
 * wear red crowns and birches golden ones (maples were orange already). They are leaves like any
 * other (they fall when their tree is cut, sim/blocks.ts LEAVES) and drop the plain tree's sapling.
 */
import { B } from '../ids.ts'
import { SAPLING_CHANCE, cube } from '../templates.ts'
import type { BlockData, LootTable } from '../types.ts'

const leaves = { opaque: false, cullSame: true, lightOpacity: 1, hardness: 0.2, sound: 'leaf' as const }

export const AUTUMN_BLOCKS: BlockData[] = [
  { id: B.red_oak_leaves, name: 'red_oak_leaves', faces: cube('red_oak_leaves'), ...leaves, loot: 'blocks/red_oak_leaves' },
  { id: B.golden_birch_leaves, name: 'golden_birch_leaves', faces: cube('golden_birch_leaves'), ...leaves, loot: 'blocks/golden_birch_leaves' }
]

export const AUTUMN_LOOT: LootTable[] = [
  { id: 'blocks/red_oak_leaves', entries: [{ item: 'oak_sapling', chance: SAPLING_CHANCE }, { item: 'apple', chance: 0.005 }] },
  { id: 'blocks/golden_birch_leaves', entries: [{ item: 'birch_sapling', chance: SAPLING_CHANCE }] }
]
