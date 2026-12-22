/**
 * The whole content check: every cross reference (content/index.ts validateContent). Run when the
 * server starts.
 */
import { ITEM_REGISTRY, LOOT_REGISTRY, BLOCK_DATA, validateContent } from './content/index.ts'

export const checkContent = () => validateContent()

/** a one-line count of the content, for the startup log */
export const contentSummary = () =>
  `${BLOCK_DATA.filter(Boolean).length} blocks, ${ITEM_REGISTRY.size} items, ${LOOT_REGISTRY.size} loot tables`
