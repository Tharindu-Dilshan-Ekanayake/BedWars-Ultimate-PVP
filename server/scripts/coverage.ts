/**
 * Content coverage report (content phase 13): every item can be had, every recipe can be made.
 * `npm run coverage`: exits 1 when something cannot be had or made (unused items are only listed).
 */
import { contentCoverage } from '../src/sim/coverage.ts'

const t0 = performance.now()
const c = contentCoverage()
console.log(`[coverage] ${c.obtainable} of ${c.total} items can be had (${c.worldBlocks} kinds of block seen in generated worlds), ${((performance.now() - t0) / 1000).toFixed(1)} s`)
if (c.unobtainable.length) console.log(`[coverage] cannot be had (${c.unobtainable.length}): ${c.unobtainable.join(' ')}`)
if (c.uncraftable.length) console.log(`[coverage] recipes that cannot be made (${c.uncraftable.length}): ${c.uncraftable.join(' ')}`)
if (c.unused.length) console.log(`[coverage] (for information) items nothing uses (${c.unused.length}): ${c.unused.join(' ')}`)
process.exit(c.unobtainable.length || c.uncraftable.length ? 1 : 0)
