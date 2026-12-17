/**
 * Build Ground: the bar at the top middle in play (nothing of the game's at the top left: Boxity's menu). Its first button takes the player between the lobby and
 * the ground the room builds on: "Build Ground" (through the gate) while they are off it, "Lobby" while on
 * it (the same as the Home key, H). "Invite", in a private room: its code to send to friends (ui/friends).
 * In the local lobby (no room yet) a line saying how joining one goes stands in for them.
 * Plain DOM, changed only when the place, the room or visibility changes: nothing per frame.
 */
export default class GroundBar {
  constructor(onGo: () => void, onInvite: () => void) {
    this.bar.className = 'ground-bar hidden'
    this.go.type = 'button'
    this.go.className = 'ground-btn'
    this.invite.type = 'button'
    this.invite.className = 'ground-btn ground-invite hidden'
    this.invite.title = 'Invite friends: the room code to send them'
    this.invite.innerHTML = '<i class="ground-invite-icon"></i><span>Invite</span>'
    for (const [b, run] of [
      [this.go, onGo],
      [this.invite, onInvite]
    ] as const) {
      // (a tap here is not a look or a tap on the world under it)
      b.addEventListener('pointerdown', e => e.stopPropagation())
      b.addEventListener('touchstart', e => e.stopPropagation(), { passive: true })
      b.addEventListener('click', e => {
        e.stopPropagation()
        run()
      })
    }
    this.status.className = 'ground-status hidden'
    this.status.setAttribute('aria-live', 'polite')
    this.bar.append(this.status, this.go, this.invite)
    document.body.appendChild(this.bar)
    this.paint()
  }

  private readonly bar = document.createElement('div')
  readonly go = document.createElement('button')
  private readonly invite = document.createElement('button')
  private readonly status = document.createElement('div')
  private statusText = ''
  private shown = false
  private onGround = false
  private code = ''

  /** whether the bar is up: play on screen in a Build Ground room */
  set(shown: boolean) {
    if (shown === this.shown) return
    this.shown = shown
    this.bar.classList.toggle('hidden', !shown)
  }

  /** is the player on the ground now? (asked every frame: the DOM changes only when the answer does) */
  setOnGround(on: boolean) {
    if (on === this.onGround) return
    this.onGround = on
    this.paint()
  }

  private paint() {
    const on = this.onGround
    this.go.classList.toggle('to-lobby', on)
    this.go.title = on ? 'Back to the lobby' : 'Through the gate onto the Build Ground'
    this.go.innerHTML = on ? '<i class="ground-lobby-icon"></i><span>Lobby</span>' : '<i class="ground-build-icon"></i><span>Build Ground</span>'
  }

  /** the local lobby: how joining a room goes, in place of the buttons ('' : in a room, the buttons back) */
  setStatus(text: string) {
    if (text === this.statusText) return
    const was = this.statusText
    this.statusText = text
    if (text) this.status.textContent = text
    if (!was !== !text) {
      this.status.classList.toggle('hidden', !text)
      this.go.classList.toggle('hidden', !!text)
      this.invite.classList.toggle('hidden', !!text || !this.code)
    }
  }

  /** the private room's code ('' : not a private room, no Invite button) */
  setInvite(code: string) {
    if (code === this.code) return
    this.code = code
    this.invite.classList.toggle('hidden', !code || !!this.statusText)
  }
}
