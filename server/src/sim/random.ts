/** Deterministic hashing and a small seeded PRNG (world generation, tree shapes). */

export const hash32 = (a: number) => {
  a |= 0
  a = Math.imul(a ^ (a >>> 16), 0x85ebca6b)
  a = Math.imul(a ^ (a >>> 13), 0xc2b2ae35)
  return (a ^ (a >>> 16)) >>> 0
}
export const hash3 = (s: number, x: number, z: number, salt: number) =>
  hash32(s ^ hash32(Math.imul(x, 374761393) ^ hash32(Math.imul(z, 668265263) + salt)))

/** mulberry32: small fast deterministic PRNG */
export const rng = (seed: number) => {
  let t = seed >>> 0
  return () => {
    t = (t + 0x6d2b79f5) | 0
    let r = Math.imul(t ^ (t >>> 15), 1 | t)
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296
  }
}
