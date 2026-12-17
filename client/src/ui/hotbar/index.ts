import Inventory, { HOTBAR_SIZE, type InvOp } from '../../inventory'
import { TRIM_MATERIALS } from '../../../../server/src/sim/content/data/drift.ts'
import { actionsOfEvent, keyName, keybinds, type Action } from '../../keybinds'
import { getItem } from '../../items'
import { durabilityOf } from '../../../../server/src/sim/items.ts'
import { isMobile } from '../../utils'
import { ENCHANT_REGISTRY } from '../../../../server/src/sim/content/index.ts'
import { enchName } from '../../../../server/src/sim/enchant.ts'
import { tips, type TipLine } from '../tooltip'

type SlotStack = { id: string; count: number; damage?: number; ench?: Record<string, number>; name?: string; trim?: string }

/** a line on what an item does, for the few that need saying */
const ABOUT: Record<string, string> = {
  thirsty_moss: 'Put it by water you poured: it drinks it up (not the sea)',
  soaked_moss: 'Squeeze it into a bucket, or dry it by a fire or in a furnace'
}

/** what a slot's tooltip says: name, enchantments (curses last, in red), uses left, what it does */
export const tipFor = (stack: SlotStack, itemName: string): TipLine[] => {
  const lines: TipLine[] = [stack.name ? { text: stack.name, kind: 'custom' } : { text: itemName, kind: 'name' }]
  if (stack.ench) {
    const list = Object.entries(stack.ench).sort((a, b) => Number(!!ENCHANT_REGISTRY.get(a[0])?.curse) - Number(!!ENCHANT_REGISTRY.get(b[0])?.curse))
    for (const [e, lv] of list) lines.push({ text: enchName(e, lv), kind: ENCHANT_REGISTRY.get(e)?.curse ? 'curse' : 'ench' })
  }
  // content phase 12: an armour trim
  if (stack.trim) {
    const [pattern, material] = stack.trim.split(':')
    lines.push({ text: `${pattern[0].toUpperCase()}${pattern.slice(1)} trim (${getItem(material)?.name ?? material})`, kind: 'ench' })
  }
  const dur = durabilityOf(stack.id)
  if (dur > 0) lines.push({ text: `Uses left: ${dur - (stack.damage ?? 0)} / ${dur}`, kind: 'info' })
  const about = ABOUT[stack.id]
  if (about) lines.push({ text: about, kind: 'info' })
  return lines
}

/** Renders one inventory slot into a `.item` element (shared with the inventory screen). */
export const renderSlot = (el: HTMLElement, stack: SlotStack | null) => {
  const def = getItem(stack?.id)
  let img = el.querySelector('img') as HTMLImageElement | null
  let count = el.querySelector('.count') as HTMLElement | null
  let bar = el.querySelector('.durability') as HTMLElement | null
  if (!def || !stack) {
    img && (img.style.display = 'none')
    count && (count.textContent = '')
    bar && (bar.style.display = 'none')
    el.title = ''
    el.classList.remove('glint')
    tips.delete(el)
    return
  }
  if (!img) {
    img = document.createElement('img')
    img.className = 'icon'
    img.alt = ''
    el.appendChild(img)
  }
  if (!count) {
    count = document.createElement('span')
    count.className = 'count'
    el.appendChild(count)
  }
  if (!bar) {
    bar = document.createElement('div')
    bar.className = 'durability'
    bar.appendChild(document.createElement('div'))
    el.appendChild(bar)
  }
  img.style.display = 'block'
  if (img.src !== def.icon) img.src = def.icon
  count.textContent = stack.count > 1 ? String(stack.count) : ''
  // the tooltip box shows the name (no native title on top of it)
  el.title = ''
  el.setAttribute('aria-label', stack.name ?? def.name)
  tips.set(el, tipFor(stack, def.name))
  el.classList.toggle('glint', !!stack.ench && Object.keys(stack.ench).length > 0)
  // a trimmed piece shows its trim's colour in a corner
  const trimColor = stack.trim ? TRIM_MATERIALS[stack.trim.split(':')[1]] : undefined
  el.style.setProperty('--trim', trimColor ?? 'transparent')
  el.classList.toggle('trimmed', !!trimColor)
  const dur = stack.damage ? durabilityOf(stack.id) : 0
  if (dur > 0 && stack.damage) {
    const left = 1 - stack.damage / dur
    bar.style.display = 'block'
    const fill = bar.firstElementChild as HTMLElement
    fill.style.width = `${Math.max(0, left) * 100}%`
    fill.style.background = left > 0.5 ? '#3fe03f' : left > 0.25 ? '#e0c03f' : '#e04040'
  } else {
    bar.style.display = 'none'
  }
}

/** a key's short name for a corner of a box ('' when unbound) */
const keyLabel = (a: Action) => {
  const code = keybinds.get(a)
  return code ? keyName(code) : ''
}

/**
 * The 9-slot hotbar at the bottom of the screen (Java layout). With a mouse and keys (not touch) each slot
 * shows its key (1-9) in its corner, and a box beside the bar shows the bag and its key (E): the user,
 * 2026-12-16. Touch hides both (style.css `body.mobile`): phones have their own bag button.
 */
export default class Hotbar {
  constructor(inventory: Inventory, ops: (op: InvOp) => void) {
    this.inventory = inventory
    const select = (i: number) => ops({ op: 'select', i: ((i % HOTBAR_SIZE) + HOTBAR_SIZE) % HOTBAR_SIZE })
    this.bag.className = 'bag'
    for (let i = 0; i < HOTBAR_SIZE; i++) {
      const item = document.createElement('div')
      item.className = 'item'
      item.addEventListener('pointerdown', () => select(i))
      const key = document.createElement('span')
      key.className = 'key'
      item.appendChild(key)
      this.keys.push(key)
      this.items.push(item)
      this.bag.appendChild(item)
    }
    // the bag (inventory) box, to the right of the bar
    this.pack.className = 'pack'
    this.pack.setAttribute('role', 'button')
    this.pack.innerHTML =
      '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="7" width="14" height="14" rx="3" /><path d="M9 7V5.5a3 3 0 0 1 6 0V7" /><rect x="8.5" y="13" width="7" height="4.5" rx="1" /></svg><span class="key"></span>'
    this.pack.addEventListener('pointerdown', e => {
      e.preventDefault()
      this.onBag?.()
    })
    this.bag.appendChild(this.pack)
    document.body.appendChild(this.bag)
    // the keys shown follow Options > Key Binds
    this.showKeys()
    keybinds.onChange(this.showKeys)

    inventory.onChange(this.render)
    this.render()

    document.body.addEventListener('keydown', (e: KeyboardEvent) => {
      if (!this.active()) return
      // Options > Key Binds: Hotbar Slot 1-9
      for (const act of actionsOfEvent(e)) {
        const n = act.startsWith('hotbar') ? parseInt(act.slice(6)) : 0
        if (n >= 1 && n <= HOTBAR_SIZE) select(n - 1)
      }
    })

    document.body.addEventListener('wheel', (e: WheelEvent) => {
      if (!this.active() || this.wheelGap) return
      this.wheelGap = true
      setTimeout(() => (this.wheelGap = false), 100)
      if (e.deltaY > 0) select(inventory.selected + 1)
      else if (e.deltaY < 0) select(inventory.selected - 1)
    })
  }

  inventory: Inventory
  bag = document.createElement('div')
  items: HTMLDivElement[] = []
  /** each slot's key in its corner */
  private keys: HTMLSpanElement[] = []
  /** the bag box beside the bar (mouse and keys only) */
  private pack = document.createElement('div')
  /** the bag box was clicked: the inventory opens (or closes) */
  onBag: (() => void) | null = null
  wheelGap = false

  /** the slots' keys and the bag's key, as bound (when a bind changes, never per frame) */
  private showKeys = () => {
    for (let i = 0; i < HOTBAR_SIZE; i++) this.keys[i].textContent = keyLabel(`hotbar${i + 1}` as Action)
    const inv = keyLabel('inventory')
    ;(this.pack.lastElementChild as HTMLElement).textContent = inv
    this.pack.setAttribute('aria-label', inv ? `Inventory (${inv})` : 'Inventory')
    this.pack.title = this.pack.getAttribute('aria-label') ?? ''
  }

  /** keys and wheel only act while playing (pointer locked, or mobile) */
  active = () => isMobile || !!document.pointerLockElement

  /** what each slot shows (its stack as JSON, its icon): only a slot whose item changed is drawn again */
  private shown: { json: string; icon: string }[] = []

  render = () => {
    for (let i = 0; i < HOTBAR_SIZE; i++) {
      // (every pickup changes the inventory: drawing all nine slots again each time set their styles and
      // texts anew, a slow phone's style and layout work with every block mined)
      const stack = this.inventory.slots[i]
      const json = stack ? JSON.stringify(stack) : ''
      const icon = (stack && getItem(stack.id)?.icon) || ''
      const was = this.shown[i]
      if (!was || was.json !== json || was.icon !== icon) {
        renderSlot(this.items[i], stack)
        this.shown[i] = { json, icon }
      }
      this.items[i].classList.toggle('selected', i === this.inventory.selected)
    }
  }

  setVisible(v: boolean) {
    this.bag.classList.toggle('hidden', !v)
  }
}
