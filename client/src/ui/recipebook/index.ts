import type Inventory from '../../inventory'
import type { InvOp } from '../../inventory'
import { BOOK, countItems, isUnlocked, timesAvailable, type BookEntry } from '../../../../server/src/sim/recipebook.ts'
import { CATEGORIES, type Category } from '../../../../server/src/sim/content/index.ts'
import { getItem } from '../../items'
import { renderSlot } from '../hotbar'

type Tab = 'all' | Category
const TAB_LABELS: Record<Tab, string> = { all: 'All', building: 'Building', tools: 'Tools', combat: 'Combat', food: 'Food', redstone: 'Redstone', misc: 'Misc' }
const OPEN_KEY = 'mc-recipe-book-open'

const nameOf = (id: string) => getItem(id)?.name ?? id
const needsText = (e: BookEntry) =>
  e.needs.map(n => `${n.count} x ${nameOf(n.options[0])}${n.options.length > 1 ? ' (any kind)' : ''}`).join(', ')

/**
 * Recipe Book (inventory and crafting table screens): the recipes the player has unlocked (any
 * ingredient or the result has been in their inventory), by tab, with search and "craftable only".
 * Click a recipe to lay it into the grid (shift: as many sets as fit); smelting recipes are hints.
 */
export default class RecipeBook {
  constructor(inventory: Inventory, ops: (op: InvOp) => void) {
    this.inventory = inventory
    this.ops = ops
    this.root.className = 'recipe-book hidden'
    this.root.innerHTML = `
      <div class="rb-head">
        <span class="rb-title">Recipe Book</span>
        <button class="rb-close" title="Close">x</button>
      </div>
      <input class="rb-search" placeholder="Search..." maxlength="30" />
      <div class="rb-tabs"></div>
      <label class="rb-only"><input type="checkbox" class="rb-craftable" /> Craftable only</label>
      <div class="rb-list"></div>
      <div class="rb-status"></div>`
    const q = <T extends HTMLElement>(s: string) => this.root.querySelector(s) as T
    this.search = q('.rb-search')
    this.list = q('.rb-list')
    this.status = q('.rb-status')
    this.craftableOnly = q('.rb-craftable')
    const tabs = q('.rb-tabs')
    for (const t of ['all', ...CATEGORIES] as Tab[]) {
      const b = document.createElement('button')
      b.className = `rb-tab${t === 'all' ? ' selected' : ''}`
      b.textContent = TAB_LABELS[t]
      b.dataset.tab = t
      b.addEventListener('mousedown', e => {
        e.preventDefault()
        this.tab = t
        tabs.querySelectorAll('.rb-tab').forEach(x => x.classList.toggle('selected', x === b))
        this.render()
      })
      tabs.appendChild(b)
    }
    this.search.addEventListener('input', () => this.render())
    this.craftableOnly.addEventListener('change', () => this.render())
    q('.rb-close').addEventListener('mousedown', e => {
      e.preventDefault()
      this.setOpen(false)
    })
    try {
      this.wantOpen = localStorage.getItem(OPEN_KEY) === '1'
    } catch {
      /* no storage */
    }
  }

  root = document.createElement('div')
  private inventory: Inventory
  private ops: (op: InvOp) => void
  private search: HTMLInputElement
  private list: HTMLElement
  private status: HTMLElement
  private craftableOnly: HTMLInputElement
  private tab: Tab = 'all'
  private size: 2 | 3 = 2
  /** the player's choice, kept between screens */
  wantOpen = false
  isOpen = false

  /** the screen it belongs to opened (2x2 or crafting table) */
  attach(size: 2 | 3) {
    this.size = size
    this.status.textContent = ''
    this.setOpen(this.wantOpen)
  }

  detach() {
    this.isOpen = false
    this.root.classList.add('hidden')
  }

  toggle() {
    this.setOpen(!this.isOpen)
  }

  private setOpen(on: boolean) {
    this.isOpen = on
    this.wantOpen = on
    this.root.classList.toggle('hidden', !on)
    try {
      localStorage.setItem(OPEN_KEY, on ? '1' : '0')
    } catch {
      /* no storage */
    }
    if (on) this.render()
  }

  /** what to show in the status line for a recipe */
  private describe(e: BookEntry, times: number) {
    const result = `${e.result.count > 1 ? `${e.result.count} x ` : ''}${nameOf(e.result.id)}`
    if (e.kind === 'smelting') return `${result}: smelt ${needsText(e)} in a furnace`
    if (e.needsTable && this.size === 2) return `${result}: needs a Crafting Table (${needsText(e)})`
    if (!times) return `${result}: missing ingredients (${needsText(e)})`
    return `${result}: ${needsText(e)}. Click to fill the grid, shift-click for ${times > 1 ? 'as many as you can' : 'one'}`
  }

  render() {
    if (!this.isOpen) return
    const inv = this.inventory
    const counts = countItems(inv.slots, inv.grid)
    const text = this.search.value.trim().toLowerCase()
    const onlyCraftable = this.craftableOnly.checked
    const frag = document.createDocumentFragment()
    let shown = 0
    // every recipe: the unlocked ones (an ingredient or the result has been in the inventory) first,
    // the rest after them, dimmed with a lock, still telling what they need
    const ordered = [...BOOK.filter(e => isUnlocked(e, inv.seen)), ...BOOK.filter(e => !isUnlocked(e, inv.seen))]
    for (const e of ordered) {
      const unlocked = isUnlocked(e, inv.seen)
      if (this.tab !== 'all' && e.category !== this.tab) continue
      if (text && !nameOf(e.result.id).toLowerCase().includes(text)) continue
      const times = e.kind === 'crafting' ? timesAvailable(e, counts) : 0
      const usable = e.kind === 'crafting' && times > 0 && !(e.needsTable && this.size === 2)
      if (onlyCraftable && !usable) continue
      const el = document.createElement('div')
      const state = !unlocked ? 'locked' : e.kind === 'smelting' ? 'smelt' : usable ? 'craftable' : e.needsTable && this.size === 2 ? 'table' : 'missing'
      el.className = `item rb-recipe ${state}`
      el.dataset.recipe = e.id
      renderSlot(el, e.result)
      const info = unlocked ? this.describe(e, times) : `${nameOf(e.result.id)}: not found yet. Needs ${needsText(e)}${e.kind === 'smelting' ? ' (in a furnace)' : ''}`
      el.title = info
      el.addEventListener('mouseenter', () => (this.status.textContent = info))
      el.addEventListener('mousedown', ev => {
        ev.preventDefault()
        this.status.textContent = info
        if (usable) this.ops({ op: 'fill', recipe: e.id, size: this.size, all: ev.shiftKey })
      })
      frag.appendChild(el)
      shown++
    }
    this.list.textContent = ''
    if (!shown) {
      const empty = document.createElement('div')
      empty.className = 'rb-empty'
      empty.textContent = text || onlyCraftable ? 'Nothing matches.' : 'No recipes here yet.'
      this.list.appendChild(empty)
    } else this.list.appendChild(frag)
  }
}
