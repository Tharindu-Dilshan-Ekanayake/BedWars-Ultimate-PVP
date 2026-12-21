import * as THREE from 'three'
import { quality } from '../bloxity/quality'
import { MODES } from '../../../server/src/sim/modes.ts'
import { LOBBY_Y, PORTALS, PORTAL_H, PORTAL_HALF_W } from '../../../server/src/sim/lobby.ts'

/** the world's floating labels (world/index.ts bwLabels: one draw call for all of them) */
type Labels = { set(i: number, text: string, color: string, x: number, y: number, z: number): void; clear(): void }

/** the veils' shimmer: opacity round MID, SWING either way, this fast (radians a second) */
const MID = 0.5
const SWING = 0.12
const SPEED = 2.4

/**
 * The lobby's look on top of its blocks (server/src/sim/lobby.ts): a glowing veil in each portal's
 * opening, in its match type's colour, and the type's name floating over it. The four veils are one mesh
 * (one draw call, no texture), the names the world's label sprites (one more). Made when the lobby is
 * entered and freed when it is left; per frame only the veils' opacity changes (nothing allocated), and
 * on LOW not even that: the veils stand still (8 triangles and 2 draw calls on every preset).
 */
export default class LobbyDecor {
  constructor(scene: THREE.Scene, labels: Labels) {
    this.scene = scene
    this.labels = labels
    const n = PORTALS.length
    const pos = new Float32Array(n * 4 * 3)
    const col = new Float32Array(n * 4 * 3)
    const index: number[] = []
    const c = new THREE.Color()
    const w = PORTAL_HALF_W + 0.5
    const y0 = LOBBY_Y + 1
    const y1 = y0 + PORTAL_H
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
      // the type's name over the portal (over its keystone), in its colour
      labels.set(i, mode.name, mode.css, x, y1 + 4.4, z)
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
  }

  private scene: THREE.Scene
  private labels: Labels
  private geometry: THREE.BufferGeometry
  private material: THREE.MeshBasicMaterial
  private mesh: THREE.Mesh
  private t = 0

  /** once a frame (dt: seconds): the veils shimmer (LOW: they stand still) */
  update(dt: number) {
    if (quality.get().name === 'LOW') {
      if (this.material.opacity !== MID) this.material.opacity = MID
      return
    }
    this.t = (this.t + dt * SPEED) % (Math.PI * 2)
    this.material.opacity = MID + SWING * Math.sin(this.t)
  }

  /** out of the lobby: the mesh, its geometry and material go (the labels' atlas goes with the world's) */
  dispose() {
    this.scene.remove(this.mesh)
    this.geometry.dispose()
    this.material.dispose()
    this.labels.clear()
  }
}
