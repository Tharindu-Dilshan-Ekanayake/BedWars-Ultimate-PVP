/**
 * Player inventory shared by the server and the browser: 36 slots (0-8 = hotbar), the cursor stack
 * of an open screen, worn armour and the off hand.
 *
 * Every change a player makes goes through `applyInvOp` (or the session's block / combat actions),
 * so the server can replay exactly what the browser predicted. Pure data, no DOM.
 *
 * Single items (stack size 1) may carry enchantments (`ench`: the shop's bows and knockback stick,
 * the Sharp Blades upgrade); stackable items never do, so stacks merge as usual.
 */
import { BLOCK_DEFS, ITEM_TO_BLOCK, PLACE_VARIANT, TOOLS, isBed, isBedHead, isChest } from './blocks.ts'
import { ARMOR_SLOT_INDEX, EQUIP_SIZE, OFFHAND } from './combat.ts'
import { BLOCK_DATA, ITEM_REGISTRY } from './content/index.ts'
import { FOOD, durabilityOf, isKnownItem, maxStackOf } from './items.ts'
import { cleanEnch, type Ench } from './enchant.ts'
import { applyEffects, cleanEffects, type Effects } from './effects.ts'

export const HOTBAR_SIZE = 9
export const INVENTORY_SIZE = 36

export type ItemStack = {
  id: string
  count: number
  damage?: number
  /** enchantments (single items only): id -> level */
  ench?: Ench
}
export type Slots = (ItemStack | null)[]
export type InvSnapshot = { slots: Slots; selected: number; cursor: ItemStack | null; equip?: Slots; effects?: Effects }
export type InvSpace = 'inv' | 'chest' | 'equip'

export type InvOp =
  | { op: 'select'; i: number }
  | { op: 'click'; space: InvSpace; i: number; right: boolean }
  | { op: 'shift'; space: InvSpace; i: number }
  /** put on the held armour piece (swaps with what is worn there) */
  | { op: 'wear' }
  | { op: 'swapHands' }
  | { op: 'close' }

/** the equipment slot an armour piece goes in (-1 = not armour) */
export const armorSlotOf = (id: string | null | undefined) => {
  const a = id ? ITEM_REGISTRY.get(id)?.armor : undefined
  return a ? ARMOR_SLOT_INDEX[a.slot] : -1
}
/** may this stack go into equipment slot i? (armour into its own slot; the off hand takes anything) */
export const fitsEquip = (s: ItemStack | null, i: number) => !s || i === OFFHAND || armorSlotOf(s.id) === i

/** clean a stack from a message; null when invalid */
export const cleanStack = (s: unknown): ItemStack | null => {
  if (!s || typeof s !== 'object') return null
  const { id, count, damage, ench } = s as { id?: unknown; count?: unknown; damage?: unknown; ench?: unknown }
  if (!isKnownItem(id)) return null
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 1) return null
  const out: ItemStack = { id, count: Math.min(count, maxStackOf(id)) }
  const dur = durabilityOf(id)
  if (dur > 0 && typeof damage === 'number' && Number.isFinite(damage) && damage > 0) out.damage = Math.min(Math.floor(damage), dur - 1)
  if (maxStackOf(id) === 1) {
    const e = cleanEnch(id, ench)
    if (e) out.ench = e
  }
  return out
}

const copy = (s: ItemStack | null): ItemStack | null => {
  if (!s) return null
  const c: ItemStack = { ...s }
  if (s.ench) c.ench = { ...s.ench }
  return c
}

/** what lands on the ground for a stack (it keeps its wear and enchantments) */
export const spillOf = (s: ItemStack): ItemStack[] => [{ ...s }]

export default class Inventory {
  slots: Slots = new Array(INVENTORY_SIZE).fill(null)
  /** selected hotbar index */
  selected = 0
  /** stack picked up with the mouse in an open screen */
  cursor: ItemStack | null = null
  /** worn armour (0-3: head, chest, legs, feet) and the off hand (4) */
  equip: Slots = new Array(EQUIP_SIZE).fill(null)
  /** status effects (sim/effects.ts): id -> amplifier and the world time they end */
  effects: Effects = {}

  private listeners = new Set<() => void>()

  onChange(cb: () => void) {
    this.listeners.add(cb)
    return () => {
      this.listeners.delete(cb)
    }
  }
  changed() {
    for (const cb of this.listeners) cb()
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

  /** Add a whole stack, keeping tool wear and enchantments; returns how many did not fit. */
  addStack(s: ItemStack): number {
    if (maxStackOf(s.id) > 1) return this.add(s.id, s.count)
    const i = this.slots.indexOf(null)
    if (i < 0) return s.count
    this.slots[i] = s
    this.changed()
    return 0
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

  /** Remove `count` of `id` (plain stacks before enchanted ones); false, taking nothing, when there are fewer. */
  remove(id: string, count: number) {
    if (count <= 0 || this.count(id) < count) return false
    let left = count
    for (const plain of [true, false])
      for (let i = this.slots.length - 1; i >= 0 && left > 0; i--) {
        const s = this.slots[i]
        if (!s || s.id !== id || (plain && s.ench)) continue
        const n = Math.min(s.count, left)
        s.count -= n
        left -= n
        if (s.count <= 0) this.slots[i] = null
      }
    this.changed()
    return true
  }

  /** Use durability of the held tool (or bow...); breaks it at 0. Returns true when it broke. */
  damageHeld(points = 1) {
    return this.wear(this.slots, this.selected, points)
  }

  /** Wear what is in equipment slot i (armour). Returns true when it broke. */
  damageEquip(i: number, points = 1) {
    return this.wear(this.equip, i, points)
  }

  private wear(slots: Slots, i: number, points: number) {
    const s = slots[i]
    const dur = s ? durabilityOf(s.id) : 0
    if (!s || !dur || points <= 0) return false
    s.damage = (s.damage ?? 0) + points
    const broke = s.damage >= dur
    if (broke) slots[i] = null
    this.changed()
    return broke
  }

  /** The cursor stack back into the inventory (returns what did not fit). */
  returnCursor(): ItemStack[] {
    const c = this.cursor
    if (!c) return []
    this.cursor = null
    const left = this.addStack(c)
    this.changed()
    return left > 0 ? [{ ...c, count: left }] : []
  }

  /** an open screen closes: the cursor goes back (returns what did not fit) */
  closeScreens(): ItemStack[] {
    return this.returnCursor()
  }

  /** every stack the player carries (slots, cursor, equipment) and empty it all */
  takeEverything(): ItemStack[] {
    const out: ItemStack[] = []
    for (const s of [...this.slots, this.cursor, ...this.equip]) if (s) out.push(s)
    this.clear()
    return out
  }

  clear() {
    this.slots.fill(null)
    this.equip.fill(null)
    this.cursor = null
    this.changed()
  }

  /** full state for the owner's browser (server -> client) */
  snapshot(): InvSnapshot {
    return {
      slots: this.slots.map(copy),
      selected: this.selected,
      cursor: copy(this.cursor),
      equip: this.equip.map(copy),
      effects: { ...this.effects }
    }
  }

  loadSnapshot(s: InvSnapshot) {
    this.slots = new Array(INVENTORY_SIZE).fill(null)
    s.slots.slice(0, INVENTORY_SIZE).forEach((st, i) => (this.slots[i] = cleanStack(st)))
    this.cursor = cleanStack(s.cursor)
    if (Array.isArray(s.equip)) this.equip = loadEquip(s.equip)
    if (s.effects !== undefined) this.effects = cleanEffects(s.effects)
    this.selected = Math.min(HOTBAR_SIZE - 1, Math.max(0, s.selected | 0))
  }
}

/** equipment from a message: anything in the wrong slot is dropped */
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

/** shift-click in the inventory: into the open chest, else armour on, else hotbar <-> main inventory */
const quickMove = (inv: Inventory, index: number, chest: Slots | null) => {
  const s = inv.slots[index]
  if (!s) return
  const wear = armorSlotOf(s.id)
  if (!chest && wear >= 0 && !inv.equip[wear]) {
    inv.equip[wear] = s
    inv.slots[index] = null
    return
  }
  if (chest) moveInto(s, chest, 0, chest.length)
  else {
    const [from, to] = index < HOTBAR_SIZE ? [HOTBAR_SIZE, INVENTORY_SIZE] : [0, HOTBAR_SIZE]
    moveInto(s, inv.slots, from, to)
  }
  if (s.count <= 0) inv.slots[index] = null
}

/** shift-click in the open chest or the equipment: back into the inventory (tool wear kept) */
const quickMoveOut = (inv: Inventory, slots: Slots, index: number) => {
  const s = slots[index]
  if (!s) return
  if (maxStackOf(s.id) > 1) {
    const left = inv.add(s.id, s.count)
    if (left <= 0) slots[index] = null
    else s.count = left
  } else if (inv.addStack(s) === 0) slots[index] = null
}

export type InvContext = {
  /** stacks that did not fit back into the inventory (closing a screen) */
  spill?: (stacks: ItemStack[]) => void
  /** the slots of the chest the player has open (checked by the caller: a chest within reach) */
  chest?: Slots | null
}

const validIndex = (i: unknown, n: number): i is number => Number.isInteger(i) && (i as number) >= 0 && (i as number) < n

/** Apply one player action. Returns false (and changes nothing) when it is not valid. */
export const applyInvOp = (inv: Inventory, op: InvOp, ctx: InvContext): boolean => {
  if (!op || typeof op !== 'object') return false
  switch (op.op) {
    case 'select':
      if (!validIndex(op.i, HOTBAR_SIZE)) return false
      inv.selected = op.i
      break
    case 'click': {
      const slots = op.space === 'inv' ? inv.slots : op.space === 'chest' ? (ctx.chest ?? null) : op.space === 'equip' ? inv.equip : null
      if (!slots || !validIndex(op.i, slots.length)) return false
      // armour only into its own slot (what comes back to the cursor is always fine)
      if (op.space === 'equip' && !fitsEquip(inv.cursor, op.i)) return false
      clickSlot(inv, slots, op.i, !!op.right)
      break
    }
    case 'shift':
      if (op.space === 'inv' && validIndex(op.i, INVENTORY_SIZE)) quickMove(inv, op.i, ctx.chest ?? null)
      else if (op.space === 'chest' && ctx.chest && validIndex(op.i, ctx.chest.length)) quickMoveOut(inv, ctx.chest, op.i)
      else if (op.space === 'equip' && validIndex(op.i, EQUIP_SIZE)) quickMoveOut(inv, inv.equip, op.i)
      else return false
      break
    case 'wear': {
      const at = armorSlotOf(inv.held?.id)
      if (at < 0) return false
      const worn = inv.equip[at]
      inv.equip[at] = inv.held
      inv.slots[inv.selected] = worn
      break
    }
    case 'swapHands': {
      // the held item and the off-hand one change places
      const held = inv.held
      const off = inv.equip[OFFHAND]
      if (!held && !off) return false
      inv.equip[OFFHAND] = held
      inv.slots[inv.selected] = off
      break
    }
    case 'close': {
      const spill = inv.closeScreens()
      if (spill.length) ctx.spill?.(spill)
      break
    }
    default:
      return false
  }
  inv.changed()
  return true
}

// ------------------------------------------------------------ world actions on the inventory

/** does item `itemId` place block `blockId`? (other facings and forms of the item's block too) */
export const placesBlock = (itemId: string | undefined, blockId: number) => {
  if (!itemId) return false
  if (PLACE_VARIANT[blockId]) return BLOCK_DATA[blockId]?.name === itemId
  if (itemId === 'chest') return isChest(blockId)
  if (isBed(blockId)) return BLOCK_DATA[blockId]?.name === itemId && !isBedHead(blockId)
  if (ITEM_TO_BLOCK.get(itemId) === blockId) return true
  // shaped families: every facing / half of the item's block (not a door's upper half)
  const d = BLOCK_DATA[blockId]
  return !!d && d.name === itemId && !!d.shape && !d.shape.upper && d.item !== false
}

/** the item that places this block; null for none (a door's upper half...) */
export const pickItemFor = (blockId: number): string | null => {
  const name = BLOCK_DATA[blockId]?.name
  if (name && ITEM_REGISTRY.has(name) && placesBlock(name, blockId)) return name
  for (const it of ITEM_REGISTRY.values()) if (!it.hidden && placesBlock(it.id, blockId)) return it.id
  return null
}

/** placing: one of the held block item is used, else one from the off hand */
export const consumeForPlace = (inv: Inventory, blockId: number) => {
  if (placesBlock(inv.held?.id, blockId)) {
    inv.take(1)
    return true
  }
  const off = inv.equip[OFFHAND]
  if (!off || !placesBlock(off.id, blockId)) return false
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

/** hitting a player: swords lose 1, other tools 2 */
export const wearForAttack = (inv: Inventory) => {
  const h = inv.held
  const t = h ? TOOLS[h.id] : undefined
  if (t) inv.damageHeld(t.type === 'sword' ? 1 : 2)
}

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
  const back = def.returns
  inv.take(1)
  if (back) {
    if (!inv.slots[inv.selected]) {
      inv.slots[inv.selected] = { id: back, count: 1 }
      inv.changed()
    } else inv.add(back, 1)
  }
  inv.changed()
  return { hunger: food?.hunger ?? 0, saturation: food?.saturation ?? 0, instant }
}
