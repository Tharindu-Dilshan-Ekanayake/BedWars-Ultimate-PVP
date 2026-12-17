/**
 * Townsfolk rules (content phase 10): professions, trades, prices, levels, restocking, saving.
 * Plain data, shared by the server and the browser. What townsfolk do in the world (finding work,
 * fleeing, raids) is in mobs.ts; the trades themselves are content (content/data/townsfolk.ts).
 *
 *  - A townsperson without work takes the profession of an unclaimed workstation near it. One who
 *    has never traded loses it again when the workstation goes; after a trade it keeps it for good.
 *  - Trades unlock by level (novice .. master). Trading gives the townsperson experience; enough of
 *    it and they reach the next level (LEVEL_XP), and their next two trades open.
 *  - Each trade runs out after its uses; at its workstation a townsperson restocks twice a day.
 *    Trades used up often get dearer (demand); trades nobody wants get cheaper again.
 *  - A Village Hero (won a raid) pays less; so does anyone at a townsperson they cured.
 *  - The peddler sells a few random wares from PEDDLER_TRADES and never restocks. On a One Block island
 *    the Skyfarer (a peddler with isle set) barters a few of ISLE_TRADES the same way.
 */
import { BALANCE } from './content/data/balance.ts'
import { BLOCK_DATA, BLOCK_LIMIT } from './content/index.ts'
import { ISLE_TRADES, LEVEL_XP, PEDDLER_TRADES, PROFESSIONS, type Trade } from './content/data/townsfolk.ts'

export { PROFESSIONS, PEDDLER_TRADES, ISLE_TRADES } from './content/data/townsfolk.ts'

/** a townsperson's (or peddler's) trading state */
export type Town = {
  /** profession index (PROFESSIONS), -1 = none */
  prof: number
  /** 1 novice .. 5 master */
  level: number
  xp: number
  /** times each trade was used since the last restock; demand per trade */
  uses: number[]
  demand: number[]
  /** the workstation it works at */
  job: [number, number, number] | null
  /** its village's plaza (it stays near) */
  home: [number, number] | null
  /** seconds (sim time) of its next restock */
  restockAt: number
  /** cured from a hollow townsperson: cheaper trades */
  cured: boolean
  /** the peddler: indexes into PEDDLER_TRADES (the Skyfarer, isle: into ISLE_TRADES), and when he leaves */
  wares?: number[]
  isle?: boolean
  leaveAt?: number
}

export const newTown = (prof = -1): Town => ({ prof, level: 1, xp: 0, uses: [], demand: [], job: null, home: null, restockAt: 0, cured: false })

/** workstation block -> profession index + 1 (0 = not a workstation) */
export const JOB_OF = new Uint8Array(BLOCK_LIMIT)
for (const b of BLOCK_DATA) {
  if (!b) continue
  const i = PROFESSIONS.findIndex(p => p.job === b.name)
  if (i >= 0) JOB_OF[b.id] = i + 1
}

/** the trades a townsperson (or the peddler) has, unlocked or not */
export const tradeList = (t: Town): Trade[] => (t.wares ? t.wares.map(i => (t.isle ? ISLE_TRADES : PEDDLER_TRADES)[i]).filter(Boolean) : t.prof >= 0 ? PROFESSIONS[t.prof].trades : [])

/** what a trade costs now: its price, plus demand, less for a hero (level) and a cured townsperson; 1..64 */
export const tradePrice = (tr: Trade, demand: number, hero: number, cured: boolean) => {
  const base = tr.buy[1]
  let p = base + Math.max(0, Math.floor(base * demand * BALANCE.townsfolk.demandStep))
  if (hero > 0) p -= Math.max(1, Math.floor(base * (BALANCE.townsfolk.heroDiscount + BALANCE.townsfolk.heroDiscountPerLevel * (hero - 1))))
  if (cured) p -= Math.max(1, Math.floor(base * BALANCE.townsfolk.curedDiscount))
  return Math.max(1, Math.min(64, p))
}

/** what the trading screen shows */
export type Offer = { buy: [string, number]; buy2?: [string, number]; sell: [string, number]; left: number; max: number; locked: boolean; ench: boolean }
export const offersOf = (t: Town, hero: number): Offer[] =>
  tradeList(t).map((tr, i) => ({
    buy: [tr.buy[0], tradePrice(tr, t.demand[i] ?? 0, hero, t.cured)],
    ...(tr.buy2 ? { buy2: tr.buy2 } : {}),
    sell: tr.sell,
    left: Math.max(0, tr.uses - (t.uses[i] ?? 0)),
    max: tr.uses,
    locked: !t.wares && tr.lv > t.level,
    ench: !!tr.ench
  }))

/** experience to the next level (0 at master) */
export const nextLevelXp = (t: Town) => (t.level >= 5 ? 0 : LEVEL_XP[t.level - 1])

/** a trade was made: experience, maybe the next level (true) */
export const tradeDone = (t: Town, i: number) => {
  const tr = tradeList(t)[i]
  t.uses[i] = (t.uses[i] ?? 0) + 1
  if (t.wares) return false
  t.xp += tr.xp
  if (t.level < 5 && t.xp >= LEVEL_XP[t.level - 1]) {
    t.level++
    return true
  }
  return false
}

/** restock at the workstation: demand follows how much each trade was used; everything back */
export const restock = (t: Town) => {
  const list = tradeList(t)
  for (let i = 0; i < list.length; i++) {
    const used = t.uses[i] ?? 0
    t.demand[i] = Math.max(0, Math.min(20, (t.demand[i] ?? 0) + used - (list[i].uses - used)))
    t.uses[i] = 0
  }
}

/** has it ever traded? (one who has keeps its profession for good) */
export const hasTraded = (t: Town) => t.level > 1 || t.xp > 0

/** saved form (short keys) */
export type TownSave = { p: number; l: number; x: number; u: number[]; d: number[]; j: [number, number, number] | null; h: [number, number] | null; c: boolean }
export const saveTown = (t: Town): TownSave => ({ p: t.prof, l: t.level, x: t.xp, u: t.uses.slice(0, 16), d: t.demand.slice(0, 16), j: t.job, h: t.home, c: t.cured })
const num = (v: unknown, lo: number, hi: number, d = lo) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.floor(v))) : d)
const nums = (v: unknown) => (Array.isArray(v) ? v.slice(0, 16).map(n => num(n, 0, 999)) : [])
const point = <N extends 2 | 3>(v: unknown, n: N) => (Array.isArray(v) && v.length === n && v.every(q => typeof q === 'number' && Number.isFinite(q)) ? (v.map(Math.floor) as never) : null)
export const loadTown = (s: unknown): Town => {
  const d = (s ?? {}) as Partial<TownSave>
  const t = newTown(num(d.p, -1, PROFESSIONS.length - 1, -1))
  t.level = num(d.l, 1, 5, 1)
  t.xp = num(d.x, 0, 100000, 0)
  t.uses = nums(d.u)
  t.demand = nums(d.d)
  t.job = point(d.j, 3)
  t.home = point(d.h, 2)
  t.cured = !!d.c
  return t
}
