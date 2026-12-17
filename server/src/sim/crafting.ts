/**
 * The crafting engine (shared by the server and the browser), Java rules: shaped recipes (pattern,
 * any position in the grid, mirrored allowed) and shapeless recipes, read from the content registry
 * (content/data/recipes.ts; "#tags" resolved to their items). The grid is 2x2 (inventory) or 3x3
 * (crafting table), given as a 9-cell row-major array for both.
 */
import { CRAFTING_RECIPES, resolveIngredient } from './content/index.ts'
import type { Slots } from './inventory.ts'

type Key = Record<string, string[]>
/** a crafting recipe with its ingredients resolved to item ids (each cell / ingredient: any of a list) */
export type Recipe =
  | { id: string; shaped: string[]; key: Key; result: { id: string; count: number } }
  | { id: string; shapeless: string[][]; result: { id: string; count: number } }

export const RECIPES: Recipe[] = CRAFTING_RECIPES.map(r =>
  r.type === 'shaped'
    ? {
        id: r.id,
        shaped: r.pattern,
        key: Object.fromEntries(Object.entries(r.key).map(([c, ing]) => [c, resolveIngredient(ing)])),
        result: { id: r.result.item, count: r.result.count ?? 1 }
      }
    : { id: r.id, shapeless: r.ingredients.map(resolveIngredient), result: { id: r.result.item, count: r.result.count ?? 1 } }
)
export const RECIPE_BY_ID = new Map(RECIPES.map(r => [r.id, r]))

const GRID = 3

/** Trim the 3x3 grid to its bounding box of non-empty cells. */
const trimmed = (grid: Slots) => {
  let minR = GRID, maxR = -1, minC = GRID, maxC = -1
  for (let r = 0; r < GRID; r++)
    for (let c = 0; c < GRID; c++)
      if (grid[r * GRID + c]) {
        minR = Math.min(minR, r)
        maxR = Math.max(maxR, r)
        minC = Math.min(minC, c)
        maxC = Math.max(maxC, c)
      }
  if (maxR < 0) return null
  const rows: (string | null)[][] = []
  for (let r = minR; r <= maxR; r++) {
    const row: (string | null)[] = []
    for (let c = minC; c <= maxC; c++) row.push(grid[r * GRID + c]?.id ?? null)
    rows.push(row)
  }
  return rows
}

const matchShaped = (rows: (string | null)[][], pattern: string[], key: Key) => {
  const width = Math.max(...pattern.map(p => p.length))
  if (rows.length !== pattern.length || rows[0].length !== width) return false
  for (let r = 0; r < rows.length; r++)
    for (let c = 0; c < width; c++) {
      const ch = pattern[r][c] ?? ' '
      const want = ch === ' ' ? null : key[ch]
      const have = rows[r][c]
      if (want === null ? have !== null : !have || !want.includes(have)) return false
    }
  return true
}

/** The recipe the current grid makes, or null. `size` 2 only looks at the top-left 2x2. */
export const findRecipe = (grid: Slots, size: 2 | 3): Recipe | null => {
  const g: Slots = new Array(9).fill(null)
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) g[r * GRID + c] = grid[r * GRID + c]
  const rows = trimmed(g)
  if (!rows) return null
  const items = g.filter(Boolean).map(s => s!.id)
  for (const recipe of RECIPES) {
    if ('shapeless' in recipe) {
      if (items.length !== recipe.shapeless.length) continue
      const pool = [...items]
      let ok = true
      for (const options of recipe.shapeless) {
        const i = pool.findIndex(id => options.includes(id))
        if (i < 0) {
          ok = false
          break
        }
        pool.splice(i, 1)
      }
      if (ok) return recipe
    } else {
      if (matchShaped(rows, recipe.shaped, recipe.key)) return recipe
      const mirrored = recipe.shaped.map(p => p.padEnd(Math.max(...recipe.shaped.map(q => q.length))).split('').reverse().join(''))
      if (matchShaped(rows, mirrored, recipe.key)) return recipe
    }
  }
  return null
}

/** Result for the current grid, or null. `size` 2 only looks at the top-left 2x2. */
export const matchRecipe = (grid: Slots, size: 2 | 3) => findRecipe(grid, size)?.result ?? null

/** a recipe's ingredients laid out in a 3x3 grid (top-left), one item each (the first of each list) */
export const recipeGrid = (recipe: Recipe): (string[] | null)[] => {
  const cells: (string[] | null)[] = new Array(9).fill(null)
  if ('shapeless' in recipe) recipe.shapeless.forEach((options, i) => (cells[i] = options))
  else recipe.shaped.forEach((row, r) => [...row].forEach((ch, c) => ch !== ' ' && (cells[r * GRID + c] = recipe.key[ch])))
  return cells
}

/** does the recipe fit a 2x2 grid? */
export const fitsSmallGrid = (recipe: Recipe) =>
  'shapeless' in recipe ? recipe.shapeless.length <= 4 : recipe.shaped.length <= 2 && recipe.shaped.every(row => row.length <= 2)

/** recipes another recipe would always take over (content check, see validateContent) */
export const recipeConflicts = (): string[] => {
  const out: string[] = []
  for (const r of RECIPES) {
    const grid: Slots = recipeGrid(r).map(options => (options ? { id: options[0], count: 1 } : null))
    const got = findRecipe(grid, 3)
    if (got && got.id !== r.id) out.push(`recipe ${r.id} can never be crafted: recipe ${got.id} matches the same grid first`)
  }
  return out
}

/** Consume one of every ingredient in the grid (after taking the result). */
export const consumeGrid = (grid: Slots) => {
  for (let i = 0; i < grid.length; i++) {
    const s = grid[i]
    if (!s) continue
    s.count--
    if (s.count <= 0) grid[i] = null
  }
}
