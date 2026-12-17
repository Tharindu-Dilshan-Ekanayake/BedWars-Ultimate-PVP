/**
 * What the ground sounds like underfoot (footsteps): the kind of step (sfx.ts STEP_KINDS) for each
 * block. From its sound group, with what a group lumps together told apart by name: gravel and snow
 * break like sand, wool and carpets like leaves, metal blocks like stone. One small table, made the
 * first time it is asked for.
 */
import { BLOCK_DEFS, LIQUID } from '../../../server/src/sim/blocks.ts'
import { STEP_KINDS, type StepKind } from './sfx'

/**
 * One footstep every this many blocks walked: the classic games' rhythm at this game's pace (about 2.6
 * steps a second walking, 3.4 sprinting). The first of a walk comes STEP_FIRST in, as a foot comes down.
 */
export const STEP_EVERY = 2.08
export const STEP_FIRST = 0.35

const METAL = /copper|dark_metal|cauldron|anvil|iron_bars|iron_door|iron_trapdoor|^(iron|gold|bronze|tin|diamond|ruby)_block$/

const kindOf = (name: string, sound: string): StepKind => {
  if (name.includes('gravel')) return 'gravel'
  if (name.includes('snow')) return 'snow'
  if (/wool|carpet|banner|(^|_)bed$/.test(name)) return 'cloth'
  if (name.includes('moss') && sound === 'leaf') return 'grass'
  if (!name.endsWith('_ore') && METAL.test(name)) return 'metal'
  switch (sound) {
    case 'grass':
    case 'dirt':
    case 'sand':
    case 'wood':
    case 'leaf':
    case 'glass':
      return sound
    default:
      return 'stone'
  }
}

let table: Int8Array | null = null

/** the step kind (an index into STEP_KINDS) of a block; -1: none (air, water, lava) */
export const stepKindOf = (id: number) => {
  if (!table) {
    table = new Int8Array(BLOCK_DEFS.length).fill(-1)
    for (const d of BLOCK_DEFS) if (d && d.id > 0 && !LIQUID[d.id]) table[d.id] = STEP_KINDS.indexOf(kindOf(d.name, d.sound))
  }
  return id > 0 && id < table.length ? table[id] : -1
}
