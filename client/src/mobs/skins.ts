/**
 * Original mob skins, painted in code into the box UV layout the models use (models.ts): each
 * part's six faces are filled by the mob's painter, faces of the head carry the face. No image
 * files; drawn once per mob type when its model is first built.
 */
import { COLOR_RGB, hash, shade, type Rgb } from '../voxel/textures'
import { COLORS } from '../../../server/src/sim/content/data/building.ts'

export type Face = 'top' | 'bottom' | 'right' | 'front' | 'left' | 'back'
type BoxPart = { size: [number, number, number]; uv: [number, number]; material?: number }
/** colour of one texel of a part's face (x, y from the face's top-left), null = see-through */
type Painter = (part: number, face: Face, x: number, y: number, w: number, h: number) => Rgb | null

const noisy = (c: Rgb, x: number, y: number, seed: number, amount = 0.12) => shade(c, 1 - amount / 2 + hash(x, y, seed) * amount)

// ------------------------------------------------------------ painters (part indexes follow MOB_MODELS)

const zombie: Painter = (part, face, x, y, _w, h) => {
  const skin: Rgb = [102, 138, 96]
  if (part === 0) {
    if (face === 'top') return noisy(shade(skin, 0.8), x, y, 1)
    if (face === 'front') {
      if (y === 3 && (x === 1 || x === 2 || x === 5 || x === 6)) return [24, 30, 22]
      if (y === 4 && (x === 2 || x === 5)) return [196, 214, 120]
      if (y === 6 && x >= 2 && x <= 5) return (x % 2 ? [40, 46, 36] : [70, 84, 64]) as Rgb
    }
    return noisy(skin, x, y, 2)
  }
  if (part === 1) {
    // a torn tunic, ragged at the hem
    if (y >= h - 2 && hash(x, 0, 3) > 0.5) return noisy(skin, x, y, 4)
    return noisy([58, 104, 112], x, y, 5)
  }
  if (part === 2 || part === 3) return y < 3 ? noisy([58, 104, 112], x, y, 6) : noisy(skin, x, y, 7)
  return y >= h - 1 ? [40, 38, 50] : noisy([58, 60, 92], x, y, 8)
}

const skeleton: Painter = (part, face, x, y, w, h) => {
  const bone: Rgb = [210, 206, 192]
  if (part === 0) {
    if (face === 'front') {
      if ((y === 3 || y === 4) && (x === 1 || x === 2 || x === 5 || x === 6)) return [30, 28, 26]
      if (y === 5 && (x === 3 || x === 4)) return [60, 56, 52]
      if (y === 6 && x >= 2 && x <= 5) return (x % 2 ? [70, 66, 60] : bone) as Rgb
    }
    return noisy(bone, x, y, 11, 0.1)
  }
  if (part === 1) {
    // ribs around a spine; dark gaps between them
    if (face === 'front' || face === 'back') {
      if (x === Math.floor(w / 2) || x === Math.floor(w / 2) - 1) return noisy(bone, x, y, 12)
      if (y < 8 && y % 2 === 1) return [36, 34, 32]
      if (y >= 8) return [36, 34, 32]
    }
    return y < 8 && y % 2 === 0 ? noisy(bone, x, y, 13) : null
  }
  // thin limbs with darker joints
  return y === Math.floor(h / 2) ? shade(bone, 0.78) : noisy(bone, x, y, 14, 0.1)
}

/**
 * the boomer: a swollen puffball (mottled tan, dark speckles) with glowing slit eyes and a jagged
 * glowing mouth, under a broad maroon cap with pale spots and gills beneath, on stubby legs
 */
const boomer: Painter = (part, face, x, y, _w, h) => {
  const puff: Rgb = [196, 150, 96]
  const cap: Rgb = [124, 52, 42]
  if (part === 0) {
    if (face === 'front') {
      if (y === 3 && (x === 2 || x === 3 || x === 6 || x === 7)) return [255, 214, 120]
      if (y === 4 && (x === 2 || x === 7)) return [255, 150, 50]
      if (y === 7 && x >= 2 && x <= 7) return (x + (y >> 1)) % 2 ? ([255, 160, 50] as Rgb) : ([60, 30, 20] as Rgb)
      if (y === 8 && x >= 3 && x <= 6 && x % 2 === 0) return [255, 120, 40]
    }
    if (hash(x, y, 201 + (face === 'left' ? 7 : 0)) > 0.86) return noisy([120, 84, 52], x, y, 202)
    return noisy(puff, x, y, 203, 0.14)
  }
  if (part === 1 || part === 2) {
    if (face === 'bottom') return (x + y) % 3 === 0 ? shade(cap, 0.55) : noisy([214, 186, 150], x, y, 204)
    if (face === 'top' && hash(x >> 1, y >> 1, 205) > 0.78) return noisy([236, 224, 200], x, y, 206)
    return noisy(part === 2 ? shade(cap, 0.85) : cap, x, y, 207)
  }
  return y >= h - 1 ? shade(puff, 0.5) : noisy(shade(puff, 0.88), x, y, 208)
}

const cow: Painter = (part, face, x, y, w, h) => {
  const coat: Rgb = [112, 76, 50]
  const white: Rgb = [230, 226, 216]
  if (part === 0) {
    if (face === 'front') {
      if (y >= h - 3) return y === h - 2 && (x === 2 || x === 5) ? ([90, 50, 50] as Rgb) : noisy([222, 164, 152], x, y, 31)
      if (y === 2 && (x === 1 || x === 6)) return [24, 20, 18]
      if (x >= 3 && x <= 4) return noisy(white, x, y, 32)
    }
    if (face === 'top' && (x === 0 || x === w - 1) && y < 2) return [214, 204, 180]
    return noisy(coat, x, y, 33)
  }
  if (part === 1) return hash(x >> 2, y >> 2, 34 + (face === 'left' ? 1 : 0)) > 0.62 ? noisy(white, x, y, 35) : noisy(coat, x, y, 36)
  return y >= h - 2 ? [52, 40, 32] : noisy(y < 4 ? coat : white, x, y, 37)
}

const pig: Painter = (part, face, x, y, _w, h) => {
  const pink: Rgb = [234, 162, 152]
  if (part === 0 && face === 'front' && y === 3 && (x === 1 || x === 6)) return [40, 26, 26]
  if (part === 1) {
    if (face === 'front') return y === 1 && (x === 1 || x === 2) ? ([120, 60, 64] as Rgb) : noisy([246, 186, 176], x, y, 41)
    return noisy([238, 172, 162], x, y, 42)
  }
  if (part >= 3) return y >= h - 1 ? [150, 96, 90] : noisy(pink, x, y, 43)
  return hash(x >> 1, y >> 1, 44) > 0.88 ? shade(pink, 0.86) : noisy(pink, x, y, 45, 0.08)
}

/** sheep: its skin (material 0) and its wool (material 1, the face left open), in any of the 16 colours */
const SHEEP_WHITE: Rgb = [236, 234, 226]
const sheepOf = (wool: Rgb): Painter => (part, face, x, y, w, h) => {
  const face0: Rgb = [214, 196, 168]
  if (part === 6) {
    // wool on the head: the face stays open
    if (face === 'front' && x >= 1 && x <= w - 2 && y >= 1) return null
    return noisy(wool, x, y, 51, 0.1)
  }
  if (part === 7) return hash(x >> 1, y >> 1, 52) > 0.72 ? shade(wool, 0.86) : noisy(wool, x, y, 53, 0.08)
  if (part === 0) {
    if (face === 'front' && y === 2 && (x === 1 || x === 4)) return [30, 26, 22]
    if (face === 'front' && y === 4 && (x === 2 || x === 3)) return [180, 130, 120]
    return noisy(face0, x, y, 54)
  }
  if (part === 1) return noisy([220, 186, 172], x, y, 55)
  return y >= h - 1 ? [70, 60, 52] : noisy(face0, x, y, 56)
}

const chicken: Painter = (part, face, x, y, w, h) => {
  const white: Rgb = [238, 234, 226]
  if (part === 0) {
    if (face === 'front' && y === 2 && (x === 0 || x === w - 1)) return [24, 22, 20]
    return noisy(white, x, y, 61, 0.06)
  }
  if (part === 1) return noisy([236, 164, 40], x, y, 62)
  if (part === 2) return noisy([206, 44, 40], x, y, 63)
  if (part === 3) return (y + (x >> 1)) % 3 === 0 ? shade(white, 0.9) : noisy(white, x, y, 64, 0.06)
  if (part === 4 || part === 5) return y >= h - 1 ? shade(white, 0.8) : noisy(shade(white, 0.95), x, y, 65)
  return noisy([226, 176, 50], x, y, 66)
}

/** deer: warm brown, a pale belly and pale spots along the back, a dark nose, bone antlers */
const deer: Painter = (part, face, x, y, w, h) => {
  const coat: Rgb = [152, 104, 64]
  const pale: Rgb = [232, 214, 186]
  if (part === 0) {
    if (face === 'bottom') return noisy(pale, x, y, 71)
    if (face === 'top' && hash(x >> 1, y >> 1, 72) > 0.84 && x > 1 && x < w - 2) return noisy(pale, x, y, 73)
    return noisy(coat, x, y, 74)
  }
  if (part === 2) {
    if (face === 'front') {
      if (y >= h - 2 && x >= 1 && x <= w - 2) return [40, 30, 26]
      if (y === 1 && (x === 0 || x === w - 1)) return [24, 20, 18]
    }
    return noisy(shade(coat, 1.05), x, y, 75)
  }
  if (part === 3 || part === 4) return noisy([216, 202, 170], x, y, 76)
  if (part === 5 || part === 6) return face === 'front' ? noisy([214, 150, 140], x, y, 77) : noisy(coat, x, y, 78)
  if (part === 11) return noisy(pale, x, y, 79)
  if (part >= 7) return y >= h - 2 ? [52, 40, 32] : noisy(shade(coat, 0.92), x, y, 80)
  return noisy(coat, x, y, 81)
}

/** wolf: grey, a paler mane and snout, dark eyes and nose; a red collar with a silver tag (tamed) */
const wolf: Painter = (part, face, x, y, w, h) => {
  const grey: Rgb = [172, 170, 166]
  if (part === 0) {
    if (face === 'front' && y === 2 && (x === 1 || x === w - 2)) return [30, 28, 26]
    return noisy(grey, x, y, 91)
  }
  if (part === 1) {
    if (face === 'front' && y === 0 && x === 1) return [26, 24, 24]
    return noisy([214, 210, 204], x, y, 92)
  }
  if (part === 2 || part === 3) return noisy(shade(grey, 0.8), x, y, 93)
  if (part === 4) return noisy([204, 202, 196], x, y, 94)
  if (part === 5) return face === 'top' ? noisy(shade(grey, 0.82), x, y, 95) : noisy(grey, x, y, 96)
  if (part === 10) return y >= h - 2 ? noisy([226, 222, 216], x, y, 97) : noisy(grey, x, y, 98)
  if (part === 11) return face === 'front' && y === 1 && x === Math.floor(w / 2) ? ([214, 214, 224] as Rgb) : noisy([196, 36, 36], x, y, 99)
  return noisy(shade(grey, 0.94), x, y, 100)
}

/** spider: a dark abdomen with two orange zigzag bands, a head with six red eyes, banded legs */
const spider: Painter = (part, face, x, y) => {
  const dark: Rgb = [50, 40, 36]
  if (part === 0) {
    if (face === 'top') {
      const band = Math.abs(((x + (y % 4 < 2 ? y % 4 : 4 - (y % 4))) % 6) - 3) < 1 && (y === 3 || y === 4 || y === 8 || y === 9)
      if (band) return noisy([220, 120, 40], x, y, 111)
    }
    return noisy(dark, x, y, 112, 0.16)
  }
  if (part === 1) {
    if (face === 'front' && (y === 1 || y === 2) && (x === 1 || x === 3 || x === 4 || x === 6) && !(y === 2 && (x === 3 || x === 4))) return [220, 30, 30]
    return noisy(shade(dark, 0.8), x, y, 113)
  }
  return x % 4 === 0 ? noisy([92, 72, 60], x, y, 114) : noisy(shade(dark, 0.9), x, y, 115)
}

/** gloops: green jelly, a darker rim, a bright highlight, a face */
const gloopFace = (face: Face, x: number, y: number, w: number, h: number): Rgb => {
  const jelly: Rgb = [100, 204, 92]
  const k = w / 24
  if (face === 'front') {
    const eye = (cx: number) => x >= cx && x < cx + Math.max(2, Math.round(4 * k)) && y >= Math.round(7 * k) && y < Math.round(11 * k)
    if (eye(Math.round(5 * k)) || eye(Math.round(15 * k))) return y === Math.round(7 * k) ? [236, 255, 236] : [24, 60, 26]
    if (y === Math.round(16 * k) && x >= Math.round(8 * k) && x < Math.round(16 * k)) return [36, 90, 36]
  }
  const edge = x === 0 || y === 0 || x === w - 1 || y === h - 1
  if (edge) return shade(jelly, 0.7)
  if (face === 'top' || (x < w * 0.3 && y < h * 0.3)) return noisy(shade(jelly, 1.15), x, y, 121, 0.06)
  return noisy(jelly, x, y, 122, 0.08)
}
const gloop: Painter = (_part, face, x, y, w, h) => gloopFace(face, x, y, w, h)

/** mummy: wrapped in old linen strips (dark gaps between), glowing green eyes */
const mummy: Painter = (part, face, x, y) => {
  const linen: Rgb = [206, 192, 156]
  if (part === 0 && face === 'front') {
    if (y === 3 && (x === 1 || x === 2 || x === 5 || x === 6)) return [150, 250, 120]
    if (y === 6 && x >= 2 && x <= 5) return [40, 34, 28]
  }
  const strip = (y + (x >> 2) + part) % 3
  if (strip === 0) return noisy(shade(linen, 0.62), x, y, 131)
  return noisy(strip === 1 ? linen : shade(linen, 0.9), x, y, 132, 0.12)
}

/** frost skeleton: pale icy bones with frost crystals and glowing blue sockets */
const frost: Painter = (part, face, x, y, w, h) => {
  const ice: Rgb = [200, 224, 238]
  if (part === 0 && face === 'front') {
    if ((y === 3 || y === 4) && (x === 1 || x === 2 || x === 5 || x === 6)) return [120, 210, 255]
    if (y === 6 && x >= 2 && x <= 5) return (x % 2 ? [70, 90, 110] : ice) as Rgb
  }
  if (part === 1 && (face === 'front' || face === 'back')) {
    if (x === Math.floor(w / 2) || x === Math.floor(w / 2) - 1) return noisy(ice, x, y, 141)
    if (y % 2 === 1 || y >= 8) return [40, 52, 66]
  }
  if (part === 1 && !(y < 8 && y % 2 === 0)) return null
  if (hash(x, y, 142 + part) > 0.86) return [255, 255, 255]
  return y === Math.floor(h / 2) && part > 1 ? shade(ice, 0.78) : noisy(ice, x, y, 143, 0.1)
}

/** cinderwisp: a molten head with white-hot eyes, a blazing core, rods that cool from orange to red */
const wisp: Painter = (part, face, x, y, _w, h) => {
  if (part === 0) {
    if (face === 'front') {
      if (y === 3 && (x === 1 || x === 2 || x === 5 || x === 6)) return [255, 255, 230]
      if (y === 5 && x >= 2 && x <= 5) return [120, 30, 10]
    }
    const crack = hash(x, y, 151 + part) > 0.82
    return crack ? [150, 40, 12] : noisy(shade([250, 150, 40], 0.9 + (h - y) / h * 0.2), x, y, 152, 0.1)
  }
  if (part === 1) return noisy([255, 236, 150], x, y, 153, 0.08)
  const t = y / Math.max(1, h - 1)
  return noisy([255 - t * 70, 140 - t * 90, 30], x, y, 154, 0.12)
}

/** wailer: pale, faintly pink jelly; a sad face with tear streaks; pale tentacles */
const wailer: Painter = (part, face, x, y, w, h) => {
  const pale: Rgb = [232, 226, 228]
  if (part === 0 && face === 'front') {
    const eyeL = x >= 7 && x <= 12 && y === 11
    const eyeR = x >= 19 && x <= 24 && y === 11
    if (eyeL || eyeR) return [60, 50, 60]
    const tear = (x === 9 || x === 22) && y > 11 && y < 20
    if (tear) return [150, 190, 230]
    const mouth = Math.hypot((x - 15.5) / 3.2, (y - 22) / 2.2) < 1
    if (mouth) return [80, 40, 56]
  }
  if (part > 0) return noisy(shade(pale, 0.9 - y / h * 0.15), x, y, 161, 0.06)
  const edge = x === 0 || y === 0 || x === w - 1 || y === h - 1
  return edge ? shade(pale, 0.82) : noisy([pale[0], pale[1] - 4, pale[2]], x, y, 162, 0.05)
}

/** ember gloop: dark crust broken by glowing orange veins, yellow eyes */
const emberGloop: Painter = (_part, face, x, y, w) => {
  const k = w / 24
  if (face === 'front') {
    const eye = (cx: number) => x >= cx && x < cx + Math.max(2, Math.round(4 * k)) && y >= Math.round(7 * k) && y < Math.round(10 * k)
    if (eye(Math.round(5 * k)) || eye(Math.round(15 * k))) return [255, 230, 90]
  }
  const vein = Math.abs(Math.sin(x * 0.55 + y * 0.3) + Math.sin(y * 0.45 - x * 0.2)) < 0.16
  if (vein) return noisy([255, 130, 30], x, y, 171, 0.1)
  return noisy([58, 34, 30], x, y, 172, 0.15)
}

/** ashen husk: charred skin, ember cracks, glowing orange eyes, rags of ash */
const husk: Painter = (part, face, x, y) => {
  const char: Rgb = [72, 66, 62]
  if (part === 0 && face === 'front') {
    if (y === 3 && (x === 1 || x === 2 || x === 5 || x === 6)) return [255, 150, 40]
    if (y === 6 && x >= 2 && x <= 5) return [30, 22, 20]
  }
  if (hash(x, y, 181 + part) > 0.9) return [230, 110, 30]
  if (part === 1 && y > 8) return noisy([96, 88, 80], x, y, 182, 0.12)
  return noisy(char, x, y, 183, 0.14)
}

// ---- content phase 10: townsfolk, hollow townsfolk, raiders, the peddler

type Look = { skin: Rgb; hair: Rgb; tunic: Rgb; trim?: Rgb; brim?: Rgb; crown?: Rgb; band?: Rgb; apron?: Rgb; face?: 'patch' | 'specs' | 'monocle' | 'beard'; feather?: boolean; stains?: boolean }
/** each skin column: no work, then PROFESSIONS order (farmer .. weaver) */
const LOOKS: Look[] = [
  { skin: [214, 170, 130], hair: [90, 60, 36], tunic: [138, 110, 82] },
  { skin: [198, 150, 110], hair: [120, 80, 40], tunic: [96, 140, 70], brim: [222, 190, 96], crown: [210, 176, 84], band: [150, 60, 40] },
  { skin: [226, 184, 150], hair: [60, 40, 30], tunic: [196, 196, 200], crown: [240, 240, 240], apron: [236, 236, 230], stains: true },
  { skin: [150, 104, 74], hair: [30, 24, 20], tunic: [80, 80, 92], apron: [96, 64, 40], face: 'beard' },
  { skin: [206, 160, 120], hair: [80, 50, 30], tunic: [120, 84, 50], apron: [44, 44, 50] },
  { skin: [180, 130, 96], hair: [20, 20, 24], tunic: [64, 62, 74], apron: [54, 38, 30], face: 'patch' },
  { skin: [220, 176, 140], hair: [160, 110, 60], tunic: [70, 112, 60], crown: [60, 96, 50], feather: true },
  { skin: [230, 196, 170], hair: [206, 206, 206], tunic: [200, 200, 214], trim: [160, 40, 40], face: 'specs' },
  { skin: [170, 120, 90], hair: [50, 30, 60], tunic: [120, 70, 150], trim: [220, 190, 90], crown: [100, 56, 130] },
  { skin: [210, 160, 120], hair: [100, 70, 40], tunic: [200, 180, 120], trim: [120, 90, 50], brim: [84, 62, 42], crown: [96, 72, 50], face: 'monocle' },
  { skin: [190, 140, 100], hair: [150, 90, 40], tunic: [60, 90, 150], brim: [232, 200, 64], crown: [232, 200, 64] },
  { skin: [160, 110, 80], hair: [60, 40, 30], tunic: [150, 100, 60], apron: [110, 70, 40] },
  { skin: [200, 156, 120], hair: [70, 70, 70], tunic: [130, 130, 134], apron: [62, 62, 66], crown: [150, 150, 152] },
  { skin: [236, 200, 170], hair: [200, 120, 60], tunic: [236, 236, 230], trim: [70, 110, 200], crown: [200, 80, 120] }
]
const PEDDLER: Look = { skin: [200, 150, 110], hair: [70, 50, 36], tunic: [40, 62, 140], trim: [214, 180, 80], brim: [36, 54, 120], crown: [44, 66, 146], band: [214, 180, 80], apron: [110, 76, 40] }
const HOLLOW_SKIN: Rgb = [100, 140, 92]

/** a townsperson in a look (hollow: rotten skin, torn clothes, glowing eyes) */
const townsfolk = (look: Look, hollow = false): Painter => (part, face, x, y, _w, h) => {
  const skin = hollow ? HOLLOW_SKIN : look.skin
  const seed = hollow ? 900 : 700
  const torn = hollow && hash(x, y, seed + part) > 0.86
  if (part === 0) {
    if (face === 'top') return noisy(look.hair, x, y, seed + 1)
    if (face === 'back') return y < 5 ? noisy(look.hair, x, y, seed + 2) : noisy(skin, x, y, seed + 3)
    if (face !== 'front') return y < 3 ? noisy(look.hair, x, y, seed + 4) : noisy(skin, x, y, seed + 5)
    if (y < 2) return noisy(look.hair, x, y, seed + 6)
    if (y === 3 && (x === 1 || x === 2 || x === 5 || x === 6) && look.face !== 'specs') return shade(look.hair, 0.8)
    if (y === 4 && (x === 2 || x === 5)) return hollow ? [200, 60, 40] : [34, 30, 28]
    if (y === 4 && (x === 1 || x === 6)) return hollow ? shade(skin, 0.7) : [236, 236, 230]
    if (look.face === 'patch' && x >= 4 && x <= 6 && y >= 3 && y <= 5) return [24, 22, 22]
    if (look.face === 'patch' && y === 3) return [40, 36, 34]
    if (look.face === 'specs' && (y === 3 || y === 5) && x >= 1 && x <= 6 && x !== 3 && x !== 4) return [70, 60, 40]
    if (look.face === 'specs' && y === 4 && (x === 0 || x === 3 || x === 4 || x === 7)) return [70, 60, 40]
    if (look.face === 'monocle' && ((y === 3 || y === 5) && x >= 4 && x <= 6 || y === 4 && (x === 4 || x === 6))) return [214, 180, 80]
    if (look.face === 'beard' && y >= 5) return noisy(look.hair, x, y, seed + 7)
    if (y === 6 && x >= 3 && x <= 4) return shade(skin, 0.72)
    return noisy(skin, x, y, seed + 8, 0.08)
  }
  if (part === 1) return noisy(shade(skin, 0.9), x, y, seed + 9, 0.06)
  if (part === 2) {
    if (torn) return null
    // a belt; trim along the hem; a collar opening at the front
    if (y === 7) return [70, 46, 30]
    if (face === 'front' && y < 2 && x >= 3 && x <= 4) return noisy(skin, x, y, seed + 10)
    if (y >= h - 1 && look.trim) return look.trim
    return noisy(look.tunic, x, y, seed + 11, 0.1)
  }
  if (part === 3 || part === 4) {
    if (y >= h - 4) return noisy(skin, x, y, seed + 12, 0.08)
    if (torn) return null
    return noisy(y === h - 5 && look.trim ? look.trim : look.tunic, x, y, seed + 13, 0.1)
  }
  if (part === 5 || part === 6) return y >= h - 2 ? [44, 34, 28] : noisy(shade(look.tunic, 0.55), x, y, seed + 14, 0.1)
  if (part === 7) return look.brim ? noisy(look.brim, x, y, seed + 15, 0.12) : null
  if (part === 8) {
    if (!look.crown) return null
    if (face !== 'top' && face !== 'bottom' && y === h - 1 && look.band) return look.band
    if (look.feather && face === 'left' && x >= 2 && x <= 3) return y % 2 ? [220, 60, 50] : [240, 236, 226]
    return noisy(look.crown, x, y, seed + 16, 0.1)
  }
  if (part === 9) {
    if (!look.apron || torn) return null
    if (look.stains && hash(x, y, seed + 17) > 0.86) return [170, 40, 40]
    return noisy(look.apron, x, y, seed + 18, 0.1)
  }
  return null
}

/** a raider's grey face (heavy brows) and dark clothes; items and a captain's banner after the body */
const raider = (coat: Rgb, legs: Rgb, item: 'bow' | 'axe'): Painter => (part, face, x, y, _w, h) => {
  const skin: Rgb = [140, 146, 150]
  if (part === 0) {
    if (face === 'top' || (face !== 'front' && y < 2) || (face === 'back' && y < 5)) return noisy([30, 30, 34], x, y, 951)
    if (face === 'front') {
      if (y === 3 && x >= 1 && x <= 6) return [34, 34, 38]
      if (y === 4 && (x === 2 || x === 5)) return [24, 70, 60]
      if (y === 4 && (x === 1 || x === 6)) return [210, 210, 206]
      if (y === 6 && x >= 2 && x <= 5) return [90, 96, 100]
    }
    return noisy(skin, x, y, 952, 0.1)
  }
  if (part === 1) return shade(skin, 0.88)
  if (part === 2) return y === 7 ? [60, 40, 26] : noisy(coat, x, y, 953, 0.12)
  if (part === 3 || part === 4) return y >= h - 3 ? noisy(skin, x, y, 954) : noisy(coat, x, y, 955, 0.12)
  if (part === 5 || part === 6) return y >= h - 2 ? [30, 26, 24] : noisy(legs, x, y, 956, 0.1)
  if (part === 7) return item === 'bow' ? (face === 'front' || face === 'back' ? (y === 0 || y === h - 1 ? [90, 60, 34] : [120, 82, 44]) : [220, 214, 200]) : noisy([110, 74, 42], x, y, 957)
  if (part === 8 && item === 'axe') return noisy([150, 154, 160], x, y, 958, 0.12)
  if (part === 8) {
    // the captain's banner: pale cloth, a dark diamond with a red bar
    const cx = Math.abs(x - 2.5)
    const cy = Math.abs(y - 6)
    if (cx + cy * 0.6 < 2.6) return y === 6 ? [190, 40, 40] : [36, 32, 40]
    return noisy([228, 226, 218], x, y, 959, 0.06)
  }
  return null
}

/** robed casters: a hexer (black and gold), a hag (purple, warty nose, tall black hat) */
const robed = (robe: Rgb, trim: Rgb, skin: Rgb, hag: boolean): Painter => (part, face, x, y, _w, h) => {
  if (part === 0) {
    if (face === 'top' || (face === 'back' && y < 6) || (face !== 'front' && y < 2)) return noisy(hag ? [60, 56, 50] : [24, 22, 26], x, y, 961)
    if (face === 'front') {
      if (y === 3 && x >= 1 && x <= 6 && !hag) return [30, 28, 30]
      if (y === 4 && (x === 2 || x === 5)) return hag ? [110, 150, 40] : [120, 40, 160]
      if (y === 4 && (x === 1 || x === 6)) return [220, 220, 210]
      if (y === 6 && x >= 2 && x <= 5) return shade(skin, 0.7)
    }
    return noisy(skin, x, y, 962, 0.1)
  }
  if (part === 1) return hag && face === 'top' && x === 1 && y === 1 ? [90, 110, 60] : noisy(shade(skin, 0.9), x, y, 963, 0.08)
  if (part === 2) {
    if (y === 9) return [50, 34, 26]
    if (y >= h - 2 || (face === 'front' && (x === 3 || x === 4) && y > 9 && !hag)) return trim
    return noisy(robe, x, y, 964, 0.1)
  }
  if (part === 3 || part === 4) return y >= h - 3 ? noisy(skin, x, y, 965) : noisy(y === h - 4 ? trim : robe, x, y, 966, 0.1)
  // the hag's hat
  if (part === 6 && face !== 'top' && face !== 'bottom' && y >= h - 1) return trim
  return noisy([32, 26, 36], x, y, 967, 0.1)
}

/** the tusker: dark hide with a mossy ridge, a pale snout, red eyes, ivory tusks, dark horn */
const tusker: Painter = (part, face, x, y, w, h) => {
  const hide: Rgb = [74, 66, 60]
  if (part === 0) {
    if (face === 'top' && x >= w / 2 - 2 && x <= w / 2 + 1) return noisy([70, 96, 54], x, y, 971, 0.2)
    return noisy(hide, x, y, 972, 0.16)
  }
  if (part === 1) {
    if (face === 'front') {
      if (y === 4 && (x === 2 || x === 3 || x === 8 || x === 9)) return [220, 50, 40]
      if (y >= 7) return y === 9 && (x === 4 || x === 7) ? [40, 30, 28] : noisy([120, 104, 92], x, y, 973)
    }
    return noisy(hide, x, y, 974, 0.16)
  }
  if (part === 2 || part === 3) return noisy([232, 222, 196], x, y, 975, 0.06)
  if (part === 4 || part === 5) return noisy([46, 40, 38], x, y, 976, 0.12)
  return y >= h - 2 ? [40, 34, 30] : noisy(shade(hide, 0.86), x, y, 977, 0.16)
}

/** a cart: dark riveted iron, black wheels; a wooden chest with a latch; an iron funnel (parts after the tub) */
const cart: Painter = (part, face, x, y, w, h) => {
  const iron: Rgb = [92, 94, 102]
  if (part <= 4) {
    if ((x === 1 || x === w - 2) && (y === 1 || y === h - 2)) return [150, 152, 160]
    if (part === 0 && face === 'top') return noisy([58, 58, 64], x, y, 1401)
    return noisy(y === 0 ? shade(iron, 1.25) : iron, x, y, 1402, 0.12)
  }
  if (part <= 8) return (x + y) % 3 === 0 ? [70, 70, 76] : [34, 32, 34]
  if (part === 9 && h === 12) {
    // the chest
    if (face === 'front' && x >= 5 && x <= 6 && y >= 4 && y <= 6) return [200, 200, 206]
    if (y === 4 && face !== 'top' && face !== 'bottom') return [60, 40, 22]
    return noisy([156, 112, 64], x, y, 1403, 0.14)
  }
  // the funnel
  if (part === 9 && face === 'top') return x <= 1 || y <= 1 || x >= w - 2 || y >= h - 2 ? noisy(iron, x, y, 1404) : [30, 30, 34]
  return noisy([70, 70, 78], x, y, 1405, 0.12)
}

/** a voidstalker: black, faintly violet, two glowing eyes */
const voidstalker: Painter = (part, face, x, y) => {
  if (part === 0 && face === 'front' && y === 4 && (x === 1 || x === 2 || x === 5 || x === 6)) return x === 1 || x === 6 ? [190, 120, 255] : [240, 200, 255]
  return noisy([20, 16, 28], x, y, 1601, 0.25)
}
/** the Void Wyrm: dark scales flecked with violet, pale eyes, wing membranes */
const wyrm: Painter = (part, face, x, y, w) => {
  if (part === 2 && face === 'front' && y === 2 && (x === 2 || x === w - 3)) return [230, 200, 255]
  if (part >= 6) return (x === 0 || y === 0 || x % 6 === 0) ? [30, 22, 40] : noisy([62, 40, 86], x, y, 1602, 0.2)
  if (face === 'top' && x % 3 === 1 && part === 0) return [110, 70, 150]
  return hash(x, y, 1603 + part) > 0.9 ? [120, 70, 170] : noisy([26, 20, 34], x, y, 1604, 0.2)
}
/** the Ashen Revenant: charred bone, ember eyes */
const revenant: Painter = (part, face, x, y, w) => {
  if (part <= 2 && face === 'front') {
    const ey = part === 0 ? 3 : 2
    if (y === ey && (x === 1 || x === 2 || x === w - 2 || x === w - 3)) return [255, 120, 40]
    if (y === ey + 3 && x > 1 && x < w - 2) return [20, 14, 12]
  }
  return noisy([52, 44, 40], x, y, 1605 + part, 0.25)
}

/** horse coats (sim/mobs.ts HORSE_COATS): body, mane and tail, lower legs; a pattern on some */
type Coat = { coat: Rgb; mane: Rgb; legs?: Rgb; pattern?: 'dapple' | 'stripe' | 'pinto' | 'blaze' }
const HORSE_COATS: Coat[] = [
  { coat: [150, 84, 44], mane: [104, 52, 28], pattern: 'blaze' }, // chestnut
  { coat: [118, 68, 38], mane: [34, 26, 22], legs: [38, 30, 26] }, // bay
  { coat: [42, 36, 34], mane: [22, 18, 18] }, // black
  { coat: [232, 228, 218], mane: [206, 200, 190] }, // white
  { coat: [156, 156, 154], mane: [72, 72, 74], legs: [96, 96, 98], pattern: 'dapple' }, // grey
  { coat: [214, 170, 96], mane: [242, 232, 204], pattern: 'blaze' }, // palomino
  { coat: [192, 162, 112], mane: [74, 56, 38], legs: [86, 66, 46], pattern: 'stripe' }, // dun
  { coat: [128, 78, 46], mane: [58, 40, 30], pattern: 'pinto' } // pinto
]
/** a horse in its coat; part 10 is the saddle (worn: the '33s' model) */
const horseOf = (c: Coat): Painter => (part, face, x, y, w, h) => {
  const white: Rgb = [236, 232, 224]
  const body = (seed: number): Rgb => {
    if (c.pattern === 'pinto' && hash(x >> 2, y >> 2, seed) > 0.55) return noisy(white, x, y, seed + 1, 0.06)
    if (c.pattern === 'dapple' && hash(x, y, seed) > 0.8) return noisy(shade(c.coat, 1.22), x, y, seed + 2, 0.06)
    return noisy(c.coat, x, y, seed + 3, 0.1)
  }
  if (part === 10) {
    // a leather seat, darker at its edges; an iron ring for the girth on each side
    const leather: Rgb = [112, 64, 34]
    if ((face === 'left' || face === 'right') && y === h - 1 && x === Math.floor(w / 2)) return [196, 196, 204]
    if (x === 0 || x === w - 1 || y === 0 || y === h - 1) return noisy(shade(leather, 0.7), x, y, 1701)
    return noisy(leather, x, y, 1702, 0.08)
  }
  if (part === 0) {
    if (c.pattern === 'stripe' && face === 'top' && Math.abs(x - (w - 1) / 2) < 1) return noisy(c.mane, x, y, 1703)
    return body(1704)
  }
  if (part === 1) {
    // the mane along the back of the neck and over its crest
    if (face === 'back' || (face === 'top' && y < 3)) return noisy(c.mane, x, y, 1705, 0.14)
    if ((face === 'left' || face === 'right') && (face === 'left' ? x >= w - 2 : x < 2)) return noisy(c.mane, x, y, 1706, 0.14)
    return body(1707)
  }
  if (part === 2) {
    if (face === 'front') {
      if (y === 1 && (x === 0 || x === w - 1)) return [20, 16, 14]
      if (y >= h - 2) return y === h - 1 && (x === 1 || x === w - 2) ? ([24, 18, 16] as Rgb) : noisy(shade(c.coat, 0.62), x, y, 1708)
      if (c.pattern === 'blaze' && x === Math.floor(w / 2)) return noisy(white, x, y, 1709, 0.05)
    }
    if (face === 'top' && c.pattern === 'blaze' && x === Math.floor(w / 2)) return noisy(white, x, y, 1710, 0.05)
    if (face === 'top' && y < 2) return noisy(c.mane, x, y, 1711)
    return body(1712)
  }
  if (part === 3 || part === 4) return noisy(shade(c.coat, 0.9), x, y, 1713)
  if (part === 9) return noisy(c.mane, x, y, 1714, 0.16)
  // legs: dark hooves; lower legs dark (bay, grey, dun) or one white sock on a blaze
  if (y >= h - 1) return [52, 42, 36]
  if (y >= h - 5 && c.legs) return noisy(c.legs, x, y, 1715)
  if (y >= h - 4 && c.pattern === 'blaze' && (part === 5 || part === 8)) return noisy(white, x, y, 1716, 0.05)
  return body(1717 + part)
}

/** cat coats (sim/mobs.ts CAT_COATS): fur, its stripes (tabby), a pale or dark pattern, eye colour */
type CatCoat = { fur: Rgb; stripe?: Rgb; pattern?: 'points' | 'calico' | 'tuxedo' | 'white'; eyes: Rgb }
const CAT_COATS: CatCoat[] = [
  { fur: [150, 144, 134], stripe: [78, 72, 66], eyes: [120, 196, 80] },
  { fur: [226, 146, 64], stripe: [178, 96, 36], eyes: [226, 190, 60] },
  { fur: [38, 36, 42], eyes: [236, 200, 40] },
  { fur: [238, 236, 230], eyes: [90, 160, 230] },
  { fur: [228, 214, 190], pattern: 'points', eyes: [80, 150, 236] },
  { fur: [240, 236, 228], pattern: 'calico', eyes: [200, 170, 60] },
  { fur: [34, 32, 36], pattern: 'tuxedo', eyes: [140, 210, 90] },
  { fur: [120, 128, 142], eyes: [226, 170, 60] }
]
/** a cat in its coat: parts 0 head, 1 nose, 2-3 ears, 4 body, 5-8 legs, 9 tail, 10 the collar (tamed) */
const catOf = (c: CatCoat): Painter => (part, face, x, y, w, h) => {
  const pale: Rgb = [244, 240, 234]
  const dark: Rgb = [84, 60, 48]
  const fur = (seed: number): Rgb => {
    if (c.pattern === 'calico') {
      const blob = hash(Math.floor(x / 2) + part * 7, Math.floor(y / 2), 1801)
      if (blob > 0.72) return noisy([214, 128, 52], x, y, seed)
      if (blob < 0.2) return noisy([46, 40, 40], x, y, seed)
    }
    if (c.stripe && (y % 4 === 0 || (y % 4 === 1 && hash(x, y + part * 16, 1802) < 0.35))) return noisy(c.stripe, x, y, seed, 0.08)
    return noisy(c.fur, x, y, seed, c.fur[0] < 60 ? 0.2 : 0.1)
  }
  if (part === 10) {
    if (face === 'front' && y === 1 && x === Math.floor(w / 2)) return [236, 196, 70]
    return noisy([60, 120, 210], x, y, 1803)
  }
  if (part === 0) {
    if (face === 'front') {
      if (y === 1 && (x === 1 || x === w - 2)) return c.eyes
      if (y === 1 && (x === 0 || x === w - 1) && c.pattern === 'points') return noisy(dark, x, y, 1804)
      if (c.pattern === 'points') return noisy(dark, x, y, 1805)
      if (c.pattern === 'tuxedo' && y >= 2) return noisy(pale, x, y, 1806, 0.05)
    }
    return fur(1807)
  }
  if (part === 1) {
    if (face === 'front' && y === 0 && x === 1) return [214, 130, 140]
    if (c.pattern === 'points') return noisy(dark, x, y, 1808)
    if (c.pattern === 'tuxedo' || c.pattern === 'calico') return noisy(pale, x, y, 1809, 0.05)
    return noisy(shade(c.fur, c.fur[0] < 60 ? 1.15 : 1.08), x, y, 1810)
  }
  if (part === 2 || part === 3) {
    if (face === 'front') return noisy([214, 150, 156], x, y, 1811)
    return c.pattern === 'points' ? noisy(dark, x, y, 1812) : fur(1813)
  }
  if (part >= 5 && part <= 8) {
    if (y >= h - 1 && (c.pattern === 'tuxedo' || c.pattern === 'calico')) return noisy(pale, x, y, 1814, 0.05)
    if (c.pattern === 'points' && y >= 2) return noisy(dark, x, y, 1815)
    return fur(1816 + part)
  }
  if (part === 9) {
    if (c.pattern === 'points') return noisy(dark, x, y, 1821)
    if (c.stripe && y % 3 === 0) return noisy(c.stripe, x, y, 1822, 0.08)
    if (c.pattern === 'tuxedo' && y >= h - 1) return noisy(pale, x, y, 1823, 0.05)
    return fur(1824)
  }
  // the body: a pale chest and belly on a tuxedo cat (its box's back face is the chest, bottom the belly)
  if (c.pattern === 'tuxedo' && (face === 'back' || (face === 'top' && y >= 1))) return noisy(pale, x, y, 1825, 0.05)
  return fur(1826)
}

/** painters that come in skin columns (townsfolk: one per profession) */
const VARIANT_PAINTERS: Record<string, (col: number) => Painter> = {
  19: col => townsfolk(LOOKS[col] ?? LOOKS[0]),
  20: col => townsfolk(LOOKS[col] ?? LOOKS[0], true),
  // sheep: one wool colour per cell (8 x 2: the atlas stays 512 wide)
  5: col => sheepOf(col === 0 ? SHEEP_WHITE : (COLOR_RGB[COLORS[col]] ?? SHEEP_WHITE)),
  // horses: one coat per cell (4 x 2)
  33: col => horseOf(HORSE_COATS[col] ?? HORSE_COATS[0]),
  // cats: one coat per cell (4 x 2)
  34: col => catOf(CAT_COATS[col] ?? CAT_COATS[0])
}

const PAINTERS: Record<string, Painter> = {
  0: zombie,
  1: skeleton,
  2: boomer,
  3: cow,
  4: pig,
  5: sheepOf(SHEEP_WHITE),
  6: chicken,
  7: deer,
  8: wolf,
  9: spider,
  10: gloop,
  11: gloop,
  12: mummy,
  13: frost,
  14: wisp,
  15: wailer,
  16: emberGloop,
  18: husk,
  21: raider([50, 54, 62], [44, 44, 52], 'bow'),
  22: raider([96, 44, 34], [52, 44, 40], 'axe'),
  23: robed([28, 26, 32], [206, 172, 64], [140, 146, 150], false),
  24: robed([84, 40, 96], [120, 70, 140], [176, 186, 146], true),
  25: tusker,
  26: townsfolk(PEDDLER),
  27: cart,
  30: voidstalker,
  31: wyrm,
  32: revenant
}

/** one canvas per material, the parts' faces painted into their UV rectangles (`variants` skins in `rows` rows) */
export const paintMobSkins = (key: string, parts: BoxPart[], sizes: [number, number][], variants = 1, rows = 1) => {
  if (variants > 1) {
    const perRow = variants / rows
    const out = sizes.map(([w, h]) => {
      const c = document.createElement('canvas')
      c.width = w
      c.height = h
      return c
    })
    for (let col = 0; col < variants; col++) {
      const one = paintOne(VARIANT_PAINTERS[key]?.(col), parts, sizes.map(([w, h]) => [w / perRow, h / rows] as [number, number]))
      one.forEach((c, i) => out[i].getContext('2d')!.drawImage(c, (col % perRow) * c.width, Math.floor(col / perRow) * c.height))
    }
    return out
  }
  return paintOne(PAINTERS[key], parts, sizes)
}

const paintOne = (painter: Painter | undefined, parts: BoxPart[], sizes: [number, number][]) => {
  const canvases = sizes.map(([w, h]) => {
    const c = document.createElement('canvas')
    c.width = w
    c.height = h
    return c
  })
  const images = canvases.map(c => c.getContext('2d')!.createImageData(c.width, c.height))
  parts.forEach((p, index) => {
    const mi = p.material ?? 0
    const img = images[mi]
    const [w, h, d] = p.size
    const [u, v] = p.uv
    const rects: [Face, number, number, number, number][] = [
      ['top', u + d, v, w, d],
      ['bottom', u + d + w, v, w, d],
      ['right', u, v + d, d, h],
      ['front', u + d, v + d, w, h],
      ['left', u + d + w, v + d, d, h],
      ['back', u + 2 * d + w, v + d, w, h]
    ]
    for (const [face, x0, y0, rw, rh] of rects)
      for (let y = 0; y < rh; y++)
        for (let x = 0; x < rw; x++) {
          const px = x0 + x
          const py = y0 + y
          if (px < 0 || py < 0 || px >= img.width || py >= img.height) continue
          const c = painter ? painter(index, face, x, y, rw, rh) : ([255, 0, 255] as Rgb)
          const i = (py * img.width + px) * 4
          if (!c) {
            img.data[i + 3] = 0
            continue
          }
          img.data[i] = c[0]
          img.data[i + 1] = c[1]
          img.data[i + 2] = c[2]
          img.data[i + 3] = 255
        }
  })
  canvases.forEach((c, i) => c.getContext('2d')!.putImageData(images[i], 0, 0))
  return canvases
}
