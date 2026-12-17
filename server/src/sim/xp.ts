/**
 * Experience (content phase 8): points come from orbs (creatures, ores, smelting, breeding, the
 * grindstone); levels follow from the total. The enchanting altar and the anvil spend levels (what
 * was earned into the current level is kept). Dying drops part of it as orbs; the rest is lost.
 * Shared by the server, the browser and tests.
 */

/** the dropped-item id of an experience orb (its count = the points it holds) */
export const XP_ORB = 'xp_orb'

/** points needed to go from level `level` to the next */
export const xpNeed = (level: number) => 8 + 3 * level + (level >= 20 ? 4 * (level - 20) : 0)

/** total points at the start of a level */
export const xpAt = (level: number) => {
  let t = 0
  for (let l = 0; l < level; l++) t += xpNeed(l)
  return t
}

/** the level a total of points reaches */
export const levelOf = (points: number) => {
  let l = 0
  let t = 0
  while (l < 10000 && t + xpNeed(l) <= points) {
    t += xpNeed(l)
    l++
  }
  return l
}

/** how far into the current level (0..1) */
export const progressOf = (points: number) => {
  const l = levelOf(points)
  return (points - xpAt(l)) / xpNeed(l)
}

/** the points left after spending `n` levels: the progress into the level is kept */
export const spendLevels = (points: number, n: number) => {
  const l = levelOf(points)
  const p = progressOf(points)
  const to = Math.max(0, l - n)
  return xpAt(to) + Math.floor(p * xpNeed(to))
}

/** orb sizes, biggest first: an amount becomes a few orbs */
const ORB_SIZES = [50, 20, 10, 5, 3, 1]
/** split an amount into orbs (at most 12; the last holds the rest) */
export const splitOrbs = (amount: number): number[] => {
  const out: number[] = []
  let n = Math.floor(amount)
  for (const s of ORB_SIZES)
    while (n >= s && out.length < 11) {
      out.push(s)
      n -= s
    }
  if (n > 0) out.push(n)
  return out
}

/** what a death leaves on the ground: half the points, at most 200; the rest is gone */
export const deathDrop = (points: number) => Math.min(200, Math.floor(points / 2))
