/**
 * The whole content check: every cross reference (content/index.ts validateContent) and recipes
 * that another recipe would always take over (crafting.ts). Run when the server and the game start.
 */
import { CRAFTING_RECIPES, ITEM_REGISTRY, LOOT_REGISTRY, RECIPE_REGISTRY, BLOCK_DATA, validateContent } from './content/index.ts'
import { recipeConflicts } from './crafting.ts'

export const checkContent = () => [...validateContent(), ...recipeConflicts()]

/** a one-line count of the content, for the startup log */
export const contentSummary = () =>
  `${BLOCK_DATA.filter(Boolean).length} blocks, ${ITEM_REGISTRY.size} items, ${RECIPE_REGISTRY.size} recipes (${CRAFTING_RECIPES.length} crafting), ${LOOT_REGISTRY.size} loot tables`
