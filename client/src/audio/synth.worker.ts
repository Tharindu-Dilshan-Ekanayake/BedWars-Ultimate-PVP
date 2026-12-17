/**
 * Sound synthesis off the main thread: the block sounds (sfx.ts) and the effects (effects.ts) are
 * plain sample math, so they are made here and their samples sent back (transferred, not copied).
 * On a slow phone one effect took longer than a frame; made in idle time on the main thread they
 * stalled play when the game started before they were all done.
 */
import { makeEffect, type EffectName } from './effects'
import { makeBreak, makeHit, makeStep, type StepKind } from './sfx'

/** a block placed or dug at (hit), breaking, a footstep: per kind of material; an effect */
export type SynthJob = { id: number } & (
  | { kind: 'hit'; material: StepKind; variant: number }
  | { kind: 'break'; material: StepKind; variant: number }
  | { kind: 'step'; material: StepKind; variant: number }
  | { kind: 'effect'; name: EffectName }
)
export type SynthRequest = { sampleRate: number; jobs: SynthJob[] }
/** rate: the samples' own (block sounds are made at a lower one than the context's) */
export type SynthResult = { id: number; samples: Float32Array<ArrayBuffer>; rate: number }

/** what the recipes use of an AudioContext: its rate and plain one-channel buffers (at any rate) */
const fakeContext = (sampleRate: number) =>
  ({
    sampleRate,
    createBuffer: (_channels: number, length: number, rate: number) => {
      const data = new Float32Array(length)
      return { getChannelData: () => data, sampleRate: rate }
    }
  }) as unknown as BaseAudioContext

self.onmessage = (e: MessageEvent<SynthRequest>) => {
  const ctx = fakeContext(e.data.sampleRate)
  for (const job of e.data.jobs) {
    const buf =
      job.kind === 'hit'
        ? makeHit(ctx, job.material, job.variant)
        : job.kind === 'break'
          ? makeBreak(ctx, job.material, job.variant)
          : job.kind === 'step'
            ? makeStep(ctx, job.material, job.variant)
            : makeEffect(ctx, job.name)
    const samples = buf.getChannelData(0)
    ;(self as unknown as Worker).postMessage({ id: job.id, samples, rate: buf.sampleRate } satisfies SynthResult, [samples.buffer])
  }
}
