/**
 * Recipe Book rules (shared by the browser and the server): which recipes a player knows (any
 * ingredient or the result has been in their inventory), what each needs, and how a crafting
 * recipe is laid into the grid from the inventory (the "fill" inventory action, inventory.ts).
 */
import { RECIPE_REGISTRY, SMELTING_RECIPES, recipeCategory, resolveIngredient, type Category } from './content/index.ts'
import { RECIPES, fitsSmallGrid, recipeGrid, type Recipe } from './crafting.ts'
import type { Slots } from './inventory.ts'

export type BookEntry = {
  id: string
  /** crafting: click to fill the grid; smelting: a hint (use a furnace) */
  kind: 'crafting' | 'smelting'
  result: { id: string; count: number }
  category: Category
  /** seeing any of these items unlocks it */
  unlock: string[]
  /** crafting: does not fit the 2x2 inventory grid */
  needsTable: boolean
  /** per craft: how many of which items (any of `options`) */
  needs: { options: string[]; count: number }[]
}

const needsOf = (cells: (string[] | null)[]) => {
  const groups = new Map<string, { options: string[]; count: number }>()
  for (const options of cells) {
    if (!options) continue
    const key = options.join('|')
    const g = groups.get(key)
    if (g) g.count++
    else groups.set(key, { options, count: 1 })
  }
  return [...groups.values()]
}

/** every recipe the book can show, in data order */
export const BOOK: BookEntry[] = [
  ...RECIPES.map(r => {
    const cells = recipeGrid(r)
    const needs = needsOf(cells)
    return {
      id: r.id,
      kind: 'crafting' as const,
      result: r.result,
      category: recipeCategory(RECIPE_REGISTRY.get(r.id)!),
      unlock: [...new Set([r.result.id, ...needs.flatMap(n => n.options)])],
      needsTable: !fitsSmallGrid(r),
      needs
    }
  }),
  ...SMELTING_RECIPES.map(r => {
    const options = resolveIngredient(r.input)
    return {
      id: r.id,
      kind: 'smelting' as const,
      result: { id: r.result.item, count: r.result.count ?? 1 },
      category: recipeCategory(r),
      unlock: [...new Set([r.result.item, ...options])],
      needsTable: false,
      needs: [{ options, count: 1 }]
    }
  })
]

export const isUnlocked = (e: BookEntry, seen: Set<string>) => e.unlock.some(id => seen.has(id))

/** items the player has (several slot lists: inventory, grid...) */
export const countItems = (...lists: Slots[]) => {
  const counts = new Map<string, number>()
  for (const list of lists) for (const s of list) if (s) counts.set(s.id, (counts.get(s.id) ?? 0) + s.count)
  return counts
}

/** how many times a book entry's ingredients are there (0 = something is missing) */
export const timesAvailable = (e: BookEntry, counts: Map<string, number>) => {
  let times = Infinity
  for (const n of e.needs) {
    const have = n.options.reduce((sum, id) => sum + (counts.get(id) ?? 0), 0)
    times = Math.min(times, Math.floor(have / n.count))
  }
  return times === Infinity ? 0 : times
}

const SMALL_CELLS = [0, 1, 3, 4]

/**
 * Which item goes into each of the 9 grid cells for this recipe (the 2x2 uses cells 0, 1, 3, 4),
 * choosing among a tag's items the ones the player has most of, and how many crafts that allows.
 * null when the recipe does not fit the grid or something is missing.
 */
export const planCraft = (recipe: Recipe, size: 2 | 3, counts: Map<string, number>): { cells: (string | null)[]; times: number } | null => {
  if (size === 2 && !fitsSmallGrid(recipe)) return null
  let layout = recipeGrid(recipe)
  if (size === 2 && 'shapeless' in recipe) {
    const moved: (string[] | null)[] = new Array(9).fill(null)
    recipe.shapeless.forEach((options, i) => (moved[SMALL_CELLS[i]] = options))
    layout = moved
  }
  const left = new Map(counts)
  const use = new Map<string, number>()
  const cells: (string | null)[] = new Array(9).fill(null)
  for (let i = 0; i < 9; i++) {
    const options = layout[i]
    if (!options) continue
    let best = ''
    let bestHave = 0
    for (const id of options) {
      const have = left.get(id) ?? 0
      if (have > bestHave) {
        best = id
        bestHave = have
      }
    }
    if (!best) return null
    cells[i] = best
    left.set(best, bestHave - 1)
    use.set(best, (use.get(best) ?? 0) + 1)
  }
  let times = Infinity
  for (const [id, n] of use) times = Math.min(times, Math.floor((counts.get(id) ?? 0) / n))
  return times >= 1 && times !== Infinity ? { cells, times } : null
}
