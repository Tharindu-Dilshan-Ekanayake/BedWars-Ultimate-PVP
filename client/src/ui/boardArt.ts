/**
 * The look the game's boards share, drawn into a 2D canvas (the lobby's boards over its portals: ui/lobby.ts;
 * the shop's and the chest's on every island: world/islandSigns.ts): an oak frame with nails round a
 * night-blue panel, a colour along its top, big pixel letters with a black edge, and small pixel pictures.
 * Drawn once into an atlas, never per frame.
 */

import { whenPixelFont } from '../utils'

export const BOARD_FONT = '"Pixelify Sans", Avenir, Helvetica, Arial, sans-serif'
/** (the frame's width round the panel: the panel starts here, px) */
export const FRAME = 14

/** a pixel picture: x, y, w, h (in its pixels), colour (null: the caller's) and alpha */
export type Pixels = readonly (readonly [number, number, number, number, string | null, number])[]

/** a bed from the side, its head on the left (index.html #bw-bed's pixels), 20 x 10 */
export const BED: Pixels = [
  [0, 1, 2, 9, '#8a5a36', 1],
  [0, 1, 2, 1, '#c08a56', 1],
  [1, 2, 1, 8, '#000', 0.22],
  [18, 4, 2, 6, '#8a5a36', 1],
  [18, 4, 2, 1, '#c08a56', 1],
  [19, 5, 1, 5, '#000', 0.22],
  [2, 5, 16, 2, '#efe9dc', 1],
  [2, 7, 16, 1, '#8a5a36', 1],
  [2, 8, 1, 2, '#5b3a1e', 1],
  [17, 8, 1, 2, '#5b3a1e', 1],
  [2, 3, 4, 2, '#fffaf0', 1],
  [2, 4.3, 4, 0.7, '#d9d0bd', 1],
  [6, 4, 12, 3, null, 1],
  [6, 4, 12, 0.7, '#fff', 0.32],
  [6, 6.3, 12, 0.7, '#000', 0.25],
  [6, 4, 0.7, 3, '#fff', 0.2]
]

/** a gold bar, 12 x 8 */
export const INGOT: Pixels = [
  [1, 0, 10, 8, '#3a2606', 1],
  [0, 3, 12, 5, '#3a2606', 1],
  [2, 1, 8, 2, '#ffe680', 1],
  [1, 3, 10, 2, '#f5c542', 1],
  [1, 5, 10, 2, '#d99a22', 1],
  [3, 1, 3, 1, '#fffbe0', 1],
  [2, 3, 2, 1, '#fff2a8', 1]
]

/** a diamond, 12 x 9 */
export const GEM: Pixels = [
  [3, 0, 6, 1, '#06323a', 1],
  [1, 1, 10, 1, '#06323a', 1],
  [0, 2, 12, 2, '#06323a', 1],
  [1, 4, 10, 1, '#06323a', 1],
  [2, 5, 8, 1, '#06323a', 1],
  [3, 6, 6, 1, '#06323a', 1],
  [4, 7, 4, 1, '#06323a', 1],
  [5, 8, 2, 1, '#06323a', 1],
  [4, 1, 4, 1, '#c8fbfb', 1],
  [2, 2, 8, 1, '#7af0f0', 1],
  [1, 3, 10, 1, '#3fd0d6', 1],
  [2, 4, 8, 1, '#27b3bc', 1],
  [3, 5, 6, 1, '#1d97a1', 1],
  [4, 6, 4, 1, '#167c86', 1],
  [5, 7, 2, 1, '#10646c', 1],
  [3, 2, 2, 1, '#fff', 0.9]
]

/** a chest, 14 x 11 */
export const CHEST: Pixels = [
  [0, 0, 14, 11, '#2a1a0a', 1],
  [1, 1, 12, 3, '#b87a3e', 1],
  [1, 1, 12, 1, '#dba567', 1],
  [1, 4, 12, 1, '#5e3b1d', 1],
  [1, 5, 12, 5, '#a66a32', 1],
  [1, 9, 12, 1, '#7d4f24', 1],
  [1, 1, 1, 9, '#000', 0.18],
  [12, 1, 1, 9, '#000', 0.18],
  [5, 2, 4, 5, '#3a2a08', 1],
  [6, 3, 2, 3, '#f2d04a', 1],
  [6, 3, 1, 1, '#fff6c0', 1]
]

/** picture `art` (w pixels wide) at (x, y), `px` canvas pixels a pixel, mirrored when flip; null colours in `color` */
export const drawPixels = (g: CanvasRenderingContext2D, art: Pixels, w: number, x: number, y: number, px: number, color = '#fff', flip = false) => {
  for (const [bx, by, bw, bh, c, a] of art) {
    g.globalAlpha = a
    g.fillStyle = c ?? color
    g.fillRect(x + (flip ? w - bx - bw : bx) * px, y + by * px, bw * px, bh * px)
  }
  g.globalAlpha = 1
}

/** the oak frame (nails at its corners, seams in its planks) round a night-blue panel, `top` along the panel's top (6 px) */
export const drawFrame = (g: CanvasRenderingContext2D, W: number, H: number, top: string) => {
  g.fillStyle = '#3e2714'
  g.fillRect(0, 0, W, H)
  g.fillStyle = '#6b4424'
  g.fillRect(4, 4, W - 8, H - 8)
  g.fillStyle = '#8f5f38'
  g.fillRect(4, 4, W - 8, 4)
  g.fillStyle = '#2e1c0e'
  g.fillRect(4, H - 8, W - 8, 4)
  g.fillStyle = 'rgba(0, 0, 0, 0.25)'
  for (const f of [0.246, 0.502, 0.754]) g.fillRect(Math.round(W * f), 4, 2, 10)
  for (const f of [0.2, 0.558, 0.8125]) g.fillRect(Math.round(W * f), H - 14, 2, 10)
  const panel = g.createLinearGradient(0, FRAME, 0, H - FRAME)
  panel.addColorStop(0, '#2a3152')
  panel.addColorStop(1, '#10132a')
  g.fillStyle = panel
  g.fillRect(FRAME, FRAME, W - 2 * FRAME, H - 2 * FRAME)
  g.fillStyle = top
  g.fillRect(FRAME, FRAME, W - 2 * FRAME, 6)
  g.fillStyle = 'rgba(0, 0, 0, 0.35)'
  g.fillRect(FRAME, FRAME + 6, W - 2 * FRAME, 2)
  g.fillStyle = '#d8d0bc'
  for (const [x, y] of [[7, 7], [W - 13, 7], [7, H - 13], [W - 13, H - 13]]) g.fillRect(x, y, 6, 6)
}

/** `text` centred on (x, y), at most `size` px and no wider than `room`: a drop shadow, a black edge, `color` */
export const bigText = (g: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, room: number, color: string) => {
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.font = `${size}px ${BOARD_FONT}`
  const wide = g.measureText(text).width
  if (wide > room) g.font = `${Math.floor((size * room) / wide)}px ${BOARD_FONT}`
  g.fillStyle = 'rgba(0, 0, 0, 0.6)'
  g.fillText(text, x + 4, y + 4)
  g.lineJoin = 'miter'
  g.lineWidth = 7
  g.strokeStyle = '#05060a'
  g.strokeText(text, x, y)
  g.fillStyle = color
  g.fillText(text, x, y)
}

/** runs `paint` again once the pixel font is in (a board drawn before it came has the fallback font; utils loadPixelFont) */
export const whenFontIn = whenPixelFont
