/**
 * Furnaces (block entities) shared by the server and single player.
 * Java timings: 10 s per item, coal lasts 80 s (8 items), planks / logs 15 s.
 *
 * Kinds (content phase 5): a smoker cooks only food, twice as fast; a blast furnace smelts only ores
 * and raw metal, twice as fast; a campfire cooks food slowly (30 s) without fuel, up to 4 at once,
 * and drops what it cooked. Every furnace remembers its kind (saved with it).
 */
import { ITEM_REGISTRY, SMELTING_RECIPES, resolveIngredient } from './content/index.ts'
import { BACKPACK, isKnownItem, maxStackOf } from './items.ts'

export type Stack = { id: string; count: number }
export type FurnaceKind = 'furnace' | 'smoker' | 'blast' | 'campfire'
export type FurnaceSlot = 'input' | 'fuel' | 'output'
export type FurnaceData = {
  input: Stack | null
  fuel: Stack | null
  output: Stack | null
  /** seconds of fuel left, and the total of the current fuel item */
  burn: number
  burnMax: number
  /** seconds into smelting the current item */
  cook: number
  /** furnace (default), smoker, blast furnace or campfire */
  kind?: FurnaceKind
  /** experience earned by what it smelted, paid when someone takes the output */
  xp?: number
}

export const COOK_TIME = 10

/** input item -> what it smelts into (smelting recipes, content/data/recipes.ts) */
export const SMELTING: Record<string, Stack> = {}
/** input item -> seconds per item when its recipe says (else COOK_TIME) */
const SMELT_SECONDS: Record<string, number> = {}
for (const r of SMELTING_RECIPES) {
  for (const id of resolveIngredient(r.input)) {
    SMELTING[id] = { id: r.result.item, count: r.result.count ?? 1 }
    if (r.seconds) SMELT_SECONDS[id] = r.seconds
  }
}
export const smeltSeconds = (inputId: string) => SMELT_SECONDS[inputId] ?? COOK_TIME

/** experience per item smelted: the recipe's, else food 0.35, metal ingots 0.7 (gold 1), the rest 0.1 */
export const SMELT_XP: Record<string, number> = {}
for (const r of SMELTING_RECIPES)
  for (const id of resolveIngredient(r.input)) {
    const out = r.result.item
    SMELT_XP[id] = r.xp ?? (ITEM_REGISTRY.get(out)?.food ? 0.35 : out === 'gold_ingot' ? 1 : out.endsWith('_ingot') ? 0.7 : 0.1)
  }

/** how fast each kind works (a campfire takes 30 s per item) */
export const KIND_SPEED: Record<FurnaceKind, number> = { furnace: 1, smoker: 2, blast: 2, campfire: 1 / 3 }
/** a campfire holds this many items at once */
export const CAMPFIRE_ITEMS = 4
/** inputs whose result is food (smokers and campfires cook these), and ores / raw metal (blast furnaces) */
const FOOD_INPUT = new Set(Object.keys(SMELTING).filter(id => ITEM_REGISTRY.get(SMELTING[id].id)?.food))
const ORE_INPUT = new Set(Object.keys(SMELTING).filter(id => id.endsWith('_ore') || id.startsWith('raw_')))
/** does a furnace of this kind smelt this item? */
export const smeltsIn = (kind: FurnaceKind, inputId: string) =>
  !!SMELTING[inputId] && (kind === 'furnace' || (kind === 'blast' ? ORE_INPUT.has(inputId) : FOOD_INPUT.has(inputId)))
/** seconds one item takes in a furnace of this kind */
export const cookSeconds = (kind: FurnaceKind, inputId: string) => smeltSeconds(inputId) / KIND_SPEED[kind]
const KINDS = new Set<FurnaceKind>(['furnace', 'smoker', 'blast', 'campfire'])

/** item -> seconds it burns (item data) */
export const FUEL: Record<string, number> = Object.fromEntries([...ITEM_REGISTRY.values()].filter(i => i.fuel).map(i => [i.id, i.fuel!]))

export { maxStackOf }

/** clean up a stack that came from a client */
export const sanitizeStack = (s: unknown): Stack | null => {
  if (!s || typeof s !== 'object') return null
  const { id, count } = s as { id?: unknown; count?: unknown }
  if (!isKnownItem(id)) return null
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 1) return null
  return { id, count: Math.min(count, maxStackOf(id)) }
}

const empty = (): FurnaceData => ({ input: null, fuel: null, output: null, burn: 0, burnMax: 0, cook: 0 })

export class FurnaceStore {
  furnaces = new Map<string, FurnaceData>()
  /** lit state changed: swap the block for its lit / unlit variant */
  onLit: ((key: string, lit: boolean) => void) | null = null
  /** contents or progress changed (server mirrors it to clients) */
  onChange: ((key: string, data: FurnaceData | null) => void) | null = null
  /** a campfire finished cooking an item: it pops out (the session spawns it) */
  onDrop: ((key: string, stack: Stack) => void) | null = null

  get(key: string) {
    return this.furnaces.get(key) ?? null
  }

  ensure(key: string, kind: FurnaceKind = 'furnace') {
    let f = this.furnaces.get(key)
    if (!f) {
      f = empty()
      if (kind !== 'furnace') f.kind = kind
      this.furnaces.set(key, f)
      this.onChange?.(key, f)
    }
    return f
  }

  /** furnace broken: returns its contents to drop */
  remove(key: string): Stack[] {
    const f = this.furnaces.get(key)
    if (!f) return []
    this.furnaces.delete(key)
    this.onChange?.(key, null)
    return [f.input, f.fuel, f.output].filter((s): s is Stack => !!s)
  }

  /** Java slot click with the cursor stack; returns the new cursor. */
  click(key: string, slot: FurnaceSlot, cursorIn: Stack | null, right: boolean): Stack | null {
    const f = this.ensure(key)
    let cursor = cursorIn ? { ...cursorIn } : null
    if (slot === 'output') {
      const out = f.output
      if (!out) return cursor
      if (!cursor) {
        cursor = out
        f.output = null
      } else if (cursor.id === out.id && cursor.count + out.count <= maxStackOf(out.id)) {
        cursor.count += out.count
        f.output = null
      }
      this.onChange?.(key, f)
      return cursor
    }
    const current = f[slot]
    // the fuel slot only takes fuel; backpacks never go in (their contents travel with the stack)
    if (slot === 'fuel' && cursor && !FUEL[cursor.id]) return cursor
    if (cursor && cursor.id === BACKPACK) return cursor
    if (!cursor) {
      if (!current) return null
      if (right) {
        const half = Math.ceil(current.count / 2)
        cursor = { id: current.id, count: half }
        current.count -= half
        if (current.count <= 0) f[slot] = null
      } else {
        cursor = current
        f[slot] = null
      }
    } else if (!current) {
      if (right) {
        f[slot] = { id: cursor.id, count: 1 }
        cursor.count--
      } else {
        f[slot] = cursor
        cursor = null
      }
    } else if (current.id === cursor.id) {
      const room = maxStackOf(current.id) - current.count
      const n = Math.min(right ? 1 : cursor.count, room)
      current.count += n
      cursor.count -= n
    } else if (!right) {
      f[slot] = cursor
      cursor = current
    }
    if (cursor && cursor.count <= 0) cursor = null
    this.onChange?.(key, f)
    return cursor
  }

  /** shift-click from the inventory: smeltables go in, fuel goes to fuel; returns the leftover */
  insert(key: string, stackIn: Stack): Stack | null {
    const f = this.ensure(key)
    const kind = f.kind ?? 'furnace'
    const stack = { ...stackIn }
    const slot: FurnaceSlot | null = smeltsIn(kind, stack.id) ? 'input' : kind !== 'campfire' && FUEL[stack.id] ? 'fuel' : null
    if (!slot) return stack
    // a campfire holds 4 items
    const cap = kind === 'campfire' && slot === 'input' ? CAMPFIRE_ITEMS : maxStackOf(stack.id)
    const current = f[slot]
    if (!current) {
      const n = Math.min(stack.count, cap)
      f[slot] = { id: stack.id, count: n }
      stack.count -= n
      this.onChange?.(key, f)
      return stack.count > 0 ? stack : null
    }
    if (current.id !== stack.id) return stack
    const n = Math.max(0, Math.min(stack.count, cap - current.count))
    current.count += n
    stack.count -= n
    this.onChange?.(key, f)
    return stack.count > 0 ? stack : null
  }

  /** the experience earned so far, paid out (whole points; a fraction is a chance of one more) */
  takeXp(key: string, random: () => number = Math.random) {
    const f = this.furnaces.get(key)
    if (!f?.xp) return 0
    const whole = Math.floor(f.xp)
    const n = whole + (random() < f.xp - whole ? 1 : 0)
    f.xp = 0
    return n
  }

  /** shift-click on a furnace slot: take the whole stack */
  takeAll(key: string, slot: FurnaceSlot): Stack | null {
    const f = this.furnaces.get(key)
    if (!f) return null
    const s = f[slot]
    f[slot] = null
    this.onChange?.(key, f)
    return s
  }

  /** put a stack back into a slot that a take emptied (inventory was full) */
  putBack(key: string, slot: FurnaceSlot, stack: Stack) {
    const f = this.furnaces.get(key)
    if (!f) return
    const cur = f[slot]
    if (!cur) f[slot] = stack
    else if (cur.id === stack.id) cur.count = Math.min(maxStackOf(cur.id), cur.count + stack.count)
    this.onChange?.(key, f)
  }

  tick(dt: number) {
    for (const [key, f] of this.furnaces) {
      const kind = f.kind ?? 'furnace'
      // a campfire burns without fuel and drops what it cooks (no output slot to fill up)
      const campfire = kind === 'campfire'
      const recipe = f.input && smeltsIn(kind, f.input.id) ? SMELTING[f.input.id] : undefined
      const canSmelt = !!recipe && (campfire || !f.output || (f.output.id === recipe.id && f.output.count + recipe.count <= maxStackOf(recipe.id)))
      const wasLit = f.burn > 0
      const before = f.cook
      if (!campfire) {
        if (f.burn > 0) f.burn = Math.max(0, f.burn - dt)
        if (f.burn <= 0 && canSmelt && f.fuel && FUEL[f.fuel.id]) {
          f.burnMax = FUEL[f.fuel.id]
          f.burn = f.burnMax
          f.fuel.count--
          if (f.fuel.count <= 0) f.fuel = null
        }
      }
      if ((campfire || f.burn > 0) && canSmelt && recipe) {
        f.cook += dt * KIND_SPEED[kind]
        if (f.cook >= smeltSeconds(f.input!.id)) {
          f.cook = 0
          if (campfire) {
            // everything on a campfire cooks together
            this.onDrop?.(key, { id: recipe.id, count: recipe.count * f.input!.count })
            f.input = null
          } else {
            f.output = f.output ? { id: f.output.id, count: f.output.count + recipe.count } : { ...recipe }
            f.xp = Math.min(10_000, (f.xp ?? 0) + (SMELT_XP[f.input!.id] ?? 0.1))
            f.input!.count--
            if (f.input!.count <= 0) f.input = null
          }
        }
      } else if (!canSmelt) {
        f.cook = 0
      } else {
        f.cook = Math.max(0, f.cook - 2 * dt)
      }
      const lit = f.burn > 0
      if (lit !== wasLit && !campfire) this.onLit?.(key, lit)
      if (lit || wasLit || f.cook !== before) this.onChange?.(key, f)
    }
  }

  toJSON() {
    return [...this.furnaces.entries()]
  }

  load(entries: unknown) {
    this.furnaces.clear()
    if (!Array.isArray(entries)) return
    for (const e of entries) {
      if (!Array.isArray(e) || typeof e[0] !== 'string' || !e[1]) continue
      const d = e[1] as Partial<FurnaceData>
      this.furnaces.set(e[0], {
        input: sanitizeStack(d.input),
        fuel: sanitizeStack(d.fuel),
        output: sanitizeStack(d.output),
        burn: Number(d.burn) || 0,
        burnMax: Number(d.burnMax) || 0,
        ...(Number(d.xp) > 0 ? { xp: Math.min(10_000, Number(d.xp)) } : {}),
        cook: Number(d.cook) || 0,
        ...(d.kind && d.kind !== 'furnace' && KINDS.has(d.kind) ? { kind: d.kind } : {})
      })
    }
  }
}
