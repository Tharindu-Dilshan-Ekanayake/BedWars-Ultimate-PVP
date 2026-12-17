/**
 * Content phase 8: the enchanting altar (a basalt pedestal with a floating azurite crystal; it
 * reads the bookshelves around it), the anvil (repair, rename, combine; it chips with use: anvil,
 * chipped, damaged, then gone) and the grindstone (takes enchantments off). Ids: content/ids.ts
 * (1830 on). Rules: sim/enchant.ts.
 */
import { B, RENDER_SHAPE } from '../ids.ts'
import { column } from '../templates.ts'
import type { BlockData, ItemData, RecipeData } from '../types.ts'

/** see-through shapes: light passes, neighbours stay drawn */
const shaped = { render: RENDER_SHAPE, opaque: false, lightOpacity: 0 }

/** anvil wear states, in order: each use may chip it to the next; after the last it breaks */
export const ANVIL_STATES = ['anvil', 'chipped_anvil', 'damaged_anvil'] as const

export const ENCHANTING_BLOCKS: BlockData[] = [
  {
    id: B.enchanting_altar,
    name: 'enchanting_altar',
    faces: column('altar_side', 'altar_top', 'altar_bottom'),
    ...shaped,
    shape: { kind: 'altar' },
    light: 7,
    hardness: 5,
    tool: 'pickaxe',
    requires: 'wood',
    sound: 'stone',
    category: 'misc'
  },
  // grindstone: a stone wheel between two wooden legs; the wheel's flat sides face along its axle
  ...[0, 1, 2, 3].map(f => ({
    id: B.grindstone_n + f,
    name: 'grindstone',
    faces: f % 2 === 0 ? ['grindstone_side', 'grindstone_side', 'grindstone_rim', 'grindstone_rim', 'grindstone_rim', 'grindstone_rim'] : ['grindstone_rim', 'grindstone_rim', 'grindstone_rim', 'grindstone_rim', 'grindstone_side', 'grindstone_side'],
    ...shaped,
    shape: { kind: 'grindstone' as const, facing: f },
    hardness: 2,
    tool: 'pickaxe' as const,
    sound: 'stone' as const,
    item: f === 0,
    category: 'misc' as const
  })),
  // anvils: 3 wear states x 4 facings (the long side across the player's view)
  ...ANVIL_STATES.flatMap((name, state) =>
    [0, 1, 2, 3].map(f => ({
      id: B.anvil_n + state * 4 + f,
      name,
      faces: column('anvil_side', `${name}_top`, 'anvil_side'),
      ...shaped,
      shape: { kind: 'anvil' as const, facing: f },
      hardness: 5,
      tool: 'pickaxe' as const,
      requires: 'wood' as const,
      sound: 'stone' as const,
      item: f === 0,
      category: 'misc' as const
    }))
  )
]

export const ENCHANTING_ITEMS: ItemData[] = [{ id: 'enchanted_book', name: 'Enchanted Book', category: 'misc', stack: 1 }]

export const ENCHANTING_RECIPES: RecipeData[] = [
  { id: 'enchanting_altar', type: 'shaped', pattern: [' K ', 'ZDZ', 'OOO'], key: { K: 'book', Z: 'azurite', D: 'diamond', O: 'obsidian' }, result: { item: 'enchanting_altar' }, category: 'misc' },
  { id: 'anvil', type: 'shaped', pattern: ['BBB', ' B ', 'III'], key: { B: 'iron_block', I: 'iron_ingot' }, result: { item: 'anvil' }, category: 'misc' },
  { id: 'grindstone', type: 'shaped', pattern: ['TCT', 'P P'], key: { T: 'stick', C: 'smooth_stone', P: '#planks' }, result: { item: 'grindstone' }, category: 'misc' }
]
