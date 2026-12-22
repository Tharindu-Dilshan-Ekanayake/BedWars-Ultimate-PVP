/** Deterministic hashing and a small seeded PRNG (world generation, tree shapes). */

export const hash32 = (a: number) => {
  a |= 0
  a = Math.imul(a ^ (a >>> 16), 0x85ebca6b)
  a = Math.imul(a ^ (a >>> 13), 0xc2b2ae35)
  return (a ^ (a >>> 16)) >>> 0
}
