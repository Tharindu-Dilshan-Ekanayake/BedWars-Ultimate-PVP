/**
 * Brewing (content phase 9), shared by the server, the browser and tests. The alembic is a container
 * (it opens, saves and syncs like a chest): slots 0-2 hold bottles, 3 the reagent, 4 wisp powder for
 * fuel. Its state rides along in two hidden slots: 5 = fuel charges left (one wisp powder gives 20),
 * 6 = seconds of brewing left. A brew takes 20 s: every bottle with a recipe for the reagent changes,
 * one reagent and one charge are used. Recipes: content (type 'brewing', potion-templates.ts).
 */
import { B, BREWING_RECIPES, ITEM_REGISTRY, resolveIngredient } from './content/index.ts'

export const BOTTLE_SLOTS = 3
export const REAGENT_SLOT = 3
export const FUEL_SLOT = 4
export const CHARGE_SLOT = 5
export const TIMER_SLOT = 6
/** slots a player can use */
export const ALEMBIC_SLOTS = 5
export const BREW_SECONDS = 20
export const CHARGES_PER_POWDER = 20
export const ALEMBIC_FUEL = 'wisp_powder'
export const CHARGE_ITEM = 'alembic_charge'
export const TIMER_ITEM = 'alembic_timer'

export const isAlembic = (id: number) => id === B.alembic || id === B.alembic + 1

/** "bottle+reagent" -> result */
const BREW = new Map<string, string>()
const REAGENTS = new Set<string>()
const BOTTLES = new Set<string>()
for (const r of BREWING_RECIPES)
  for (const input of resolveIngredient(r.input))
    for (const reagent of resolveIngredient(r.reagent)) {
      BREW.set(`${input}+${reagent}`, r.result.item)
      REAGENTS.add(reagent)
      BOTTLES.add(input)
      BOTTLES.add(r.result.item)
    }

/** what a bottle becomes with a reagent (undefined: nothing) */
export const brewResult = (bottle: string, reagent: string) => BREW.get(`${bottle}+${reagent}`)
export const isReagent = (id: string) => REAGENTS.has(id)
export const isBottle = (id: string) => BOTTLES.has(id) || ITEM_REGISTRY.get(id)?.use === 'drink' || (ITEM_REGISTRY.get(id)?.use === 'throw' && !!ITEM_REGISTRY.get(id)?.effects)
/** hidden state items never leave an alembic */
export const isHiddenItem = (id: string) => !!ITEM_REGISTRY.get(id)?.hidden

/** may stack `s` go into alembic slot i? */
export const alembicAccepts = (i: number, s: { id: string; count: number } | null) => {
  if (!s) return i < ALEMBIC_SLOTS
  if (i < BOTTLE_SLOTS) return isBottle(s.id) && s.count === 1 && s.id !== 'milk_bucket'
  if (i === REAGENT_SLOT) return isReagent(s.id)
  if (i === FUEL_SLOT) return s.id === ALEMBIC_FUEL
  return false
}

type Slot = { id: string; count: number } | null
/** fuel charges and seconds left, read from the hidden slots */
export const alembicState = (slots: Slot[]) => ({
  charge: slots[CHARGE_SLOT]?.id === CHARGE_ITEM ? slots[CHARGE_SLOT]!.count : 0,
  left: slots[TIMER_SLOT]?.id === TIMER_ITEM ? slots[TIMER_SLOT]!.count : 0
})

/** would the reagent do something to a bottle in it? */
export const canBrew = (slots: Slot[]) => {
  const r = slots[REAGENT_SLOT]
  if (!r) return false
  for (let i = 0; i < BOTTLE_SLOTS; i++) if (slots[i] && brewResult(slots[i]!.id, r.id)) return true
  return false
}

/**
 * One second of an alembic. Returns 'idle' / 'brewing' (the block shows it) and whether the slots
 * changed (sent to viewers, saved).
 */
export const brewSecond = (slots: Slot[]): { brewing: boolean; changed: boolean; done: boolean } => {
  const st = alembicState(slots)
  const set = (i: number, id: string, n: number) => (slots[i] = n > 0 ? { id, count: n } : null)
  if (!canBrew(slots)) {
    if (st.left > 0) {
      set(TIMER_SLOT, TIMER_ITEM, 0)
      return { brewing: false, changed: true, done: false }
    }
    return { brewing: false, changed: false, done: false }
  }
  if (st.left === 0) {
    // start: a charge is needed (a wisp powder gives 20)
    let charge = st.charge
    if (charge <= 0) {
      const fuel = slots[FUEL_SLOT]
      if (!fuel || fuel.id !== ALEMBIC_FUEL) return { brewing: false, changed: false, done: false }
      set(FUEL_SLOT, ALEMBIC_FUEL, fuel.count - 1)
      charge = CHARGES_PER_POWDER
      set(CHARGE_SLOT, CHARGE_ITEM, charge)
    }
    set(TIMER_SLOT, TIMER_ITEM, BREW_SECONDS)
    return { brewing: true, changed: true, done: false }
  }
  if (st.left > 1) {
    set(TIMER_SLOT, TIMER_ITEM, st.left - 1)
    return { brewing: true, changed: true, done: false }
  }
  // done: every bottle the reagent works on changes; one reagent, one charge used
  const r = slots[REAGENT_SLOT]!
  for (let i = 0; i < BOTTLE_SLOTS; i++) {
    const b = slots[i]
    const out = b ? brewResult(b.id, r.id) : undefined
    if (out) slots[i] = { id: out, count: 1 }
  }
  set(REAGENT_SLOT, r.id, r.count - 1)
  set(CHARGE_SLOT, CHARGE_ITEM, st.charge - 1)
  set(TIMER_SLOT, TIMER_ITEM, 0)
  return { brewing: false, changed: true, done: true }
}
