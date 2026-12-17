/**
 * Build Ground with friends (loaded when one of its panels first opens: ui/index.ts import()):
 * - With Friends (the pause menu): the player's own private room (only those with its code come in, up to 8),
 *   or a friend's room by its code
 * - Invite (in a private room): the player's Boxity friends, each with an Invite button (Boxity tells them and
 *   brings them into this room), and the room's code and link to send, copied or shared
 * Plain DOM in the busy panel's box, made once; nothing per frame. (It imports nothing: what it needs
 * comes from the host, so the first chunk and this one share no module, and no third chunk is split off.)
 */
export type RoomCode = { worldId: string; invite?: string }

const div = (className: string, text = '') => {
  const d = document.createElement('div')
  d.className = className
  d.textContent = text
  return d
}
const button = (text: string, run: () => void) => {
  const b = document.createElement('button')
  b.type = 'button'
  b.className = 'button'
  b.textContent = text
  b.addEventListener('click', run)
  return b
}
/** a touch screen: no typing box focused by itself (the keyboard would cover the panel) */
const coarse = () => matchMedia('(pointer: coarse)').matches

/** the dark backdrop and box (the busy panel's look); a tap outside the box or Escape closes it */
class Panel {
  readonly el = document.createElement('div')
  readonly box = div('busy-box friends-box')
  private shown = false
  constructor(
    title: string,
    private closed: () => void
  ) {
    this.el.className = 'busy-panel friends-panel hidden'
    this.box.setAttribute('role', 'dialog')
    this.box.setAttribute('aria-modal', 'true')
    this.box.append(div('busy-title', title))
    this.el.append(this.box)
    // (taps and keys here are not the game's)
    this.el.addEventListener('pointerdown', e => e.stopPropagation())
    this.el.addEventListener('touchstart', e => e.stopPropagation(), { passive: true })
    this.el.addEventListener('keydown', e => {
      e.stopPropagation()
      if (e.key === 'Escape') this.hide()
    })
    this.el.addEventListener('click', e => e.target === this.el && this.hide())
    document.body.appendChild(this.el)
  }
  show() {
    this.shown = true
    this.el.classList.remove('hidden')
  }
  hide() {
    if (!this.shown) return
    this.shown = false
    this.el.classList.add('hidden')
    this.closed()
  }
}

export type FriendsHost = {
  /** the player's own private room's code ('' : none made yet) */
  myRoom(): string
  /** what was typed as a room code (network/api parseWorldCode); null: not one */
  parseCode(text: string): RoomCode | null
  /** into the player's own private room (made the first time), then the Invite panel */
  openMine(): void
  /** into a friend's room by its code */
  joinCode(code: RoomCode): void
  /** closed without going anywhere */
  onClose(): void
}

/** the pause menu's With Friends: a private room of the player's own, or a friend's by its code */
export class FriendsPanel {
  private panel: Panel
  private make: HTMLButtonElement
  private input: HTMLInputElement
  private error = div('friends-error')
  private going = false

  constructor(private host: FriendsHost) {
    this.panel = new Panel('Play with Friends', () => !this.going && host.onClose())
    this.make = button('', () => this.go(() => host.openMine()))
    const form = document.createElement('form')
    form.className = 'friends-join'
    form.innerHTML =
      '<input maxlength="12" autocomplete="off" autocapitalize="characters" spellcheck="false" enterkeyhint="go" aria-label="Room code" placeholder="Code, like W05-7KQ" />' +
      '<button class="button" type="submit">Join</button>'
    this.input = form.querySelector('input')!
    this.input.addEventListener('input', () => (this.error.textContent = ''))
    form.addEventListener('submit', e => {
      e.preventDefault()
      const code = host.parseCode(this.input.value)
      if (!code) {
        this.error.textContent = 'Type the code your friend sent you, like W05-7KQ'
        this.input.focus()
        return
      }
      this.go(() => host.joinCode(code))
    })
    this.panel.box.append(
      this.make,
      div('friends-note', 'Your own private room: only friends with its code can come in. Up to 8 builders on one big ground.'),
      div('friends-or', "Or join a friend's room:"),
      form,
      this.error,
      button('Cancel', () => this.panel.hide())
    )
  }

  /** close, then do it (the entering screen says how the join goes) */
  private go(run: () => void) {
    this.going = true
    this.panel.hide()
    this.going = false
    run()
  }

  open() {
    const mine = this.host.myRoom()
    this.make.textContent = mine ? `Open My Room (${mine})` : 'Make a Private Room'
    this.input.value = ''
    this.error.textContent = ''
    this.panel.show()
    if (coarse()) this.make.focus()
    else this.input.focus()
  }
}

/** copied to the clipboard: the Clipboard API, else a selected text box (an iframe may refuse the API) */
const copy = async (text: string) => {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    /* the old way below */
  }
  const t = document.createElement('textarea')
  t.value = text
  t.setAttribute('readonly', '')
  t.style.cssText = 'position:fixed;top:0;left:0;opacity:0'
  document.body.appendChild(t)
  t.select()
  let ok = false
  try {
    ok = document.execCommand('copy')
  } catch {
    ok = false
  }
  t.remove()
  return ok
}

export type InviteHost = {
  /** the player's Boxity friends ([]: a guest, or none) */
  friends(): Promise<LegionFriend[]>
  /** Boxity's invite into this room (the friend gets a message, and its Join brings them here); true once sent */
  invite(userId: string): Promise<boolean>
  /** signed in to a Boxity account (a guest has no friends list) */
  signedIn(): boolean
  /** this game's slug: friends playing it now come first */
  game: string
  onClose(): void
}

/** a friend's presence: its order in the list (first: playing this game), its class and words */
const presenceOf = (f: LegionFriend, game: string): [number, string, string] => {
  const p = f.presence
  const s = p?.status ?? 'offline'
  if (s === 'in-game' || s === 'in_game')
    return p?.gameSlug === game ? [0, 'here', 'Playing Build A Fort'] : [2, 'busy', p?.gameName ? `Playing ${p.gameName}` : 'In a game']
  if (s === 'online') return [1, 'on', 'Online']
  if (s === 'away') return [3, 'away', 'Away']
  return [4, 'off', 'Offline']
}
/** at most this many friends listed */
const FRIENDS_SHOWN = 60

/** Invite, in a private room: Boxity friends to invite, and its code and link to copy or share */
export class InvitePanel {
  private panel: Panel
  private codeEl = div('friends-code')
  private status = div('friends-error')
  private list = div('friends-list')
  private shareBtn: HTMLButtonElement
  private code = ''
  private link = ''
  /** friends invited to this room (their button stays "Invited") */
  private invited = new Set<string>()
  /** the list being filled (a reopen while it loads starts again) */
  private loading = 0

  constructor(private host: InviteHost) {
    this.panel = new Panel('Invite Friends', () => host.onClose())
    const say = (ok: boolean, what: string) => {
      this.status.textContent = ok ? `${what} copied: send it to your friends` : 'Could not copy: select the code above and copy it'
      this.status.classList.toggle('ok', ok)
    }
    this.shareBtn = button('Share...', () => {
      void navigator.share?.({ title: 'Build A Fort', text: `Build with me in Build A Fort! Room code: ${this.code}`, url: this.link }).catch(() => {})
    })
    const row = div('friends-row')
    row.append(
      button('Copy Link', () => void copy(this.link).then(ok => say(ok, 'Link'))),
      button('Copy Code', () => void copy(this.code).then(ok => say(ok, 'Code')))
    )
    this.panel.box.append(
      this.list,
      div('friends-or', 'Or send this code. Friends press With Friends in the Esc menu and type it in, or open the link:'),
      this.codeEl,
      this.shareBtn,
      row,
      this.status,
      div('friends-note', 'Up to 8 builders a room, all building together on one big ground.'),
      button('Done', () => this.panel.hide())
    )
  }

  open(code: string, link: string) {
    if (code !== this.code) this.invited.clear()
    this.code = code
    this.link = link
    this.codeEl.textContent = code
    this.status.textContent = ''
    // phones: the system's share sheet (messages, chat apps)
    this.shareBtn.classList.toggle('hidden', typeof navigator.share !== 'function')
    this.panel.show()
    void this.fillFriends()
    ;(this.panel.box.querySelector('.friends-row .button') as HTMLButtonElement | null)?.focus()
  }

  /** the player's Boxity friends, those playing now first, each with Invite */
  private async fillFriends() {
    const run = ++this.loading
    const host = this.host
    if (!host.signedIn()) {
      this.list.replaceChildren(div('friends-note', 'Signed in to Boxity, your friends list shows here to invite them with one tap.'))
      return
    }
    this.list.replaceChildren(div('friends-note', 'Loading your friends...'))
    let friends: LegionFriend[] = []
    try {
      friends = await host.friends()
    } catch {
      friends = []
    }
    if (run !== this.loading) return
    if (!friends.length) {
      this.list.replaceChildren(div('friends-note', 'No Boxity friends yet: add friends on Boxity, or send them the code below.'))
      return
    }
    const sorted = friends
      .map(f => ({ f, p: presenceOf(f, host.game), name: f.displayName || f.username || 'Friend' }))
      .sort((a, b) => a.p[0] - b.p[0] || a.name.localeCompare(b.name))
      .slice(0, FRIENDS_SHOWN)
    const rows = sorted.map(({ f, p, name }) => {
      const row = div(`friend-row friend-${p[1]}`)
      const pic = div('friend-pfp', name.slice(0, 1).toUpperCase())
      if (f.pfp) {
        const img = new Image()
        img.alt = ''
        img.decoding = 'async'
        img.loading = 'lazy'
        img.referrerPolicy = 'no-referrer'
        img.onerror = () => img.remove()
        img.src = f.pfp
        pic.append(img)
      }
      const who = div('friend-who')
      who.append(div('friend-name', name), div('friend-status', p[2]))
      const sent = this.invited.has(f._id)
      const btn = button(sent ? 'Invited' : 'Invite', () => {
        btn.disabled = true
        btn.textContent = '...'
        void host
          .invite(f._id)
          .catch(() => false)
          .then(ok => {
            if (ok) this.invited.add(f._id)
            btn.textContent = ok ? 'Invited' : 'Try again'
            btn.disabled = ok
          })
      })
      btn.classList.add('friend-invite')
      btn.disabled = sent
      row.append(pic, who, btn)
      return row
    })
    this.list.replaceChildren(div('friends-or', 'Your friends'), ...rows)
  }
}
