/**
 * Player inventory shared by the server and the browser: 36 slots (0-8 =
 * hotbar), the cursor stack of an open screen and a 3x3 crafting grid.
 *
 * Backpacks carry their 27 slots inside the stack (`items`). One can be open
 * at a time (`openPack` = its slot, locked while open); a backpack never goes
 * inside a backpack or a furnace, and whenever one becomes an item on the
 * ground its contents spill next to it (nothing is ever lost).
 *
 * Every change a player makes goes through `applyInvOp` (or the session's
 * block / combat / furnace actions), so the server can replay exactly what
 * the browser predicted. Pure data, no DOM.
 *
 * `seen`: every item that has ever been in the inventory (saved with it). The Recipe Book shows the
 * recipes these unlock; "fill" lays a recipe into the crafting grid (recipebook.ts).
 *
 * `equip`: what is worn (head, chest, legs, feet) and the off hand (a shield, or anything). Armour
 * only goes into its own slot; tools, armour, bows and shields keep their wear (`damage`).
 *
 * Content phase 8: single items (stack size 1) may carry enchantments (`ench`), a name from the anvil
 * (`name`) and the anvil's work count (`work`); stackable items never do, so stacks merge as before.
 * The inventory also holds the player's experience (`xp`, total points) and enchanting seed
 * (`enchSeed`: the altar's offers); the 'enchant', 'anvil' and 'grind' ops use the crafting grid's
 * first two cells as the workstation's slots (sim/enchant.ts has the rules).
 */
import { TRIMS, TRIM_MATERIALS } from './content/data/drift.ts'
import { BLOCK_DEFS, ITEM_TO_BLOCK, PLACE_VARIANT, TOOLS, isBed, isBedHead, isChest } from './blocks.ts'
import { ARMOR_SLOT_INDEX, EQUIP_SIZE, OFFHAND } from './combat.ts'
import { BLOCK_DATA, ITEM_REGISTRY, RECIPE_REGISTRY, resolveIngredient } from './content/index.ts'
import { RECIPE_BY_ID, consumeGrid, matchRecipe } from './crafting.ts'
import { BACKPACK, BACKPACK_SIZE, FOOD, durabilityOf, isKnownItem, maxStackOf } from './items.ts'
import { countItems, planCraft } from './recipebook.ts'
import {
  AZURITE,
  altarOffers,
  anvilResult,
  cleanEnch,
  cleanName,
  enchLevel,
  enchanted,
  grindResult,
  nextSeed,
  steadfastSkip,
  type Ench
} from './enchant.ts'
import { levelOf, spendLevels } from './xp.ts'
import { applyEffects, cleanEffects, type Effects } from './effects.ts'

export const HOTBAR_SIZE = 9
export const INVENTORY_SIZE = 36
export const GRID_SIZE = 9

export type ItemStack = {
  id: string
  count: number
  damage?: number
  items?: Slots
  /** enchantments (single items only): id -> level */
  ench?: Ench
  /** a name given at the anvil (single items only) */
  name?: string
  /** anvil jobs done on it (each makes the next dearer) */
  work?: number
  /** content phase 12: an armour trim, "pattern:material" (single items only) */
  trim?: string
}
export type Slots = (ItemStack | null)[]
/** seen: sent only when it grew (the server knows the last one it sent) */
export type InvSnapshot = { slots: Slots; selected: number; cursor: ItemStack | null; grid: Slots; openPack?: number; seen?: string[]; equip?: Slots; xp?: number; enchSeed?: number; effects?: Effects }
export type InvSpace = 'inv' | 'grid' | 'pack' | 'chest' | 'equip'

export type InvOp =
  | { op: 'select'; i: number }
  | { op: 'click'; space: InvSpace; i: number; right: boolean }
  | { op: 'shift'; space: InvSpace; i: number }
  | { op: 'craft'; size: 2 | 3; all: boolean }
  /** Recipe Book: put a recipe's ingredients into the grid (all = as many sets as fit) */
  | { op: 'fill'; recipe: string; size: 2 | 3; all: boolean }
  /** stonecutter: one input from the inventory becomes the recipe's result (all = every input) */
  | { op: 'cut'; recipe: string; all: boolean }
  | { op: 'openPack' }
  /** put on the held armour piece (swaps with what is worn there) */
  | { op: 'wear' }
  | { op: 'swapHands' }
  /** enchanting altar: take offer 0..2 for the item in grid cell 0 (azurite in cell 1) */
  | { op: 'enchant'; choice: number; at?: number[] }
  /** anvil: the result of grid cells 0 and 1 (and the name typed) to the cursor */
  | { op: 'anvil'; name?: string; at?: number[] }
  | { op: 'smith'; at?: number[] }
  /** grindstone: the result of grid cells 0 and 1 to the cursor */
  | { op: 'grind'; at?: number[] }
  | { op: 'close' }
  /**
   * creative only: a stack of any item onto the cursor (id null: the cursor's stack is thrown away),
   * or with `slot` straight into that hotbar slot, which is then selected (pick block)
   */
  | { op: 'creative'; id: string | null; count?: number; slot?: number }

export const isBackpack = (s: ItemStack | null | undefined): s is ItemStack => !!s && s.id === BACKPACK

/** the equipment slot an armour piece goes in (-1 = not armour) */
export const armorSlotOf = (id: string | null | undefined) => {
  const a = id ? ITEM_REGISTRY.get(id)?.armor : undefined
  return a ? ARMOR_SLOT_INDEX[a.slot] : -1
}
/** may this stack go into equipment slot i? (armour into its own slot; the off hand takes anything but a backpack) */
export const fitsEquip = (s: ItemStack | null, i: number) => !s || (i === OFFHAND ? !isBackpack(s) : armorSlotOf(s.id) === i)

/** clean a stack from a save or a message; null when invalid (a backpack inside a backpack too) */
export const cleanStack = (s: unknown, nested = false): ItemStack | null => {
  if (!s || typeof s !== 'object') return null
  const { id, count, damage, items } = s as { id?: unknown; count?: unknown; damage?: unknown; items?: unknown }
  if (!isKnownItem(id)) return null
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 1) return null
  if (id === BACKPACK && nested) return null
  const out: ItemStack = { id, count: Math.min(count, maxStackOf(id)) }
  const dur = durabilityOf(id)
  if (dur > 0 && typeof damage === 'number' && Number.isFinite(damage) && damage > 0) out.damage = Math.min(Math.floor(damage), dur - 1)
  if (maxStackOf(id) === 1) {
    const { ench, name, work } = s as { ench?: unknown; name?: unknown; work?: unknown }
    const e = cleanEnch(id, ench)
    if (e) out.ench = e
    const n = cleanName(name)
    if (n) out.name = n
    if (typeof work === 'number' && Number.isInteger(work) && work > 0) out.work = Math.min(work, 30)
    const { trim } = s as { trim?: unknown }
    if (typeof trim === 'string' && TRIM_RE.test(trim) && ITEM_REGISTRY.get(id)?.armor) out.trim = trim
  }
  if (id === BACKPACK && Array.isArray(items) && items.some(Boolean)) {
    const slots: Slots = new Array(BACKPACK_SIZE).fill(null)
    items.slice(0, BACKPACK_SIZE).forEach((it, i) => (slots[i] = cleanStack(it, true)))
    out.items = slots
  }
  return out
}

const copy = (s: ItemStack | null): ItemStack | null => {
  if (!s) return null
  const c: ItemStack = { ...s }
  if (s.items) c.items = s.items.map(copy)
  if (s.ench) c.ench = { ...s.ench }
  return c
}

/** what lands on the ground for a stack: itself, plus a backpack's contents (the backpack emptied) */
export const spillOf = (s: ItemStack): ItemStack[] => {
  // the stack keeps its wear, enchantments and name; a backpack lands empty beside its contents
  const { items: _items, ...rest } = s
  const out: ItemStack[] = [rest]
  if (s.items) for (const it of s.items) if (it) out.push({ id: it.id, count: it.count })
  return out
}

export default class Inventory {
  slots: Slots = new Array(INVENTORY_SIZE).fill(null)
  /** selected hotbar index */
  selected = 0
  /** stack picked up with the mouse in an open screen */
  cursor: ItemStack | null = null
  /** crafting grid, always 3x3 row-major (the 2x2 uses cells 0, 1, 3, 4) */
  grid: Slots = new Array(GRID_SIZE).fill(null)
  /** slot of the open backpack (-1 = none); that slot is locked while open */
  openPack = -1
  /** worn armour (0-3: head, chest, legs, feet) and the off hand (4) */
  equip: Slots = new Array(EQUIP_SIZE).fill(null)
  /** every item id that has been in this inventory (unlocks Recipe Book recipes) */
  seen = new Set<string>()
  /** grows with `seen` (the server sends it again when this changed) */
  seenVersion = 0
  /** experience points (levels follow from it: xp.ts) */
  xp = 0
  /** the enchanting altar's seed: the same offers until the player enchants something */
  enchSeed = (Math.random() * 4294967296) >>> 0
  /** status effects (sim/effects.ts): id -> amplifier and the world time they end */
  effects: Effects = {}
  /**
   * Creative: what is used (a block placed, food, a thrown potion, an arrow) stays in the hand and
   * nothing wears out. Set by the world from its game mode; never saved with the inventory.
   */
  infinite = false

  private listeners = new Set<() => void>()

  onChange(cb: () => void) {
    this.listeners.add(cb)
    return () => {
      this.listeners.delete(cb)
    }
  }
  changed() {
    this.noteSeen()
    for (const cb of this.listeners) cb()
  }

  /** remember every item now in the inventory, cursor, grid and backpacks */
  private noteSeen() {
    const note = (st: ItemStack | null | undefined) => {
      if (!st) return
      if (!this.seen.has(st.id)) {
        this.seen.add(st.id)
        this.seenVersion++
      }
      if (st.items) for (const it of st.items) note(it)
    }
    for (const st of this.slots) note(st)
    note(this.cursor)
    for (const st of this.grid) note(st)
    for (const st of this.equip) note(st)
  }

  get held(): ItemStack | null {
    return this.slots[this.selected]
  }

  get offhand(): ItemStack | null {
    return this.equip[OFFHAND]
  }

  select(index: number) {
    this.selected = ((index % HOTBAR_SIZE) + HOTBAR_SIZE) % HOTBAR_SIZE
    this.changed()
  }

  /** Add items; returns how many did not fit. */
  add(id: string, count: number): number {
    if (!isKnownItem(id) || count <= 0) return count
    const max = maxStackOf(id)
    let left = count
    for (let i = 0; i < INVENTORY_SIZE && left > 0; i++) {
      const s = this.slots[i]
      if (s && s.id === id && max > 1 && s.count < max) {
        const n = Math.min(max - s.count, left)
        s.count += n
        left -= n
      }
    }
    for (let i = 0; i < INVENTORY_SIZE && left > 0; i++) {
      if (!this.slots[i]) {
        const n = Math.min(max, left)
        this.slots[i] = { id, count: n }
        left -= n
      }
    }
    if (left !== count) this.changed()
    return left
  }

  /** Add a whole stack, keeping tool wear and backpack contents; returns how many did not fit. */
  addStack(s: ItemStack): number {
    if (maxStackOf(s.id) > 1) return this.add(s.id, s.count)
    const i = this.slots.indexOf(null)
    if (i < 0) return s.count
    this.slots[i] = s
    this.changed()
    return 0
  }

  /** the open backpack's slots (null when none is open) */
  get pack(): Slots | null {
    const b = this.openPack >= 0 ? this.slots[this.openPack] : null
    if (!isBackpack(b)) return null
    if (!b.items) b.items = new Array(BACKPACK_SIZE).fill(null)
    return b.items
  }

  /** how many of `id` would fit right now */
  room(id: string) {
    if (!isKnownItem(id)) return 0
    const max = maxStackOf(id)
    let n = 0
    for (const s of this.slots) {
      if (!s) n += max
      else if (s.id === id && max > 1) n += max - s.count
    }
    return n
  }

  /** One item used up (placed, eaten, thrown, shot): taken, but not in creative (`infinite`). */
  use(count = 1, index = this.selected) {
    return this.infinite ? !!this.slots[index] : this.take(count, index)
  }

  /** Remove `count` from a slot (default: the held slot). */
  take(count = 1, index = this.selected) {
    const s = this.slots[index]
    if (!s) return false
    s.count -= count
    if (s.count <= 0) this.slots[index] = null
    this.changed()
    return true
  }

  count(id: string) {
    let n = 0
    for (const s of this.slots) if (s && s.id === id) n += s.count
    return n
  }

  /** Remove `count` of `id` (plain stacks before enchanted or named ones); false, taking nothing, when there are fewer. */
  remove(id: string, count: number) {
    if (count <= 0 || this.count(id) < count) return false
    let left = count
    for (const plain of [true, false])
      for (let i = this.slots.length - 1; i >= 0 && left > 0; i--) {
        const s = this.slots[i]
        if (!s || s.id !== id || (plain && (s.ench || s.name))) continue
        const n = Math.min(s.count, left)
        s.count -= n
        left -= n
        if (s.count <= 0) this.slots[i] = null
      }
    this.changed()
    return true
  }

  /** Use durability of the held tool (or bow, shield...); breaks it at 0. Returns true when it broke. */
  damageHeld(points = 1) {
    return this.wear(this.slots, this.selected, points)
  }

  /** Wear what is in equipment slot i (armour, the off hand's shield). Returns true when it broke. */
  damageEquip(i: number, points = 1) {
    return this.wear(this.equip, i, points)
  }

  private wear(slots: Slots, i: number, points: number) {
    const s = slots[i]
    const dur = s ? durabilityOf(s.id) : 0
    if (!s || !dur || points <= 0 || this.infinite) return false
    // Steadfast: each point may be skipped (armour holds less well)
    const skip = steadfastSkip(enchLevel(s, 'steadfast'), slots === this.equip && i < OFFHAND)
    if (skip > 0) {
      let n = 0
      for (let k = 0; k < points; k++) if (Math.random() >= skip) n++
      points = n
      if (points <= 0) return false
    }
    s.damage = (s.damage ?? 0) + points
    const broke = s.damage >= dur
    if (broke) slots[i] = null
    this.changed()
    return broke
  }

  /** Put a stack back into the inventory; what does not fit comes back ready to drop. */
  private putBack(s: ItemStack): ItemStack[] {
    const left = this.addStack(s)
    return left > 0 ? spillOf({ ...s, count: left }) : []
  }

  /** Everything in the crafting grid back into the inventory (returns what did not fit). */
  returnGrid(): ItemStack[] {
    const spill: ItemStack[] = []
    for (let i = 0; i < GRID_SIZE; i++) {
      const s = this.grid[i]
      if (!s) continue
      this.grid[i] = null
      spill.push(...this.putBack(s))
    }
    this.changed()
    return spill
  }

  /** The cursor stack back into the inventory (returns what did not fit). */
  returnCursor(): ItemStack[] {
    const c = this.cursor
    if (!c) return []
    this.cursor = null
    const spill = this.putBack(c)
    this.changed()
    return spill
  }

  /** an open screen closes: backpack, crafting grid and cursor (returns what did not fit) */
  closeScreens(): ItemStack[] {
    this.openPack = -1
    return [...this.returnGrid(), ...this.returnCursor()]
  }

  /** every stack the player carries (slots, cursor, grid, backpack contents) and empty it all */
  takeEverything(): ItemStack[] {
    const out: ItemStack[] = []
    for (const s of [...this.slots, this.cursor, ...this.grid, ...this.equip]) if (s) out.push(...spillOf(s))
    this.clear()
    return out
  }

  clear() {
    this.slots.fill(null)
    this.grid.fill(null)
    this.equip.fill(null)
    this.cursor = null
    this.openPack = -1
    this.changed()
  }

  /** saved form (slots, selection, items seen) */
  toJSON() {
    return { slots: this.slots, selected: this.selected, seen: [...this.seen], equip: this.equip, xp: this.xp, enchSeed: this.enchSeed, effects: this.effects }
  }

  load(data: unknown) {
    const d = data as { slots?: unknown[]; selected?: number; seen?: unknown; equip?: unknown; xp?: unknown; enchSeed?: unknown; effects?: unknown } | null
    if (!d || !Array.isArray(d.slots)) return
    this.xp = cleanXp(d.xp)
    this.effects = cleanEffects(d.effects)
    if (typeof d.enchSeed === 'number' && Number.isInteger(d.enchSeed)) this.enchSeed = d.enchSeed >>> 0
    this.slots = new Array(INVENTORY_SIZE).fill(null)
    d.slots.slice(0, INVENTORY_SIZE).forEach((s, i) => (this.slots[i] = cleanStack(s)))
    this.equip = loadEquip(d.equip)
    // saves from before the Recipe Book: what they carry now counts as seen (changed() notes it)
    this.seen = new Set(Array.isArray(d.seen) ? d.seen.filter(isKnownItem) : [])
    this.seenVersion++
    this.selected = Math.min(HOTBAR_SIZE - 1, Math.max(0, Math.floor(Number(d.selected) || 0)))
    this.openPack = -1
    this.changed()
  }

  /** full state for the owner's browser (server -> client); withSeen: include the items seen */
  snapshot(withSeen = false): InvSnapshot {
    return {
      slots: this.slots.map(copy),
      selected: this.selected,
      cursor: copy(this.cursor),
      grid: this.grid.map(copy),
      openPack: this.openPack,
      equip: this.equip.map(copy),
      xp: this.xp,
      enchSeed: this.enchSeed,
      effects: { ...this.effects },
      ...(withSeen ? { seen: [...this.seen] } : {})
    }
  }

  loadSnapshot(s: InvSnapshot) {
    this.slots = new Array(INVENTORY_SIZE).fill(null)
    s.slots.slice(0, INVENTORY_SIZE).forEach((st, i) => (this.slots[i] = cleanStack(st)))
    this.grid = new Array(GRID_SIZE).fill(null)
    s.grid.slice(0, GRID_SIZE).forEach((st, i) => (this.grid[i] = cleanStack(st)))
    this.cursor = cleanStack(s.cursor)
    if (Array.isArray(s.equip)) this.equip = loadEquip(s.equip)
    if (s.xp !== undefined) this.xp = cleanXp(s.xp)
    if (s.effects !== undefined) this.effects = cleanEffects(s.effects)
    if (typeof s.enchSeed === 'number') this.enchSeed = s.enchSeed >>> 0
    this.selected = Math.min(HOTBAR_SIZE - 1, Math.max(0, s.selected | 0))
    const op = s.openPack ?? -1
    this.openPack = Number.isInteger(op) && op >= 0 && op < INVENTORY_SIZE && isBackpack(this.slots[op]) ? op : -1
    if (Array.isArray(s.seen)) {
      this.seen = new Set(s.seen.filter(isKnownItem))
      this.seenVersion++
    }
  }
}

/** experience points from a save or a message */
const cleanXp = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(Math.floor(v), 10_000_000) : 0)

/** equipment from a save or a message: anything in the wrong slot is dropped */
const loadEquip = (data: unknown): Slots => {
  const out: Slots = new Array(EQUIP_SIZE).fill(null)
  if (Array.isArray(data))
    data.slice(0, EQUIP_SIZE).forEach((s, i) => {
      const st = cleanStack(s)
      out[i] = fitsEquip(st, i) ? st : null
    })
  return out
}

// ------------------------------------------------------------ slot rules (Java)

/** left = pick up / put down whole stack (or swap, or merge); right = one / half */
export const clickSlot = (inv: Inventory, slots: Slots, index: number, right: boolean) => {
  const slot = slots[index]
  const cur = inv.cursor
  if (!cur) {
    if (!slot) return
    if (right) {
      const half = Math.ceil(slot.count / 2)
      inv.cursor = { ...slot, count: half }
      slot.count -= half
      if (slot.count <= 0) slots[index] = null
    } else {
      inv.cursor = slot
      slots[index] = null
    }
  } else {
    const max = maxStackOf(cur.id)
    if (!slot) {
      if (right) {
        slots[index] = { ...cur, count: 1 }
        cur.count--
      } else {
        slots[index] = cur
        inv.cursor = null
      }
    } else if (slot.id === cur.id && max > 1) {
      const n = Math.min(right ? 1 : cur.count, max - slot.count)
      slot.count += n
      cur.count -= n
    } else if (!right) {
      slots[index] = cur
      inv.cursor = slot
    }
    if (inv.cursor && inv.cursor.count <= 0) inv.cursor = null
  }
}

/** move a stack into slots [from, to): merge first, then empty slots (what is left stays in s) */
const moveInto = (s: ItemStack, slots: Slots, from: number, to: number) => {
  const max = maxStackOf(s.id)
  for (let i = from; i < to && s.count > 0; i++) {
    const t = slots[i]
    if (t && t.id === s.id && max > 1 && t.count < max) {
      const n = Math.min(max - t.count, s.count)
      t.count += n
      s.count -= n
    }
  }
  for (let i = from; i < to && s.count > 0; i++) {
    if (!slots[i]) {
      slots[i] = { ...s }
      s.count = 0
    }
  }
}

/** shift-click in the inventory: into the open backpack or chest, else armour on / shield to the off hand, else hotbar <-> main inventory */
const quickMove = (inv: Inventory, index: number, chest: Slots | null, rule?: (i: number, s: ItemStack | null) => boolean) => {
  const s = inv.slots[index]
  if (!s) return
  const pack = inv.pack
  const wear = armorSlotOf(s.id)
  const shield = ITEM_REGISTRY.get(s.id)?.use === 'shield'
  if (!pack && !chest && wear >= 0 && !inv.equip[wear]) {
    inv.equip[wear] = s
    inv.slots[index] = null
    return
  }
  if (!pack && !chest && shield && !inv.equip[OFFHAND]) {
    inv.equip[OFFHAND] = s
    inv.slots[index] = null
    return
  }
  if (pack) {
    if (isBackpack(s)) return
    moveInto(s, pack, 0, BACKPACK_SIZE)
  } else if (chest && rule) {
    // a particular container: the first slot that takes it (one at a time where a slot holds one)
    for (let i = 0; i < chest.length && inv.slots[index]; i++) {
      if (!rule(i, s)) continue
      const t = chest[i]
      if (!t) {
        const one = rule(i, { ...s, count: 2 }) ? s.count : 1
        chest[i] = { ...s, count: one }
        s.count -= one
      } else if (t.id === s.id && maxStackOf(s.id) > 1) {
        const n = Math.min(maxStackOf(s.id) - t.count, s.count)
        t.count += n
        s.count -= n
      }
      if (s.count <= 0) inv.slots[index] = null
    }
  } else if (chest) {
    // a backpack may go into a chest (its contents travel with it)
    moveInto(s, chest, 0, chest.length)
  } else {
    const [from, to] = index < HOTBAR_SIZE ? [HOTBAR_SIZE, INVENTORY_SIZE] : [0, HOTBAR_SIZE]
    moveInto(s, inv.slots, from, to)
  }
  if (s.count <= 0) inv.slots[index] = null
}

/** shift-click in the crafting grid or the open backpack: back into the inventory (tool wear kept) */
const quickMoveOut = (inv: Inventory, slots: Slots, index: number) => {
  const s = slots[index]
  if (!s) return
  if (maxStackOf(s.id) > 1) {
    const left = inv.add(s.id, s.count)
    if (left <= 0) slots[index] = null
    else s.count = left
  } else if (inv.addStack(s) === 0) slots[index] = null
}

/** take the crafting result (all = shift-click: craft as many as fit) */
const craft = (inv: Inventory, size: 2 | 3, all: boolean) => {
  for (let made = 0; made < 64; made++) {
    const res = matchRecipe(inv.grid, size)
    if (!res) return
    const max = maxStackOf(res.id)
    if (all) {
      if (inv.room(res.id) < res.count) return
      inv.add(res.id, res.count)
    } else {
      if (inv.cursor && (inv.cursor.id !== res.id || inv.cursor.count + res.count > max)) return
      if (inv.cursor) inv.cursor.count += res.count
      else inv.cursor = { id: res.id, count: res.count }
    }
    consumeGrid(inv.grid)
    if (!all) return
  }
}

/**
 * Recipe Book: the grid's items go back into the inventory, then the recipe's ingredients come out
 * of it (one set, or as many as fit: all). Nothing changes unless it all works out.
 */
const fillGrid = (inv: Inventory, recipeId: string, size: 2 | 3, all: boolean) => {
  const recipe = RECIPE_BY_ID.get(recipeId)
  if (!recipe) return false
  // the grid must be able to go back without spilling
  const back = countItems(inv.grid)
  for (const [id, n] of back) if (inv.room(id) < n) return false
  const slots = inv.slots.map((st, i) => (i === inv.openPack ? null : st))
  const plan = planCraft(recipe, size, countItems(slots, inv.grid))
  if (!plan) return false
  const used = plan.cells.filter((id): id is string => !!id)
  const times = all ? Math.min(plan.times, ...used.map(id => maxStackOf(id))) : 1
  for (let i = 0; i < GRID_SIZE; i++) {
    const st = inv.grid[i]
    if (!st) continue
    inv.grid[i] = null
    inv.addStack(st)
  }
  for (let i = 0; i < GRID_SIZE; i++) {
    const id = plan.cells[i]
    if (!id) continue
    let need = times
    // from the main inventory first, then the hotbar (the open backpack's slot stays)
    for (let k = INVENTORY_SIZE - 1; k >= 0 && need > 0; k--) {
      const st = inv.slots[k]
      if (!st || st.id !== id || k === inv.openPack) continue
      const n = Math.min(need, st.count)
      st.count -= n
      need -= n
      if (st.count <= 0) inv.slots[k] = null
    }
    inv.grid[i] = { id, count: times }
  }
  return true
}

export type InvContext = {
  /** a crafting table is within reach (3x3 crafting) */
  tableNear: boolean
  /** stacks that did not fit back into the inventory (closing a screen) */
  spill?: (stacks: ItemStack[]) => void
  /** the slots of the chest the player has open (checked by the caller: a chest within reach) */
  chest?: Slots | null
  /** a stonecutter is within reach */
  cutterNear?: boolean
  /** what may go into slot i of the open container (an alembic is particular); missing = anything */
  chestRule?: (i: number, s: ItemStack | null) => boolean
  /** an enchanting altar within reach (null = none) and the bookshelves around it */
  altar?: { shelves: number } | null
  /** an anvil is within reach; onAnvil: a job was done on it (the server may chip it) */
  anvilNear?: boolean
  onAnvil?: () => void
  /** content phase 12: a smithing table within reach */
  smithingNear?: boolean
  /** a grindstone is within reach; onGrind: experience it gives back (between half and all of xp) */
  grindstoneNear?: boolean
  onGrind?: (xp: number) => void
}

/** worn armour with the Curse of Clinging cannot come off */
const clings = (inv: Inventory, space: InvSpace, i: number) => space === 'equip' && i < OFFHAND && enchLevel(inv.equip[i], 'clinging') > 0

/** the workstation's result goes to the cursor: only when the hand is empty */
const toCursor = (inv: Inventory, s: ItemStack) => {
  if (inv.cursor) return false
  inv.cursor = s
  return true
}

/** the altar: offer `choice` for the item in grid cell 0, paid in levels and azurite (cell 1) */
const enchantItem = (inv: Inventory, choice: number, shelves: number) => {
  if (!Number.isInteger(choice) || choice < 0 || choice > 2) return false
  const item = inv.grid[0]
  const offer = altarOffers(inv.enchSeed, item, shelves)?.[choice]
  if (!item || !offer || !Object.keys(offer.ench).length) return false
  const level = levelOf(inv.xp)
  const pay = choice + 1
  const lapis = inv.grid[1]
  if (level < offer.cost || level < pay || !lapis || lapis.id !== AZURITE || lapis.count < pay) return false
  inv.grid[0] = enchanted(item, offer.ench) as ItemStack
  lapis.count -= pay
  if (lapis.count <= 0) inv.grid[1] = null
  inv.xp = spendLevels(inv.xp, pay)
  inv.enchSeed = nextSeed(inv.enchSeed)
  return true
}

/** the anvil: the result of grid cells 0 and 1 (and a new name) to the cursor, paid in levels */
const anvilJob = (inv: Inventory, name: string | undefined, onAnvil?: () => void) => {
  const res = anvilResult(inv.grid[0], inv.grid[1], name)
  if (!res || res.tooCostly || levelOf(inv.xp) < res.cost || inv.cursor) return false
  toCursor(inv, res.out as ItemStack)
  inv.grid[0] = null
  const right = inv.grid[1]
  if (right && res.uses > 0) {
    right.count -= res.uses
    if (right.count <= 0) inv.grid[1] = null
  }
  inv.xp = spendLevels(inv.xp, res.cost)
  onAnvil?.()
  return true
}

/** the grindstone: the result of grid cells 0 and 1 to the cursor; experience back (caller) */
/** a trim: "pattern:material" */
const TRIM_RE = new RegExp(`^(${TRIMS.join('|')}):(${Object.keys(TRIM_MATERIALS).join('|')})$`)
/** the smithing table: template + armour + material -> the armour with that trim (glider wings take none) */
export const smithResult = (template: ItemStack | null, armor: ItemStack | null, material: ItemStack | null): ItemStack | null => {
  if (!template || !armor || !material || !template.id.startsWith('trim_')) return null
  const pattern = template.id.slice(5)
  if (!ITEM_REGISTRY.get(armor.id)?.armor || armor.id === 'glider_wings' || !TRIM_MATERIALS[material.id]) return null
  const trim = `${pattern}:${material.id}`
  if (!TRIM_RE.test(trim) || armor.trim === trim) return null
  return { ...armor, items: undefined, trim, count: 1 }
}

const grindJob = (inv: Inventory, onGrind?: (xp: number) => void) => {
  const res = grindResult(inv.grid[0], inv.grid[1])
  if (!res || inv.cursor) return false
  toCursor(inv, res.out as ItemStack)
  inv.grid[0] = null
  inv.grid[1] = null
  if (res.xp > 0) onGrind?.(res.xp)
  return true
}

/** stonecutting: take one input from the inventory, add the result; repeat while `all` and it fits */
const cutStone = (inv: Inventory, recipeId: string, all: boolean) => {
  const r = RECIPE_REGISTRY.get(recipeId)
  if (!r || r.type !== 'stonecutting') return false
  const inputs = resolveIngredient(r.input)
  const count = r.result.count ?? 1
  let done = 0
  for (let n = 0; n < (all ? 64 * INVENTORY_SIZE : 1); n++) {
    const at = inv.slots.findIndex((s, i) => !!s && inputs.includes(s.id) && i !== inv.openPack)
    if (at < 0 || inv.room(r.result.item) < count) break
    inv.take(1, at)
    inv.add(r.result.item, count)
    done++
  }
  return done > 0
}

const validIndex = (i: unknown, n: number): i is number => Number.isInteger(i) && (i as number) >= 0 && (i as number) < n

/** Apply one player action. Returns false (and changes nothing) when it is not valid. */
export const applyInvOp = (inv: Inventory, op: InvOp, ctx: InvContext): boolean => {
  if (!op || typeof op !== 'object') return false
  const locked = inv.openPack
  switch (op.op) {
    case 'select':
      // the open backpack is the held item: no switching while it is open
      if (!validIndex(op.i, HOTBAR_SIZE) || locked >= 0) return false
      inv.selected = op.i
      break
    case 'click': {
      const slots =
        op.space === 'grid'
          ? inv.grid
          : op.space === 'inv'
            ? inv.slots
            : op.space === 'pack'
              ? inv.pack
              : op.space === 'chest'
                ? (ctx.chest ?? null)
                : op.space === 'equip'
                  ? inv.equip
                  : null
      if (!slots || !validIndex(op.i, slots.length)) return false
      if (op.space === 'inv' && op.i === locked) return false
      if (clings(inv, op.space, op.i)) return false
      // armour only into its own slot (what comes back to the cursor is always fine)
      if (op.space === 'equip' && !fitsEquip(inv.cursor, op.i)) return false
      // no backpack inside a backpack
      if (op.space === 'pack' && isBackpack(inv.cursor)) return false
      // a particular container (the alembic): only what fits each slot
      if (op.space === 'chest' && ctx.chestRule && (!ctx.chestRule(op.i, null) || (inv.cursor && !ctx.chestRule(op.i, inv.cursor)))) return false
      clickSlot(inv, slots, op.i, !!op.right)
      break
    }
    case 'shift':
      if (clings(inv, op.space, op.i)) return false
      if (op.space === 'inv' && validIndex(op.i, INVENTORY_SIZE) && op.i !== locked) quickMove(inv, op.i, ctx.chest ?? null, ctx.chestRule)
      else if (op.space === 'grid' && validIndex(op.i, GRID_SIZE)) quickMoveOut(inv, inv.grid, op.i)
      else if (op.space === 'pack' && inv.pack && validIndex(op.i, BACKPACK_SIZE)) quickMoveOut(inv, inv.pack!, op.i)
      else if (op.space === 'chest' && ctx.chest && validIndex(op.i, ctx.chest.length)) quickMoveOut(inv, ctx.chest, op.i)
      else if (op.space === 'equip' && validIndex(op.i, EQUIP_SIZE)) quickMoveOut(inv, inv.equip, op.i)
      else return false
      break
    case 'openPack':
      if (!isBackpack(inv.held) || locked >= 0) return false
      inv.openPack = inv.selected
      void inv.pack // gives a new backpack its empty slots
      break
    case 'wear': {
      const at = armorSlotOf(inv.held?.id)
      if (at < 0 || locked >= 0) return false
      const worn = inv.equip[at]
      if (clings(inv, 'equip', at)) return false
      inv.equip[at] = inv.held
      inv.slots[inv.selected] = worn
      break
    }
    case 'swapHands': {
      // the held item and the off-hand one change places (a backpack can't go in the off hand)
      const held = inv.held
      const off = inv.equip[OFFHAND]
      if (locked >= 0 || (!held && !off) || !fitsEquip(held, OFFHAND)) return false
      inv.equip[OFFHAND] = held
      inv.slots[inv.selected] = off
      break
    }
    case 'craft':
      if (op.size !== 2 && op.size !== 3) return false
      if (op.size === 3 && !ctx.tableNear) return false
      craft(inv, op.size, !!op.all)
      break
    case 'fill':
      if ((op.size !== 2 && op.size !== 3) || typeof op.recipe !== 'string' || locked >= 0) return false
      if (op.size === 3 && !ctx.tableNear) return false
      if (!fillGrid(inv, op.recipe, op.size, !!op.all)) return false
      break
    case 'cut':
      if (typeof op.recipe !== 'string' || locked >= 0 || !ctx.cutterNear) return false
      if (!cutStone(inv, op.recipe, !!op.all)) return false
      break
    case 'enchant':
      if (!ctx.altar || locked >= 0 || !enchantItem(inv, op.choice, ctx.altar.shelves)) return false
      break
    case 'anvil':
      if (!ctx.anvilNear || locked >= 0 || (op.name !== undefined && typeof op.name !== 'string')) return false
      if (!anvilJob(inv, op.name, ctx.onAnvil)) return false
      break
    case 'grind':
      if (!ctx.grindstoneNear || locked >= 0 || !grindJob(inv, ctx.onGrind)) return false
      break
    case 'smith': {
      // a template, a piece of armour and a material in the grid: the armour comes out trimmed
      const out = smithResult(inv.grid[0], inv.grid[1], inv.grid[2])
      if (!ctx.smithingNear || locked >= 0 || !out || inv.cursor) return false
      toCursor(inv, out)
      for (const i of [0, 2]) {
        const g = inv.grid[i]!
        g.count--
        if (g.count <= 0) inv.grid[i] = null
      }
      inv.grid[1] = null
      break
    }
    case 'close': {
      const spill = inv.closeScreens()
      if (spill.length) ctx.spill?.(spill)
      break
    }
    case 'creative': {
      // only in a creative world; the stack is any item a player may hold (never an alembic state)
      if (!inv.infinite) return false
      if (op.id === null) {
        inv.cursor = null
        break
      }
      if (typeof op.id !== 'string' || !isKnownItem(op.id) || ITEM_REGISTRY.get(op.id)?.hidden) return false
      const max = maxStackOf(op.id)
      const n = Number.isInteger(op.count) ? Math.min(Math.max(op.count as number, 1), max) : max
      if (op.slot === undefined) inv.cursor = { id: op.id, count: n }
      else {
        if (!validIndex(op.slot, HOTBAR_SIZE) || locked >= 0) return false
        inv.slots[op.slot] = { id: op.id, count: n }
        inv.selected = op.slot
      }
      break
    }
    default:
      return false
  }
  inv.changed()
  return true
}

// ------------------------------------------------------------ world actions on the inventory

/** does item `itemId` place block `blockId`? (furnaces place any facing, a torch goes on walls too) */
export const placesBlock = (itemId: string | undefined, blockId: number) => {
  if (!itemId) return false
  // other facings / forms of the item's block: furnace kinds (unlit), jack o'lanterns, ladders, wall torches, hanging lanterns
  if (PLACE_VARIANT[blockId]) return BLOCK_DATA[blockId]?.name === itemId
  if (itemId === 'chest') return isChest(blockId)
  if (isBed(blockId)) return BLOCK_DATA[blockId]?.name === itemId && !isBedHead(blockId)
  if (ITEM_TO_BLOCK.get(itemId) === blockId) return true
  // shaped families: every facing / half of the item's block (not a door's upper half)
  const d = BLOCK_DATA[blockId]
  return !!d && d.name === itemId && !!d.shape && !d.shape.upper && d.item !== false
}

/** the item that places this block (pick block in creative); null for none (a door's upper half...) */
export const pickItemFor = (blockId: number): string | null => {
  const name = BLOCK_DATA[blockId]?.name
  if (name && ITEM_REGISTRY.has(name) && placesBlock(name, blockId)) return name
  for (const it of ITEM_REGISTRY.values()) if (!it.hidden && placesBlock(it.id, blockId)) return it.id
  return null
}

/**
 * One of the held item is used and becomes `into` (a bucket filled or emptied): in the hand when it
 * emptied, else into the inventory. Returns what did not fit (to drop).
 */
export const swapHeld = (inv: Inventory, into: string): ItemStack[] => {
  // creative: the bucket stays as it was (a water bucket pours again and again)
  if (inv.infinite) return []
  inv.take(1)
  if (!inv.held) {
    inv.slots[inv.selected] = { id: into, count: 1 }
    inv.changed()
    return []
  }
  const left = inv.add(into, 1)
  return left > 0 ? [{ id: into, count: left }] : []
}

/** placing: one of the held block item is used, else one from the off hand (a torch there while a pickaxe is held) */
export const consumeForPlace = (inv: Inventory, blockId: number) => {
  if (placesBlock(inv.held?.id, blockId)) {
    inv.use(1)
    return true
  }
  const off = inv.equip[OFFHAND]
  if (!off || !placesBlock(off.id, blockId)) return false
  if (inv.infinite) return true
  if (--off.count <= 0) inv.equip[OFFHAND] = null
  inv.changed()
  return true
}

/** mining wears the held tool when the block is not instant to break (a sword wears 2, Java) */
export const wearForBreak = (inv: Inventory, blockId: number) => {
  const h = inv.held
  const t = h ? TOOLS[h.id] : undefined
  if (!t) return
  if ((BLOCK_DEFS[blockId]?.hardness ?? 0) > 0) inv.damageHeld(t.type === 'sword' ? 2 : 1)
}

/** hitting a mob: swords lose 1, other tools 2 */
export const wearForAttack = (inv: Inventory) => {
  const h = inv.held
  const t = h ? TOOLS[h.id] : undefined
  if (t) inv.damageHeld(t.type === 'sword' ? 1 : 2)
}

/** eat the held food; returns its values or null. A stew leaves its bowl (in the hand when it is empty). */
/**
 * Eat or drink the held item: food fills (the browser applies it), a drink's effects start (milk
 * clears them all). Returns its food values and the instant effects (healing, harming, saturation)
 * for the browser to apply to health, or null when it is not food or a drink.
 */
export const eatHeld = (inv: Inventory, now = 0, random: () => number = Math.random) => {
  const h = inv.held
  const def = h ? ITEM_REGISTRY.get(h.id) : undefined
  const food = h ? FOOD[h.id] : undefined
  if (!h || !def || (!food && def.use !== 'drink')) return null
  if (h.id === 'milk_bucket') for (const k in inv.effects) delete inv.effects[k]
  const instant = applyEffects(inv.effects, def.effects, now, random)
  const back = inv.infinite ? undefined : def.returns
  inv.use(1)
  if (back) {
    if (!inv.slots[inv.selected]) {
      inv.slots[inv.selected] = { id: back, count: 1 }
      inv.changed()
    } else inv.add(back, 1)
  }
  inv.changed()
  return { hunger: food?.hunger ?? 0, saturation: food?.saturation ?? 0, instant }
}
