/**
 * Snapshot interpolation for what the server moves: other players and mobs.
 *
 * Their positions arrive about 10 times a second. Chasing the newest one each frame (the old way) made
 * them surge and slow down every 100 ms: a player walking a steady 4.3 blocks/s was drawn between 1.9
 * and 7.5 blocks/s (40 % wobble from frame to frame), and their legs pulsed with it. A Track keeps the
 * last few snapshots with the time they arrived and draws the entity a little in the past (about one
 * and a half snapshot gaps: ~145 ms at 10 a second), moving evenly between the two snapshots around
 * that moment. Steady walking is drawn at a steady speed.
 *
 * - The gap between snapshots is measured (eased), so the delay follows the real update rate, and
 *   arrival jitter is filtered out (snapshots are timed on the sender's steady beat).
 * - Standing still sends nothing; when it moves again, its old place is held until one gap before the
 *   new snapshot, so it starts walking at once instead of sliding over the whole pause.
 * - A jump of more than SNAP blocks between snapshots (a teleport, a respawn) is not glided over.
 * - Fixed-size typed arrays: nothing is allocated per frame or per snapshot.
 */

/** snapshots kept (enough for the delay at any update rate up to 30 a second) */
const N = 6
/** farther than this between two snapshots: a teleport, drawn at once */
const SNAP = 8
const SNAP2 = SNAP * SNAP
/** how much a snapshot's timing follows its real arrival (the rest: the steady beat) */
const JITTER_FOLLOW = 0.05

export type Pose = { x: number; y: number; z: number; ry: number }

export class Track {
  private t = new Float64Array(N)
  private x = new Float64Array(N)
  private y = new Float64Array(N)
  private z = new Float64Array(N)
  private r = new Float64Array(N)
  /** snapshots stored, and the slot of the newest */
  private n = 0
  private head = -1
  /** the usual time between snapshots (ms), eased */
  interval = 100

  constructor(now: number, x: number, y: number, z: number, ry: number) {
    this.store(now, x, y, z, ry)
  }

  /** how far in the past to draw (ms): one and a half gaps, never under 60 */
  get delay() {
    return Math.max(60, this.interval * 1.25 + 20)
  }

  /** the newest snapshot differs from this one */
  changed(x: number, y: number, z: number, ry: number) {
    const h = this.head
    return x !== this.x[h] || y !== this.y[h] || z !== this.z[h] || ry !== this.r[h]
  }

  /** a new snapshot arrived at `now` (ms) */
  push(now: number, x: number, y: number, z: number, ry: number) {
    const h = this.head
    const gap = now - this.t[h]
    const dx = x - this.x[h]
    const dy = y - this.y[h]
    const dz = z - this.z[h]
    if (dx * dx + dy * dy + dz * dz > SNAP2) {
      // a teleport: forget the old trail, draw the new place at once
      this.n = 0
      this.store(now - this.delay - 1, x, y, z, ry)
      this.store(now, x, y, z, ry)
      return
    }
    if (gap < 1) {
      // two in one frame: the newest wins
      this.x[h] = x
      this.y[h] = y
      this.z[h] = z
      this.r[h] = ry
      return
    }
    if (gap > this.interval * 2.5) {
      // stood still (no snapshots for a while): hold the old place until one gap before this one
      this.store(now - this.interval, this.x[h], this.y[h], this.z[h], this.r[h])
      this.store(now, x, y, z, ry)
      return
    }
    this.interval += (Math.min(300, Math.max(30, gap)) - this.interval) * 0.05
    // Snapshots are sent at a steady beat (a player every ~100 ms, the simulation every 100 ms) but
    // arrive unevenly (the server batches every 50 ms; frames and the network add more): measured gaps
    // of 50 to 134 ms for moves 100 ms apart. Taking arrival times as they are turns that into speed
    // wobble, so each snapshot is timed one usual gap after the last, nudged a little towards when it
    // really came (and never far from it): the sender's own beat.
    const beat = this.t[h] + this.interval
    const t = Math.min(now + this.interval * 0.5, Math.max(now - this.interval * 0.75, beat + (now - beat) * JITTER_FOLLOW))
    this.store(t, x, y, z, ry)
  }

  private store(now: number, x: number, y: number, z: number, ry: number) {
    this.head = (this.head + 1) % N
    const h = this.head
    this.t[h] = now
    this.x[h] = x
    this.y[h] = y
    this.z[h] = z
    this.r[h] = ry
    if (this.n < N) this.n++
  }

  /** where to draw it at `now` (ms): written into `out` */
  sample(now: number, out: Pose) {
    const at = now - this.delay
    const h = this.head
    // past the newest (a late snapshot, or standing still): hold the newest
    if (at >= this.t[h] || this.n === 1) return this.copy(h, out)
    // walk back to the two snapshots around `at`
    let newer = h
    for (let k = 1; k < this.n; k++) {
      const older = (h - k + N) % N
      if (this.t[older] <= at) {
        const span = this.t[newer] - this.t[older]
        const f = span > 0 ? (at - this.t[older]) / span : 1
        out.x = this.x[older] + (this.x[newer] - this.x[older]) * f
        out.y = this.y[older] + (this.y[newer] - this.y[older]) * f
        out.z = this.z[older] + (this.z[newer] - this.z[older]) * f
        // the short way round
        let d = this.r[newer] - this.r[older]
        d = Math.atan2(Math.sin(d), Math.cos(d))
        out.ry = this.r[older] + d * f
        return out
      }
      newer = older
    }
    // older than everything kept: the oldest
    return this.copy(newer, out)
  }

  private copy(i: number, out: Pose) {
    out.x = this.x[i]
    out.y = this.y[i]
    out.z = this.z[i]
    out.ry = this.r[i]
    return out
  }
}
