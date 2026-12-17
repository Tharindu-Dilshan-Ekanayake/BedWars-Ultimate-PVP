/**
 * The lobby's big boards (the user, 2026-12-16: "big boards with banners like BUILD YOUR OWN THING").
 * The blocks are the world's (sim/lobby.ts LOBBY_BOARDS: steel posts and a white panel); this paints each
 * board's picture over its panel.
 *
 * Cheap by design: the pictures are painted once into one canvas (a row each, ART_ROWS rows; 512 px wide
 * on LOW, 1024 otherwise) in an idle moment after the first frame, put on the GPU there and then
 * (initTexture: not in the first frame that shows them), and drawn as ONE mesh (one draw call, its shader
 * compiled with the others while a world is entered: the mesh is in the scene from the start). Per
 * frame: a distance check and, now and then, a shade (no allocation). Unlit (MeshBasicMaterial): they
 * glow a little at night like lit billboards; the fog fades them with the land.
 */
import * as THREE from 'three'
import { LOBBY_BOARDS } from '../../../server/src/sim/lobby.ts'
import { quality } from '../bloxity/quality'

type Art = { title: string; sub: string; from: string; to: string; accent: string }
/** the pictures, by the index LOBBY_BOARDS gives each face */
const ARTS: Art[] = [
  { title: 'BUILD YOUR OWN THING', sub: 'Through the gate: one big ground for everyone', from: '#1f6fe5', to: '#18b9c8', accent: '#ffd84d' },
  { title: 'BUILD TOGETHER', sub: '8 players, one big ground', from: '#e4462d', to: '#f5a524', accent: '#fff4c2' },
  { title: 'MAKE IT BIG', sub: 'Houses, towers, cars, whole cities', from: '#7a3de6', to: '#e2459c', accent: '#ffe36b' },
  { title: 'DREAM IT. BUILD IT.', sub: 'The lobby is through the gate', from: '#129559', to: '#3fc46c', accent: '#fff7a8' }
]
const ART_ROWS = 4
/** the picture sits this far in front of its panel (blocks): no flicker against the block's face */
const LIFT = 0.02
const FONT = `'Pixelify Sans', 'Arial Black', Arial, sans-serif`

/** a box with round corners (canvas roundRect is too new for some phones) */
const roundBox = (g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) => {
  g.beginPath()
  g.moveTo(x + r, y)
  g.arcTo(x + w, y, x + w, y + h, r)
  g.arcTo(x + w, y + h, x, y + h, r)
  g.arcTo(x, y + h, x, y, r)
  g.arcTo(x, y, x + w, y, r)
  g.closePath()
}

/** a little block seen from above a corner: grass on top, earth on the sides */
const cube = (g: CanvasRenderingContext2D, cx: number, cy: number, s: number, top: string, left: string, right: string) => {
  const h = s / 2
  g.fillStyle = top
  g.beginPath()
  g.moveTo(cx, cy - s)
  g.lineTo(cx + s, cy - h)
  g.lineTo(cx, cy)
  g.lineTo(cx - s, cy - h)
  g.closePath()
  g.fill()
  g.fillStyle = left
  g.beginPath()
  g.moveTo(cx - s, cy - h)
  g.lineTo(cx, cy)
  g.lineTo(cx, cy + s)
  g.lineTo(cx - s, cy + h)
  g.closePath()
  g.fill()
  g.fillStyle = right
  g.beginPath()
  g.moveTo(cx + s, cy - h)
  g.lineTo(cx, cy)
  g.lineTo(cx, cy + s)
  g.lineTo(cx + s, cy + h)
  g.closePath()
  g.fill()
}

/** one picture in the canvas row from y0 (W wide, W / 4 high) */
const paintArt = (g: CanvasRenderingContext2D, a: Art, y0: number, W: number) => {
  const s = W / 1024
  const H = W / 4
  const bg = g.createLinearGradient(0, y0, W, y0 + H)
  bg.addColorStop(0, a.from)
  bg.addColorStop(1, a.to)
  g.fillStyle = bg
  g.fillRect(0, y0, W, H)
  // faint squares drifting across (blocks), and a row of blocks along the foot
  g.fillStyle = 'rgba(255, 255, 255, 0.09)'
  for (let i = 0; i < 12; i++) {
    const size = (28 + ((i * 37) % 46)) * s
    g.fillRect(((i * 211 + 40) % 960) * s, y0 + ((i * 97 + 20) % 150) * s, size, size)
  }
  g.fillStyle = 'rgba(0, 0, 0, 0.12)'
  for (let x = 0, i = 0; x < W; x += 32 * s, i++) {
    const tall = (2 + ((i * 7) % 3)) * 12 * s
    g.fillRect(x, y0 + H - tall, 30 * s, tall)
  }
  // the frame: a dark edge and a white line inside it
  g.lineWidth = 14 * s
  g.strokeStyle = 'rgba(10, 16, 40, 0.55)'
  g.strokeRect(7 * s, y0 + 7 * s, W - 14 * s, H - 14 * s)
  g.lineWidth = 4 * s
  g.strokeStyle = 'rgba(255, 255, 255, 0.9)'
  g.strokeRect(22 * s, y0 + 22 * s, W - 44 * s, H - 44 * s)
  // the title: as big as fits, white with a dark outline and a drop shadow
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.lineJoin = 'round'
  // (text grows with its size: one measure finds the size that fits; a font change per try was most of
  // a picture's time on a slow phone)
  let size = 120 * s
  g.font = `${size}px ${FONT}`
  const wide = g.measureText(a.title).width
  if (wide > 900 * s) {
    size = Math.max(30 * s, Math.floor(((size * 900 * s) / wide) * 0.98))
    g.font = `${size}px ${FONT}`
  }
  const ty = y0 + 104 * s
  g.fillStyle = 'rgba(0, 0, 0, 0.3)'
  g.fillText(a.title, W / 2 + 7 * s, ty + 7 * s)
  g.lineWidth = 12 * s
  g.strokeStyle = '#151a33'
  g.strokeText(a.title, W / 2, ty)
  g.fillStyle = '#ffffff'
  g.fillText(a.title, W / 2, ty)
  // the line under it, on a dark pill, a little block either side
  g.font = `${36 * s}px ${FONT}`
  const w = g.measureText(a.sub).width
  const py = y0 + 192 * s
  g.fillStyle = 'rgba(10, 16, 40, 0.42)'
  roundBox(g, W / 2 - w / 2 - 26 * s, py - 26 * s, w + 52 * s, 52 * s, 26 * s)
  g.fill()
  g.fillStyle = a.accent
  g.fillText(a.sub, W / 2, py + 2 * s)
  for (const side of [-1, 1]) cube(g, W / 2 + side * (w / 2 + 62 * s), py + 2 * s, 20 * s, '#7ccf4a', '#8a5a33', '#6b4426')
}

export default class LobbyBoards {
  readonly mesh: THREE.Mesh
  private canvas = document.createElement('canvas')
  private texture: THREE.CanvasTexture
  private material: THREE.MeshBasicMaterial
  private painted = false
  private shade = 1
  private renderer: THREE.WebGLRenderer | null = null
  /** the latest painting (a new size while one is on its way: the older stops) */
  private drawing = 0

  constructor(scene: THREE.Scene) {
    // the texture from the start (the shader is compiled with a map), painted later
    this.canvas.width = this.canvas.height = 4
    this.texture = new THREE.CanvasTexture(this.canvas)
    this.material = new THREE.MeshBasicMaterial({ map: this.texture, fog: true })
    // a quad per picture, its corners as the one looking at it sees them: bottom-left, bottom-right,
    // top-right, top-left (counter-clockwise: the front)
    const pos: number[] = []
    const uv: number[] = []
    const index: number[] = []
    for (const b of LOBBY_BOARDS)
      for (const [dir, art] of b.faces) {
        const y0 = b.y
        const y1 = b.y + b.h
        let c: number[]
        if (dir === 2) {
          const z = b.z + 1 + LIFT
          c = [b.x, y0, z, b.x + b.w, y0, z, b.x + b.w, y1, z, b.x, y1, z]
        } else if (dir === 0) {
          const z = b.z - LIFT
          c = [b.x + b.w, y0, z, b.x, y0, z, b.x, y1, z, b.x + b.w, y1, z]
        } else if (dir === 1) {
          const x = b.x + 1 + LIFT
          c = [x, y0, b.z + b.w, x, y0, b.z, x, y1, b.z, x, y1, b.z + b.w]
        } else {
          const x = b.x - LIFT
          c = [x, y0, b.z, x, y0, b.z + b.w, x, y1, b.z + b.w, x, y1, b.z]
        }
        const v0 = pos.length / 3
        pos.push(...c)
        // (the canvas is flipped: v 1 is its top row)
        const top = 1 - art / ART_ROWS
        const bottom = 1 - (art + 1) / ART_ROWS
        uv.push(0, bottom, 1, bottom, 1, top, 0, top)
        index.push(v0, v0 + 1, v0 + 2, v0, v0 + 2, v0 + 3)
      }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
    g.setIndex(index)
    this.mesh = new THREE.Mesh(g, this.material)
    this.mesh.visible = false
    this.mesh.matrixAutoUpdate = false
    scene.add(this.mesh)
  }

  /**
   * paint the pictures (the game's font first, 3 s at most) and put them on the GPU: once, after the
   * first frame; again only when the graphics preset moves to or from LOW (512 / 1024 px)
   */
  async paint(renderer: THREE.WebGLRenderer) {
    if (this.renderer) return
    this.renderer = renderer
    try {
      await Promise.race([document.fonts?.load(`100px 'Pixelify Sans'`), new Promise(resolve => setTimeout(resolve, 3000))])
    } catch {
      // (the fallback font)
    }
    this.draw()
    quality.onChange(() => {
      if (this.width() !== this.canvas.width) this.draw()
    })
  }

  private width() {
    return quality.get().name === 'LOW' ? 512 : 1024
  }

  /** one picture per task (all at once was 130 ms in one piece on a slow phone), then the GPU copy */
  private draw() {
    const renderer = this.renderer
    if (!renderer) return
    const W = this.width()
    const low = W < 1024
    this.canvas.width = W
    this.canvas.height = (W / 4) * ART_ROWS
    const g = this.canvas.getContext('2d')
    if (!g) return
    const drawing = ++this.drawing
    let k = 0
    const next = () => {
      if (drawing !== this.drawing) return
      paintArt(g, ARTS[k], (k * W) / 4, W)
      if (++k < ARTS.length) {
        setTimeout(next, 0)
        return
      }
      // a new size: three makes the GPU copy anew
      this.texture.dispose()
      this.texture.anisotropy = low ? 1 : Math.min(4, renderer.capabilities.getMaxAnisotropy())
      this.texture.needsUpdate = true
      renderer.initTexture(this.texture)
      this.painted = true
    }
    next()
  }

  /**
   * Per frame: shown in a Build Ground world within sight of the lobby (x, z: the camera; radius: the
   * view distance in chunks), a little dimmer by night (daylight 0..1). Nothing allocated.
   */
  update(x: number, z: number, ground: boolean, radius: number, daylight: number) {
    const far = radius * 16 + 48
    const on = this.painted && ground && x * x + z * z < far * far
    if (on !== this.mesh.visible) this.mesh.visible = on
    if (!on) return
    const shade = 0.8 + 0.2 * daylight
    if (Math.abs(shade - this.shade) > 0.02) {
      this.shade = shade
      this.material.color.setScalar(shade)
    }
  }
}
