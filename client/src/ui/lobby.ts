import * as THREE from 'three'
import { quality } from '../bloxity/quality'
import { MODES, type ModeDef } from '../../../server/src/sim/modes.ts'
import { TEAM_LOOKS } from '../../../server/src/sim/bedwars.ts'
import { LOBBY_Y, PORTALS, PORTAL_H, PORTAL_HALF_W } from '../../../server/src/sim/lobby.ts'
import { BED, BOARD_FONT, bigText, drawFrame, drawPixels, whenFontIn } from './boardArt'

/** the veils' shimmer: opacity round MID, SWING either way, this fast (radians a second) */
const MID = 0.5
const SWING = 0.12
const SPEED = 2.4

/**
 * The boards over the portals: a board's picture (px, HIGH; LOW: half) in the atlas, two to a row with a
 * gap round each (mipmaps never mix two), and its size on the gate (blocks): across between the marble pillars,
 * over the lintel and the marble above it, just off the wall's face (no flicker against it)
 */
const CELL_W = 480
const CELL_H = 160
const STEP_X = 512
const STEP_Y = 170
const ATLAS_W = 1024
const ATLAS_H = 512
const BOARD_W = 5
const BOARD_H = (BOARD_W * CELL_H) / CELL_W
const OFF = 0.04

/**
 * One board (CELL_W x CELL_H): an oak frame with nails, a night-blue panel with the type's colour along its top,
 * its name big in that colour between two beds, and under it its teams between the teams' colours
 */
const drawBoard = (g: CanvasRenderingContext2D, mode: ModeDef) => {
  const W = CELL_W
  const H = CELL_H
  drawFrame(g, W, H, mode.css)
  // a bed either side, heads out, and the name as big as fits between them
  drawPixels(g, BED, 20, 30, 52, 3, mode.css)
  drawPixels(g, BED, 20, W - 90, 52, 3, mode.css, true)
  bigText(g, mode.name.toUpperCase(), W / 2, 70, 64, W - 2 * 108, mode.css)
  // its teams, between their colours (half each side)
  const sub = `${mode.teams} TEAMS OF ${mode.team}`
  g.font = `22px ${BOARD_FONT}`
  g.fillStyle = '#efe6cf'
  g.fillText(sub, W / 2, 123)
  const half = mode.teams / 2
  const sw = g.measureText(sub).width
  for (let j = 0; j < half; j++) {
    const left = W / 2 - sw / 2 - 16 - (half - j) * 14
    const right = W / 2 + sw / 2 + 20 + j * 14
    for (const [x, look] of [[left, TEAM_LOOKS[j]], [right, TEAM_LOOKS[half + j]]] as const) {
      g.fillStyle = '#000'
      g.fillRect(x - 1, 117, 12, 12)
      g.fillStyle = look.css
      g.fillRect(x, 118, 10, 10)
    }
  }
}

/**
 * The lobby's look on top of its blocks (server/src/sim/lobby.ts): a glowing veil in each portal's opening, in
 * its match type's colour, and a board over each portal with the type's name. The veils are one mesh (one draw
 * call, no texture); the boards another (one draw call, one atlas drawn once: 1024 x 512, LOW 512 x 256, with
 * mipmaps). Made when the lobby is entered and freed when it is left; per frame only the veils' opacity
 * changes (nothing allocated), and on LOW not even that: the veils stand still.
 */
export default class LobbyDecor {
  constructor(scene: THREE.Scene) {
    this.scene = scene
    const n = PORTALS.length
    const pos = new Float32Array(n * 4 * 3)
    const col = new Float32Array(n * 4 * 3)
    const index: number[] = []
    const c = new THREE.Color()
    const w = PORTAL_HALF_W + 0.5
    const y0 = LOBBY_Y + 1
    const y1 = y0 + PORTAL_H
    // the boards: in front of the lintel and the marble over it (their middle: one block over the lintel)
    const bPos = new Float32Array(n * 4 * 3)
    const bUv = new Float32Array(n * 4 * 2)
    const bIndex: number[] = []
    const mid = y1 + 1
    PORTALS.forEach((p, i) => {
      const mode = MODES[p.mode]
      // the opening's middle: half way through the portal's cell
      const x = p.cx + 0.5
      const z = p.cz + 0.5
      const corners = [
        [x - p.rx * w, y0, z - p.rz * w],
        [x + p.rx * w, y0, z + p.rz * w],
        [x + p.rx * w, y1, z + p.rz * w],
        [x - p.rx * w, y1, z - p.rz * w]
      ]
      corners.forEach((v, k) => pos.set(v, (i * 4 + k) * 3))
      // brighter at the foot, deeper at the top
      c.set(mode.css)
      const foot = [Math.min(1, c.r * 1.25 + 0.15), Math.min(1, c.g * 1.25 + 0.15), Math.min(1, c.b * 1.25 + 0.15)]
      const top = [c.r * 0.7, c.g * 0.7, c.b * 0.7]
      col.set(foot, (i * 4) * 3)
      col.set(foot, (i * 4 + 1) * 3)
      col.set(top, (i * 4 + 2) * 3)
      col.set(top, (i * 4 + 3) * 3)
      index.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3)
      // the board on the plaza's side of the wall (the player walking up looks along the portal's way out:
      // their right is the portal's r), its picture's left on the left
      const fx = x - p.fx * (0.5 + OFF)
      const fz = z - p.fz * (0.5 + OFF)
      const hw = BOARD_W / 2
      const yb = mid - BOARD_H / 2
      const yt = mid + BOARD_H / 2
      bPos.set([fx - p.rx * hw, yb, fz - p.rz * hw, fx + p.rx * hw, yb, fz + p.rz * hw, fx + p.rx * hw, yt, fz + p.rz * hw, fx - p.rx * hw, yt, fz - p.rz * hw], i * 12)
      const u0 = ((i % 2) * STEP_X) / ATLAS_W
      const u1 = ((i % 2) * STEP_X + CELL_W) / ATLAS_W
      const vt = 1 - (Math.floor(i / 2) * STEP_Y) / ATLAS_H
      const vb = 1 - (Math.floor(i / 2) * STEP_Y + CELL_H) / ATLAS_H
      bUv.set([u0, vb, u1, vb, u1, vt, u0, vt], i * 8)
      bIndex.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3)
    })
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    g.setAttribute('color', new THREE.BufferAttribute(col, 3))
    g.setIndex(index)
    g.computeBoundingSphere()
    this.geometry = g
    this.material = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: MID, side: THREE.DoubleSide, depthWrite: false })
    this.mesh = new THREE.Mesh(g, this.material)
    this.mesh.matrixAutoUpdate = false
    this.mesh.renderOrder = 2
    scene.add(this.mesh)

    // the boards' atlas at the preset's size, drawn once (again once the pixel font is in, if it was not yet)
    this.fit(quality.get().name === 'LOW' ? 0.5 : 1)
    whenFontIn(() => {
      if (this.disposed) return
      this.paint()
      this.texture.needsUpdate = true
    })
    const bg = new THREE.BufferGeometry()
    bg.setAttribute('position', new THREE.BufferAttribute(bPos, 3))
    bg.setAttribute('uv', new THREE.BufferAttribute(bUv, 2))
    bg.setIndex(bIndex)
    bg.computeBoundingSphere()
    this.boardGeometry = bg
    this.boardMaterial = new THREE.MeshBasicMaterial({ map: this.texture })
    this.boards = new THREE.Mesh(bg, this.boardMaterial)
    this.boards.matrixAutoUpdate = false
    scene.add(this.boards)
    // (the preset changed in the lobby: the atlas at its size)
    this.stopQuality = quality.onChange(p => this.fit(p.name === 'LOW' ? 0.5 : 1))
  }

  private scene: THREE.Scene
  private geometry: THREE.BufferGeometry
  private material: THREE.MeshBasicMaterial
  private mesh: THREE.Mesh
  private canvas = document.createElement('canvas')
  private texture!: THREE.CanvasTexture
  /** the atlas's size against HIGH's (LOW: half) */
  private scale = 0
  private stopQuality: () => void
  private boardGeometry: THREE.BufferGeometry
  private boardMaterial: THREE.MeshBasicMaterial
  private boards: THREE.Mesh
  private disposed = false
  private t = 0

  /**
   * The atlas at size `scale` (against HIGH's): drawn, on a new texture when the size changes (a texture's GPU
   * storage is made once, at its first size), the old one freed
   */
  private fit(scale: number) {
    if (scale === this.scale) return
    this.scale = scale
    this.canvas.width = ATLAS_W * scale
    this.canvas.height = ATLAS_H * scale
    this.paint()
    const old = this.texture as THREE.CanvasTexture | undefined
    this.texture = new THREE.CanvasTexture(this.canvas)
    this.texture.anisotropy = scale < 1 ? 1 : 4
    if (this.boardMaterial) this.boardMaterial.map = this.texture
    old?.dispose()
  }

  /** every board into the atlas */
  private paint() {
    const scale = this.scale
    const g = this.canvas.getContext('2d')!
    g.setTransform(1, 0, 0, 1, 0, 0)
    g.clearRect(0, 0, this.canvas.width, this.canvas.height)
    PORTALS.forEach((p, i) => {
      g.setTransform(scale, 0, 0, scale, (i % 2) * STEP_X * scale, Math.floor(i / 2) * STEP_Y * scale)
      drawBoard(g, MODES[p.mode])
    })
    g.setTransform(1, 0, 0, 1, 0, 0)
  }

  /** once a frame (dt: seconds): the veils shimmer (LOW: they stand still) */
  update(dt: number) {
    if (quality.get().name === 'LOW') {
      if (this.material.opacity !== MID) this.material.opacity = MID
      return
    }
    this.t = (this.t + dt * SPEED) % (Math.PI * 2)
    this.material.opacity = MID + SWING * Math.sin(this.t)
  }

  /** out of the lobby: the meshes, their geometries, materials and the boards' atlas go */
  dispose() {
    this.disposed = true
    this.stopQuality()
    this.scene.remove(this.mesh, this.boards)
    this.geometry.dispose()
    this.material.dispose()
    this.boardGeometry.dispose()
    this.boardMaterial.dispose()
    this.texture.dispose()
    this.canvas.width = this.canvas.height = 0
  }
}
