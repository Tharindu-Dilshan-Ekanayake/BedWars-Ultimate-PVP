/**
 * Jobs from townsfolk: a working townsperson has an errand on offer (bring them goods of their trade,
 * or rid the land of some monsters); a player takes one job at a time, does it, and hands it in to
 * any townsperson of that profession for jade and a little experience for the townsperson.
 *
 * The offer is settled by the profession and the townsperson, and turns over every few days, so a
 * village has a spread of errands and a player can come back for new ones. Rules: GameSession.jobOp.
 */
import { PROFESSIONS } from './content/data/townsfolk.ts'

export type Job = {
  kind: 'bring' | 'slay'
  /** bring: the item wanted */
  item?: string
  need: number
  /** slay: monsters brought down so far */
  have: number
  /** jade on handing in */
  reward: number
  /** the profession that gave it (PROFESSIONS index): any townsperson of it takes the job back */
  prof: number
}

/** what the trade screen shows of jobs */
export type JobView = Job & {
  /** the profession's name */
  by: string
  /** offer: take it; active: on it (have < need); ready: hand it in; other: busy with another job */
  state: 'offer' | 'active' | 'ready' | 'other'
}

type Offer = Omit<Job, 'have' | 'prof'>
const bring = (item: string, need: number, reward: number): Offer => ({ kind: 'bring', item, need, reward })
const slay = (need: number, reward: number): Offer => ({ kind: 'slay', need, reward })

/** errands per profession id */
const OFFERS: Record<string, Offer[]> = {
  farmer: [bring('wheat', 16, 3), bring('bread', 8, 3), bring('apple', 6, 3)],
  butcher: [bring('beef', 8, 3), bring('porkchop', 8, 3), bring('coal', 12, 2)],
  armorsmith: [bring('iron_ingot', 6, 4), slay(6, 4), bring('coal', 20, 3)],
  toolsmith: [bring('coal', 20, 3), bring('iron_ingot', 5, 4), bring('flint', 12, 3)],
  weaponsmith: [slay(8, 5), bring('flint', 16, 3), bring('iron_ingot', 4, 3)],
  fletcher: [bring('feather', 12, 3), slay(5, 4), bring('string', 10, 3)],
  scholar: [bring('glimmer_dust', 6, 4), slay(6, 4)],
  herbalist: [bring('spider_eye', 4, 3), bring('sugar', 10, 3)],
  mapmaker: [slay(6, 4), bring('feather', 8, 3)],
  provisioner: [bring('cooked_beef', 6, 3), bring('apple', 8, 3), bring('bread', 10, 3)],
  tanner: [bring('leather', 8, 4), bring('string', 12, 3)],
  mason: [bring('stone_bricks', 24, 3), bring('coal', 16, 3)],
  weaver: [bring('string', 12, 3), bring('feather', 10, 3)]
}

/** how often a townsperson's errand turns over (sim seconds) */
const TURN = 3 * 1200 // three days (time.ts DAY_LENGTH)

/** the job a townsperson (profession `prof`, id `mobId`) offers at sim time `time`; null for none / Peaceful without monsters */
export const jobOffer = (prof: number, mobId: number, time: number, peaceful = false): Job | null => {
  const p = PROFESSIONS[prof]
  const list = p ? (OFFERS[p.id] ?? []).filter(o => !(peaceful && o.kind === 'slay')) : []
  if (!list.length) return null
  const o = list[(mobId + Math.floor(time / TURN)) % list.length]
  return { ...o, have: 0, prof }
}

/** one errand's words: "Bring 16 Wheat" / "Slay 8 monsters" */
export const jobText = (j: { kind: string; item?: string; need: number }, itemName: (id: string) => string) =>
  j.kind === 'bring' ? `Bring ${j.need} ${itemName(j.item ?? '')}` : `Slay ${j.need} monsters`

/** a valid job read from storage / the wire, or null */
export const cleanJob = (v: unknown): Job | null => {
  const j = v as Partial<Job> | null
  if (!j || typeof j !== 'object' || (j.kind !== 'bring' && j.kind !== 'slay')) return null
  const need = Number(j.need)
  const reward = Number(j.reward)
  const prof = Number(j.prof)
  if (!(need >= 1 && need <= 999) || !(reward >= 0 && reward <= 99) || !Number.isInteger(prof) || !PROFESSIONS[prof]) return null
  if (j.kind === 'bring' && typeof j.item !== 'string') return null
  const have = Math.max(0, Math.min(need, Math.floor(Number(j.have) || 0)))
  return { kind: j.kind, ...(j.kind === 'bring' ? { item: j.item } : {}), need: Math.floor(need), have, reward: Math.floor(reward), prof }
}
