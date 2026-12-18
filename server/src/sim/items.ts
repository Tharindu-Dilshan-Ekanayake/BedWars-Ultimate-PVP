/**
 * Item facts the game systems need (from the content registry, content/): which ids exist, stack
 * sizes, food values. The browser adds icons on top (client/src/items).
 */
import { BACKPACK, ITEM_REGISTRY } from './content/index.ts'

/** portable 27-slot container (its contents travel with the stack, see inventory.ts) */
export { BACKPACK }

/** hunger points (half drumsticks) and saturation, by item id */
export const FOOD: Record<string, { hunger: number; saturation: number }> = Object.fromEntries(
  [...ITEM_REGISTRY.values()].filter(i => i.food).map(i => [i.id, i.food!])
)

export const maxStackOf = (id: string) => ITEM_REGISTRY.get(id)?.stack ?? 64

/** uses before the item breaks (tools, armour, bows, shields); 0 = it does not wear */
export const durabilityOf = (id: string) => ITEM_REGISTRY.get(id)?.durability ?? 0

export const isKnownItem = (id: unknown): id is string => typeof id === 'string' && ITEM_REGISTRY.has(id)
