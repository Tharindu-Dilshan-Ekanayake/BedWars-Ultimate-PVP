#!/usr/bin/env node
/**
 * Performance test (Build Ground): the game's heaviest views, in a real room of the game server, in headless
 * Chrome on a desktop (HIGH, 2x pixels) and a phone (LOW, CPU 4x slower), against the budgets.
 *
 *   npm run build                (once: the test runs server/build)
 *   npm run perftest             (needs Chrome or Edge; CHROME_PATH chooses one)
 *   npm run perftest -- --only phone
 *
 * The page joins a room by itself, as the game does. Views: the lobby; the whole layout from above (the
 * lobby, the gate and the 160 x 160 ground); the whole ground built full (towers of mixed blocks, glass and
 * lamps: the faces a busy room shows) by day and at night (the lamps' halos); a 20 x 20 field of spark wire switched every
 * half second (a remesh every time). The builds are put into the browser's copy of the world only: the
 * test measures drawing, the server's side is the load test's. In each view the terrain settles, then the
 * camera turns slowly for 3 s while frames, draw calls and triangles are counted, with the main thread's
 * busy time per frame (Chrome's TaskDuration: script, style, GC, WebGL calls) and the longest task. Exits 1
 * when a budget breaks.
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { findChrome, launch } from './cdp.mjs'

const CLIENT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')
const SERVER_DIR = join(CLIENT_DIR, '..', 'server')
const SIM = '/@fs/' + join(SERVER_DIR, 'src', 'sim').replace(/\\/g, '/')
const BUDGET = { desktopFps: 60, phoneFps: 60, minFps: 45, desktopCalls: 150, phoneCalls: 80, desktopTris: 300_000, phoneTris: 100_000, workMs: 8, longTaskMs: 50 }
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null
const sleep = ms => new Promise(r => setTimeout(r, ms))
const log = m => console.log(`[perftest] ${m}`)
const freePort = () =>
  new Promise((res, rej) => {
    const s = net.createServer()
    s.on('error', rej)
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port
      s.close(() => res(p))
    })
  })
const waitHttp = async (url, ms) => {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(250)) {
    try {
      if ((await fetch(url)).ok) return
    } catch {
      /* not up yet */
    }
  }
  throw new Error(`${url} did not answer`)
}

const chrome = findChrome()
if (!chrome) {
  console.log('perftest: Chrome / Edge not found (set CHROME_PATH)')
  process.exit(2)
}
const serverEntry = join(SERVER_DIR, 'build', 'index.js')
if (!existsSync(serverEntry)) {
  console.log('perftest: server/build is missing: run `npm run build` first')
  process.exit(2)
}

// the game server (a temp folder for its saves) and the Vite dev server
const procs = []
const stopAll = () => {
  for (const p of procs)
    try {
      p.kill()
    } catch {
      /* gone */
    }
}
process.on('exit', stopAll)
process.on('SIGINT', () => process.exit(130))
const DATA = mkdtempSync(join(tmpdir(), 'minebuild-perftest-'))
process.on('exit', () => rmSync(DATA, { recursive: true, force: true }))
const PORT = await freePort()
procs.push(spawn(process.execPath, [serverEntry], { cwd: SERVER_DIR, env: { ...process.env, PORT: String(PORT), DATA_DIR: DATA, MONGODB_URI: '' }, stdio: 'ignore' }))
const VITE = await freePort()
procs.push(spawn(process.execPath, [join(CLIENT_DIR, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(VITE), '--strictPort', '--host', '127.0.0.1'], { cwd: CLIENT_DIR, stdio: 'ignore' }))
await waitHttp(`http://127.0.0.1:${PORT}/health`, 30_000)
await waitHttp(`http://127.0.0.1:${VITE}/`, 60_000)

const devices = [
  { name: 'desktop', preset: 'HIGH', width: 1280, height: 720, mobile: false },
  { name: 'phone', preset: 'LOW', width: 412, height: 915, mobile: true }
].filter(d => !only || d.name === only)

const rows = []
for (const d of devices) {
  log(`${d.name} (${d.preset})...`)
  const page = await launch({ chrome, port: await freePort(), width: d.width, height: d.height })
  try {
    if (d.mobile) {
      await page.send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Linux; Android 12; Pixel 5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36' })
      await page.send('Emulation.setDeviceMetricsOverride', { width: d.width, height: d.height, deviceScaleFactor: 2.6, mobile: true })
      await page.send('Emulation.setTouchEmulationEnabled', { enabled: true })
    } else await page.send('Emulation.setDeviceMetricsOverride', { width: d.width, height: d.height, deviceScaleFactor: 2, mobile: false })
    const url = `http://127.0.0.1:${VITE}/?server=ws://127.0.0.1:${PORT}`
    await page.goto(url)
    for (let i = 0; i < 240 && !(await page.eval('!!window.__game').catch(() => false)); i++) await sleep(250)
    await page.eval(`(() => { localStorage.clear(); return 0 })()`)
    await page.goto(url)
    for (let i = 0; i < 240 && !(await page.eval('!!window.__game').catch(() => false)); i++) await sleep(250)
    // the page joins a room by itself (Build Ground; walking in the lobby made on the page meanwhile: the
    // room's takes its place, world.local off)
    for (let i = 0; i < 160 && !(await page.eval('__game.ui.playing && !__game.world.local && __game.network.connected && __game.terrain.isReady(__game.control.body.x, __game.control.body.z)').catch(() => false)); i++) await sleep(250)
    if (!(await page.eval('__game.ui.playing && __game.network.connected'))) throw new Error('the page did not join a room')
    await page.eval(`(async () => {
      window.G = __game; G.quality.set('${d.preset}')
      const b = await import('${SIM}/blocks.ts'); window.B = b.B
      window.GR = await import('${SIM}/ground.ts')
      // no falling, no hunger in the way of the views (Build Ground is creative anyway)
      G.control.setFlying(true)
      return 0
    })()`)
    // the main thread's busy time (seconds, all tasks so far): read before and after each view
    await page.send('Performance.enable')
    const busy = async () => (await page.send('Performance.getMetrics')).metrics.find(x => x.name === 'TaskDuration').value
    // the phone's CPU is slowed only once the room is joined (as a phone plays it)
    if (d.mobile) await page.send('Emulation.setCPUThrottlingRate', { rate: 4 })
    // the terrain settles: no chunk newly meshed and no triangles added or taken away (remeshes done) for 1 s
    const settle = async () => {
      let last = ''
      let still = 0
      for (let i = 0; i < 240 && still < 4; i++) {
        const now = await page.eval('(() => { const s = G.terrain.stats(); return s.meshedChunks + "/" + s.triangles })()')
        still = now === last && !now.startsWith('0/') ? still + 1 : 0
        last = now
        await sleep(250)
      }
      await sleep(1000)
    }
    const measure = async name => {
      await settle()
      const busy0 = await busy()
      const m = await page.eval(`new Promise(res => {
        const frames = []; let calls = 0, tris = 0, last = performance.now(), drawn = G.renderer.info.render.frame; const t0 = last; const yaw0 = G.control.camera.rotation.y
        // tasks over 50 ms (the browser reports only those): the longest one in the view
        let longest = 0; const lt = new PerformanceObserver(l => { for (const e of l.getEntries()) longest = Math.max(longest, e.duration) }); lt.observe({ type: 'longtask' })
        const f = () => {
          // the time between frames the game drew (a phone with a fast screen draws every other refresh)
          const now = performance.now(); const fr = G.renderer.info.render.frame
          if (fr !== drawn) { drawn = fr; frames.push(now - last); last = now }
          const i = G.renderer.info.render; calls = Math.max(calls, i.calls); tris = Math.max(tris, i.triangles)
          G.control.camera.rotation.y = yaw0 + (now - t0) / 3000 * Math.PI
          if (now - t0 < 3000) requestAnimationFrame(f)
          else { lt.disconnect(); const s = frames.slice(2).sort((a, b) => a - b); res({ fps: Math.round(1000 / (s.reduce((a, b) => a + b, 0) / s.length)), p95: Math.round(1000 / s[Math.floor(s.length * 0.95)]), calls, tris, frames: frames.length, longest: Math.round(longest) }) }
        }
        requestAnimationFrame(f)
      })`)
      // main-thread busy time per frame drawn in the view (ms)
      m.work = Math.round((((await busy()) - busy0) * 1000) / Math.max(1, m.frames) * 10) / 10
      const fpsBudget = d.mobile ? BUDGET.phoneFps : BUDGET.desktopFps
      const callBudget = d.mobile ? BUDGET.phoneCalls : BUDGET.desktopCalls
      const triBudget = d.mobile ? BUDGET.phoneTris : BUDGET.desktopTris
      const ok = m.fps >= fpsBudget && m.p95 >= BUDGET.minFps && m.calls <= callBudget && m.tris <= triBudget && m.work <= BUDGET.workMs && m.longest <= BUDGET.longTaskMs
      rows.push({ device: `${d.name} ${d.preset}`, name, ...m, ok, budget: `fps >= ${fpsBudget} (95 % >= ${BUDGET.minFps}), calls <= ${callBudget}, tris <= ${triBudget / 1000}k, work <= ${BUDGET.workMs} ms, long task <= ${BUDGET.longTaskMs} ms` })
      const radius = await page.eval('G.terrain.radius')
      log(`  ${name}: ${m.fps} fps (95 %: ${m.p95}), ${m.calls} calls, ${Math.round(m.tris / 1000)}k tris, ${m.work} ms work a frame, longest task ${m.longest || '< 50'} ms, view ${radius} chunks ${ok ? '' : '<- over budget'}`)
    }
    const play = js => page.eval(`(() => { ${js}; return 0 })()`)
    // 1. the lobby (where the room starts)
    await play(`const s = GR.LOBBY_SPAWN; G.control.teleport(s.x, s.y + 1, s.z); G.control.camera.rotation.set(-0.1, 0, 0, 'YXZ')`)
    await measure('the lobby')
    // 2. the whole layout from above: the lobby, the gate and the ground beyond it
    await play(`G.control.teleport(0.5, GR.GROUND_Y + 40, 10.5); G.control.camera.rotation.set(-0.45, 0, 0, 'YXZ')`)
    await measure('the ground from above')
    // 3. the whole ground built full: towers of mixed blocks every other column (up to 20 high), glass
    // and lamps among them; the player just past the gate. Into the browser's world copy (only the chunks
    // it has: the ones in view; a part out of view would not be drawn either), once the land round the
    // gate is in
    await play(`const h = GR.GROUND_GATE; G.control.teleport(h.x, h.y + 6, h.z); G.control.camera.rotation.set(-0.15, 0, 0, 'YXZ')`)
    await settle()
    await play(`const blocks = [B.stone_bricks, B.oak_planks, B.glass, B.bricks, B.white_wool, B.oak_log, B.cobblestone, B.sandstone]
      const lamps = [B.lantern, B.torch]
      window.__built = 0
      const ox = GR.GROUND_X0, oz = GR.GROUND_Z0
      for (let x = 2; x < GR.GROUND_SIZE - 2; x += 2) for (let z = 2; z < GR.GROUND_SIZE - 2; z += 2) {
        const h = 3 + ((x * 7 + z * 13) % 18)
        for (let y = 0; y < h; y++) G.terrain.setBlock(ox + x, GR.GROUND_Y + 1 + y, oz + z, blocks[(x + y + z) % blocks.length])
        if ((x + z) % 8 === 0) G.terrain.setBlock(ox + x, GR.GROUND_Y + 1 + h, oz + z, lamps[(x + z) % 2])
        window.__built += h
      }`)
    log(`  (${await page.eval('window.__built')} blocks put on the ground, ${await page.eval('G.terrain.world.editCount')} of them in chunks the browser has)`)
    await sleep(3000)
    await measure('the ground built full (day)')
    // 4. the same at night: the lamps glow (MEDIUM / HIGH: their halos)
    await play(`G.eventKnobs.force({ timeOfDay: 'night' })`)
    await sleep(6000)
    await measure('the ground built full (night)')
    await play(`G.eventKnobs.force(null)`)
    await sleep(3000)
    // 5. a 20 x 20 field of spark wire on the ground, switched every half second (each switch remeshes
    // the chunks under it, as the server's block changes would)
    const f = await page.eval(`({ x: -10, z: GR.GROUND_Z1 - 60, y: GR.GROUND_Y + 1 })`)
    await play(`for (let x = -2; x <= 22; x++) for (let z = -2; z <= 22; z++) for (let y = 0; y < 24; y++) G.terrain.setBlock(${f.x} + x, ${f.y} + y, ${f.z} + z, 0)
      for (let x = 0; x < 20; x++) for (let z = 0; z < 20; z++) G.terrain.setBlock(${f.x} + x, ${f.y}, ${f.z} + z, (x + z) % 7 === 3 ? B.spark_lamp : B.spark_wire_0)
      G.control.teleport(${f.x} + 10.5, ${f.y} + 4, ${f.z} + 26.5); G.control.camera.rotation.set(-0.4, 0, 0, 'YXZ')
      let on = false
      window.__flip = setInterval(() => { on = !on; for (let x = 0; x < 20; x++) for (let z = 0; z < 20; z++) if ((x + z) % 7 !== 3) G.terrain.setBlock(${f.x} + x, ${f.y}, ${f.z} + z, B.spark_wire_0 + (on ? 15 : 0)) }, 500)`)
    await measure('a 400-wire field being switched')
    await play(`clearInterval(window.__flip)`)
    // 6. a city on the ground (the modern world, data/city.ts): 36 cars (12 blocks each) in a car park on
    // asphalt, and 144 city things (sofas, TVs, benches, signs, hoops...) beside it
    const c = await page.eval(`({ x: 20, z: GR.GROUND_Z1 - 110, y: GR.GROUND_Y + 1 })`)
    await page.eval(`(async () => {
      const S = await import('${SIM}/shapes.ts'), C = await import('${SIM}/content/index.ts')
      const id = (name, facing = 0) => C.BLOCK_DATA.find(b => b && b.name === name && (b.shape?.facing ?? 0) === facing && (b.model?.part ?? 0) === 0)?.id ?? C.BLOCK_DATA.find(b => b && b.name === name).id
      const T = G.terrain, x0 = ${c.x}, z0 = ${c.z}, y0 = ${c.y}
      for (let x = -2; x < 46; x++) for (let z = -2; z < 32; z++) { T.setBlock(x0 + x, y0 - 1, z0 + z, id('asphalt')); for (let y = 0; y < 22; y++) T.setBlock(x0 + x, y0 + y, z0 + z, 0) }
      const cars = ['red', 'blue', 'white', 'black', 'silver', 'green', 'taxi', 'police'], parts = []
      for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) {
        const first = id(cars[(i + j) % cars.length] + '_car', (i + j) % 4), x = x0 + i * 3 + 1, z = z0 + j * 5 + 2
        T.setBlock(x, y0, z, first); S.modelParts(first, x, y0, z, parts)
        for (let k = 0; k < parts.length; k += 4) T.setBlock(parts[k], parts[k + 1], parts[k + 2], parts[k + 3])
      }
      const things = ['bench', 'fire_hydrant', 'trash_bin', 'traffic_cone', 'grey_sofa', 'blue_sofa', 'television', 'computer', 'fridge', 'kitchen_counter', 'stove', 'toilet', 'swing', 'slide', 'fountain', 'football_goal', 'basketball_hoop', 'flower_box', 'traffic_light', 'stop_sign', 'air_conditioner', 'washing_machine', 'wardrobe', 'road_barrier']
      for (let i = 0; i < 12; i++) for (let j = 0; j < 12; j++) T.setBlock(x0 + 21 + i * 2, y0, z0 + j * 2, id(things[(i * 12 + j) % things.length], (i + j) % 4))
      G.control.teleport(x0 + 22, y0 + 12, z0 + 44); G.control.camera.rotation.set(-0.4, 0, 0, 'YXZ')
      return 0
    })()`)
    await sleep(3000)
    await measure('a city: 36 cars, 144 things')
  } finally {
    await page.close()
  }
}
stopAll()

console.log('\n== Performance test (Build Ground room; phone: LOW, CPU 4x slower) ==')
for (const r of rows) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.device.padEnd(13)} ${r.name.padEnd(34)} ${String(r.fps).padStart(4)} fps (95 %: ${String(r.p95).padStart(3)})  ${String(r.calls).padStart(4)} calls  ${String(Math.round(r.tris / 1000)).padStart(4)}k tris  ${String(r.work).padStart(4)} ms work  long ${r.longest ? String(r.longest).padStart(3) + ' ms' : ' none '}   [${r.budget}]`)
process.exit(rows.length && rows.every(r => r.ok) ? 0 : 1)
