import { SIGN_LINES, SIGN_LINE_MAX } from '../../../../server/src/sim/signs.ts'

/**
 * Writing on a sign (decoration, 2026-12): opens when a sign is put up, or with a right-click on one.
 * Four short lines on a wooden board; Enter goes to the next line (on the last: done), Esc or Done
 * keeps what was written. Typing never reaches the game's keys. Text only ever goes in as values.
 */
export default class SignEditor {
  constructor() {
    this.root.className = 'sign-editor hidden'
    this.root.innerHTML = `
      <form class="sign-panel">
        <div class="sign-title">Write on the sign</div>
        <div class="sign-board"></div>
        <button type="submit" class="sign-done">Done</button>
      </form>`
    const board = this.root.querySelector('.sign-board') as HTMLElement
    for (let i = 0; i < SIGN_LINES; i++) {
      const input = document.createElement('input')
      input.className = 'sign-line'
      input.maxLength = SIGN_LINE_MAX
      input.autocomplete = 'off'
      input.spellcheck = false
      input.setAttribute('aria-label', `Line ${i + 1}`)
      input.enterKeyHint = i < SIGN_LINES - 1 ? 'next' : 'done'
      input.addEventListener('keydown', e => {
        e.stopPropagation()
        if (e.key === 'Escape') {
          e.preventDefault()
          this.finish()
        } else if (e.key === 'Enter' || e.key === 'ArrowDown') {
          e.preventDefault()
          if (i < SIGN_LINES - 1) this.inputs[i + 1].focus()
          else if (e.key === 'Enter') this.finish()
        } else if (e.key === 'ArrowUp' && i > 0) {
          e.preventDefault()
          this.inputs[i - 1].focus()
        }
      })
      input.addEventListener('keyup', e => e.stopPropagation())
      this.inputs.push(input)
      board.appendChild(input)
    }
    ;(this.root.querySelector('.sign-panel') as HTMLFormElement).addEventListener('submit', e => {
      e.preventDefault()
      this.finish()
    })
    // a tap outside the board keeps the text too
    this.root.addEventListener('pointerdown', e => {
      if (e.target === this.root) this.finish()
    })
    document.body.appendChild(this.root)
  }

  root = document.createElement('div')
  isOpen = false
  private inputs: HTMLInputElement[] = []
  private at: [number, number, number] = [0, 0, 0]

  /** the lines written on the sign at (x, y, z) */
  onDone: ((x: number, y: number, z: number, lines: string[]) => void) | null = null
  /** it closed (the game takes the mouse again) */
  onClose: (() => void) | null = null

  open(x: number, y: number, z: number, lines: string[] | null) {
    this.at = [x, y, z]
    this.inputs.forEach((input, i) => (input.value = lines?.[i] ?? ''))
    this.isOpen = true
    this.root.classList.remove('hidden')
    // after the click that opened it (it would take the focus back)
    setTimeout(() => this.isOpen && this.inputs[0].focus(), 30)
  }

  private finish() {
    if (!this.isOpen) return
    const [x, y, z] = this.at
    this.onDone?.(x, y, z, this.inputs.map(i => i.value))
    this.close()
  }

  close(notify = true) {
    if (!this.isOpen) return
    this.isOpen = false
    this.root.classList.add('hidden')
    for (const i of this.inputs) i.blur()
    if (notify) this.onClose?.()
  }
}
