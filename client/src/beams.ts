import * as THREE from 'three'
import type VoxelTerrain from './voxel'
import { B } from '../../server/src/sim/blocks.ts'
import { chunkOf } from '../../server/src/sim/voxel.ts'
import { quality } from './bloxity/quality'

/**
 * Star beacon beams (content phase 12): a column of light over every lit beacon near the player, in
 * its effect's colour, softly pulsing. Beacons are always placed by players, so they are found among
 * the world's edits (every 2 s), never by scanning chunks. At most 8 beams (MEDIUM 4, LOW 2), from a
 * pool; one shared geometry, one material per effect: nothing is created per frame.
 */
const COLORS = [0x78d2ff, 0xffd65a, 0xc88c6e, 0x6ef08c, 0xf05046, 0xf078d2]
const HEIGHT = 128
const geometry = new THREE.BoxGeometry(0.36, 1, 0.36)
geometry.translate(0, 0.5, 0)
const materials = COLORS.map(c => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false }))

export default class Beams {
  constructor(scene: THREE.Scene, terrain: VoxelTerrain) {
    this.terrain = terrain
    for (let i = 0; i < 8; i++) {
      const m = new THREE.Mesh(geometry, materials[0])
      m.visible = false
      // its matrix is worked out only while it shows (matrixAutoUpdate follows visible)
      m.matrixAutoUpdate = false
      m.frustumCulled = false
      m.renderOrder = 2
      scene.add(m)
      this.pool.push(m)
    }
  }

  terrain: VoxelTerrain
  private pool: THREE.Mesh[] = []
  private found: [number, number, number, number][] = []
  private timer = 0
  private t = 0

  update(dt: number, camX: number, camZ: number) {
    this.t += dt
    if ((this.timer -= dt) <= 0) {
      this.timer = 2
      this.scan(camX, camZ)
    }
    const q = quality.get().name
    const max = q === 'LOW' ? 2 : q === 'MEDIUM' ? 4 : 8
    const pulse = 0.38 + Math.sin(this.t * 2.2) * 0.08
    for (const m of materials) m.opacity = pulse
    for (let i = 0; i < this.pool.length; i++) {
      const mesh = this.pool[i]
      const b = i < max ? this.found[i] : undefined
      mesh.visible = mesh.matrixAutoUpdate = !!b
      if (!b) continue
      mesh.position.set(b[0] + 0.5, b[1] + 1, b[2] + 0.5)
      mesh.scale.set(1, HEIGHT - b[1] - 1, 1)
      mesh.material = materials[b[3]]
    }
  }

  /** the lit beacons among the world's edits, nearest first (within 96 blocks) */
  private scan(camX: number, camZ: number) {
    this.found.length = 0
    for (const [key, list] of this.terrain.world.chunkEdits) {
      const [cx, cz] = chunkOf(key)
      if (Math.abs(cx * 16 + 8 - camX) > 104 || Math.abs(cz * 16 + 8 - camZ) > 104) continue
      for (const [i, id] of list) {
        if (id < B.star_beacon || id >= B.star_beacon + 12 || !(id & 1)) continue
        const x = cx * 16 + (i & 15)
        const z = cz * 16 + ((i >> 4) & 15)
        const y = i >> 8
        // the edit list keeps what was set; the block may have changed since
        if (this.terrain.getBlock(x, y, z) !== id) continue
        this.found.push([x, y, z, (id - B.star_beacon) >> 1])
      }
    }
    this.found.sort((a, b) => Math.hypot(a[0] - camX, a[2] - camZ) - Math.hypot(b[0] - camX, b[2] - camZ))
  }
}
