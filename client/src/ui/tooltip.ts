/**
 * Item tooltips (content phase 8): the item's name (an anvil name in italics), its enchantments
 * (curses in red) and, for things that wear, how many uses are left. Slots register what to show in
 * `tips` (renderSlot does it for every slot); one floating box follows the mouse, and on a touch
 * screen a long press on a slot shows it for a moment. Built with textContent only (names are typed
 * by players).
 */
export type TipLine = { text: string; kind?: 'name' | 'custom' | 'ench' | 'curse' | 'info' }
export const tips = new WeakMap<HTMLElement, TipLine[]>()

let box: HTMLDivElement | null = null
let showing: HTMLElement | null = null
let pressTimer = 0
let hideTimer = 0

const ensureBox = () => {
  if (box) return box
  box = document.createElement('div')
  box.className = 'tip hidden'
  document.body.appendChild(box)
  return box
}

const slotOf = (t: EventTarget | null): HTMLElement | null => {
  let el = t as HTMLElement | null
  for (let i = 0; el && i < 4; i++, el = el.parentElement) if (tips.has(el)) return el
  return null
}

const show = (el: HTMLElement, x: number, y: number) => {
  const lines = tips.get(el)
  const b = ensureBox()
  if (!lines?.length) {
    hide()
    return
  }
  if (showing !== el) {
    b.textContent = ''
    for (const l of lines) {
      const row = document.createElement('div')
      row.className = `tip-${l.kind ?? 'info'}`
      row.textContent = l.text
      b.appendChild(row)
    }
    showing = el
  }
  b.classList.remove('hidden')
  // beside the pointer, kept on screen
  const w = b.offsetWidth
  const h = b.offsetHeight
  const left = Math.min(window.innerWidth - w - 6, x + 14)
  const top = Math.max(6, Math.min(window.innerHeight - h - 6, y - h - 10 < 6 ? y + 18 : y - h - 10))
  b.style.left = `${Math.max(6, left)}px`
  b.style.top = `${top}px`
}

const hide = () => {
  showing = null
  box?.classList.add('hidden')
}

let installed = false
/** start listening (once): hover with a mouse, long press on touch */
export const installTooltips = () => {
  if (installed) return
  installed = true
  document.addEventListener('mousemove', e => {
    const el = slotOf(e.target)
    if (el && !el.closest('.hidden')) show(el, e.clientX, e.clientY)
    else if (showing) hide()
  })
  document.addEventListener('mousedown', hide)
  document.addEventListener(
    'touchstart',
    e => {
      const el = slotOf(e.target)
      clearTimeout(pressTimer)
      if (!el) return
      const t = e.touches[0]
      pressTimer = window.setTimeout(() => {
        show(el, t.clientX, t.clientY)
        clearTimeout(hideTimer)
        hideTimer = window.setTimeout(hide, 2200)
      }, 450)
    },
    { passive: true }
  )
  document.addEventListener('touchend', () => clearTimeout(pressTimer), { passive: true })
  document.addEventListener('touchmove', () => clearTimeout(pressTimer), { passive: true })
}

/** hide the box (a screen closed) */
export const hideTooltip = hide
