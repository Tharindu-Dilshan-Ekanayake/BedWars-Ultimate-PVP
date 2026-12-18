/**
 * Original block textures, painted in code (16 x 16, no image files): seeded noise that tiles at
 * 16 px, cells, bands and small shapes, shaded like pixel art. Textures the shader tints by biome
 * (grass tops, leaves, short grass) are painted grey; the rest carry their own colours.
 * atlas.ts draws these into the terrain atlas once at startup (well under a millisecond each).
 */
export type Rgb = [number, number, number]

/** deterministic hash -> [0, 1) */
export const hash = (x: number, y: number, s: number) => {
  let h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}
const wrap = (v: number, n = 16) => ((v % n) + n) % n
const smooth = (t: number) => t * t * (3 - 2 * t)
/** value noise that tiles at 16 px (cell must divide 16) */
const vnoise = (x: number, y: number, cell: number, seed: number) => {
  const n = 16 / cell
  const gx = Math.floor(x / cell)
  const gy = Math.floor(y / cell)
  const fx = smooth(x / cell - gx)
  const fy = smooth(y / cell - gy)
  const h = (i: number, j: number) => hash(wrap(i, n), wrap(j, n), seed)
  const a = h(gx, gy) + (h(gx + 1, gy) - h(gx, gy)) * fx
  const b = h(gx, gy + 1) + (h(gx + 1, gy + 1) - h(gx, gy + 1)) * fx
  return a + (b - a) * fy
}
/** layered noise in [0, 1) */
export const fbm = (x: number, y: number, seed: number) => 0.5 * vnoise(x, y, 8, seed) + 0.32 * vnoise(x, y, 4, seed + 1) + 0.18 * hash(x, y, seed + 2)

export const shade = (c: Rgb, f: number): Rgb => [Math.min(255, Math.max(0, c[0] * f)), Math.min(255, Math.max(0, c[1] * f)), Math.min(255, Math.max(0, c[2] * f))]
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
const grey = (v: number): Rgb => [v, v, v]

/** a 16 x 16 RGBA tile */
export class Tile {
  data = new Uint8ClampedArray(16 * 16 * 4)
  set(x: number, y: number, c: Rgb, a = 255) {
    if (x < 0 || y < 0 || x > 15 || y > 15) return
    const i = (y * 16 + x) * 4
    this.data[i] = c[0]
    this.data[i + 1] = c[1]
    this.data[i + 2] = c[2]
    this.data[i + 3] = a
  }
  get(x: number, y: number): Rgb {
    const i = (wrap(y) * 16 + wrap(x)) * 4
    return [this.data[i], this.data[i + 1], this.data[i + 2]]
  }
  each(f: (x: number, y: number) => Rgb | null) {
    for (let y = 0; y < 16; y++)
      for (let x = 0; x < 16; x++) {
        const c = f(x, y)
        if (c) this.set(x, y, c)
        else this.set(x, y, [0, 0, 0], 0)
      }
  }
}

/** nearest / second nearest seeded points (wrapping), for cobble, gravel, bricks of stone */
const cells = (count: number, seed: number) => {
  const pts: [number, number][] = []
  for (let k = 0; k < count; k++) pts.push([hash(k, 1, seed) * 16, hash(k, 2, seed) * 16])
  return (x: number, y: number) => {
    let d1 = 1e9
    let d2 = 1e9
    let id = 0
    let cx = 0
    let cy = 0
    for (let k = 0; k < pts.length; k++) {
      for (const ox of [-16, 0, 16])
        for (const oy of [-16, 0, 16]) {
          const dx = x + 0.5 - (pts[k][0] + ox)
          const dy = y + 0.5 - (pts[k][1] + oy)
          const d = Math.sqrt(dx * dx + dy * dy)
          if (d < d1) {
            d2 = d1
            d1 = d
            id = k
            cx = dx
            cy = dy
          } else if (d < d2) d2 = d
        }
    }
    return { d1, d2, id, dx: cx, dy: cy }
  }
}

// ------------------------------------------------------------ ground

const STONE: Rgb = [124, 124, 128]
// content phase 9
const CINDER: Rgb = [128, 50, 46]
const BRASS: Rgb = [200, 160, 70]
/** the alembic's round stone plate seen from above; the flasks' mouths (glowing while it brews) */
const alembicTop = (x: number, y: number, on: boolean): Rgb | null => {
  const flask = [[3.5, 7.5], [12.5, 7.5], [7.5, 12.5]].some(([cx, cy]) => Math.hypot(x - cx, y - cy) < 1.6)
  if (flask) return on ? [200, 140, 255] : [190, 214, 240]
  if (Math.hypot(x - 7.5, y - 7.5) < 1.2) return shade(BRASS, 1.1)
  return shade(CINDER, 0.75 + hash(x, y, 1304) * 0.15)
}
// content phase 8
const AZURE: Rgb = [72, 150, 236]
const ALTAR_STONE: Rgb = [62, 60, 72]
const GRIT: Rgb = [150, 146, 140]
const ANVIL_IRON: Rgb = [92, 92, 100]
/** an anvil's working face: polished in the middle; wear adds cracks (0 new, 1 chipped, 2 damaged) */
const anvilFace = (x: number, y: number, wear: number): Rgb => {
  const crack = wear > 0 && ((x + y * 2) % 11 === 0 || (wear > 1 && (x * 3 + y) % 7 === 0)) && hash(x, y, 1122) < 0.35 + wear * 0.25
  if (crack) return shade(ANVIL_IRON, 0.4)
  const mid = y >= 5 && y <= 10
  return shade(ANVIL_IRON, (mid ? 1.12 : 0.92) + hash(x, y, 1123) * 0.06)
}
const stoneAt = (x: number, y: number, seed = 31) => {
  const n = fbm(x, y, seed)
  let c = shade(STONE, 0.8 + n * 0.36)
  if (hash(x, y, seed + 9) > 0.94) c = shade(STONE, 0.7)
  return c
}
const DIRT: Rgb = [122, 86, 58]
const dirtAt = (x: number, y: number, seed = 41) => {
  const n = fbm(x, y, seed)
  const h = hash(x, y, seed + 5)
  if (h > 0.93) return shade(DIRT, 0.72)
  if (h < 0.05) return shade([150, 112, 80], 1)
  if (h > 0.885 && h < 0.9) return [118, 112, 104] as Rgb
  return shade(DIRT, 0.84 + n * 0.3)
}
const GRASS_SIDE: Rgb = [96, 138, 58]

const P: Record<string, (t: Tile) => void> = {
  stone: t => t.each((x, y) => stoneAt(x, y)),
  cobblestone: t => {
    const c = cells(11, 51)
    t.each((x, y) => {
      const v = c(x, y)
      if (v.d2 - v.d1 < 1.15) return shade(STONE, 0.5 + hash(x, y, 52) * 0.08)
      const base = 0.78 + hash(v.id, 0, 53) * 0.3
      // each stone lit from the top left
      const bevel = (-v.dx - v.dy) * 0.035
      return shade(STONE, base + bevel + hash(x, y, 54) * 0.06)
    })
  },
  bedrock: t =>
    t.each((x, y) => {
      const n = fbm(x, y, 61)
      if (n > 0.62) return grey(104 + hash(x, y, 62) * 20)
      if (n < 0.36) return grey(22 + hash(x, y, 63) * 12)
      return grey(58 + hash(x, y, 64) * 14)
    }),
  dirt: t => t.each((x, y) => dirtAt(x, y)),
  // grey: tinted green by the biome
  grass_block_top: t =>
    t.each((x, y) => {
      const n = fbm(x, y, 71)
      let v = 150 + n * 62
      if (hash(x, y, 72) > 0.86 && hash(x, y + 1, 72) > 0.4) v += 18
      if (hash(x, y, 73) > 0.95) v -= 30
      return grey(v)
    }),
  grass_block_side: t =>
    t.each((x, y) => {
      const depth = 3 + (hash(x, 0, 74) > 0.5 ? 1 : 0) + (hash(x, 1, 74) > 0.82 ? 1 : 0)
      if (y < depth) return shade(GRASS_SIDE, (y === depth - 1 ? 0.8 : 0.92) + hash(x, y, 75) * 0.16)
      return dirtAt(x, y)
    }),
  grass_block_snow: t =>
    t.each((x, y) => {
      const depth = 3 + (hash(x, 0, 76) > 0.45 ? 1 : 0) + (hash(x, 1, 76) > 0.8 ? 1 : 0)
      if (y < depth) return shade([238, 242, 248], y === depth - 1 ? 0.88 : 0.96 + hash(x, y, 77) * 0.04)
      return dirtAt(x, y)
    }),
  snow: t => t.each((x, y) => shade([236, 240, 247], 0.95 + fbm(x, y, 78) * 0.06 - (hash(x, y, 79) > 0.95 ? 0.06 : 0))),
  sand: t =>
    t.each((x, y) => {
      const h = hash(x, y, 81)
      if (h > 0.93) return [194, 178, 128] as Rgb
      if (h < 0.04) return [236, 226, 186] as Rgb
      return shade([218, 204, 158], 0.95 + fbm(x, y, 82) * 0.09)
    }),
  gravel: t => {
    const c = cells(16, 91)
    const tones: Rgb[] = [[132, 126, 122], [108, 102, 98], [152, 144, 136], [94, 90, 88], [138, 120, 100], [120, 118, 116]]
    t.each((x, y) => {
      const v = c(x, y)
      if (v.d2 - v.d1 < 0.9) return [70, 66, 64]
      return shade(tones[Math.floor(hash(v.id, 3, 92) * tones.length)], 0.92 + (-v.dx - v.dy) * 0.04 + hash(x, y, 93) * 0.06)
    })
  },
  sandstone: t =>
    t.each((x, y) => {
      const base: Rgb = [214, 198, 146]
      if (y <= 2) return shade(base, 0.9 + hash(x, y, 101) * 0.06)
      if (y >= 12) return shade(base, (hash(x, y, 102) > 0.8 ? 0.84 : 0.94) + hash(x, y, 103) * 0.05)
      if (y === 6 || y === 9) return shade(base, 0.9)
      return shade(base, 0.97 + vnoise(x, y, 4, 104) * 0.06)
    }),
  sandstone_top: t =>
    t.each((x, y) => {
      const base: Rgb = [218, 202, 150]
      if (x === 0 || y === 0 || x === 15 || y === 15) return shade(base, 0.86)
      return shade(base, 0.96 + fbm(x, y, 105) * 0.07)
    }),
  sandstone_bottom: t => t.each((x, y) => shade([210, 194, 142], (hash(x, y, 106) > 0.82 ? 0.85 : 0.94) + fbm(x, y, 107) * 0.08)),
  farmland: t => t.each((x, y) => furrow(x, y, [100, 70, 46], 111)),
  farmland_moist: t => t.each((x, y) => furrow(x, y, [70, 50, 36], 112))
}
const furrow = (x: number, y: number, base: Rgb, seed: number) => {
  const r = y % 4
  const f = r === 0 ? 0.68 : r === 1 ? 1.12 : 0.95
  return shade(base, f + fbm(x, y, seed) * 0.14 - (hash(x, y, seed + 1) > 0.94 ? 0.12 : 0))
}

// ------------------------------------------------------------ wood

type Wood = {
  bark: Rgb
  plank: Rgb
  ring: Rgb
  inner: Rgb
  seed: number
  /** colour of the sapling's leaves; untinted leaf colour (maple, jacaranda) */
  sapling: Rgb
  leaf?: Rgb
  style?: 'rings' | 'fibre' | 'strands'
  shape?: 'cone' | 'fronds'
}
const WOOD: Record<string, Wood> = {
  oak: { bark: [104, 80, 50], plank: [166, 130, 82], ring: [138, 104, 64], inner: [176, 140, 88], seed: 120, sapling: [72, 140, 48] },
  birch: { bark: [214, 212, 204], plank: [204, 184, 132], ring: [176, 156, 108], inner: [214, 196, 146], seed: 130, sapling: [120, 168, 72] },
  spruce: { bark: [70, 50, 32], plank: [112, 82, 52], ring: [92, 66, 40], inner: [124, 92, 58], seed: 140, sapling: [52, 104, 58], shape: 'cone' },
  // content phase 2
  maple: { bark: [96, 74, 62], plank: [186, 126, 86], ring: [150, 96, 62], inner: [198, 140, 98], seed: 150, leaf: [214, 96, 38], sapling: [214, 96, 38] },
  willow: { bark: [92, 88, 64], plank: [180, 170, 116], ring: [146, 136, 90], inner: [192, 182, 128], seed: 160, sapling: [96, 150, 64], style: 'strands' },
  palm: { bark: [150, 120, 82], plank: [204, 178, 124], ring: [168, 142, 98], inner: [214, 190, 136], seed: 170, sapling: [86, 150, 60], style: 'rings', shape: 'fronds' },
  jacaranda: { bark: [90, 70, 66], plank: [156, 108, 116], ring: [124, 84, 92], inner: [168, 122, 130], seed: 180, leaf: [156, 112, 210], sapling: [156, 112, 210] },
  redwood: { bark: [132, 60, 40], plank: [164, 86, 60], ring: [128, 62, 42], inner: [178, 100, 72], seed: 190, sapling: [52, 104, 58], style: 'fibre', shape: 'cone' }
}
const barkAt = (w: Wood, name: string, x: number, y: number) => {
  if (w.style === 'rings') {
    // palm: stacked rings with a diamond pattern
    const band = y % 4
    if (band === 0) return shade(w.bark, 0.7 + hash(x, y, w.seed) * 0.08)
    const diamond = Math.abs(((x + (y >> 2) * 2) % 4) - 1.5) + Math.abs(band - 2) < 1.6
    return shade(w.bark, (diamond ? 1.05 : 0.88) + hash(x, y, w.seed + 1) * 0.08)
  }
  if (w.style === 'fibre') {
    // redwood: deep fibrous furrows
    const furrow = hash(x, 0, w.seed + 2) > 0.55
    return shade(w.bark, (furrow ? 0.7 : 0.95) + vnoise(x, y, 4, w.seed + 3) * 0.12 + hash(x, y, w.seed + 4) * 0.05)
  }
  if (name === 'birch') {
    // pale bark with dark dashes
    const row = hash(0, y, w.seed + 1) > 0.62
    const start = Math.floor(hash(1, y, w.seed + 2) * 12)
    if (row && x >= start && x < start + 2 + Math.floor(hash(2, y, w.seed + 3) * 3)) return [44, 42, 40] as Rgb
    return shade(w.bark, 0.9 + vnoise(x, y, 4, w.seed + 4) * 0.12)
  }
  // grooves running down the trunk
  const col = vnoise(x, 0, 4, w.seed + 5)
  const groove = hash(x, 0, w.seed + 6) > 0.7 && hash(x, y >> 2, w.seed + 7) > 0.25
  return shade(w.bark, groove ? 0.68 : 0.86 + col * 0.24 + hash(x, y, w.seed + 8) * 0.06)
}
for (const [name, w] of Object.entries(WOOD)) {
  P[`${name}_log`] = t => t.each((x, y) => barkAt(w, name, x, y))
  P[`${name}_log_top`] = t =>
    t.each((x, y) => {
      if (x === 0 || y === 0 || x === 15 || y === 15) return barkAt(w, name, x, y)
      const d = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5)) + vnoise(x, y, 4, w.seed + 9) * 0.8
      return Math.floor(d) % 2 === 0 ? shade(w.inner, 0.95 + hash(x, y, w.seed + 10) * 0.08) : shade(w.ring, 0.95 + hash(x, y, w.seed + 11) * 0.06)
    })
  P[`${name}_planks`] = t => t.each((x, y) => plankAt(w, x, y))
  // grey: tinted by the biome / wood type; maple and jacaranda keep their own colours
  P[`${name}_leaves`] = t =>
    t.each((x, y) => {
      const h = hash(x, y, w.seed + 12)
      const needleLike = name === 'spruce' || name === 'redwood'
      if (h > (needleLike ? 0.86 : 0.8)) return null
      const n = fbm(x, y, w.seed + 13)
      const edge = hash(x + 1, y + 1, w.seed + 12) > 0.8 ? 0.82 : 1
      const needles = needleLike && (x + y) % 3 === 0 ? 0.88 : 1
      const strands = w.style === 'strands' && x % 3 === 1 ? 0.86 : 1
      const fronds = w.shape === 'fronds' && (x + 16 - y) % 5 === 0 ? 0.84 : 1
      const k = edge * needles * strands * fronds
      if (w.leaf) return shade(mix(w.leaf, [w.leaf[0] * 0.75, w.leaf[1] * 0.9, w.leaf[2] * 0.8], n), (0.82 + n * 0.3) * k)
      return grey((120 + n * 90) * k)
    })
  // stripped: the pale wood under the bark, with fibres
  P[`stripped_${name}_log`] = t =>
    t.each((x, y) => shade(w.inner, (hash(x, 0, w.seed + 20) > 0.75 ? 0.88 : 0.97) + vnoise(x, y, 4, w.seed + 21) * 0.08 + hash(x, y, w.seed + 22) * 0.03))
  P[`stripped_${name}_log_top`] = t =>
    t.each((x, y) => {
      const d = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5)) + vnoise(x, y, 4, w.seed + 9) * 0.8
      if (d > 7) return shade(w.inner, 0.9)
      return Math.floor(d) % 2 === 0 ? shade(w.inner, 0.97 + hash(x, y, w.seed + 23) * 0.06) : shade(w.ring, 1.04 + hash(x, y, w.seed + 24) * 0.05)
    })
  P[`${name}_sapling`] = t => sapling(t, w)
}

/** a young tree: thin stem, a leafy crown (cone for conifers, fronds for palms) */
function sapling(t: Tile, w: Wood) {
  t.each(() => null)
  const leaf = w.sapling
  for (let y = 9; y <= 15; y++) t.set(7, y, shade(w.bark, 0.9 + hash(7, y, w.seed + 30) * 0.15))
  for (let y = 0; y < 16; y++)
    for (let x = 0; x < 16; x++) {
      let inside = false
      if (w.shape === 'cone') inside = y >= 2 && y <= 11 && Math.abs(x - 7.5) <= (y - 1) * 0.45 && hash(x, y, w.seed + 31) > 0.12
      else if (w.shape === 'fronds') inside = y >= 3 && y <= 9 && (Math.abs(Math.abs(x - 7.5) - (9 - y) * 0.7) < 1 || (x >= 7 && x <= 8 && y <= 9))
      else inside = (x - 7.5) ** 2 / 26 + (y - 6) ** 2 / 18 <= 1 && hash(x, y, w.seed + 32) > 0.2
      if (inside) t.set(x, y, shade(leaf, 0.78 + hash(x, y, w.seed + 33) * 0.35 + (y < 5 ? 0.08 : 0)))
    }
}
const plankAt = (w: Wood, x: number, y: number) => {
  const board = y >> 2
  if ((y & 3) === 3) return shade(w.plank, 0.66)
  const joint = (board * 7 + 3) % 16
  if (x === joint) return shade(w.plank, 0.72)
  const grain = vnoise(x, y, 4, w.seed + 14 + board) * 0.1 + (hash(x >> 2, y, w.seed + 15) > 0.85 ? -0.06 : 0)
  return shade(w.plank, 0.9 + hash(board, 0, w.seed + 16) * 0.1 + grain)
}

// ------------------------------------------------------------ crafted blocks

const QUARTZ: Rgb = [232, 226, 218]
Object.assign(P, {
  quartz_block_side: (t: Tile) => t.each((x, y) => shade(QUARTZ, 0.94 + vnoise(x, y, 8, 151) * 0.06 + (hash(x, 0, 152) > 0.85 ? -0.04 : 0))),
  quartz_block_top: (t: Tile) =>
    t.each((x, y) => {
      if (x === 0 || y === 0 || x === 15 || y === 15) return shade(QUARTZ, 0.84)
      if (x === 1 || y === 1) return shade(QUARTZ, 1.04)
      return shade(QUARTZ, 0.95 + vnoise(x, y, 8, 153) * 0.05)
    }),
  // a frame and two glints; the middle is see-through
  glass: (t: Tile) =>
    t.each((x, y) => {
      if (x === 0 || y === 0 || x === 15 || y === 15) return [196, 216, 226]
      if ((x + y === 7 || x + y === 8) && x >= 2 && x <= 6) return [236, 246, 252]
      if (x + y === 20 && x >= 9 && x <= 13) return [226, 240, 248]
      return null
    }),
  stone_bricks: (t: Tile) =>
    t.each((x, y) => {
      const row = y >> 2
      const off = row % 2 === 0 ? 0 : 4
      if ((y & 3) === 3 || ((x + off) & 7) === 7) return shade(STONE, 0.56)
      const brick = Math.floor((x + off) / 8) + row * 3
      const lx = (x + off) & 7
      const ly = y & 3
      const bevel = lx === 0 || ly === 0 ? 0.1 : lx === 6 || ly === 2 ? -0.08 : 0
      return shade(STONE, 0.86 + hash(brick, 1, 161) * 0.14 + bevel + hash(x, y, 162) * 0.05)
    }),
  // a tabletop carved into a 3 x 3 grid with metal corners
  crafting_table_top: (t: Tile) =>
    t.each((x, y) => {
      if (x === 0 || y === 0 || x === 15 || y === 15) return shade(WOOD.oak.plank, 0.6)
      if ((x <= 2 && y <= 2) || (x >= 13 && y <= 2) || (x <= 2 && y >= 13) || (x >= 13 && y >= 13)) return x === y || x + y === 15 ? [150, 150, 158] : [196, 196, 204]
      if ((x === 5 || x === 10) && y >= 3 && y <= 12) return shade(WOOD.oak.plank, 0.68)
      if ((y === 5 || y === 10) && x >= 3 && x <= 12) return shade(WOOD.oak.plank, 0.68)
      return plankAt(WOOD.oak, x, y + 1)
    }),
  crafting_table_side: (t: Tile) =>
    t.each((x, y) => {
      if (y <= 2) return shade(WOOD.oak.plank, y === 2 ? 0.62 : 1.02)
      if (x <= 1 || x >= 14) return shade(WOOD.oak.bark, 0.9 + hash(x, y, 171) * 0.12)
      return plankAt(WOOD.oak, x, y)
    }),
  // the front: a hammer hanging on the board
  crafting_table_front: (t: Tile) =>
    t.each((x, y) => {
      if (y <= 2) return shade(WOOD.oak.plank, y === 2 ? 0.62 : 1.02)
      if (x <= 1 || x >= 14) return shade(WOOD.oak.bark, 0.9 + hash(x, y, 172) * 0.12)
      if (y >= 5 && y <= 7 && x >= 5 && x <= 10) return y === 5 ? [196, 196, 204] : [128, 128, 136]
      if (x >= 7 && x <= 8 && y >= 8 && y <= 13) return x === 7 ? [118, 82, 44] : [86, 58, 30]
      return plankAt(WOOD.oak, x, y)
    }),
  furnace_side: (t: Tile) => t.each((x, y) => smallBrick(x, y, 181)),
  furnace_top: (t: Tile) =>
    t.each((x, y) => {
      if (x === 0 || y === 0 || x === 15 || y === 15) return shade(STONE, 0.66)
      return shade(STONE, 0.96 + vnoise(x, y, 4, 182) * 0.1)
    }),
  furnace_front: (t: Tile) => t.each((x, y) => furnaceFront(x, y, false)),
  furnace_front_on: (t: Tile) => t.each((x, y) => furnaceFront(x, y, true)),
  cactus_side: (t: Tile) =>
    t.each((x, y) => {
      const rib = x % 4
      let c = shade([72, 132, 52], rib === 1 ? 1.14 : rib === 3 ? 0.78 : 0.96)
      if (rib === 1 && (y + x) % 5 === 0) c = [214, 220, 170]
      return shade(c, 0.96 + hash(x, y, 191) * 0.08)
    }),
  cactus_top: (t: Tile) =>
    t.each((x, y) => {
      const d = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5))
      if (d < 1.5) return [222, 196, 92]
      return shade([86, 148, 62], d > 6.5 ? 0.8 : Math.floor(d) % 3 === 0 ? 1.1 : 0.96)
    }),
  cactus_bottom: (t: Tile) => t.each((x, y) => shade([170, 168, 110], 0.92 + fbm(x, y, 192) * 0.1)),
  // a stick (texels x 7-8, rows 8-15) with a flame on top (rows 6-7); the rest is see-through
  torch: (t: Tile) =>
    t.each((x, y) => {
      if (x < 7 || x > 8 || y < 6) return null
      if (y === 6) return x === 7 ? [255, 246, 196] : [255, 214, 92]
      if (y === 7) return x === 7 ? [255, 176, 52] : [232, 120, 30]
      return x === 7 ? [128, 92, 52] : [92, 64, 34]
    }),
  // grey blades (tinted by the biome), see-through between them
  short_grass: (t: Tile) => {
    t.each(() => null)
    for (let k = 0; k < 9; k++) {
      const x0 = 1 + Math.floor(hash(k, 1, 201) * 14)
      const h = 6 + Math.floor(hash(k, 2, 201) * 8)
      const lean = hash(k, 3, 201) > 0.5 ? 1 : -1
      for (let i = 0; i < h; i++) {
        const x = x0 + (i > h * 0.6 ? lean : 0)
        t.set(x, 15 - i, grey(140 + (i / h) * 70 + hash(k, i, 202) * 20))
      }
    }
  }
})

const smallBrick = (x: number, y: number, seed: number) => {
  const row = y >> 2
  const off = row % 2 ? 3 : 0
  if ((y & 3) === 3 || (x + off) % 6 === 5) return shade(STONE, 0.58)
  const brick = Math.floor((x + off) / 6) + row * 4
  return shade(STONE, 0.84 + hash(brick, 2, seed) * 0.16 + hash(x, y, seed + 1) * 0.06)
}
const furnaceFront = (x: number, y: number, lit: boolean) => {
  // an arched mouth: columns 4-11, rows 7-13, the top corners rounded
  const inMouth = x >= 4 && x <= 11 && y >= 7 && y <= 13 && !(y === 7 && (x === 4 || x === 11))
  if (inMouth) {
    if (!lit) return (y === 12 && x % 2 === 0 ? [70, 66, 64] : [28, 26, 26]) as Rgb
    const glow = 1 - Math.min(1, Math.hypot(x - 7.5, y - 11) / 5)
    const ember = hash(x, y, 211) > 0.8 ? 0.15 : 0
    return mix([176, 50, 18], [255, 214, 96], Math.min(1, glow + ember))
  }
  if (y === 6 && x >= 4 && x <= 11) return shade(STONE, 0.6)
  if (y <= 2) return shade(STONE, y === 2 ? 0.62 : 1.04)
  return smallBrick(x, y, 212)
}

// ------------------------------------------------------------ firethorn (4 stages; content phase 9)

for (let stage = 0; stage < 4; stage++) {
  P[`firethorn_stage${stage}`] = t => {
    t.each(() => null)
    const h = 4 + stage * 3
    for (const [k, x] of [2, 6, 9, 13].entries()) {
      const hh = h - Math.floor(hash(k, stage, 1311) * 2)
      for (let i = 0; i < hh; i++) {
        const xx = x + (i % 4 === 2 ? (k % 2 ? 1 : -1) : 0)
        t.set(xx, 15 - i, shade(stage === 3 ? [190, 36, 30] : [130, 48, 40], 0.8 + (i / hh) * 0.35))
        // thorns, and the ripe buds glow
        if (i % 3 === 1 && xx + 1 < 16) t.set(xx + 1, 15 - i, [90, 26, 22])
      }
      if (stage === 3) t.set(x, 15 - hh, [255, 160, 60])
    }
  }
}

// ------------------------------------------------------------ wheat (8 stages)

for (let stage = 0; stage < 8; stage++) {
  P[`wheat_stage${stage}`] = t => {
    t.each(() => null)
    const height = 3 + Math.round(stage * 1.65)
    const green: Rgb = [84, 150, 52]
    const gold: Rgb = [218, 186, 82]
    const colour = stage >= 7 ? gold : mix(green, [176, 178, 70], Math.max(0, stage - 3) / 4)
    for (const [k, x] of [1, 4, 7, 10, 13].entries()) {
      const h = height - Math.floor(hash(k, stage, 221) * 2)
      for (let i = 0; i < h; i++) t.set(x + (i > h - 3 && k % 2 ? 1 : 0), 15 - i, shade(colour, 0.85 + (i / h) * 0.3))
      // the ears of grain on ripening wheat
      if (stage >= 5) for (let i = h - 3; i < h; i++) t.set(x + 1, 15 - i, shade(stage >= 7 ? [240, 212, 112] : colour, 1.05))
    }
  }
}

// ------------------------------------------------------------ content phase 2: rocks, ground, plants

/** the ice's glints: start pixel and length, running up and right (wrapping: they cross tile edges) */
const ICE_GLINTS: [number, number, number][] = [
  [2, 6, 5],
  [9, 1, 3],
  [11, 12, 4]
]

const speckled = (base: Rgb, dark: Rgb, light: Rgb, seed: number, x: number, y: number) => {
  const h = hash(x, y, seed)
  const c = h > 0.86 ? light : h < 0.16 ? dark : base
  return shade(c, 0.93 + vnoise(x, y, 4, seed + 1) * 0.12)
}
Object.assign(P, {
  granite: (t: Tile) => t.each((x, y) => speckled([150, 106, 92], [104, 72, 64], [196, 158, 142], 301, x, y)),
  marble: (t: Tile) =>
    t.each((x, y) => {
      const v = Math.abs(Math.sin((x * 0.55 + y * 0.85 + fbm(x, y, 311) * 7) * 0.9))
      return v < 0.13 ? shade([150, 152, 160], 0.95 + hash(x, y, 312) * 0.08) : shade([228, 226, 220], 0.95 + vnoise(x, y, 8, 313) * 0.06)
    }),
  limestone: (t: Tile) =>
    t.each((x, y) => {
      const band = (y + Math.floor(vnoise(x, 0, 8, 321) * 3)) % 5 === 0 ? 0.93 : 1
      const pit = hash(x, y, 322) > 0.93 ? 0.8 : 1
      return shade([208, 196, 160], band * pit * (0.95 + hash(x, y, 323) * 0.07))
    }),
  basalt: (t: Tile) =>
    t.each((x, y) => {
      const seam = x % 4 === 0 || (x % 4 === 2 && hash(x, y >> 2, 331) > 0.7)
      return shade([66, 66, 72], (seam ? 0.72 : 0.96) + vnoise(x, y, 4, 332) * 0.1 + hash(x, y, 333) * 0.05)
    }),
  basalt_top: (t: Tile) => {
    const c = cells(6, 341)
    t.each((x, y) => {
      const { d1, d2 } = c(x, y)
      return shade([72, 72, 78], d2 - d1 < 1.1 ? 0.66 : 0.95 + hash(x, y, 342) * 0.08)
    })
  },
  clay: (t: Tile) => t.each((x, y) => shade([160, 166, 180], (hash(x, y, 351) > 0.94 ? 0.9 : 0.97) + vnoise(x, y, 8, 352) * 0.06)),
  mud: (t: Tile) =>
    t.each((x, y) => {
      const h = hash(x, y, 361)
      return shade(h > 0.92 ? [104, 88, 76] : [74, 58, 48], (h < 0.1 ? 0.8 : 0.95) + vnoise(x, y, 4, 362) * 0.1)
    }),
  red_sand: (t: Tile) => t.each((x, y) => shade([198, 106, 54], (hash(x, y, 371) > 0.85 ? 1.08 : hash(x, y, 372) < 0.12 ? 0.86 : 0.97) + fbm(x, y, 373) * 0.05)),
  moss_block: (t: Tile) =>
    t.each((x, y) => {
      const h = hash(x, y, 381)
      return shade(h > 0.8 ? [122, 164, 72] : [84, 126, 48], (0.85 + fbm(x, y, 382) * 0.25) * (h < 0.08 ? 0.82 : 1))
    }),
  // Thirsty Moss: dry, pale moss full of little pores (a sponge); soaked, the same pores full of water
  // with a glint in each, the moss dark and wet
  thirsty_moss: (t: Tile) => {
    const c = cells(11, 1601)
    t.each((x, y) => {
      const { d1 } = c(x, y)
      const v = 0.9 + fbm(x, y, 1602) * 0.18
      if (d1 < 1.25) return shade([88, 98, 46], v * (d1 < 0.7 ? 0.8 : 1))
      if (d1 < 1.9) return shade([184, 196, 118], v)
      return shade(hash(x, y, 1603) > 0.85 ? [164, 180, 94] : [138, 156, 76], v)
    })
  },
  soaked_moss: (t: Tile) => {
    const c = cells(11, 1601)
    t.each((x, y) => {
      const { d1, dx, dy } = c(x, y)
      const v = 0.88 + fbm(x, y, 1602) * 0.16
      if (d1 < 1.25) return dx < -0.2 && dy < -0.2 ? [178, 214, 236] : shade([42, 84, 124], v)
      if (d1 < 1.9) return shade([88, 142, 86], v)
      return shade(hash(x, y, 1603) > 0.85 ? [76, 128, 78] : [56, 104, 62], v)
    })
  },
  // clear blue ice: soft deeper patches, a few short diagonal glints (blue-white, never pure white: the
  // sunlit grade would turn that cream) and a couple of trapped bubbles
  ice: (t: Tile) =>
    t.each((x, y) => {
      for (const [gx, gy, len] of ICE_GLINTS) {
        const i = (x - gx + 16) % 16
        if (i < len && (gy - i + 16) % 16 === y) return i === 0 ? [192, 226, 252] : [152, 196, 244]
      }
      if ((x === 6 && y === 9) || (x === 13 && y === 5) || (x === 1 && y === 1)) return [160, 200, 246]
      return shade([112, 162, 230], 0.9 + vnoise(x, y, 8, 392) * 0.08 + fbm(x, y, 393) * 0.06)
    }),
  packed_ice: (t: Tile) => {
    const c = cells(5, 401)
    t.each((x, y) => {
      const { d1, d2 } = c(x, y)
      return d2 - d1 < 0.8 ? shade([96, 136, 206], 0.95) : shade([136, 174, 232], 0.95 + hash(x, y, 402) * 0.07)
    })
  },
  obsidian: (t: Tile) =>
    t.each((x, y) => {
      const h = hash(x, y, 411)
      return h > 0.9 ? shade([84, 60, 132], 0.9 + h * 0.2) : shade([26, 18, 40], 0.85 + fbm(x, y, 412) * 0.4)
    }),
  pumpkin_side: (t: Tile) => t.each((x, y) => shade([220, 128, 32], (x % 4 === 0 ? 0.76 : 0.94 + Math.sin((x % 4) * 0.9) * 0.08) + hash(x, y, 421) * 0.05)),
  pumpkin_top: (t: Tile) =>
    t.each((x, y) => {
      if (x >= 7 && x <= 8 && y >= 6 && y <= 9) return shade([110, 92, 40], 0.9 + hash(x, y, 431) * 0.1)
      const a = Math.atan2(y - 7.5, x - 7.5)
      return shade([214, 124, 30], Math.abs(Math.sin(a * 4)) < 0.18 ? 0.78 : 0.95 + hash(x, y, 432) * 0.06)
    }),
  melon_side: (t: Tile) =>
    t.each((x, y) => {
      const stripe = Math.abs(((x + Math.round(Math.sin(y * 0.6) * 1.2) + 16) % 5) - 2) < 1
      return shade(stripe ? [64, 120, 32] : [118, 170, 52], 0.92 + hash(x, y, 441) * 0.1)
    }),
  melon_top: (t: Tile) =>
    t.each((x, y) => {
      const d = Math.hypot(x - 7.5, y - 7.5)
      if (d < 1.5) return [92, 82, 40] as Rgb
      return shade(Math.floor(d * 1.3) % 2 === 0 ? [74, 132, 36] : [116, 168, 50], 0.94 + hash(x, y, 451) * 0.08)
    })
})

// plants: drawn on a clear tile
const STEM: Rgb = [70, 136, 44]
const clear = (t: Tile) => t.each(() => null)
const blob = (t: Tile, cx: number, cy: number, rx: number, ry: number, c: Rgb, seed: number, fill = 0.85) => {
  for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++)
    for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
      const d = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2
      if (d > 1 || hash(x, y, seed) > fill + (1 - d) * 0.2) continue
      t.set(x, y, shade(c, 0.8 + (1 - d) * 0.25 + hash(x, y, seed + 1) * 0.12 - (y > cy ? 0.08 : 0)))
    }
}
const stalk = (t: Tile, x: number, from: number, to: number, c = STEM, lean = 0) => {
  for (let y = from; y >= to; y--) t.set(x + (lean && y < (from + to) / 2 ? lean : 0), y, shade(c, 0.9 + hash(x, y, 461) * 0.15))
}
const leafPair = (t: Tile, x: number, y: number) => {
  t.set(x - 1, y, shade(STEM, 1.05))
  t.set(x - 2, y - 1, shade(STEM, 1.1))
  t.set(x + 1, y + 1, shade(STEM, 0.95))
  t.set(x + 2, y, shade(STEM, 1.05))
}
type Flower = (t: Tile) => void
const FLOWER_PAINT: Record<string, Flower> = {
  rose: t => {
    stalk(t, 7, 15, 7)
    leafPair(t, 7, 11)
    blob(t, 7.5, 5, 3.2, 2.6, [196, 28, 36], 471, 0.95)
    t.set(7, 4, [120, 10, 20])
    t.set(8, 5, [150, 14, 26])
  },
  marigold: t => {
    stalk(t, 7, 15, 8)
    leafPair(t, 7, 12)
    blob(t, 7.5, 5.5, 3.4, 3.2, [236, 132, 24], 481, 0.95)
    blob(t, 7.5, 5.5, 1.3, 1.3, [176, 74, 12], 482, 1)
  },
  buttercup: t => {
    stalk(t, 7, 15, 9)
    stalk(t, 10, 15, 11)
    leafPair(t, 7, 13)
    blob(t, 7.5, 7, 2.2, 1.8, [250, 214, 40], 491, 1)
    blob(t, 10.5, 9.5, 1.4, 1.2, [250, 214, 40], 492, 1)
    t.set(7, 6, [255, 248, 170])
  },
  clover: t => {
    for (const [cx, cy] of [[4, 12], [11, 13], [7, 14]]) {
      blob(t, cx - 1, cy, 1.4, 1.1, [60, 140, 50], 501 + cx, 1)
      blob(t, cx + 1, cy, 1.4, 1.1, [70, 150, 56], 502 + cx, 1)
      blob(t, cx, cy - 1.4, 1.4, 1.1, [76, 158, 60], 503 + cx, 1)
    }
    stalk(t, 8, 13, 7)
    blob(t, 8, 6, 2, 1.8, [236, 200, 220], 504, 1)
  },
  bluebell: t => {
    for (let i = 0; i < 9; i++) t.set(6 + Math.round(i * 0.4), 15 - i, shade(STEM, 0.95))
    for (let i = 0; i < 5; i++) t.set(9 + i, 6 + Math.round(i * 0.3), shade(STEM, 0.95))
    for (const [x, y] of [[9, 8], [11, 9], [13, 9]]) {
      t.set(x, y, [70, 90, 200])
      t.set(x, y + 1, [90, 112, 228])
      t.set(x - 1, y + 1, [60, 76, 180])
      t.set(x + 1, y + 1, [60, 76, 180])
    }
  },
  lavender: t => {
    for (const [x, top] of [[5, 4], [8, 2], [11, 5]]) {
      stalk(t, x, 15, top + 6, [92, 128, 70])
      for (let y = top; y < top + 6; y++) {
        t.set(x, y, shade([150, 110, 210], 0.9 + hash(x, y, 511) * 0.2))
        if (hash(x, y, 512) > 0.4) t.set(x + (y % 2 ? 1 : -1), y, shade([128, 90, 190], 0.95))
      }
    }
  },
  daisy: t => {
    stalk(t, 7, 15, 8)
    leafPair(t, 7, 12)
    for (const [dx, dy] of [[0, -2], [2, 0], [0, 2], [-2, 0], [1, -1], [1, 1], [-1, 1], [-1, -1]]) t.set(7 + dx, 6 + dy, [244, 244, 236])
    for (const [dx, dy] of [[0, -3], [3, 0], [0, 3], [-3, 0]]) t.set(7 + dx, 6 + dy, [226, 226, 220])
    t.set(7, 6, [240, 196, 40])
  },
  foxglove: t => {
    stalk(t, 7, 15, 2)
    leafPair(t, 7, 13)
    for (let y = 2; y <= 9; y += 2) {
      t.set(8, y, [200, 80, 160])
      t.set(9, y, [222, 110, 180])
      t.set(8, y + 1, [170, 60, 140])
      if (y < 8) t.set(6, y + 1, [210, 96, 170])
    }
  }
}
for (const [name, paint] of Object.entries(FLOWER_PAINT))
  P[name] = t => {
    clear(t)
    paint(t)
  }
Object.assign(P, {
  toadstool: (t: Tile) => {
    clear(t)
    for (let y = 9; y <= 15; y++) for (let x = 7; x <= 8; x++) t.set(x, y, shade([236, 230, 214], 0.92 + hash(x, y, 521) * 0.08))
    blob(t, 7.5, 7, 4.6, 2.8, [206, 40, 36], 522, 1)
    for (const [x, y] of [[5, 6], [9, 5], [7, 7], [11, 8], [4, 8]]) t.set(x, y, [250, 246, 236])
  },
  // the 3D flowers' colours (voxel/mesher.ts FLOWER_MODELS): 16 swatches of 4 x 4 px, a little pixel noise
  flower_parts: (t: Tile) => {
    const SW: Rgb[] = [
      [70, 136, 44], [86, 156, 56], [196, 28, 36], [132, 14, 24],
      [236, 132, 24], [176, 74, 12], [250, 214, 40], [236, 200, 220],
      [80, 100, 214], [150, 110, 210], [244, 244, 236], [240, 196, 40],
      [214, 100, 176], [66, 146, 54], [92, 128, 70], [168, 60, 140]
    ]
    t.each((x, y) => shade(SW[(y >> 2) * 4 + (x >> 2)], 0.9 + hash(x, y, 561) * 0.16))
  },
  // the tops of the 3D mushroom caps (a red cap with white spots and a darker rim; a brown one, paler in the middle)
  toadstool_cap: (t: Tile) =>
    t.each((x, y) => {
      const d = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5))
      const spot = [[4, 4], [10, 3], [7, 7], [12, 9], [3, 10], [9, 12], [6, 13]].some(([sx, sy]) => Math.abs(x - sx) + Math.abs(y - sy) <= (sx === 7 ? 1 : 0.5))
      if (spot) return shade([250, 246, 236], 0.94 + hash(x, y, 523) * 0.06)
      return shade([206, 40, 36], (d > 6.5 ? 0.78 : 0.95) + hash(x, y, 524) * 0.1)
    }),
  button_mushroom_cap: (t: Tile) =>
    t.each((x, y) => {
      const d = Math.hypot(x - 7.5, y - 7.5)
      return shade([150, 110, 76], 1.12 - d * 0.035 + hash(x, y, 533) * 0.08)
    }),
  button_mushroom: (t: Tile) => {
    clear(t)
    for (let y = 11; y <= 15; y++) for (let x = 7; x <= 8; x++) t.set(x, y, shade([222, 210, 190], 0.92 + hash(x, y, 531) * 0.08))
    blob(t, 7.5, 10, 3.6, 2.2, [150, 110, 76], 532, 1)
  },
  dry_shrub: (t: Tile) => {
    clear(t)
    const twig: Rgb = [128, 92, 52]
    for (const [x0, lean, h] of [[7, 0, 9], [6, -1, 7], [9, 1, 8], [5, -1, 5], [10, 1, 6]] as const)
      for (let i = 0; i < h; i++) t.set(x0 + Math.round((i / h) * lean * 3), 15 - i, shade(twig, 0.85 + hash(x0, i, 541) * 0.25))
  },
  reeds: (t: Tile) => {
    clear(t)
    for (const x of [3, 8, 12]) {
      for (let y = 0; y < 16; y++) t.set(x, y, shade((y + x) % 5 === 0 ? [168, 200, 110] : [104, 158, 70], 0.9 + hash(x, y, 551) * 0.15))
      for (let y = 0; y < 16; y++) if ((y + x) % 7 === 3) t.set(x + 1, y, shade([88, 140, 60], 1))
    }
  }
})
// berry bush stages: sprout, bush, a few berries, full of berries
for (let stage = 0; stage < 4; stage++)
  P[`blueberry_bush_stage${stage}`] = t => {
    clear(t)
    if (stage === 0) {
      blob(t, 7.5, 12, 3, 3, [60, 120, 52], 561, 0.9)
      return
    }
    blob(t, 7.5, 9, 7, 6.5, [52, 112, 50], 562, 0.85)
    const berries = stage === 1 ? 0 : stage === 2 ? 4 : 10
    for (let k = 0; k < berries; k++) {
      const x = 2 + Math.floor(hash(k, 1, 563) * 12)
      const y = 4 + Math.floor(hash(k, 2, 563) * 10)
      t.set(x, y, [62, 82, 190])
      t.set(x + 1, y, [44, 58, 150])
      t.set(x, y - 1, [120, 140, 230])
    }
  }
// gourd stems: taller each stage, the last one ripe (yellowing) with leaves
for (let stage = 0; stage < 4; stage++)
  P[`stem_stage${stage}`] = t => {
    clear(t)
    const h = [4, 8, 11, 13][stage]
    const c: Rgb = stage === 3 ? [150, 160, 56] : [90, 150, 52]
    for (let i = 0; i < h; i++) t.set(7 + (i > 8 ? 1 : 0), 15 - i, shade(c, 0.9 + hash(i, 0, 571) * 0.15))
    if (stage >= 1) leafPair(t, 7, 15 - Math.floor(h * 0.6))
  }
// crops: carrots (feathery tops, orange shoulders), potatoes (bushy, white flowers), beetroots (red veins)
const cropPlant = (t: Tile, stage: number, kind: 'carrots' | 'potatoes' | 'beetroots') => {
  clear(t)
  const h = [3, 6, 9, 11][stage]
  for (let k = 0; k < 5; k++) {
    const x0 = 2 + k * 3
    const hh = h - Math.floor(hash(k, stage, 581) * 3)
    for (let i = 0; i < hh; i++) {
      const x = x0 + (i > hh / 2 ? (k % 2 ? 1 : -1) : 0)
      const leaf = kind === 'beetroots' && i % 3 === 1 ? ([150, 40, 50] as Rgb) : ([62, 140, 48] as Rgb)
      t.set(x, 15 - i, shade(leaf, 0.85 + hash(x, i, 582) * 0.25))
      if (kind !== 'carrots' && i > 1 && hash(x, i, 583) > 0.5) t.set(x + 1, 15 - i, shade([74, 150, 56], 1))
      if (kind === 'carrots' && i > 2 && i % 2 === 0) t.set(x - 1, 15 - i, shade([86, 160, 62], 1))
    }
    if (stage === 3) {
      if (kind === 'carrots') {
        t.set(x0, 15, [236, 128, 28])
        t.set(x0, 14, [220, 112, 24])
      } else if (kind === 'beetroots') {
        t.set(x0, 15, [150, 26, 46])
        t.set(x0 + 1, 15, [120, 18, 36])
      } else if (k % 2 === 0) t.set(x0, 15 - hh, [244, 240, 236])
    }
  }
}
for (const kind of ['carrots', 'potatoes', 'beetroots'] as const) for (let stage = 0; stage < 4; stage++) P[`${kind}_stage${stage}`] = t => cropPlant(t, stage, kind)

// ------------------------------------------------------------ content phase 3: building families

/** bricks: rows `h` high, `w` long, mortar lines, each brick a little different */
const brickAt = (x: number, y: number, base: Rgb, mortar: Rgb, w: number, h: number, seed: number) => {
  const row = Math.floor(y / h)
  const off = row % 2 === 0 ? 0 : w / 2
  const bx = x + off
  if (y % h === h - 1 || bx % w === w - 1) return shade(mortar, 0.94 + hash(x, y, seed) * 0.1)
  const brick = Math.floor(bx / w) + row * 7
  const top = y % h === 0 ? 0.08 : 0
  return shade(base, 0.86 + hash(brick, 2, seed) * 0.16 + top + hash(x, y, seed + 1) * 0.06)
}
/** polished stone: smooth, a light top-left and dark bottom-right bevel */
const polishedAt = (x: number, y: number, base: Rgb, seed: number) => {
  if (x === 0 || y === 0) return shade(base, 1.12)
  if (x === 15 || y === 15) return shade(base, 0.74)
  return shade(base, 0.95 + vnoise(x, y, 8, seed) * 0.08 + (hash(x, y, seed + 1) > 0.95 ? -0.05 : 0))
}
/** moss growing over a texture: patches of green, mostly on top */
const mossOver = (c: Rgb, x: number, y: number, seed: number) => {
  const m = fbm(x, y, seed) + (y < 6 ? 0.15 : 0)
  return m > 0.62 ? shade(hash(x, y, seed + 1) > 0.5 ? [88, 128, 52] : [104, 146, 62], 0.9 + hash(x, y, seed + 2) * 0.15) : c
}
const sandstoneSide = (base: Rgb) => (x: number, y: number) => {
  if (y <= 2) return shade(base, 0.9 + hash(x, y, 101) * 0.06)
  if (y >= 12) return shade(base, (hash(x, y, 102) > 0.8 ? 0.84 : 0.94) + hash(x, y, 103) * 0.05)
  if (y === 6 || y === 9) return shade(base, 0.9)
  return shade(base, 0.97 + vnoise(x, y, 4, 104) * 0.06)
}
const RED_SANDSTONE: Rgb = [190, 100, 52]
Object.assign(P, {
  smooth_stone: (t: Tile) => t.each((x, y) => (x === 0 || y === 0 || x === 15 || y === 15 ? shade([168, 168, 170], 0.8) : shade([168, 168, 170], 0.96 + vnoise(x, y, 8, 601) * 0.06))),
  mossy_cobblestone: (t: Tile) => {
    P.cobblestone(t)
    t.each((x, y) => mossOver(t.get(x, y), x, y, 611))
  },
  mossy_stone_bricks: (t: Tile) => {
    P.stone_bricks(t)
    t.each((x, y) => mossOver(t.get(x, y), x, y, 621))
  },
  cracked_stone_bricks: (t: Tile) => {
    P.stone_bricks(t)
    // a crack wandering across two bricks
    let cx = 3
    for (let y = 0; y < 16; y++) {
      cx = Math.max(1, Math.min(14, cx + (hash(y, 0, 631) > 0.5 ? 1 : -1) * (hash(y, 1, 631) > 0.4 ? 1 : 0)))
      if (y < 11) t.set(cx, y, shade(STONE, 0.45))
    }
    for (let x = 9; x < 14; x++) t.set(x, 10 + (x % 2), shade(STONE, 0.45))
  },
  chiseled_stone_bricks: (t: Tile) =>
    t.each((x, y) => {
      if (x === 0 || y === 0 || x === 15 || y === 15) return shade(STONE, 0.56)
      if (x === 1 || y === 1) return shade(STONE, 1.08)
      const d = Math.hypot(x - 7.5, y - 7.5)
      if (d > 3 && d < 4.2) return shade(STONE, 0.62)
      if (d <= 1.4) return shade(STONE, 0.7)
      return shade(STONE, 0.9 + hash(x, y, 641) * 0.08)
    }),
  polished_granite: (t: Tile) => t.each((x, y) => polishedAt(x, y, [156, 108, 92], 651)),
  polished_marble: (t: Tile) =>
    t.each((x, y) => {
      const v = Math.abs(Math.sin((x * 0.5 + y * 0.8 + fbm(x, y, 661) * 6) * 0.9))
      return v < 0.08 && x > 0 && y > 0 && x < 15 && y < 15 ? shade([170, 172, 178], 1) : polishedAt(x, y, [232, 230, 224], 662)
    }),
  polished_limestone: (t: Tile) => t.each((x, y) => polishedAt(x, y, [214, 202, 166], 671)),
  polished_basalt: (t: Tile) => t.each((x, y) => shade([70, 70, 76], (x % 4 === 0 ? 0.78 : 0.98) + vnoise(x, y, 8, 681) * 0.06)),
  polished_basalt_top: (t: Tile) =>
    t.each((x, y) => {
      const d = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5))
      return shade([74, 74, 80], Math.floor(d) % 3 === 0 ? 0.8 : 0.98 + hash(x, y, 691) * 0.05)
    }),
  basalt_bricks: (t: Tile) => t.each((x, y) => brickAt(x, y, [72, 72, 78], [44, 44, 48], 8, 4, 701)),
  red_sandstone: (t: Tile) => t.each(sandstoneSide(RED_SANDSTONE)),
  red_sandstone_top: (t: Tile) => t.each((x, y) => (x === 0 || y === 0 || x === 15 || y === 15 ? shade(RED_SANDSTONE, 0.86) : shade(RED_SANDSTONE, 0.96 + fbm(x, y, 711) * 0.07))),
  red_sandstone_bottom: (t: Tile) => t.each((x, y) => shade(RED_SANDSTONE, (hash(x, y, 712) > 0.82 ? 0.85 : 0.94) + fbm(x, y, 713) * 0.08)),
  bricks: (t: Tile) => t.each((x, y) => brickAt(x, y, [150, 72, 56], [176, 168, 156], 8, 4, 721)),
  packed_mud: (t: Tile) => t.each((x, y) => (hash(x, y, 731) > 0.9 ? shade([196, 168, 96], 0.9) : shade([142, 104, 76], 0.92 + vnoise(x, y, 4, 732) * 0.1))),
  mud_bricks: (t: Tile) => t.each((x, y) => brickAt(x, y, [152, 116, 86], [118, 88, 66], 8, 4, 741)),
  terracotta: (t: Tile) => t.each((x, y) => shade([152, 94, 68], 0.95 + vnoise(x, y, 8, 751) * 0.06 + (hash(x, y, 752) > 0.96 ? -0.06 : 0))),
  stonecutter_bottom: (t: Tile) => t.each((x, y) => stoneAt(x, y, 761)),
  stonecutter_side: (t: Tile) =>
    t.each((x, y) => {
      if (y <= 3) return shade([120, 96, 64], 0.9 + hash(x, y, 762) * 0.12)
      if (y === 4) return shade(STONE, 0.6)
      return shade(STONE, 0.86 + hash(x, y, 763) * 0.1 + (x === 0 || x === 15 ? -0.1 : 0))
    }),
  // the top: wooden frame, a round saw blade with teeth in a slot
  stonecutter_top: (t: Tile) =>
    t.each((x, y) => {
      if (x === 0 || y === 0 || x === 15 || y === 15) return shade([120, 96, 64], 0.8)
      const d = Math.hypot(x - 7.5, y - 7.5)
      const a = Math.atan2(y - 7.5, x - 7.5)
      if (d < 1.2) return [70, 70, 74] as Rgb
      if (d < 5 || (d < 6.2 && Math.sin(a * 8) > 0.2)) return shade([196, 200, 206], 0.9 + (x < 8 ? 0.1 : 0) - d * 0.02)
      if (y >= 6 && y <= 9) return [36, 34, 32] as Rgb
      return shade(STONE, 0.9 + hash(x, y, 764) * 0.1)
    })
})

// doors and trapdoors of every wood type: boards in a frame; the upper door half has a window
for (const [name, w] of Object.entries(WOOD)) {
  const frame = (x: number, y: number) => x <= 1 || x >= 14 || y === 0 || y === 15
  P[`${name}_door_bottom`] = t =>
    t.each((x, y) => {
      if (frame(x, y)) return shade(w.plank, 0.74 + hash(x, y, w.seed + 40) * 0.06)
      if (x === 12 && (y === 2 || y === 3)) return [40, 36, 32] as Rgb
      if (y === 8) return shade(w.plank, 0.7)
      return shade(w.plank, (x % 4 === 1 ? 0.84 : 0.96) + hash(x >> 2, y, w.seed + 41) * 0.06)
    })
  P[`${name}_door_top`] = t =>
    t.each((x, y) => {
      if (frame(x, y)) return shade(w.plank, 0.74 + hash(x, y, w.seed + 42) * 0.06)
      // a four-pane window: see-through glass with a cross bar
      if (y >= 3 && y <= 10 && x >= 3 && x <= 12) return x === 7 || x === 8 || y === 6 || y === 7 ? shade(w.plank, 0.8) : null
      return shade(w.plank, (x % 4 === 1 ? 0.84 : 0.96) + hash(x >> 2, y, w.seed + 43) * 0.06)
    })
  P[`${name}_trapdoor`] = t =>
    t.each((x, y) => {
      if (x <= 1 || x >= 14 || y <= 1 || y >= 14) return shade(w.plank, 0.76 + hash(x, y, w.seed + 44) * 0.06)
      // gaps between the boards
      if (y % 4 === 1 && x >= 3 && x <= 12 && hash(x >> 1, y, w.seed + 45) > 0.4) return null
      return shade(w.plank, (y % 4 === 0 ? 0.82 : 0.95) + hash(x, y >> 2, w.seed + 46) * 0.06)
    })
}

// the 16 colours (also the sheep's wool: mobs/skins.ts)
export const COLOR_RGB: Record<string, Rgb> = {
  white: [234, 236, 236],
  light_gray: [156, 158, 152],
  gray: [72, 76, 80],
  black: [26, 26, 30],
  brown: [114, 72, 40],
  red: [160, 40, 36],
  orange: [232, 112, 22],
  yellow: [246, 196, 40],
  lime: [112, 184, 26],
  green: [84, 108, 28],
  cyan: [22, 138, 146],
  light_blue: [58, 174, 218],
  blue: [52, 58, 158],
  purple: [122, 42, 172],
  magenta: [190, 68, 180],
  pink: [236, 140, 170]
}
for (const [c, rgb] of Object.entries(COLOR_RGB)) {
  const seed = 800 + Object.keys(COLOR_RGB).indexOf(c) * 7
  // wool: soft knit rows
  if (c !== 'white')
    P[`${c}_wool`] = t =>
      t.each((x, y) => {
        const knit = ((x + (y >> 1)) % 4 < 2 ? 0.95 : 1.03) * ((y & 1) === 0 ? 1 : 0.97)
        return shade(rgb, knit * (0.94 + fbm(x, y, seed) * 0.1))
      })
  // stained glass: a coloured frame, coloured glints, see-through between (the terrain draws no half alpha)
  P[`${c}_stained_glass`] = t =>
    t.each((x, y) => {
      if (x === 0 || y === 0 || x === 15 || y === 15) return shade(rgb, 0.78)
      if ((x + y) % 4 === 0 && hash(x, y, seed + 1) > 0.35) return shade(rgb, 1.05)
      if ((x + y === 7 || x + y === 8) && x >= 2 && x <= 6) return mix(rgb, [255, 255, 255], 0.55)
      return null
    })
  // terracotta: earthy, muted
  const terra = mix(rgb, [152, 94, 68], 0.45)
  P[`${c}_terracotta`] = t => t.each((x, y) => shade(terra, 0.94 + vnoise(x, y, 8, seed + 2) * 0.08 + (hash(x, y, seed + 3) > 0.96 ? -0.06 : 0)))
  // glazed terracotta: a glossy tile with a four-fold pattern (a ring of petals around a diamond)
  P[`${c}_glazed_terracotta`] = t =>
    t.each((x, y) => {
      const dx = Math.abs(x - 7.5)
      const dy = Math.abs(y - 7.5)
      const dia = dx + dy
      if (x === 0 || y === 0 || x === 15 || y === 15) return shade(rgb, 0.7)
      if (dia < 2.5) return mix(rgb, [255, 255, 255], 0.6)
      if (dia > 4 && dia < 5.5) return shade(rgb, 0.6)
      if (Math.abs(dx - dy) < 1 && dia > 6) return mix(rgb, [255, 255, 255], 0.4)
      return shade(rgb, 1 + (hash(x, y, seed + 4) > 0.9 ? 0.08 : 0))
    })
  // concrete: flat colour; its powder: grainy
  P[`${c}_concrete`] = t => t.each((x, y) => shade(rgb, 0.97 + hash(x, y, seed + 5) * 0.04))
  P[`${c}_concrete_powder`] = t => t.each((x, y) => shade(mix(rgb, [255, 255, 255], 0.12), 0.86 + hash(x, y, seed + 6) * 0.24))
  // glow lamp: a dark metal frame and a cross of leading over frosted glass glowing from its middle
  const glow = mix(rgb, [255, 250, 230], 0.5)
  P[`${c}_glow_lamp`] = t =>
    t.each((x, y) => {
      if (x === 0 || y === 0 || x === 15 || y === 15) return shade(mix(rgb, [40, 36, 34], 0.7), 0.9)
      if (x === 1 || y === 1 || x === 14 || y === 14) return shade(mix(rgb, [70, 64, 60], 0.5), 1)
      if (x === 7 || x === 8 || y === 7 || y === 8) return shade(mix(rgb, [60, 54, 50], 0.55), 1.1)
      const d = Math.hypot(x - 7.5, y - 7.5) / 7.5
      return mix(glow, [255, 255, 255], Math.max(0, 0.75 - d) * 0.8 + hash(x, y, seed + 7) * 0.05)
    })
  // glossy tiles: four bevelled squares in two shades, pale grout, a soft gleam in each top corner
  const tileLight = mix(rgb, [255, 255, 255], 0.28)
  P[`${c}_tiles`] = t =>
    t.each((x, y) => {
      if (x % 8 === 0 || y % 8 === 0) return mix(rgb, [236, 232, 224], 0.75)
      const base = ((x >> 3) + (y >> 3)) % 2 === 0 ? rgb : tileLight
      const lx = x % 8
      const ly = y % 8
      if (lx === 1 || ly === 1) return mix(base, [255, 255, 255], lx === 1 && ly === 1 ? 0.3 : 0.16)
      if (lx === 7 || ly === 7) return shade(base, 0.86)
      if (lx + ly <= 5) return mix(base, [255, 255, 255], 0.1)
      return shade(base, 0.98 + hash(x, y, seed + 8) * 0.03)
    })
  // quilted wool: puffy diamonds between stitched seams
  P[`${c}_quilted_wool`] = t =>
    t.each((x, y) => {
      const a = (x + y) % 8
      const b = (((x - y) % 8) + 8) % 8
      if (a === 0 || b === 0) return shade(rgb, (x + y) % 2 === 0 ? 0.62 : 0.72)
      const puff = Math.min(a, 8 - a, b, 8 - b) / 4
      return shade(rgb, 0.86 + puff * 0.2 + fbm(x, y, seed + 9) * 0.05)
    })
}

// copper as it ages: bright metal, tarnished, patches of green, all verdigris
const COPPER_STAGE_RGB: [string, Rgb, number][] = [
  ['', [196, 106, 66], 0],
  ['tarnished_', [168, 104, 78], 0.18],
  ['weathered_', [140, 118, 94], 0.5],
  ['verdigris_', [78, 156, 132], 1]
]
const PATINA: Rgb = [72, 164, 136]
const copperAt = (x: number, y: number, base: Rgb, green: number, seed: number) => {
  const g = fbm(x, y, seed) < green ? mix(base, PATINA, 0.85) : base
  return shade(g, 0.92 + hash(x, y, seed + 1) * 0.12)
}
for (const [prefix, rgb, green] of COPPER_STAGE_RGB) {
  const seed = 900 + green * 100
  if (prefix)
    P[`${prefix}copper`] = t =>
      t.each((x, y) => {
        const c = copperAt(x, y, rgb, green, seed)
        if (x === 0 || y === 0) return shade(c, 1.1)
        if (x === 15 || y === 15) return shade(c, 0.72)
        if ((x === 2 || x === 13) && (y === 2 || y === 13)) return shade(c, 0.6)
        return c
      })
  // cut copper: four plates
  P[`${prefix}cut_copper`] = t =>
    t.each((x, y) => {
      const c = copperAt(x, y, rgb, green, seed + 7)
      const lx = x & 7
      const ly = y & 7
      if (lx === 0 || ly === 0) return shade(c, 1.1)
      if (lx === 7 || ly === 7) return shade(c, 0.68)
      return c
    })
}

// ------------------------------------------------------------ content phase 5: workstations, storage, lighting, decoration

const IRON_DARK: Rgb = [58, 58, 66]
const IRON: Rgb = [128, 128, 136]
const SPINES: Rgb[] = [[150, 50, 40], [60, 80, 140], [70, 120, 60], [170, 140, 70]]
const GLOW: Rgb = [255, 206, 116]
const GLOW_HOT: Rgb = [255, 244, 196]
const ROPE: Rgb = [112, 64, 34]
/** vertical boards (a plank texture turned on its side) */
const boardAt = (w: Wood, x: number, y: number) => plankAt(w, y, x)
/** a rim of `rim` around an inside picture (the top of composters, cauldrons, pots) */
const rimmed = (x: number, y: number, edge: number, rim: (x: number, y: number) => Rgb, inside: (x: number, y: number) => Rgb) =>
  x < edge || y < edge || x > 15 - edge || y > 15 - edge ? rim(x, y) : inside(x, y)
/** a furnace-like mouth for other ovens: lit glows */
const ovenMouth = (x: number, y: number, lit: boolean, slots: boolean): Rgb | null => {
  if (x < 4 || x > 11 || y < 8 || y > 13) return null
  if (slots && x % 2 === 1) return shade(IRON_DARK, 0.8)
  if (!lit) return [30, 28, 28]
  const glow = 1 - Math.min(1, Math.hypot(x - 7.5, y - 12) / 5)
  return mix([176, 50, 18], [255, 214, 96], Math.min(1, glow + (hash(x, y, 931) > 0.8 ? 0.15 : 0)))
}
const COMPOST: Rgb = [90, 66, 40]
const compostAt = (x: number, y: number, ready: boolean) => {
  const h = hash(x, y, 941)
  if (ready && h > 0.82) return shade([236, 232, 220], 0.95 + hash(x, y, 942) * 0.05)
  if (h < 0.12) return shade([88, 120, 48], 0.9)
  return shade(COMPOST, 0.82 + fbm(x, y, 943) * 0.3)
}
const ironAt = (x: number, y: number, seed: number, base: Rgb = IRON_DARK) => shade(base, 0.92 + vnoise(x, y, 4, seed) * 0.1 + hash(x, y, seed + 1) * 0.04)
/** paper lantern body colour: a dye mixed into warm paper */
const PAPER: Rgb = [246, 234, 206]
const paperLantern = (t: Tile, colour: Rgb | null) => {
  const body = colour ? mix(colour, PAPER, 0.25) : PAPER
  t.each((x, y) => {
    // cord, caps, body (3..12 x, rows 2..14)
    if (y <= 1) return x >= 7 && x <= 8 ? ROPE : null
    if (y === 2 || y === 15) return x >= 5 && x <= 10 ? shade([92, 60, 34], y === 2 ? 1.1 : 0.85) : null
    if (x < 3 || x > 12) return null
    const rib = (y - 3) % 3 === 0 ? 0.8 : 1
    const seam = x === 3 || x === 12 ? 0.82 : 1
    const glow = 1.08 - Math.min(0.2, Math.abs(x - 7.5) * 0.02 + Math.abs(y - 8.5) * 0.02)
    return shade(body, rib * seam * glow)
  })
}

Object.assign(P, {
  // smoker: dark smoked boards bound with iron, an iron grate on top, a stone mouth
  smoker_side: (t: Tile) =>
    t.each((x, y) => (y === 3 || y === 12 ? ironAt(x, y, 951, IRON) : shade(boardAt(WOOD.spruce, x, y), 0.62))),
  smoker_top: (t: Tile) =>
    t.each((x, y) => (x === 0 || y === 0 || x === 15 || y === 15 ? ironAt(x, y, 952, IRON) : (x % 3 === 1 || y % 3 === 1 ? ironAt(x, y, 953) : [24, 22, 22]))),
  smoker_bottom: (t: Tile) => t.each((x, y) => smallBrick(x, y, 954)),
  smoker_front: (t: Tile) => t.each((x, y) => ovenMouth(x, y, false, false) ?? (y < 3 || y === 14 ? ironAt(x, y, 955, IRON) : shade(boardAt(WOOD.spruce, x, y), 0.62))),
  smoker_front_on: (t: Tile) => t.each((x, y) => ovenMouth(x, y, true, false) ?? (y < 3 || y === 14 ? ironAt(x, y, 955, IRON) : shade(boardAt(WOOD.spruce, x, y), 0.62))),
  // blast furnace: riveted iron plates on smooth stone, a slotted mouth
  blast_furnace_side: (t: Tile) =>
    t.each((x, y) => {
      const plate = (x & 7) === 0 || (y & 7) === 0
      const rivet = (x & 7) === 2 && (y & 7) === 2
      return rivet ? shade(IRON, 1.25) : plate ? ironAt(x, y, 961) : ironAt(x, y, 962, [104, 104, 112])
    }),
  blast_furnace_top: (t: Tile) =>
    t.each((x, y) => (Math.hypot(x - 7.5, y - 7.5) < 3.2 ? [26, 24, 24] : Math.hypot(x - 7.5, y - 7.5) < 4.4 ? ironAt(x, y, 963, IRON) : stoneAt(x, y, 964))),
  blast_furnace_front: (t: Tile) => t.each((x, y) => ovenMouth(x, y, false, true) ?? (y < 3 ? ironAt(x, y, 965, IRON) : ironAt(x, y, 966, [104, 104, 112]))),
  blast_furnace_front_on: (t: Tile) => t.each((x, y) => ovenMouth(x, y, true, true) ?? (y < 3 ? ironAt(x, y, 965, IRON) : ironAt(x, y, 966, [104, 104, 112]))),
  // barrel: staves with two iron hoops, a lid of boards with a ring
  barrel_side: (t: Tile) => t.each((x, y) => (y === 2 || y === 13 ? ironAt(x, y, 971, IRON) : shade(boardAt(WOOD.oak, x, y), x % 4 === 0 ? 0.8 : 0.92))),
  barrel_top: (t: Tile) =>
    t.each((x, y) => {
      const r = Math.hypot(x - 7.5, y - 7.5)
      if (r > 7.2) return ironAt(x, y, 972, IRON)
      if (r > 2.2 && r < 3.3) return shade([92, 64, 38], 1)
      return plankAt(WOOD.oak, x, y)
    }),
  barrel_bottom: (t: Tile) => t.each((x, y) => (Math.hypot(x - 7.5, y - 7.5) > 7.2 ? ironAt(x, y, 973, IRON) : shade(plankAt(WOOD.oak, x, y), 0.85))),
  // composter: slatted boards; the inside: an empty floor, compost, ready (bone meal specks)
  composter_side: (t: Tile) => t.each((x, y) => shade(boardAt(WOOD.spruce, x, y), (y & 3) === 0 ? 0.8 : 1)),
  composter_top: (t: Tile) => t.each((x, y) => rimmed(x, y, 2, (a, b) => plankAt(WOOD.spruce, a, b), (a, b) => shade(boardAt(WOOD.spruce, a, b), 0.45))),
  composter_compost: (t: Tile) => t.each((x, y) => rimmed(x, y, 2, (a, b) => plankAt(WOOD.spruce, a, b), (a, b) => compostAt(a, b, false))),
  composter_ready: (t: Tile) => t.each((x, y) => rimmed(x, y, 2, (a, b) => plankAt(WOOD.spruce, a, b), (a, b) => compostAt(a, b, true))),
  composter_bottom: (t: Tile) => t.each((x, y) => shade(plankAt(WOOD.spruce, x, y), 0.8)),
  // cauldron: dark cast iron, a light rim; inside dark, or water
  cauldron_side: (t: Tile) => t.each((x, y) => (y === 0 ? ironAt(x, y, 981, IRON) : y === 12 ? shade(IRON_DARK, 0.75) : ironAt(x, y, 982))),
  cauldron_top: (t: Tile) => t.each((x, y) => rimmed(x, y, 2, (a, b) => ironAt(a, b, 983, IRON), (a, b) => ironAt(a, b, 984, [34, 34, 40]))),
  cauldron_water: (t: Tile) =>
    t.each((x, y) => rimmed(x, y, 2, (a, b) => ironAt(a, b, 983, IRON), (a, b) => shade([52, 96, 214], 0.9 + Math.sin(a * 0.9 + b * 0.5) * 0.06 + (hash(a, b, 985) > 0.9 ? 0.15 : 0)))),
  cauldron_bottom: (t: Tile) => t.each((x, y) => ironAt(x, y, 986)),
  // lanterns: an iron frame round warm glowing glass, a cap and a handle (standing) or a chain (hanging)
  lantern_side: (t: Tile) =>
    t.each((x, y) => {
      if (y >= 9 && x >= 5 && x <= 10) {
        if (x === 5 || x === 10 || y === 9 || y === 15) return IRON_DARK
        return x >= 7 && x <= 8 && y >= 11 && y <= 13 ? GLOW_HOT : GLOW
      }
      if (y >= 7 && y <= 8 && x >= 6 && x <= 9) return shade(IRON, y === 7 ? 0.9 : 0.6)
      if (y >= 5 && y <= 6 && x >= 7 && x <= 8) return IRON_DARK
      return null
    }),
  hanging_lantern_side: (t: Tile) =>
    t.each((x, y) => {
      if (y >= 8 && y <= 14 && x >= 5 && x <= 10) {
        if (x === 5 || x === 10 || y === 8 || y === 14) return IRON_DARK
        return x >= 7 && x <= 8 && y >= 10 && y <= 12 ? GLOW_HOT : GLOW
      }
      if (y >= 6 && y <= 7 && x >= 6 && x <= 9) return shade(IRON, y === 6 ? 0.9 : 0.6)
      if (y <= 5 && x >= 7 && x <= 8) return y % 3 === 1 ? IRON : IRON_DARK
      return null
    }),
  lantern_top: (t: Tile) => t.each((x, y) => (x >= 6 && x <= 9 && y >= 6 && y <= 9 ? shade(IRON, 0.85) : x >= 5 && x <= 10 && y >= 5 && y <= 10 ? IRON_DARK : null)),
  lantern_bottom: (t: Tile) => t.each((x, y) => (x >= 5 && x <= 10 && y >= 5 && y <= 10 ? (x >= 7 && x <= 8 && y >= 7 && y <= 8 ? GLOW : IRON_DARK) : null)),
  // campfire: oak logs, glowing embers between them, flames (crossed planes)
  campfire_log: (t: Tile) => t.each((x, y) => barkAt(WOOD.oak, 'oak', x, y)),
  campfire_top: (t: Tile) =>
    t.each((x, y) => {
      const upper = (x >= 1 && x <= 4) || (x >= 11 && x <= 14)
      const lower = (y >= 1 && y <= 4) || (y >= 11 && y <= 14)
      if (upper) return shade(WOOD.oak.bark, (y & 3) === 0 ? 0.75 : 0.95 + hash(x, y, 991) * 0.08)
      if (lower) return shade(WOOD.oak.bark, (x & 3) === 0 ? 0.75 : 0.95 + hash(x, y, 992) * 0.08)
      if (x >= 5 && x <= 10 && y >= 5 && y <= 10) return hash(x, y, 993) > 0.55 ? mix([200, 60, 16], [255, 196, 80], hash(x, y, 994)) : [40, 30, 26]
      return [52, 46, 42]
    }),
  campfire_fire: (t: Tile) => {
    t.each(() => null)
    for (let x = 1; x < 15; x++) {
      const h = 5 + Math.floor((Math.sin(x * 1.7) * 0.5 + 0.5) * 7 + hash(x, 0, 995) * 3) - Math.abs(x - 7.5) * 0.4
      for (let i = 0; i < h; i++) {
        const k = i / h
        t.set(x, 15 - i, k > 0.75 ? GLOW_HOT : k > 0.4 ? [255, 176, 40] : [232, 90, 20])
      }
    }
  },
  // ladder: two rails, four rungs, see-through between
  ladder: (t: Tile) =>
    t.each((x, y) => {
      const rail = x === 2 || x === 3 || x === 12 || x === 13
      const rung = (y % 4 === 1 || y % 4 === 2) && x > 3 && x < 12
      if (rail) return shade(WOOD.oak.plank, x === 2 || x === 12 ? 1.05 : 0.8)
      if (rung) return shade(WOOD.oak.plank, y % 4 === 1 ? 1 : 0.78)
      return null
    }),
  glimmer_lamp: (t: Tile) =>
    t.each((x, y) => {
      if (x === 0 || y === 0 || x === 15 || y === 15) return [60, 150, 160]
      const facet = Math.abs(((x + y) % 8) - 4) + Math.abs(((x - y + 16) % 8) - 4)
      return shade([150, 238, 240], 0.86 + (facet < 3 ? 0.18 : 0) + hash(x, y, 1001) * 0.08)
    }),
  // jack o'lantern: a carved face glowing in a pumpkin
  jack_o_lantern_front: (t: Tile) =>
    t.each((x, y) => {
      const eye = (cx: number) => y >= 4 && y <= 6 && Math.abs(x - cx) <= 6 - y
      const mouth = y >= 9 && y <= 11 && x >= 3 && x <= 12 && !(y === 9 && (x === 5 || x === 10)) && !(y === 11 && (x === 7 || x === 8))
      if (eye(4.5) || eye(10.5) || mouth) return y === 10 || y === 5 ? GLOW_HOT : GLOW
      return shade([220, 128, 32], (x % 4 === 0 ? 0.76 : 0.94 + Math.sin((x % 4) * 0.9) * 0.08) + hash(x, y, 421) * 0.05)
    }),
  // bookshelf: two shelves of books in many colours
  bookshelf: (t: Tile) =>
    t.each((x, y) => {
      if (y === 0 || y === 15 || y === 7 || y === 8) return plankAt(WOOD.oak, x, y)
      const shelf = y < 7 ? 0 : 1
      const book = Math.floor((x + shelf * 2) / 2)
      const colours: Rgb[] = [[140, 40, 36], [44, 70, 140], [52, 110, 50], [150, 110, 40], [90, 50, 110], [180, 160, 130]]
      const c = colours[Math.floor(hash(book, shelf, 1011) * colours.length)]
      const top = y === 1 || y === 9 ? (hash(book, shelf, 1012) > 0.6 ? 0 : 1) : 1
      if (!top) return shade(WOOD.oak.plank, 0.45)
      return shade(c, (x + shelf * 2) % 2 === 0 ? 1.08 : 0.86)
    }),
  iron_bars: (t: Tile) =>
    t.each((x, y) => {
      if (y === 0 || y === 15) return shade(IRON, 0.9)
      if (x % 4 === 1) return shade(IRON, 1.1)
      if (x % 4 === 2) return shade(IRON, 0.75)
      return null
    }),
  chain: (t: Tile) =>
    t.each((x, y) => {
      const link = y % 8
      if (link < 4) return (x === 6 || x === 9) && link > 0 ? IRON_DARK : (link === 0 || link === 3) && x >= 6 && x <= 9 ? IRON : null
      return x >= 7 && x <= 8 ? (link === 5 ? IRON : IRON_DARK) : null
    }),
  // storage blocks
  hay_bale_side: (t: Tile) => t.each((x, y) => (y === 3 || y === 12 ? shade(ROPE, 1 + hash(x, y, 1021) * 0.1) : shade([212, 176, 70], 0.86 + hash(x >> 1, y, 1022) * 0.18 - (x % 3 === 0 ? 0.06 : 0)))),
  hay_bale_top: (t: Tile) => t.each((x, y) => (x === 3 || x === 12 ? shade(ROPE, 1) : shade([196, 160, 60], 0.8 + hash(x, y, 1023) * 0.3))),
  bone_block_side: (t: Tile) => t.each((x, y) => shade([228, 222, 200], (x % 5 === 0 ? 0.84 : 0.96) + hash(x, y, 1031) * 0.05)),
  bone_block_top: (t: Tile) => t.each((x, y) => shade([228, 222, 200], Math.round(Math.hypot(x - 7.5, y - 7.5)) % 3 === 0 ? 0.84 : 0.98)),
  // workstations
  cartography_table_top: (t: Tile) =>
    t.each((x, y) => {
      if (x === 0 || y === 0 || x === 15 || y === 15) return plankAt(WOOD.spruce, x, y)
      const land = fbm(x, y, 1041) > 0.5
      return land ? shade([140, 168, 92], 0.92 + hash(x, y, 1042) * 0.1) : shade([224, 212, 176], 0.95 + hash(x, y, 1043) * 0.05)
    }),
  cartography_table_side: (t: Tile) => t.each((x, y) => shade(plankAt(WOOD.spruce, x, y), 0.85)),
  cartography_table_front: (t: Tile) => t.each((x, y) => (x >= 4 && x <= 11 && y >= 3 && y <= 9 ? shade([224, 212, 176], 0.92 + hash(x, y, 1044) * 0.08) : shade(plankAt(WOOD.spruce, x, y), 0.85))),
  fletching_table_top: (t: Tile) => t.each((x, y) => (x === y || x === y + 1 ? shade([60, 60, 66], 1) : plankAt(WOOD.birch, x, y))),
  fletching_table_side: (t: Tile) => t.each((x, y) => plankAt(WOOD.birch, x, y)),
  fletching_table_front: (t: Tile) =>
    t.each((x, y) => {
      const r = Math.hypot(x - 7.5, y - 7.5)
      if (r < 6) return Math.floor(r) % 2 === 0 ? [214, 60, 50] : [240, 236, 226]
      return plankAt(WOOD.birch, x, y)
    }),
  smithing_table_top: (t: Tile) => t.each((x, y) => ((x === 2 || x === 13) && (y === 2 || y === 13) ? shade(IRON, 1.3) : ironAt(x, y, 1051, [72, 72, 80]))),
  smithing_table_side: (t: Tile) => t.each((x, y) => (y < 3 ? ironAt(x, y, 1052, [72, 72, 80]) : shade(plankAt(WOOD.spruce, x, y), 0.7))),
  smithing_table_front: (t: Tile) => t.each((x, y) => (y < 3 ? ironAt(x, y, 1052, [72, 72, 80]) : x >= 6 && x <= 9 && y >= 6 && y <= 12 ? (y === 6 ? IRON : shade(WOOD.oak.plank, 0.9)) : shade(plankAt(WOOD.spruce, x, y), 0.7))),
  smithing_table_bottom: (t: Tile) => t.each((x, y) => shade(plankAt(WOOD.spruce, x, y), 0.6)),
  loom_top: (t: Tile) => t.each((x, y) => (Math.hypot(x - 5, y - 8) < 2.6 ? [220, 60, 60] : Math.hypot(x - 11, y - 8) < 2.6 ? [70, 110, 210] : plankAt(WOOD.oak, x, y))),
  loom_side: (t: Tile) => t.each((x, y) => shade(plankAt(WOOD.oak, x, y), 0.9)),
  // content phase 10: the lectern (an open book on a sloped oak desk)
  lectern_top: (t: Tile) =>
    t.each((x, y) => {
      if (x < 2 || x > 13 || y < 3 || y > 12) return shade(plankAt(WOOD.oak, x, y), 0.85)
      if (x === 7 || x === 8) return [150, 110, 70]
      if (y === 3 || y === 12 || x === 2 || x === 13) return [120, 60, 40]
      return y % 2 === 0 && x % 6 > 0 && hash(x, y, 1061) > 0.25 ? [120, 112, 100] : [238, 230, 208]
    }),
  lectern_side: (t: Tile) => t.each((x, y) => (x >= 5 && x <= 10 ? shade(plankAt(WOOD.oak, x, y), 0.8) : y > 12 ? shade(plankAt(WOOD.oak, x, y), 0.75) : shade(plankAt(WOOD.oak, x, y), 0.95))),
  lectern_front: (t: Tile) =>
    t.each((x, y) => {
      if (y < 2 || y > 13 || x < 2 || x > 13) return shade(plankAt(WOOD.oak, x, y), 0.75)
      const row = Math.floor((y - 2) / 6)
      const book = Math.floor(x / 2)
      if ((y - 2) % 6 === 5) return shade(plankAt(WOOD.oak, x, y), 0.7)
      return shade(SPINES[(book + row * 3) % 4], 0.85 + hash(book, row, 1062) * 0.25)
    }),
  // content phase 9: the Cinderlands
  cinderstone: (t: Tile) => t.each((x, y) => shade(CINDER, 0.78 + vnoise(x, y, 4, 1201) * 0.26 + (hash(x, y, 1202) > 0.9 ? -0.18 : 0))),
  ember_sand: (t: Tile) => t.each((x, y) => (hash(x, y, 1211) > 0.93 ? [255, 140, 60] : shade([118, 70, 52], 0.82 + vnoise(x, y, 4, 1212) * 0.22 + hash(x, y, 1213) * 0.08))),
  smoulder_block: (t: Tile) =>
    t.each((x, y) => {
      const crack = Math.abs(Math.sin(x * 0.8 + y * 0.5) + Math.sin(y * 0.9 - x * 0.35)) < 0.35
      return crack ? mix([255, 120, 20], [255, 220, 90], hash(x, y, 1221)) : shade([70, 30, 22], 0.8 + hash(x, y, 1222) * 0.25)
    }),
  glowcap: (t: Tile) =>
    t.each((x, y) => {
      const v = vnoise(x, y, 4, 1231)
      return v > 0.62 ? [255, 248, 200] : shade([236, 188, 90], 0.8 + v * 0.4)
    }),
  ember_moss_top: (t: Tile) => t.each((x, y) => shade(hash(x, y, 1241) > 0.88 ? [210, 60, 40] : [150, 34, 34], 0.82 + vnoise(x, y, 4, 1242) * 0.3)),
  ember_moss_side: (t: Tile) =>
    t.each((x, y) => {
      const edge = 3 + Math.floor(hash(x, 0, 1243) * 3)
      return y < edge ? shade([150, 34, 34], 0.85 + hash(x, y, 1244) * 0.25) : shade(CINDER, 0.78 + vnoise(x, y, 4, 1245) * 0.26)
    }),
  charstalk_stem: (t: Tile) => t.each((x, y) => shade(x % 4 === 0 ? [70, 40, 46] : [104, 52, 60], 0.85 + hash(x >> 1, y, 1251) * 0.2 + (hash(x, y, 1252) > 0.95 ? 0.4 : 0))),
  charstalk_stem_top: (t: Tile) => t.each((x, y) => (Math.hypot(x - 7.5, y - 7.5) > 6.5 ? shade([70, 40, 46], 0.9) : shade([150, 80, 76], (Math.round(Math.hypot(x - 7.5, y - 7.5)) % 2 ? 0.85 : 1) + hash(x, y, 1253) * 0.08))),
  ember_cap: (t: Tile) =>
    t.each((x, y) => {
      const spot = hash(x >> 1, y >> 1, 1261) > 0.8
      return spot ? [255, 210, 110] : shade([214, 74, 30], 0.82 + vnoise(x, y, 4, 1262) * 0.3)
    }),
  charstalk_planks: (t: Tile) => t.each((x, y) => (y % 4 === 3 ? shade([60, 30, 36], 0.9) : shade([128, 64, 74], 0.86 + hash(x >> 2, y >> 2, 1271) * 0.14 + hash(x, y, 1272) * 0.06))),
  ember_sprout: (t: Tile) => {
    t.each(() => null)
    for (const [x0, lean, h] of [[7, 0, 9], [5, -1, 6], [10, 1, 7], [3, -1, 4], [12, 1, 4]] as const)
      for (let i = 0; i < h; i++) t.set(x0 + Math.round((i / h) * lean * 2), 15 - i, i >= h - 2 ? [255, 170, 60] : shade([200, 48, 40], 0.8 + (i / h) * 0.4))
  },
  cinder_bricks: (t: Tile) => t.each((x, y) => brickAt(x, y, [92, 30, 34], [40, 16, 18], 8, 4, 1281)),
  ember_gate: (t: Tile) =>
    t.each((x, y) => {
      if (x === 0 || y === 0 || x === 15 || y === 15) return shade([40, 26, 50], 0.9 + hash(x, y, 1291) * 0.1)
      if (x === 1 || y === 1 || x === 14 || y === 14) return [255, 150, 60]
      // a swirl of embers and violet light
      const a = Math.atan2(y - 7.5, x - 7.5)
      const r = Math.hypot(x - 7.5, y - 7.5)
      const swirl = Math.sin(a * 3 + r * 0.9)
      return swirl > 0.3 ? mix([255, 120, 40], [255, 230, 140], (swirl - 0.3) / 0.7) : mix([60, 20, 90], [150, 60, 210], (swirl + 1) / 1.3)
    }),
  ember_gate_top: (t: Tile) => t.each((x, y) => (x === 0 || y === 0 || x === 15 || y === 15 ? shade([40, 26, 50], 0.9) : shade([90, 40, 120], 0.8 + hash(x, y, 1292) * 0.3))),
  // the alembic: a stone foot, a brass rod, three glass flasks (rows 9-13 at the flask columns), a cap
  alembic_side: (t: Tile) =>
    t.each((x, y) => {
      if (y >= 14) return shade(CINDER, 0.85 + hash(x, y, 1301) * 0.15)
      if (y <= 2) return x >= 6 && x <= 9 ? shade(BRASS, y === 1 ? 1.15 : 0.9) : null
      if (y >= 9 && y <= 13 && ((x >= 2 && x <= 5) || (x >= 11 && x <= 13) || (x >= 6 && x <= 9))) {
        const rim = y === 9
        return rim ? [230, 236, 246] : x === 3 || x === 12 || x === 7 ? [236, 244, 255] : [170, 196, 226]
      }
      return x === 7 || x === 8 ? shade(BRASS, 0.85 + hash(x, y, 1302) * 0.15) : null
    }),
  alembic_top: (t: Tile) => t.each((x, y) => alembicTop(x, y, false)),
  alembic_top_on: (t: Tile) => t.each((x, y) => alembicTop(x, y, true)),
  alembic_bottom: (t: Tile) => t.each((x, y) => shade(CINDER, 0.7 + hash(x, y, 1303) * 0.1)),
  // content phase 8: the enchanting altar (basalt, azurite runes, a floating crystal: texture rows
  // 0-2 of the side and the centre of the top are the crystal's faces), grindstone, anvils
  altar_side: (t: Tile) =>
    t.each((x, y) => {
      if (y <= 2) return x >= 6 && x <= 9 ? shade(AZURE, y === 0 ? 1.3 : x === 6 || x === 9 ? 0.85 : 1.08) : null
      if (y === 3) return null
      if (y === 4) return shade(AZURE, 0.75 + hash(x, y, 1101) * 0.15)
      if (y === 5) return shade(ALTAR_STONE, 0.7)
      if (y <= 10) {
        // a rune down the column: a stem with two branches
        const rune = (x === 8 && y >= 6 && y <= 10) || (x === 7 && y === 7) || (x === 9 && y === 8) || (x === 6 && y === 6) || (x === 10 && y === 9)
        return rune ? shade(AZURE, 1.05 + hash(x, y, 1102) * 0.2) : shade(ALTAR_STONE, 0.8 + vnoise(x, y, 4, 1103) * 0.16)
      }
      if (y <= 12) return shade(ALTAR_STONE, y === 11 ? 1.05 : 0.9)
      return shade(ALTAR_STONE, y === 15 ? 0.55 : (x % 4 === 0 ? 0.8 : 0.97) + hash(x, y, 1104) * 0.05)
    }),
  altar_top: (t: Tile) =>
    t.each((x, y) => {
      const d = Math.hypot(x - 7.5, y - 7.5)
      if (d < 1.9) return shade(AZURE, 1.35 - d * 0.15)
      if (d >= 4.2 && d < 5.2) return shade(AZURE, 0.8 + hash(x, y, 1105) * 0.25)
      if (x === 1 || y === 1 || x === 14 || y === 14) return shade(ALTAR_STONE, 1.15)
      return shade(ALTAR_STONE, 0.78 + vnoise(x, y, 4, 1106) * 0.2)
    }),
  altar_bottom: (t: Tile) => t.each((x, y) => shade(ALTAR_STONE, 0.6 + hash(x, y, 1107) * 0.1)),
  grindstone_side: (t: Tile) =>
    t.each((x, y) => {
      const d = Math.hypot(x - 8, y - 7)
      if (d < 1.6) return shade(plankAt(WOOD.spruce, x, y), 0.9)
      if (d < 6.6) return shade(GRIT, (d > 5.6 ? 0.78 : 0.95) + hash(x, y, 1111) * 0.12 - (Math.round(d) % 2 ? 0.04 : 0))
      return y >= 9 ? shade(plankAt(WOOD.spruce, x, y), 0.85) : null
    }),
  // the wheel's rim in the middle columns; the legs (outer columns) are wood
  grindstone_rim: (t: Tile) =>
    t.each((x, y) => (x >= 5 && x <= 10 ? shade(GRIT, 0.82 + hash(x >> 1, y, 1112) * 0.18 - (y % 3 === 0 ? 0.08 : 0)) : shade(plankAt(WOOD.spruce, x, y), 0.8))),
  anvil_side: (t: Tile) => t.each((x, y) => shade(ANVIL_IRON, 0.72 + vnoise(x, y, 4, 1121) * 0.14 + (y === 0 ? 0.25 : 0))),
  anvil_top: (t: Tile) => t.each((x, y) => anvilFace(x, y, 0)),
  chipped_anvil_top: (t: Tile) => t.each((x, y) => anvilFace(x, y, 1)),
  damaged_anvil_top: (t: Tile) => t.each((x, y) => anvilFace(x, y, 2)),
  loom_front: (t: Tile) =>
    t.each((x, y) => {
      if (x < 2 || x > 13 || y < 2 || y > 13) return plankAt(WOOD.oak, x, y)
      return x % 2 === 0 ? shade([236, 230, 214], 1) : shade([196, 70, 60], 0.9 + hash(x, y, 1061) * 0.1)
    }),
  // paper lanterns: the plain one; the dyed ones below
  paper_lantern_side: (t: Tile) => paperLantern(t, null),
  paper_lantern_top: (t: Tile) => t.each((x, y) => (x >= 5 && x <= 10 && y >= 5 && y <= 10 ? shade([92, 60, 34], 1.05) : x >= 3 && x <= 12 && y >= 3 && y <= 12 ? PAPER : null)),
  // flower pot: terracotta with a rim, earth inside
  flower_pot: (t: Tile) => t.each((x, y) => (y >= 10 ? shade([158, 82, 54], y === 10 ? 1.12 : 0.9 + hash(x, y, 1071) * 0.08) : null)),
  flower_pot_top: (t: Tile) => t.each((x, y) => (x >= 5 && x <= 10 && y >= 5 && y <= 10 ? (x === 5 || x === 10 || y === 5 || y === 10 ? shade([158, 82, 54], 1.1) : shade([92, 64, 40], 0.9 + hash(x, y, 1072) * 0.15)) : null)),
  flower_pot_bottom: (t: Tile) => t.each((x, y) => (x >= 5 && x <= 10 && y >= 5 && y <= 10 ? shade([158, 82, 54], 0.8) : null))
})
for (const [c, rgb] of Object.entries(COLOR_RGB)) P[`${c}_paper_lantern_side`] = t => paperLantern(t, rgb)

// ------------------------------------------------------------ decoration (2026-12): candles, ivy, ferns
// candles: the wax box covers texels 6..9 across and 9..15 down on its sides, 6..9 square on top
for (const [c, rgb] of Object.entries(COLOR_RGB)) {
  const wax = mix(rgb, [250, 244, 226], 0.18)
  const melt = mix(wax, [255, 255, 255], 0.24)
  P[`${c}_candle_side`] = t =>
    t.each((x, y) => {
      if (x < 6 || x > 9 || y < 9) return null
      // a drip or two down from the melted rim, lit on the left
      const drip = y <= (x === 7 ? 11 : x === 9 ? 10 : 9)
      const s = x === 6 ? 1.1 : x === 9 ? 0.82 : 1
      return shade(drip ? melt : wax, s * (0.96 + hash(x, y, 1501) * 0.06))
    })
  P[`${c}_candle_top`] = t =>
    t.each((x, y) => {
      if (x < 6 || x > 9 || y < 6 || y > 9) return null
      if (x === 7 && y === 7) return [44, 32, 26]
      return x >= 7 && x <= 8 && y >= 7 && y <= 8 ? shade(wax, 0.85) : melt
    })
}
// the flame (squeezed into a little crossed pair above the wick): a teardrop, white-hot inside
P.candle_flame = t =>
  t.each((x, y) => {
    if (y >= 13) return x >= 7 && x <= 8 ? [44, 32, 26] : null
    const w = y >= 9 ? 5.5 - (y - 9) * 0.9 : 0.6 + y * 0.55
    const d = Math.abs(x - 7.5)
    if (d > w) return null
    if (d < w * 0.45 && y > 3) return GLOW_HOT
    return d < w * 0.8 ? [255, 192, 74] : [242, 124, 34]
  })
// ivy: strands of small leaves hanging from the top edge (the long ones reach the bottom, so ivy under ivy joins up)
P.ivy = t => {
  t.each(() => null)
  const leafA: Rgb = [66, 132, 50]
  const leafB: Rgb = [98, 166, 64]
  const stem: Rgb = [58, 92, 38]
  const put = (x: number, y: number, c: Rgb) => {
    if (x >= 0 && x < 16 && y >= 0 && y < 16) t.set(x, y, c)
  }
  for (let k = 0; k < 6; k++) {
    const x0 = 1 + Math.round(k * 2.6) + Math.floor(hash(k, 1, 1511) * 2)
    const h = k % 2 === 0 ? 16 : 7 + Math.floor(hash(k, 2, 1511) * 6)
    for (let y = 0; y < h; y++) {
      const x = x0 + (Math.sin((y + k * 5) * 0.6) > 0.55 ? 1 : 0)
      put(x, y, shade(stem, 0.9 + hash(x, y, 1512) * 0.2))
      if ((y + k * 2) % 3 !== 1) continue
      // a leaf: two by two, on alternate sides, a light corner
      const side = (Math.floor(y / 3) + k) % 2 ? -1 : 1
      const c = hash(k, y, 1513) > 0.5 ? leafA : leafB
      put(x + side, y, shade(c, 1.15))
      put(x + side * 2, y, c)
      put(x + side, y + 1, shade(c, 0.9))
      put(x + side * 2, y + 1, shade(c, 0.8))
    }
  }
}
// signs: pale planks, the boards running across
P.sign = t =>
  t.each((x, y) => {
    const board = y >> 2
    if ((y & 3) === 3) return shade([150, 112, 66], 0.92)
    return shade([190, 152, 98], 0.92 + hash(x >> 2, board, 1611) * 0.08 + fbm(x * 0.5, y * 2, 1612) * 0.06)
  })

// banners: a rod (rows 0-1), the cloth with a trim, an emblem and a swallowtail notch
for (const [c, rgb] of Object.entries(COLOR_RGB)) {
  const lum = rgb[0] * 0.3 + rgb[1] * 0.59 + rgb[2] * 0.11
  const trim = lum > 150 ? shade(rgb, 0.68) : mix(rgb, [255, 228, 150], 0.6)
  P[`${c}_banner`] = t =>
    t.each((x, y) => {
      if (y <= 1) return x >= 1 && x <= 14 ? shade([112, 78, 44], y === 0 ? 1.1 : 0.82) : null
      if (x < 2 || x > 13) return null
      if (y >= 13 && Math.abs(x - 7.5) < (y - 12) * 1.6) return null
      if (x === 2 || x === 13 || y === 2) return trim
      const d = Math.abs(x - 7.5) + Math.abs(y - 7.5)
      if (d < 1.2 || (d >= 3 && d < 4.1)) return trim
      return shade(rgb, 0.92 + Math.sin(x * 1.4) * 0.06 + hash(x, y, 1601) * 0.03)
    })
}

// ------------------------------------------------------------ lights (2026-12)
// Each shape's boxes take the texels where they sit (sim/shapes.ts), so a side tile is painted in bands: the
// rows are heights (row 0 = the top of the block), the columns where each box stands.
const LAMP_BRASS: Rgb = [196, 154, 74]
const LAMP_BRASS_LIGHT: Rgb = [232, 198, 112]
const LAMP_BRASS_DARK: Rgb = [128, 92, 42]
const LINEN: Rgb = [240, 226, 196]
/** fabric lit from inside: brightest in the middle rows, fine vertical pleats */
const shadeCloth = (rgb: Rgb, x: number, y: number, top: number, bottom: number) => {
  const mid = (top + bottom) / 2
  const lit = 0.32 + 0.3 * (1 - Math.abs(y - mid) / ((bottom - top) / 2))
  return shade(mix(rgb, [255, 246, 220], lit), (x % 2 ? 0.95 : 1.04) * (0.98 + hash(x, y, 1701) * 0.04))
}
// table lamps: the shade (rows 2-8, columns 3-12) with a trim top and bottom, a brass stem and foot
for (const [c, rgb] of Object.entries(COLOR_RGB)) {
  const trim = shade(mix(rgb, LAMP_BRASS, 0.35), 0.78)
  P[`${c}_table_lamp_side`] = t =>
    t.each((x, y) => {
      if (y >= 2 && y <= 8 && x >= 3 && x <= 12) return y === 2 || y === 8 ? trim : shadeCloth(rgb, x, y, 2, 8)
      if (y >= 9 && y <= 14 && x >= 7 && x <= 8) return x === 7 ? LAMP_BRASS_LIGHT : LAMP_BRASS
      if (y === 15 && x >= 5 && x <= 10) return x === 5 ? LAMP_BRASS : LAMP_BRASS_DARK
      return null
    })
  // from above: the shade's rim, a wire ring, the bulb glowing inside
  P[`${c}_table_lamp_top`] = t =>
    t.each((x, y) => {
      if (x < 3 || x > 12 || y < 3 || y > 12) return null
      if (x === 3 || x === 12 || y === 3 || y === 12) return trim
      const d = Math.hypot(x - 7.5, y - 7.5)
      return d < 1.8 ? GLOW_HOT : mix(GLOW, mix(rgb, [255, 240, 210], 0.55), Math.min(1, d / 5))
    })
}
// floor lamp: a linen shade (rows 0-5), a bronze pole (columns 7-8) and a heavy foot (row 15)
P.floor_lamp_side = t =>
  t.each((x, y) => {
    if (y <= 5 && x >= 3 && x <= 12) return y === 0 || y === 5 ? shade(LINEN, 0.8) : shadeCloth(LINEN, x, y, 0, 5)
    if (y >= 6 && y <= 14 && x >= 7 && x <= 8) return x === 7 ? shade(LAMP_BRASS_DARK, 1.25) : LAMP_BRASS_DARK
    if (y === 15 && x >= 4 && x <= 11) return shade(LAMP_BRASS_DARK, 0.8)
    return null
  })
// from above: the shade's rim, a dark wire ring (also the foot's edge), the light inside
P.floor_lamp_top = t =>
  t.each((x, y) => {
    if (x < 3 || x > 12 || y < 3 || y > 12) return null
    if (x === 3 || x === 12 || y === 3 || y === 12) return shade(LINEN, 0.82)
    if (x === 4 || x === 11 || y === 4 || y === 11) return shade(LAMP_BRASS_DARK, 0.85)
    return Math.hypot(x - 7.5, y - 7.5) < 1.8 ? GLOW_HOT : GLOW
  })
// lamp post: a slim column of dark painted iron, a light edge, a ring every half block
const POST: Rgb = [46, 50, 58]
P.lamp_post = t => t.each((x, y) => (y % 8 === 0 ? shade(POST, 1.5) : shade(POST, x === 6 ? 1.45 : x === 9 ? 0.8 : 1 + hash(x, y, 1702) * 0.06)))
P.lamp_post_top = t => t.each((x, y) => (x === 6 || x === 9 || y === 6 || y === 9 ? shade(POST, 1.2) : POST))
// street lamp: the post (rows 7-15), a collar (row 6), a glass lantern (rows 1-5, a frame round it), a cap (row 0)
P.street_lamp_side = t =>
  t.each((x, y) => {
    if (y === 0) return x >= 3 && x <= 12 ? shade(POST, 1.3) : null
    if (y <= 5) {
      if (x < 4 || x > 11) return null
      if (x === 4 || x === 11 || y === 1 || y === 5) return shade(POST, 1.1)
      return x >= 6 && x <= 9 && y >= 2 && y <= 4 ? GLOW_HOT : GLOW
    }
    if (y === 6) return x >= 5 && x <= 10 ? shade(POST, 1.35) : null
    return x >= 6 && x <= 9 ? shade(POST, x === 6 ? 1.45 : x === 9 ? 0.8 : 1) : null
  })
P.street_lamp_top = t => t.each((x, y) => (x >= 7 && x <= 8 && y >= 7 && y <= 8 ? shade(POST, 1.6) : x === 3 || x === 12 || y === 3 || y === 12 ? shade(POST, 1.15) : shade(POST, 1.3)))
// from below: the cap's edge, a ring of the lantern's glass, the collar
P.street_lamp_bottom = t =>
  t.each((x, y) => {
    if (x === 4 || x === 11 || y === 4 || y === 11) return GLOW
    return shade(POST, x >= 5 && x <= 10 && y >= 5 && y <= 10 ? 1.1 : 1.3)
  })
// garden lamp: a pale stone bollard (rows 8-15), a glowing band behind thin bars (rows 4-7), an iron cap (row 3)
const BOLLARD: Rgb = [176, 172, 164]
P.garden_lamp_side = t =>
  t.each((x, y) => {
    if (y === 3) return x >= 4 && x <= 11 ? shade(POST, 1.3) : null
    if (x < 5 || x > 10 || y < 3) return null
    if (y <= 7) return x === 5 || x === 10 || x === 7 || x === 8 ? (x === 7 || x === 8 ? (y === 5 ? GLOW_HOT : GLOW) : shade(POST, 1.2)) : y === 5 || y === 6 ? GLOW_HOT : GLOW
    return shade(BOLLARD, (x === 5 ? 1.08 : x === 10 ? 0.86 : 1) * (y === 8 ? 0.85 : 0.96 + hash(x, y, 1703) * 0.06))
  })
P.garden_lamp_top = t => t.each((x, y) => (x >= 7 && x <= 8 && y >= 7 && y <= 8 ? shade(POST, 1.7) : shade(POST, x === 4 || x === 11 || y === 4 || y === 11 ? 1.1 : 1.35)))
// chandelier: gilded hub and arms, a chain (rows 0-3), four candles (columns 1-2, 7-8, 13-14) with glowing tips
P.chandelier_side = t =>
  t.each((x, y) => {
    const candle = x === 1 || x === 2 || x === 7 || x === 8 || x === 13 || x === 14
    if (y <= 3) return x === 7 || x === 8 ? (y % 2 ? shade(IRON, 0.9) : IRON_DARK) : null
    if (candle && y >= 5 && y <= 6) return y === 5 ? GLOW_HOT : GLOW
    if (candle && y >= 7 && y <= 8) return shade([246, 238, 220], x % 2 ? 0.92 : 1)
    return shade(LAMP_BRASS, (y === 9 ? 0.85 : 1) * (x % 3 === 0 ? 1.12 : 1))
  })
P.chandelier_top = t =>
  t.each((x, y) => {
    const tip = ((x === 1 || x === 2 || x === 13 || x === 14) && (y === 7 || y === 8)) || ((y === 1 || y === 2 || y === 13 || y === 14) && (x === 7 || x === 8))
    return tip ? GLOW_HOT : shade(LAMP_BRASS, (x + y) % 4 === 0 ? 1.15 : 0.95)
  })
// wall lamp: a frosted glass globe glowing (rows 4-9) in a brass frame, the brass plate and arm below
P.wall_lamp_side = t =>
  t.each((x, y) => {
    if (y >= 10) return shade(LAMP_BRASS, x % 2 ? 0.9 : 1.05)
    if (x <= 4 || x >= 11 || y <= 3) return LAMP_BRASS_DARK
    if (x === 5 || x === 10 || y === 4 || y === 9) return LAMP_BRASS
    return Math.abs(x - 7.5) < 1.5 && y >= 6 && y <= 7 ? GLOW_HOT : mix(GLOW, [255, 255, 240], 0.25)
  })
P.wall_lamp_top = t => t.each((x, y) => (Math.hypot(x - 7.5, y - 7.5) < 3 ? mix(GLOW, [255, 255, 240], 0.3) : LAMP_BRASS))

// ------------------------------------------------------------ modern building (2026-12)
// smooth warm white render, barely any texture (it reads as a clean wall from any distance)
P.white_plaster = t => t.each((x, y) => shade([238, 234, 226], 0.965 + fbm(x * 0.6, y * 0.6, 1801) * 0.05 + hash(x, y, 1802) * 0.015))
// precast concrete panels: a sunk joint round each, four form-tie holes, a faint cloud
P.concrete_panels = t =>
  t.each((x, y) => {
    const c: Rgb = [170, 170, 166]
    if (x === 0 || y === 0) return shade(c, 0.74)
    if (x === 15 || y === 15) return shade(c, 1.07)
    if ((x === 3 || x === 12) && (y === 3 || y === 12)) return shade(c, 0.7)
    return shade(c, 0.95 + fbm(x, y, 1803) * 0.08 + hash(x, y, 1804) * 0.02)
  })
// dark metal cladding: anthracite sheets with a standing seam every 4 texels
P.dark_metal_panels = t =>
  t.each((x, y) => {
    const c: Rgb = [54, 58, 64]
    const k = x % 4
    if (k === 0) return shade(c, 1.45)
    if (k === 1) return shade(c, 0.78)
    return shade(c, 1 + (k === 2 ? 0.06 : 0) - y * 0.006 + hash(x, y, 1805) * 0.03)
  })
// walnut slats: upright battens with dark gaps between, a grain running down each
P.wood_slats = t =>
  t.each((x, y) => {
    const c: Rgb = [116, 78, 48]
    if (x % 4 === 3) return [34, 24, 18]
    const slat = x >> 2
    return shade(c, 0.88 + hash(slat, 0, 1806) * 0.16 + fbm(x * 2, y * 0.5, 1807 + slat) * 0.12 + (x % 4 === 0 ? 0.06 : 0))
  })
// big marble tiles: four squares, pale grout, soft grey veins
P.marble_tiles = t =>
  t.each((x, y) => {
    if (x % 8 === 0 || y % 8 === 0) return [204, 202, 198]
    const vein = Math.abs(Math.sin((x + y * 0.6) * 0.55 + fbm(x, y, 1808) * 3)) < 0.12
    return shade(vein ? [186, 186, 190] : [236, 234, 230], 0.97 + hash(x, y, 1809) * 0.03)
  })
// terrazzo: creamy ground with chips of stone in a few colours
const CHIPS: Rgb[] = [[120, 120, 124], [196, 150, 96], [204, 132, 120], [104, 140, 112], [64, 64, 70]]
P.terrazzo = t =>
  t.each((x, y) => {
    const h = hash(x, y, 1810)
    if (h > 0.84) return CHIPS[Math.floor(hash(x, y, 1811) * CHIPS.length)]
    return shade([228, 222, 210], 0.96 + hash(x, y, 1812) * 0.05)
  })
// slate tiles: dark stone in staggered 8 x 4 tiles, each a slightly different shade
P.slate_tiles = t =>
  t.each((x, y) => {
    const row = y >> 2
    const off = row % 2 ? 4 : 0
    if (y % 4 === 0 || (x + off) % 8 === 0) return [40, 42, 46]
    const tile = ((x + off) >> 3) + row * 3
    return shade([70, 74, 80], 0.9 + hash(tile, 0, 1813) * 0.18 + hash(x, y, 1814) * 0.05)
  })
// travertine: warm beige stone, soft horizontal bands, little pits, a joint on two sides
P.travertine = t =>
  t.each((x, y) => {
    const c: Rgb = [218, 200, 166]
    if (x === 0 || y === 0) return shade(c, 0.84)
    if (hash(x, y, 1815) > 0.94) return shade(c, 0.8)
    return shade(c, 0.95 + Math.sin(y * 1.3 + fbm(x, y, 1816) * 2.5) * 0.035 + hash(x, y, 1817) * 0.02)
  })
// framed glass: clear, in a slim black frame (rows of it make a modern window wall)
P.framed_glass = t =>
  t.each((x, y) => {
    if (x === 0 || y === 0 || x === 15 || y === 15) return [30, 32, 36]
    if ((x + y === 7 || x + y === 8) && x >= 2 && x <= 6) return [236, 246, 252]
    return null
  })

// paintings: a dark wooden frame round a 14 x 14 picture (u, v: 0..13 inside the frame)
const FRAME: Rgb = [96, 64, 38]
const painting = (t: Tile, pic: (u: number, v: number) => Rgb) =>
  t.each((x, y) => {
    if (x === 0 || y === 0 || x === 15 || y === 15) return shade(FRAME, x === 0 || y === 0 ? 1.15 : 0.8)
    return pic(x - 1, y - 1)
  })
const sky = (v: number, top: Rgb, low: Rgb, h: number) => mix(top, low, Math.min(1, v / h))
P.sunset_sea_painting = t =>
  painting(t, (u, v) => {
    if (v < 8) {
      const d = Math.hypot(u - 6.5, v - 6.2)
      if (d < 2.3) return mix([255, 240, 170], [255, 196, 96], d / 2.3)
      return sky(v, [104, 70, 140], [250, 168, 84], 8)
    }
    // the sea, the sun's path across it
    const path = Math.abs(u - 6.5) < 2.2 - (v - 8) * 0.15 && hash(u, v, 1621) > 0.35
    return path ? [252, 190, 100] : shade([40, 62, 112], 0.9 + ((u + v * 3) % 4 === 0 ? 0.18 : 0) + hash(u, v, 1622) * 0.05)
  })
P.mountain_lake_painting = t =>
  painting(t, (u, v) => {
    const peak = Math.min(2 + Math.abs(u - 4) * 1.2, 4 + Math.abs(u - 10) * 0.9)
    if (v >= 10) {
      // the lake mirrors the peaks
      const m = 19 - v
      if (m >= peak && m < 10) return mix([86, 112, 150], [60, 90, 140], 0.4)
      return shade([70, 120, 176], 0.9 + hash(u, v, 1631) * 0.1)
    }
    if (v === 9) return [70, 128, 60]
    if (v >= peak) return v < peak + 1.5 && peak < 5 ? [236, 240, 246] : shade([104, 104, 120], 0.85 + (u % 3 === 0 ? 0.1 : 0) + hash(u, v, 1632) * 0.08)
    return sky(v, [110, 170, 230], [196, 226, 250], 9)
  })
P.flower_vase_painting = t =>
  painting(t, (u, v) => {
    const blooms: [number, number, Rgb][] = [[4, 3, [222, 60, 70]], [7, 2, [250, 210, 70]], [10, 3.5, [236, 120, 170]], [5.5, 5.5, [250, 250, 240]], [8.8, 5.6, [200, 80, 200]]]
    for (const [bx, by, c] of blooms) {
      const d = Math.hypot(u - bx, v - by)
      if (d < 0.8) return [250, 220, 90]
      if (d < 1.7) return shade(c, 1.05 - d * 0.1)
    }
    if (v >= 7 && v <= 11 && Math.abs(u - 7) <= (v === 7 ? 1 : v === 11 ? 1.5 : 2.4)) return shade([70, 110, 190], u < 7 ? 1.12 : 0.88)
    if (v < 7 && v > 3 && (u === 6 || u === 8 || (u === 7 && v > 2))) return [66, 128, 52]
    if (v >= 12) return shade([128, 84, 50], v === 12 ? 1.15 : 0.95)
    return shade([84, 70, 96], 0.94 + hash(u >> 1, v >> 1, 1641) * 0.08)
  })
P.night_sky_painting = t =>
  painting(t, (u, v) => {
    const hill = 10 + Math.sin(u * 0.5) * 1.2
    if (v >= hill) return u === 3 && v >= hill + 0.5 && v < hill + 2 ? [252, 210, 110] : shade([22, 34, 30], 0.9 + hash(u, v, 1651) * 0.1)
    const moon = Math.hypot(u - 10, v - 3)
    if (moon < 2.2 && Math.hypot(u - 9, v - 2.4) > 1.9) return [246, 238, 196]
    if (hash(u, v, 1652) > 0.93) return [250, 250, 236]
    const swirl = Math.sin(u * 0.7 + v * 0.9) * 0.5 + 0.5
    return mix([18, 26, 70], [52, 78, 150], swirl * 0.5 + (1 - v / 10) * 0.2)
  })
P.green_hills_painting = t =>
  painting(t, (u, v) => {
    // a tree on the near hill
    if (u >= 9 && u <= 10 && v >= 6 && v <= 8) return [96, 66, 40]
    if (Math.hypot(u - 9.5, v - 4.5) < 2.3) return shade([52, 120, 50], 0.9 + hash(u, v, 1661) * 0.2)
    const far = 7 + Math.sin(u * 0.45 + 1) * 1.2
    const near = 9 + Math.sin(u * 0.35 + 3) * 1.5
    if (v >= near) return shade([96, 168, 62], 0.92 + hash(u, v, 1662) * 0.1)
    if (v >= far) return shade([132, 186, 90], 0.95 + hash(u, v, 1663) * 0.06)
    const cloud = Math.hypot((u - 4) * 0.6, v - 2.5) < 1.4 || Math.hypot((u - 6) * 0.6, v - 2) < 1.2
    return cloud ? [250, 250, 252] : sky(v, [120, 180, 236], [200, 230, 250], 8)
  })
P.sailboat_painting = t =>
  painting(t, (u, v) => {
    // the sail, the mast, the hull
    if (u === 7 && v >= 2 && v <= 9) return [90, 62, 40]
    if (u > 7 && v >= 3 && v <= 9 && u - 7 <= (v - 2) * 0.6) return shade([246, 244, 236], u === 8 ? 0.92 : 1)
    if (u < 7 && v >= 4 && v <= 9 && 7 - u <= (v - 3) * 0.45) return [236, 232, 220]
    if (v === 10 && u >= 3 && u <= 11) return [120, 70, 44]
    if (v === 11 && u >= 4 && u <= 10) return [100, 58, 38]
    if (v >= 10) return shade([40, 100, 160], 0.88 + ((u + v * 2) % 5 === 0 ? 0.2 : 0) + hash(u, v, 1671) * 0.06)
    return sky(v, [130, 190, 240], [210, 236, 250], 10)
  })
P.cottage_painting = t =>
  painting(t, (u, v) => {
    // a red roof, white walls, a door and a window, a chimney, a path
    if (u === 10 && v >= 2 && v <= 4) return [120, 70, 60]
    if (v >= 3 && v <= 6 && Math.abs(u - 7) <= v - 1.5) return shade([186, 60, 50], (u + v) % 2 ? 1 : 0.9)
    if (v >= 7 && v <= 11 && u >= 3 && u <= 11) {
      if (u >= 6 && u <= 7 && v >= 9) return [110, 72, 44]
      if (u === 9 && v === 8) return [250, 220, 120]
      return shade([238, 232, 216], 0.95 + hash(u, v, 1681) * 0.05)
    }
    if (v >= 12) return Math.abs(u - 6.5) < (v - 10) * 0.8 ? [196, 170, 120] : shade([88, 160, 62], 0.92 + hash(u, v, 1682) * 0.1)
    if (v === 11 || v >= 7) return shade([88, 160, 62], 0.95)
    return sky(v, [120, 184, 240], [206, 232, 250], 8)
  })
P.shapes_painting = t =>
  painting(t, (u, v) => {
    if (Math.hypot(u - 4, v - 4) < 2.8) return [214, 58, 52]
    if (u >= 7 && u <= 12 && v >= 2 && v <= 6) return [250, 200, 60]
    if (v >= 7 && v <= 12 && Math.abs(u - 5) <= (v - 7) * 0.7) return [52, 92, 180]
    if (u >= 9 && u <= 12 && v >= 9 && v <= 12) return (u + v) % 2 ? [30, 30, 36] : [240, 236, 226]
    if (u === 8 || v === 7) return [36, 34, 40]
    return [238, 228, 204]
  })

// 2 x 2 paintings: one 32 x 32 picture (a frame round 30 x 30) cut into four tiles; parts 0, 1 the bottom half, 2, 3 the top
const bigPainting = (name: string, pic: (u: number, v: number) => Rgb) => {
  for (let q = 0; q < 4; q++)
    P[`${name}_big_painting_${q}`] = t =>
      t.each((x, y) => {
        const X = x + (q & 1) * 16
        const Y = y + (q >> 1 ? 0 : 16)
        if (X === 0 || Y === 0 || X === 31 || Y === 31) return shade(FRAME, X === 0 || Y === 0 ? 1.15 : 0.8)
        if (X === 1 || Y === 1 || X === 30 || Y === 30) return shade([176, 136, 72], X === 1 || Y === 1 ? 1.1 : 0.85)
        return pic(X - 2, Y - 2)
      })
}
// a lighthouse on a cliff at sunset, its beam across the sky
bigPainting('lighthouse', (u, v) => {
  const tower = u >= 7 && u <= 10 && v >= 6 && v <= 17
  if (u >= 6 && u <= 11 && v >= 3 && v <= 5) return v === 4 && u >= 7 && u <= 10 ? [255, 236, 150] : [60, 52, 50]
  if (u >= 7 && u <= 10 && v === 2) return [170, 40, 36]
  if (tower) return Math.floor((v - 6) / 3) % 2 ? [196, 46, 40] : shade([240, 236, 226], u === 7 ? 1.05 : 0.92)
  const cliff = 18 + Math.max(0, u - 12) * 0.9 - Math.sin(u * 0.9) * 0.6
  if (v >= cliff && u < 22) return shade([92, 80, 72], 0.85 + hash(u >> 1, v >> 1, 1701) * 0.25)
  if (v >= 20) {
    const glint = Math.abs(u - 21) < 3 - (v - 20) * 0.2 && hash(u, v, 1702) > 0.4
    return glint ? [250, 186, 110] : shade([46, 70, 120], 0.88 + ((u + v * 3) % 5 === 0 ? 0.18 : 0))
  }
  // the beam: a pale wedge to the right of the lamp
  if (u > 11 && Math.abs(v - 4 - (u - 11) * 0.12) < (u - 11) * 0.18) return mix(sky(v, [96, 66, 132], [252, 170, 96], 20), [255, 244, 200], 0.45)
  const sun = Math.hypot(u - 21, v - 18)
  if (sun < 3) return mix([255, 236, 160], [255, 180, 90], sun / 3)
  return sky(v, [86, 60, 130], [252, 162, 88], 20)
})
// a river winding out of blue mountains between dark pines
bigPainting('forest_river', (u, v) => {
  const river = Math.abs(u - (14 + Math.sin(v * 0.35) * (v / 6))) < 0.6 + Math.max(0, v - 12) * 0.28
  const pine = (cx: number, base: number, h: number) => v <= base && v >= base - h && Math.abs(u - cx) <= (v - (base - h)) * 0.35
  for (const [cx, base, h] of [[3, 28, 14], [7, 26, 11], [24, 27, 13], [27.5, 29, 15], [20, 22, 7]] as const)
    if (pine(cx, base, h)) return shade([30, 72, 44], 0.85 + hash(u, v, 1711) * 0.2)
  if (v >= 12 && river) return shade([90, 150, 210], 0.9 + ((u + v) % 4 === 0 ? 0.15 : 0))
  if (v >= 12) return shade([84, 140, 64], 0.85 + hash(u >> 1, v >> 1, 1712) * 0.15 + (v - 12) * 0.006)
  const ridge = 7 + Math.sin(u * 0.4) * 2 + Math.sin(u * 0.9 + 1) * 1
  if (v >= ridge) return v < ridge + 1.2 && ridge < 7 ? [236, 240, 248] : shade([98, 118, 160], 0.9 + (v - ridge) * 0.03)
  return sky(v, [126, 176, 232], [214, 232, 248], 10)
})
// a castle on a green hill, flags flying
bigPainting('castle', (u, v) => {
  const hill = 20 + Math.abs(u - 15) * 0.25
  // towers, walls, a gate, flags
  if ((u === 6 || u === 24) && v >= 2 && v <= 4) return [90, 70, 50]
  if ((u === 7 || u === 25) && v >= 2 && v <= 3) return [200, 40, 50]
  const tower = (u >= 5 && u <= 8) || (u >= 22 && u <= 25)
  const keep = u >= 12 && u <= 18
  if (tower && v >= 5 && v < hill) return v === 5 && u % 2 === 0 ? sky(v, [110, 170, 230], [200, 228, 250], 20) : shade([150, 150, 156], u === 5 || u === 22 ? 1.08 : 0.92)
  if (keep && v >= 8 && v < hill) {
    if (v === 8 && u % 2 === 1) return sky(v, [110, 170, 230], [200, 228, 250], 20)
    if (u >= 14 && u <= 16 && v >= hill - 4) return [70, 50, 36]
    if ((u === 13 || u === 17) && v === 11) return [40, 40, 56]
    return shade([168, 166, 170], 0.94 + hash(u, v, 1721) * 0.08)
  }
  if (u > 8 && u < 22 && v >= 13 && v < hill) return shade([140, 140, 146], 0.92 + hash(u, v, 1722) * 0.08)
  if (v >= hill) return Math.abs(u - 15) < (v - hill) * 0.5 + 1 ? [200, 176, 128] : shade([96, 168, 70], 0.88 + hash(u >> 1, v, 1723) * 0.15)
  const cloud = Math.hypot((u - 20) * 0.5, v - 6) < 1.5 || Math.hypot((u - 23) * 0.5, v - 5.5) < 1.2
  return cloud ? [250, 250, 252] : sky(v, [110, 170, 230], [200, 228, 250], 20)
})
// green and violet lights over snowy peaks and a frozen lake
bigPainting('aurora', (u, v) => {
  const peak = Math.min(14 + Math.abs(u - 8) * 0.9, 12 + Math.abs(u - 21) * 0.8)
  if (v >= 22) {
    // the lake mirrors the lights
    const m = 43 - v
    const band = Math.abs(m - (7 + Math.sin(u * 0.35) * 2.5))
    return band < 1.4 ? mix([40, 64, 90], [90, 230, 160], 0.5) : shade([30, 44, 66], 0.9 + hash(u, v, 1731) * 0.1)
  }
  if (v >= peak) return v < peak + 2 ? [228, 236, 246] : shade([60, 70, 92], 0.85 + hash(u, v, 1732) * 0.1)
  const g = Math.abs(v - (7 + Math.sin(u * 0.35) * 2.5))
  const p = Math.abs(v - (4 + Math.sin(u * 0.25 + 2) * 2))
  if (g < 1.6) return mix([90, 240, 160], [20, 30, 60], g / 1.6)
  if (p < 1.2) return mix([190, 110, 230], [20, 30, 60], p / 1.2)
  if (hash(u, v, 1733) > 0.94) return [240, 244, 255]
  return sky(v, [12, 18, 46], [30, 46, 86], 20)
})

// fern: fronds arching out of the ground, leaflets along each
P.fern = t => {
  t.each(() => null)
  const put = (x: number, y: number, c: Rgb) => {
    const xi = Math.round(x)
    const yi = Math.round(y)
    if (xi >= 0 && xi < 16 && yi >= 0 && yi < 16) t.set(xi, yi, c)
  }
  for (const [dir, len] of [[-1, 13], [1, 13], [-0.5, 15], [0.5, 15], [0, 14]] as const) {
    for (let i = 0; i < len; i++) {
      const p = i / len
      const lean = Math.abs(dir)
      const x = 7.5 + dir * p * 7
      // rises, then droops at the tip the more it leans
      const y = 15 - p * (14 - lean * 6) + p * p * lean * 6
      const c = mix([56, 116, 40], [128, 192, 84], p * 0.8)
      put(x, y, shade(c, 0.85))
      if (i < 2 || i % 2) continue
      const leaf = shade(c, 1.05 + hash(i, len, 1521) * 0.1)
      if (lean > 0.6) {
        put(x, y - 1, leaf)
        put(x, y + 1, shade(leaf, 0.85))
      } else {
        put(x - 1, y, leaf)
        put(x + 1, y, shade(leaf, 0.85))
      }
    }
  }
}

// ------------------------------------------------------------ content phase 11: circuits, pistons, machines, rails
/** spark power: cold blue-grey when dark, bright electric cyan at full power */
const SPARK: Rgb[] = [[52, 66, 92], [58, 118, 170], [84, 176, 236], [170, 238, 255]]
const cobbleCells = cells(11, 51)
const cobbleAt = (x: number, y: number, f = 1) => {
  const v = cobbleCells(x, y)
  if (v.d2 - v.d1 < 1.15) return shade(STONE, (0.5 + hash(x, y, 52) * 0.08) * f)
  return shade(STONE, (0.78 + hash(v.id, 0, 53) * 0.3) * f)
}
const SMOOTH: Rgb = [168, 168, 170]
const smoothAt = (x: number, y: number) => shade(SMOOTH, 0.94 + vnoise(x, y, 8, 1301) * 0.08)
const GOLD_RAIL: Rgb = [232, 188, 60]
const IRON_RAIL: Rgb = [176, 176, 184]
const TIE: Rgb = [112, 80, 46]
/** a straight rail running down the tile (ns) or across it (ew); `mid` colours the centre strip (powered / detector / activator) */
const railTex = (t: Tile, ew: boolean, rail: Rgb, mid: Rgb | null) =>
  t.each((px, py) => {
    const x = ew ? py : px
    const y = ew ? px : py
    if (x === 3 || x === 12) return shade(rail, y % 4 === 0 ? 0.82 : 1 + (x === 3 ? 0.08 : -0.04))
    if (mid && x >= 6 && x <= 9 && y % 2 === 0) return mid
    if (x >= 1 && x <= 14 && y % 4 >= 1 && y % 4 <= 2) return shade(TIE, 0.86 + hash(x, y >> 2, 1311) * 0.22 - (y % 4 === 2 ? 0.1 : 0))
    return null
  })
/** a curved rail joining the two sides around corner (cx, cy) */
const railCurve = (t: Tile, cx: number, cy: number) =>
  t.each((x, y) => {
    const dx = x + 0.5 - cx
    const dy = y + 0.5 - cy
    const d = Math.hypot(dx, dy)
    if (Math.abs(d - 4) < 0.75 || Math.abs(d - 12.8) < 0.75) return shade(IRON_RAIL, 0.95 + hash(x, y, 1312) * 0.1)
    const a = Math.atan2(Math.abs(dy), Math.abs(dx)) / (Math.PI / 2)
    if (d > 2.4 && d < 14.6 && Math.abs(((a * 4) % 1) - 0.5) < 0.17) return shade(TIE, 0.86 + hash(Math.floor(a * 4), 0, 1313) * 0.2)
    return null
  })

Object.assign(P, {
  ...Object.fromEntries([0, 1, 2, 3].map(k => [`spark_wire_${k}`, (t: Tile) => t.each((x, y) => shade(SPARK[k], 0.7 + hash(x, y, 1300 + k) * 0.45 + (k === 3 && hash(x, y, 1305) > 0.85 ? 0.3 : 0)))])),
  spark_block: (t: Tile) =>
    t.each((x, y) => {
      const edge = x === 0 || y === 0 || x === 15 || y === 15
      const trace = (x % 5 === 2 && y > 1 && y < 14) || (y % 5 === 2 && x > 1 && x < 14)
      if (edge) return shade(SPARK[1], 0.6)
      if (trace) return shade(SPARK[3], 0.9 + hash(x, y, 1306) * 0.1)
      return shade(SPARK[2], 0.62 + vnoise(x, y, 4, 1307) * 0.25)
    }),
  spark_torch: (t: Tile) =>
    t.each((x, y) => {
      if (x < 7 || x > 8 || y < 6) return null
      if (y === 6) return x === 7 ? [220, 252, 255] : [150, 236, 255]
      if (y === 7) return x === 7 ? [84, 196, 250] : [48, 140, 220]
      return x === 7 ? [128, 92, 52] : [92, 64, 34]
    }),
  spark_torch_off: (t: Tile) =>
    t.each((x, y) => {
      if (x < 7 || x > 8 || y < 6) return null
      if (y <= 7) return x === 7 ? [70, 84, 104] : [52, 62, 80]
      return x === 7 ? [118, 86, 50] : [86, 60, 32]
    }),
  lever: (t: Tile) => t.each((x, y) => (x === 7 || x === 8 ? plankAt(WOOD.oak, x, y) : cobbleAt(x, y))),
  relay_top: (t: Tile) => t.each((x, y) => (x === 0 || y === 0 || x === 15 || y === 15 ? shade(SMOOTH, 0.82) : smoothAt(x, y))),
  gauge_top: (t: Tile) => t.each((x, y) => (Math.hypot(x - 7.5, y - 7.5) < 2.2 ? shade([236, 226, 210], 0.95 + hash(x, y, 1308) * 0.08) : x === 0 || y === 0 || x === 15 || y === 15 ? shade(SMOOTH, 0.82) : smoothAt(x, y))),
  // the slab's edge at the bottom; above it the little torches' stick and head (cold, or lit cyan)
  relay_side: (t: Tile) => t.each((x, y) => (y >= 14 ? shade(SMOOTH, y === 14 ? 1.05 : 0.85) : y <= 10 ? (x % 2 ? [64, 74, 94] : [52, 60, 78]) : x % 2 ? [118, 86, 50] : [92, 64, 34])),
  relay_side_on: (t: Tile) => t.each((x, y) => (y >= 14 ? shade(SMOOTH, y === 14 ? 1.05 : 0.85) : y <= 10 ? (x % 2 ? [190, 244, 255] : [96, 206, 255]) : x % 2 ? [118, 86, 50] : [92, 64, 34])),
  spark_lamp: (t: Tile) =>
    t.each((x, y) => {
      if (x === 0 || y === 0 || x === 15 || y === 15) return shade([96, 74, 48], 0.9)
      const grid = x % 5 === 0 || y % 5 === 0
      return grid ? [60, 52, 44] : shade([78, 90, 102], 0.85 + hash(x, y, 1309) * 0.2)
    }),
  spark_lamp_on: (t: Tile) =>
    t.each((x, y) => {
      if (x === 0 || y === 0 || x === 15 || y === 15) return shade([150, 116, 66], 1)
      const grid = x % 5 === 0 || y % 5 === 0
      const glow = 1 - Math.hypot(x - 7.5, y - 7.5) / 11
      return grid ? [196, 164, 96] : mix([255, 214, 140], [255, 252, 230], glow + hash(x, y, 1310) * 0.2)
    }),
  // pistons: a plank face banded with iron; cobblestone body
  piston_top: (t: Tile) => t.each((x, y) => (x === 0 || y === 0 || x === 15 || y === 15 ? shade(IRON, 1.05) : (x >= 6 && x <= 9 && y >= 6 && y <= 9 ? shade(IRON, 0.95) : plankAt(WOOD.oak, x, y)))),
  piston_top_sticky: (t: Tile) =>
    t.each((x, y) => {
      if (x === 0 || y === 0 || x === 15 || y === 15) return shade(IRON, 1.05)
      const gel = Math.hypot(x - 7.5, y - 7.5) < 5.5 + hash(x, y, 1314) * 1.5
      return gel ? shade([112, 204, 92], 0.85 + hash(x, y, 1315) * 0.3) : plankAt(WOOD.oak, x, y)
    }),
  piston_side: (t: Tile) => t.each((x, y) => (y < 4 ? (y === 3 ? shade(IRON, 0.9) : plankAt(WOOD.oak, x, y)) : cobbleAt(x, y, 0.95))),
  piston_bottom: (t: Tile) => t.each((x, y) => (x >= 5 && x <= 10 && y >= 5 && y <= 10 ? shade(IRON, 0.85 + (x === 5 || y === 5 ? 0.2 : 0)) : cobbleAt(x, y, 0.92))),
  piston_inner: (t: Tile) => t.each((x, y) => (x >= 6 && x <= 9 && y >= 6 && y <= 9 ? shade(IRON, 0.8) : shade([46, 42, 40], 0.85 + hash(x, y, 1316) * 0.2))),
  // watcher: a stone face with one wide eye; its back glows cyan while it pulses
  watcher_face: (t: Tile) =>
    t.each((x, y) => {
      const e = ((x - 7.5) / 5.5) ** 2 + ((y - 7.5) / 3.2) ** 2
      if (e < 0.22) return [24, 26, 32]
      if (e < 0.55) return [84, 196, 250]
      if (e < 1) return [236, 238, 240]
      return shade(STONE, 0.6 + hash(x, y, 1317) * 0.12)
    }),
  watcher_side: (t: Tile) => t.each((x, y) => (y === 7 || y === 8 ? shade(SPARK[0], 1.2) : shade(STONE, 0.66 + vnoise(x, y, 4, 1318) * 0.14))),
  watcher_top: (t: Tile) => t.each((x, y) => (x === 7 || x === 8 ? shade(SPARK[0], 1.2) : shade(STONE, 0.66 + vnoise(x, y, 4, 1319) * 0.14))),
  watcher_back: (t: Tile) => t.each((x, y) => (Math.hypot(x - 7.5, y - 7.5) < 2.3 ? SPARK[0] : shade(STONE, 0.64 + vnoise(x, y, 4, 1320) * 0.14))),
  watcher_back_on: (t: Tile) => t.each((x, y) => (Math.hypot(x - 7.5, y - 7.5) < 2.3 ? SPARK[3] : shade(STONE, 0.64 + vnoise(x, y, 4, 1320) * 0.14))),
  // launcher / dropper: cobblestone; a round mouth (launcher) or a square slot (dropper)
  machine_side: (t: Tile) => t.each((x, y) => cobbleAt(x, y, 0.9)),
  machine_top: (t: Tile) => t.each((x, y) => (Math.abs(Math.hypot(x - 7.5, y - 7.5) - 5) < 0.8 ? shade(STONE, 0.5) : cobbleAt(x, y, 0.92))),
  machine_bottom: (t: Tile) => t.each((x, y) => cobbleAt(x, y, 0.8)),
  launcher_front: (t: Tile) =>
    t.each((x, y) => {
      const d = Math.hypot(x - 7.5, y - 7.5)
      if (d < 3.2) return [26, 24, 24]
      if (d < 4.4) return shade(STONE, 0.45)
      if (d > 5 && d < 6.2 && y < 8) return plankAt(WOOD.oak, x, y)
      return cobbleAt(x, y, 0.95)
    }),
  dropper_front: (t: Tile) => t.each((x, y) => (x >= 5 && x <= 10 && y >= 6 && y <= 9 ? (y === 6 ? [60, 58, 58] : [26, 24, 24]) : cobbleAt(x, y, 0.95))),
  // crafter: planks in an iron frame, a crafting grid on top; its face lights when it works
  crafter_side: (t: Tile) => t.each((x, y) => (x === 0 || x === 15 || y === 0 || y === 15 || y === 7 ? ironAt(x, y, 1321) : plankAt(WOOD.oak, x, y))),
  crafter_bottom: (t: Tile) => t.each((x, y) => shade(plankAt(WOOD.oak, x, y), 0.75)),
  crafter_top: (t: Tile) => t.each((x, y) => (x % 5 === 0 || y % 5 === 0 ? ironAt(x, y, 1322, [96, 96, 104]) : plankAt(WOOD.spruce, x, y))),
  crafter_front: (t: Tile) =>
    t.each((x, y) => {
      if (x === 0 || x === 15 || y === 0 || y === 15) return ironAt(x, y, 1323)
      if (x >= 4 && x <= 11 && y >= 4 && y <= 11) return x % 3 === 1 || y % 3 === 1 ? [40, 38, 42] : [70, 66, 72]
      return plankAt(WOOD.oak, x, y)
    }),
  crafter_front_on: (t: Tile) =>
    t.each((x, y) => {
      if (x === 0 || x === 15 || y === 0 || y === 15) return ironAt(x, y, 1323)
      if (x >= 4 && x <= 11 && y >= 4 && y <= 11) return x % 3 === 1 || y % 3 === 1 ? [84, 176, 236] : [180, 238, 255]
      return plankAt(WOOD.oak, x, y)
    }),
  // funnel: dark iron outside, a darker throat in its top
  funnel_side: (t: Tile) => t.each((x, y) => ironAt(x, y, 1324, [70, 70, 78])),
  funnel_top: (t: Tile) => t.each((x, y) => (x <= 1 || x >= 14 || y <= 1 || y >= 14 ? ironAt(x, y, 1325, [88, 88, 96]) : shade([30, 30, 34], 0.9 + hash(x, y, 1326) * 0.2))),
  // rails
  rail_side: (t: Tile) => t.each((_x, y) => (y >= 14 ? shade(TIE, 0.9) : shade(IRON_RAIL, 0.85))),
  rail_ns: (t: Tile) => railTex(t, false, IRON_RAIL, null),
  rail_ew: (t: Tile) => railTex(t, true, IRON_RAIL, null),
  rail_curve_se: (t: Tile) => railCurve(t, 16, 16),
  rail_curve_sw: (t: Tile) => railCurve(t, 0, 16),
  rail_curve_nw: (t: Tile) => railCurve(t, 0, 0),
  rail_curve_ne: (t: Tile) => railCurve(t, 16, 0),
  ...Object.fromEntries(
    (['powered', 'detector', 'activator'] as const).flatMap(kind =>
      (['off', 'on'] as const).flatMap(state =>
        (['ns', 'ew'] as const).map(dir => {
          const rail = kind === 'powered' ? GOLD_RAIL : IRON_RAIL
          const mid: Rgb =
            kind === 'detector' ? (state === 'on' ? [190, 244, 255] : [128, 128, 132]) : state === 'on' ? (kind === 'powered' ? [150, 236, 255] : [255, 120, 80]) : kind === 'powered' ? [60, 76, 100] : [110, 50, 40]
          return [`${kind}_rail_${state}_${dir}`, (t: Tile) => railTex(t, dir === 'ew', rail, mid)]
        })
      )
    )
  )
})

// ------------------------------------------------------------ content phase 12: the Drift, beacons, tide hearts, archaeology
const DRIFT: Rgb = [214, 210, 176]
const driftAt = (x: number, y: number, seed = 1501) => shade(DRIFT, 0.86 + vnoise(x, y, 4, seed) * 0.16 + (hash(x, y, seed + 1) > 0.92 ? -0.12 : 0))
const SAND_C: Rgb = [220, 206, 152]
const GRAVEL_C: Rgb = [132, 126, 122]
const BEACON_FX: Record<string, Rgb> = { speed: [120, 210, 255], haste: [255, 214, 90], resistance: [200, 140, 110], jump_boost: [110, 240, 140], strength: [240, 80, 70], regeneration: [240, 120, 210] }

Object.assign(P, {
  driftstone: (t: Tile) => t.each((x, y) => driftAt(x, y)),
  driftstone_bricks: (t: Tile) => t.each((x, y) => {
    const row = Math.floor(y / 4)
    const bx = (x + (row % 2) * 4) % 8
    if (y % 4 === 3 || bx === 7) return shade(DRIFT, 0.62)
    return shade(driftAt(x, y, 1502), y % 4 === 0 ? 1.06 : 1)
  }),
  starbloom: (t: Tile) =>
    t.each((x, y) => {
      if (y >= 6 && (x === 7 || x === 8)) return shade([150, 110, 190], 0.8 + (y % 3) * 0.08)
      if (y >= 9 && Math.abs(x - 7.5) - (y - 9) * 0.5 < 0.6 && Math.abs(x - 7.5) > 1 && y % 3 === 0) return [120, 90, 170]
      const d = Math.hypot(x - 7.5, y - 4)
      if (d < 3.2) return d < 1.4 ? [255, 250, 220] : [220, 170, 255]
      return null
    }),
  heart_crystal: (t: Tile) =>
    t.each((x, y) => {
      const d = Math.abs(x - 7.5) + Math.abs(y - 7.5)
      if (d < 3) return [255, 240, 255]
      if (d < 6) return mix([240, 120, 220], [255, 200, 250], hash(x, y, 1503))
      if (x === 0 || y === 0 || x === 15 || y === 15) return [70, 30, 80]
      return shade([150, 60, 170], 0.75 + hash(x, y, 1504) * 0.3)
    }),
  drift_gate: (t: Tile) =>
    t.each((x, y) => {
      if (x <= 1 || y <= 1 || x >= 14 || y >= 14) return shade([36, 24, 52], 0.8 + hash(x, y, 1505) * 0.3)
      const swirl = Math.sin(Math.hypot(x - 7.5, y - 7.5) * 1.3 - Math.atan2(y - 7.5, x - 7.5) * 2)
      return mix([30, 10, 60], [190, 140, 255], swirl * 0.5 + 0.5)
    }),
  wyrm_egg: (t: Tile) => t.each((x, y) => (hash(x, y, 1506) > 0.85 ? [150, 60, 200] : shade([28, 20, 36], 0.8 + hash(x >> 1, y >> 1, 1507) * 0.4))),
  star_beacon: (t: Tile) => t.each((x, y) => (x === 0 || y === 0 || x === 15 || y === 15 ? [200, 230, 240] : x >= 4 && x <= 11 && y >= 4 && y <= 11 ? (Math.hypot(x - 7.5, y - 7.5) < 2.5 ? [250, 255, 255] : [130, 220, 230]) : [210, 236, 244])),
  star_beacon_top: (t: Tile) => t.each((x, y) => (x === 0 || y === 0 || x === 15 || y === 15 ? [200, 230, 240] : Math.hypot(x - 7.5, y - 7.5) < 3 ? [90, 110, 120] : [210, 236, 244])),
  ...Object.fromEntries(Object.entries(BEACON_FX).map(([fx, c]) => [`star_beacon_top_${fx}`, (t: Tile) => t.each((x, y) => (x === 0 || y === 0 || x === 15 || y === 15 ? [200, 230, 240] : Math.hypot(x - 7.5, y - 7.5) < 3.2 ? mix(c, [255, 255, 255], 0.4) : [210, 236, 244]))])),
  tide_heart: (t: Tile) => t.each((x, y) => (Math.hypot(x - 7.5, y - 7.5) < 3 ? [40, 60, 90] : shade([120, 100, 80], 0.8 + hash(x, y, 1508) * 0.3))),
  tide_heart_on: (t: Tile) => t.each((x, y) => (Math.hypot(x - 7.5, y - 7.5) < 3 ? [150, 240, 255] : shade([150, 128, 96], 0.85 + hash(x, y, 1509) * 0.3))),
  tidestone: (t: Tile) => t.each((x, y) => {
    const v = vnoise(x, y, 4, 1510)
    return x % 8 === 0 || y % 8 === 0 ? shade([40, 90, 110], 0.8) : shade(mix([60, 130, 150], [90, 170, 170], v), 0.9 + hash(x, y, 1511) * 0.15)
  }),
  disturbed_sand: (t: Tile) => t.each((x, y) => ((x + y) % 5 === 0 && hash(x, y, 1512) > 0.3 ? shade(SAND_C, 0.78) : shade(SAND_C, 0.9 + hash(x, y, 1513) * 0.14))),
  disturbed_gravel: (t: Tile) => t.each((x, y) => ((x - y + 16) % 5 === 0 && hash(x, y, 1514) > 0.3 ? shade(GRAVEL_C, 0.7) : shade(GRAVEL_C, 0.8 + vnoise(x, y, 3, 1515) * 0.35))),
  relic_pot_side: (t: Tile) => t.each((x, y) => (y === 4 || y === 11 ? [70, 36, 24] : y > 5 && y < 10 && (x + y) % 4 === 0 ? [214, 180, 120] : shade([170, 90, 56], 0.85 + hash(x, y, 1516) * 0.2))),
  relic_pot_top: (t: Tile) => t.each((x, y) => (Math.hypot(x - 7.5, y - 7.5) < 4 ? [40, 24, 18] : shade([170, 90, 56], 0.9))),
  husk_skull_side: (t: Tile) => t.each((x, y) => shade([86, 66, 56], 0.75 + hash(x, y, 1517) * 0.3)),
  husk_skull_top: (t: Tile) => t.each((x, y) => shade([70, 54, 46], 0.75 + hash(x, y, 1518) * 0.3)),
  husk_skull_face: (t: Tile) =>
    t.each((x, y) => {
      if ((y === 7 || y === 8) && ((x >= 5 && x <= 6) || (x >= 9 && x <= 10))) return [255, 110, 40]
      if (y === 11 && x >= 6 && x <= 9) return [30, 20, 18]
      return shade([86, 66, 56], 0.75 + hash(x, y, 1519) * 0.3)
    }),
  void_glass: (t: Tile) => t.each((x, y) => (x === 0 || y === 0 || x === 15 || y === 15 ? [90, 60, 130] : (x + y) % 9 === 0 ? [180, 150, 230] : null))
})

// ------------------------------------------------------------ players' asks (2026-12): autumn crowns, the Skylands
/** leaves in their own autumn colour: a base, a deeper shade, and a few flecks of another hue */
const autumnLeaves = (t: Tile, base: Rgb, deep: Rgb, fleck: Rgb, seed: number) =>
  t.each((x, y) => {
    if (hash(x, y, seed) > 0.8) return null
    const n = fbm(x, y, seed + 1)
    const edge = hash(x + 1, y + 1, seed) > 0.8 ? 0.82 : 1
    if (hash(x, y, seed + 2) > 0.93) return shade(fleck, (0.9 + n * 0.2) * edge)
    return shade(mix(deep, base, n), (0.84 + n * 0.28) * edge)
  })
const SKY: Rgb = [214, 226, 236]
const skyAt = (x: number, y: number, seed = 1601) => shade(SKY, 0.86 + vnoise(x, y, 4, seed) * 0.14 + (hash(x, y, seed + 1) > 0.93 ? -0.1 : 0) + (hash(x, y, seed + 2) > 0.97 ? 0.08 : 0))

Object.assign(P, {
  red_oak_leaves: (t: Tile) => autumnLeaves(t, [204, 52, 36], [120, 22, 24], [236, 128, 40], 1590),
  golden_birch_leaves: (t: Tile) => autumnLeaves(t, [246, 204, 64], [196, 136, 30], [236, 120, 36], 1594),
  skystone: (t: Tile) => t.each((x, y) => skyAt(x, y)),
  skystone_bricks: (t: Tile) => t.each((x, y) => brickAt(x, y, [222, 232, 242], [150, 170, 196], 8, 4, 1603)),
  // the Sky Gate: a frame of pale stone round a swirl of sky blue and white
  sky_gate: (t: Tile) =>
    t.each((x, y) => {
      if (x === 0 || y === 0 || x === 15 || y === 15) return shade([190, 204, 222], 0.9 + hash(x, y, 1605) * 0.1)
      if (x === 1 || y === 1 || x === 14 || y === 14) return [255, 236, 150]
      const swirl = Math.sin(Math.hypot(x - 7.5, y - 7.5) * 1.2 + Math.atan2(y - 7.5, x - 7.5) * 2)
      return mix([90, 160, 240], [250, 252, 255], swirl * 0.5 + 0.5)
    }),
  // a cloud: soft white, faintly blue in its hollows
  cloud_block: (t: Tile) => t.each((x, y) => shade(mix([226, 236, 248], [255, 255, 255], vnoise(x, y, 8, 1607) * 0.6 + vnoise(x, y, 4, 1608) * 0.4), 0.97 + hash(x, y, 1609) * 0.03)),
  // a skybloom: a pale stem, a white-blue flower that glows a little
  skybloom: (t: Tile) =>
    t.each((x, y) => {
      if (y >= 7 && (x === 7 || x === 8)) return shade([110, 170, 120], 0.85 + (y % 3) * 0.06)
      if (y >= 10 && y % 3 === 1 && Math.abs(x - 7.5) > 1 && Math.abs(x - 7.5) < 4 - (y - 10) * 0.4) return [96, 160, 110]
      const d = Math.hypot(x - 7.5, y - 4.5)
      if (d < 3.6) return d < 1.3 ? [255, 246, 190] : mix([150, 206, 255], [240, 250, 255], hash(x, y, 1610) * 0.5)
      return null
    })
})

// ------------------------------------------------------------ the modern world (2026-12-16): data/city.ts
// Side faces: x = across the face as seen (left to right), y = down from the top of the block. Things
// are drawn facing north (their front: the +z face); tops: x east, y south (the front edge at y 15).
const ASPHALT: Rgb = [58, 60, 64]
const asphaltAt = (x: number, y: number) => {
  const h = hash(x, y, 1901)
  if (h > 0.94) return shade(ASPHALT, 1.35)
  if (h < 0.05) return shade(ASPHALT, 0.78)
  return shade(ASPHALT, 0.92 + fbm(x, y, 1902) * 0.14)
}
const PAINT_WHITE: Rgb = [236, 236, 230]
const PAINT_YELLOW: Rgb = [240, 196, 40]
const COURT: Rgb = [52, 124, 98]
const courtAt = (x: number, y: number) => shade(COURT, 0.95 + vnoise(x, y, 8, 1905) * 0.06 + hash(x, y, 1906) * 0.03)
const STEEL: Rgb = [112, 118, 126]
const METAL: Rgb = [150, 154, 160]
const metalAt = (x: number, y: number, c: Rgb = METAL, seed = 1910) => shade(c, 0.93 + hash(x >> 1, y, seed) * 0.06 + hash(x, y, seed + 1) * 0.04)
const DARK: Rgb = [36, 38, 42]
const BENCH_IRON: Rgb = [44, 46, 50]
const WHITE: Rgb = [238, 240, 240]
const whiteAt = (x: number, y: number, seed = 1915) => shade(WHITE, 0.95 + vnoise(x, y, 8, seed) * 0.05)
const WOOD_WARM: Rgb = [164, 112, 66]
const woodWarm = (x: number, y: number, seed = 1920) => shade(WOOD_WARM, 0.88 + vnoise(x * 0.25, y * 2, 4, seed) * 0.16 + hash(x, y, seed + 1) * 0.04)
const GRANITE: Rgb = [62, 64, 70]
const graniteAt = (x: number, y: number) => {
  const h = hash(x, y, 1925)
  return h > 0.9 ? shade([170, 168, 160], 0.9 + h * 0.1) : h < 0.12 ? shade(GRANITE, 0.75) : shade(GRANITE, 0.95 + vnoise(x, y, 4, 1926) * 0.1)
}
const GLASS_DARK: Rgb = [40, 52, 66]
const inBox = (x: number, y: number, x0: number, y0: number, x1: number, y1: number) => x >= x0 && x <= x1 && y >= y0 && y <= y1
const fabric = (c: Rgb, x: number, y: number, seed: number) => shade(c, 0.9 + vnoise(x, y, 2, seed) * 0.1 + hash(x, y, seed + 1) * 0.05)

Object.assign(P, {
  // ---- roads and city
  asphalt: (t: Tile) => t.each(asphaltAt),
  // a line along the road (the way the player looked): dashed white, solid double yellow; road_line_x: across
  road_line: (t: Tile) => t.each((x, y) => ((x === 7 || x === 8) && y >= 2 && y <= 13 ? shade(PAINT_WHITE, 0.94 + hash(x, y, 1930) * 0.06) : asphaltAt(x, y))),
  road_line_x: (t: Tile) => t.each((x, y) => ((y === 7 || y === 8) && x >= 2 && x <= 13 ? shade(PAINT_WHITE, 0.94 + hash(x, y, 1930) * 0.06) : asphaltAt(x, y))),
  road_yellow: (t: Tile) => t.each((x, y) => (x === 5 || x === 6 || x === 9 || x === 10 ? shade(PAINT_YELLOW, 0.94 + hash(x, y, 1931) * 0.06) : asphaltAt(x, y))),
  road_yellow_x: (t: Tile) => t.each((x, y) => (y === 5 || y === 6 || y === 9 || y === 10 ? shade(PAINT_YELLOW, 0.94 + hash(x, y, 1931) * 0.06) : asphaltAt(x, y))),
  zebra: (t: Tile) => t.each((x, y) => (x >= 3 && x <= 12 ? shade(PAINT_WHITE, 0.92 + hash(x, y, 1932) * 0.08) : asphaltAt(x, y))),
  zebra_x: (t: Tile) => t.each((x, y) => (y >= 3 && y <= 12 ? shade(PAINT_WHITE, 0.92 + hash(x, y, 1932) * 0.08) : asphaltAt(x, y))),
  // pavement: one big concrete slab a block, its joints at the edges
  sidewalk: (t: Tile) => t.each((x, y) => (x === 15 || y === 15 ? shade([150, 150, 146], 0.9) : x === 0 || y === 0 ? shade([196, 196, 190], 1) : shade([178, 178, 172], 0.94 + fbm(x, y, 1933) * 0.08))),
  traffic_light_front: (t: Tile) =>
    t.each((x, y) => {
      if (y >= 12) return metalAt(x, y, [90, 96, 102])
      for (const [cy, c] of [[2, [240, 54, 44]], [6, [250, 186, 44]], [10, [70, 226, 100]]] as [number, Rgb][]) {
        const d = Math.hypot(x - 7.5, y - cy)
        if (d < 1.7) return d < 0.8 ? mix(c, [255, 255, 255], 0.35) : c
      }
      return x === 5 || x === 10 || y === 0 ? shade(DARK, 1.4) : DARK
    }),
  traffic_light_side: (t: Tile) => t.each((x, y) => (y >= 12 ? metalAt(x, y, [90, 96, 102]) : y === 0 || y === 4 || y === 8 ? shade(DARK, 1.5) : DARK)),
  metal_grey: (t: Tile) => t.each((x, y) => metalAt(x, y)),
  // a stop sign: a red octagon, a white rim and a white word; the post below
  stop_sign: (t: Tile) =>
    t.each((x, y) => {
      if (y >= 12) return x === 7 || x === 8 ? metalAt(x, y) : null
      const dx = Math.abs(x - 7.5)
      const dy = Math.abs(y - 5.5)
      if (dx > 6 || dy > 6 || dx + dy > 8.5) return null
      if (dx > 5 || dy > 5 || dx + dy > 7.5) return PAINT_WHITE
      if (y >= 4 && y <= 6 && x >= 3 && x <= 12 && (x % 3 !== 2 || y === 5)) return PAINT_WHITE
      return shade([200, 30, 34], 0.95 + hash(x, y, 1935) * 0.06)
    }),
  stop_sign_back: (t: Tile) =>
    t.each((x, y) => {
      if (y >= 12) return x === 7 || x === 8 ? metalAt(x, y) : null
      const dx = Math.abs(x - 7.5)
      const dy = Math.abs(y - 5.5)
      return dx > 6 || dy > 6 || dx + dy > 8.5 ? null : metalAt(x, y, [168, 172, 176])
    }),
  // a bus stop sign: blue, a white rim, a white bus
  bus_stop_sign: (t: Tile) =>
    t.each((x, y) => {
      if (y >= 12) return x === 7 || x === 8 ? metalAt(x, y) : shade(DARK, 1.2)
      if (x < 2 || x > 13) return shade(DARK, 1.2)
      if (x === 2 || x === 13 || y === 0 || y === 11) return PAINT_WHITE
      if (y === 9 && (x === 5 || x === 10)) return DARK
      if (inBox(x, y, 4, 3, 11, 8)) return y === 4 || y === 5 ? (x % 2 === 1 && x < 11 ? [120, 190, 240] : PAINT_WHITE) : PAINT_WHITE
      return [36, 96, 196]
    }),
  sign_back_metal: (t: Tile) => t.each((x, y) => (y >= 12 ? (x === 7 || x === 8 ? metalAt(x, y) : shade(DARK, 1.2)) : x < 2 || x > 13 ? shade(DARK, 1.2) : metalAt(x, y, [168, 172, 176]))),
  // a park bench: wooden slats on black iron legs
  bench_side: (t: Tile) => t.each((x, y) => (y >= 10 ? metalAt(x, y, BENCH_IRON) : y === 3 || y === 6 || y === 0 ? shade(WOOD_WARM, 0.62) : woodWarm(x, y))),
  bench_top: (t: Tile) => t.each((x, y) => (y % 3 === 2 ? shade(WOOD_WARM, 0.62) : woodWarm(x, y, 1922))),
  // a fire hydrant: round, red, a bolted ring and a cap
  hydrant: (t: Tile) =>
    t.each((x, y) => {
      const round = 1.12 - Math.abs(x - 7.5) * 0.05
      if (y === 5 || y === 1) return shade([150, 26, 24], round)
      return shade([208, 40, 34], round * (0.95 + hash(x, y, 1940) * 0.06))
    }),
  hydrant_top: (t: Tile) => t.each((x, y) => (Math.hypot(x - 7.5, y - 7.5) < 1.6 ? [120, 120, 126] : shade([208, 40, 34], 1.05 - Math.hypot(x - 7.5, y - 7.5) * 0.04))),
  // a street bin: dark green ribs, a lid with a slot
  bin_side: (t: Tile) => t.each((x, y) => (y <= 3 ? shade([40, 70, 50], y === 3 ? 0.7 : 0.9) : shade([52, 96, 64], x % 2 === 0 ? 1.08 : 0.9))),
  bin_top: (t: Tile) => t.each((x, y) => (inBox(x, y, 5, 7, 10, 8) ? [18, 20, 20] : shade([44, 80, 56], 0.95 + hash(x, y, 1941) * 0.06))),
  // a traffic cone: orange, a white band, a black base
  cone: (t: Tile) => t.each((x, y) => (y === 15 ? [30, 30, 32] : y === 7 || y === 8 ? [246, 246, 240] : shade([246, 112, 30], 0.95 + hash(x, y, 1942) * 0.06))),
  cone_top: (t: Tile) => t.each((x, y) => (Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5)) > 3 ? [34, 34, 36] : [246, 112, 30])),
  // a road barrier: a red and white striped bar on grey legs
  barrier: (t: Tile) => t.each((x, y) => (y >= 7 ? metalAt(x, y, [96, 100, 106]) : ((x + y) >> 2) % 2 === 0 ? [214, 40, 38] : [242, 242, 236])),
  // ---- buildings
  // an office tower's dark glass: the sky in it, thin grey frames
  office_window: (t: Tile) =>
    t.each((x, y) => {
      if (x === 0 || y === 0) return [118, 124, 132]
      if (y === 15) return [70, 76, 84]
      const sky = mix([34, 58, 92], [104, 146, 186], Math.max(0, 1 - (x + y) / 24))
      return x - y > 6 && x - y < 9 ? mix(sky, [210, 230, 245], 0.35) : sky
    }),
  // mirrored silver-blue glass panels
  mirror_glass: (t: Tile) =>
    t.each((x, y) => {
      if (x % 8 === 0 || y % 8 === 0) return [96, 110, 120]
      const glow = Math.max(0, 1 - Math.abs(x - y - 2) / 5)
      return mix(mix([110, 146, 164], [168, 198, 212], (16 - y) / 16), [236, 246, 250], glow * 0.45)
    }),
  // a steel I-beam: the flanges, rivets, the web between
  steel_beam: (t: Tile) =>
    t.each((x, y) => {
      if (x <= 1 || x >= 14) return metalAt(x, y, STEEL, 1945)
      if (x === 2 || x === 13) return shade(STEEL, 0.62)
      if (y % 4 === 1 && (x === 4 || x === 11)) return shade(STEEL, 1.3)
      return shade(STEEL, 0.82 + hash(x, y, 1946) * 0.05)
    }),
  steel_beam_end: (t: Tile) => t.each((x, y) => (y <= 2 || y >= 13 || (x >= 6 && x <= 9) ? metalAt(x, y, STEEL, 1947) : [30, 32, 36])),
  // corrugated sheet metal: vertical ridges
  corrugated_metal: (t: Tile) => t.each((x, y) => shade([152, 160, 166], [1.18, 1.02, 0.78, 0.96][x % 4] + hash(x, y, 1948) * 0.04)),
  // clay roof tiles: rows of rounded red tiles
  roof_tiles: (t: Tile) =>
    t.each((x, y) => {
      const row = y >> 2
      const tx = (x + (row % 2) * 2) % 4
      const base = shade([180, 80, 50], 0.9 + hash((x + (row % 2) * 2) >> 2, row, 1950) * 0.16)
      if (y % 4 === 3) return shade(base, 0.62)
      return shade(base, tx === 0 ? 0.82 : tx === 1 ? 1.12 : 1)
    }),
  white_bricks: (t: Tile) => t.each((x, y) => brickAt(x, y, [236, 234, 228], [196, 194, 188], 8, 4, 1952)),
  // a shop's rolling shutter: grey slats, a bottom bar
  rolling_shutter: (t: Tile) => t.each((x, y) => (y >= 14 ? shade(METAL, 0.6) : y % 2 === 0 ? metalAt(x, y, [176, 180, 184], 1953) : shade(METAL, 0.8))),
  // ---- inside a home
  bath_tiles: (t: Tile) => t.each((x, y) => (x % 4 === 3 || y % 4 === 3 ? [178, 194, 204] : shade([236, 244, 248], 0.97 + hash(x >> 2, y >> 2, 1955) * 0.03 + ((x % 4) + (y % 4) === 0 ? 0.03 : 0)))),
  sofa_grey: (t: Tile) => t.each((x, y) => (y >= 13 ? woodWarm(x, y, 1957) : (y === 8 || (x === 8 && y > 8)) ? shade([118, 120, 126], 0.8) : fabric([128, 130, 136], x, y, 1958))),
  sofa_grey_top: (t: Tile) => t.each((x, y) => (x === 8 ? shade([118, 120, 126], 0.8) : fabric([136, 138, 144], x, y, 1959))),
  sofa_blue: (t: Tile) => t.each((x, y) => (y >= 13 ? woodWarm(x, y, 1957) : (y === 8 || (x === 8 && y > 8)) ? shade([46, 80, 140], 0.8) : fabric([52, 88, 150], x, y, 1960))),
  sofa_blue_top: (t: Tile) => t.each((x, y) => (x === 8 ? shade([46, 80, 140], 0.8) : fabric([58, 96, 160], x, y, 1961))),
  // a flat TV: a thin black frame, a dark screen with a soft gleam, a stand
  tv_screen: (t: Tile) =>
    t.each((x, y) => {
      if (y >= 11) return (y < 15 && (x === 7 || x === 8)) || (y === 15 && x >= 5 && x <= 10) ? [50, 52, 56] : [24, 24, 26]
      if (x === 0 || x === 15 || y <= 1 || y === 10) return [20, 20, 22]
      const gleam = x - y > 4 && x - y < 7 ? 0.25 : 0
      return mix(mix([26, 34, 54], [44, 66, 104], (x + (10 - y)) / 24), [180, 200, 230], gleam)
    }),
  tv_back: (t: Tile) => t.each((x, y) => (y % 3 === 0 && x > 3 && x < 12 ? [30, 30, 34] : shade([48, 48, 54], 0.95 + hash(x, y, 1963) * 0.06))),
  // a steel fridge: a freezer door on top, long handles
  fridge_front: (t: Tile) =>
    t.each((x, y) => {
      if (y === 5 || y === 15) return [96, 100, 106]
      if ((x === 12 || x === 13) && ((y >= 1 && y <= 3) || (y >= 7 && y <= 12))) return [86, 90, 96]
      return metalAt(x, y, [200, 204, 208], 1965)
    }),
  fridge_side: (t: Tile) => t.each((x, y) => metalAt(x, y, [192, 196, 200], 1966)),
  // a kitchen: a granite top, white doors with small handles, a dark plinth
  counter_front: (t: Tile) =>
    t.each((x, y) => {
      if (y <= 1) return graniteAt(x, y)
      if (y === 15) return [40, 40, 44]
      if (x === 7 || x === 8 || y === 5) return [196, 196, 192]
      if (y === 3 && (x === 5 || x === 6 || x === 9 || x === 10)) return [120, 124, 130]
      return whiteAt(x, y, 1967)
    }),
  counter_side: (t: Tile) => t.each((x, y) => (y <= 1 ? graniteAt(x, y) : y === 15 ? [40, 40, 44] : whiteAt(x, y, 1968))),
  counter_top: (t: Tile) => t.each(graniteAt),
  // a sink: a steel basin and its tap
  sink_top: (t: Tile) =>
    t.each((x, y) => {
      if ((x === 7 || x === 8) && y <= 3) return [200, 204, 210]
      if (inBox(x, y, 3, 5, 12, 13)) return inBox(x, y, 4, 6, 11, 12) ? (Math.hypot(x - 7.5, y - 9) < 1 ? [40, 40, 44] : metalAt(x, y, [150, 156, 162], 1969)) : [190, 196, 202]
      return graniteAt(x, y)
    }),
  // a stove: knobs, an oven door with a window and a handle
  stove_front: (t: Tile) =>
    t.each((x, y) => {
      if (y <= 2) return [2, 5, 10, 13].some(k => Math.abs(x - k) < 1 && y === 1) ? [200, 200, 204] : [40, 40, 44]
      if (y === 3) return x >= 3 && x <= 12 ? [210, 214, 220] : metalAt(x, y, [170, 174, 180])
      if (inBox(x, y, 3, 5, 12, 11)) return inBox(x, y, 4, 6, 11, 10) ? (y === 6 ? [70, 70, 76] : [26, 26, 30]) : [60, 60, 66]
      if (y === 13) return [90, 94, 100]
      return metalAt(x, y, [170, 174, 180], 1970)
    }),
  stove_top: (t: Tile) =>
    t.each((x, y) => {
      for (const [cx, cy] of [[4, 4], [11, 4], [4, 11], [11, 11]]) {
        const d = Math.hypot(x - cx, y - cy)
        if (d < 3.2) return d > 2.2 || d < 0.9 ? [96, 96, 104] : [30, 30, 34]
      }
      return [22, 22, 24]
    }),
  porcelain: (t: Tile) => t.each((x, y) => shade([242, 244, 246], 0.94 + vnoise(x, y, 8, 1972) * 0.06 - (y === 15 ? 0.06 : 0))),
  toilet_top: (t: Tile) =>
    t.each((x, y) => {
      if (y <= 4) return Math.hypot(x - 7.5, y - 2.5) < 1.2 ? [190, 196, 204] : shade([242, 244, 246], 0.97)
      const d = Math.hypot((x - 7.5) / 3.2, (y - 10) / 3)
      if (d < 1) return d < 0.55 ? [140, 186, 210] : [168, 206, 222]
      return shade([242, 244, 246], 0.96 + vnoise(x, y, 8, 1973) * 0.04)
    }),
  ceiling_light: (t: Tile) => t.each((x, y) => (Math.abs(x - 7.5) > 4 || Math.abs(y - 7.5) > 4 ? [214, 214, 210] : [255, 252, 236])),
  // a computer: a screen with windows on a blue desktop, a keyboard in front
  monitor_front: (t: Tile) =>
    t.each((x, y) => {
      if (y >= 12) return (y < 15 && (x === 7 || x === 8)) || y === 15 ? [50, 52, 56] : [28, 28, 30]
      if (x <= 2 || x >= 13 || y <= 3 || y === 11) return [22, 22, 24]
      if (inBox(x, y, 4, 5, 9, 9)) return y === 5 ? [60, 130, 220] : [236, 238, 240]
      if (inBox(x, y, 10, 7, 12, 10)) return y === 7 ? [60, 130, 220] : [210, 220, 232]
      return mix([40, 110, 200], [90, 160, 230], (y - 4) / 8)
    }),
  computer_top: (t: Tile) => t.each((x, y) => (y >= 11 && x >= 3 && x <= 12 ? (x % 2 === 0 || y === 11 ? [64, 66, 70] : [206, 208, 212]) : [44, 46, 50])),
  // a wardrobe: two wooden doors, long steel handles
  wardrobe_front: (t: Tile) =>
    t.each((x, y) => {
      if (x === 7 || x === 8) return x === 7 ? shade(WOOD_WARM, 0.55) : shade(WOOD_WARM, 0.7)
      if ((x === 5 || x === 10) && y >= 6 && y <= 9) return [200, 204, 210]
      if (x === 0 || x === 15 || y === 0 || y === 15) return shade(WOOD_WARM, 0.75)
      return woodWarm(x, y, 1975)
    }),
  // a washing machine: a control strip, the round glass door
  washer_front: (t: Tile) =>
    t.each((x, y) => {
      if (y <= 3) return y === 0 ? [150, 154, 160] : x >= 3 && x <= 6 && y === 2 ? [40, 90, 140] : Math.hypot(x - 11.5, y - 2) < 1.2 ? [120, 124, 130] : [214, 216, 218]
      const d = Math.hypot(x - 7.5, y - 9.5)
      if (d < 4.6) return d > 3.6 ? [186, 190, 196] : d > 2.6 && x + y < 15 ? [120, 150, 180] : [64, 84, 108]
      return whiteAt(x, y, 1976)
    }),
  // ---- park and sport
  swing_front: (t: Tile) =>
    t.each((x, y) => {
      if (x <= 1 || x >= 14 || y <= 1) return metalAt(x, y, [52, 104, 196], 1978)
      if (y === 11 && x >= 3 && x <= 12) return [38, 38, 40]
      if ((x === 4 || x === 11) && y < 11) return y % 2 === 0 ? [170, 170, 176] : [120, 120, 126]
      return metalAt(x, y, [52, 104, 196], 1978)
    }),
  swing_side: (t: Tile) => t.each((x, y) => (y === 11 && x >= 6 && x <= 10 ? [38, 38, 40] : metalAt(x, y, [52, 104, 196], 1979))),
  slide: (t: Tile) => t.each((x, y) => (x <= 3 || x >= 12 ? shade([214, 52, 44], 0.95 + hash(x, y, 1980) * 0.06) : shade([246, 204, 44], 0.97 + (x === 4 || x === 11 ? -0.12 : 0) + hash(x, y, 1981) * 0.04))),
  fountain_side: (t: Tile) => t.each((x, y) => brickAt(x, y, [208, 204, 194], [170, 166, 156], 8, 4, 1982)),
  fountain_top: (t: Tile) =>
    t.each((x, y) => {
      if (x < 2 || x > 13 || y < 2 || y > 13) return shade([214, 210, 200], 0.94 + hash(x, y, 1983) * 0.06)
      const ring = Math.sin(Math.hypot(x - 7.5, y - 7.5) * 1.6)
      return mix([52, 132, 204], [130, 200, 240], ring * 0.25 + 0.25 + (hash(x, y, 1984) > 0.9 ? 0.4 : 0))
    }),
  // a goal: white posts, a net (see-through)
  goal_net: (t: Tile) => t.each((x, y) => (x <= 1 || x >= 14 || y <= 1 ? [244, 244, 240] : x % 3 === 0 || y % 3 === 0 ? [226, 228, 226] : null)),
  hoop_board: (t: Tile) =>
    t.each((x, y) => {
      if (y <= 7 && x >= 2 && x <= 13) {
        if (x === 2 || x === 13 || y === 0 || y === 7) return [214, 46, 40]
        if ((x === 6 || x === 9) && y >= 4) return [214, 46, 40]
        if (y === 4 && x >= 6 && x <= 9) return [214, 46, 40]
        return [244, 244, 242]
      }
      if (y === 8 && x >= 5 && x <= 10) return [244, 112, 24]
      return metalAt(x, y, [96, 100, 106])
    }),
  hoop_side: (t: Tile) => t.each((x, y) => (y === 8 ? [244, 112, 24] : metalAt(x, y, [96, 100, 106]))),
  hoop_top: (t: Tile) => t.each((x, y) => (y >= 4 ? [244, 112, 24] : metalAt(x, y, [96, 100, 106]))),
  planter_side: (t: Tile) => t.each((x, y) => (y % 5 === 4 ? shade([110, 72, 44], 0.7) : woodWarm(x, y, 1986))),
  planter_top: (t: Tile) => t.each((x, y) => (x <= 1 || x >= 14 || y <= 1 || y >= 14 ? woodWarm(x, y, 1987) : dirtAt(x, y, 1988))),
  flower_box_flowers: (t: Tile) =>
    t.each((x, y) => {
      const blooms: [number, number, Rgb][] = [[3, 4, [236, 60, 90]], [8, 2, [250, 210, 60]], [12, 5, [150, 90, 230]], [5, 8, [250, 250, 250]], [11, 9, [240, 120, 40]]]
      for (const [cx, cy, c] of blooms) {
        const d = Math.hypot(x - cx, y - cy)
        if (d < 1.8) return d < 0.7 ? [255, 236, 120] : c
      }
      if (y > 3 && (x === 3 || x === 8 || x === 12 || x === 5 || x === 11) && hash(x, y, 1989) > 0.15) return shade([66, 140, 60], 0.85 + hash(x, y, 1990) * 0.2)
      if (y > 9 && hash(x, y, 1991) > 0.55) return shade([80, 160, 70], 0.8 + hash(x, y, 1992) * 0.3)
      return null
    }),
  rubber_floor: (t: Tile) => t.each((x, y) => (hash(x, y, 1993) > 0.9 ? [[240, 200, 60], [60, 140, 220], [70, 170, 90]][Math.floor(hash(x, y, 1994) * 3)] as Rgb : shade([178, 72, 58], 0.9 + hash(x, y, 1995) * 0.14))),
  court_floor: (t: Tile) => t.each(courtAt),
  court_line: (t: Tile) => t.each((x, y) => (x === 7 || x === 8 ? PAINT_WHITE : courtAt(x, y))),
  court_line_x: (t: Tile) => t.each((x, y) => (y === 7 || y === 8 ? PAINT_WHITE : courtAt(x, y))),
  // a glass balcony railing: a steel top rail and posts, clear glass between
  glass_railing: (t: Tile) => t.each((x, y) => (y <= 1 || x === 0 || x === 15 ? metalAt(x, y, [184, 190, 196]) : y === 15 ? [150, 156, 162] : (x + y) % 11 === 0 || (x + y) % 11 === 1 ? [214, 236, 246] : null)),
  white_picket: (t: Tile) => t.each((x, y) => shade(PAINT_WHITE, 0.92 + hash(x >> 1, y, 1996) * 0.05 + hash(x, y, 1997) * 0.03)),
  // a glass door: a steel frame, a long handle, clear glass
  glass_door_bottom: (t: Tile) =>
    t.each((x, y) => {
      if (x <= 1 || x >= 14 || y >= 13) return metalAt(x, y, [80, 84, 92])
      if ((x === 11 || x === 12) && y <= 6) return [214, 218, 224]
      return (x + y) % 9 === 0 ? [214, 236, 246] : null
    }),
  glass_door_top: (t: Tile) =>
    t.each((x, y) => {
      if (x <= 1 || x >= 14 || y <= 1) return metalAt(x, y, [80, 84, 92])
      if ((x === 11 || x === 12) && y >= 10) return [214, 218, 224]
      return (x + y) % 9 === 0 ? [214, 236, 246] : null
    }),
  ...carTextures()
})

/**
 * Paint (data/paint.ts): blocks of every colour. The tinted textures are painted light and neutral (the
 * shader multiplies them by the colour), so white paint shows them as painted here.
 */
const PAINT_BASE: Rgb = [232, 232, 230]
const HEART = ['.##..##.', '########', '.######.', '..####..', '...##...']
const neonAt = (x: number, y: number): Rgb | null => {
  if (y >= 6 && y <= 10 && x >= 4 && x <= 11 && HEART[y - 6][x - 4] === '#') return grey(252)
  if ((y === 4 || y === 12) && x >= 2 && x <= 13) return grey(246)
  if ((x === 2 || x === 13) && y >= 4 && y <= 12) return grey(246)
  return null
}
const LEAVES: [number, number, number, number][] = [[4, 6, 3.2, 2], [11.5, 5, 3.2, 2], [7.5, 2.5, 2.2, 2.6], [3, 11, 3, 1.8], [12.5, 10.5, 3, 1.8], [7.5, 8, 2.4, 2.2]]
const STEP_STONES: [number, number, number][] = [[4, 4, 3.4], [11.5, 6, 3.6], [5.5, 12, 3.2], [13.5, 13.5, 2.2]]
const CANS: Rgb[] = [[220, 60, 60], [60, 140, 220], [240, 200, 60], [80, 180, 80]]
Object.assign(P, {
  // ---- painted building blocks (tinted)
  paint_planks: (t: Tile) =>
    t.each((x, y) => {
      const row = y >> 2
      if ((y & 3) === 3) return shade(PAINT_BASE, 0.72)
      if ((x + row * 6) % 16 === 0) return shade(PAINT_BASE, 0.8)
      return shade(PAINT_BASE, 0.9 + vnoise(x * 0.25, y * 2, 4, 2601 + row) * 0.08 + hash(x, y, 2602) * 0.03 + ((y & 3) === 0 ? 0.03 : 0))
    }),
  paint_bricks: (t: Tile) => t.each((x, y) => brickAt(x, y, [236, 236, 234], [176, 176, 174], 8, 4, 2610)),
  stucco: (t: Tile) =>
    t.each((x, y) => {
      const h = hash(x, y, 2621)
      return shade(PAINT_BASE, 0.93 + fbm(x, y, 2620) * 0.07 + (h > 0.93 ? -0.06 : h < 0.04 ? 0.04 : 0))
    }),
  paint_stone_bricks: (t: Tile) =>
    t.each((x, y) => {
      const row = y >> 3
      const off = row % 2 === 0 ? 0 : 8
      const lx = (x + off) & 15
      const ly = y & 7
      if (ly === 7 || lx === 15) return shade(PAINT_BASE, 0.66)
      const bevel = ly === 0 || lx === 0 ? 0.06 : ly === 6 || lx === 14 ? -0.08 : 0
      return shade(PAINT_BASE, 0.88 + bevel + fbm(x, y, 2630 + row) * 0.1)
    }),
  paint_window: (t: Tile) =>
    t.each((x, y) => {
      if (x <= 1 || x >= 14 || y <= 1 || y >= 14) return shade(PAINT_BASE, x === 0 || y === 0 ? 1.06 : x === 15 || y === 15 ? 0.8 : 0.96)
      if (x === 7 || x === 8 || y === 7 || y === 8) return shade(PAINT_BASE, x === 7 || y === 7 ? 1 : 0.88)
      return (x + y) % 9 === 0 && ((x < 7) === (y < 7)) ? [236, 246, 250] : null
    }),
  // ---- home (tinted cloth, lamps)
  fabric: (t: Tile) => t.each((x, y) => (y === 15 ? shade(PAINT_BASE, 0.7) : shade(fabric(PAINT_BASE, x, y, 2640), (x + y) & 1 ? 0.97 : 1))),
  fabric_top: (t: Tile) =>
    t.each((x, y) => {
      if (x === 7 || x === 8) return shade(PAINT_BASE, x === 7 ? 0.8 : 0.88)
      const edge = x === 0 || x === 15 || y === 0 || y === 15
      const puff = 1 - Math.hypot((x & 7) - 3.5, y - 7.5) * 0.025
      return shade(fabric(PAINT_BASE, x, y, 2641), (edge ? 0.86 : 1) * puff)
    }),
  curtain: (t: Tile) =>
    t.each((x, y) => (y <= 1 ? shade(PAINT_BASE, y === 0 ? 0.6 : 0.5) : shade(fabric(PAINT_BASE, x, y, 2645), 0.8 + 0.2 * (0.5 + 0.5 * Math.cos((x * Math.PI) / 2))))),
  // rows 0..6 the shade (box y 10..16), rows 7..15 the pole, row 15 the foot
  lampshade: (t: Tile) =>
    t.each((x, y) => {
      if (y <= 6) return y === 0 || y === 6 ? shade(PAINT_BASE, 0.84) : shade(fabric([250, 248, 240], x, y, 2650), x % 4 === 0 ? 0.95 : 1)
      return y === 15 ? grey(72) : grey(110 + hash(x, y, 2651) * 8)
    }),
  lampshade_top: (t: Tile) =>
    t.each((x, y) => {
      const d = Math.hypot(x - 7.5, y - 7.5)
      if (d < 2) return [255, 252, 236]
      return shade(fabric([250, 248, 240], x, y, 2652), 1 - d * 0.02)
    }),
  // a parasol: stripes all over (its pole too), ribs underneath; an awning the same
  parasol: (t: Tile) => t.each((x, y) => shade((x >> 1) & 1 ? grey(250) : grey(206), 0.95 + hash(x, y, 2660) * 0.05)),
  parasol_under: (t: Tile) => t.each((x, y) => (x === y || x + y === 15 || x === 7 || y === 7 ? grey(120) : shade((x >> 1) & 1 ? grey(186) : grey(156), 0.95 + hash(x, y, 2661) * 0.05))),
  awning: (t: Tile) => t.each((x, y) => shade((x >> 1) & 1 ? grey(250) : grey(198), 0.94 + hash(x, y, 2662) * 0.04 + (y % 4 === 3 ? -0.08 : 0))),
  awning_under: (t: Tile) => t.each((x, y) => shade((x >> 1) & 1 ? grey(176) : grey(146), 0.95 + hash(x, y, 2663) * 0.05)),
  // a neon sign: bright tubes (a heart in a frame) on a dark back; the sign's colour is the tube's
  neon_tubes: (t: Tile) =>
    t.each((x, y) => {
      const c = neonAt(x, y)
      if (c) return c
      const near = neonAt(x - 1, y) || neonAt(x + 1, y) || neonAt(x, y - 1) || neonAt(x, y + 1)
      return near ? grey(96) : shade([44, 44, 50], 0.9 + hash(x, y, 2670) * 0.1)
    }),
  neon_side: (t: Tile) => t.each((x, y) => shade([52, 52, 58], 0.9 + hash(x, y, 2671) * 0.1)),
  // ---- shops and the street
  shop_window: (t: Tile) =>
    t.each((x, y) => {
      if (y >= 13) return metalAt(x, y, y === 13 ? [92, 96, 102] : [70, 74, 80], 2680)
      if (x === 0 || x === 15 || y === 0) return shade([70, 74, 80], 0.95 + hash(x, y, 2681) * 0.06)
      return (x + y) % 11 === 0 || (x + y) % 11 === 1 ? [222, 238, 246] : null
    }),
  // the meter's head (rows 0..6: a display, a coin slot), its post below
  parking_meter: (t: Tile) =>
    t.each((x, y) => {
      if (y <= 6) {
        if (y >= 1 && y <= 2 && x >= 6 && x <= 10) return [150, 206, 160]
        if (y === 4 && x === 8) return grey(20)
        return shade([58, 62, 70], y === 0 ? 1.15 : 0.95 + hash(x, y, 2690) * 0.06)
      }
      return metalAt(x, y, [120, 124, 130], 2691)
    }),
  // a post box: a blue box (rows 1..8, its slot), on a dark post
  mailbox_front: (t: Tile) =>
    t.each((x, y) => {
      if (y >= 8) return grey(60 + hash(x, y, 2700) * 8)
      if (y === 3 && x >= 6 && x <= 10) return grey(22)
      if (y === 6 && x >= 7 && x <= 9) return [236, 236, 236]
      return shade([52, 74, 138], y <= 1 ? 1.15 : 0.94 + hash(x, y, 2701) * 0.06)
    }),
  mailbox_side: (t: Tile) =>
    t.each((x, y) => {
      if (y >= 8) return grey(60 + hash(x, y, 2702) * 8)
      if (y >= 2 && y <= 4 && x >= 10 && x <= 11) return [210, 46, 40]
      return shade([52, 74, 138], y <= 1 ? 1.15 : 0.94 + hash(x, y, 2703) * 0.06)
    }),
  // a bollard: dark, a reflective band
  bollard: (t: Tile) => t.each((x, y) => (y >= 6 && y <= 7 ? shade([236, 224, 120], 0.95 + hash(x, y, 2710) * 0.05) : shade([62, 64, 70], y === 4 ? 1.2 : 0.94 + hash(x, y, 2711) * 0.06))),
  // a drinks machine: a red body, cans behind glass, buttons, a flap
  vending_front: (t: Tile) =>
    t.each((x, y) => {
      if (x >= 3 && x <= 10 && y >= 2 && y <= 11) {
        if (y % 3 === 1) return grey(150)
        return x % 2 === 1 ? shade(CANS[(x + y) % 4], y % 3 === 2 ? 1.05 : 0.9) : [30, 40, 50]
      }
      if (x >= 12 && x <= 13 && y >= 3 && y <= 7 && y % 2 === 1) return grey(220)
      if (x >= 12 && x <= 13 && y === 9) return grey(24)
      if (x >= 4 && x <= 9 && y >= 13 && y <= 14) return grey(y === 13 ? 40 : 28)
      return shade([196, 40, 44], x <= 1 || x >= 14 ? 0.85 : 0.95 + hash(x, y, 2720) * 0.06)
    }),
  vending_side: (t: Tile) => t.each((x, y) => shade([190, 40, 44], y === 0 ? 1.12 : y === 15 ? 0.7 : 0.94 + hash(x, y, 2721) * 0.06)),
  // a cash machine: a green header, a screen, keys, a card slot, the cash slot
  atm_front: (t: Tile) =>
    t.each((x, y) => {
      if (y <= 1) return shade([40, 140, 90], 0.95 + hash(x, y, 2730) * 0.06)
      if (x >= 4 && x <= 11 && y >= 3 && y <= 7) return y === 4 && x >= 5 && x <= 9 ? [190, 226, 250] : [60, 110, 170]
      if (x >= 4 && x <= 8 && y >= 9 && y <= 12) return (x + y) % 2 === 0 ? grey(70) : grey(206)
      if (x >= 10 && x <= 12 && y === 10) return grey(28)
      if (x >= 5 && x <= 10 && y === 14) return grey(24)
      return metalAt(x, y, [176, 180, 186], 2731)
    }),
  // ---- garden
  flowering_hedge: (t: Tile) =>
    t.each((x, y) => {
      const h = hash(x, y, 2740)
      if (h > 0.92) return (x + y) % 3 === 0 ? [250, 236, 120] : [236, 140, 186]
      if (h > 0.88) return [250, 250, 246]
      return shade([70, 122, 50], 0.75 + fbm(x, y, 2741) * 0.4)
    }),
  pavers: (t: Tile) =>
    t.each((x, y) => {
      if (x % 8 === 7 || y % 8 === 7) return shade([122, 118, 110], 0.94 + hash(x, y, 2750) * 0.08)
      const stone = (x >> 3) + (y >> 3) * 2
      return shade([186, 176, 160], 0.88 + hash(stone, 1, 2751) * 0.14 + hash(x, y, 2752) * 0.05 + (x % 8 === 0 || y % 8 === 0 ? 0.05 : 0))
    }),
  stepping_stones: (t: Tile) =>
    t.each((x, y) => {
      for (const [cx, cy, r] of STEP_STONES) {
        const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy)
        if (d < r) return shade([176, 174, 168], (d > r - 1 ? 0.8 : 0.95) + hash(x, y, 2760) * 0.08)
      }
      return null
    }),
  bird_bath_top: (t: Tile) =>
    t.each((x, y) => {
      if (x >= 4 && x <= 11 && y >= 4 && y <= 11) return hash(x, y, 2770) > 0.9 ? [190, 226, 246] : shade([84, 148, 200], 0.92 + vnoise(x, y, 4, 2771) * 0.12)
      return shade([176, 176, 174], 0.94 + hash(x, y, 2772) * 0.06)
    }),
  // a trellis: white wood lattice, a climbing rose
  trellis: (t: Tile) =>
    t.each((x, y) => {
      const h = hash(x, y, 2780)
      const slat = (x + y) % 6 === 0 || (x - y + 18) % 6 === 0
      if ((slat || hash(x >> 1, y >> 1, 2781) > 0.72) && h > 0.8) return h > 0.95 ? [206, 40, 64] : shade([64, 128, 54], 0.85 + h * 0.2)
      if (slat) return shade([226, 220, 206], 0.92 + hash(x, y, 2782) * 0.08)
      return null
    }),
  // a garden gnome: a red hat (rows 3..6), a face (7..8), a white beard, a blue coat, a belt, boots
  gnome_front: (t: Tile) =>
    t.each((x, y) => {
      if (y <= 6) return shade([206, 40, 40], y === 6 ? 0.85 : 0.95 + hash(x, y, 2790) * 0.06)
      if (y === 7) return x === 7 || x === 9 ? grey(30) : [240, 196, 160]
      if (y === 8) return x === 8 ? [232, 148, 128] : [240, 196, 160]
      if (y === 9 || (y <= 11 && x >= 7 && x <= 9)) return grey(238)
      if (y === 13) return x === 8 ? [240, 200, 60] : [96, 62, 34]
      if (y >= 14) return [70, 50, 40]
      return shade([60, 90, 180], 0.95 + hash(x, y, 2791) * 0.06)
    }),
  gnome_side: (t: Tile) =>
    t.each((x, y) => {
      if (y <= 6) return shade([206, 40, 40], y === 6 ? 0.85 : 0.95 + hash(x, y, 2792) * 0.06)
      if (y <= 8) return [240, 196, 160]
      if (y === 9 && x >= 9) return grey(238)
      if (y === 13) return [96, 62, 34]
      if (y >= 14) return [70, 50, 40]
      return shade([60, 90, 180], 0.95 + hash(x, y, 2793) * 0.06)
    }),
  gnome_top: (t: Tile) => t.each((x, y) => (inBox(x, y, 6, 6, 9, 9) ? shade([206, 40, 40], x + y === 15 ? 1.15 : 0.95) : shade([60, 90, 180], 0.95 + hash(x, y, 2794) * 0.06))),
  // a house plant (crossed planes over its pot): broad leaves round a stem
  house_plant: (t: Tile) =>
    t.each((x, y) => {
      for (const [cx, cy, rx, ry] of LEAVES) {
        const d = Math.hypot((x + 0.5 - cx) / rx, (y + 0.5 - cy) / ry)
        if (d < 1) return Math.abs(y + 0.5 - cy) < 0.5 && d < 0.8 ? [52, 104, 44] : shade([72, 150, 64], 1.1 - d * 0.3 + hash(x, y, 2800) * 0.06)
      }
      return (x === 7 || x === 8) && y >= 9 ? [58, 110, 46] : null
    })
})

/**
 * The cars (data/city.ts): per paint a top, doors, a wheel cell's side, the side windows, the front and
 * back (each half: the left half of the car's front is _0); shared: the windscreen and the underside.
 * Side faces of a car's lower cells: the body from row 0 to 11, wheels from row 7 down (u 3..12);
 * cabin cells: the roof edge at row 5, the glass between, the belt at 14..15.
 */
function carTextures(): Record<string, (t: Tile) => void> {
  const PAINTS: Record<string, Rgb> = {
    red: [196, 32, 38],
    blue: [36, 86, 196],
    white: [232, 234, 236],
    black: [36, 38, 44],
    silver: [170, 176, 184],
    green: [34, 132, 76],
    taxi: [246, 194, 28],
    police: [236, 238, 240]
  }
  const TYRE: Rgb = [26, 26, 28]
  const CHROME: Rgb = [196, 202, 210]
  const out: Record<string, (t: Tile) => void> = {}
  for (const [car, paint] of Object.entries(PAINTS)) {
    const at = (x: number, y: number): Rgb => {
      // police: dark blue below the belt; taxi: a checker band
      if (car === 'police' && y >= 5 && y <= 11) return shade([28, 50, 124], 0.95 + hash(x, y, 2001) * 0.05)
      if (car === 'taxi' && (y === 6 || y === 7)) return ((x >> 1) + y) % 2 === 0 ? [30, 30, 32] : [240, 240, 236]
      return shade(paint, (y <= 1 ? 1.08 : y >= 10 ? 0.82 : 0.96) + hash(x, y, 2002) * 0.05)
    }
    out[`car_${car}_top`] = t => t.each((x, y) => shade(paint, 1 + hash(x, y, 2003) * 0.05 + (y === 0 || y === 15 ? -0.08 : 0)))
    out[`car_${car}_door`] = t =>
      t.each((x, y) => {
        if (y >= 12) return TYRE
        if (x === 0) return shade(at(x, y), 0.6)
        if (y === 3 && (x === 7 || x === 8)) return CHROME
        return at(x, y)
      })
    out[`car_${car}_wheel`] = t =>
      t.each((x, y) => {
        if (inBox(x, y, 3, 7, 12, 15)) {
          const d = Math.hypot(x - 7.5, y - 11.5)
          if (d > 4.6) return [16, 16, 18]
          if (d > 2.8) return TYRE
          return d < 1 ? [110, 112, 118] : (x + y) % 2 === 0 ? CHROME : shade(CHROME, 0.8)
        }
        if (y >= 12) return TYRE
        if (y === 6 && x >= 2 && x <= 13) return shade(at(x, y), 0.5)
        return at(x, y)
      })
    out[`car_${car}_window`] = t =>
      t.each((x, y) => {
        if (y <= 4) {
          // the police light bar's sides (red right, blue left) and the taxi sign's
          if (car === 'police' && (y === 3 || y === 4)) return x < 8 ? [236, 40, 40] : [40, 96, 255]
          if (car === 'taxi' && y >= 2) return y === 3 && x % 2 === 0 ? [30, 30, 32] : [250, 214, 50]
          return shade(paint, 0.9)
        }
        if (y >= 7 && y <= 13 && x >= 2 && x <= 13) return x - y > -4 && x - y < -1 ? [92, 114, 136] : shade(GLASS_DARK, 0.95 + (13 - y) * 0.02)
        return shade(paint, y >= 14 ? 0.85 : 1)
      })
    // the front: a headlight at the outer edge, the grille inside, a bumper, a plate at the middle
    const front = (x: number, y: number): Rgb => {
      if (y >= 12) return TYRE
      if (y <= 1) return at(x, y)
      if (y <= 5) {
        if (x >= 10 && x <= 14) return x === 10 || x === 14 || y === 2 || y === 5 ? CHROME : [252, 250, 224]
        if (x <= 8) return y === 3 || y === 5 ? shade(CHROME, 0.8) : [30, 32, 36]
        return at(x, y)
      }
      if (y <= 8) return x <= 3 && y >= 7 ? (y === 7 && x === 1 ? [40, 40, 44] : [236, 236, 230]) : shade(at(x, y), 0.92)
      if (y === 10 && (x === 12 || x === 13)) return [240, 240, 204]
      return [40, 40, 44]
    }
    // the back: a tail light at the outer edge, a plate at the middle
    const back = (x: number, y: number): Rgb => {
      if (y >= 12) return TYRE
      if (y <= 1) return at(x, y)
      if (y <= 5) return x >= 1 && x <= 4 ? (y === 5 ? [244, 150, 30] : x === 1 || x === 4 || y === 2 ? [90, 12, 16] : [236, 36, 40]) : at(x, y)
      if (y <= 8) return x >= 12 && y >= 6 ? (y === 7 && x === 14 ? [40, 40, 44] : [236, 236, 230]) : shade(at(x, y), 0.92)
      if (y === 11 && x === 3) return [120, 120, 126]
      return [40, 40, 44]
    }
    out[`car_${car}_front_0`] = t => t.each(front)
    out[`car_${car}_front_1`] = t => t.each((x, y) => front(15 - x, y))
    out[`car_${car}_back_0`] = t => t.each(back)
    out[`car_${car}_back_1`] = t => t.each((x, y) => back(15 - x, y))
  }
  const screen = (x: number, y: number): Rgb => {
    if (y <= 5 || y === 15) return [40, 42, 46]
    return x - y > -3 && x - y < 1 ? [150, 176, 196] : mix([60, 86, 110], [90, 120, 146], (15 - y) / 10)
  }
  out.car_windscreen = t => t.each(screen)
  // the police light bar's front (blue on the car's left, red on its right) and its top
  out.car_police_windscreen = t => t.each((x, y) => (y === 3 || y === 4 ? (x < 8 ? [40, 96, 255] : [236, 40, 40]) : screen(x, y)))
  out.car_police_roof = t => t.each((x, y) => (y >= 10 && y <= 13 ? (x < 8 ? [236, 40, 40] : [40, 96, 255]) : shade(PAINTS.police, 1 + hash(x, y, 2004) * 0.04)))
  out.car_taxi_windscreen = t => t.each((x, y) => (y >= 2 && y <= 4 ? (y === 3 && x % 2 === 0 && x > 1 && x < 14 ? [30, 30, 32] : [250, 214, 50]) : screen(x, y)))
  out.car_under = t => t.each((x, y) => shade([30, 30, 34], 0.9 + hash(x, y, 2005) * 0.1))
  return out
}

// ------------------------------------------------------------ BedWars TNT (sim/bedwars.ts): a bundle of red
// sticks tied with a yellow-and-black hazard band; on top the stick ends round a black fuse
const TNT_RED: Rgb = [196, 42, 34]
const tntStick = (x: number, y: number) => {
  const edge = x % 4
  return shade(TNT_RED, (edge === 0 ? 0.68 : edge === 1 ? 1.14 : 0.94) + hash(x, y, 2101) * 0.06)
}
/** the sticks' ends seen from above or below: dark seams between them, a lit edge on each */
const tntEnds = (x: number, y: number, dark: number): Rgb => {
  const u = x % 4
  const v = y % 4
  if (u === 0 || v === 0) return shade([84, 22, 20], dark)
  if (u === 1 && v === 1) return shade(TNT_RED, 1.25 * dark)
  return shade(TNT_RED, (u === 3 && v === 3 ? 0.78 : 0.95 + hash(x, y, 2102) * 0.06) * dark)
}
Object.assign(P, {
  tnt_side: (t: Tile) =>
    t.each((x, y) => {
      if (y === 6 || y === 9) return [40, 34, 30]
      if (y > 6 && y < 9) return ((x + y) >> 1) % 2 === 0 ? [236, 196, 40] : [34, 32, 30]
      return tntStick(x, y)
    }),
  tnt_top: (t: Tile) =>
    t.each((x, y) => {
      if ((x === 7 || x === 8) && (y === 7 || y === 8)) return x === 8 && y === 7 ? [255, 170, 60] : [30, 28, 28]
      return tntEnds(x, y, 1)
    }),
  tnt_bottom: (t: Tile) => t.each((x, y) => tntEnds(x, y, 0.7))
})

/** paint a texture by name into a tile; false when it is not painted here (atlas.ts draws the rest) */
export const paintTexture = (name: string, tile: Tile) => {
  const p = P[name]
  if (!p) return false
  p(tile)
  return true
}
