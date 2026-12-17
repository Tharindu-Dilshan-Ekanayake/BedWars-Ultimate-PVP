/**
 * Lamps that glow at night (halos.ts): where in its cell the light sits, how far the glow reaches, its
 * colour and whether it is a flame (flickers). Built from the block list by name: every colour of a lamp
 * shares the name's ending (red_glow_lamp, red_paper_lantern...). No three.js here: the mesher (terrain
 * worker) finds the lamps of each chunk with GLOW_Y.
 */
import { BLOCK_DEFS } from '../../../server/src/sim/blocks.ts'
import { BLOCK_LIMIT } from '../../../server/src/sim/content/ids.ts'

/** the glow's height in its cell in 1/16 (0: the block does not glow) */
export const GLOW_Y = new Uint8Array(BLOCK_LIMIT)
/** the glow's radius in 1/16 of a block */
export const GLOW_R = new Uint8Array(BLOCK_LIMIT)
/** its colour (0-1) */
export const GLOW_RGB = new Float32Array(BLOCK_LIMIT * 3)
/** 1: a flame (it flickers) */
export const GLOW_FLAME = new Uint8Array(BLOCK_LIMIT)

/** the 16 colours (voxel/textures.ts COLOR_RGB: copied, that module is painted later) */
const DYES: Record<string, [number, number, number]> = {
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
const FLAME: [number, number, number] = [255, 168, 86]

/** by the name's ending: y (1/16), radius (1/16), flame; the colour: the name's dye, else its own */
const KINDS: [string, number, number, 0 | 1, [number, number, number] | null][] = [
  ['torch', 11, 12, 1, FLAME],
  ['spark_torch', 11, 8, 0, [255, 84, 64]],
  ['lantern', 5, 15, 1, FLAME],
  ['campfire', 6, 18, 1, FLAME],
  ['candle', 9, 8, 1, FLAME],
  ['chandelier', 10, 20, 1, FLAME],
  ['jack_o_lantern', 8, 20, 1, [255, 150, 50]],
  ['glimmer_lamp', 8, 22, 0, [120, 240, 214]],
  ['glow_lamp', 8, 22, 0, null],
  ['paper_lantern', 7, 18, 0, [255, 204, 150]],
  ['table_lamp', 10, 15, 0, null],
  ['floor_lamp', 13, 16, 0, [255, 214, 160]],
  ['street_lamp', 12, 20, 0, [255, 222, 170]],
  ['garden_lamp', 10, 13, 0, [255, 214, 160]],
  ['wall_lamp', 9, 15, 0, [255, 214, 160]],
  // data/paint.ts: a neon sign glows its colour, from the wall behind it
  ['neon_sign', 8, 18, 0, null]
]

for (const d of BLOCK_DEFS) {
  if (!d || d.light <= 0) continue
  // the longest ending that fits (spark_torch before torch)
  let best: (typeof KINDS)[number] | null = null
  for (const k of KINDS) if ((d.name === k[0] || d.name.endsWith(`_${k[0]}`)) && (!best || k[0].length > best[0].length)) best = k
  if (!best) continue
  const [kind, y, r, flame, own] = best
  const dye = DYES[d.name.slice(0, -(kind.length + 1))]
  // a dyed lamp glows its colour, a little lighter (a table lamp's shade: half the flame inside)
  let c = own ?? FLAME
  if (dye && kind !== 'candle') {
    const w = kind === 'table_lamp' ? 0.5 : 0.15
    const base = kind === 'table_lamp' ? FLAME : [255, 255, 255]
    c = [dye[0] + (base[0] - dye[0]) * w, dye[1] + (base[1] - dye[1]) * w, dye[2] + (base[2] - dye[2]) * w]
  }
  // the brightest channel at full, but a dark dye stays dim (black: a faint grey)
  const top = Math.max(c[0], c[1], c[2], 170)
  GLOW_Y[d.id] = y
  GLOW_R[d.id] = r
  GLOW_FLAME[d.id] = flame
  for (let i = 0; i < 3; i++) GLOW_RGB[d.id * 3 + i] = c[i] / top
}
