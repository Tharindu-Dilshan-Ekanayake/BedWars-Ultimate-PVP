/**
 * Soaked Moss drips (looks only, this browser): now and then a drop falls from the underside of a Soaked
 * Moss block near the camera (air under it) and plinks where it lands, if near enough to hear. The blocks
 * are found once a second among the edits of the 3 x 3 chunks round the camera (Soaked Moss is always an
 * edit: put down, or made by drinking), at most MAX_SPOTS of them within RANGE. Off with the particles
 * (the LOW preset, or particles off). No allocation per frame.
 */
import { B } from '../../../server/src/sim/blocks.ts'
import { CHUNK } from '../../../server/src/sim/constants.ts'
import { chunkKey } from '../../../server/src/sim/voxel.ts'

/** how far from the camera a dripping block may be (blocks) */
const RANGE = 16
/** dripping blocks looked after at most */
const MAX_SPOTS = 48
/** seconds between one block's drops, on average */
const EVERY = 2.2
/** a landing drop is heard this near (blocks) */
const HEAR = 7
/** plinks waiting for their drops to land, at most */
const MAX_PLINKS = 8
/** how far down a drop's landing is looked for (blocks); further, no plink */
const MAX_FALL = 12
/** the particles' pull (particles/index.ts GRAVITY): a drop's fall time */
const GRAVITY = 16

type Terrain = { world: { chunkEdits: Map<number, Map<number, number>> }; getBlock(x: number, y: number, z: number): number }
type Drops = {
  /** sparks, motes and drops are on (MEDIUM / HIGH, particles not off) */
  readonly motesOn: boolean
  /** one drop falling from (x, y, z), gone after `life` seconds */
  drip(x: number, y: number, z: number, life: number): void
}

export default class Drips {
  private readonly spots = new Int32Array(MAX_SPOTS * 3)
  private count = 0
  private scanIn = 0
  private clock = 0
  private readonly plinkAt = new Float64Array(MAX_PLINKS)
  private readonly plinkPos = new Float32Array(MAX_PLINKS * 3)
  private plinks = 0
  // the scan's chunk corner and eye (read by visit)
  private baseX = 0
  private baseZ = 0
  private eyeX = 0
  private eyeY = 0
  private eyeZ = 0

  constructor(
    private readonly terrain: Terrain,
    private readonly drops: Drops,
    private readonly plink: (x: number, y: number, z: number) => void
  ) {}

  /** each frame: the eye at (ex, ey, ez); `active` false (menus, the title) stops new drops */
  update(dt: number, ex: number, ey: number, ez: number, active: boolean) {
    this.clock += dt
    // the plinks whose drops have landed
    for (let i = 0; i < this.plinks; ) {
      if (this.plinkAt[i] > this.clock) {
        i++
        continue
      }
      this.plink(this.plinkPos[i * 3], this.plinkPos[i * 3 + 1], this.plinkPos[i * 3 + 2])
      const last = --this.plinks
      this.plinkAt[i] = this.plinkAt[last]
      this.plinkPos[i * 3] = this.plinkPos[last * 3]
      this.plinkPos[i * 3 + 1] = this.plinkPos[last * 3 + 1]
      this.plinkPos[i * 3 + 2] = this.plinkPos[last * 3 + 2]
    }
    if (!active || !this.drops.motesOn) {
      this.count = 0
      this.scanIn = 0
      return
    }
    if ((this.scanIn -= dt) <= 0) {
      this.scanIn = 1
      this.scan(ex, ey, ez)
    }
    const chance = dt / EVERY
    const get = this.terrain
    for (let k = 0; k < this.count; k++) {
      if (Math.random() >= chance) continue
      const x = this.spots[k * 3]
      const y = this.spots[k * 3 + 1]
      const z = this.spots[k * 3 + 2]
      // still Soaked Moss with air under it (squeezed, dried or broken since the scan: no drop)
      if (get.getBlock(x, y, z) !== B.soaked_moss || get.getBlock(x, y - 1, z) !== B.air) continue
      const px = x + 0.15 + Math.random() * 0.7
      const pz = z + 0.15 + Math.random() * 0.7
      const top = y - 0.04
      // where it lands: on the first block under it that is not air (the drop rests there a moment)
      let ly = y - 1
      while (ly > y - MAX_FALL && ly > 1 && get.getBlock(x, ly - 1, z) === B.air) ly--
      const fall = Math.sqrt((2 * Math.max(0.05, top - ly)) / GRAVITY)
      this.drops.drip(px, top, pz, fall + 0.3)
      if (ly <= y - MAX_FALL || this.plinks >= MAX_PLINKS) continue
      if ((px - ex) * (px - ex) + (ly - ey) * (ly - ey) + (pz - ez) * (pz - ez) > HEAR * HEAR) continue
      const i = this.plinks++
      this.plinkAt[i] = this.clock + fall
      this.plinkPos[i * 3] = px
      this.plinkPos[i * 3 + 1] = ly
      this.plinkPos[i * 3 + 2] = pz
    }
  }

  /** the Soaked Moss near the eye, from the edits of the 3 x 3 chunks round it */
  private scan(ex: number, ey: number, ez: number) {
    this.count = 0
    this.eyeX = ex
    this.eyeY = ey
    this.eyeZ = ez
    const cx = Math.floor(ex / CHUNK)
    const cz = Math.floor(ez / CHUNK)
    const edits = this.terrain.world.chunkEdits
    for (let dx = -1; dx <= 1; dx++)
      for (let dz = -1; dz <= 1; dz++) {
        const list = edits.get(chunkKey(cx + dx, cz + dz))
        if (!list) continue
        this.baseX = (cx + dx) * CHUNK
        this.baseZ = (cz + dz) * CHUNK
        list.forEach(this.visit)
      }
  }

  private readonly visit = (id: number, i: number) => {
    if (id !== B.soaked_moss || this.count >= MAX_SPOTS) return
    const x = this.baseX + (i & 15)
    const y = i >> 8
    const z = this.baseZ + ((i >> 4) & 15)
    const dx = x + 0.5 - this.eyeX
    const dy = y + 0.5 - this.eyeY
    const dz = z + 0.5 - this.eyeZ
    if (dx * dx + dy * dy + dz * dz > RANGE * RANGE) return
    this.spots[this.count * 3] = x
    this.spots[this.count * 3 + 1] = y
    this.spots[this.count * 3 + 2] = z
    this.count++
  }
}
