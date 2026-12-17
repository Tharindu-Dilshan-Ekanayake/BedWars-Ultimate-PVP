/**
 * Texture atlas for terrain: every block texture in one 512 x 512 canvas
 * (32 x 32 tiles of 16 px), so all chunks share one material and texture.
 * Every texture is original and painted in code (textures.ts and the ores /
 * storage blocks / chests / beds below): no image files. Painted after the menu
 * shows, a few tiles per idle moment, or at once when something needs it first.
 * Also renders isometric inventory icons for block items.
 */
import * as THREE from 'three'
import { BLOCK_DEFS, BOX_TILES, FACE_TILES, PARTNER_ID, bedFoot, bedPartner, isBed, isBedHead, TEXTURE_NAMES, TINT, TINT_BIRCH, TINT_FOLIAGE, TINT_GRASS, TINT_PLANT, TINT_SPRUCE, RENDER, RENDER_CROSS, RENDER_SHAPE, RENDER_TORCH } from '../../../server/src/sim/blocks.ts'
import { KIND_CODE, MODEL_PART, SHAPE_KIND, modelParts, shapeBoxes, shapeVariant } from '../../../server/src/sim/shapes.ts'
import { ATLAS_TILES } from './atlasTiles'
import { ATLAS_SIZE, ATLAS_STEPS, atlasPixels, cutoutOf, oreOf, paintAllSteps, paintStep, stepDone, tilePos } from './atlasPaint'
import { atlasCacheOn, loadAtlasCache, saveAtlasCache } from './atlasCache'
import { PAINT_RGB, TINT_PAINT } from '../../../server/src/sim/content/ids.ts'


export { ATLAS_SIZE }

const canvas = document.createElement('canvas')
canvas.width = ATLAS_SIZE
canvas.height = ATLAS_SIZE
// CPU-backed: the atlas is painted pixel by pixel and read back (ores, icons, the map, particles)
const ctx = canvas.getContext('2d', { willReadFrequently: true })!

export const atlasTexture = new THREE.CanvasTexture(canvas)
atlasTexture.magFilter = THREE.NearestFilter
atlasTexture.minFilter = THREE.NearestFilter
atlasTexture.generateMipmaps = false
atlasTexture.flipY = false

/*
 * Painting every tile takes about a quarter of a second on a fast computer and over a second on a slow
 * phone. A returning player's pixels come from this device's cache (atlasCache); a first launch has the
 * terrain worker paint them (atlasPaint.ts), off the page's thread, while the room is joined. An icon or
 * the held block paints only its own few tiles here first; without the worker's help the rest is painted
 * here in slices of a few milliseconds, and paintAtlas finishes at once whatever is left when something
 * needs all the pixels first (the land's cutout tiles).
 */
let resolveAtlas: () => void = () => {}
/** Resolves when every tile is drawn. */
export const atlasReady: Promise<void> = new Promise<void>(resolve => (resolveAtlas = resolve))
let atlasStep = 0
let atlasDone = false
/** the terrain worker is painting the atlas (its answer not in yet) */
let painting = false
/** atlasPixels as the canvas takes them (the same buffer: putImageData copies what is in it now) */
const atlasImage = new ImageData(atlasPixels, ATLAS_SIZE, ATLAS_SIZE)
/** a step painted here, and its tile put on the canvas */
const paintHere = (s: number) => {
  if (stepDone[s]) return
  paintStep(s)
  const [x, y] = tilePos(s % TEXTURE_NAMES.length)
  ctx.putImageData(atlasImage, 0, 0, x, y, 16, 16)
}
const atlasFinished = (fromCache = false) => {
  atlasDone = true
  painting = false
  stepDone.fill(1)
  atlasStep = ATLAS_STEPS
  // (boot timeline: when the last block picture was painted)
  performance.mark('mb:atlas')
  atlasTexture.needsUpdate = true
  resolveAtlas()
  // painted (not loaded): kept on the device for the next launch, a little later, off the busy moments
  if (!fromCache && atlasCacheOn) setTimeout(() => void saveAtlasCache(ATLAS_TILES, ctx.getImageData(0, 0, ATLAS_SIZE, ATLAS_SIZE).data), 4000)
}
/** the whole atlas's pixels (the cache's or the worker's) into atlasPixels and the canvas */
const putAll = (px: Uint8ClampedArray, fromCache: boolean) => {
  atlasPixels.set(px)
  ctx.putImageData(atlasImage, 0, 0)
  atlasFinished(fromCache)
}

/** every tile, now (nothing to do once painted): call before reading the atlas's pixels */
export const paintAtlas = () => {
  if (atlasDone) return
  paintAllSteps()
  ctx.putImageData(atlasImage, 0, 0)
  atlasFinished()
}

/** one tile with both its coats (and, for an ore, the stone under it): what an icon reads */
const paintTile = (i: number) => {
  if (atlasDone || i < 0 || i >= TEXTURE_NAMES.length) return
  const ore = oreOf(TEXTURE_NAMES[i])
  if (ore) paintHere(TEXTURE_NAMES.indexOf(ore[1]))
  paintHere(i)
  paintHere(TEXTURE_NAMES.length + i)
}

/** one tile's pixels (RGBA, 16 x 16), painted first if they are not yet (only that tile) */
export const tilePixels = (tile: number) => {
  paintTile(tile)
  const [x, y] = tilePos(tile)
  return ctx.getImageData(x, y, 16, 16).data
}

/**
 * Started with the engine. A returning player: the pixels kept from last time, put in at once. A first
 * launch (a new version, or a browser that keeps nothing): `inWorker` paints them (the terrain worker),
 * or, without it, the page paints them in slices.
 */
export const paintAtlasIdle = (inWorker?: () => Promise<ArrayBuffer | null>) => {
  void loadAtlasCache(ATLAS_TILES, ATLAS_SIZE * ATLAS_SIZE * 4).then(kept => {
    if (atlasDone) return
    if (kept) return putAll(kept, true)
    if (!inWorker) return paintSlices()
    painting = true
    inWorker().then(
      px => {
        painting = false
        if (atlasDone) return
        if (px) putAll(new Uint8ClampedArray(px), false)
        else paintSlices()
      },
      () => {
        painting = false
        paintSlices()
      }
    )
  })
}
/** the terrain worker is painting the atlas: it knows the cutout tiles itself (voxel/index.ts newWorld) */
export const atlasInWorker = () => painting && !atlasDone

/**
 * The page paints the rest in slices of a few milliseconds, one task each: taps and frames go in between
 * (idle moments alone took 15 s on a slow phone, the other warm-ups sharing them).
 */
const paintSlices = () => {
  const step = () => {
    if (atlasDone) return
    const until = performance.now() + 6
    while (atlasStep < ATLAS_STEPS && performance.now() < until) paintHere(atlasStep++)
    if (atlasStep < ATLAS_STEPS) setTimeout(step, 0)
    else atlasFinished()
  }
  setTimeout(step, 0)
}

// ------------------------------------------------------------ isometric icons

const ICON = 48
/** biome tints used for icons and the map */
export const TINTS: Record<number, string> = {
  [TINT_GRASS]: '#8fbc59',
  [TINT_PLANT]: '#8fbc59',
  [TINT_FOLIAGE]: '#69a62f',
  [TINT_BIRCH]: '#80a755',
  [TINT_SPRUCE]: '#619961'
}
// paint (data/paint.ts): the 16 colours
for (let c = 0; c < PAINT_RGB.length / 3; c++) TINTS[TINT_PAINT + c] = `rgb(${PAINT_RGB[c * 3]},${PAINT_RGB[c * 3 + 1]},${PAINT_RGB[c * 3 + 2]})`

/** a tile (tinted) as its own canvas: many icons share tiles, so each is cut once */
const tileCanvases = new Map<string, HTMLCanvasElement>()
const tileCanvas = (tile: number, tint: string | null) => {
  const key = `${tile}${tint ?? ''}`
  const known = tileCanvases.get(key)
  if (known) return known
  const c = document.createElement('canvas')
  c.width = 16
  c.height = 16
  tileCanvases.set(key, c)
  // CPU-backed: tiny canvases drawn and read back (icons), no GPU round trips
  const g = c.getContext('2d', { willReadFrequently: true })!
  g.imageSmoothingEnabled = false
  paintTile(tile)
  const [x, y] = tilePos(tile)
  g.drawImage(canvas, x, y, 16, 16, 0, 0, 16, 16)
  if (tint) {
    g.globalCompositeOperation = 'multiply'
    g.fillStyle = tint
    g.fillRect(0, 0, 16, 16)
    g.globalCompositeOperation = 'destination-in'
    g.drawImage(canvas, x, y, 16, 16, 0, 0, 16, 16)
  }
  return c
}

const iconBoxes: number[] = []
/** each box's block and its cell (x, y, z in 1/16): a model's parts each have their own textures */
const iconOwners: number[] = []
const iconParts: number[] = []
/** each box's own tile (-1: its block's face tiles; beds) */
const iconBoxTile: number[] = []
/**
 * An isometric icon of a shaped block (stairs, slab, wall, fence, pane, gate, trapdoor, carpet): its
 * boxes back to front, each with its top, +z and +x faces cropped from the block's textures. Fences,
 * walls and panes are shown joined east and west. A model (a car) is drawn whole, every part from its
 * own cell, made smaller to fit. Same projection as the cube icons.
 */
const drawShapeIcon = (g: CanvasRenderingContext2D, id: number, tint: string | null) => {
  const kind = SHAPE_KIND[id]
  const joins = kind === KIND_CODE.fence || kind === KIND_CODE.wall || kind === KIND_CODE.pane
  iconBoxes.length = 0
  iconOwners.length = 0
  iconBoxTile.length = 0
  const add = (block: number, cx: number, cy: number, cz: number) => {
    const n = iconBoxes.length
    shapeBoxes(block, 0, 0, 0, (x, _y, z) => (joins && z === 0 && (x === 1 || x === -1) ? block : 0), false, iconBoxes)
    const own = BOX_TILES[block]
    for (let k = n; k < iconBoxes.length; k += 6) {
      iconOwners.push(block, cx * 16, cy * 16, cz * 16)
      iconBoxTile.push(own ? own[(k - n) / 6] : -1)
    }
  }
  add(id, 0, 0, 0)
  modelParts(id, 0, 0, 0, iconParts)
  // a bed: its head half too (the foot half's id + 4)
  if (isBed(id) && !isBedHead(id)) {
    const [hx, hz] = bedPartner(id, 0, 0)
    iconParts.push(hx, 0, hz, id + 4)
  }
  for (let p = 0; p < iconParts.length; p += 4) add(iconParts[p + 3], iconParts[p], iconParts[p + 1], iconParts[p + 2])
  // the cells' bounds (one cell: 0..16 each way, as the cube icons)
  let [mx0, my0, mz0, mx1, my1, mz1] = [0, 0, 0, 16, 16, 16]
  for (let o = 0; o < iconOwners.length; o += 4) {
    mx0 = Math.min(mx0, iconOwners[o + 1])
    my0 = Math.min(my0, iconOwners[o + 2])
    mz0 = Math.min(mz0, iconOwners[o + 3])
    mx1 = Math.max(mx1, iconOwners[o + 1] + 16)
    my1 = Math.max(my1, iconOwners[o + 2] + 16)
    mz1 = Math.max(mz1, iconOwners[o + 3] + 16)
  }
  const model = iconParts.length > 0
  // back to front (a model's boxes by their middles: its parts' boxes meet at many edges)
  const key = (k: number) => {
    const o = (k / 6) * 4
    const [x, y, z] = [iconBoxes[k] + iconOwners[o + 1], iconBoxes[k + 1] + iconOwners[o + 2], iconBoxes[k + 2] + iconOwners[o + 3]]
    return model ? x + z + y * 0.5 + (iconBoxes[k + 3] - iconBoxes[k] + iconBoxes[k + 5] - iconBoxes[k + 2]) / 2 + (iconBoxes[k + 4] - iconBoxes[k + 1]) / 4 : x + z + y * 0.5
  }
  const order: number[] = []
  for (let k = 0; k < iconBoxes.length; k += 6) order.push(k)
  order.sort((a, b) => key(a) - key(b))
  const across = mx1 - mx0 + (mz1 - mz0)
  const s = (ICON - 4) / Math.max(across, across / 2 + (my1 - my0))
  const left0 = ICON / 2 - ((mx1 - mz0 + (mx0 - mz1)) / 2) * s
  const top0 = (ICON - (across / 2 + (my1 - my0)) * s) / 2 - ((mx0 + mz0) / 2) * s
  const proj = (x: number, y: number, z: number): [number, number] => [left0 + (x - z) * s, top0 + (x + z) * (s / 2) + (my1 - y) * s]
  for (const k of order) {
    const o = (k / 6) * 4
    const block = iconOwners[o]
    const [cx, cy, cz] = [iconOwners[o + 1], iconOwners[o + 2], iconOwners[o + 3]]
    const own = iconBoxTile[k / 6]
    const top = tileCanvas(own >= 0 ? own : FACE_TILES[block * 6 + 2], tint)
    const left = tileCanvas(own >= 0 ? own : FACE_TILES[block * 6 + 4], tint)
    const right = tileCanvas(own >= 0 ? own : FACE_TILES[block * 6 + 0], tint)
    const [x0, y0, z0, x1, y1, z1] = iconBoxes.slice(k, k + 6)
    const w = x1 - x0
    const h = y1 - y0
    const d = z1 - z0
    // top face (u = x, v = z)
    let [ox, oy] = proj(cx, cy + y1, cz)
    g.setTransform(s, s / 2, -s, s / 2, ox, oy)
    g.drawImage(top, x0, z0, w, d, x0, z0, w, d)
    // +z face (u = x, v = 16 - y)
    ;[ox, oy] = proj(cx, cy + 16, cz + z1)
    g.setTransform(s, s / 2, 0, s, ox, oy)
    g.drawImage(left, x0, 16 - y1, w, h, x0, 16 - y1, w, h)
    g.fillStyle = 'rgba(0,0,0,0.2)'
    g.fillRect(x0, 16 - y1, w, h)
    // +x face (u = 16 - z, v = 16 - y)
    ;[ox, oy] = proj(cx + x1, cy + 16, cz + 16)
    g.setTransform(s, -s / 2, 0, s, ox, oy)
    g.drawImage(right, 16 - z1, 16 - y1, d, h, 16 - z1, 16 - y1, d, h)
    g.fillStyle = 'rgba(0,0,0,0.4)'
    g.fillRect(16 - z1, 16 - y1, d, h)
  }
  g.setTransform(1, 0, 0, 1, 0, 0)
}
/** small shapes (a flower pot, a lantern) drawn small: scaled up to fill the icon */
let iconCopy: HTMLCanvasElement | null = null
const fillIcon = (g: CanvasRenderingContext2D) => {
  g.setTransform(1, 0, 0, 1, 0, 0)
  const px = g.getImageData(0, 0, ICON, ICON).data
  let x0 = ICON
  let y0 = ICON
  let x1 = -1
  let y1 = -1
  for (let y = 0; y < ICON; y++)
    for (let x = 0; x < ICON; x++)
      if (px[(y * ICON + x) * 4 + 3] > 0) {
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
      }
  const w = x1 - x0 + 1
  const h = y1 - y0 + 1
  if (x1 < 0 || Math.max(w, h) > ICON * 0.7) return
  const k = Math.min(2, (ICON - 6) / Math.max(w, h))
  if (!iconCopy) {
    iconCopy = document.createElement('canvas')
    iconCopy.width = iconCopy.height = ICON
  }
  const c = iconCopy.getContext('2d', { willReadFrequently: true })!
  c.clearRect(0, 0, ICON, ICON)
  c.drawImage(g.canvas, 0, 0)
  g.clearRect(0, 0, ICON, ICON)
  g.imageSmoothingEnabled = false
  g.drawImage(iconCopy, x0, y0, w, h, (ICON - w * k) / 2, (ICON - h * k) / 2, w * k, h * k)
}
/** a door's icon: both halves, flat */
const drawDoorIcon = (g: CanvasRenderingContext2D, id: number) => {
  const w = ICON / 2
  g.drawImage(tileCanvas(FACE_TILES[PARTNER_ID[id] * 6 + 4], null), 0, 0, 16, 16, (ICON - w) / 2, 0, w, ICON / 2)
  g.drawImage(tileCanvas(FACE_TILES[id * 6 + 4], null), 0, 0, 16, 16, (ICON - w) / 2, ICON / 2, w, ICON / 2)
}

let iconOut: CanvasRenderingContext2D | null = null
/**
 * The data URL icon of one block item (its block's own name), drawn on demand: null when the block
 * has no item of that name. Each tile it reads is painted first if the atlas has not got to it yet.
 */
export const blockIcon = (block: number, name: string): string | null => {
  // a bed (its halves are no items: the bed item places the foot) is drawn whole, its foot towards the viewer
  if (isBed(block)) block = bedFoot(block, 0)
  const d = BLOCK_DEFS[block]
  if (!d || (!d.item && !isBed(block)) || d.name !== name) return null
  if (!iconOut) {
    const out = document.createElement('canvas')
    out.width = ICON
    out.height = ICON
    iconOut = out.getContext('2d', { willReadFrequently: true })!
  }
  const g = iconOut
  const out = g.canvas
  g.imageSmoothingEnabled = false
  {
    g.setTransform(1, 0, 0, 1, 0, 0)
    g.clearRect(0, 0, ICON, ICON)
    const tint = TINTS[TINT[d.id]] ?? null
    if (RENDER[d.id] === RENDER_SHAPE) {
      if (SHAPE_KIND[d.id] === KIND_CODE.door) drawDoorIcon(g, d.id)
      // ladders and chains: their flat texture (thin boxes make a poor picture)
      else if (SHAPE_KIND[d.id] === KIND_CODE.ladder || SHAPE_KIND[d.id] === KIND_CODE.chain) g.drawImage(tileCanvas(FACE_TILES[d.id * 6 + 4], null), 0, 0, 16, 16, 8, 8, 32, 32)
      // rails: their track seen from above
      else if (SHAPE_KIND[d.id] === KIND_CODE.rail) g.drawImage(tileCanvas(FACE_TILES[d.id * 6 + 2], null), 0, 0, 16, 16, 8, 8, 32, 32)
      else {
        // a car: shown turned to the viewer (its front on the left), as it stands when placed looking south
        drawShapeIcon(g, MODEL_PART[d.id] >= 0 ? shapeVariant(d.name, KIND_CODE.boxes, 2, false) : d.id, tint)
        fillIcon(g)
      }
      return out.toDataURL()
    }
    // torches and plants (saplings, flowers, reeds...): the flat texture
    if (RENDER[d.id] === RENDER_TORCH || RENDER[d.id] === RENDER_CROSS) {
      g.drawImage(tileCanvas(FACE_TILES[d.id * 6], null), 0, 0, 16, 16, 8, 8, 32, 32)
      return out.toDataURL()
    }
    const s = (ICON - 4) / 2 / 16 // half width of the cube per texel
    const top = tileCanvas(FACE_TILES[d.id * 6 + 2], d.id === 1 ? tint : tint && d.id !== 1 ? tint : null)
    const left = tileCanvas(FACE_TILES[d.id * 6 + 4], d.id === 1 ? null : tint)
    const right = tileCanvas(FACE_TILES[d.id * 6 + 0], d.id === 1 ? null : tint)
    const cx = ICON / 2
    // top face
    g.setTransform(s, s / 2, -s, s / 2, cx, 2)
    g.drawImage(top, 0, 0)
    // left face (+z)
    g.setTransform(s, s / 2, 0, s, 2, 2 + 8 * s)
    g.drawImage(left, 0, 0)
    g.fillStyle = 'rgba(0,0,0,0.2)'
    g.fillRect(0, 0, 16, 16)
    // right face (+x)
    g.setTransform(s, -s / 2, 0, s, cx, 2 + 16 * s)
    g.drawImage(right, 0, 0)
    g.fillStyle = 'rgba(0,0,0,0.4)'
    g.fillRect(0, 0, 16, 16)
    return out.toDataURL()
  }
}

export { canvas as atlasCanvas }

/** the tiles with see-through pixels (atlasPaint.ts cutoutOf), every tile painted first */
let cutCache: Uint8Array | null = null
export const cutoutTiles = () => {
  if (cutCache) return cutCache
  paintAtlas()
  return (cutCache = cutoutOf(atlasPixels))
}
