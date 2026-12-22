import { CHAT_MAX, cleanChat, type ChatLine } from '../../../../server/src/sim/chat.ts'

/** lines kept (the oldest go) */
const KEEP = 50
/** a new line shows this long while the chat is closed, then fades */
const SHOW_MS = 10_000
/** at most this many lines show while the chat is closed */
const SHOWN_CLOSED = 6

/**
 * World chat: T (or /) opens it in game, Enter sends, Esc closes. Everyone in the same multiplayer
 * world sees it (the server cleans and passes each message on; nothing is kept). New lines show
 * for a few seconds bottom left; opened, the last 50 show. Text only ever goes in as textContent.
 */
export default class ChatBox {
  constructor() {
    this.root.className = 'chat hidden'
    this.root.innerHTML = `
      <div class="chat-log" aria-live="polite"></div>
      <form class="chat-row">
        <input class="chat-input" maxlength="${CHAT_MAX}" autocomplete="off" spellcheck="false" enterkeyhint="send" placeholder="Say something to everyone in this world" aria-label="Chat message" />
        <button type="submit" class="chat-send" aria-label="Send">Send</button>
      </form>`
    document.body.appendChild(this.root)
    this.log = this.root.querySelector('.chat-log') as HTMLElement
    this.input = this.root.querySelector('.chat-input') as HTMLInputElement
    const form = this.root.querySelector('.chat-row') as HTMLFormElement
    form.addEventListener('submit', e => {
      e.preventDefault()
      const text = cleanChat(this.input.value)
      this.input.value = ''
      if (text) this.onSend?.(text)
      this.close()
    })
    this.input.addEventListener('keydown', e => {
      // typing never reaches the game's keys
      e.stopPropagation()
      if (e.key === 'Escape') {
        e.preventDefault()
        this.close()
      }
    })
  }

  root = document.createElement('div')
  isOpen = false
  private log: HTMLElement
  private input: HTMLInputElement
  private fadeTimer = 0

  /** a message to send (cleaned, not empty) */
  onSend: ((text: string) => void) | null = null
  /** the chat closed (the game takes the mouse again) */
  onClose: (() => void) | null = null

  /** in a world: the box exists; out of it: nothing shows */
  setShown(shown: boolean) {
    this.root.classList.toggle('hidden', !shown)
    if (!shown) {
      this.close(false)
      this.clear()
    }
  }

  open(text = '') {
    if (this.isOpen) return
    this.isOpen = true
    this.root.classList.add('open')
    this.input.value = text
    // after this key press, so the T itself is not typed
    requestAnimationFrame(() => this.input.focus())
    this.log.scrollTop = this.log.scrollHeight
  }

  close(notify = true) {
    if (!this.isOpen) return
    this.isOpen = false
    this.root.classList.remove('open')
    this.input.blur()
    if (notify) this.onClose?.()
  }

  clear() {
    this.log.textContent = ''
  }

  /** a line from the server (system lines: from '') or a local notice */
  add(line: ChatLine, own = false) {
    const row = document.createElement('div')
    row.className = 'chat-line' + (line.from ? '' : ' system') + (own ? ' own' : '')
    if (line.from) {
      const who = document.createElement('span')
      who.className = 'chat-name'
      who.textContent = `${line.team ? '[TEAM] ' : ''}<${line.name}> `
      // (BedWars: the sender's team colour)
      if (line.c && /^#[0-9a-f]{3,8}$/i.test(line.c)) who.style.color = line.c
      row.appendChild(who)
    }
    row.appendChild(document.createTextNode(line.text))
    row.dataset.at = String(performance.now())
    this.log.appendChild(row)
    while (this.log.childElementCount > KEEP) this.log.firstElementChild?.remove()
    this.log.scrollTop = this.log.scrollHeight
    this.refreshFaded()
  }

  /** closed: only the last few lines of the last SHOW_MS ms stay visible */
  private refreshFaded() {
    const now = performance.now()
    const rows = this.log.children
    let soonest = Infinity
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i] as HTMLElement
      const age = now - Number(row.dataset.at)
      const recent = age < SHOW_MS && i >= rows.length - SHOWN_CLOSED
      row.classList.toggle('faded', !recent)
      if (recent) soonest = Math.min(soonest, SHOW_MS - age)
    }
    clearTimeout(this.fadeTimer)
    if (soonest < Infinity) this.fadeTimer = window.setTimeout(() => this.refreshFaded(), soonest + 50)
  }
}
