/**
 * Chest contents (27 slots each), keyed by "x,y,z". Shared by the server
 * (multiplayer, saved per chest) and the browser (single player saves).
 * Contents are only sent to players who open a chest, never kept in the room
 * state, so a world full of chests costs nothing to join.
 */
import { cleanStack, spillOf, type ItemStack, type Slots } from './inventory.ts'

export const CHEST_SIZE = 27
/** a block's "x,y,z", or a cart's own key ("c...", content phase 11) */
const KEY_RE = /^(-?\d+,-?\d+,-?\d+|c[0-9a-z]{1,16})$/

export class ChestStore {
  chests = new Map<string, Slots>()
  /** chests changed since the last save */
  dirty = new Set<string>()
  /** a chest changed or was removed (slots null) */
  onChange: ((key: string, slots: Slots | null) => void) | null = null

  get(key: string) {
    return this.chests.get(key) ?? null
  }

  /** the chest's slots, created empty the first time it is opened */
  ensure(key: string): Slots {
    let s = this.chests.get(key)
    if (!s) {
      s = new Array(CHEST_SIZE).fill(null)
      this.chests.set(key, s)
    }
    return s
  }

  /** someone changed the contents */
  touched(key: string) {
    this.dirty.add(key)
    this.onChange?.(key, this.chests.get(key) ?? null)
  }

  /** the chest is gone: its stacks (backpack contents included) to drop */
  remove(key: string): ItemStack[] {
    const s = this.chests.get(key)
    if (!s) return []
    this.chests.delete(key)
    this.dirty.add(key)
    this.onChange?.(key, null)
    const out: ItemStack[] = []
    for (const it of s) if (it) out.push(...spillOf(it))
    return out
  }

  /** non-empty chests for saving */
  toJSON(): [string, Slots][] {
    const out: [string, Slots][] = []
    for (const [k, s] of this.chests) if (s.some(Boolean)) out.push([k, s])
    return out
  }

  /** from a save (invalid keys / stacks dropped) */
  load(entries: unknown) {
    this.chests.clear()
    this.dirty.clear()
    if (!Array.isArray(entries)) return
    for (const e of entries) {
      if (!Array.isArray(e) || typeof e[0] !== 'string' || !KEY_RE.test(e[0]) || !Array.isArray(e[1])) continue
      this.chests.set(e[0], cleanSlots(e[1]))
    }
  }
}

/** cleaned stacks: 27 (one chest) or 54 (a double chest view, when `v` is that long); backpacks keep their contents */
export const cleanSlots = (v: unknown, size = CHEST_SIZE): Slots => {
  const n = Array.isArray(v) && v.length > CHEST_SIZE && size > CHEST_SIZE ? CHEST_SIZE * 2 : CHEST_SIZE
  const out: Slots = new Array(n).fill(null)
  if (Array.isArray(v)) v.slice(0, n).forEach((s, i) => (out[i] = cleanStack(s)))
  return out
}
