#!/usr/bin/env node
/**
 * Performance test (BedWars): the game's heaviest views, in a real match room of the game server, in headless
 * Chrome on a desktop (HIGH, 2x pixels) and a phone (LOW, CPU 4x slower), against the budgets.
 *
 *   npm run build                (once: the test runs server/build)
 *   npm run perftest             (needs Chrome or Edge; CHROME_PATH chooses one)
 *   npm run perftest -- --only phone
 *
 * The page opens in the lobby by itself, as the game does: the lobby is measured (its island, the six
 * portals' veils and names), then the player walks into the Doubles portal and the page joins a match (the
 * portal's way in, end to end); alone, the match waits (no bots: BW_BOTS=0). Views: the lobby; the glass waiting room;
 * the whole map from above (four islands, the diamond islands, the middle) as made; a team's island looking
 * across; a late match (bridges to the middle and between islands, every bed under three layers of blocks,
 * pop-up towers, sky bases and scattered wool) from above by day and from an island at night; a 20 x 20
 * patch of wool changed every half second (a remesh every time, far more than 8 players do). Then the same on
 * the eight-island layout (Solo 8, Doubles 8: the world made new with it, as a room switching to it does): from
 * above as made, on an island, and a late match of eight teams from above. The builds are
 * put into the browser's copy of the world only: the test measures drawing, the server's side is the load
 * test's. In each view the terrain settles, then the camera turns slowly for 3 s while frames, draw calls and
 * triangles are counted, with the main thread's busy time per frame (Chrome's TaskDuration: script, style,
 * GC, WebGL calls) and the longest task. Exits 1 when a budget breaks.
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
procs.push(spawn(process.execPath, [serverEntry], { cwd: SERVER_DIR, env: { ...process.env, PORT: String(PORT), DATA_DIR: DATA, MONGODB_URI: '', BW_BOTS: '0' }, stdio: 'ignore' }))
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
    // the page goes into the lobby by itself
    const ready = what => `__game.ui.playing && __game.world.${what} && __game.network.connected && __game.terrain.isReady(__game.control.body.x, __game.control.body.z)`
    for (let i = 0; i < 160 && !(await page.eval(ready('lobby')).catch(() => false)); i++) await sleep(250)
    if (!(await page.eval('__game.ui.playing && __game.world.lobby && __game.network.connected'))) throw new Error('the page did not open in the lobby')
    await page.eval(`(async () => {
      window.G = __game; G.quality.set('${d.preset}')
      window.LB = await import('${SIM}/lobby.ts')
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
    // 0. the lobby from its plaza: the island, the six portals (veils, names, signs)
    await play(`const s = LB.LOBBY_SPAWN; G.control.teleport(s.x, s.y, s.z); G.control.camera.rotation.set(-0.1, 0, 0, 'YXZ')`)
    await measure('the lobby')
    // into the Doubles portal: the page leaves the lobby for a Doubles match (the mouse kept, no click)
    await play(`const p = LB.PORTALS[1]; G.control.teleport(p.cx + 0.5, LB.LOBBY_Y + 1, p.cz + 0.5)`)
    for (let i = 0; i < 160 && !(await page.eval(ready('bedwars')).catch(() => false)); i++) await sleep(250)
    if (!(await page.eval('__game.ui.playing && __game.world.bedwars && __game.network.connected && __game.network.room.name === "bedwars"'))) throw new Error('walking into the Doubles portal did not join a Doubles match')
    log('  (walked into the Doubles portal: in a Doubles match)')
    await page.eval(`(async () => {
      const b = await import('${SIM}/blocks.ts'); window.B = b.B
      const C = await import('${SIM}/content/index.ts')
      window.ID = name => C.BLOCK_DATA.find(x => x && x.name === name).id
      window.BW = await import('${SIM}/bedwars.ts')
      // no falling into the void in the way of the views
      G.control.voidKillY = null
      G.control.setFlying(true)
      // the generators' labels as in a match (ui/bedwars: one atlas, one draw call)
      const L = G.world.bwLabels()
      window.__labels = L
      BW.bwDiamondGens(4).forEach((g, i) => L.set(i, 'Diamond II · 12s', '#5ee8e8', g.x, g.y + 2.4, g.z))
      BW.JADE_GENS.forEach((g, i) => L.set(4 + i, 'Jade I · 30s', '#4cd964', g.x, g.y + 2.4, g.z))
      return 0
    })()`)
    // 1. the glass waiting room (where every match starts)
    await play(`const s = BW.WAIT_SPOT; G.control.teleport(s.x, s.y, s.z); G.control.camera.rotation.set(-0.2, 0, 0, 'YXZ')`)
    await measure('the waiting room')
    // 2. the whole map from above, as made
    await play(`G.control.teleport(0.5, BW.BW_Y + 45, 56.5); G.control.camera.rotation.set(-0.6, 0, 0, 'YXZ')`)
    await measure('the whole map from above')
    // 3. a team's island, looking across to the middle
    await play(`const t = BW.bwTeams(4)[0], s = BW.teamSpawn(t); G.control.teleport(s.x, s.y + 2, s.z); G.control.camera.rotation.set(-0.1, BW.teamYaw(t), 0, 'YXZ')`)
    await measure('on an island')
    // 4. a late match: what 8 players build in a long game, into the browser's world copy (only where the map
    // has no block: the islands stay as made); on the eight-island layout, what 16 players build (lateMatch(8))
    const lateMatch = L => `const T = G.terrain, Y = BW.BW_Y, air = (x, y, z) => T.getBlock(x, y, z) === 0, TEAMS = BW.bwTeams(${L}), DG = BW.bwDiamondGens(${L})
      window.__built = 0
      const put = (x, y, z, id) => { if (BW.bwMayPlace(x, y, z, ${L}) && air(x, y, z)) { T.setBlock(x, y, z, id); window.__built++ } }
      const wool = TEAMS.map(t => ID(t.dye + '_wool')), glass = TEAMS.map(t => ID(t.dye + '_stained_glass')), clay = TEAMS.map(t => ID(t.dye + '_terracotta'))
      // a 2-wide bridge from (x0, z0) to (x1, z1) at the map's floor
      const bridge = (x0, z0, x1, z1, id) => { const n = Math.ceil(Math.hypot(x1 - x0, z1 - z0)); for (let i = 0; i <= n; i++) { const x = Math.round(x0 + (x1 - x0) * i / n), z = Math.round(z0 + (z1 - z0) * i / n); put(x, Y, z, id); put(x + 1, Y, z, id); put(x, Y, z + 1, id) } }
      TEAMS.forEach((t, k) => {
        // to the middle, and to the two diamond islands beside it
        bridge(t.cx, t.cz, 0, 0, wool[k])
        for (const g of DG) if (Math.hypot(g.x - t.cx, g.z - t.cz) < 45) bridge(t.cx, t.cz, Math.floor(g.x), Math.floor(g.z), wool[k])
        // the bed under three layers: wool, planks or clay, then glass or obsidian
        const bed = BW.teamBed(t), cells = [bed.foot, bed.head], layers = [wool[k], wool[k], k % 2 ? B.oak_planks : clay[k], k % 2 ? glass[k] : B.obsidian, B.obsidian]
        for (let dx = -4; dx <= 4; dx++) for (let dz = -4; dz <= 4; dz++) {
          const x = bed.foot.x + dx, z = bed.foot.z + dz, d = Math.min(...cells.map(c => Math.abs(c.x - x) + Math.abs(c.z - z)))
          if (d > 3) continue
          for (let y = bed.y; y <= bed.y + 3 - d; y++) { const level = d + (y - bed.y); if (level > 0) put(x, y, z, layers[Math.min(layers.length - 1, level - 1)]) }
        }
        // two pop-up towers on its bridge to the middle
        for (const f of [0.35, 0.65]) {
          const ox = Math.round(t.cx * (1 - f)), oz = Math.round(t.cz * (1 - f))
          for (const c of BW.TOWER_CELLS) put(ox + c.dx, Y + 1 + c.dy, oz + c.dz, c.ladder ? B.ladder_n : wool[k])
        }
        // a sky base: a sandstone pillar up to a planks floor by the middle
        const sx = Math.round(t.cx * 0.3 + t.rx * 8), sz = Math.round(t.cz * 0.3 + t.rz * 8)
        for (let y = Y + 1; y < Y + 18; y++) put(sx, y, sz, B.sandstone)
        for (let dx = -3; dx <= 3; dx++) for (let dz = -3; dz <= 3; dz++) put(sx + dx, Y + 18, sz + dz, B.oak_planks)
      })
      // the diamond islands joined in a ring
      const D = DG.map(g => [Math.floor(g.x), Math.floor(g.z)])
      bridge(D[0][0], D[0][1], D[1][0], D[1][1], wool[0]); bridge(D[1][0], D[1][1], D[3][0], D[3][1], wool[1]); bridge(D[3][0], D[3][1], D[2][0], D[2][1], wool[2]); bridge(D[2][0], D[2][1], D[0][0], D[0][1], wool[3])
      // scattered wool round the middle (fights: blocks put to climb, to block, to cross)
      for (let i = 0; i < 600; i++) { const a = i * 2.39996, r = 4 + (i % 37); put(Math.round(Math.cos(a) * r), Y + 1 + (i % 5), Math.round(Math.sin(a) * r), wool[i % TEAMS.length]) }`
    await play(lateMatch(4))
    log(`  (${await page.eval('window.__built')} blocks put on the map)`)
    await sleep(3000)
    await play(`G.control.teleport(0.5, BW.BW_Y + 45, 56.5); G.control.camera.rotation.set(-0.6, 0, 0, 'YXZ')`)
    await measure('a late match from above (day)')
    // 5. the same from an island at night (a forced night: the sky and the lights)
    await play(`G.eventKnobs.force({ timeOfDay: 'night' }); const t = BW.bwTeams(4)[1], s = BW.teamSpawn(t); G.control.teleport(s.x, s.y + 3, s.z); G.control.camera.rotation.set(-0.15, BW.teamYaw(t), 0, 'YXZ')`)
    await sleep(6000)
    await measure('a late match on an island (night)')
    await play(`G.eventKnobs.force(null)`)
    await sleep(3000)
    // 6. a 20 x 20 patch of wool over the void by the middle, all of it changed every half second (each change
    // remeshes the chunks under it, as the server's block changes would)
    const f = await page.eval(`({ x: 10, z: 8, y: BW.BW_Y + 4 })`)
    await play(`const W = BW.bwTeams(4).map(t => ID(t.dye + '_wool'))
      G.control.teleport(${f.x} + 10.5, ${f.y} + 5, ${f.z} + 30.5); G.control.camera.rotation.set(-0.35, 0, 0, 'YXZ')
      let k = 0
      window.__flip = setInterval(() => { k++; for (let x = 0; x < 20; x++) for (let z = 0; z < 20; z++) G.terrain.setBlock(${f.x} + x, ${f.y}, ${f.z} + z, (x + z + k) % 5 === 0 ? 0 : W[(x + k) % 4]) }, 500)`)
    await measure('400 wool blocks changed every 0.5 s')
    await play(`clearInterval(window.__flip)`)
    // 7. the eight-island layout (Solo 8, Doubles 8): the world made new with it here, as when the room's
    // type changes to one of them; its generators' labels where its diamond islands are
    await play(`G.terrain.newWorld(G.terrain.seed, [], true, G.terrain.genVersion, G.terrain.genMap, 8)
      BW.bwDiamondGens(8).forEach((g, i) => window.__labels.set(i, 'Diamond II · 12s', '#5ee8e8', g.x, g.y + 2.4, g.z))
      G.control.teleport(0.5, BW.BW_Y + 45, 60.5); G.control.camera.rotation.set(-0.6, 0, 0, 'YXZ')`)
    await sleep(4000)
    await measure('eight islands from above')
    await play(`const t = BW.bwTeams(8)[4], s = BW.teamSpawn(t); G.control.teleport(s.x, s.y + 2, s.z); G.control.camera.rotation.set(-0.1, BW.teamYaw(t), 0, 'YXZ')`)
    await measure('eight islands: on an island')
    await play(lateMatch(8))
    log(`  (${await page.eval('window.__built')} blocks put on the eight-island map)`)
    await sleep(3000)
    await play(`G.control.teleport(0.5, BW.BW_Y + 45, 60.5); G.control.camera.rotation.set(-0.6, 0, 0, 'YXZ')`)
    await measure('eight islands: a late match (day)')
  } finally {
    await page.close()
  }
}
stopAll()

console.log('\n== Performance test (the lobby, then a BedWars match; phone: LOW, CPU 4x slower) ==')
for (const r of rows) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.device.padEnd(13)} ${r.name.padEnd(34)} ${String(r.fps).padStart(4)} fps (95 %: ${String(r.p95).padStart(3)})  ${String(r.calls).padStart(4)} calls  ${String(Math.round(r.tris / 1000)).padStart(4)}k tris  ${String(r.work).padStart(4)} ms work  long ${r.longest ? String(r.longest).padStart(3) + ' ms' : ' none '}   [${r.budget}]`)
process.exit(rows.length && rows.every(r => r.ok) ? 0 : 1)
