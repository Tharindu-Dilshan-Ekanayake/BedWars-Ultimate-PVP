export const htmlToDom = (html: string) => {
  const templateDom = document.createElement('template')
  templateDom.innerHTML = html
  window.document.body.appendChild(templateDom.content)
}

/**
 * Touch controls or mouse and keyboard: phones and tablets get the on-screen controls; laptops and
 * desktops (even with a touch screen) do not. iPads say they are Macs, so a Mac with touch is one.
 * `?touch=1` / `?touch=0` in the address forces it (remembered on this device).
 */
/** `?touch=1` / `?touch=0` (or remembered): the player chose; never switched automatically */
let forcedMode = false
const detectTouch = () => {
  let forced: string | null = null
  try {
    forced = new URLSearchParams(location.search).get('touch')
    if (forced === '1' || forced === '0') localStorage.setItem('mc-touch', forced)
    else if (forced === 'auto') localStorage.removeItem('mc-touch')
    else forced = localStorage.getItem('mc-touch')
  } catch {
    // storage blocked: just this visit
  }
  forcedMode = forced === '1' || forced === '0'
  if (forced === '1') return true
  if (forced === '0') return false
  return autoTouch()
}
/** what the device looks like: a phone or tablet (touch controls), or anything with a mouse or trackpad */
const autoTouch = () => {
  const ua = navigator.userAgent
  if (/Android|webOS|iPhone|iPad|iPod|BlackBerry|Mobi|Silk|Kindle/i.test(ua)) return true
  if (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) return true
  // a touch screen and no mouse or trackpad at all
  return !!window.matchMedia?.('(pointer: coarse)').matches && !window.matchMedia('(any-pointer: fine)').matches
}
export let isMobile = detectTouch()

/**
 * The current frame's timestamp (requestAnimationFrame's, set by the main loop): what moves on screen
 * moves by it, so motion stays even (performance.now() at the moment some code runs varies by a few
 * ms from frame to frame: that showed as a judder)
 */
export const frameClock = { now: 0 }
export const frameNow = () => frameClock.now || performance.now()

/**
 * Touch or mouse can change while the game runs: a laptop with a touch screen, or Chrome DevTools'
 * device toolbar turned on after the page loaded (a phone-sized viewport with touch, no reload). The
 * first touch switches to the touch controls; a mouse / trackpad click or a movement key switches
 * back. Listeners (the UI) show or hide the touch controls and let go of the mouse lock.
 */
const modeListeners = new Set<(touch: boolean) => void>()
export const onTouchMode = (cb: (touch: boolean) => void) => modeListeners.add(cb)
export const setTouchMode = (touch: boolean) => {
  if (touch === isMobile) return
  isMobile = touch
  document.body.classList.toggle('mobile', touch)
  for (const cb of modeListeners) cb(touch)
}
/** Options > Controls > Touch Controls: Auto (follow the device and the last input), ON or OFF */
export type TouchPreference = 'auto' | 'on' | 'off'
export const touchPreference = (): TouchPreference => (forcedMode ? (isMobile ? 'on' : 'off') : 'auto')
export const setTouchPreference = (p: TouchPreference) => {
  try {
    if (p === 'auto') localStorage.removeItem('mc-touch')
    else localStorage.setItem('mc-touch', p === 'on' ? '1' : '0')
  } catch {
    // storage blocked: just this visit
  }
  forcedMode = p !== 'auto'
  setTouchMode(p === 'on' ? true : p === 'off' ? false : autoTouch())
}

/** keys that mean someone is playing with a keyboard (a touch laptop: back to mouse and keyboard) */
const PLAY_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyE'])

if (typeof window !== 'undefined') {
  window.addEventListener(
    'pointerdown',
    e => {
      if (forcedMode) return
      if (e.pointerType === 'touch' && !isMobile) setTouchMode(true)
      // a real mouse or trackpad click: mouse and keyboard (touch laptops: the screen was tapped before)
      else if (e.pointerType === 'mouse' && isMobile) setTouchMode(false)
    },
    { capture: true }
  )
  window.addEventListener(
    'keydown',
    e => {
      if (forcedMode || !isMobile || !PLAY_KEYS.has(e.code)) return
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
      // a tablet with only a keyboard keeps its touch look; a laptop (mouse or trackpad) switches
      if (autoTouch() && !window.matchMedia?.('(any-pointer: fine)').matches) return
      setTouchMode(false)
    },
    { capture: true }
  )
  // DevTools' touch emulation (and tablets docking a keyboard) change what pointer there is
  window.matchMedia?.('(pointer: coarse)').addEventListener?.('change', e => {
    if (forcedMode) return
    if (e.matches && !window.matchMedia('(any-pointer: fine)').matches) setTouchMode(true)
  })
}

/**
 * Send only the first `n` items of a per-frame attribute (an instanced mesh's matrices, colours, tiles)
 * to the GPU when it is next drawn. Left alone, three sends the whole array every time: the pools are
 * sized for the busiest scene (420 dropped blocks, 320 crumbs), so a phone mining sent about
 * 8 MB a second for the few items and crumbs really showing. For buffers rewritten from slot 0 every frame
 * and drawn with count = n (the range is set again each time: three forgets it once sent). Nothing for
 * n <= 0 (a count of 0 makes WebGL 2 send the rest of the array).
 */
export const uploadFirst = (a: { updateRange: { offset: number; count: number }; itemSize: number; count: number; needsUpdate: boolean }, n: number) => {
  if (n <= 0) return
  a.updateRange.offset = 0
  a.updateRange.count = Math.min(n, a.count) * a.itemSize
  a.needsUpdate = true
}

/**
 * The game's pixel font, asked of the browser once (main.ts at the boot): what draws text into a canvas (name
 * tags, boards) draws again when it comes in. Asking document.fonts later, in play, forced the page's style and
 * layout right there: 33 ms on a slow phone when a match started and its generator labels were made.
 */
let pixelFontLoad: Promise<void> | null = null
let pixelFontIn = false
export const loadPixelFont = () =>
  (pixelFontLoad ??= (typeof document !== 'undefined' && document.fonts ? document.fonts.load(`40px 'Pixelify Sans'`).then(() => {}) : Promise.resolve()).then(
    () => void (pixelFontIn = true),
    () => void (pixelFontIn = true)
  ))
/** `redraw` once the pixel font is in, if it is not yet (nothing when it is) */
export const whenPixelFont = (redraw: () => void) => {
  if (!pixelFontIn) void loadPixelFont().then(redraw)
}
