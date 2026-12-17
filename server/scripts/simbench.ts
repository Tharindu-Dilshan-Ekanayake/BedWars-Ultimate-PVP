/**
 * Simulation benchmark (content phase 13): world ticks (20 a second, as the server runs them) in the
 * heaviest situations the game has, against the server budgets (average <= 10 ms, any one < 100 ms).
 * `npm run simbench`; exits 1 when a budget is broken.
 */
import Inventory from '../src/sim/inventory.ts'
import { GameSession } from '../src/sim/session.ts'
import { VoxelWorld } from '../src/sim/voxel.ts'
import { B, TOGGLE } from '../src/sim/blocks.ts'
import type { SimPlayer } from '../src/sim/mobs.ts'
import { GEN_VOID, generateChunk, villageInCell } from '../src/sim/worldgen.ts'
import { DRIFT_X0, DRIFT_Z0, DRIFT_TOP } from '../src/sim/drift.ts'

const DT = 0.05
type Row = { name: string; avg: number; p95: number; max: number; ok: boolean; note: string }
const rows: Row[] = []

const world = (seed: number, version = 4) => {
  const w = new VoxelWorld(seed, { generate: generateChunk, gen: { version } })
  const invs = new Map<string, Inventory>()
  const s = new GameSession(w as never, { onBlock() {}, onHurt() {}, onPickup() {}, onExplosion() {}, onArrow() {}, onFurnace() {} }, id => {
    let inv = invs.get(id)
    if (!inv) invs.set(id, (inv = new Inventory()))
    return inv
  })
  return { w, s }
}
const players = (n: number, x0: number, z0: number, w: VoxelWorld, spread = 40): SimPlayer[] =>
  Array.from({ length: n }, (_, i) => {
    const x = x0 + Math.cos(i * 2.4) * spread * (i / n)
    const z = z0 + Math.sin(i * 2.4) * spread * (i / n)
    return { id: `p${i}`, key: `k${i}`, x, y: w.topY(Math.floor(x), Math.floor(z)) + 2.62, z, dead: false }
  })
const measure = (name: string, s: GameSession, ps: SimPlayer[], seconds: number, each?: (tick: number) => void, note = () => '') => {
  // warm up (chunks generate on first touch)
  for (let t = 0; t < 3; t += DT) s.tick(DT, ps)
  const times: number[] = []
  let mostMobs = 0
  for (let i = 0; i * DT < seconds; i++) {
    each?.(i)
    const t0 = performance.now()
    s.tick(DT, ps)
    times.push(performance.now() - t0)
    mostMobs = Math.max(mostMobs, s.sim.mobs.size)
  }
  const sorted = [...times].sort((a, b) => a - b)
  const avg = times.reduce((a, b) => a + b, 0) / times.length
  const row = { name, avg, p95: sorted[Math.floor(sorted.length * 0.95)], max: sorted[sorted.length - 1], ok: avg <= 10 && sorted[sorted.length - 1] < 100, note: `up to ${mostMobs} creatures${note() ? ', ' + note() : ''}` }
  rows.push(row)
}
const put = (s: GameSession, x: number, y: number, z: number, id: number) => (s as unknown as { setBlock(x: number, y: number, z: number, id: number): void }).setBlock(x, y, z, id)

// 1. 25 players spread out, every creature cap full (day and night)
{
  const { w, s } = world(0.42)
  const ps = players(25, 0, 0, w, 120)
  s.time = 1200 * 2 + 700
  // the caps filled at once: 12 monsters and 16 animals near the players (spawning alone takes minutes)
  for (let k = 0; k < 28; k++) {
    const p = ps[k % ps.length]
    const x = Math.floor(p.x + ((k * 7) % 20) - 10)
    const z = Math.floor(p.z + ((k * 13) % 20) - 10)
    const type = k < 12 ? [0, 1, 2, 9][k % 4] : [3, 4, 5, 6][k % 4]
    s.sim.spawnMob(type as never, x + 0.5, w.topY(x, z) + 1, z + 0.5)
  }
  measure('25 players, creature caps full (night)', s, ps, 30)
}
// 2. a village under a raid (townsfolk moved in, waves coming)
{
  const { w, s } = world(0.42)
  let v = null
  for (let gx = -3; gx <= 3 && !v; gx++) for (let gz = -3; gz <= 3 && !v; gz++) v = villageInCell(0.42, gx, gz)
  const ps = players(4, v!.x, v!.z, w, 12)
  for (let t = 0; t < 3; t += DT) s.tick(DT, ps)
  s.sim.startRaid(v!.id, v!.x + 0.5, v!.z + 0.5, 5)
  measure('a village under a level V raid', s, ps, 40, undefined, () => `raid wave ${s.sim.raids[0] ? s.sim.raids[0].wave + 1 : 'over'}`)
}
// 3. the Void Wyrm's fight
{
  const { w, s } = world(0.42)
  const ps = players(6, DRIFT_X0, DRIFT_Z0 + 30, w, 10).map(p => ({ ...p, y: DRIFT_TOP + 2.62 }))
  measure('the Drift: the Void Wyrm and voidstalkers', s, ps, 30)
}
// 4. 40 carts running on a rail loop
{
  const { w, s } = world(0.42)
  const y = w.topY(300, 300) + 1
  for (let x = 280; x <= 320; x++) for (let z = 280; z <= 320; z++) {
    put(s, x, y - 1, z, B.stone)
    for (let dy = 0; dy < 3; dy++) put(s, x, y + dy, z, B.air)
  }
  const inv = new Inventory()
  const p = { id: 'r', x: 300.5, y: y + 1.62, z: 300.5, dead: false }
  const loop: [number, number][] = []
  for (let x = 282; x <= 318; x++) loop.push([x, 282], [x, 318])
  for (let z = 283; z <= 317; z++) loop.push([282, z], [318, z])
  for (const [x, z] of loop) {
    inv.slots[0] = { id: 'rail', count: 1 }
    inv.selected = 0
    s.placeBlock({ ...p, x: x + 0.5, z: z + 2.5 }, x, y, z, B.rail_0, inv)
  }
  for (let k = 0; k < 40; k++) {
    const [x, z] = loop[k * 3]
    inv.slots[0] = { id: 'minecart', count: 1 }
    s.placeCart({ ...p, x: x + 0.5, z: z + 1.5 }, x, y, z, inv)
  }
  for (const m of s.sim.mobs.values()) if (m.cart) m.cart.vx = m.cart.vz = 4
  measure('40 carts on a rail loop', s, [p], 20)
}
// 5. a 40 x 40 wire field switched every 2 s; 6. 200 torch clocks
{
  const { w, s } = world(0.42)
  const y = w.topY(-200, -200) + 1
  for (let x = -260; x <= -140; x++) for (let z = -260; z <= -140; z++) {
    put(s, x, y - 1, z, B.stone)
    for (let dy = 0; dy < 3; dy++) put(s, x, y + dy, z, B.air)
  }
  const LEVER = B.lever_0 + 8
  put(s, -201, y, -200, LEVER)
  for (let x = -200; x < -160; x++) for (let z = -200; z < -160; z++) put(s, x, y, z, B.spark_wire_0)
  const p = { id: 'c', x: -180.5, y: y + 1.62, z: -150.5, dead: false }
  let flips = 0
  measure('a 1600-wire field switched every 2 s', s, [p], 20, i => {
    if (i % 40 === 0) {
      put(s, -201, y, -200, s.world.getBlock(-201, y, -200) === LEVER ? TOGGLE[LEVER] : LEVER)
      flips++
    }
  }, () => `${flips} flips, far wire level ${s.world.getBlock(-186, y, -200) - B.spark_wire_0}`)
  for (let k = 0; k < 200; k++) {
    const x = -255 + (k % 20) * 5
    const z = -255 + Math.floor(k / 20) * 5
    put(s, x, y, z, B.stone)
    put(s, x + 1, y, z, B.wall_spark_torch_n + 3)
    put(s, x + 1, y, z + 1, B.spark_wire_0)
    put(s, x, y, z + 1, B.spark_wire_0)
  }
  measure('200 torch clocks', s, [p], 20)
}

// 7. One Block: 25 players, each on their own lived-in island (a 7 x 7 platform, its 12 animals kept),
// each breaking their block about 3 times a second (the server's break messages, timed too); every
// island reaches Underground in the run (25 waves at once), at night
{
  const { w, s } = world(0.42, GEN_VOID)
  const invs = new Map<string, Inventory>()
  const ps: SimPlayer[] = []
  for (let i = 0; i < 25; i++) {
    const { isle } = s.ensureIsland(`k${i}`)!
    for (let dx = -3; dx <= 3; dx++) for (let dz = -3; dz <= 3; dz++) if (dx || dz) put(s, isle.x + dx, isle.y, isle.z + dz, B.stone)
    for (let k = 0; k < 12; k++) s.sim.spawnMob([3, 4, 5, 6][k % 4] as never, isle.x - 2.5 + (k % 4) * 1.6, isle.y + 1, isle.z - 2.5 + Math.floor(k / 4) * 2.4).keep = true
    isle.stage = 1
    isle.inStage = 112
    ps.push({ id: `p${i}`, key: `k${i}`, x: isle.x + 0.5, y: isle.y + 2.62, z: isle.z + 0.5, dead: false })
    invs.set(`p${i}`, new Inventory())
  }
  s.time = 1200 * 2 + 700
  let breaks = 0
  let worst = 0
  measure('One Block: 25 islands, 3 breaks/s each, waves', s, ps, 20, i => {
    if (i % 7) return
    const t0 = performance.now()
    for (const p of ps) {
      const isle = s.oneBlock!.islands.get(p.key!)!
      s.breakBlock(p, isle.x, isle.y, isle.z, invs.get(p.id)!)
      breaks++
    }
    worst = Math.max(worst, performance.now() - t0)
  }, () => `${breaks} breaks, worst 25 in ${worst.toFixed(1)} ms, stage ${s.oneBlock!.islands.get('k0')!.stage}`)
  void w
}

const pad = (v: string, n: number) => v.padEnd(n)
console.log('\n== Simulation benchmark (20 ticks / s; budget: average <= 10 ms, any one tick < 100 ms) ==')
for (const r of rows) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${pad(r.name, 44)} avg ${r.avg.toFixed(2)} ms   p95 ${r.p95.toFixed(2)} ms   max ${r.max.toFixed(1)} ms   (${r.note})`)
process.exit(rows.every(r => r.ok) ? 0 : 1)
