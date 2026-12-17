import type Inventory from '../../inventory'
import { HOTBAR_SIZE, type InvOp } from '../../inventory'
import { allItems, getItem, type ItemDef } from '../../items'
import { BLOCK_DATA, ITEM_REGISTRY, WOODS } from '../../../../server/src/sim/content/index.ts'
import { COLORS } from '../../../../server/src/sim/content/data/building.ts'
import { CITY_ITEMS } from '../../../../server/src/sim/content/data/city.ts'
import { GARDEN_ITEMS, HOME_ITEMS, PAINTED_ITEMS, STREET_ITEMS } from '../../../../server/src/sim/content/data/paint.ts'
import { renderSlot } from '../hotbar'

/**
 * The tabs of a build game (2026-12-16: "colours for every block, lots of things in the inventory"): the
 * city, painted blocks in every colour, the home, the garden first; no tools, weapons, armour, food or
 * potions (nothing to fight or eat on the Build Ground: those items are not listed at all)
 */
type Tab = 'modern' | 'paint' | 'home' | 'garden' | 'natural' | 'wood' | 'colours' | 'stone' | 'decor' | 'redstone' | 'misc' | 'all'
const TABS: Tab[] = ['modern', 'paint', 'home', 'garden', 'natural', 'wood', 'colours', 'stone', 'decor', 'redstone', 'misc', 'all']
const TAB_LABELS: Record<Tab, string> = {
  modern: 'Modern City',
  paint: 'Painted Blocks',
  home: 'Home & Furniture',
  garden: 'Garden',
  natural: 'Natural',
  wood: 'Wood',
  colours: 'Colours',
  stone: 'Stone & Metal',
  decor: 'Decoration',
  redstone: 'Redstone',
  misc: 'Misc',
  all: 'All'
}
/** a picture for each tab (an item of that kind; else the tab's first item) */
const TAB_ICONS: Partial<Record<Tab, string>> = {
  modern: 'red_car',
  paint: 'light_blue_painted_planks',
  home: 'blue_couch',
  garden: 'garden_gnome',
  natural: 'grass_block',
  wood: 'oak_log',
  colours: 'magenta_glazed_terracotta',
  stone: 'stone_bricks',
  decor: 'orange_glow_lamp',
  redstone: 'piston',
  misc: 'bone_meal',
  all: 'chest'
}

/** what the colour tab holds, in row order (each kind in its 16 colours) */
const COLOUR_KINDS = ['wool', 'quilted_wool', 'carpet', 'concrete', 'concrete_powder', 'tiles', 'terracotta', 'glazed_terracotta', 'stained_glass', 'stained_glass_pane', 'glow_lamp', 'paper_lantern', 'candle', 'banner', 'dye']
const colourOf = (id: string): [number, number] | null => {
  for (let c = COLORS.length - 1; c >= 0; c--) {
    const pre = `${COLORS[c]}_`
    if (!id.startsWith(pre)) continue
    const k = COLOUR_KINDS.indexOf(id.slice(pre.length))
    if (k >= 0) return [k, c]
  }
  return null
}
const WOOD_IDS = WOODS.map(w => w.id)
const NATURAL = /(^|_)ore$|grass_block|^dirt$|coarse_dirt|podzol|^sand$|red_sand$|ember_sand|gravel|^clay$|^mud$|ice$|snow|moss_block|thirsty_moss|soaked_moss|leaves$|_log$|^stone$|^basalt$|^cobblestone$|obsidian|^cactus$|pumpkin$|melon$|^reed|bedrock|^marble$|^granite$|^slate$|cinder_rock|drift_stone/
const DECOR = /torch|lantern|^ivy$|^fern$|_painting$|^sign$|_chair$|_table$|flower_pot|^potted_|sapling|mushroom|toadstool|candle|bookshelf|_head$|_skull$|banner|^bed$|_bed$|lamp|chandelier/

/** time a frame may spend drawing the list's icons not drawn before (ms) */
const ICON_MS = 4

/** the modern world's things (data/city.ts, the street's from data/paint.ts): their own tab, in its order */
const CITY_ORDER = new Map([...CITY_ITEMS, ...STREET_ITEMS].map((id, i) => [id, i]))
/** data/paint.ts: the painted blocks, the home, the garden, each in its own order */
const ORDERED: [Tab, Map<string, number>][] = [
  ['modern', CITY_ORDER],
  ['paint', new Map(PAINTED_ITEMS.map((id, i) => [id, i]))],
  ['home', new Map(HOME_ITEMS.map((id, i) => [id, i]))],
  ['garden', new Map(GARDEN_ITEMS.map((id, i) => [id, i]))]
]
const ORDER_OF = new Map(ORDERED)
/** of the old game's tools, what helps building: water in, water out */
const KEEP_TOOLS = new Set(['bucket', 'water_bucket'])

/** the tab an item is shown in (null: not listed: tools, weapons, armour, food, potions) */
const groupOf = (d: ItemDef): Tab | null => {
  const id = d.id
  for (const [tab, order] of ORDERED) if (order.has(id)) return tab
  if (KEEP_TOOLS.has(id)) return 'misc'
  const block = d.block !== undefined ? BLOCK_DATA[d.block] : undefined
  // (a block is always listed: a pumpkin is food and a block)
  if (!block && (id.includes('potion') || d.category === 'tools' || d.category === 'combat' || d.category === 'food')) return null
  if (colourOf(id)) return 'colours'
  const wood = WOOD_IDS.find(w => id.startsWith(`${w}_`))
  // chairs and tables are furniture: the decoration tab
  if (wood && !id.endsWith('_sapling') && !id.endsWith('_leaves') && !/_chair$|_table$/.test(id)) return 'wood'
  if (block && (block.cross || DECOR.test(id) || (block.light && block.solid === false))) return 'decor'
  if (DECOR.test(id)) return 'decor'
  if (d.category === 'redstone') return 'redstone'
  if (block && NATURAL.test(id)) return 'natural'
  if (d.category === 'building') return 'stone'
  return 'misc'
}

/**
 * Creative inventory (the E screen in a creative world, in place of the crafting grid): every item a
 * player may hold, by tab, with search. Click: a full stack onto the cursor; right-click: one;
 * shift-click: a stack straight into a free hotbar slot. Clicking the list (or the bin) while holding
 * a stack throws that stack away. All of it goes through the world's inventory actions (`creative` op).
 *
 * The slots are made once; their icons are drawn only when scrolled into view (an IntersectionObserver),
 * so the first open does not draw hundreds of icons at once on a phone.
 */
export default class CreativePane {
  constructor(inventory: Inventory, ops: (op: InvOp) => void) {
    this.inventory = inventory
    this.ops = ops
    this.root.className = 'creative-pane hidden'
    this.root.innerHTML = `
      <div class="cr-tabs"></div>
      <div class="cr-tab-name"></div>
      <div class="cr-row">
        <input class="cr-search" placeholder="Search items..." maxlength="30" />
        <div class="item cr-bin" title="Drop an item here to throw it away"></div>
      </div>
      <div class="cr-list"></div>
      <div class="cr-empty hidden">No items found</div>`
    this.list = this.root.querySelector('.cr-list') as HTMLElement
    this.search = this.root.querySelector('.cr-search') as HTMLInputElement
    this.empty = this.root.querySelector('.cr-empty') as HTMLElement
    this.tabName = this.root.querySelector('.cr-tab-name') as HTMLElement
    const tabs = this.root.querySelector('.cr-tabs') as HTMLElement
    for (const t of TABS) {
      const b = document.createElement('button')
      b.className = 'cr-tab'
      b.title = TAB_LABELS[t]
      b.innerHTML = `<i class="cr-tab-icon"></i>`
      b.addEventListener('mousedown', e => {
        e.preventDefault()
        this.setTab(t)
      })
      this.tabEls.set(t, b)
      tabs.appendChild(b)
    }
    this.search.addEventListener('input', () => this.filter())
    const bin = this.root.querySelector('.cr-bin') as HTMLElement
    bin.addEventListener('mousedown', e => {
      e.preventDefault()
      if (this.inventory.cursor) this.ops({ op: 'creative', id: null })
    })
    // icons only for the slots that come into view, a few each frame (a tab's first screenful of icons
    // not drawn yet was one long task on a slow phone)
    this.observer = new IntersectionObserver(
      entries => {
        for (const en of entries) {
          if (!en.isIntersecting) continue
          this.iconQueue.push(en.target as HTMLElement)
          this.observer.unobserve(en.target)
        }
        if (this.iconQueue.length && !this.iconFrame) this.iconFrame = requestAnimationFrame(this.drawIcons)
      },
      { root: this.list, rootMargin: '120px 0px' }
    )
  }

  root = document.createElement('div')
  private inventory: Inventory
  private ops: (op: InvOp) => void
  private list: HTMLElement
  private search: HTMLInputElement
  private empty: HTMLElement
  private tabName: HTMLElement
  private tab: Tab = 'modern'
  private tabEls = new Map<Tab, HTMLElement>()
  private slots: { el: HTMLElement; def: ItemDef; name: string; tab: Tab }[] = []
  private defOf = new WeakMap<HTMLElement, ItemDef>()
  private observer: IntersectionObserver
  private built = false
  /** slots come into view whose icons are still to draw, and the frame that draws the next few */
  private iconQueue: HTMLElement[] = []
  private iconHead = 0
  private iconFrame = 0
  private drawIcons = () => {
    this.iconFrame = 0
    const q = this.iconQueue
    // at least one a frame, more while this frame has time (an icon drawn before costs next to nothing)
    const end = performance.now() + ICON_MS
    do {
      const el = q[this.iconHead++]
      const def = this.defOf.get(el)
      if (def) renderSlot(el, { id: def.id, count: 1 })
    } while (this.iconHead < q.length && performance.now() < end)
    if (this.iconHead < q.length) this.iconFrame = requestAnimationFrame(this.drawIcons)
    else q.length = this.iconHead = 0
  }

  /** the slots and tab pictures, made the first time it is shown */
  private build() {
    this.built = true
    // by tab, then: colours kind by kind (each in the 16 colours), wood by wood, the rest as listed
    const order = new Map(TABS.map((t, i) => [t, i]))
    const items = allItems()
      .filter(d => !ITEM_REGISTRY.get(d.id)?.hidden)
      .map((d, i) => {
        const tab = groupOf(d)
        if (!tab) return null
        const col = tab === 'colours' ? colourOf(d.id) : null
        const wood = tab === 'wood' ? WOOD_IDS.findIndex(w => d.id.startsWith(`${w}_`)) : 0
        const own = ORDER_OF.get(tab)?.get(d.id)
        return { d, tab, key: col ? col[0] * 100 + col[1] : own ?? wood * 10000 + i }
      })
      .filter(e => e !== null)
      .sort((a, b) => order.get(a.tab)! - order.get(b.tab)! || a.key - b.key)
    const frag = document.createDocumentFragment()
    for (const { d, tab } of items) {
      const el = document.createElement('div')
      el.className = 'item cr-item'
      el.addEventListener('mousedown', e => {
        e.preventDefault()
        this.pick(d, e.button === 2, e.shiftKey)
      })
      this.defOf.set(el, d)
      this.slots.push({ el, def: d, name: d.name.toLowerCase(), tab })
      frag.appendChild(el)
    }
    this.list.appendChild(frag)
    for (const [t, b] of this.tabEls) {
      // the tab's own picture, else its first item
      const icon = (getItem(TAB_ICONS[t]) ?? this.slots.find(s => s.tab === t)?.def)?.icon
      const i = b.querySelector('.cr-tab-icon') as HTMLElement
      if (icon) i.style.backgroundImage = `url(${icon})`
    }
  }

  private pick(d: ItemDef, right: boolean, shift: boolean) {
    const inv = this.inventory
    // holding something: the list takes it away (as the bin does)
    if (inv.cursor) {
      this.ops({ op: 'creative', id: null })
      return
    }
    if (shift) {
      let free = -1
      for (let i = 0; i < HOTBAR_SIZE; i++)
        if (!inv.slots[i]) {
          free = i
          break
        }
      this.ops({ op: 'creative', id: d.id, slot: free >= 0 ? free : inv.selected })
      return
    }
    this.ops({ op: 'creative', id: d.id, count: right ? 1 : d.maxStack })
  }

  private setTab(t: Tab) {
    this.tab = t
    this.search.value = ''
    this.filter()
    this.list.scrollTop = 0
  }

  /** show the slots of the tab (or every slot matching the search) */
  private filter() {
    const text = this.search.value.trim().toLowerCase()
    for (const [t, b] of this.tabEls) b.classList.toggle('selected', !text && t === this.tab)
    // the chosen tab's name under the tabs (inside a tab a long name spilled over its neighbours)
    const name = text ? 'Search' : TAB_LABELS[this.tab]
    if (this.tabName.textContent !== name) this.tabName.textContent = name
    let shown = 0
    for (const s of this.slots) {
      const on = text ? s.name.includes(text) || s.def.id.includes(text) : this.tab === 'all' || s.tab === this.tab
      s.el.classList.toggle('hidden', !on)
      if (on) {
        shown++
        // not drawn yet: drawn when it scrolls into view
        if (!s.el.querySelector('img')) this.observer.observe(s.el)
      }
    }
    this.empty.classList.toggle('hidden', shown > 0)
  }

  show(on: boolean) {
    this.root.classList.toggle('hidden', !on)
    if (!on) return
    if (!this.built) this.build()
    this.filter()
  }
}
