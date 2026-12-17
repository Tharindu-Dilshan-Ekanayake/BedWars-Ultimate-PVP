/**
 * Tree shapes, shared by the world generator (natural trees) and the session (saplings growing).
 * A shape writes blocks through `set`; `overwrite` = the trunk, which may replace leaves (the leaves
 * themselves only go into air). The round (oak, birch) and cone (spruce) shapes are exactly the ones
 * older worlds were generated with.
 */
import { B } from './content/ids.ts'
import type { WoodData } from './content/types.ts'
import { hash3 } from './random.ts'

export type TreeSetter = (x: number, y: number, z: number, id: number, overwrite: boolean) => void

const SPRUCE_RADII = [1, 1, 2, 1, 2, 3, 2, 3, 2, 3]
const REDWOOD_RADII = [0, 1, 1, 2, 1, 2, 2, 3, 2, 3, 3, 2, 3, 2]

/** a disc of leaves at height y (radius r, `round` trims it to a circle), optionally without the centre */
const disc = (set: TreeSetter, x: number, y: number, z: number, r: number, leaf: number, keepCentre: boolean, round = r * r + 1) => {
  for (let dz = -r; dz <= r; dz++)
    for (let dx = -r; dx <= r; dx++) {
      if (dx * dx + dz * dz > round) continue
      if (!keepCentre && dx === 0 && dz === 0) continue
      set(x + dx, y, z + dz, leaf, false)
    }
}

/**
 * Write a tree of `wood` whose trunk starts at (x, base, z) and is `height` logs tall. `seed` varies
 * the details (missing corners, hanging strands); the same seed gives the same tree.
 */
export const buildTree = (wood: WoodData, x: number, base: number, z: number, height: number, seed: number, set: TreeSetter) => {
  const log = wood.log
  const leaf = wood.leaves
  const top = base + height - 1
  for (let y = base; y <= top; y++) set(x, y, z, log, true)

  switch (wood.tree) {
    case 'cone': {
      // layered cone: radii from the top down, single leaf above the trunk
      set(x, top + 1, z, leaf, false)
      for (let s = 0; s <= height - 3; s++) disc(set, x, top - s, z, SPRUCE_RADII[Math.min(s, SPRUCE_RADII.length - 1)], leaf, false)
      return
    }
    case 'giant': {
      // redwood: a tall bare trunk, a narrow cone on the upper half
      set(x, top + 1, z, leaf, false)
      set(x, top + 2, z, leaf, false)
      const crown = Math.floor(height * 0.55)
      for (let s = 0; s <= crown; s++) {
        const r = REDWOOD_RADII[Math.min(s, REDWOOD_RADII.length - 1)]
        if (r > 0) disc(set, x, top - s, z, r, leaf, false)
      }
      return
    }
    case 'wide': {
      // maple: a broad round crown
      for (let dy = -3; dy <= 1; dy++) {
        const y = top + dy + 1
        const r = dy <= -2 ? 3 : dy === -1 ? 3 : dy === 0 ? 2 : 1
        const round = dy <= -2 ? 10 : dy === -1 ? 8 : dy === 0 ? 5 : 1
        for (let dz = -r; dz <= r; dz++)
          for (let dx = -r; dx <= r; dx++) {
            const d = dx * dx + dz * dz
            if (d > round) continue
            if (d >= round - 1 && (hash3(seed, x + dx, z + dz, 991 + dy) & 3) === 0) continue
            if (dx === 0 && dz === 0 && dy < 1) continue
            set(x + dx, y, z + dz, leaf, false)
          }
      }
      return
    }
    case 'willow': {
      // a round crown with strands of leaves hanging down from its rim
      disc(set, x, top + 1, z, 2, leaf, true, 5)
      disc(set, x, top, z, 3, leaf, false, 9)
      disc(set, x, top - 1, z, 3, leaf, false, 9)
      for (let dz = -3; dz <= 3; dz++)
        for (let dx = -3; dx <= 3; dx++) {
          const d = dx * dx + dz * dz
          if (d < 5 || d > 9) continue
          const h = hash3(seed, x + dx, z + dz, 977)
          if ((h & 1) === 0) continue
          const len = 1 + ((h >>> 3) % 4)
          for (let k = 1; k <= len; k++) set(x + dx, top - 1 - k, z + dz, leaf, false)
        }
      return
    }
    case 'palm': {
      // fronds: four long arms and four short diagonal ones, drooping at the tips
      set(x, top + 1, z, leaf, false)
      for (const [ax, az] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        set(x + ax, top + 1, z + az, leaf, false)
        set(x + 2 * ax, top + 1, z + 2 * az, leaf, false)
        set(x + 3 * ax, top, z + 3 * az, leaf, false)
        set(x + 3 * ax, top - 1, z + 3 * az, leaf, false)
      }
      for (const [ax, az] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        set(x + ax, top + 1, z + az, leaf, false)
        set(x + 2 * ax, top, z + 2 * az, leaf, false)
      }
      return
    }
    case 'umbrella': {
      // jacaranda: a flat, wide crown
      disc(set, x, top, z, 3, leaf, false, 10)
      disc(set, x, top + 1, z, 2, leaf, true, 5)
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) if ((hash3(seed, x + dx, z + dz, 983) & 1) === 0) set(x + dx, top - 1, z + dz, leaf, false)
      return
    }
    default: {
      // round (oak / birch): two wide layers, two narrow layers, random corners (Java style)
      for (let dy = -3; dy <= 0; dy++) {
        const y = top + dy + 1
        const radius = dy < -1 ? 2 : 1
        for (let dz = -radius; dz <= radius; dz++)
          for (let dx = -radius; dx <= radius; dx++) {
            const corner = Math.abs(dx) === radius && Math.abs(dz) === radius
            if (corner && (dy === 0 || (hash3(seed, x + dx * 31 + dy, z + dz * 17, 991) & 1) === 0)) continue
            if (dy === 0 && radius === 1 && corner) continue
            set(x + dx, y, z + dz, leaf, false)
          }
      }
    }
  }
}

/** a cactus column (world generation) */
export const buildCactus = (x: number, base: number, z: number, height: number, set: TreeSetter) => {
  for (let i = 0; i < height; i++) set(x, base + i, z, B.cactus, true)
}
