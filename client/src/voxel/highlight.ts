/**
 * Block selection outline + mining crack overlay (2 draw calls at most).
 * The outline and the cracks fit the block's own shape (a slab, a torch, a lantern on its stand), not
 * always the whole cell: the cracks lie on the faces of the block's own boxes (a stair's two steps, never
 * the empty corner of its cell; plants and torches show none, they break at once). Crack lines branch out
 * from near the middle, a pixel clear of the edges, and grow with each stage while the face darkens a
 * little; each dig makes them flash darker for a moment. When the block breaks it is simply gone (its
 * pieces are the particles'). The crack stages are drawn procedurally (no texture files).
 */
import * as THREE from 'three'
import { COLLIDE_TOP, RENDER, RENDER_CROP, RENDER_CROSS, RENDER_LOW, RENDER_SHAPE, RENDER_TORCH } from '../../../server/src/sim/blocks.ts'
import { SHAPE_KIND, shapeBoxes } from '../../../server/src/sim/shapes.ts'

const STAGES = 10
/** a dig's flash: how much darker the cracks get, and how fast it settles (s) */
const OPACITY = 0.8
const FLASH = 0.2
const FLASH_TIME = 0.14

/**
 * the crack stages: crack lines branch out from near the middle of the face (deterministic) and grow
 * longer with each stage, more branches joining. Dark lines (side branches a little fainter; the main ones
 * with a faint light edge below, so they read on dark stone too) over a face that darkens with the stages. They stay a pixel inside the face: nothing reaches the block's edges
 * (or the next stage's rows of the strip)
 */
const crackCanvas = () => {
  const c = document.createElement('canvas')
  c.width = 16
  c.height = 16 * STAGES
  const g = c.getContext('2d')!
  let s = 1234567
  const rnd = () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff
    return s / 0x7fffffff
  }
  // each path: the pixels it walks through, and the stage it starts growing at
  type Path = { px: [number, number][]; from: number; branch: boolean }
  const paths: Path[] = []
  const walk = (x: number, y: number, a: number, len: number, from: number, branch: boolean) => {
    const px: [number, number][] = []
    let fx = x + 0.5
    let fy = y + 0.5
    for (let k = 0; k < len; k++) {
      a += (rnd() - 0.5) * 0.9
      fx += Math.cos(a)
      fy += Math.sin(a)
      const ix = Math.floor(fx)
      const iy = Math.floor(fy)
      if (ix < 1 || iy < 1 || ix > 14 || iy > 14) break
      px.push([ix, iy])
      // a branch now and then, starting a little later
      if (k > 1 && rnd() < 0.16 && paths.length < 22) walk(ix, iy, a + (rnd() < 0.5 ? 1 : -1) * (0.6 + rnd() * 0.6), 2 + Math.floor(rnd() * 5), from + 2 + Math.floor(rnd() * 3), true)
    }
    paths.push({ px, from, branch })
  }
  const cx = 7 + Math.floor(rnd() * 2)
  const cy = 7 + Math.floor(rnd() * 2)
  const arms = 5
  for (let i = 0; i < arms; i++) walk(cx, cy, (i / arms) * Math.PI * 2 + rnd() * 0.8, 6 + Math.floor(rnd() * 5), i % 2, false)
  for (let stage = 0; stage < STAGES; stage++) {
    const y0 = stage * 16
    // 2: a main crack, 1: a side branch
    const on = new Uint8Array(256)
    for (const p of paths) {
      // how far along this path has cracked by this stage
      const grown = (stage - p.from + 1) / (STAGES - p.from)
      const n = Math.ceil(Math.max(0, Math.min(1, grown)) * p.px.length)
      for (let k = 0; k < n; k++) {
        const i = p.px[k][1] * 16 + p.px[k][0]
        on[i] = Math.max(on[i], p.branch ? 1 : 2)
      }
    }
    on[cy * 16 + cx] = 2
    // the face darkens as it nears breaking: all of it, edge to edge. (Kept a pixel inside the edges, the
    // darker square in a light frame on every face looked like a smaller box inside the block.)
    g.fillStyle = `rgba(0,0,0,${(0.025 * stage).toFixed(3)})`
    g.fillRect(0, y0, 16, 16)
    g.fillStyle = 'rgba(255,255,255,0.18)'
    for (let i = 0; i < 256; i++) if (on[i] === 2 && i < 224 && !on[i + 16]) g.fillRect(i & 15, y0 + (i >> 4) + 1, 1, 1)
    for (let i = 0; i < 256; i++) {
      if (!on[i]) continue
      g.fillStyle = on[i] === 2 ? 'rgba(18,14,10,0.85)' : 'rgba(18,14,10,0.55)'
      g.fillRect(i & 15, y0 + (i >> 4), 1, 1)
    }
  }
  return c
}

/** the most boxes the cracks follow (a shape with more gets the first ones) */
const MAX_BOXES = 8
/** a box face: its two in-face directions u, v (u x v points out) and the outward normal n */
const FACES = [
  [0, 0, -1, 0, 1, 0, 1, 0, 0],
  [0, 0, 1, 0, 1, 0, -1, 0, 0],
  [1, 0, 0, 0, 0, -1, 0, 1, 0],
  [1, 0, 0, 0, 0, 1, 0, -1, 0],
  [1, 0, 0, 0, 1, 0, 0, 0, 1],
  [-1, 0, 0, 0, 1, 0, 0, 0, -1]
]
const CORNERS = [0, 0, 1, 0, 1, 1, 0, 1]
const scratchBoxes: number[] = []

/**
 * the boxes a block shows in its cell (x0 y0 z0 x1 y1 z1 each, 0..1) into `out`, and whether it gets
 * cracks: a shape's own boxes, a low block's slab, a full cube; a plant's / torch's box (outline only)
 */
const boxesOf = (id: number, x: number, y: number, z: number, get: (x: number, y: number, z: number) => number, out: number[]) => {
  const r = RENDER[id]
  out.length = 0
  if (r === RENDER_SHAPE || SHAPE_KIND[id]) {
    scratchBoxes.length = 0
    shapeBoxes(id, x, y, z, get, false, scratchBoxes)
    if (scratchBoxes.length) {
      for (const v of scratchBoxes) out.push(v / 16)
      return true
    }
  }
  if (r === RENDER_CROSS || r === RENDER_CROP) out.push(0.125, 0, 0.125, 0.875, 0.8, 0.875)
  else if (r === RENDER_TORCH) out.push(0.375, 0, 0.375, 0.625, 0.65, 0.625)
  else if (r === RENDER_LOW) out.push(0, 0, 0, 1, Math.max(0.0625, COLLIDE_TOP[id] || 0.5625), 1)
  else out.push(0, 0, 0, 1, 1, 1)
  return r !== RENDER_CROSS && r !== RENDER_CROP && r !== RENDER_TORCH
}

export default class BlockHighlight {
  constructor(
    scene: THREE.Scene,
    private readonly get: (x: number, y: number, z: number) => number = () => 0
  ) {
    // a unit box from 0 to 1: placed and scaled to the block's bounds
    const box = new THREE.BoxGeometry(1, 1, 1)
    box.translate(0.5, 0.5, 0.5)
    this.outline = new THREE.LineSegments(
      new THREE.EdgesGeometry(box),
      new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.45 })
    )
    this.outline.visible = false
    this.outline.matrixAutoUpdate = false
    scene.add(this.outline)

    const tex = new THREE.CanvasTexture(crackCanvas())
    tex.magFilter = THREE.NearestFilter
    tex.minFilter = THREE.NearestFilter
    tex.generateMipmaps = false
    tex.flipY = false
    tex.repeat.set(1, 1 / STAGES)
    this.crackTexture = tex
    // the faces of up to MAX_BOXES boxes, written when the target changes (no new buffers)
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_BOXES * 24 * 3), 3))
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(MAX_BOXES * 24 * 2), 2))
    const index = new Uint16Array(MAX_BOXES * 36)
    for (let q = 0; q < MAX_BOXES * 6; q++) index.set([q * 4, q * 4 + 1, q * 4 + 2, q * 4, q * 4 + 2, q * 4 + 3], q * 6)
    g.setIndex(new THREE.BufferAttribute(index, 1))
    this.crack = new THREE.Mesh(
      g,
      new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        opacity: OPACITY,
        depthWrite: false,
        // drawn on the block's own faces, pulled towards the camera in depth only (no bigger box)
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -4
      })
    )
    this.crack.visible = false
    this.crack.matrixAutoUpdate = false
    this.crack.frustumCulled = false
    scene.add(this.crack)
  }

  outline: THREE.LineSegments
  crack: THREE.Mesh
  crackTexture: THREE.CanvasTexture
  private key = ''
  private boxes: number[] = []
  /** the target block gets cracks (not a plant or a torch) */
  private cracks = true
  private pulseAt = -1e9

  /** the empty cell outlined last (ghost): where the bridge assist puts the held block */
  private gx = NaN
  private gy = NaN
  private gz = NaN

  /** outline the empty cell (x, y, z) where a block will go (the bridge assist: control/index.ts); no cracks */
  ghost(x: number, y: number, z: number) {
    this.outline.visible = true
    this.crack.visible = false
    this.key = ''
    if (x === this.gx && y === this.gy && z === this.gz) return
    this.gx = x
    this.gy = y
    this.gz = z
    const e = 0.002
    this.outline.position.set(x - e, y - e, z - e)
    this.outline.scale.set(1 + 2 * e, 1 + 2 * e, 1 + 2 * e)
    this.outline.updateMatrix()
  }

  /** show the outline around block (x, y, z), or hide it (its bounds are worked out when it changes) */
  set(x: number, y: number, z: number, visible: boolean) {
    this.gx = NaN
    this.outline.visible = visible
    if (!visible) {
      this.crack.visible = false
      this.key = ''
      return
    }
    const id = this.get(x, y, z)
    const key = `${x},${y},${z},${id}`
    if (key === this.key) return
    this.key = key
    const boxes = this.boxes
    this.cracks = boxesOf(id, x, y, z, this.get, boxes)
    // the outline goes round all of them
    let x0 = 1, y0 = 1, z0 = 1, x1 = 0, y1 = 0, z1 = 0
    for (let k = 0; k < boxes.length; k += 6) {
      x0 = Math.min(x0, boxes[k]); y0 = Math.min(y0, boxes[k + 1]); z0 = Math.min(z0, boxes[k + 2])
      x1 = Math.max(x1, boxes[k + 3]); y1 = Math.max(y1, boxes[k + 4]); z1 = Math.max(z1, boxes[k + 5])
    }
    const e = 0.002
    this.outline.position.set(x + x0 - e, y + y0 - e, z + z0 - e)
    this.outline.scale.set(x1 - x0 + 2 * e, y1 - y0 + 2 * e, z1 - z0 + 2 * e)
    this.outline.updateMatrix()
    this.crack.position.set(x, y, z)
    this.crack.updateMatrix()
    if (this.cracks) this.writeCracks()
  }

  /** the cracks' faces: every face of every box, the strip's picture laid on as if on the whole cell */
  private writeCracks() {
    const g = this.crack.geometry
    const pos = g.attributes.position as THREE.BufferAttribute
    const uv = g.attributes.uv as THREE.BufferAttribute
    const P = pos.array as Float32Array
    const T = uv.array as Float32Array
    const n = Math.min(MAX_BOXES, this.boxes.length / 6)
    let p = 0
    let t = 0
    for (let k = 0; k < n; k++) {
      const lo = k * 6
      for (const f of FACES) {
        for (let c = 0; c < 8; c += 2) {
          const a = CORNERS[c]
          const b = CORNERS[c + 1]
          let tu = 0
          let tv = 0
          for (let ax = 0; ax < 3; ax++) {
            const min = this.boxes[lo + ax]
            const max = this.boxes[lo + 3 + ax]
            let v: number
            if (f[6 + ax]) v = f[6 + ax] > 0 ? max : min
            else if (f[ax]) {
              v = f[ax] > 0 ? min + (max - min) * a : max - (max - min) * a
              tu = f[ax] > 0 ? v : 1 - v
            } else {
              v = f[3 + ax] > 0 ? min + (max - min) * b : max - (max - min) * b
              tv = f[3 + ax] > 0 ? 1 - v : v
            }
            P[p++] = v
          }
          T[t++] = tu
          T[t++] = tv
        }
      }
    }
    pos.needsUpdate = true
    uv.needsUpdate = true
    g.setDrawRange(0, n * 36)
  }

  /** a dig: the cracks flash darker and settle */
  pulse() {
    this.pulseAt = performance.now()
  }

  /** mining progress 0..1 (0 hides the cracks) */
  setProgress(p: number) {
    if (p <= 0 || !this.outline.visible || !this.cracks) {
      this.crack.visible = false
      return
    }
    const stage = Math.min(STAGES - 1, Math.floor(p * STAGES))
    this.crackTexture.offset.y = stage / STAGES
    this.crack.visible = true
    const since = (performance.now() - this.pulseAt) / 1000
    const mat = this.crack.material as THREE.MeshBasicMaterial
    mat.opacity = since < FLASH_TIME ? OPACITY + FLASH * Math.sin((since / FLASH_TIME) * Math.PI) : OPACITY
  }
}
