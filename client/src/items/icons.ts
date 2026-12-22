import { EFFECT_REGISTRY, ITEM_REGISTRY } from '../../../server/src/sim/content/index.ts'
/**
 * Original 16 x 16 item icons, all drawn in code (every tool, material, food,
 * the backpack and the HUD's hunger icon): shapes are filled per pixel, then
 * shaded like pixel art (highlight top-left, shadow bottom-right, dark
 * outline). Rendered once at startup into small data URLs (no image files).
 */

type Pal = { o: string; d: string; m: string; l: string }
type Shape = (x: number, y: number) => boolean
type Part = { shape: Shape; pal: Pal }

/** tool heads and materials, by the tool tier prefix */
const MATERIAL: Record<string, Pal> = {
  wooden: { o: '#2b1a0c', d: '#6b4a24', m: '#9c7040', l: '#c89a5e' },
  stone: { o: '#1e1e20', d: '#5c5c62', m: '#87878d', l: '#b4b4ba' },
  copper: { o: '#3d1c10', d: '#8a4528', m: '#c46a42', l: '#eca472' },
  iron: { o: '#26262a', d: '#9a9aa2', m: '#cfcfd6', l: '#f6f6fa' },
  ruby: { o: '#3a0612', d: '#8a1027', m: '#d0223f', l: '#ff7590' },
  diamond: { o: '#08343a', d: '#1f8f96', m: '#4fd6d6', l: '#c8fffb' },
  // content phase 4
  golden: { o: '#3a2804', d: '#a8780e', m: '#e8bf34', l: '#fff0a0' },
  bronze: { o: '#3a2208', d: '#8a5a1e', m: '#b8863a', l: '#e6bc6e' },
  leather: { o: '#2e1a0e', d: '#6b3f22', m: '#9a5f35', l: '#c4844f' },
  // players' asks (2026-12): skymond (white-blue), cinderinum (black with an orange fire)
  skymond: { o: '#1c3a64', d: '#6aa6e6', m: '#b4dcff', l: '#ffffff' },
  cinderinum: { o: '#040202', d: '#1a1110', m: '#3a2621', l: '#ff8a26' }
}
const GOLD: Pal = { o: '#3a2804', d: '#a8780e', m: '#e8bf34', l: '#fff0a0' }
const COAL: Pal = { o: '#08080a', d: '#1c1c20', m: '#34343a', l: '#5c5c66' }
const CHARCOAL: Pal = { o: '#120a04', d: '#2e2014', m: '#4a3424', l: '#70543a' }
const BONE: Pal = { o: '#3a3428', d: '#b8b09a', m: '#e2dbc4', l: '#ffffff' }
const POWDER: Pal = { o: '#1a1a1a', d: '#484848', m: '#6c6c6c', l: '#9a9a9a' }
const MEAL: Pal = { o: '#4a4a44', d: '#cfcfc6', m: '#ecece6', l: '#ffffff' }
const SEED: Pal = { o: '#1e2a0c', d: '#4f6a1e', m: '#7a9a32', l: '#a8c858' }
const STRAW: Pal = { o: '#3a2c08', d: '#a8862c', m: '#d8b44a', l: '#f6dc82' }
const APPLE: Pal = { o: '#3a0808', d: '#9a1818', m: '#d63030', l: '#ff7a6a' }
const LEAF: Pal = { o: '#0e2a0a', d: '#2e6a1e', m: '#4a9a2e', l: '#7ac454' }
const ROTTEN: Pal = { o: '#1e1a0c', d: '#5a5a26', m: '#7e7a38', l: '#a6a058' }
const RAW: Pal = { o: '#3a0a0a', d: '#9a2a2a', m: '#cc4444', l: '#f07a70' }
const RAW_PORK: Pal = { o: '#3a1414', d: '#c06a6a', m: '#e89090', l: '#ffc0b8' }
const COOKED: Pal = { o: '#2a1206', d: '#6e3816', m: '#9c5424', l: '#c88044' }
const COOKED_PORK: Pal = { o: '#2e1608', d: '#9a6030', m: '#c88848', l: '#eab070' }
const FAT: Pal = { o: '#3a3028', d: '#d8ccbc', m: '#f0e6d8', l: '#ffffff' }
const BREAD: Pal = { o: '#2e1a06', d: '#9a6424', m: '#c88a3c', l: '#ecb664' }
// content phase 2
const TIN: Pal = { o: '#2a2e34', d: '#8a929e', m: '#b8c0cc', l: '#eef2f8' }
const AZURITE: Pal = { o: '#0a1644', d: '#1c3c9e', m: '#3a6ad8', l: '#9cc0ff' }
const SULFUR: Pal = { o: '#3a3006', d: '#b0941a', m: '#e2c832', l: '#fff4a0' }
const GLIMMER: Pal = { o: '#0e3c42', d: '#44b4bc', m: '#8ae8ec', l: '#f0ffff' }
const JADE: Pal = { o: '#0a2e18', d: '#227a46', m: '#3caa68', l: '#a6eac0' }
const FLINT: Pal = { o: '#101012', d: '#34343a', m: '#55555e', l: '#8a8a96' }
const CLAY: Pal = { o: '#3a3e48', d: '#8a90a0', m: '#a8aebe', l: '#d4d8e4' }
const CARROT: Pal = { o: '#4a1e04', d: '#c05a10', m: '#ec8424', l: '#ffb866' }
const POTATO: Pal = { o: '#3a2a12', d: '#a88450', m: '#cca46a', l: '#ecd09a' }
const BAKED: Pal = { o: '#3a200a', d: '#9a5c22', m: '#c8843a', l: '#f0c070' }
const BEET: Pal = { o: '#2a0410', d: '#7a1028', m: '#a81c3c', l: '#e05a78' }
const MELON: Pal = { o: '#3a0a0a', d: '#c0303a', m: '#e84a50', l: '#ff8a8a' }
const RIND: Pal = { o: '#102a08', d: '#3a7a1e', m: '#5aa22e', l: '#9ad65a' }
const PALE_SEED: Pal = { o: '#4a3e22', d: '#cfc08a', m: '#e8dcae', l: '#fffbe6' }
const DARK_SEED: Pal = { o: '#0a0a0a', d: '#202020', m: '#3a3a36', l: '#6a6a60' }
const BEET_SEED: Pal = { o: '#2a0a10', d: '#6a2a30', m: '#8a4048', l: '#b8707a' }
const BERRY: Pal = { o: '#0a1036', d: '#2a3c96', m: '#4058c4', l: '#9cb0ff' }
const COCONUT: Pal = { o: '#1e1006', d: '#5a3818', m: '#7e5226', l: '#a87840' }
// content phase 3: dyes (by colour) and a fired brick
const DYE_RGB: Record<string, string> = {
  white: '#ecedec', light_gray: '#9c9e98', gray: '#484c50', black: '#1e1e22', brown: '#724828', red: '#a02824',
  orange: '#e87016', yellow: '#f6c428', lime: '#70b81a', green: '#546c1c', cyan: '#168a92', light_blue: '#3aaeda',
  blue: '#343a9e', purple: '#7a2aac', magenta: '#be44b4', pink: '#ec8caa'
}
const shadeHex = (hex: string, f: number) => {
  const n = parseInt(hex.slice(1), 16)
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v => Math.max(0, Math.min(255, Math.round(v * f))))
  return '#' + c.map(v => v.toString(16).padStart(2, '0')).join('')
}
const dyePal = (hex: string): Pal => ({ o: shadeHex(hex, 0.35), d: shadeHex(hex, 0.72), m: hex, l: shadeHex(hex, 1.3) })
const BRICK: Pal = { o: '#3a140c', d: '#8a3a28', m: '#b0503a', l: '#d27a5e' }
const HANDLE: Pal = { o: '#2b1a0c', d: '#5a3a1c', m: '#7d5530', l: '#a6743f' }
const LEATHER: Pal = { o: '#2e1a0e', d: '#6b3f22', m: '#9a5f35', l: '#c4844f' }
const LEATHER_DARK: Pal = { o: '#24130a', d: '#4f2c16', m: '#6e401f', l: '#8d552a' }
const PATINA: Pal = { o: '#3d1c10', d: '#2f7a62', m: '#48a084', l: '#74c8a8' }
// content phase 4
const PLANK: Pal = { o: '#2b1a0c', d: '#7a5530', m: '#a87a48', l: '#d0a468' }
const STRING: Pal = { o: '#5a5a5a', d: '#cfcfcf', m: '#e8e8e8', l: '#ffffff' }
const FEATHER: Pal = { o: '#4a4a46', d: '#d8d8d2', m: '#f0f0ea', l: '#ffffff' }
const SUGAR: Pal = { o: '#5a5a62', d: '#d6d6e0', m: '#f2f2f8', l: '#ffffff' }
const STEW: Pal = { o: '#2e1a0c', d: '#8a5a32', m: '#b07848', l: '#d8a874' }
const SOUP: Pal = { o: '#2a0410', d: '#8a1630', m: '#b82444', l: '#e8607a' }
const VEG: Pal = { o: '#3a1a04', d: '#b0601c', m: '#d8862e', l: '#f6b862' }
const PUMPKIN: Pal = { o: '#3a1c04', d: '#b8641a', m: '#e08a28', l: '#ffbe5e' }
const PAPER: Pal = { o: '#4a3a3a', d: '#c8a0a8', m: '#e8c4cc', l: '#fff0f2' }
const MUSH: Pal = { o: '#3a1a0a', d: '#a85a3a', m: '#d07a52', l: '#f0a888' }

// ------------------------------------------------------------ shapes (pixel centres, y down)

const seg = (ax: number, ay: number, bx: number, by: number, r: number): Shape => (x, y) => {
  const vx = bx - ax
  const vy = by - ay
  const t = Math.max(0, Math.min(1, ((x - ax) * vx + (y - ay) * vy) / (vx * vx + vy * vy)))
  const dx = x - (ax + vx * t)
  const dy = y - (ay + vy * t)
  return dx * dx + dy * dy <= r * r
}
const circle = (cx: number, cy: number, r: number): Shape => (x, y) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r
const poly = (pts: [number, number][]): Shape => (x, y) => {
  let inside = false
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i]
    const [xj, yj] = pts[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}
/** arc band around (cx, cy) between radii, angles in degrees (0 = right, 90 = up), thinner at the ends */
const arc = (cx: number, cy: number, r1: number, r2: number, a0: number, a1: number): Shape => (x, y) => {
  const dx = x - cx
  const dy = cy - y
  const a = (Math.atan2(dy, dx) * 180) / Math.PI
  if (a < a0 || a > a1) return false
  const mid = (a0 + a1) / 2
  const taper = (Math.abs(a - mid) / ((a1 - a0) / 2)) * 0.7
  const r = Math.hypot(dx, dy)
  return r >= r1 + taper * 0.4 && r <= r2 - taper * 0.4
}
const any = (...s: Shape[]): Shape => (x, y) => s.some(f => f(x, y))

// ------------------------------------------------------------ rasterizer

/** '#rrggbb' -> [r, g, b], parsed once per colour */
const RGB = new Map<string, [number, number, number]>()
const rgb = (c: string) => {
  let v = RGB.get(c)
  if (!v) RGB.set(c, (v = [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)]))
  return v
}
/** one small software canvas shared by every icon (a new canvas + context per icon is slow) */
let sheet: { g: CanvasRenderingContext2D; img: ImageData; canvas: HTMLCanvasElement } | null = null

/** an icon's data URL, painted the first time it is asked for (boot paints none) */
export type LazyIcon = () => string

const render = (parts: Part[]): LazyIcon => {
  let url: string | null = null
  return () => (url ??= paint(parts))
}

const paint = (parts: Part[]) => {
  if (!sheet) {
    const canvas = document.createElement('canvas')
    canvas.width = 16
    canvas.height = 16
    const g = canvas.getContext('2d', { willReadFrequently: true })!
    sheet = { g, img: g.createImageData(16, 16), canvas }
  }
  const { g, img, canvas } = sheet
  img.data.fill(0)
  // the topmost part covering each pixel (-1 = empty)
  const owner = new Int8Array(16 * 16).fill(-1)
  for (let y = 0; y < 16; y++)
    for (let x = 0; x < 16; x++)
      for (let k = parts.length - 1; k >= 0; k--)
        if (parts[k].shape(x + 0.5, y + 0.5)) {
          owner[y * 16 + x] = k
          break
        }
  const at = (x: number, y: number) => (x < 0 || y < 0 || x > 15 || y > 15 ? -1 : owner[y * 16 + x])
  for (let y = 0; y < 16; y++)
    for (let x = 0; x < 16; x++) {
      const k = at(x, y)
      let color: string | null = null
      if (k < 0) {
        const n = [at(x - 1, y), at(x + 1, y), at(x, y - 1), at(x, y + 1)].find(v => v >= 0)
        if (n !== undefined) color = parts[n].pal.o
      } else {
        const p = parts[k].pal
        if (at(x, y - 1) !== k || at(x - 1, y) !== k) color = p.l
        else if (at(x, y + 1) !== k || at(x + 1, y) !== k) color = p.d
        else color = p.m
      }
      if (!color) continue
      const [r, gr, b] = rgb(color)
      const i = (y * 16 + x) * 4
      img.data[i] = r
      img.data[i + 1] = gr
      img.data[i + 2] = b
      img.data[i + 3] = 255
    }
  g.putImageData(img, 0, 0)
  return canvas.toDataURL()
}

// ------------------------------------------------------------ icons

const handle = (tx: number, ty: number): Part => ({ shape: seg(2.5, 13.5, tx, ty, 0.8), pal: HANDLE })

const tools = (mat: string) => {
  const p = MATERIAL[mat]
  return {
    [`${mat}_pickaxe`]: render([handle(10, 6), { shape: arc(1.5, 14.5, 11.2, 12.9, 14, 76), pal: p }]),
    [`${mat}_axe`]: render([
      { shape: poly([[8.5, 3], [11, 1.5], [14, 3.5], [14.5, 7], [12.5, 8.5], [10, 6.5]]), pal: p },
      handle(11.5, 4.5)
    ]),
    [`${mat}_shovel`]: render([handle(9.5, 6.5), { shape: any(circle(11.6, 4.4, 2.9), seg(9.5, 6.5, 11.5, 4.5, 0.9)), pal: p }]),
    [`${mat}_sword`]: render([
      { shape: any(seg(5.5, 10.5, 13, 3, 1.0), seg(12, 4, 13.9, 2.1, 0.6)), pal: p },
      { shape: seg(3.5, 8.5, 7.5, 12.5, 0.8), pal: HANDLE },
      { shape: seg(2, 14, 4.6, 11.4, 0.7), pal: HANDLE }
    ]),
    [`${mat}_hoe`]: render([handle(10.5, 5.5), { shape: any(seg(7.5, 3.5, 13, 3.5, 1.0), seg(12.5, 3.5, 12.5, 5.6, 0.9)), pal: p }])
  }
}

/** an ingot (copper's shape) in another metal */
const ingot = (p: Pal) =>
  render([
    { shape: poly([[1.5, 9.5], [5.5, 5.5], [14.5, 5.5], [14.5, 8.5], [10.5, 12.5], [1.5, 12.5]]), pal: p },
    { shape: poly([[3, 9.5], [6, 6.5], [13.5, 6.5], [10.5, 9.5]]), pal: { ...p, d: p.l, m: p.l, l: '#ffffff' } }
  ])
/** a small heap (gunpowder, bone meal) */
const heap = (p: Pal, seed: number) =>
  render([
    { shape: poly([[1.5, 13.5], [4, 9.5], [7, 7.5], [10, 8.5], [12.5, 10.5], [14.5, 13.5]]), pal: p },
    { shape: any(circle(6 + (seed % 3), 10.5, 0.7), circle(10 - (seed % 2), 11.5, 0.7), circle(8, 9, 0.6)), pal: { ...p, m: p.l, d: p.l } }
  ])
/** a lump (coal, charcoal) */
const lump = (p: Pal, flip: boolean) =>
  render([{ shape: any(circle(flip ? 9 : 7, 9.5, 3.6), circle(flip ? 6.5 : 10, 7, 3), circle(flip ? 7 : 9.5, 11.5, 2.6)), pal: p }])
/** a cut of meat with a bone end */
const chop = (meat: Pal, withFat: boolean) =>
  render([
    { shape: any(circle(12, 4, 1.4), circle(13.5, 3.2, 1.1)), pal: BONE },
    { shape: seg(11.5, 4.5, 9, 7, 0.9), pal: BONE },
    { shape: poly([[2, 9], [5, 5.5], [9.5, 5.5], [11.5, 8], [10, 12.5], [5, 14], [2, 12.5]]), pal: meat },
    ...(withFat ? [{ shape: seg(3.5, 11.5, 9, 9, 0.7), pal: FAT }] : [])
  ])
/** a steak (no bone) */
const steak = (meat: Pal) =>
  render([
    { shape: poly([[2, 8], [5, 3.5], [11, 3], [14, 6.5], [13, 11.5], [8, 14], [3, 12.5]]), pal: meat },
    { shape: seg(4.5, 9.5, 11, 6.5, 0.6), pal: FAT }
  ])

/** a helmet, chestplate, leggings and boots in one material (with a trim in its light colour) */
const armor = (prefix: string, p: Pal) => {
  const trim: Pal = { ...p, d: p.l, m: p.l, l: '#ffffff' }
  return {
    [`${prefix}_helmet`]: render([
      { shape: poly([[2.5, 11], [2.5, 6], [5, 3], [11, 3], [13.5, 6], [13.5, 11], [11, 11], [11, 7.5], [5, 7.5], [5, 11]]), pal: p },
      { shape: seg(4.5, 5, 11.5, 5, 0.45), pal: trim }
    ]),
    [`${prefix}_chestplate`]: render([
      { shape: poly([[1.5, 3], [6, 3], [8, 5], [10, 3], [14.5, 3], [14.5, 8], [12, 8], [12, 14.5], [4, 14.5], [4, 8], [1.5, 8]]), pal: p },
      { shape: any(seg(5.5, 10, 10.5, 10, 0.45), seg(8, 6.5, 8, 13.5, 0.4)), pal: trim }
    ]),
    [`${prefix}_leggings`]: render([
      { shape: poly([[3, 2], [13, 2], [13, 14.5], [9.5, 14.5], [8, 6.5], [6.5, 14.5], [3, 14.5]]), pal: p },
      { shape: seg(3.8, 3.5, 12.2, 3.5, 0.5), pal: trim }
    ]),
    [`${prefix}_boots`]: render([
      { shape: any(poly([[1.5, 7], [6, 7], [6, 11], [7.5, 12], [7.5, 14.5], [1.5, 14.5]]), poly([[8.5, 7], [13, 7], [13, 11], [14.5, 12], [14.5, 14.5], [8.5, 14.5]])), pal: p },
      { shape: any(seg(2.2, 8.2, 5.4, 8.2, 0.45), seg(9.2, 8.2, 12.4, 8.2, 0.45)), pal: trim }
    ])
  }
}

/** a wooden bowl, optionally full of something (a stew / soup, with bits in it) */
const bowl = (fill?: Pal, bits?: [Pal, [number, number][]]) =>
  render([
    { shape: poly([[1.5, 8], [14.5, 8], [13, 11.5], [10.5, 13.5], [5.5, 13.5], [3, 11.5]]), pal: PLANK },
    ...(fill ? [{ shape: poly([[2.5, 8.2], [4.5, 6.2], [11.5, 6.2], [13.5, 8.2]]), pal: fill }] : [{ shape: seg(3, 8.6, 13, 8.6, 0.6), pal: HANDLE }]),
    ...(bits ? [{ shape: any(...bits[1].map(([x, y]) => circle(x, y, 0.75))), pal: bits[0] }] : [])
  ])

const drawIcons = (): Record<string, LazyIcon> => {
  const copper = MATERIAL.copper
  const ruby = MATERIAL.ruby
  return {
    ...tools('wooden'),
    ...tools('stone'),
    ...tools('copper'),
    ...tools('iron'),
    ...tools('ruby'),
    ...tools('diamond'),
    // content phase 4: tools, armour, the bow and shield, more food
    ...tools('golden'),
    ...tools('bronze'),
    ...armor('leather', MATERIAL.leather),
    ...armor('copper', MATERIAL.copper),
    ...armor('golden', GOLD),
    ...armor('bronze', MATERIAL.bronze),
    ...armor('iron', MATERIAL.iron),
    ...armor('ruby', MATERIAL.ruby),
    ...armor('diamond', MATERIAL.diamond),
    ...tools('skymond'),
    ...tools('cinderinum'),
    ...armor('skymond', MATERIAL.skymond),
    ...armor('cinderinum', MATERIAL.cinderinum),
    // the realms' gems: skymond (a pale cut stone with a white heart), cinderinum (a black stone with fire in its facets)
    skymond: render([
      { shape: poly([[8, 1.5], [13.5, 5.5], [12, 12.5], [8, 14.5], [4, 12.5], [2.5, 5.5]]), pal: MATERIAL.skymond },
      { shape: poly([[8, 3], [11, 5.8], [8, 8.5], [5, 5.8]]), pal: { o: '#ffffff', d: '#ffffff', m: '#ffffff', l: '#ffffff' } }
    ]),
    cinderinum: render([
      { shape: poly([[5, 2], [11, 2], [14.5, 7], [11, 14], [5, 14], [1.5, 7]]), pal: { o: '#040202', d: '#1a100e', m: '#2e1c18', l: '#4a2c22' } },
      { shape: any(seg(5, 7, 8, 10, 0.7), seg(8, 10, 11, 5, 0.7), seg(6, 4, 9, 4, 0.5)), pal: { o: '#7a2808', d: '#e0601a', m: '#ff9a30', l: '#ffd890' } }
    ]),
    bronze_ingot: ingot(MATERIAL.bronze),
    // a bent wooden limb with a leather grip, the string straight across
    bow: render([
      { shape: seg(13.6, 2.4, 2.4, 13.6, 0.35), pal: STRING },
      { shape: arc(14, 14, 9.6, 11.4, 90, 180), pal: HANDLE },
      { shape: seg(5.2, 6.6, 6.6, 5.2, 1.0), pal: LEATHER }
    ]),
    arrow: render([
      { shape: seg(3.5, 12.5, 12, 4, 0.55), pal: HANDLE },
      { shape: poly([[10.5, 3.5], [14.5, 1.5], [12.5, 5.5]]), pal: FLINT },
      { shape: any(poly([[1.5, 11], [4.5, 10.5], [5.5, 11.5], [3, 13]]), poly([[5, 14.5], [5.5, 11.5], [4.5, 10.5], [3, 13]])), pal: FEATHER }
    ]),
    // a heater shield: planks inside an iron rim, a boss in the middle
    shield: render([
      { shape: poly([[2.5, 1.5], [13.5, 1.5], [13.5, 9], [8, 15], [2.5, 9]]), pal: MATERIAL.iron },
      { shape: poly([[3.8, 2.8], [12.2, 2.8], [12.2, 8.6], [8, 13.3], [3.8, 8.6]]), pal: PLANK },
      { shape: seg(8, 3, 8, 13, 0.35), pal: HANDLE },
      { shape: circle(8, 7, 1.5), pal: MATERIAL.iron }
    ]),
    bowl: bowl(),
    sugar: render([
      { shape: poly([[1.5, 13.5], [4, 9.5], [7, 7.5], [10, 8.5], [12.5, 10.5], [14.5, 13.5]]), pal: SUGAR },
      { shape: any(circle(5, 4.5, 0.6), circle(11.5, 5.5, 0.6), circle(8.5, 3, 0.5)), pal: { ...SUGAR, d: '#ffffff', m: '#ffffff' } }
    ]),
    mushroom_stew: bowl(STEW, [MUSH, [[5.5, 7.2], [9, 6.8], [11, 7.6]]]),
    beetroot_soup: bowl(SOUP, [{ ...SOUP, d: SOUP.l, m: SOUP.l }, [[6, 7.2], [10, 7]]]),
    vegetable_stew: bowl(VEG, [LEAF, [[5, 7.3], [8.5, 6.8], [11.5, 7.4]]]),
    fruit_salad: render([
      { shape: poly([[1.5, 9], [14.5, 9], [13, 12], [10.5, 14], [5.5, 14], [3, 12]]), pal: PLANK },
      { shape: any(circle(5, 7.5, 2), circle(8.5, 6.5, 2.2)), pal: APPLE },
      { shape: circle(11.5, 7.5, 1.9), pal: BERRY },
      { shape: poly([[6.5, 9], [9, 5.5], [11, 9]]), pal: MELON }
    ]),
    // a whole pie: a golden crust round an orange filling
    pumpkin_pie: render([
      { shape: poly([[1.5, 9], [14.5, 9], [13.5, 12.5], [2.5, 12.5]]), pal: BREAD },
      { shape: poly([[2, 9], [4.5, 6], [11.5, 6], [14, 9]]), pal: PUMPKIN },
      { shape: any(circle(6, 7.6, 0.5), circle(10, 7.6, 0.5)), pal: { ...PUMPKIN, m: PUMPKIN.l, d: PUMPKIN.l } }
    ]),
    blueberry_muffin: render([
      { shape: poly([[4, 9], [12, 9], [11, 14.5], [5, 14.5]]), pal: PAPER },
      { shape: any(circle(8, 7, 4.6), poly([[3.5, 7], [12.5, 7], [12.5, 9.5], [3.5, 9.5]])), pal: BREAD },
      { shape: any(circle(6, 5.5, 0.9), circle(9.5, 4.5, 0.9), circle(10.5, 7.5, 0.9), circle(6.5, 8.5, 0.8)), pal: BERRY }
    ]),
    // content phase 5: nuggets, paper, a book, buckets
    iron_nugget: render([{ shape: any(circle(6.5, 9.5, 2.4), circle(9.5, 8, 2.2), circle(8.5, 11, 1.8)), pal: MATERIAL.iron }]),
    gold_nugget: render([{ shape: any(circle(6.5, 9.5, 2.4), circle(9.5, 8, 2.2), circle(8.5, 11, 1.8)), pal: GOLD }]),
    paper: render([
      { shape: poly([[3, 3.5], [12.5, 2.5], [13, 12.5], [3.5, 13.5]]), pal: { o: '#5a5650', d: '#d8d2c4', m: '#f0ece0', l: '#ffffff' } },
      { shape: any(seg(5, 6, 11, 5.4, 0.35), seg(5.2, 8.5, 11.2, 7.9, 0.35), seg(5.4, 11, 9, 10.6, 0.35)), pal: { o: '#9a968c', d: '#bdb8ac', m: '#bdb8ac', l: '#bdb8ac' } }
    ]),
    book: render([
      { shape: poly([[3, 3], [12, 2], [13, 13], [4, 14]]), pal: LEATHER },
      { shape: poly([[12, 2.6], [13.6, 3.4], [14.5, 13.6], [13, 13]]), pal: { o: '#5a5650', d: '#d8d2c4', m: '#f0ece0', l: '#ffffff' } },
      { shape: seg(6, 5.5, 10.5, 5, 0.6), pal: GOLD }
    ]),
    // content phase 9: potions, brewing ingredients, the Cinderlands' finds
    ...potionIcons(),
    glass_bottle: bottle(null),
    water_bottle: bottle('#3c6ee0'),
    murky_draught: bottle('#6a4a6a'),
    milk_bucket: render([
      { shape: poly([[2.5, 4.5], [13.5, 4.5], [11.5, 14], [4.5, 14]]), pal: MATERIAL.iron },
      { shape: poly([[3.5, 4.8], [12.5, 4.8], [12, 6.8], [4, 6.8]]), pal: { o: '#9a9a9a', d: '#e4e4e4', m: '#f6f6f6', l: '#ffffff' } },
      { shape: arc(8, 5, 4.6, 5.6, 20, 160), pal: MATERIAL.iron }
    ]),
    wisp_rod: render([{ shape: seg(4, 13, 12, 3, 1.1), pal: { o: '#4a1a04', d: '#d06010', m: '#ffa030', l: '#fff0a0' } }]),
    wisp_powder: render([{ shape: any(circle(6, 10, 2), circle(10, 10.5, 2.2), circle(8, 7, 2), circle(5, 12.5, 1.4), circle(11.5, 12.5, 1.4)), pal: { o: '#5a2008', d: '#e07018', m: '#ffaa40', l: '#fff4b0' } }]),
    wail_tear: render([{ shape: any(circle(8, 10, 3.6), poly([[8, 2.5], [10.8, 8.5], [5.2, 8.5]])), pal: { o: '#506070', d: '#b8d0e4', m: '#e4f2fc', l: '#ffffff' } }]),
    ember_gel: render([
      { shape: any(circle(8, 9, 4.8), circle(5, 11, 2.6)), pal: { o: '#2a1008', d: '#5a2814', m: '#7a3a1c', l: '#a85a2c' } },
      { shape: any(seg(5, 8, 10, 10, 0.6), seg(8, 6, 11, 8, 0.5)), pal: { o: '#a04010', d: '#ff8a20', m: '#ffb040', l: '#ffe090' } }
    ]),
    glowcap_dust: render([{ shape: any(circle(5, 10, 1.5), circle(8.5, 7, 1.7), circle(11, 11, 1.6), circle(7.5, 12.5, 1.3), circle(11.5, 5, 1.1)), pal: { o: '#7a5010', d: '#e0b040', m: '#ffe080', l: '#fffce0' } }]),
    sunquartz: render([
      { shape: poly([[8, 2], [12, 6], [11, 13], [5, 13], [4, 6]]), pal: { o: '#7a5a20', d: '#d8b878', m: '#f4e0b0', l: '#fffcf0' } },
      { shape: poly([[8, 3.5], [10, 6], [8, 8], [6, 6]]), pal: { o: '#fffcf0', d: '#fffcf0', m: '#ffffff', l: '#ffffff' } }
    ]),
    firethorn: render([
      { shape: any(seg(5, 14, 9, 4, 1), seg(8, 9, 12, 6, 0.7), seg(7, 11, 4, 8, 0.6)), pal: { o: '#3a0a08', d: '#8a1e18', m: '#c0302a', l: '#ff6a4a' } },
      { shape: any(circle(9, 4, 1.3), circle(12, 6, 1)), pal: { o: '#a04010', d: '#ff8a20', m: '#ffb040', l: '#ffe090' } }
    ]),
    cinder_brick: render([{ shape: poly([[2, 6], [13, 4], [14, 10], [3, 12]]), pal: { o: '#200a0c', d: '#5a1c20', m: '#7a2a2e', l: '#a44448' } }]),
    soured_eye: render([
      { shape: circle(8, 8.5, 5), pal: { o: '#2a0a10', d: '#6a1a24', m: '#8a2a34', l: '#b04a50' } },
      { shape: circle(8, 8.5, 2.2), pal: { o: '#20300a', d: '#4a7020', m: '#6a9a30', l: '#a0d050' } }
    ]),
    gilded_melon: render([
      { shape: poly([[2, 11], [14, 11], [13, 13], [3, 13]]), pal: GOLD },
      { shape: poly([[2.5, 11], [8, 3], [13.5, 11]]), pal: { o: '#7a1a1a', d: '#e04848', m: '#ff6a6a', l: '#ffd090' } }
    ]),
    gilded_carrot: render([
      { shape: any(seg(3.5, 13, 11, 5.5, 1.4), seg(5, 11.5, 10.5, 6, 1.9)), pal: GOLD },
      { shape: any(seg(11, 5, 13.5, 1.5, 0.6), seg(11.5, 5.5, 14.5, 4, 0.6)), pal: GOLD }
    ]),
    gilded_apple: render([
      { shape: any(circle(6.5, 9.5, 4), circle(9.5, 9.5, 4)), pal: GOLD },
      { shape: seg(8, 5.5, 9, 2.5, 0.5), pal: { o: '#2a1a0a', d: '#5a3a1a', m: '#7a4e2a', l: '#9a6638' } }
    ]),
    alembic_charge: bottle('#ffaa40'),
    alembic_timer: bottle('#c8a8ff'),
    // content phase 8: an enchanted book (violet cover, a glowing azure rune)
    enchanted_book: render([
      { shape: poly([[3, 3], [12, 2], [13, 13], [4, 14]]), pal: { o: '#1a0c36', d: '#43247e', m: '#6a3ec0', l: '#a07af2' } },
      { shape: poly([[12, 2.6], [13.6, 3.4], [14.5, 13.6], [13, 13]]), pal: { o: '#5a5650', d: '#d8d2c4', m: '#f0ece0', l: '#ffffff' } },
      { shape: seg(6, 5.5, 10.5, 5, 0.6), pal: GOLD },
      { shape: circle(8.4, 9.3, 2.2), pal: { o: '#0e2a5a', d: '#2a6ac8', m: '#48a0f0', l: '#c8f0ff' } }
    ]),
    bucket: render([
      { shape: poly([[2.5, 4.5], [13.5, 4.5], [11.5, 14], [4.5, 14]]), pal: MATERIAL.iron },
      { shape: poly([[3.5, 4.8], [12.5, 4.8], [12, 6.8], [4, 6.8]]), pal: { o: '#26262a', d: '#5a5a62', m: '#6e6e76', l: '#8a8a92' } },
      { shape: arc(8, 5, 4.6, 5.6, 20, 160), pal: MATERIAL.iron }
    ]),
    water_bucket: render([
      { shape: poly([[2.5, 4.5], [13.5, 4.5], [11.5, 14], [4.5, 14]]), pal: MATERIAL.iron },
      { shape: poly([[3.5, 4.8], [12.5, 4.8], [12, 6.8], [4, 6.8]]), pal: { o: '#0a2a6a', d: '#2a5ad0', m: '#3a72e8', l: '#8ab8ff' } },
      { shape: arc(8, 5, 4.6, 5.6, 20, 160), pal: MATERIAL.iron }
    ]),
    lava_bucket: render([
      { shape: poly([[2.5, 4.5], [13.5, 4.5], [11.5, 14], [4.5, 14]]), pal: MATERIAL.iron },
      { shape: poly([[3.5, 4.8], [12.5, 4.8], [12, 6.8], [4, 6.8]]), pal: { o: '#5a1404', d: '#d04a10', m: '#f07a1a', l: '#ffd060' } },
      { shape: arc(8, 5, 4.6, 5.6, 20, 160), pal: MATERIAL.iron }
    ]),
    // content phase 6: what creatures give
    feather: render([
      { shape: any(seg(3.5, 13, 11.5, 3, 0.9), poly([[5, 11], [9, 3], [13, 2], [12, 6], [7, 12]])), pal: FEATHER },
      { shape: seg(3, 13.5, 12, 2.5, 0.35), pal: { o: '#7a7a74', d: '#9a9a94', m: '#9a9a94', l: '#b4b4ae' } }
    ]),
    raw_chicken: render([
      { shape: any(circle(9, 7, 4.3), circle(7, 10, 3.6)), pal: RAW_PORK },
      { shape: any(seg(4.5, 11.5, 2.5, 13.5, 0.8), circle(2.2, 13.8, 1.1)), pal: BONE }
    ]),
    cooked_chicken: render([
      { shape: any(circle(9, 7, 4.3), circle(7, 10, 3.6)), pal: COOKED_PORK },
      { shape: any(seg(4.5, 11.5, 2.5, 13.5, 0.8), circle(2.2, 13.8, 1.1)), pal: BONE }
    ]),
    venison: steak({ o: '#3a0a10', d: '#8a2430', m: '#b83a44', l: '#e0707a' }),
    cooked_venison: steak({ o: '#22100a', d: '#5a2e18', m: '#80442a', l: '#a86a44' }),
    string: render([{ shape: any(seg(3, 12, 6, 6, 0.5), seg(6, 6, 10, 10, 0.5), seg(10, 10, 13, 4, 0.5)), pal: STRING }]),
    spider_eye: render([
      { shape: circle(8, 8.5, 4.6), pal: { o: '#3a0608', d: '#8a1418', m: '#c42028', l: '#ff6a6a' } },
      { shape: any(circle(6.5, 7, 1), circle(9.8, 9.5, 0.8)), pal: { o: '#1a0204', d: '#2a0406', m: '#2a0406', l: '#2a0406' } }
    ]),
    // content phase 12: the Drift, bosses, archaeology, trims
    void_pearl: render([{ shape: circle(8, 8, 5), pal: { o: '#100820', d: '#3a1a6a', m: '#6a3aaa', l: '#c8a8ff' } }, { shape: circle(6.5, 6.5, 1.2), pal: { o: '#ffffff', d: '#ffffff', m: '#ffffff', l: '#ffffff' } }]),
    starfruit: render([{ shape: poly([[8, 1.5], [10, 6], [14.5, 6.5], [11, 9.5], [12, 14], [8, 11.5], [4, 14], [5, 9.5], [1.5, 6.5], [6, 6]]), pal: { o: '#2a1040', d: '#8a4ac0', m: '#c88aff', l: '#fff0ff' } }]),
    glider_wings: render([
      { shape: any(poly([[8, 3], [2, 6], [1.5, 13], [5, 11], [8, 12]]), poly([[8, 3], [14, 6], [14.5, 13], [11, 11], [8, 12]])), pal: { o: '#1a1428', d: '#5a4a7a', m: '#8a78b0', l: '#c8b8ea' } },
      { shape: seg(8, 3, 8, 12, 0.5), pal: { o: '#2a2030', d: '#3a3040', m: '#4a4050', l: '#5a5060' } }
    ]),
    revenant_star: render([{ shape: poly([[8, 1], [9.6, 6.4], [15, 8], [9.6, 9.6], [8, 15], [6.4, 9.6], [1, 8], [6.4, 6.4]]), pal: { o: '#30303a', d: '#a8b0c8', m: '#e0e8ff', l: '#ffffff' } }]),
    brush: render([{ shape: seg(3, 13, 9, 7, 0.9), pal: { o: '#2b1a0c', d: '#6b4a24', m: '#9c7040', l: '#c89a5e' } }, { shape: seg(9, 7, 10.5, 5.5, 1.2), pal: MATERIAL.copper }, { shape: any(seg(10.5, 5.5, 13.5, 2.5, 1.4), seg(11, 6, 14.5, 3.5, 1)), pal: { o: '#3a2a10', d: '#c8a060', m: '#e8c888', l: '#fff0d0' } }]),
    ...Object.fromEntries(['wave', 'spire', 'ember', 'vine'].flatMap((t, k) => {
      const shard = render([
        { shape: poly([[3, 4], [12, 2.5], [14, 11], [5, 14]]), pal: { o: '#3a1a0e', d: '#8a4a2a', m: '#b06a3e', l: '#d8955e' } },
        { shape: k === 0 ? seg(5, 9, 12, 7, 0.6) : k === 1 ? seg(8.5, 4, 8.5, 12, 0.6) : k === 2 ? circle(9, 8.5, 1.8) : any(seg(5, 11, 11, 5, 0.5), circle(9, 7, 1.2)), pal: { o: '#e8d0a0', d: '#e8d0a0', m: '#f4e2c0', l: '#ffffff' } }
      ])
      const tpl = render([
        { shape: poly([[3, 2], [13, 2], [13, 14], [3, 14]]), pal: { o: '#1a2a2a', d: '#3a6a6a', m: '#5a9a90', l: '#8ad0c0' } },
        { shape: k === 0 ? seg(5, 9, 11, 6, 0.7) : k === 1 ? seg(8, 4, 8, 12, 0.7) : k === 2 ? circle(8, 8, 2.2) : any(seg(5, 12, 11, 4, 0.6), circle(9.5, 6.5, 1.3)), pal: { o: '#ffffff', d: '#d8f8f0', m: '#eafff8', l: '#ffffff' } }
      ])
      return [[`shard_${t}`, shard], [`trim_${t}`, tpl]]
    })),
    // content phase 11: spark dust, carts
    spark_dust: heap({ o: '#10304a', d: '#2a78b0', m: '#54b0ec', l: '#c8f4ff' }, 1101),
    minecart: render([{ shape: any(poly([[2, 6], [14, 6], [12.5, 12], [3.5, 12]]), circle(5, 13, 1.6), circle(11, 13, 1.6)), pal: MATERIAL.iron }, { shape: poly([[3.5, 7], [12.5, 7], [11.6, 10], [4.4, 10]]), pal: { o: '#26262a', d: '#3a3a40', m: '#4a4a52', l: '#5a5a62' } }]),
    chest_minecart: render([
      { shape: any(poly([[2, 8], [14, 8], [12.5, 13], [3.5, 13]]), circle(5, 14, 1.4), circle(11, 14, 1.4)), pal: MATERIAL.iron },
      { shape: poly([[4, 3], [12, 3], [12, 8.5], [4, 8.5]]), pal: { o: '#2b1a0c', d: '#6b4a24', m: '#9c7040', l: '#c89a5e' } },
      { shape: poly([[7.2, 5], [8.8, 5], [8.8, 7], [7.2, 7]]), pal: MATERIAL.iron }
    ]),
    funnel_minecart: render([
      { shape: any(poly([[2, 8], [14, 8], [12.5, 13], [3.5, 13]]), circle(5, 14, 1.4), circle(11, 14, 1.4)), pal: MATERIAL.iron },
      { shape: poly([[3, 2.5], [13, 2.5], [10, 6], [9, 8.5], [7, 8.5], [6, 6]]), pal: { o: '#1a1a1e', d: '#3c3c44', m: '#5a5a64', l: '#7a7a86' } }
    ]),
    gel: render([
      { shape: any(circle(8, 9, 4.6), circle(6, 6.5, 2.4)), pal: { o: '#1a4a16', d: '#4aa040', m: '#70d060', l: '#c0ffb0' } },
      { shape: circle(6, 7, 1), pal: { o: '#ffffff', d: '#ffffff', m: '#ffffff', l: '#ffffff' } }
    ]),
    egg: render([{ shape: (x, y) => ((x - 8) / 4.2) ** 2 + ((y - 9) / (y < 9 ? 5.6 : 4.6)) ** 2 <= 1, pal: { o: '#4a3a28', d: '#d8c2a0', m: '#efe0c4', l: '#ffffff' } }]),
    // BedWars' thrown things (sim/bedwars.ts SHOP): the fireball (a blazing ball, its flames streaming up
    // behind it), a speckled egg, a violet pearl
    blast_orb: render([
      { shape: any(seg(7, 10, 12.5, 3.5, 2.6), seg(7, 10, 14, 7, 1.6), seg(7, 10, 9.5, 1.8, 1.5)), pal: { o: '#4a0800', d: '#c81e00', m: '#f05010', l: '#ff8a20' } },
      { shape: any(seg(7, 10, 11.5, 4.5, 1.5), seg(7, 10, 12.5, 7.5, 0.9)), pal: { o: '#e04a08', d: '#ff9a20', m: '#ffc040', l: '#ffe080' } },
      { shape: circle(7, 10, 4.4), pal: { o: '#3a0c00', d: '#c84008', m: '#f88a18', l: '#ffd060' } },
      { shape: circle(6, 9, 1.8), pal: { o: '#ffe8a0', d: '#ffe8a0', m: '#fff4c8', l: '#ffffff' } }
    ]),
    bridge_egg: render([
      { shape: (x, y) => ((x - 8) / 4.2) ** 2 + ((y - 9) / (y < 9 ? 5.6 : 4.6)) ** 2 <= 1, pal: { o: '#3a2a18', d: '#c8a878', m: '#e8d4a8', l: '#fff6e0' } },
      { shape: any(circle(6.5, 7, 0.9), circle(9.5, 9.5, 0.9), circle(7, 12, 0.8), circle(10, 6, 0.7)), pal: { o: '#5a3a90', d: '#5a3a90', m: '#7a5ab8', l: '#9a7ad8' } }
    ]),
    knockback_stick: render([
      { shape: seg(3.5, 12.5, 12.5, 3.5, 0.9), pal: HANDLE },
      { shape: any(circle(12, 4, 1.6), circle(4, 12, 1.2)), pal: { o: '#5a2a90', d: '#8a50d0', m: '#b080f0', l: '#e8d8ff' } }
    ]),
    warp_pearl: render([
      { shape: circle(8, 8.5, 5), pal: { o: '#180a30', d: '#3a1a70', m: '#6a3ab0', l: '#b080f0' } },
      { shape: circle(6.5, 7, 1.4), pal: { o: '#e8d8ff', d: '#e8d8ff', m: '#f4ecff', l: '#ffffff' } }
    ]),
    // a little wool tower: battlements on top, a ladder up its front
    popup_tower: render([
      { shape: (x, y) => (x >= 4 && x <= 11 && y >= 5 && y <= 14) || (x >= 3 && x <= 12 && y >= 2 && y <= 4 && (x <= 4 || x === 7 || x === 8 || x >= 11)), pal: { o: '#3a3a44', d: '#b8b8c4', m: '#e2e2ea', l: '#ffffff' } },
      { shape: (x, y) => y >= 7 && y <= 14 && (x === 6 || x === 9 || (x > 6 && x < 9 && y % 2 === 0)), pal: HANDLE }
    ]),
    fried_egg: render([
      { shape: any(circle(8, 8.5, 5.4), circle(5, 6, 2.5), circle(11, 11, 2.6)), pal: { o: '#6a6a60', d: '#e4e2d8', m: '#f6f4ec', l: '#ffffff' } },
      { shape: circle(8.5, 8.5, 2.3), pal: { o: '#6a4a08', d: '#e0a020', m: '#f6c030', l: '#fff0a0' } }
    ]),
    shears: render([
      { shape: any(seg(7, 9, 13, 3, 0.8), seg(9, 7, 3, 13, 0.0)), pal: MATERIAL.iron },
      { shape: seg(9, 9, 14, 4, 0.7), pal: MATERIAL.iron },
      { shape: any(circle(4.5, 11.5, 2.2), circle(6.5, 13.5, 2.0)), pal: { o: '#3a0a0a', d: '#8a1e1e', m: '#b83030', l: '#e05a5a' } }
    ]),
    // the HUD's armour bar: a chestplate
    armor: render([{ shape: poly([[1.5, 3], [6, 3], [8, 5], [10, 3], [14.5, 3], [14.5, 8], [12, 8], [12, 14.5], [4, 14.5], [4, 8], [1.5, 8]]), pal: MATERIAL.iron }]),
    stick: render([{ shape: seg(3.5, 12.5, 12.5, 3.5, 0.8), pal: HANDLE }]),
    coal: lump(COAL, false),
    charcoal: lump(CHARCOAL, true),
    // a brilliant-cut gem
    diamond: render([
      { shape: poly([[4.5, 3], [11.5, 3], [14.5, 6.5], [8, 14.5], [1.5, 6.5]]), pal: MATERIAL.diamond },
      { shape: poly([[5, 3.8], [11, 3.8], [12.8, 6.2], [3.2, 6.2]]), pal: { ...MATERIAL.diamond, d: '#e8ffff', m: '#e8ffff', l: '#ffffff' } }
    ]),
    iron_ingot: ingot(MATERIAL.iron),
    gold_ingot: ingot(GOLD),
    bone: render([{ shape: any(seg(4, 12, 12, 4, 1), circle(3, 11.5, 1.4), circle(4.5, 13, 1.4), circle(11.5, 3, 1.4), circle(13, 4.5, 1.4)), pal: BONE }]),
    gunpowder: heap(POWDER, 1),
    bone_meal: heap(MEAL, 2),
    wheat_seeds: render([{ shape: any(circle(5.5, 9, 1.3), circle(8.5, 6.5, 1.3), circle(10.5, 10.5, 1.3), circle(5, 12.5, 1.2), circle(12, 7.5, 1.1), circle(8, 12, 1.1)), pal: SEED }]),
    // a bundle of stalks fanning out, grain heads on top, tied in the middle
    wheat: render([
      { shape: any(seg(8, 14.5, 4, 5, 0.55), seg(8, 14.5, 8, 4.5, 0.55), seg(8, 14.5, 12, 5, 0.55)), pal: STRAW },
      { shape: any(seg(4, 5, 3, 1.8, 1), seg(8, 4.5, 8, 1.2, 1), seg(12, 5, 13, 1.8, 1)), pal: { ...STRAW, m: STRAW.l } },
      { shape: seg(6.5, 11, 9.5, 11, 0.6), pal: SEED }
    ]),
    apple: render([
      { shape: any(circle(6.5, 9.5, 4.2), circle(9.5, 9.5, 4.2)), pal: APPLE },
      { shape: seg(8, 5.5, 8.8, 2.5, 0.5), pal: HANDLE },
      { shape: poly([[9, 3.5], [12.5, 2], [11.5, 4.8]]), pal: LEAF }
    ]),
    rotten_flesh: render([{ shape: poly([[2.5, 7], [6, 3.5], [9, 5], [13, 3], [14, 8], [11.5, 13.5], [6, 12.5], [3, 13]]), pal: ROTTEN }]),
    beef: steak(RAW),
    cooked_beef: steak(COOKED),
    porkchop: chop(RAW_PORK, true),
    cooked_porkchop: chop(COOKED_PORK, false),
    mutton: chop(RAW, true),
    cooked_mutton: chop(COOKED, false),
    bread: render([
      { shape: poly([[1.5, 10], [4, 6], [12, 5], [14.5, 8], [13, 12], [3.5, 13]]), pal: BREAD },
      { shape: any(seg(5, 8, 6.5, 10.5, 0.45), seg(8, 7.5, 9.5, 10, 0.45), seg(11, 7, 12.2, 9.5, 0.45)), pal: { ...BREAD, m: BREAD.l, d: BREAD.l } }
    ]),
    // the hunger bar: a drumstick
    hunger: render([
      { shape: any(circle(3.5, 12.5, 1.3), circle(2.5, 11, 1.1), seg(4, 12, 7, 9, 0.8)), pal: BONE },
      { shape: any(circle(10, 6, 4.2), circle(8, 8.5, 2.6)), pal: COOKED }
    ]),
    raw_copper: render([
      { shape: any(circle(6.5, 9.5, 3.3), circle(10, 7, 3), circle(9.5, 11.5, 2.3)), pal: copper },
      { shape: any(circle(5.5, 8.5, 0.9), circle(10.5, 11.5, 0.8)), pal: PATINA }
    ]),
    copper_ingot: render([
      { shape: poly([[1.5, 9.5], [5.5, 5.5], [14.5, 5.5], [14.5, 8.5], [10.5, 12.5], [1.5, 12.5]]), pal: copper },
      { shape: poly([[3, 9.5], [6, 6.5], [13.5, 6.5], [10.5, 9.5]]), pal: { ...copper, d: copper.l, m: copper.l, l: '#ffd8b8' } }
    ]),
    ruby: render([
      { shape: poly([[8, 1.5], [13.8, 6], [8, 14.5], [2.2, 6]]), pal: ruby },
      { shape: poly([[8, 2.8], [12, 6], [4, 6]]), pal: { ...ruby, d: ruby.l, m: ruby.l, l: '#ffd0da' } }
    ]),
    // a saddle from the side: a curved leather seat, its flap, an iron stirrup hanging below
    saddle: render([
      { shape: poly([[1.5, 6.5], [3.5, 4], [6, 5.5], [10, 5.5], [12.5, 3], [14.5, 4.5], [13.5, 8.5], [2.5, 8.5]]), pal: LEATHER },
      { shape: poly([[5, 8], [11, 8], [10.5, 11.5], [5.5, 11.5]]), pal: LEATHER_DARK },
      { shape: any(seg(8, 11, 8, 12.5, 0.4), seg(6.5, 13.5, 9.5, 13.5, 0.55), seg(6.5, 12.6, 6.5, 13.6, 0.45), seg(9.5, 12.6, 9.5, 13.6, 0.45)), pal: MATERIAL.iron }
    ]),
    // a stretched hide with notched edges
    leather: render([{ shape: poly([[2, 4], [5, 2], [8, 3.5], [11, 2], [14, 4], [12.8, 8], [14.5, 12], [11, 14], [8, 12.5], [5, 14], [1.5, 12], [3.2, 8]]), pal: LEATHER }]),
    // (a bed's icon is its model, drawn by the atlas like every coloured bed: voxel/atlas.ts blockIcon)
    backpack: render([
      { shape: arc(8, 5.2, 1.4, 2.6, 0, 180), pal: LEATHER_DARK },
      { shape: poly([[4, 5], [12, 5], [13, 6], [13, 14], [12, 15], [4, 15], [3, 14], [3, 6]]), pal: LEATHER },
      { shape: poly([[4.5, 11], [11.5, 11], [11.5, 14], [4.5, 14]]), pal: LEATHER_DARK },
      { shape: poly([[4, 5.2], [12, 5.2], [12.6, 6], [12.6, 9], [8, 10.4], [3.4, 9], [3.4, 6]]), pal: LEATHER_DARK },
      { shape: poly([[7, 8], [9, 8], [9, 10.5], [7, 10.5]]), pal: copper }
    ]),
    // content phase 3: dyes - a heap of powder in each colour
    ...Object.fromEntries(Object.entries(DYE_RGB).map(([c, hex], i) => [`${c}_dye`, heap(dyePal(hex), i)])),
    brick: render([{ shape: poly([[2, 9], [6, 5], [14, 5], [14, 8], [10, 12], [2, 12]]), pal: BRICK }]),
    // content phase 2: minerals
    raw_tin: lump(TIN, false),
    tin_ingot: ingot(TIN),
    azurite: render([
      { shape: any(poly([[3, 13], [5, 6], [8, 13]]), poly([[6, 13], [9, 3], [12, 13]]), poly([[10, 13], [12.5, 8], [14, 13]])), pal: AZURITE }
    ]),
    sulfur: heap(SULFUR, 3),
    glimmer_dust: render([
      { shape: poly([[1.5, 13.5], [4, 9.5], [7, 7.5], [10, 8.5], [12.5, 10.5], [14.5, 13.5]]), pal: GLIMMER },
      { shape: any(circle(5, 4, 0.8), circle(12, 5, 0.7), circle(8.5, 2.5, 0.6), circle(7, 11, 0.8)), pal: { ...GLIMMER, d: '#ffffff', m: '#ffffff' } }
    ]),
    jade: render([
      { shape: poly([[8, 2], [13, 6], [13, 10], [8, 14], [3, 10], [3, 6]]), pal: JADE },
      { shape: poly([[8, 4], [11, 6.5], [8, 8.5], [5, 6.5]]), pal: { ...JADE, d: JADE.l, m: JADE.l } }
    ]),
    flint: render([{ shape: poly([[4, 13], [3, 8], [6, 3], [10, 2.5], [13, 6], [12, 11], [8, 14]]), pal: FLINT }]),
    clay_ball: render([{ shape: circle(8, 9, 4.6), pal: CLAY }]),
    // crops and food
    carrot: render([
      { shape: any(seg(3.5, 13, 11, 5.5, 1.4), seg(5, 11.5, 10.5, 6, 1.9)), pal: CARROT },
      { shape: any(seg(11, 5, 13.5, 1.5, 0.6), seg(11.5, 5.5, 14.5, 4, 0.6), seg(10.5, 4.5, 11, 1.5, 0.55)), pal: LEAF }
    ]),
    potato: render([
      { shape: any(circle(7, 9, 4), circle(10, 8, 3.6)), pal: POTATO },
      { shape: any(circle(6, 8, 0.5), circle(10, 10, 0.5), circle(11, 6.5, 0.5)), pal: { ...POTATO, m: POTATO.o, d: POTATO.o } }
    ]),
    baked_potato: render([
      { shape: any(circle(7, 9, 4), circle(10, 8, 3.6)), pal: BAKED },
      { shape: seg(5.5, 8, 11, 7, 0.7), pal: { ...BAKED, d: '#fff0b0', m: '#fff0b0' } }
    ]),
    beetroot: render([
      { shape: any(circle(8, 10, 4.2), seg(8, 13, 8.5, 15, 0.6)), pal: BEET },
      { shape: any(seg(7.5, 6, 5.5, 1.5, 0.7), seg(8.5, 6, 10.5, 1.5, 0.7)), pal: LEAF }
    ]),
    beetroot_seeds: render([{ shape: any(circle(5.5, 9, 1.3), circle(8.5, 6.5, 1.3), circle(10.5, 10.5, 1.3), circle(6, 12.5, 1.2), circle(12, 7, 1.1)), pal: BEET_SEED }]),
    melon_slice: render([
      { shape: poly([[2, 11], [14, 11], [13, 13], [3, 13]]), pal: RIND },
      { shape: poly([[2.5, 11], [8, 3], [13.5, 11]]), pal: MELON },
      { shape: any(circle(6.5, 8.5, 0.5), circle(9.5, 8.5, 0.5), circle(8, 6.5, 0.5)), pal: DARK_SEED }
    ]),
    melon_seeds: render([{ shape: any(circle(5.5, 9, 1.2), circle(9, 6.5, 1.2), circle(10.5, 11, 1.2), circle(6.5, 12.5, 1.1)), pal: DARK_SEED }]),
    pumpkin_seeds: render([{ shape: any(circle(5.5, 9, 1.3), circle(9, 6.5, 1.3), circle(10.5, 11, 1.3), circle(6.5, 12.5, 1.2)), pal: PALE_SEED }]),
    blueberries: render([
      { shape: any(circle(6, 10, 2.3), circle(10, 10.5, 2.3), circle(8, 6.5, 2.3)), pal: BERRY },
      { shape: seg(8, 4.5, 9.5, 2, 0.5), pal: LEAF }
    ]),
    coconut: render([
      { shape: circle(8, 8.5, 5.2), pal: COCONUT },
      { shape: any(circle(6.5, 6.5, 0.6), circle(9.5, 6.5, 0.6), circle(8, 9, 0.6)), pal: { ...COCONUT, m: COCONUT.o, d: COCONUT.o } }
    ])
  }
}

/** a palette from one colour: outline, shadow, body, light */
const palOf = (hex: string): Pal => {
  const [r, g, b] = rgb(hex)
  const f = (k: number) => '#' + [r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v * k))).toString(16).padStart(2, '0')).join('')
  return { o: f(0.3), d: f(0.72), m: hex, l: f(1.35) }
}
const GLASS: Pal = { o: '#3c4654', d: '#a8bccc', m: '#d8e6f0', l: '#ffffff' }
/** a potion bottle (splash: a squat flask with a grip) holding liquid of this colour */
const bottle = (color: string | null, splash = false) =>
  render([
    { shape: splash ? any(circle(8, 10, 4.6), poly([[6.5, 3], [9.5, 3], [9.5, 6], [6.5, 6]])) : any(circle(8, 10.5, 4.3), poly([[6.5, 2.5], [9.5, 2.5], [9.5, 6.5], [6.5, 6.5]])), pal: GLASS },
    ...(color ? [{ shape: splash ? circle(8, 10.5, 3.4) : circle(8, 11, 3.2), pal: palOf(color) }] : []),
    { shape: poly([[6.6, 1.5], [9.4, 1.5], [9.4, 3], [6.6, 3]]), pal: { o: '#3a2412', d: '#7a4e2a', m: '#9a6638', l: '#c08850' } },
    ...(splash ? [{ shape: seg(11.5, 6, 13, 9, 0.6), pal: GLASS }] : [])
  ])

/** every potion's icon: its effect's colour in the bottle */
const potionIcons = () => {
  const out: Record<string, LazyIcon> = {}
  for (const it of ITEM_REGISTRY.values()) {
    if (!it.id.includes('potion_') || !it.effects?.length) continue
    out[it.id] = bottle(EFFECT_REGISTRY.get(it.effects[0].id)?.color ?? '#ffffff', it.use === 'throw')
  }
  return out
}

/** every icon, drawn once (items and the HUD share them) */
let drawn: Record<string, LazyIcon> | null = null
export const makeIcons = () => (drawn ??= drawIcons())
