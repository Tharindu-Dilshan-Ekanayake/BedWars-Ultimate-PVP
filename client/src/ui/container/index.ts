import Inventory, { HOTBAR_SIZE, INVENTORY_SIZE, type InvOp, type Slots } from '../../inventory'
import { renderSlot } from '../hotbar'

export type ContainerOptions = {
  /** a title, or one that depends on the slot count (Chest / Large Chest) */
  title: string | ((slots: number) => string)
  /** inventory space of the container's slots */
  space: 'pack' | 'chest'
  /** the most slots it can show (a double chest: 54) */
  size: number
  /** the container's slots right now (null = it closed: the screen follows) */
  slots: () => Slots | null
  /** an inventory slot that cannot be touched while open (the open backpack), -1 = none */
  locked?: () => number
  /** an extra class for its layout (content phase 11: machines' 3 x 3 grid, a funnel's row of 5) */
  cls?: string
}

/**
 * A container above the inventory (backpack, chest): Java mouse rules,
 * shift-click moves between the two. Every click goes through the world, so
 * the server checks it in multiplayer.
 */
export default class ContainerScreen {
  constructor(inventory: Inventory, ops: (op: InvOp) => void, opts: ContainerOptions) {
    this.inventory = inventory
    this.ops = ops
    this.opts = opts
    // its own layout class, else the space's (backpack / chest)
    this.root.className = `inv-screen container-screen ${opts.cls ?? `${opts.space === 'pack' ? 'backpack' : opts.space}-screen`} hidden`
    this.root.innerHTML = `
      <div class="inv-title"></div>
      <div class="inv-grid pack-grid"></div>
      <div class="inv-title">Inventory</div>
      <div class="inv-grid main-grid"></div>
      <div class="inv-grid hotbar-grid"></div>`
    this.titleEl = this.root.querySelector('.inv-title') as HTMLElement
    document.body.appendChild(this.root)
    this.cursorEl.className = 'item cursor-stack hidden'
    document.body.appendChild(this.cursorEl)

    const grid = this.root.querySelector('.pack-grid') as HTMLElement
    const main = this.root.querySelector('.main-grid') as HTMLElement
    const hotbar = this.root.querySelector('.hotbar-grid') as HTMLElement
    for (let i = 0; i < opts.size; i++) grid.appendChild(this.slotEl(opts.space, i))
    for (let i = HOTBAR_SIZE; i < INVENTORY_SIZE; i++) main.appendChild(this.slotEl('inv', i))
    for (let i = 0; i < HOTBAR_SIZE; i++) hotbar.appendChild(this.slotEl('inv', i))

    document.addEventListener('mousemove', e => {
      if (!this.isOpen) return
      this.cursorEl.style.left = `${e.clientX}px`
      this.cursorEl.style.top = `${e.clientY}px`
    })
    inventory.onChange(this.render)
  }

  inventory: Inventory
  ops: (op: InvOp) => void
  opts: ContainerOptions
  root = document.createElement('div')
  cursorEl = document.createElement('div')
  isOpen = false
  onClose: (() => void) | null = null
  private boxEls: HTMLElement[] = []
  private invEls: HTMLElement[] = []
  private titleEl: HTMLElement
  private shown = -1

  private slotEl(space: 'pack' | 'chest' | 'inv', index: number) {
    const el = document.createElement('div')
    el.className = 'item'
    el.addEventListener('mousedown', e => {
      e.preventDefault()
      if (e.shiftKey) this.ops({ op: 'shift', space, i: index })
      else this.ops({ op: 'click', space, i: index, right: e.button === 2 })
    })
    if (space === 'inv') this.invEls[index] = el
    else this.boxEls[index] = el
    return el
  }

  /** show it (the caller already opened the container); false when there is nothing to show */
  show() {
    if (!this.opts.slots()) return false
    this.isOpen = true
    this.root.classList.remove('hidden')
    this.render()
    return true
  }

  close() {
    if (!this.isOpen) return
    this.isOpen = false
    // the cursor stack goes back into the inventory, the container closes on the server too
    this.ops({ op: 'close' })
    this.root.classList.add('hidden')
    this.cursorEl.classList.add('hidden')
    this.onClose?.()
  }

  render = () => {
    if (!this.isOpen) return
    const inv = this.inventory
    const slots = this.opts.slots()
    // closed elsewhere (death, the chest broke, out of reach): follow
    if (!slots) {
      this.isOpen = false
      this.root.classList.add('hidden')
      this.cursorEl.classList.add('hidden')
      this.onClose?.()
      return
    }
    // a double chest shows 54 slots, a single one 27
    const n = Math.min(this.opts.size, slots.length)
    if (n !== this.shown) {
      this.shown = n
      for (let i = 0; i < this.opts.size; i++) this.boxEls[i].style.display = i < n ? '' : 'none'
      const t = this.opts.title
      this.titleEl.textContent = typeof t === 'string' ? t : t(n)
      this.root.classList.toggle('large', n > 27)
    }
    for (let i = 0; i < n; i++) renderSlot(this.boxEls[i], slots[i] ?? null)
    const locked = this.opts.locked?.() ?? -1
    for (let i = 0; i < INVENTORY_SIZE; i++) {
      renderSlot(this.invEls[i], inv.slots[i])
      this.invEls[i].classList.toggle('locked', i === locked)
    }
    renderSlot(this.cursorEl, inv.cursor)
    this.cursorEl.classList.toggle('hidden', !inv.cursor)
  }
}
