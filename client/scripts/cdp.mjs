// Minimal Chrome DevTools Protocol driver for the load test (no dependencies): finds Chrome or
// Edge, starts it headless, evaluates code in the page. Headless Chrome uses the real GPU when
// the machine has one (WebGL through ANGLE); software rendering only as a fallback.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const CANDIDATES = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser'
]

/** path of Chrome / Edge, or null (set CHROME_PATH to choose one) */
export const findChrome = () => CANDIDATES.find(p => p && existsSync(p)) ?? null

export async function launch({ chrome, port, width = 1280, height = 720 }) {
  const profile = join(tmpdir(), `minecraft-loadtest-chrome-${port}`)
  mkdirSync(profile, { recursive: true })
  const proc = spawn(chrome, [
    '--headless=new',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    `--window-size=${width},${height}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--ignore-gpu-blocklist',
    '--enable-unsafe-swiftshader',
    '--autoplay-policy=no-user-gesture-required',
    'about:blank'
  ], { stdio: 'ignore' })
  let targets = []
  for (let i = 0; i < 75 && !targets.length; i++) {
    try {
      targets = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).filter(t => t.type === 'page')
    } catch {
      /* not up yet */
    }
    if (!targets.length) await new Promise(r => setTimeout(r, 200))
  }
  if (!targets.length) {
    proc.kill()
    throw new Error('Chrome did not start')
  }
  const ws = new WebSocket(targets[0].webSocketDebuggerUrl)
  await new Promise((res, rej) => {
    ws.onopen = res
    ws.onerror = rej
  })
  let id = 0
  const pending = new Map()
  ws.onmessage = ev => {
    const msg = JSON.parse(ev.data)
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)
      pending.delete(msg.id)
      msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result)
    }
  }
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const i = ++id
      pending.set(i, { resolve, reject })
      ws.send(JSON.stringify({ id: i, method, params }))
    })
  await send('Runtime.enable')
  await send('Page.enable')
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  return {
    send,
    async goto(url) {
      await send('Page.navigate', { url })
    },
    async eval(expression) {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
      return r.result.value
    },
    async close() {
      try {
        await send('Browser.close')
      } catch {
        /* already gone */
      }
      try {
        ws.close()
      } catch {
        /* closed */
      }
      proc.kill()
      await new Promise(r => setTimeout(r, 500))
      try {
        rmSync(profile, { recursive: true, force: true })
      } catch {
        /* Chrome may still hold a file for a moment */
      }
    }
  }
}
