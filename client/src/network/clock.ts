/**
 * The world time shown in multiplayer (sky, light, sun and moon, the clock).
 *
 * The server sends its time about ten times a second, but the messages come late, bunched or not at all
 * for a while (the network, a phone on mobile data, a busy server). Following each one made the sky stop
 * dead and then race to catch up. So the browser keeps its own clock: it runs at the real pace and only
 * leans toward the server's time, a little faster or slower (at most LEAN) until they agree. It never
 * stops, never goes backwards and never jumps; a big change on the server (a night slept through, which
 * happens behind the sleep fade) is taken at once.
 *
 * Where the server is: messages are only ever late, never early, so the least late of them is the best
 * guess of the server's time against ours (an offset). That guess slips down slowly (SLIP) so that a
 * server running a little slow (busy: its ticks are capped) is still followed.
 */
/** how fast the guess of the server's time may slip back between messages (seconds per second) */
const SLIP = 0.15
/** how firmly the clock leans toward the server (per second), and at most how much faster or slower than real time */
const GAIN = 0.3
const LEAN = 0.15
/** the server ahead of the guess by more than this (s; a night slept through) or behind by more than BACK: taken at once */
const AHEAD = 5
const BACK = 30

export class WorldClock {
  /** best guess of server time - local time (s) */
  private offset = 0
  /** when (local s) the guess was last brought up to date */
  private heardAt = 0
  /** the time shown, and when (local s) it was last moved on */
  private shown = 0
  private shownAt = 0

  /** start from the server's time (joining a world), nowMs = performance.now() */
  reset(time: number, nowMs: number) {
    const now = nowMs / 1000
    this.offset = time - now
    this.heardAt = now
    this.shown = time
    this.shownAt = now
  }

  /** the server's time arrived (nowMs = performance.now() when it did) */
  hear(time: number, nowMs: number) {
    const now = nowMs / 1000
    const sample = time - now
    const guess = this.offset - Math.max(0, now - this.heardAt) * SLIP
    this.heardAt = now
    if (sample - guess > AHEAD || guess - sample > BACK) this.reset(time, nowMs)
    else this.offset = Math.max(sample, guess)
  }

  /** the world time to show at nowMs (performance.now()): any number of calls a frame */
  time(nowMs: number) {
    const now = nowMs / 1000
    const dt = now - this.shownAt
    if (dt <= 0) return this.shown
    this.shownAt = now
    const err = now + this.offset - (this.shown + dt)
    if (Math.abs(err) > BACK) {
      this.shown = now + this.offset
      return this.shown
    }
    // lean toward the server: never overshooting it, never more than LEAN faster or slower than real time
    const lean = Math.max(-LEAN * dt, Math.min(LEAN * dt, err * (1 - Math.exp(-GAIN * dt))))
    this.shown += dt + lean
    return this.shown
  }
}
