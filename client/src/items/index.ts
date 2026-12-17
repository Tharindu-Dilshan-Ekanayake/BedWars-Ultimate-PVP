/**
 * Items in the browser: the shared content registry (names, stacks, food, tools, Recipe Book
 * categories: server/src/sim/content) plus an icon for each, drawn the first time it is shown. Block
 * items get an isometric icon rendered from the atlas.
 */
import { TOOLS, type ToolInfo } from '../../../server/src/sim/blocks.ts'
import { ITEM_REGISTRY, type Category } from '../../../server/src/sim/content/index.ts'
import { makeIcons } from './icons'


export type ItemDef = {
  id: string
  name: string
  icon: string
  maxStack: number
  /** Recipe Book tab */
  category: Category
  /** block id it places */
  block?: number
  tool?: ToolInfo
  /** hunger points restored (half-drumsticks) and saturation */
  food?: { hunger: number; saturation: number }
}

export type { ItemStack } from '../../../server/src/sim/inventory.ts'

/** every item icon is drawn in code (block items: rendered from the atlas) */
const DRAWN = makeIcons()

/** transparent placeholder (a block item before its icon can be drawn) */
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=='

/** draws one block item's isometric icon from the atlas (null: none); main.ts installs it */
let blockIconOf: ((block: number, name: string) => string | null) | null = null
const blockIcons = new Map<string, string>()

/**
 * Icons are drawn the first time something shows them (hotbar, inventory, a dropped item...), not at
 * boot: drawing all of them took seconds on a phone before the title screen could show.
 */
const iconOf = (id: string, block: number | undefined): string => {
  const drawn = DRAWN[id]
  if (drawn) return drawn()
  if (block === undefined) return BLANK
  const known = blockIcons.get(id)
  if (known) return known
  const url = blockIconOf?.(block, id)
  if (!url) return BLANK
  blockIcons.set(id, url)
  return url
}

const defs = new Map<string, ItemDef>()
for (const it of ITEM_REGISTRY.values()) {
  // block items placed as their own block get an atlas icon; items placing another block (seeds, bed) keep their drawn one
  const id = it.id
  const block = it.block
  defs.set(id, {
    id,
    name: it.name,
    get icon() {
      return iconOf(id, block)
    },
    maxStack: it.stack,
    category: it.category,
    block,
    tool: TOOLS[id],
    food: it.food
  })
}

export const getItem = (id: string | undefined | null): ItemDef | null => (id ? defs.get(id) ?? null : null)

/** install the block icon painter (the atlas) */
export const setBlockIconPainter = (paint: (block: number, name: string) => string | null) => {
  blockIconOf = paint
}

/**
 * Draw the icons nobody has shown yet, a few at a time while the browser is idle and `may()` allows
 * (menus, not play: one icon can take longer than a frame on a slow phone), so the first Recipe Book
 * or creative list opens without a stall. Returns a function that stops it.
 */
export const warmIcons = (may: (idle?: IdleDeadline) => boolean = () => true, budgetMs = 6) => {
  const ids = [...defs.keys()]
  let i = 0
  let handle = 0
  const idle = (cb: (d?: IdleDeadline) => void) =>
    'requestIdleCallback' in window ? requestIdleCallback(cb, { timeout: 2000 }) : (setTimeout(cb, 50) as unknown as number)
  const step = (d?: IdleDeadline) => {
    if (!may(d)) {
      handle = setTimeout(() => (handle = idle(step)), 2000) as unknown as number
      return
    }
    const end = performance.now() + Math.min(budgetMs, d ? Math.max(1, d.timeRemaining()) : budgetMs)
    while (i < ids.length && performance.now() < end) void defs.get(ids[i++])!.icon
    if (i < ids.length) handle = idle(step)
  }
  handle = idle(step)
  return () => {
    i = ids.length
    if ('cancelIdleCallback' in window) cancelIdleCallback(handle)
    clearTimeout(handle)
  }
}

export const allItems = () => [...defs.values()]
