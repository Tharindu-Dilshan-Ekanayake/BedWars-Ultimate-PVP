/**
 * Avatar replication: the client sends Boxity's getEquipped() object (ids
 * only, never URLs); the server keeps an allowlist of fields and stores it as
 * a compact JSON string in the player state so every client can rebuild the
 * whole look (skin, parts, hat, back, every accessory slot, character).
 */
export const EQUIPPED_FIELDS = [
  'hatId',
  'backId',
  'skinId',
  'headId',
  'armLId',
  'armRId',
  'legLId',
  'legRId',
  'torsoId',
  'hairId',
  'maskId',
  'neckId',
  'chestId',
  'waistId',
  'handId',
  'shoesId',
  'heldLId',
  'heldRId',
  'faceId',
  'pantsId',
  'shirtId',
  'makeupId',
  'characterId',
  'walkId'
] as const

const ID_RE = /^[A-Za-z0-9_\-]{1,64}$/

const isEquipped = (v: unknown): v is string =>
  typeof v === 'string' && v !== '' && v !== '-1' && v !== 'undefined' && ID_RE.test(v)

/** Keep only allowlisted, equipped, well-formed ids. Returns a JSON string. */
export const sanitizeEquipped = (input: unknown): string => {
  if (!input || typeof input !== 'object') return '{}'
  const src = input as Record<string, unknown>
  const out: Record<string, string> = {}
  for (const field of EQUIPPED_FIELDS) {
    const v = src[field]
    if (isEquipped(v)) out[field] = v
  }
  return JSON.stringify(out)
}

export type ProportionsJson = string

const PROPORTION_RANGES: Record<string, [number, number]> = {
  height: [0.5, 1.6],
  shoulderWidth: [0.5, 1.5],
  armLength: [0.05, 3],
  legOffsetX: [-0.7, 5],
  torsoScaleX: [0.3, 2],
  neckHeight: [0.94, 1.2],
  headScale: [0.3, 2.6]
}

/** Clamp proportions to Boxity's ranges; only non-default values are kept. */
export const sanitizeProportions = (input: unknown): ProportionsJson => {
  if (!input || typeof input !== 'object') return '{}'
  const src = input as Record<string, unknown>
  const out: Record<string, number> = {}
  for (const [k, [lo, hi]] of Object.entries(PROPORTION_RANGES)) {
    const v = src[k]
    if (typeof v !== 'number' || !Number.isFinite(v)) continue
    const c = Math.min(hi, Math.max(lo, v))
    if (c !== 1) out[k] = Math.round(c * 1000) / 1000
  }
  return JSON.stringify(out)
}
