#!/usr/bin/env node
/**
 * Load test: a full BedWars match (Doubles: 8 bot players in 4 teams; --mode fours: 16), then the client's
 * fps as one of them.
 *
 *   npm run build                      (once: the test runs server/build)
 *   npm run loadtest                   (from the project root)
 *   npm --prefix client run loadtest -- --mode doubles --bots 8 --seconds 60 --fps-seconds 20 --no-browser --out report.json --profile
 *   (--mode solo | doubles | threes | fours | solo8 | doubles8: the match type, server/src/sim/modes.ts (the last
 *   two on the eight-island map: doubles8, 16 players in 8 teams); --bots: its seats at most)
 *   (--profile also saves a CPU profile of each browser run next to the report, for Chrome DevTools)
 *
 * Everything runs on this machine and is removed afterwards:
 * - the game server from server/build on a free port, saving into a temp folder, with STATS_KEY set
 *   so GET /api/stats answers (CPU, memory, event loop delay, tick times), and every generator 10x
 *   faster (BW_GEN_RATE) so the bots have the money to use the whole shop
 * - bots (guests): bot 0 opens a match, the others join it by its room id. Once it starts, each walks
 *   round its team's generator (picking up iron and gold), and every second buys wool and puts a block
 *   down and breaks it (the round trip is timed), lights TNT beside its island, swings at an enemy, now
 *   and then throws a pop-up tower, and asks for team upgrades and blast orbs (mostly refused: upgrades
 *   cost diamonds from islands the bots never reach, and their iron goes on wool; refusals are load too)
 * - client fps (needs Chrome or Edge): one bot leaves, the Vite dev server and headless Chrome join the
 *   running match by its id (?roomId=: a late joiner watches from above the middle, the whole map and
 *   the bots in view), turning around slowly. Desktop (HIGH) and phone (LOW, CPU 4x slower). Where
 *   headless Chrome is not held to 60 Hz, fps shows how fast it could go; where it is (a real GPU), one
 *   late frame in the run already reads 59.9.
 */
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { cpus, tmpdir, totalmem } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Client } from '@colyseus/sdk'
import { findChrome, launch } from './cdp.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const CLIENT_DIR = resolve(HERE, '..')
const SERVER_DIR = resolve(HERE, '../../server')

// ------------------------------------------------------------ options and budgets
const argv = process.argv.slice(2)
const opt = (name, fallback) => {
  const i = argv.indexOf(`--${name}`)
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback
}
const { MODES } = await import(pathToFileURL(join(SERVER_DIR, 'build', 'sim', 'modes.js')).href)
const MODE = MODES.find(m => m.id === opt('mode', 'doubles')) ?? MODES[1]
const BOTS = Math.max(2, Math.min(MODE.seats, Number(opt('bots', MODE.seats))))
const SECONDS = Math.max(10, Number(opt('seconds', 60)))
const FPS_SECONDS = Math.max(5, Number(opt('fps-seconds', 20)))
const BROWSER = !argv.includes('--no-browser')
const PROFILE = argv.includes('--profile')
const OUT = opt('out', join(tmpdir(), `minecraft-loadtest-${new Date().toISOString().replace(/[:.]/g, '-')}.json`))

/** pass / fail lines of the report (the server ticks 10 times a second: 100 ms per tick) */
const BUDGET = {
  tickAvgMs: 10,
  tickMaxMs: 100,
  cpuPercent: 70,
  loopP99Ms: 50,
  rssMB: 512,
  rttP95Ms: 100,
  desktopFps: 60,
  phoneFps: 60,
  /** "60 (min 45)": 95 % of frames at least this fast */
  desktopMinFps: 45,
  phoneMinFps: 45,
  desktopCalls: 150,
  phoneCalls: 80,
  desktopTris: 300_000,
  phoneTris: 100_000
}

const sleep = ms => new Promise(r => setTimeout(r, ms))
const pct = (arr, p) => {
  if (!arr.length) return 0
  const s = [...arr].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.floor(s.length * p))]
}
const avg = arr => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0)
const r1 = v => Math.round(v * 10) / 10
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
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    try {
      if ((await fetch(url)).ok) return
    } catch {
      /* not up yet */
    }
    await sleep(250)
  }
  throw new Error(`${url} did not answer`)
}
const stop = proc =>
  new Promise(r => {
    if (!proc || proc.exitCode !== null) return r()
    proc.once('exit', r)
    proc.kill()
    setTimeout(r, 3000)
  })

const cleanup = []
const shutdown = async () => {
  for (const f of cleanup.reverse()) {
    try {
      await f()
    } catch {
      /* best effort */
    }
  }
  cleanup.length = 0
}
process.on('SIGINT', async () => {
  console.log('\nstopping...')
  await shutdown()
  process.exit(130)
})

const log = (...a) => console.log('[loadtest]', ...a)

// ------------------------------------------------------------ 1. the server
const serverEntry = join(SERVER_DIR, 'build', 'index.js')
if (!existsSync(serverEntry)) {
  console.error('server/build is missing: run `npm run build` first')
  process.exit(1)
}
const BW = await import(pathToFileURL(join(SERVER_DIR, 'build', 'sim', 'bedwars.js')).href)
const { BLOCK_DATA } = await import(pathToFileURL(join(SERVER_DIR, 'build', 'sim', 'content', 'index.js')).href)
const blockId = name => BLOCK_DATA.find(b => b?.name === name).id

const PORT = await freePort()
const DATA = mkdtempSync(join(tmpdir(), 'minecraft-loadtest-'))
cleanup.push(() => rmSync(DATA, { recursive: true, force: true }))
const STATS_KEY = randomUUID()
const server = spawn(process.execPath, [serverEntry], {
  cwd: SERVER_DIR,
  env: {
    ...process.env,
    PORT: String(PORT),
    DATA_DIR: DATA,
    MONGODB_URI: '',
    STATS_KEY,
    WORLD_EMPTY_CLOSE_SECONDS: '5',
    BW_GEN_RATE: '10'
  },
  stdio: ['ignore', 'pipe', 'pipe']
})
let serverLog = ''
server.stdout.on('data', d => (serverLog += d))
server.stderr.on('data', d => (serverLog += d))
cleanup.push(() => stop(server))
await waitHttp(`http://127.0.0.1:${PORT}/health`, 30_000)
log(`server on :${PORT} (temp data ${DATA})`)

const stats = []
const takeStats = async () => {
  try {
    const s = await (await fetch(`http://127.0.0.1:${PORT}/api/stats`, { headers: { 'x-stats-key': STATS_KEY } })).json()
    const room = s.rooms.find(r => r.worldId === worldId)
    stats.push({ at: Date.now(), phase, ...s, room })
  } catch (e) {
    log('stats failed:', e.message)
  }
}

// ------------------------------------------------------------ 2. bots
const bots = []
let worldId = ''
let roomId = ''
let phase = 'join'
const shopIndex = name => BW.SHOP.findIndex(e => e.name === name)
const SHOP_AT = { wool: shopIndex('Wool'), orb: shopIndex('Fireball'), tnt: shopIndex('TNT'), tower: shopIndex('Pop-up Tower') }
const UPS = ['sharp', 'armor', 'haste', 'forge', 'heal', 'trap']

const joinBot = async i => {
  const client = new Client(`ws://127.0.0.1:${PORT}`)
  const t0 = performance.now()
  const options = { guestName: `Bot${i}` }
  const room = roomId ? await client.joinById(roomId, options) : await client.create(MODE.room, options)
  const bot = { i, room, welcome: null, recv: 0, sent: 0, patches: 0, rtts: [], pending: null, closed: 0, joinMs: 0, team: 0, inv: null, started: false, dead: false, seq: 100, did: { bought: 0, ups: 0, orbs: 0, tnt: 0, towers: 0, blocks: 0 } }
  room.onMessage('*', (type, m) => {
    if (type === 'welcome') bot.welcome = m
    else if (type === 'inv_state') bot.inv = m.inv
    else if (type === 'block') {
      const p = bot.pending
      if (p && p.x === m.x && p.y === m.y && p.z === m.z) {
        bot.rtts.push(performance.now() - p.at)
        bot.pending = null
      }
    } else if (type === 'bw') {
      if (m.k === 'state') bot.team = m.team
      else if (m.k === 'start' || m.k === 'respawn') {
        bot.started = true
        bot.dead = false
      } else if (m.k === 'dead') bot.dead = true
      else if (m.k === 'buy' && m.ok) {
        if (/^Bought (Sharp|Armour|Fast|Island|Healing|Alarm)/.test(m.msg)) bot.did.ups++
        else bot.did.bought++
      }
    }
  })
  room.onStateChange(() => bot.patches++)
  room.onLeave(code => (bot.closed = code))
  // bytes both ways, from the raw socket
  const ws = room.connection?.transport?.ws
  if (ws) {
    ws.addEventListener('message', e => (bot.recv += e.data?.byteLength ?? e.data?.length ?? 0))
    const send = ws.send.bind(ws)
    ws.send = d => {
      bot.sent += d?.byteLength ?? d?.length ?? 0
      return send(d)
    }
  }
  room.send('hello', {})
  for (let k = 0; k < 200 && !bot.welcome; k++) await sleep(25)
  bot.joinMs = performance.now() - t0
  return bot
}

log(`joining ${BOTS} bots (${MODE.name})...`)
const creator = await joinBot(0)
roomId = creator.room.roomId
worldId = creator.welcome?.world ?? `BW-${roomId}`
bots.push(creator)
const joinErrors = []
for (let i = 1; i < BOTS; i++) {
  try {
    bots.push(await joinBot(i))
  } catch (e) {
    joinErrors.push(`bot${i}: ${e.message}`)
  }
}
log(`${bots.length}/${BOTS} bots in ${worldId}${joinErrors.length ? ` (refused: ${joinErrors.join('; ')})` : ''}`)
// the match starts by itself once enough are in (a short countdown)
for (const t0 = Date.now(); !bots.every(b => b.started) && Date.now() - t0 < 30_000; ) await sleep(200)
const startedCount = bots.filter(b => b.started).length
log(`match started for ${startedCount}/${bots.length}`)

const slotOf = (b, id) => (b.inv?.slots ?? []).findIndex(x => x?.id === id)
const use = (b, id) => {
  const k = slotOf(b, id)
  if (k >= 0) b.room.send('inv', { seq: ++b.seq, op: { op: 'select', i: k } })
  return k >= 0
}
let tick = 0
const stepBots = () => {
  tick++
  for (const b of bots) {
    if (b.closed || !b.started || b.dead) continue
    const t = BW.teamAt(b.team, MODE.teams)
    if (!t) continue
    // round the generator (within pickup reach, and the shop's), 10 moves a second as a client sends
    const g = BW.teamGen(t)
    const a = (tick / 6 + b.i) % (Math.PI * 2)
    const x = g.x + Math.cos(a) * 0.8
    const z = g.z + Math.sin(a) * 0.8
    b.room.send('move', { x, y: g.y + 1.62, z, ry: a })
    if (tick % 10 !== b.i % 10) continue
    // once a second: a wool block put down beside the generator and broken again (the round trip is timed)
    const wool = `${t.dye}_wool`
    const cx = Math.floor(x) + t.rx * 3
    const cz = Math.floor(z) + t.rz * 3
    b.room.send('bw_buy', { i: SHOP_AT.wool })
    if (use(b, wool)) {
      b.pending = { x: cx, y: BW.BW_Y + 1, z: cz, at: performance.now() }
      b.room.send('place', { seq: ++b.seq, x: cx, y: BW.BW_Y + 1, z: cz, id: blockId(wool) })
      b.room.send('break', { seq: ++b.seq, x: cx, y: BW.BW_Y + 1, z: cz })
      b.did.blocks++
    }
    b.room.send('bw_up', { u: UPS[(tick + b.i) % UPS.length] })
    // a blast orb at the middle
    b.room.send('bw_buy', { i: SHOP_AT.orb })
    if (use(b, 'blast_orb')) {
      const l = Math.hypot(g.x, g.z)
      b.room.send('throw', { seq: ++b.seq, dx: -g.x / l, dy: 0.05, dz: -g.z / l })
      b.did.orbs++
    }
    // TNT a few blocks off (it blows up the wool and the towers round it)
    b.room.send('bw_buy', { i: SHOP_AT.tnt })
    if (use(b, 'tnt')) {
      b.room.send('place', { seq: ++b.seq, x: cx - t.fx * 2, y: BW.BW_Y + 1, z: cz - t.fz * 2, id: blockId('tnt') })
      b.did.tnt++
    }
    // now and then a pop-up tower towards the middle
    if (tick % 30 === b.i % 30) {
      b.room.send('bw_buy', { i: SHOP_AT.tower })
      if (use(b, 'popup_tower')) {
        b.room.send('throw', { seq: ++b.seq, dx: t.fx, dy: 0, dz: t.fz })
        b.did.towers++
      }
    }
    b.room.send('inv', { seq: ++b.seq, op: { op: 'select', i: 0 } })
    const enemy = bots.find(o => o !== b && !o.closed && o.team !== b.team && o.started)
    if (enemy) b.room.send('attack_player', { seq: ++b.seq, target: enemy.room.sessionId, crit: false })
  }
}

const resetCounters = () => {
  for (const b of bots) {
    b.recv = 0
    b.sent = 0
    b.patches = 0
    b.rtts = []
  }
}
const botSummary = seconds => {
  const live = bots.filter(b => !b.closed)
  const rtts = live.flatMap(b => b.rtts)
  return {
    players: live.length,
    downloadKBs: { avg: r1(avg(live.map(b => b.recv / 1024 / seconds))), max: r1(Math.max(0, ...live.map(b => b.recv / 1024 / seconds))) },
    uploadKBs: r1(avg(live.map(b => b.sent / 1024 / seconds))),
    patchesPerSecond: r1(avg(live.map(b => b.patches / seconds))),
    blockRoundTripMs: { samples: rtts.length, p50: r1(pct(rtts, 0.5)), p95: r1(pct(rtts, 0.95)), max: r1(Math.max(0, ...rtts)) }
  }
}
const serverSummary = which => {
  const s = stats.filter(x => x.phase === which && x.room)
  const ticks = s.map(x => x.room.tick)
  return {
    samples: s.length,
    tickMs: { avg: Math.round(avg(ticks.map(t => t.avg)) * 100) / 100, p95: r1(Math.max(0, ...ticks.map(t => t.p95))), max: r1(Math.max(0, ...ticks.map(t => t.max))) },
    cpuPercent: { avg: r1(avg(s.map(x => x.cpuPercent))), max: r1(Math.max(0, ...s.map(x => x.cpuPercent))) },
    eventLoopMs: { p99: r1(Math.max(0, ...s.map(x => x.eventLoopDelayMs?.p99 ?? 0))), max: r1(Math.max(0, ...s.map(x => x.eventLoopDelayMs?.max ?? 0))) },
    rssMB: r1(Math.max(0, ...s.map(x => x.rssMB))),
    heapMB: r1(Math.max(0, ...s.map(x => x.heapUsedMB))),
    world: s.length ? { items: s[s.length - 1].room.items, chunks: s[s.length - 1].room.chunks, edits: s[s.length - 1].room.edits } : null
  }
}

// ------------------------------------------------------------ 3. bots play; the server is measured
const botTimer = setInterval(stepBots, 100)
cleanup.push(() => clearInterval(botTimer))
await sleep(3000) // everyone in and moving
await takeStats() // starts the measuring window
phase = 'bots'
resetCounters()
log(`measuring the server for ${SECONDS} s...`)
const statTimer = setInterval(takeStats, 5000)
cleanup.push(() => clearInterval(statTimer))
await sleep(SECONDS * 1000)
await takeStats()
const report = {
  date: new Date().toISOString(),
  machine: { cpu: cpus()[0]?.model.trim(), cores: cpus().length, ramGB: Math.round(totalmem() / 1073741824), node: process.version, gpu: null },
  world: { worldId, roomId, botsJoined: bots.length, botsWanted: BOTS, started: startedCount, refused: joinErrors, joinMs: { p50: r1(pct(bots.map(b => b.joinMs), 0.5)), max: r1(Math.max(...bots.map(b => b.joinMs))) } },
  server: serverSummary('bots'),
  bots: botSummary(SECONDS),
  botActions: bots.reduce((n, b) => (Object.entries(b.did).forEach(([k, v]) => (n[k] = (n[k] ?? 0) + v)), n), {}),
  disconnects: bots.filter(b => b.closed).map(b => `bot${b.i}: ${b.closed}`),
  client: [],
  clientSkipped: ''
}

// ------------------------------------------------------------ 4. client fps as one of the players
const chrome = BROWSER ? findChrome() : null
if (!BROWSER) report.clientSkipped = 'skipped (--no-browser)'
else if (!chrome) report.clientSkipped = 'skipped: Chrome / Edge not found (set CHROME_PATH)'
else {
  const VITE = await freePort()
  const vite = spawn(process.execPath, [join(CLIENT_DIR, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(VITE), '--strictPort', '--host', '127.0.0.1'], { cwd: CLIENT_DIR, stdio: 'ignore' })
  cleanup.push(() => stop(vite))
  await waitHttp(`http://127.0.0.1:${VITE}/`, 60_000)
  // a seat for the browser: one bot leaves (the match goes on; the browser watches it as a late joiner)
  const leaving = [...bots].reverse().find(b => !b.closed && b.i > 0)
  if (leaving) {
    leaving.closed = 1000
    await leaving.room.leave()
    await sleep(500)
  }
  const devices = [
    // desktop at 2x pixels (a high-DPI laptop; HIGH caps the pixel ratio at 2)
    { name: 'desktop', preset: 'HIGH', width: 1280, height: 720, mobile: false, scale: 2 },
    { name: 'phone', preset: 'LOW', width: 412, height: 915, mobile: true }
  ]
  for (const d of devices) {
    phase = `client-${d.name}`
    log(`client fps: ${d.name} (${d.preset})...`)
    const page = await launch({ chrome, port: await freePort(), width: d.width, height: d.height })
    try {
      if (!d.mobile) await page.send('Emulation.setDeviceMetricsOverride', { width: d.width, height: d.height, deviceScaleFactor: d.scale ?? 1, mobile: false })
      if (d.mobile) {
        await page.send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Linux; Android 12; Pixel 5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36' })
        await page.send('Emulation.setDeviceMetricsOverride', { width: d.width, height: d.height, deviceScaleFactor: 2.6, mobile: true })
        await page.send('Emulation.setTouchEmulationEnabled', { enabled: true })
        await page.send('Emulation.setCPUThrottlingRate', { rate: 4 })
      }
      await page.goto(`http://127.0.0.1:${VITE}/?server=ws://127.0.0.1:${PORT}&roomId=${roomId}`)
      let ready = false
      for (let i = 0; i < 120 && !ready; i++) {
        await sleep(250)
        ready = await page.eval('!!window.__game').catch(() => false)
      }
      if (!ready) throw new Error('the game did not load')
      // the page joins the match by itself (?roomId=: the match's room, by its id)
      let joined = false
      for (let i = 0; i < 120 && !joined; i++) {
        await sleep(250)
        joined = await page.eval(`(() => { const G = window.__game; return G.ui.playing && G.network.room?.roomId === '${roomId}' })()`).catch(() => false)
      }
      if (!joined) throw new Error(`could not join the match (in room ${await page.eval('__game.network.room?.roomId ?? "none"').catch(() => '?')})`)
      await page.eval(`(() => { window.__game.quality.set('${d.preset}'); return 0 })()`)
      for (let i = 0; i < 120; i++) {
        await sleep(250)
        if (await page.eval('(() => { const G = __game, b = G.control.body; return G.terrain.isReady(b.x, b.z) })()')) break
      }
      // measure play, not loading: wait until the terrain stops meshing new chunks (some chunks never
      // get a mesh, so "meshed == requested" is not a usable signal); loading time is reported on its own
      const loadStart = Date.now()
      let last = -1
      let still = 0
      for (let i = 0; i < 120 && still < 4; i++) {
        const meshed = await page.eval('__game.terrain.stats().meshedChunks')
        still = meshed === last && meshed > 0 ? still + 1 : 0
        last = meshed
        await sleep(250)
      }
      const terrainSettledMs = Date.now() - loadStart
      await sleep(2000)
      await takeStats()
      if (PROFILE) {
        await page.send('Profiler.enable')
        await page.send('Profiler.setSamplingInterval', { interval: 500 })
        await page.send('Profiler.start')
      }
      const m = await page.eval(`(async () => {
        const G = window.__game
        const frames = [], calls = [], tris = [], texs = []
        let players = 0, last = performance.now()
        const t0 = last, ms = ${FPS_SECONDS * 1000}
        await new Promise(done => {
          const f = t => {
            frames.push(t - last)
            last = t
            calls.push(G.renderer.info.render.calls)
            tris.push(G.renderer.info.render.triangles)
            const info = G.renderer.info
            texs.push([info.memory.textures, info.memory.geometries, info.programs ? info.programs.length : 0])
            players = Math.max(players, G.network.remotePlayers.tracked.size)
            G.camera.rotation.y += (Math.PI * 2 * 16) / ms // one slow turn: every direction once
            if (t - t0 < ms) requestAnimationFrame(f)
            else done()
          }
          requestAnimationFrame(f)
        })
        frames.shift()
        texs.shift()
        const sorted = [...frames].sort((a, b) => a - b)
        const p = q => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))]
        const gl = G.renderer.getContext()
        const ext = gl.getExtension('WEBGL_debug_renderer_info')
        return {
          seconds: ms / 1000,
          fps: frames.length / (ms / 1000),
          onePercentLowFps: 1000 / p(0.99),
          frameMs: { p50: p(0.5), p95: p(0.95), p99: p(0.99), max: sorted[sorted.length - 1] },
          longFrames: frames.filter(x => x > 50).length,
          // when each long frame came (ms into the measurement): at the start or on a beat says more than a count
          longFrameAt: frames.reduce((out, x, k) => (x > 50 && out.push(Math.round(frames.slice(0, k).reduce((a, b) => a + b, 0))), out), []),
          // what was new on the GPU around each long frame: textures / geometries / shader programs
          // (a first-sight upload or compile shows as 1 or more)
          longFrameNew: frames.reduce((out, x, k) => {
            if (x <= 50) return out
            const a = texs[Math.max(k - 2, 0)], b = texs[Math.min(k + 1, texs.length - 1)]
            out.push(\`\${b[0] - a[0]} tex / \${b[1] - a[1]} geo / \${b[2] - a[2]} prog\`)
            return out
          }, []),
          drawCalls: { avg: calls.reduce((a, b) => a + b, 0) / calls.length, max: Math.max(...calls) },
          triangles: { avg: tris.reduce((a, b) => a + b, 0) / tris.length, max: Math.max(...tris) },
          playersDrawn: players,
          dpr: G.renderer.getPixelRatio(),
          presetAtEnd: G.quality.get().name,
          jsHeapMB: performance.memory ? performance.memory.usedJSHeapSize / 1048576 : null,
          gpu: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)
        }
      })()`)
      await takeStats()
      if (PROFILE) {
        const { profile } = await page.send('Profiler.stop')
        const file = OUT.replace(/\.json$/, '') + `-${d.name}.cpuprofile`
        writeFileSync(file, JSON.stringify(profile))
        // self time per function (samples x interval), the biggest first
        const self = new Map()
        const dt = profile.timeDeltas ?? []
        const byId = new Map(profile.nodes.map(n => [n.id, n]))
        profile.samples.forEach((id, k) => {
          const n = byId.get(id)
          const f = n.callFrame
          const name = `${f.functionName || '(anonymous)'} ${f.url ? f.url.split('/').pop().split('?')[0] + ':' + (f.lineNumber + 1) : ''}`.trim()
          self.set(name, (self.get(name) ?? 0) + (dt[k] ?? 0) / 1000)
        })
        m.profileTop = [...self].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([name, ms]) => `${Math.round(ms)} ms  ${name}`)
        m.profileFile = file
      }
      report.machine.gpu ??= m.gpu
      const roundValue = v => (typeof v === 'number' ? r1(v) : Array.isArray(v) ? v.map(roundValue) : v && typeof v === 'object' ? round(v) : v)
      const round = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, roundValue(v)]))
      report.client.push({ device: d.name, preset: d.preset, viewport: `${d.width}x${d.height}`, cpuSlowdown: d.mobile ? 4 : 1, terrainSettledMs, ...round(m), server: serverSummary(phase) })
      await page.eval('__game.ui.leaveRoom(); 0').catch(() => undefined)
      await sleep(1500)
    } catch (e) {
      report.client.push({ device: d.name, error: e.message })
    } finally {
      await page.close()
    }
  }
}

// ------------------------------------------------------------ 5. report
clearInterval(botTimer)
clearInterval(statTimer)
for (const b of bots) if (!b.closed) await b.room.leave().catch(() => undefined)
await sleep(500)
await shutdown()

const checks = []
const check = (name, value, ok, budget) => checks.push({ name, value, ok, budget })
const sv = report.server
check('players in the match', `${report.world.botsJoined}/${BOTS}`, report.world.botsJoined === BOTS, `${BOTS}`)
check('match started', `${report.world.started}/${report.world.botsJoined}`, report.world.started === report.world.botsJoined, 'all')
check('server tick avg', `${sv.tickMs.avg} ms`, sv.tickMs.avg <= BUDGET.tickAvgMs, `<= ${BUDGET.tickAvgMs} ms`)
check('server tick worst', `${sv.tickMs.max} ms (p95 ${sv.tickMs.p95})`, sv.tickMs.max < BUDGET.tickMaxMs, `< ${BUDGET.tickMaxMs} ms (one tick)`)
check('server CPU (1 core = 100 %)', `${sv.cpuPercent.avg} % avg, ${sv.cpuPercent.max} % peak`, sv.cpuPercent.max <= BUDGET.cpuPercent, `<= ${BUDGET.cpuPercent} %`)
check('event loop delay p99', `${sv.eventLoopMs.p99} ms (max ${sv.eventLoopMs.max})`, sv.eventLoopMs.p99 <= BUDGET.loopP99Ms, `<= ${BUDGET.loopP99Ms} ms`)
check('server memory', `${sv.rssMB} MB`, sv.rssMB <= BUDGET.rssMB, `<= ${BUDGET.rssMB} MB`)
check('block round trip p95', `${report.bots.blockRoundTripMs.p95} ms (p50 ${report.bots.blockRoundTripMs.p50})`, report.bots.blockRoundTripMs.samples > 0 && report.bots.blockRoundTripMs.p95 <= BUDGET.rttP95Ms, `<= ${BUDGET.rttP95Ms} ms`)
check('disconnects', `${report.disconnects.length}`, report.disconnects.length === 0, '0')
for (const c of report.client) {
  if (c.error) {
    check(`client ${c.device}`, c.error, false, 'runs')
    continue
  }
  const phone = c.device === 'phone'
  check(`client fps, ${c.device} ${c.preset}${phone ? ' (CPU 4x slower)' : ''}`, `${c.fps} avg, 1 % low ${c.onePercentLowFps}`, c.fps >= (phone ? BUDGET.phoneFps : BUDGET.desktopFps), `>= ${phone ? BUDGET.phoneFps : BUDGET.desktopFps}`)
  const minFps = phone ? BUDGET.phoneMinFps : BUDGET.desktopMinFps
  check(`95 % of frames, ${c.device}`, `${r1(1000 / c.frameMs.p95)} fps (p95 frame ${c.frameMs.p95} ms)`, c.frameMs.p95 <= 1000 / minFps, `>= ${minFps} fps`)
  check(`draw calls, ${c.device}`, `${c.drawCalls.max} max`, c.drawCalls.max <= (phone ? BUDGET.phoneCalls : BUDGET.desktopCalls), `<= ${phone ? BUDGET.phoneCalls : BUDGET.desktopCalls}`)
  check(`triangles, ${c.device}`, `${Math.round(c.triangles.max / 1000)}k max`, c.triangles.max <= (phone ? BUDGET.phoneTris : BUDGET.desktopTris), `<= ${(phone ? BUDGET.phoneTris : BUDGET.desktopTris) / 1000}k`)
}
report.checks = checks
writeFileSync(OUT, JSON.stringify(report, null, 2))

const pad = (s, n) => String(s).padEnd(n)
console.log(`\n== Load test: a BedWars match, ${report.world.botsJoined} players in ${worldId}, ${SECONDS} s ==`)
console.log(`machine: ${report.machine.cpu}, ${report.machine.cores} threads, ${report.machine.ramGB} GB, GPU ${report.machine.gpu ?? 'n/a'}, Node ${report.machine.node}`)
console.log(`bots: download ${report.bots.downloadKBs.avg} kB/s per player (max ${report.bots.downloadKBs.max}), upload ${report.bots.uploadKBs} kB/s, ${report.bots.patchesPerSecond} state patches/s, join ${report.world.joinMs.p50} ms (max ${report.world.joinMs.max})`)
console.log(`bot actions: ${Object.entries(report.botActions).map(([k, v]) => `${v} ${k}`).join(', ')}`)
if (sv.world) console.log(`world: ${sv.world.items} items, ${sv.world.chunks} chunks cached, ${sv.world.edits} edited blocks`)
for (const c of report.client) {
  if (c.profileTop) console.log(`CPU profile ${c.device} (self time, top):\n  ${c.profileTop.join('\n  ')}`)
  if (!c.error) console.log(`client ${c.device} (${c.viewport}, ${c.preset}${c.presetAtEnd !== c.preset ? ` -> ${c.presetAtEnd}` : ''}, dpr ${c.dpr}, terrain meshed ${r1(c.terrainSettledMs / 1000)} s after landing): frame ms p50 ${c.frameMs.p50} / p95 ${c.frameMs.p95} / p99 ${c.frameMs.p99}, ${c.longFrames} frames > 50 ms${c.longFrames ? ` (at ${c.longFrameAt.join(', ')} ms; new on the GPU there: ${c.longFrameNew.join(', ')})` : ''}, ${c.playersDrawn} other players drawn, triangles avg ${Math.round(c.triangles.avg / 1000)}k`)
}
if (report.clientSkipped) console.log(`client fps: ${report.clientSkipped}`)
console.log('')
for (const c of checks) console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${pad(c.name, 40)} ${pad(c.value, 34)} budget ${c.budget}`)
console.log(`\nreport: ${OUT}`)
if (/error/i.test(serverLog) && /Error:/.test(serverLog)) console.log('server log had errors:\n' + serverLog.split('\n').filter(l => /Error/.test(l)).slice(0, 5).join('\n'))
process.exit(checks.every(c => c.ok) ? 0 : 1)
