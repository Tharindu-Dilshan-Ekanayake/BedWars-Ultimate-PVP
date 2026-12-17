/**
 * The terrain atlas's block pictures (atlas.ts), painted pixel by pixel into a plain RGBA buffer: no
 * canvas and no DOM, so the terrain worker paints the whole atlas on a first launch (voxel/worker.ts),
 * off the main thread (it was over a second of the page's time on a slow phone, 2026-12-16). The page
 * paints a single tile here when it needs one first (an icon, the held block), or all of them when the
 * worker cannot (atlas.ts). Every texture is original and painted in code (textures.ts and the ores /
 * storage blocks / chests / white wool below): no image files.
 */
import { TEXTURE_NAMES } from '../../../server/src/sim/blocks.ts'
import { ATLAS_TILES } from './atlasTiles'
import { Tile, paintTexture } from './textures'

export const ATLAS_SIZE = ATLAS_TILES * 16

type Pixels = { data: Uint8ClampedArray; width: number; height: number }
/** the atlas's pixels, with the few canvas calls the painters make (copyTile: their one drawImage) */
class AtlasPixels {
  readonly data = new Uint8ClampedArray(ATLAS_SIZE * ATLAS_SIZE * 4)
  createImageData(width: number, height: number): Pixels {
    return { data: new Uint8ClampedArray(width * height * 4), width, height }
  }
  getImageData(x: number, y: number, width: number, height: number) {
    const img = this.createImageData(width, height)
    for (let r = 0; r < height; r++) img.data.set(this.data.subarray(((y + r) * ATLAS_SIZE + x) * 4, ((y + r) * ATLAS_SIZE + x + width) * 4), r * width * 4)
    return img
  }
  putImageData(img: Pixels, x: number, y: number) {
    for (let r = 0; r < img.height; r++) this.data.set(img.data.subarray(r * img.width * 4, (r + 1) * img.width * 4), ((y + r) * ATLAS_SIZE + x) * 4)
  }
  /** a tile copied over another (an ore's rock under its specks) */
  copyTile(sx: number, sy: number, dx: number, dy: number) {
    for (let r = 0; r < 16; r++) this.data.copyWithin(((dy + r) * ATLAS_SIZE + dx) * 4, ((sy + r) * ATLAS_SIZE + sx) * 4, ((sy + r) * ATLAS_SIZE + sx + 16) * 4)
  }
}
const ctx = new AtlasPixels()
/** every tile's pixels (RGBA, ATLAS_SIZE square, rows from the top) */
export const atlasPixels = ctx.data

export const tilePos = (i: number) => [(i % ATLAS_TILES) * 16, Math.floor(i / ATLAS_TILES) * 16]

/** deterministic pseudo random for procedural tiles */
const noise = (x: number, y: number, s: number) => {
  let h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

const drawWater = (ox: number, oy: number) => {
  // grey ripples; tinted blue per biome in the shader like Java's water
  const img = ctx.createImageData(16, 16)
  for (let y = 0; y < 16; y++)
    for (let x = 0; x < 16; x++) {
      const wave = Math.sin((x + y * 0.5) * 0.9) * 0.5 + 0.5
      const v = Math.round(150 + wave * 40 + noise(x, y, 1) * 30)
      setPx(img.data, x, y, [v, v, v])
    }
  ctx.putImageData(img, ox, oy)
}

const drawLava = (ox: number, oy: number) => {
  const img = ctx.createImageData(16, 16)
  for (let y = 0; y < 16; y++)
    for (let x = 0; x < 16; x++) {
      const n = noise(x >> 1, y >> 1, 7) * 0.6 + noise(x, y, 9) * 0.4
      const r = 207 + n * 48
      const g = 70 + n * 120
      const b = 10 + (n > 0.8 ? 60 : 0)
      setPx(img.data, x, y, [r | 0, g | 0, b])
    }
  ctx.putImageData(img, ox, oy)
}

// ------------------------------------------------------------ original textures drawn in code
// (the extra ores and their storage blocks: no copied art)

type Rgb = [number, number, number]
type Shades = { dark: Rgb; base: Rgb; light: Rgb; accent?: Rgb; seed: number; clusters: number }
const ORE_SHADES: Record<string, Shades> = {
  // content phase 2
  tin_ore: { dark: [112, 116, 124], base: [188, 194, 204], light: [238, 242, 248], seed: 43, clusters: 5 },
  azurite_ore: { dark: [18, 36, 116], base: [40, 82, 204], light: [126, 176, 255], seed: 47, clusters: 5 },
  sulfur_ore: { dark: [150, 128, 18], base: [228, 206, 48], light: [255, 248, 150], seed: 53, clusters: 5 },
  glimmer_ore: { dark: [50, 150, 160], base: [130, 236, 238], light: [236, 255, 255], accent: [255, 255, 255], seed: 59, clusters: 5 },
  jade_ore: { dark: [18, 88, 48], base: [48, 160, 90], light: [150, 232, 170], seed: 61, clusters: 3 },
  coal_ore: { dark: [22, 22, 24], base: [52, 52, 56], light: [92, 92, 100], seed: 3, clusters: 6 },
  iron_ore: { dark: [118, 86, 66], base: [198, 162, 128], light: [236, 212, 186], seed: 17, clusters: 5 },
  gold_ore: { dark: [150, 104, 10], base: [240, 198, 42], light: [255, 242, 150], seed: 29, clusters: 4 },
  diamond_ore: { dark: [18, 104, 116], base: [72, 218, 222], light: [208, 255, 250], seed: 37, clusters: 4 },
  copper_ore: { dark: [124, 46, 18], base: [230, 116, 52], light: [255, 182, 112], accent: [62, 176, 138], seed: 11, clusters: 6 },
  ruby_ore: { dark: [104, 10, 30], base: [204, 32, 62], light: [255, 128, 148], seed: 23, clusters: 4 },
  // content phase 9 (in cinderstone)
  sunquartz_ore: { dark: [176, 132, 60], base: [244, 216, 150], light: [255, 250, 226], accent: [255, 255, 255], seed: 67, clusters: 5 },
  // players' asks (2026-12): cinderinum (black with an orange fire inside, in cinderstone), skymond (white-blue, in skystone)
  cinderinum_ore: { dark: [10, 8, 8], base: [34, 24, 22], light: [255, 140, 36], accent: [255, 214, 120], seed: 71, clusters: 3 },
  skymond_ore: { dark: [70, 120, 190], base: [170, 214, 255], light: [250, 254, 255], accent: [255, 255, 255], seed: 73, clusters: 4 }
}
/** ores that sit in another rock than stone */
const ORE_HOST: Record<string, string> = { sunquartz_ore: 'cinderstone', cinderinum_ore: 'cinderstone', skymond_ore: 'skystone' }
const BLOCK_SHADES: Record<string, Shades> = {
  iron_block: { dark: [128, 128, 134], base: [204, 204, 210], light: [240, 240, 246], accent: [255, 255, 255], seed: 7, clusters: 0 },
  gold_block: { dark: [168, 120, 18], base: [236, 194, 52], light: [255, 236, 140], accent: [255, 250, 210], seed: 13, clusters: 0 },
  diamond_block: { dark: [26, 128, 138], base: [92, 222, 224], light: [196, 255, 252], accent: [240, 255, 255], seed: 19, clusters: 0 },
  coal_block: { dark: [12, 12, 14], base: [34, 34, 38], light: [64, 64, 70], accent: [84, 84, 92], seed: 27, clusters: 0 },
  copper_block: { dark: [128, 62, 36], base: [196, 110, 68], light: [236, 160, 108], accent: [255, 206, 160], seed: 5, clusters: 0 },
  bronze_block: { dark: [118, 78, 28], base: [184, 134, 58], light: [226, 186, 112], accent: [250, 224, 168], seed: 17, clusters: 0 },
  tin_block: { dark: [122, 130, 142], base: [184, 192, 204], light: [230, 236, 244], accent: [250, 252, 255], seed: 19, clusters: 0 },
  azurite_block: { dark: [24, 52, 140], base: [58, 104, 214], light: [140, 184, 255], accent: [210, 228, 255], seed: 23, clusters: 0 },
  jade_block: { dark: [30, 104, 62], base: [60, 170, 104], light: [150, 230, 180], accent: [214, 255, 230], seed: 29, clusters: 0 },
  sulfur_block: { dark: [168, 140, 22], base: [226, 200, 50], light: [252, 236, 140], accent: [255, 250, 210], seed: 31, clusters: 0 },
  ruby_block: { dark: [112, 12, 34], base: [196, 30, 60], light: [255, 110, 132], accent: [255, 196, 206], seed: 9, clusters: 0 },
  sunquartz_block: { dark: [196, 160, 96], base: [240, 216, 160], light: [255, 244, 214], accent: [255, 255, 240], seed: 33, clusters: 0 },
  cinderinum_block: { dark: [12, 8, 8], base: [44, 28, 24], light: [255, 132, 34], accent: [255, 210, 110], seed: 37, clusters: 0 },
  skymond_block: { dark: [96, 150, 214], base: [176, 218, 255], light: [244, 252, 255], accent: [255, 255, 255], seed: 41, clusters: 0 }
}

const setPx = (d: Uint8ClampedArray, x: number, y: number, c: Rgb) => {
  const i = (y * 16 + x) * 4
  d[i] = c[0]
  d[i + 1] = c[1]
  d[i + 2] = c[2]
  d[i + 3] = 255
}
const shade = (c: Rgb, f: number): Rgb => [Math.min(255, c[0] * f), Math.min(255, c[1] * f), Math.min(255, c[2] * f)]

/** ore: speckle clusters (light centre, shadow below-right) on the stone tile */
const drawOre = (ox: number, oy: number, o: Shades, host = 'stone') => {
  const [sx, sy] = tilePos(TEXTURE_NAMES.indexOf(host))
  ctx.copyTile(sx, sy, ox, oy)
  const img = ctx.getImageData(ox, oy, 16, 16)
  const d = img.data
  const centres: [number, number][] = []
  for (let k = 0; centres.length < o.clusters && k < 200; k++) {
    const cx = 2 + Math.floor(noise(k, 1, o.seed) * 12)
    const cy = 2 + Math.floor(noise(k, 2, o.seed) * 12)
    if (centres.some(([x, y]) => Math.abs(x - cx) + Math.abs(y - cy) < 5)) continue
    centres.push([cx, cy])
  }
  centres.forEach(([cx, cy], n) => {
    const cells: [number, number][] = [[cx, cy]]
    for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1]] as const) if (noise(cx + dx, cy + dy, o.seed + n) < 0.7) cells.push([cx + dx, cy + dy])
    const has = (x: number, y: number) => cells.some(([a, b]) => a === x && b === y)
    for (const [x, y] of cells) if (!has(x + 1, y + 1) && x < 15 && y < 15) setPx(d, x + 1, y + 1, o.dark)
    for (const [x, y] of cells) setPx(d, x, y, o.base)
    setPx(d, cx, cy, o.light)
    if (o.accent && n % 2 === 0) setPx(d, cells[cells.length - 1][0], cells[cells.length - 1][1], o.accent)
  })
  ctx.putImageData(img, ox, oy)
}

/** storage block: metals = bevelled plate with rivets, gems = faceted, coal = rough lumps */
const GEM_BLOCKS = new Set(['ruby_block', 'diamond_block', 'cinderinum_block', 'skymond_block'])
const drawStorage = (ox: number, oy: number, name: string, o: Shades) => {
  const img = ctx.createImageData(16, 16)
  const d = img.data
  for (let y = 0; y < 16; y++)
    for (let x = 0; x < 16; x++) {
      let c = shade(o.base, 0.94 + noise(x, y, o.seed) * 0.12)
      if (name === 'coal_block') {
        c = shade(noise(x >> 1, y >> 1, o.seed) > 0.55 ? o.light : o.base, 0.9 + noise(x, y, o.seed + 1) * 0.2)
      } else if (GEM_BLOCKS.has(name)) {
        // four facets around a raised centre
        const dx = x - 7.5
        const dy = y - 7.5
        if (Math.abs(dx) + Math.abs(dy) < 4.5) c = shade(o.light, 0.95 + noise(x, y, 3) * 0.1)
        else if (dy < 0 && Math.abs(dx) < -dy + 1) c = shade(o.base, 1.12)
        else if (dx < 0 && Math.abs(dy) <= -dx) c = shade(o.base, 1.02)
        else if (dy > 0 && Math.abs(dx) < dy + 1) c = shade(o.dark, 1.15)
        else c = shade(o.base, 0.86)
      } else if ((x === 3 || x === 12) && y >= 3 && y <= 12) c = x === 3 ? o.dark : o.light
      else if ((y === 3 || y === 12) && x >= 3 && x <= 12) c = y === 3 ? o.dark : o.light
      if (x === 0 || y === 0) c = o.light
      if (x === 15 || y === 15) c = o.dark
      setPx(d, x, y, c)
    }
  if (name === 'coal_block') {
    // nothing more: rough lumps
  } else if (!GEM_BLOCKS.has(name)) {
    for (const [x, y] of [[1, 1], [14, 1], [1, 14], [14, 14]] as const) {
      setPx(d, x, y, o.accent!)
      if (x < 14 && y < 14) setPx(d, x + 1, y + 1, o.dark)
    }
  } else setPx(d, 6, 6, o.accent!)
  ctx.putImageData(img, ox, oy)
}

/**
 * chest textures: a wooden box (plank seams, lid line on the sides, metal latch on the front).
 * Double chest halves leave out the border where the two halves meet ("open" edge) and
 * split the latch between them.
 */
type ChestSpec = { top?: boolean; latch?: 'full' | 'atRight' | 'atLeft'; open?: 'l' | 'r' | 't' | 'b' }
const CHEST_SPECS: Record<string, ChestSpec> = {
  chest_front: { latch: 'full' },
  chest_side: {},
  chest_top: { top: true },
  chest_front_l: { latch: 'atRight', open: 'r' },
  chest_front_r: { latch: 'atLeft', open: 'l' },
  chest_back_l: { open: 'l' },
  chest_back_r: { open: 'r' },
  chest_top_xn: { top: true, open: 'l' },
  chest_top_xp: { top: true, open: 'r' },
  chest_top_zn: { top: true, open: 't' },
  chest_top_zp: { top: true, open: 'b' }
}
const CHEST_TEX = new Set(Object.keys(CHEST_SPECS))
const drawChest = (ox: number, oy: number, name: string) => {
  const spec = CHEST_SPECS[name]
  const img = ctx.createImageData(16, 16)
  const d = img.data
  const wood: Rgb = [170, 114, 60]
  const dark: Rgb = [98, 62, 28]
  const edge: Rgb = [66, 42, 18]
  for (let y = 0; y < 16; y++)
    for (let x = 0; x < 16; x++) {
      // grain: a little noise along the planks
      let c = shade(wood, 0.9 + noise(x >> 1, y, 21) * 0.2)
      const seam = spec.top ? y === 5 || y === 10 : y === 10
      if (seam) c = shade(dark, 1.1)
      if (!spec.top && (y === 5 || y === 6)) c = y === 5 ? edge : shade(wood, 1.15) // lid
      const borderL = x === 0 && spec.open !== 'l'
      const borderR = x === 15 && spec.open !== 'r'
      const borderT = y === 0 && spec.open !== 't'
      const borderB = y === 15 && spec.open !== 'b'
      if (borderL || borderR || borderT || borderB) c = edge
      else if ((x === 1 && spec.open !== 'l') || (y === 1 && spec.open !== 't')) c = shade(wood, 1.12)
      setPx(d, x, y, c)
    }
  if (spec.latch) {
    // the latch: whole on a single chest, split across the two halves of a double chest
    const [x0, x1] = spec.latch === 'full' ? [6, 9] : spec.latch === 'atRight' ? [14, 17] : [-2, 1]
    for (let y = 4; y <= 8; y++)
      for (let x = x0; x <= x1; x++) {
        if (x < 0 || x > 15) continue
        const rim = x === x0 || x === x1 || y === 4 || y === 8
        setPx(d, x, y, rim ? [70, 70, 74] : [196, 196, 202])
      }
    const hole = spec.latch === 'full' ? [7, 8] : spec.latch === 'atRight' ? [15] : [0]
    for (const x of hole) setPx(d, x, 6, [40, 40, 44])
  }
  ctx.putImageData(img, ox, oy)
}

// ------------------------------------------------------------ white wool (drawn here)

/*
 * (beds used to have tiles of their own, painted here; since 2026-12-16 a bed is boxes of wool, concrete
 * and planks: content/templates.ts bedHalf)
 */
const WOOL_WHITE: Rgb = [236, 236, 230]
/** white wool (the other colours: textures.ts) */
const drawWhiteWool = (ox: number, oy: number) => {
  const img = ctx.createImageData(16, 16)
  for (let y = 0; y < 16; y++)
    for (let x = 0; x < 16; x++) {
      const n = noise(x, y, 12)
      const curl = noise(x >> 1, y >> 1, 13) > 0.75 && n > 0.4
      setPx(img.data, x, y, shade(WOOL_WHITE, curl ? 0.84 : 0.95 + n * 0.06))
    }
  ctx.putImageData(img, ox, oy)
}

const baseTile = new Tile()
/** a step per tile and coat: every tile first, then what is painted over them (ores over their rock, storage blocks, chests, white wool) */
export const ATLAS_STEPS = TEXTURE_NAMES.length * 2
/** steps already painted (each once; an icon's tiles may go first, out of turn) */
export const stepDone = new Uint8Array(ATLAS_STEPS)
/** an ore's specks and the tile they are painted over (null: not an ore) */
export const oreOf = (name: string): [Shades, string] | null =>
  ORE_SHADES[name] ? [ORE_SHADES[name], ORE_HOST[name] ?? 'stone'] : name.startsWith('basalt_') && ORE_SHADES[name.slice(7)] ? [ORE_SHADES[name.slice(7)], 'basalt'] : null
/** paints step s into atlasPixels, if it is not yet (its tile: s % TEXTURE_NAMES.length) */
export const paintStep = (s: number) => {
  if (stepDone[s]) return
  stepDone[s] = 1
  const first = s < TEXTURE_NAMES.length
  const i = first ? s : s - TEXTURE_NAMES.length
  const name = TEXTURE_NAMES[i]
  const [x, y] = tilePos(i)
  if (first) {
    if (name === 'water') return drawWater(x, y)
    if (name === 'lava') return drawLava(x, y)
    if (paintTexture(name, baseTile)) ctx.putImageData({ data: baseTile.data, width: 16, height: 16 }, x, y)
    return
  }
  const ore = oreOf(name)
  if (ore) drawOre(x, y, ore[0], ore[1])
  else if (BLOCK_SHADES[name]) drawStorage(x, y, name, BLOCK_SHADES[name])
  else if (CHEST_TEX.has(name)) drawChest(x, y, name)
  else if (name === 'white_wool') drawWhiteWool(x, y)
}

/** every step not painted yet */
export const paintAllSteps = () => {
  for (let s = 0; s < ATLAS_STEPS; s++) paintStep(s)
}

/**
 * Tiles with see-through pixels (alpha under half), from the atlas's pixels: leaves, plants, glass,
 * panes, doors, ladders, rails... Their faces go to the cutout terrain mesh (the only one that tests
 * alpha); every other tile is solid, so the solid mesh's shader has no discard and the GPU can skip
 * hidden pixels early.
 */
export const cutoutOf = (d: Uint8ClampedArray) => {
  const out = new Uint8Array(ATLAS_TILES * ATLAS_TILES)
  for (let t = 0; t < out.length; t++) {
    const x0 = (t % ATLAS_TILES) * 16
    const y0 = Math.floor(t / ATLAS_TILES) * 16
    for (let y = 0; y < 16 && !out[t]; y++) for (let x = 0; x < 16; x++) if (d[((y0 + y) * ATLAS_SIZE + x0 + x) * 4 + 3] < 128) { out[t] = 1; break }
  }
  return out
}
