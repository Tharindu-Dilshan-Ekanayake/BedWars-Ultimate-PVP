/**
 * Crops, flowers and the other wild plants, plus how much of everything natural the world generator
 * scatters (NATURE). Tune the numbers here; sim/worldgen.ts only reads them.
 */
import { B } from '../ids.ts'
import type { CropData, FlowerData } from '../types.ts'

/** Java-like timing: wheat ripens in ~6 minutes on wet farmland (45 s a stage, 8 stages) */
export const CROPS: CropData[] = [
  { id: 'wheat', base: B.wheat_0, stages: 8, ripeLoot: 'blocks/wheat_ripe', unripeLoot: 'blocks/wheat_unripe', seconds: 45, texture: 'wheat_stage' },
  { id: 'carrots', base: B.carrots_0, stages: 4, ripeLoot: 'blocks/carrots_ripe', unripeLoot: 'drop/carrot', seconds: 80, texture: 'carrots_stage' },
  { id: 'potatoes', base: B.potatoes_0, stages: 4, ripeLoot: 'blocks/potatoes_ripe', unripeLoot: 'drop/potato', seconds: 80, texture: 'potatoes_stage' },
  { id: 'beetroots', base: B.beetroots_0, stages: 4, ripeLoot: 'blocks/beetroots_ripe', unripeLoot: 'drop/beetroot_seeds', seconds: 90, texture: 'beetroots_stage' }
]

/** wild flowers (each will give a dye colour in the building phase) */
export const FLOWERS: FlowerData[] = [
  { id: 'rose', block: B.rose, biomes: ['plains', 'forest'] },
  { id: 'marigold', block: B.rose + 1, biomes: ['plains'] },
  { id: 'buttercup', block: B.rose + 2, biomes: ['plains', 'mountains'] },
  { id: 'clover', block: B.rose + 3, biomes: ['plains', 'forest'] },
  { id: 'bluebell', block: B.rose + 4, biomes: ['forest'] },
  { id: 'lavender', block: B.rose + 5, biomes: ['plains', 'mountains'] },
  { id: 'daisy', block: B.rose + 6, biomes: ['plains', 'forest', 'mountains'] },
  { id: 'foxglove', block: B.rose + 7, biomes: ['forest'] }
]

/**
 * World generation amounts. Two kinds of numbers: chances (per surface column, or per chunk for
 * trees) and noise thresholds for patches (red sand ... obsidian, flower patches: the noise runs
 * from about -0.7 to 0.7, so a higher threshold means fewer, smaller patches).
 */
export const NATURE = {
  /** the deep layer: stone below about y 10 (6..14, wavy) is basalt */
  basaltTop: 10,
  basaltWave: 4,
  /** rock blobs inside stone: blobs per chunk, height range, blob radius */
  rocks: [
    { block: B.granite, attempts: 3, minY: 1, maxY: 70, radius: 3 },
    { block: B.marble, attempts: 2, minY: 20, maxY: 110, radius: 3 },
    { block: B.limestone, attempts: 2, minY: 30, maxY: 80, radius: 3 }
  ],
  /** patch thresholds: red sand in deserts, clay on shallow sea floor, mud in wet lowland, moss in
   *  forests, packed ice on peaks, obsidian crust on lava pools */
  redSand: 0.25,
  clay: 0.35,
  mud: 0.2,
  moss: 0.45,
  packedIce: 0.3,
  obsidian: 0.3,
  /** flowers: patch threshold, then the chance a column inside a patch has a flower */
  flowerPatches: 0.3,
  flowerDensity: 0.14,
  mushrooms: 0.004,
  dryShrubs: 0.008,
  berryBushes: 0.002,
  /** reeds beside water (share of shore columns), up to 3 tall */
  reeds: 0.15,
  pumpkins: 0.0008,
  melons: 0.0006,
  wildCarrots: 0.0015,
  wildPotatoes: 0.0015,
  /** extra trees of the new wood types (per chunk) */
  palms: 0.4,
  forestExtras: 2,
  plainsExtras: 0.35,
  redwoods: 0.35
}
