import Inventory, { HOTBAR_SIZE, INVENTORY_SIZE, type InvOp } from '../../inventory'
import { getItem } from '../../items'
import { renderSlot } from '../hotbar'

/**
 * Inventory screen (E). Java mouse rules: left = whole stack, right = one / half, shift-click = quick move.
 * Top left: the armour slots (head, chest, legs, feet) and the off hand; empty ones show a faint outline
 * of what goes there. Shift-click puts armour on.
 */

/** empty equipment slots show a faint picture of what goes there */
const EQUIP_HINTS = ['leather_helmet', 'leather_chestplate', 'leather_leggings', 'leather_boots', 'shield']
const EQUIP_TITLES = ['Head', 'Chest', 'Legs', 'Feet', 'Off hand']
export default class InventoryScreen {
  constructor(inventory: Inventory, ops: (op: InvOp) => void) {
    this.inventory = inventory
    this.ops = ops
    this.root.className = 'inv-screen hidden'
    this.root.innerHTML = `
      <div class="inv-title">Inventory</div>
      <div class="inv-craft">
        <div class="inv-equip" id="inv-equip"><div class="inv-grid armor-grid" id="armor-grid"></div></div>
      </div>
      <div class="inv-grid main-grid" id="main-grid"></div>
      <div class="inv-grid hotbar-grid" id="hotbar-grid"></div>`
    document.body.appendChild(this.root)
    this.cursorEl.className = 'item cursor-stack hidden'
    document.body.appendChild(this.cursorEl)

    const mainGrid = this.root.querySelector('#main-grid') as HTMLElement
    const hotbarGrid = this.root.querySelector('#hotbar-grid') as HTMLElement
    const equipBox = this.root.querySelector('#inv-equip') as HTMLElement
    const armorGrid = this.root.querySelector('#armor-grid') as HTMLElement
    for (let i = 0; i < 5; i++) {
      const el = document.createElement('div')
      el.className = `item equip-slot${i === 4 ? ' off-slot' : ''}`
      el.title = EQUIP_TITLES[i]
      const hint = document.createElement('div')
      hint.className = 'equip-hint'
      const icon = getItem(EQUIP_HINTS[i])?.icon
      if (icon) hint.style.backgroundImage = `url(${icon})`
      el.appendChild(hint)
      el.addEventListener('mousedown', e => {
        e.preventDefault()
        if (e.shiftKey) this.ops({ op: 'shift', space: 'equip', i })
        else this.ops({ op: 'click', space: 'equip', i, right: e.button === 2 })
      })
      this.equipEls[i] = el
      if (i < 4) armorGrid.appendChild(el)
      else equipBox.appendChild(el)
    }
    for (let i = HOTBAR_SIZE; i < INVENTORY_SIZE; i++) mainGrid.appendChild(this.slotEl(i))
    for (let i = 0; i < HOTBAR_SIZE; i++) hotbarGrid.appendChild(this.slotEl(i))

    document.addEventListener('mousemove', e => {
      if (!this.isOpen) return
      this.cursorEl.style.left = `${e.clientX}px`
      this.cursorEl.style.top = `${e.clientY}px`
    })

    inventory.onChange(this.render)
  }

  inventory: Inventory
  /** every change goes through the world (server-checked) */
  ops: (op: InvOp) => void
  root = document.createElement('div')
  cursorEl = document.createElement('div')
  isOpen = false
  private slotEls: HTMLElement[] = []
  private equipEls: HTMLElement[] = []
  onClose: (() => void) | null = null

  private slotEl(index: number) {
    const el = document.createElement('div')
    el.className = 'item'
    el.addEventListener('mousedown', e => {
      e.preventDefault()
      if (e.shiftKey) this.ops({ op: 'shift', space: 'inv', i: index })
      else this.ops({ op: 'click', space: 'inv', i: index, right: e.button === 2 })
    })
    this.slotEls[index] = el
    return el
  }

  open() {
    this.isOpen = true
    this.root.classList.remove('hidden')
    this.render()
  }

  /**
   * Lay the screen out once, unseen, while a world is entered: the browser's first layout of it (its
   * text shaped in the pixel font, every slot's style) was a quarter-second freeze on a slow phone the
   * first time the inventory opened. Nothing is sent or moved (not a real open / close).
   */
  warm() {
    if (this.isOpen) return
    this.root.style.visibility = 'hidden'
    this.root.classList.remove('hidden')
    this.isOpen = true
    this.render()
    void this.root.offsetHeight
    this.isOpen = false
    this.root.classList.add('hidden')
    this.root.style.visibility = ''
  }

  close() {
    if (!this.isOpen) return
    this.isOpen = false
    // the cursor stack goes back into the inventory
    this.ops({ op: 'close' })
    this.root.classList.add('hidden')
    this.cursorEl.classList.add('hidden')
    this.onClose?.()
  }

  render = () => {
    if (!this.isOpen) return
    const inv = this.inventory
    for (let i = 0; i < INVENTORY_SIZE; i++) renderSlot(this.slotEls[i], inv.slots[i])
    for (let i = 0; i < 5; i++) {
      renderSlot(this.equipEls[i], inv.equip[i])
      this.equipEls[i].classList.toggle('filled', !!inv.equip[i])
    }
    renderSlot(this.cursorEl, inv.cursor)
    this.cursorEl.classList.toggle('hidden', !inv.cursor)
  }
}
