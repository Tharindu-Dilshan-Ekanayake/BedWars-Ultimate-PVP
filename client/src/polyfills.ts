/**
 * Stand-ins for a few newer built-ins, so older browsers still run the game: iOS / Safari 15.0-15.3
 * and Chrome / Android browsers before 92-98 lack them. Without structuredClone a single player world
 * could not be saved there at all (ui saveGame). Each one is added only where it is missing, before any
 * other module runs (main.ts imports this first); they cost nothing elsewhere.
 */

const define = (target: object, name: string, value: unknown) => {
  if (!(name in target)) Object.defineProperty(target, name, { value, writable: true, configurable: true, enumerable: false })
}

/** Array / typed array .at(i): counts back from the end for a negative i */
function at(this: ArrayLike<unknown>, i: number) {
  const n = this.length >>> 0
  let k = Math.trunc(Number(i)) || 0
  if (k < 0) k += n
  return k < 0 || k >= n ? undefined : this[k]
}
define(Array.prototype, 'at', at)
// all typed arrays share one prototype (Uint8Array, Float32Array, ...)
define(Object.getPrototypeOf(Int8Array.prototype), 'at', at)
define(String.prototype, 'at', function (this: string, i: number) {
  const s = String(this)
  let k = Math.trunc(Number(i)) || 0
  if (k < 0) k += s.length
  return k < 0 || k >= s.length ? undefined : s.charAt(k)
})

define(Array.prototype, 'findLast', function <T>(this: T[], test: (v: T, i: number, a: T[]) => unknown, self?: unknown) {
  for (let i = this.length - 1; i >= 0; i--) if (test.call(self, this[i], i, this)) return this[i]
  return undefined
})
define(Array.prototype, 'findLastIndex', function <T>(this: T[], test: (v: T, i: number, a: T[]) => unknown, self?: unknown) {
  for (let i = this.length - 1; i >= 0; i--) if (test.call(self, this[i], i, this)) return i
  return -1
})

/**
 * structuredClone for the data the game copies (saves: plain objects, arrays, numbers, strings, typed
 * arrays, Maps, Sets, Dates; shared and circular references kept)
 */
if (typeof globalThis.structuredClone !== 'function') {
  const copy = (v: unknown, seen: Map<object, unknown>): unknown => {
    if (v === null || typeof v !== 'object') return v
    const known = seen.get(v)
    if (known !== undefined) return known
    if (v instanceof Date) return new Date(v.getTime())
    if (v instanceof RegExp) return new RegExp(v.source, v.flags)
    if (v instanceof ArrayBuffer) {
      const out = v.slice(0)
      seen.set(v, out)
      return out
    }
    if (ArrayBuffer.isView(v)) {
      const src = v as unknown as { constructor: new (b: ArrayBuffer, o: number, n: number) => unknown; buffer: ArrayBuffer; byteOffset: number; byteLength: number; length?: number }
      const buf = src.buffer.slice(src.byteOffset, src.byteOffset + src.byteLength)
      const out = v instanceof DataView ? new DataView(buf) : new src.constructor(buf, 0, src.length ?? src.byteLength)
      seen.set(v, out)
      return out
    }
    if (v instanceof Map) {
      const out = new Map()
      seen.set(v, out)
      v.forEach((val, key) => out.set(copy(key, seen), copy(val, seen)))
      return out
    }
    if (v instanceof Set) {
      const out = new Set()
      seen.set(v, out)
      v.forEach(val => out.add(copy(val, seen)))
      return out
    }
    if (Array.isArray(v)) {
      const out: unknown[] = new Array(v.length)
      seen.set(v, out)
      for (let i = 0; i < v.length; i++) out[i] = copy(v[i], seen)
      return out
    }
    const out: Record<string, unknown> = {}
    seen.set(v, out)
    for (const key of Object.keys(v)) out[key] = copy((v as Record<string, unknown>)[key], seen)
    return out
  }
  define(globalThis, 'structuredClone', <T>(value: T): T => copy(value, new Map()) as T)
}

export {}
