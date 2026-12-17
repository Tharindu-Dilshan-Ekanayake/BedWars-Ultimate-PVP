/**
 * Wood types. Each one gives seven blocks (log, stripped log, wood, stripped wood, leaves, planks,
 * sapling), their recipes, charcoal, fuel, leaf drops and a tree shape (templates.ts, sim/trees.ts).
 * Ids never change: the first three types keep their old log / leaves / planks ids.
 */
import { B, TINT_BIRCH, TINT_FOLIAGE, TINT_NONE, TINT_SPRUCE } from '../ids.ts'
import type { WoodData } from '../types.ts'

/** a new wood type's 7 ids from its log id (ids.ts keeps them in this order) */
const ids = (log: number) => ({ log, leaves: log + 1, planks: log + 2, strippedLog: log + 3, wood: log + 4, strippedWood: log + 5, sapling: log + 6 })

export const WOODS: WoodData[] = [
  // Java: 0.5 % apples from oak leaves
  {
    id: 'oak',
    log: B.oak_log,
    leaves: B.oak_leaves,
    planks: B.oak_planks,
    strippedLog: B.stripped_oak_log,
    wood: B.oak_wood,
    strippedWood: B.stripped_oak_wood,
    sapling: B.oak_sapling,
    leavesTint: TINT_FOLIAGE,
    leafExtras: [{ item: 'apple', chance: 0.005 }],
    tree: 'round',
    height: [4, 6]
  },
  {
    id: 'birch',
    log: B.birch_log,
    leaves: B.birch_leaves,
    planks: B.birch_planks,
    strippedLog: B.stripped_birch_log,
    wood: B.birch_wood,
    strippedWood: B.stripped_birch_wood,
    sapling: B.birch_sapling,
    leavesTint: TINT_BIRCH,
    tree: 'round',
    height: [5, 7]
  },
  {
    id: 'spruce',
    log: B.spruce_log,
    leaves: B.spruce_leaves,
    planks: B.spruce_planks,
    strippedLog: B.stripped_spruce_log,
    wood: B.spruce_wood,
    strippedWood: B.stripped_spruce_wood,
    sapling: B.spruce_sapling,
    leavesTint: TINT_SPRUCE,
    tree: 'cone',
    height: [6, 9]
  },
  // new types: maple (orange crowns, forests), willow (drooping, by water), palm (beaches, coconuts),
  // jacaranda (purple umbrella crowns, warm plains), redwood (very tall, cold forests)
  { id: 'maple', ...ids(B.maple_log), leavesTint: TINT_NONE, tree: 'wide', height: [5, 7] },
  { id: 'willow', ...ids(B.willow_log), leavesTint: TINT_FOLIAGE, tree: 'willow', height: [4, 6] },
  { id: 'palm', ...ids(B.palm_log), leavesTint: TINT_FOLIAGE, leafExtras: [{ item: 'coconut', chance: 0.04 }], tree: 'palm', height: [5, 8] },
  { id: 'jacaranda', ...ids(B.jacaranda_log), leavesTint: TINT_NONE, tree: 'umbrella', height: [4, 5] },
  { id: 'redwood', ...ids(B.redwood_log), leavesTint: TINT_SPRUCE, tree: 'giant', height: [12, 17] }
]
