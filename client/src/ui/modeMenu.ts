import { MENU_ORDER, MODES, PIN_LEN, PRIVATE_CSS, PRIVATE_SEATS, PRIVATE_TYPES, ROOM_CODE_LEN, cleanPin, cleanRoomCode, quickMode, waitingKey, type ModeDef } from '../../../server/src/sim/modes.ts'
import { LOAD_LOGO, bedArt } from './loadScene'

/** what the lobby menu asks of the game (ui/index.ts) */
export type ModeMenuHost = {
  /** into a match of this type */
  play(mode: ModeDef): void
  /** into the room with this code (and PIN): null when on the way, else why not (pin: the room asks for its PIN) */
  join(code: string, pin: string): Promise<{ why: string; pin?: boolean } | null>
  /** make a private room: its match type (players per team and teams: PRIVATE_TYPES), and bots filling the teams at the start */
  create(team: number, teams: number, bots: boolean): void
  /** close the menu and walk round the lobby (its portals lead to the matches too) */
  walk(): void
  options(): void
  /** another screen is over the menu (Options), or a way in is running: its keys do nothing */
  busy(): boolean
}
/** the room state's counts (rooms/lobby.ts): players per match type's id, and 'lobby' */
type Counts = { get(key: string): number | undefined } | undefined

const PICK_KEY = 'bw-mode'
/** the private room's settings last made with (this browser) */
const PRIV_KEY = 'bw-private'
/** the menu's tab last used: 'public' or 'private' (this browser) */
const TAB_KEY = 'bw-tab'

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') => {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text) e.textContent = text
  return e
}

/**
 * The lobby's menu (the user, 2026-12-20): over the lobby's island, which the camera circles behind it
 * (on a wide screen the menu keeps to the left and the island shows on the right: ui/index.ts). A card
 * for each match type with how many play it on this server, the picked one's name in the title and a
 * line about it, a big Play button, and Join for a room's code (a friend's lobby or match: the pause menu
 * shows each room's code). Walk Around closes it: the portals on the island lead to the same matches.
 * Plain DOM, written only when something changes (the counts: twice a second at most, by ui/index.ts).
 * Two tabs under the title (the user, 2026-12-21): Public (the match types, Play, Join by a room's code) and
 * Private (a new private room's settings: its match type, bots on or off, Create, sim/modes.ts
 * privateMode; and Join a friend's room by its code and PIN). A code that turns out private on the Public
 * tab moves to the Private tab, which asks for its PIN. Six types (2026-12-22): four with four teams, Solo 8
 * and Doubles 8 with eight, in rows of three. Quick Play beside Play (the user, 2026-12-22): no type picked,
 * the game puts the player where most players wait for a match (sim/modes.ts quickMode), else anywhere.
 * Keys: 1-6 pick a type (on Private too), Enter plays (creates), Q is Quick Play.
 */
export default class ModeMenu {
  constructor(host: ModeMenuHost) {
    this.host = host
    const root = this.root
    root.className = 'mode-menu hidden'
    const top = el('div', 'mm-top')
    top.append(this.codeTag, this.onlineTag)
    this.onlineTag.prepend(el('i'))
    this.onlineTag.append(this.onlineText)
    // the game's name in blocks (as on the loading screens), the picked type's under it between the teams' colours,
    // and Red's and Blue's beds face to face beside it (style.css .mm-bed: out of the line's flow, no height added)
    const title = el('div', 'mm-title')
    title.innerHTML = LOAD_LOGO
    const tag = el('div', 'ls-tag mm-tag-line')
    tag.append(el('i', 't1'), el('i', 't2'), this.titleMode, el('i', 't3'), el('i', 't4'))
    tag.insertAdjacentHTML('afterbegin', bedArt('mm-bed l'))
    tag.insertAdjacentHTML('beforeend', bedArt('mm-bed r', true))
    title.append(tag)
    // Public | Private
    const tabs = el('div', 'mm-tabs')
    this.pubTab.className = 'mm-tab pub'
    this.pubTab.type = 'button'
    this.pubTab.title = 'Play with everyone: pick a match type'
    this.pubTab.append(el('i', 'mm-person'), el('span', '', 'Public'))
    this.privTab.className = 'mm-tab priv'
    this.privTab.type = 'button'
    this.privTab.title = 'Your own room with friends: a code and a PIN'
    this.privTab.append(el('i', 'mm-lock'), el('span', '', 'Private'))
    this.pubTab.addEventListener('click', () => !this.joining && this.setTab(false))
    this.privTab.addEventListener('click', () => !this.joining && this.setTab(true))
    tabs.append(this.pubTab, this.privTab)
    const cards = el('div', 'mm-cards')
    MENU_ORDER.forEach((i, pos) => {
      const m = MODES[i]
      const card = el('button', 'mm-card')
      card.style.setProperty('--mode', m.css)
      card.title = `${m.name}: ${m.teams} teams of ${m.team} (key ${pos + 1})`
      if (m.teams === 8) card.classList.add('mm-eight')
      const count = el('span', 'mm-count')
      const n = el('span', '', '0')
      count.append(el('i', 'mm-person'), n)
      const blocks = el('span', 'mm-blocks')
      for (let k = 0; k < m.team; k++) blocks.append(el('i'))
      card.append(el('span', 'mm-teams', `${m.teams} TEAMS`), count, blocks, el('span', 'mm-name', m.name))
      card.addEventListener('click', () => this.pick(i))
      card.addEventListener('dblclick', () => this.play())
      cards.append(card)
      // (by MODES' index: the counts and the pick use it)
      this.cards[i] = card
      this.counts[i] = n
    })
    this.playBtn.className = 'mm-play'
    this.playBtn.addEventListener('click', () => this.play())
    // Quick Play: a die, and where it puts the player
    const quick = el('button', 'mm-quick')
    quick.type = 'button'
    quick.title = 'Quick Play (Q): into the match type where most players are waiting, or any one'
    const die = el('i', 'mm-die')
    for (let k = 0; k < 5; k++) die.append(el('b'))
    const words = el('span', 'mm-quick-words')
    words.append(el('span', 'mm-quick-name', 'Quick Play'), el('span', 'mm-quick-sub', 'any match'))
    quick.append(die, words)
    quick.addEventListener('click', () => this.quick())
    const actions = el('div', 'mm-actions')
    actions.append(this.playBtn, quick)
    const pub = el('div', 'mm-public')
    pub.append(cards, this.desc, actions)
    const join = el('form', 'mm-join')
    this.codeInput.className = 'mm-code'
    this.codeInput.placeholder = 'Room code'
    this.codeInput.maxLength = ROOM_CODE_LEN + 4
    this.codeInput.autocomplete = 'off'
    this.codeInput.spellcheck = false
    this.codeInput.setAttribute('autocapitalize', 'characters')
    this.codeInput.addEventListener('input', () => {
      this.codeInput.value = this.codeInput.value.toUpperCase()
      this.say('')
    })
    this.joinBtn.className = 'mm-join-btn'
    this.joinBtn.type = 'submit'
    this.joinBtn.textContent = 'Join'
    this.pinInput.className = 'mm-code mm-pin'
    this.pinInput.placeholder = 'PIN'
    this.pinInput.maxLength = PIN_LEN
    this.pinInput.inputMode = 'numeric'
    this.pinInput.autocomplete = 'off'
    this.pinInput.title = "The private room's PIN (its host has it)"
    this.pinInput.addEventListener('input', () => {
      this.pinInput.value = this.pinInput.value.replace(/\D/g, '')
      this.say('')
    })
    join.append(this.codeInput, this.pinInput, this.joinBtn)
    join.addEventListener('submit', e => {
      e.preventDefault()
      void this.join()
    })
    const foot = el('div', 'mm-foot')
    const walk = el('button', 'mm-link', 'Walk Around')
    walk.title = 'Close this menu: walk round the lobby; its portals lead to the matches too'
    walk.addEventListener('click', () => host.walk())
    const opts = el('button', 'mm-link', 'Options')
    opts.addEventListener('click', () => host.options())
    foot.append(walk, opts)
    // (the Private tab: Join is for a friend's room)
    const or = el('div', 'mm-or')
    or.append(el('span', '', "or join a friend's room"))
    const panel = this.panel
    panel.className = 'mm-panel'
    panel.append(title, tabs, pub, this.buildPrivate(), or, join, this.note, foot)
    root.append(top, panel)
    this.desc.className = 'mm-desc'
    this.note.className = 'mm-note'
    document.body.appendChild(root)
    let saved = -1
    try {
      const id = localStorage.getItem(PICK_KEY)
      saved = MODES.findIndex(m => m.id === id)
    } catch {
      // storage blocked: Doubles
    }
    this.pick(saved < 0 ? 1 : saved, false)
    let tab = ''
    try {
      tab = localStorage.getItem(TAB_KEY) ?? ''
    } catch {
      // storage blocked: Public
    }
    this.setTab(tab === 'private', false)
    // 1-6 pick a type (the private room's too), Enter plays (creates); not while typing a code,
    // nor on a focused button: that one is pressed
    document.addEventListener('keydown', e => {
      const t = e.target as HTMLElement | null
      if (!this.open || this.host.busy() || t?.tagName === 'INPUT' || (e.key === 'Enter' && t?.tagName === 'BUTTON')) return
      const n = Number(e.key)
      if (this.privOpen) {
        if (n >= 1 && n <= PRIVATE_TYPES.length) this.pickType(MENU_ORDER[n - 1])
        else if (e.key === 'Enter') this.create()
        return
      }
      if (n >= 1 && n <= MODES.length) this.pick(MENU_ORDER[n - 1])
      else if (e.key === 'Enter') this.play()
      else if (e.key === 'q' || e.key === 'Q') this.quick()
    })
  }

  /** the Private tab: a new private room's settings */
  private privEl = el('div', 'mm-private')
  private sizeBtns: HTMLButtonElement[] = []
  private botsBox = el('input')
  private createBtn = el('button')
  /** the private room's type picked (index in PRIVATE_TYPES) */
  private privType = 1
  private privOpen = false
  private buildPrivate() {
    let saved: { team?: unknown; teams?: unknown; bots?: unknown } | null = null
    try {
      saved = JSON.parse(localStorage.getItem(PRIV_KEY) ?? 'null')
    } catch {
      // storage blocked: teams of 2, no bots
    }
    const p = this.privEl
    p.style.setProperty('--mode', PRIVATE_CSS)
    const sizes = el('div', 'mm-cards mm-sizes')
    MENU_ORDER.forEach((i, pos) => {
      const m = PRIVATE_TYPES[i]
      const b = el('button', 'mm-card mm-size')
      b.type = 'button'
      b.style.setProperty('--mode', m.css)
      b.title = `${m.teams} teams of ${m.team} (key ${pos + 1})`
      if (m.teams === 8) b.classList.add('mm-eight')
      const blocks = el('span', 'mm-blocks')
      for (let k = 0; k < m.team; k++) blocks.append(el('i'))
      b.append(blocks, el('span', 'mm-name', m.name))
      b.addEventListener('click', () => this.pickType(i))
      sizes.append(b)
      this.sizeBtns[i] = b
    })
    // the bots switch (off unless turned on)
    const sw = el('label', 'mm-switch')
    this.botsBox.type = 'checkbox'
    this.botsBox.checked = saved?.bots === true
    this.botsBox.addEventListener('change', () => this.savePrivate())
    sw.append(this.botsBox, el('i', 'mm-knob'), el('span', '', 'Fill empty seats with bots'))
    const about = el('div', 'mm-desc mm-priv-desc', `Up to ${PRIVATE_SEATS} players. Share the room's code and PIN with your friends; you start the match when they are in.`)
    this.createBtn.type = 'button'
    this.createBtn.className = 'mm-play mm-create'
    this.createBtn.append(el('i', 'mm-arrow'), el('span', '', 'Create Room'))
    this.createBtn.addEventListener('click', () => this.create())
    p.append(el('div', 'mm-label', 'Make a room'), sizes, sw, about, this.createBtn)
    // (saved before eight teams came: four)
    const was = PRIVATE_TYPES.findIndex(m => m.team === saved?.team && m.teams === (saved?.teams ?? 4))
    this.pickType(was < 0 ? 1 : was, false)
    return p
  }
  private pickType(i: number, keep = true) {
    this.privType = i
    this.sizeBtns.forEach((b, k) => b.classList.toggle('picked', k === i))
    if (keep) this.savePrivate()
  }
  private savePrivate() {
    const m = PRIVATE_TYPES[this.privType]
    try {
      localStorage.setItem(PRIV_KEY, JSON.stringify({ team: m.team, teams: m.teams, bots: this.botsBox.checked }))
    } catch {
      // storage blocked: for this visit
    }
  }
  /** the Private tab (a private room: make one, or join one with its PIN) or the Public one (the match types) */
  private setTab(priv: boolean, keep = true) {
    this.privOpen = priv
    this.panel.classList.toggle('priv', priv)
    this.pubTab.classList.toggle('on', !priv)
    this.privTab.classList.toggle('on', priv)
    this.say('')
    if (priv) {
      this.titleMode.textContent = 'Private Room'
      this.titleMode.style.color = PRIVATE_CSS
    } else this.pick(this.picked, false)
    if (!keep) return
    try {
      localStorage.setItem(TAB_KEY, priv ? 'private' : 'public')
    } catch {
      // storage blocked: for this visit
    }
  }
  private create() {
    if (!this.open || this.joining || this.host.busy()) return
    const m = PRIVATE_TYPES[this.privType]
    this.host.create(m.team, m.teams, this.botsBox.checked)
  }
  /** a private room's code wants its PIN (a link to it, a PIN refused): the Private tab's Join asks */
  askPin(code: string, why: string) {
    this.setTab(true)
    this.codeInput.value = code
    this.pinInput.value = ''
    this.say(why)
    // (a phone's keyboard only on a tap: no focus there; a short screen scrolls to it)
    if (matchMedia('(pointer: fine)').matches) this.pinInput.focus()
    else this.pinInput.scrollIntoView({ block: 'nearest' })
  }

  private host: ModeMenuHost
  private root = el('div')
  private panel = el('div')
  private pinInput = el('input')
  private pubTab = el('button')
  private privTab = el('button')
  private codeTag = el('span', 'mm-tag')
  private onlineTag = el('span', 'mm-tag mm-online')
  private onlineText = el('span')
  private titleMode = el('span', 'mm-mode')
  private cards: HTMLButtonElement[] = []
  private counts: HTMLSpanElement[] = []
  private desc = el('div')
  private playBtn = el('button')
  private codeInput = el('input')
  private joinBtn = el('button')
  private note = el('div')
  private picked = 1
  private open = false
  private joining = false

  get isOpen() {
    return this.open
  }

  /** lobbyCode: this lobby's code (friends who type it come into it) */
  show(lobbyCode: string) {
    const tag = lobbyCode ? `LOBBY ${lobbyCode}` : 'LOBBY'
    if (this.codeTag.textContent !== tag) this.codeTag.textContent = tag
    this.codeTag.title = lobbyCode ? `This lobby's code: friends who type it in Join come here` : ''
    this.joining = false
    this.joinBtn.disabled = false
    this.joinBtn.textContent = 'Join'
    // (opened again: the last tab, no old note; already open, as when the mouse is let go just after:
    // as it is, a PIN asked for stays)
    if (!this.open) this.say('')
    this.open = true
    this.root.classList.remove('hidden')
  }

  hide() {
    if (!this.open) return
    this.open = false
    this.root.classList.add('hidden')
    this.codeInput.blur()
  }

  /** the counts written last (-1: none yet) */
  private shown = MODES.map(() => -1)
  private shownTotal = -1
  /** the players per type and in all (only what changed is written; nothing allocated otherwise) */
  setCounts(counts: Counts) {
    this.lastCounts = counts
    let total = counts?.get('lobby') ?? 0
    for (let i = 0; i < MODES.length; i++) {
      const n = counts?.get(MODES[i].id) ?? 0
      total += n
      if (this.shown[i] === n) continue
      this.shown[i] = n
      this.counts[i].textContent = String(n)
    }
    if (this.shownTotal === total) return
    this.shownTotal = total
    this.onlineText.textContent = `${total} online`
  }

  private pick(i: number, keep = true) {
    this.picked = i
    const m = MODES[i]
    if (this.privOpen) return
    this.cards.forEach((c, k) => c.classList.toggle('picked', k === i))
    this.titleMode.textContent = m.name
    this.titleMode.style.color = m.css
    this.desc.textContent = m.desc
    this.playBtn.innerHTML = ''
    this.playBtn.append(el('i', 'mm-arrow'), el('span', '', `Play ${m.name}`))
    if (!keep) return
    try {
      localStorage.setItem(PICK_KEY, m.id)
    } catch {
      // storage blocked: for this visit
    }
  }

  private play() {
    if (!this.open || this.joining || this.host.busy()) return
    this.host.play(MODES[this.picked])
  }

  /** the lobby's counts last given (Quick Play reads who waits where) */
  private lastCounts: Counts = undefined
  /** Quick Play: where most players wait for a match (else any type), shown as picked on the way in */
  private quick() {
    if (!this.open || this.joining || this.host.busy()) return
    const c = this.lastCounts
    const m = quickMode(id => c?.get(waitingKey(id)) ?? 0)
    this.pick(MODES.indexOf(m), false)
    this.host.play(m)
  }

  private say(text: string) {
    if (this.note.textContent !== text) this.note.textContent = text
  }

  private async join() {
    if (this.joining) return
    const code = cleanRoomCode(this.codeInput.value)
    if (!code) {
      this.say(`A room code is ${ROOM_CODE_LEN} letters and numbers`)
      return
    }
    // (the PIN: on the Private tab; left empty, the room says whether it needs one)
    const typed = this.privOpen ? this.pinInput.value : ''
    const pin = cleanPin(typed)
    if (typed && !pin) {
      this.say(`The PIN is ${PIN_LEN} numbers`)
      return
    }
    this.joining = true
    this.joinBtn.disabled = true
    this.joinBtn.textContent = '...'
    this.say('')
    const r = await this.host.join(code, pin)
    if (!r) return
    this.joining = false
    this.joinBtn.disabled = false
    this.joinBtn.textContent = 'Join'
    if (r.pin) {
      this.setTab(true)
      this.pinInput.value = ''
      if (matchMedia('(pointer: fine)').matches) this.pinInput.focus()
    }
    this.say(r.why)
  }
}
