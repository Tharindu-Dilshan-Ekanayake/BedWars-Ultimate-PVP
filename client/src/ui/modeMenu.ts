import { MODES, ROOM_CODE_LEN, cleanRoomCode, type ModeDef } from '../../../server/src/sim/modes.ts'
import { LOAD_LOGO } from './loadScene'

/** what the lobby menu asks of the game (ui/index.ts) */
export type ModeMenuHost = {
  /** into a match of this type */
  play(mode: ModeDef): void
  /** into the room with this code: null when on the way, else why not */
  join(code: string): Promise<string | null>
  /** close the menu and walk round the lobby (its portals lead to the matches too) */
  walk(): void
  options(): void
  /** another screen is over the menu (Options), or a way in is running: its keys do nothing */
  busy(): boolean
}
/** the room state's counts (rooms/lobby.ts): players per match type's id, and 'lobby' */
type Counts = { get(key: string): number | undefined } | undefined

const PICK_KEY = 'bw-mode'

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
 * Keys: 1-4 pick a type, Enter plays.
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
    // the game's name in blocks (as on the loading screens), the picked type's under it between the teams' colours
    const title = el('div', 'mm-title')
    title.innerHTML = LOAD_LOGO
    const tag = el('div', 'ls-tag mm-tag-line')
    tag.append(el('i', 't1'), el('i', 't2'), this.titleMode, el('i', 't3'), el('i', 't4'))
    title.append(tag)
    const cards = el('div', 'mm-cards')
    MODES.forEach((m, i) => {
      const card = el('button', 'mm-card')
      card.style.setProperty('--mode', m.css)
      card.title = `${m.name}: 4 teams of ${m.team} (key ${i + 1})`
      const count = el('span', 'mm-count')
      const n = el('span', '', '0')
      count.append(el('i', 'mm-person'), n)
      const blocks = el('span', 'mm-blocks')
      for (let k = 0; k < m.team; k++) blocks.append(el('i'))
      card.append(count, blocks, el('span', 'mm-name', m.name))
      card.addEventListener('click', () => this.pick(i))
      card.addEventListener('dblclick', () => this.play())
      cards.append(card)
      this.cards.push(card)
      this.counts.push(n)
    })
    this.playBtn.className = 'mm-play'
    this.playBtn.addEventListener('click', () => this.play())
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
    join.append(this.codeInput, this.joinBtn)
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
    const panel = el('div', 'mm-panel')
    panel.append(title, cards, this.desc, this.playBtn, join, this.note, foot)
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
    // 1-4 pick a type, Enter plays (not while typing a code, nor on a focused button: that one is pressed)
    document.addEventListener('keydown', e => {
      const t = e.target as HTMLElement | null
      if (!this.open || this.host.busy() || t?.tagName === 'INPUT' || (e.key === 'Enter' && t?.tagName === 'BUTTON')) return
      const n = Number(e.key)
      if (n >= 1 && n <= MODES.length) this.pick(n - 1)
      else if (e.key === 'Enter') this.play()
    })
  }

  private host: ModeMenuHost
  private root = el('div')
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
    this.joining = true
    this.joinBtn.disabled = true
    this.joinBtn.textContent = '...'
    this.say('')
    const why = await this.host.join(code)
    if (!why) return
    this.joining = false
    this.joinBtn.disabled = false
    this.joinBtn.textContent = 'Join'
    this.say(why)
  }
}
