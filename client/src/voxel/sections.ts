/**
 * Cave culling (like Minecraft's): each chunk is cut into 16-block sections. For every section the
 * worker works out which of its six faces connect to each other through blocks you can see through
 * (a flood fill). Each time the camera enters another section (or the terrain changes) a search goes
 * out from the camera's section: it passes through a section from one face to another only if they
 * connect, and never turns back towards the camera. Sections it never reaches are underground out of
 * sight (caves behind solid rock, the stone under a hill) and are not drawn.
 *
 * Faces: 0 +x, 1 -x, 2 +y, 3 -y, 4 +z, 5 -z. A section's connections are 15 bits, one per face pair.
 */
import { OPAQUE } from '../../../server/src/sim/blocks.ts'
import { CHUNK, HEIGHT } from '../../../server/src/sim/constants.ts'

export const SECTIONS = HEIGHT / 16
/** every face connects to every other one (an empty section; or one we know nothing about) */
export const ALL_OPEN = 0x7fff

/** bit of the pair of faces a, b */
const PAIR = new Int8Array(36).fill(-1)
{
  let n = 0
  for (let a = 0; a < 6; a++) for (let b = a + 1; b < 6; b++) PAIR[a * 6 + b] = PAIR[b * 6 + a] = n++
}
/** faces touched (6 bits) -> all their pairs' bits */
const PAIRS_OF = new Uint16Array(64)
for (let m = 0; m < 64; m++) {
  let bits = 0
  for (let a = 0; a < 6; a++) for (let b = a + 1; b < 6; b++) if (m & (1 << a) && m & (1 << b)) bits |= 1 << PAIR[a * 6 + b]
  PAIRS_OF[m] = bits
}
export const connects = (vis: number, a: number, b: number) => (vis & (1 << PAIR[a * 6 + b])) !== 0

// ------------------------------------------------------------ the worker: connections per section

const seen = new Uint8Array(4096)
const queue = new Int16Array(4096)

/** the connections of each section of a chunk (its block data: index (y << 8) | (z << 4) | x) */
export const sectionVisibility = (d: Uint16Array) => {
  const out = new Uint16Array(SECTIONS)
  for (let s = 0; s < SECTIONS; s++) {
    const base = s * 4096
    let solid = 0
    for (let i = 0; i < 4096; i++) if (OPAQUE[d[base + i]]) solid++
    if (solid === 0) {
      out[s] = ALL_OPEN
      continue
    }
    if (solid === 4096) continue
    seen.fill(0)
    let bits = 0
    for (let start = 0; start < 4096; start++) {
      if (seen[start] || OPAQUE[d[base + start]]) continue
      let head = 0
      let tail = 0
      let faces = 0
      queue[tail++] = start
      seen[start] = 1
      while (head < tail) {
        const c = queue[head++]
        const x = c & 15
        const z = (c >> 4) & 15
        const y = c >> 8
        if (x === 15) faces |= 1
        else if (x === 0) faces |= 2
        if (y === 15) faces |= 4
        else if (y === 0) faces |= 8
        if (z === 15) faces |= 16
        else if (z === 0) faces |= 32
        // (an open neighbour inside the section joins the search)
        let n = c + 1
        if (x < 15 && !seen[n] && !OPAQUE[d[base + n]]) (seen[n] = 1), (queue[tail++] = n)
        n = c - 1
        if (x > 0 && !seen[n] && !OPAQUE[d[base + n]]) (seen[n] = 1), (queue[tail++] = n)
        n = c + 256
        if (y < 15 && !seen[n] && !OPAQUE[d[base + n]]) (seen[n] = 1), (queue[tail++] = n)
        n = c - 256
        if (y > 0 && !seen[n] && !OPAQUE[d[base + n]]) (seen[n] = 1), (queue[tail++] = n)
        n = c + 16
        if (z < 15 && !seen[n] && !OPAQUE[d[base + n]]) (seen[n] = 1), (queue[tail++] = n)
        n = c - 16
        if (z > 0 && !seen[n] && !OPAQUE[d[base + n]]) (seen[n] = 1), (queue[tail++] = n)
      }
      bits |= PAIRS_OF[faces]
      if (bits === ALL_OPEN) break
    }
    out[s] = bits
  }
  return out
}

// ------------------------------------------------------------ the main thread: what the camera can see

const STEP = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1]
]
const OPPOSITE = [1, 0, 3, 2, 5, 4]

/**
 * Sections the camera can see into, around it (chunks within `r` of the camera's chunk). `visible` is
 * indexed ((dx + r) * (2r + 1) + (dz + r)) * SECTIONS + sy. `visOf` gives a chunk's connections
 * (undefined: not known yet -> open). Reuses its buffers (no allocation unless the radius grows).
 */
export class SectionCuller {
  r = -1
  side = 0
  visible = new Uint8Array(0)
  private dirs = new Uint8Array(0)
  private entry = new Int8Array(0)
  private queue = new Int32Array(0)
  private visCache: (Uint16Array | undefined)[] = []

  private resize(r: number) {
    this.r = r
    this.side = 2 * r + 1
    const n = this.side * this.side * SECTIONS
    this.visible = new Uint8Array(n)
    this.dirs = new Uint8Array(n)
    this.entry = new Int8Array(n)
    this.queue = new Int32Array(n)
    this.visCache = new Array(this.side * this.side)
  }

  /** from the camera at (x, y, z) world blocks; false: culling does not apply here (draw everything) */
  run(x: number, y: number, z: number, r: number, visOf: (cx: number, cz: number) => Uint16Array | undefined) {
    if (r !== this.r) this.resize(r)
    if (y < 0 || y >= HEIGHT) return false
    const side = this.side
    const ccx = Math.floor(x / CHUNK)
    const ccz = Math.floor(z / CHUNK)
    const csy = Math.floor(y / 16)
    for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) this.visCache[(dx + r) * side + (dz + r)] = visOf(ccx + dx, ccz + dz)
    this.visible.fill(0)
    const start = (r * side + r) * SECTIONS + csy
    this.visible[start] = 1
    this.dirs[start] = 0
    this.entry[start] = -1
    let head = 0
    let tail = 0
    this.queue[tail++] = start
    while (head < tail) {
      const s = this.queue[head++]
      const sy = s % SECTIONS
      const col = (s - sy) / SECTIONS
      const dx = Math.floor(col / side) - r
      const dz = (col % side) - r
      const vis = this.visCache[col]?.[sy] ?? ALL_OPEN
      const from = this.entry[s]
      const dirs = this.dirs[s]
      for (let d = 0; d < 6; d++) {
        // never back towards the camera; through the section only between connected faces
        if (dirs & (1 << OPPOSITE[d])) continue
        if (from >= 0 && !connects(vis, from, d)) continue
        const nx = dx + STEP[d][0]
        const ny = sy + STEP[d][1]
        const nz = dz + STEP[d][2]
        if (nx < -r || nx > r || nz < -r || nz > r || ny < 0 || ny >= SECTIONS) continue
        const n = ((nx + r) * side + (nz + r)) * SECTIONS + ny
        if (this.visible[n]) continue
        this.visible[n] = 1
        this.dirs[n] = dirs | (1 << d)
        this.entry[n] = OPPOSITE[d]
        this.queue[tail++] = n
      }
    }
    return true
  }
}
