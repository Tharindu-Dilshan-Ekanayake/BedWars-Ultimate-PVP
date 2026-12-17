import { options, type Options, type Particles } from './store'
import { isMobile, setTouchPreference, touchPreference, type TouchPreference } from '../../utils'
import { ACTIONS, RESERVED, keyName, keybinds, normCode, type Action } from '../../keybinds'

type Level = 'LOW' | 'MEDIUM' | 'HIGH'
type Choice = 'auto' | Level

/** what the Options screen needs from the rest of the game */
export type OptionsHost = {
  graphics: { choice(): Choice; current(): Level; choose(c: Choice): void; default: Choice }
  touchActions: { get(): 'buttons' | 'tap'; set(v: 'buttons' | 'tap'): void }
  fullscreen: { get(): boolean; set(on: boolean): void }
  /** Boxity's avatar customizer (null outside Boxity) */
  customizeSkin: (() => void) | null
  onOpen(): void
  onClose(): void
}

type NumKey = 'fov' | 'distLow' | 'distMedium' | 'distHigh' | 'gui' | 'master' | 'music' | 'sfx' | 'sensitivity'
type BoolKey = 'clouds' | 'showFps' | 'invert' | 'bobbing' | 'speedFov' | 'nameTags' | 'bubbles' | 'goals' | 'chat'
type PageId = 'main' | 'video' | 'sounds' | 'controls' | 'keys' | 'access' | 'online' | 'chat' | 'language'

type Item = { wide?: boolean } & (
  | { kind: 'slider'; key: NumKey; text: (v: number) => string; min: number; max: number; step: number; live: boolean; get?: () => number }
  | { kind: 'toggle'; key: BoolKey; text: string; on?: string; off?: string }
  | { kind: 'cycle'; text: () => string; next: () => void }
  | { kind: 'link'; text: string; page: PageId }
  | { kind: 'action'; text: () => string; run: () => void; disabled?: boolean; selected?: boolean }
  | { kind: 'info'; text: string }
  | { kind: 'heading'; text: string }
  | { kind: 'key'; action: Action; name: string }
)
type Page = { title: string; back: PageId | null; items: Item[]; note?: string }

const pct = (v: number) => `${Math.round(v)}%`
const volume = (name: string) => (v: number) => `${name}: ${v <= 0 ? 'OFF' : pct(v)}`
const GRAPHICS: Choice[] = ['LOW', 'MEDIUM', 'HIGH', 'auto']
const NICE: Record<string, string> = { auto: 'Auto', LOW: 'Low', MEDIUM: 'Medium', HIGH: 'High' }
const PARTICLES: Particles[] = ['all', 'fewer', 'off']
/** a slider's knob width (px; style.css .opt-slider --knob) */
const KNOB = 12

/**
 * Options: a page of buttons and sliders per topic (video, music & sounds, controls, accessibility,
 * online, chat, language), each with Done (back a page; Esc too). Every change applies at once and is
 * kept on the device (store.ts). There is no render distance to choose: the whole lobby and ground are in
 * view (2026-12-16: "not a big map: the players should see all the ground").
 */
export default class OptionsScreen {
  constructor(host: OptionsHost) {
    this.host = host
    this.root.className = 'options hidden'
    this.root.setAttribute('role', 'dialog')
    this.root.setAttribute('aria-modal', 'true')
    this.root.setAttribute('aria-label', 'Options')
    document.body.appendChild(this.root)
    options.onChange(() => this.refresh())
    keybinds.onChange(() => this.refresh())
    document.addEventListener('fullscreenchange', () => this.refresh())
    // before the game's own key handling: a key for the bind being changed; Esc: back a page
    window.addEventListener(
      'keydown',
      e => {
        if (!this.isOpen) return
        if (this.listening) {
          e.preventDefault()
          e.stopImmediatePropagation()
          const code = normCode(e.code, e.key)
          const a = this.listening
          this.listening = null
          // Esc (and the other fixed keys) leave the bind as it was
          if (!RESERVED.has(code)) keybinds.set(a, code)
          this.refresh()
          return
        }
        if (e.key !== 'Escape') return
        e.preventDefault()
        e.stopImmediatePropagation()
        this.back()
      },
      true
    )
  }

  private host: OptionsHost
  root = document.createElement('div')
  private page: PageId = 'main'
  private refreshers: (() => void)[] = []
  /** the key bind waiting for a key (Key Binds page) */
  private listening: Action | null = null

  get isOpen() {
    return !this.root.classList.contains('hidden')
  }

  open(page: PageId = 'main') {
    this.root.classList.remove('hidden')
    // the menu behind it hides (the title scenery or the paused world stays, dimmed)
    document.body.classList.add('options-open')
    this.host.onOpen()
    this.show(page)
  }

  close() {
    if (!this.isOpen) return
    this.root.classList.add('hidden')
    document.body.classList.remove('options-open')
    this.root.replaceChildren()
    this.refreshers = []
    this.listening = null
    this.host.onClose()
  }

  private back() {
    const up = this.pages()[this.page].back
    if (up) this.show(up)
    else this.close()
  }

  /** draw the open page's values again (something outside it changed) */
  refresh() {
    if (this.isOpen) for (const r of this.refreshers) r()
  }

  /** the graphics level changed (the Video page shows it) */
  levelChanged() {
    if (this.isOpen && this.page === 'video') this.show('video')
    else this.refresh()
  }

  // ------------------------------------------------------------ the pages

  private pages(): Record<PageId, Page> {
    const h = this.host
    const o = () => options.get()
    return {
      main: {
        title: 'Options',
        back: null,
        items: [
          { kind: 'slider', key: 'fov', text: v => `FOV: ${v}°`, min: 50, max: 110, step: 1, live: true },
          { kind: 'link', text: 'Online...', page: 'online' },
          {
            kind: 'action',
            text: () => (h.customizeSkin ? 'Skin Customization...' : 'Skin Customization (in Boxity)'),
            run: () => h.customizeSkin?.(),
            disabled: !h.customizeSkin
          },
          { kind: 'link', text: 'Music & Sounds...', page: 'sounds' },
          { kind: 'link', text: 'Video Settings...', page: 'video' },
          { kind: 'link', text: 'Controls...', page: 'controls' },
          { kind: 'link', text: 'Language...', page: 'language' },
          { kind: 'link', text: 'Chat Settings...', page: 'chat' },
          { kind: 'link', text: 'Accessibility Settings...', page: 'access', wide: true },
          {
            kind: 'action',
            text: () => 'Reset Settings',
            run: () => {
              options.reset()
              h.graphics.choose(h.graphics.default)
              h.touchActions.set('buttons')
              keybinds.reset()
            },
            wide: true
          }
        ]
      },
      video: {
        title: 'Video Settings',
        back: 'main',
        items: [
          {
            kind: 'cycle',
            text: () => {
              const c = h.graphics.choice()
              return `Graphics: ${NICE[c]}${c === 'auto' ? ` (${NICE[h.graphics.current()] ?? h.graphics.current()})` : ''}`
            },
            next: () => {
              h.graphics.choose(GRAPHICS[(GRAPHICS.indexOf(h.graphics.choice()) + 1) % GRAPHICS.length])
              this.show('video')
            }
          },
          { kind: 'toggle', key: 'clouds', text: 'Clouds' },
          {
            kind: 'cycle',
            text: () => `Particles: ${{ all: 'All', fewer: 'Fewer', off: 'OFF' }[o().particles]}`,
            next: () => options.set({ particles: PARTICLES[(PARTICLES.indexOf(o().particles) + 1) % PARTICLES.length] })
          },
          { kind: 'slider', key: 'gui', text: v => `GUI Scale: ${pct(v * 100)}`, min: 0.6, max: 1.25, step: 0.05, live: true },
          { kind: 'toggle', key: 'showFps', text: 'Show FPS' },
          { kind: 'action', text: () => `Fullscreen: ${h.fullscreen.get() ? 'ON' : 'OFF'}`, run: () => h.fullscreen.set(!h.fullscreen.get()) },
          { kind: 'toggle', key: 'bobbing', text: 'Hand Bobbing' },
          { kind: 'toggle', key: 'speedFov', text: 'Speed FOV' },
          {
            kind: 'action',
            text: () => 'Reset Video Settings',
            run: () => {
              options.reset(['clouds', 'particles', 'gui', 'showFps', 'bobbing', 'speedFov'])
              h.graphics.choose(h.graphics.default)
            },
            wide: true
          }
        ],
        note:
          'Graphics starts on Low. Auto picks the quality from your device and steps down when the game slows (a lower ' +
          'resolution first). Low and Medium draw far land with simpler meshes and leave short grass out; Low has no ' +
          'clouds or particles. The whole lobby and ground are always in view.'
      },
      sounds: {
        title: 'Music & Sounds',
        back: 'main',
        items: [
          { kind: 'slider', key: 'master', text: volume('Master Volume'), min: 0, max: 100, step: 1, live: true, wide: true },
          { kind: 'slider', key: 'music', text: volume('Music'), min: 0, max: 100, step: 1, live: true },
          { kind: 'slider', key: 'sfx', text: volume('Sound Effects'), min: 0, max: 100, step: 1, live: true }
        ]
      },
      controls: {
        title: 'Controls',
        back: 'main',
        items: [
          { kind: 'slider', key: 'sensitivity', text: v => `${isMobile ? 'Look' : 'Mouse'} Sensitivity: ${pct(v)}`, min: 10, max: 300, step: 5, live: true },
          { kind: 'toggle', key: 'invert', text: isMobile ? 'Invert Look' : 'Invert Mouse' },
          ...(isMobile
            ? [
                {
                  kind: 'cycle' as const,
                  text: () => `Touch Actions: ${h.touchActions.get() === 'tap' ? 'Tap & Hold' : 'Buttons'}`,
                  next: () => h.touchActions.set(h.touchActions.get() === 'tap' ? 'buttons' : 'tap'),
                  wide: true
                }
              ]
            : []),
          {
            kind: 'cycle' as const,
            text: () => `Touch Controls: ${{ auto: 'Auto', on: 'ON', off: 'OFF' }[touchPreference()]}`,
            next: () => setTouchPreference(({ auto: 'off', off: 'on', on: 'auto' } as const satisfies Record<TouchPreference, TouchPreference>)[touchPreference()]),
            wide: true
          },
          { kind: 'link', text: 'Key Binds...', page: 'keys', wide: true }
        ],
        note: isMobile
          ? 'Buttons: Attack (hold to mine, it aims at monsters near the crosshair) and Use (hold to keep placing). Tap & Hold: tap the world to place, hold it to mine.'
          : `Move: ${(['forward', 'left', 'back', 'right'] as const).map(a => keyName(keybinds.get(a))).join(' ')} · ` +
            `Jump: ${keyName(keybinds.get('jump'))} · Sneak: ${keyName(keybinds.get('sneak'))} · ` +
            `Inventory: ${keyName(keybinds.get('inventory'))} · Fly: double ${keyName(keybinds.get('jump'))}`
      },
      keys: {
        title: 'Key Binds',
        back: 'controls',
        items: [
          { kind: 'info', text: 'Attack / Mine: Left Click' },
          { kind: 'info', text: 'Use / Place: Right Click' },
          ...(['Movement', 'Game', 'Hotbar'] as const).flatMap(group => [
            { kind: 'heading' as const, text: group, wide: true },
            ...ACTIONS.filter(a => a.group === group).map(a => ({ kind: 'key' as const, action: a.id, name: a.name }))
          ]),
          { kind: 'action', text: () => 'Reset Keys', run: () => keybinds.reset(), wide: true }
        ],
        note: 'Click a bind, then press the new key (Esc keeps the old one). A key used twice shows red: both happen. Esc and F3 are fixed.'
      },
      access: {
        title: 'Accessibility Settings',
        back: 'main',
        items: [
          { kind: 'slider', key: 'gui', text: v => `GUI Scale: ${pct(v * 100)}`, min: 0.6, max: 1.25, step: 0.05, live: true },
          { kind: 'toggle', key: 'showFps', text: 'Show FPS' },
          { kind: 'toggle', key: 'bobbing', text: 'Hand Bobbing' },
          { kind: 'toggle', key: 'speedFov', text: 'Speed FOV' },
          { kind: 'toggle', key: 'goals', text: 'Goal Guide (Survival)', on: 'Shown', off: 'Hidden', wide: true },
          { kind: 'toggle', key: 'nameTags', text: 'Player Name Tags', on: 'Shown', off: 'Hidden', wide: true }
        ],
        note: 'GUI Scale changes the hotbar, hearts and hunger at once (small screens still shrink them to fit).'
      },
      online: {
        title: 'Online',
        back: 'main',
        items: [
          { kind: 'toggle', key: 'nameTags', text: 'Player Name Tags', on: 'Shown', off: 'Hidden' },
          { kind: 'toggle', key: 'bubbles', text: 'Chat Bubbles', on: 'Shown', off: 'Hidden' }
        ],
        note: "Other players' names and what they say, over their heads in multiplayer."
      },
      chat: {
        title: 'Chat Settings',
        back: 'main',
        items: [
          { kind: 'toggle', key: 'chat', text: 'Chat', on: 'Shown', off: 'Hidden' },
          { kind: 'toggle', key: 'bubbles', text: 'Chat Bubbles', on: 'Shown', off: 'Hidden' }
        ],
        note: 'Press T in a multiplayer world to talk to everyone in it (Enter sends, Esc closes). Hidden: no chat at all. Bubbles show what players say over their heads.'
      },
      language: {
        title: 'Language',
        back: 'main',
        items: [{ kind: 'action', text: () => 'English (US)', run: () => {}, selected: true, wide: true }],
        note: 'More languages can be added later without changing your settings.'
      }
    }
  }

  private show(id: PageId) {
    const page = this.pages()[id]
    this.page = id
    this.listening = null
    this.refreshers = []
    const panel = document.createElement('div')
    panel.className = 'opt-panel'
    const title = document.createElement('h2')
    title.className = 'opt-title'
    title.textContent = page.title
    const grid = document.createElement('div')
    grid.className = 'opt-grid'
    for (const item of page.items) grid.appendChild(this.control(item))
    panel.append(title, grid)
    if (page.note) {
      const note = document.createElement('p')
      note.className = 'opt-note'
      note.textContent = page.note
      panel.appendChild(note)
    }
    const done = document.createElement('button')
    done.className = 'button opt-done'
    done.textContent = 'Done'
    done.addEventListener('click', () => this.back())
    panel.appendChild(done)
    this.root.replaceChildren(panel)
    this.root.scrollTop = 0
    this.refresh()
  }

  // ------------------------------------------------------------ the controls

  private control(item: Item): HTMLElement {
    if (item.kind === 'info') {
      const row = document.createElement('div')
      row.className = 'opt-info'
      row.textContent = item.text
      return row
    }
    if (item.kind === 'heading') {
      const h = document.createElement('div')
      h.className = 'opt-heading wide'
      h.textContent = item.text
      return h
    }
    if (item.kind === 'slider') return this.slider(item)
    const b = document.createElement('button')
    b.className = `button opt-btn${item.wide ? ' wide' : ''}`
    if (item.kind === 'toggle') {
      const draw = () => {
        const v = options.get()[item.key]
        b.textContent = `${item.text}: ${v ? item.on ?? 'ON' : item.off ?? 'OFF'}`
        b.classList.toggle('yes', v)
        b.setAttribute('aria-pressed', String(v))
      }
      b.addEventListener('click', () => options.set({ [item.key]: !options.get()[item.key] } as Partial<Options>))
      this.refreshers.push(draw)
    } else if (item.kind === 'cycle') {
      b.addEventListener('click', () => {
        item.next()
        this.refresh()
      })
      this.refreshers.push(() => (b.textContent = item.text()))
    } else if (item.kind === 'key') {
      b.addEventListener('click', () => {
        this.listening = this.listening === item.action ? null : item.action
        this.refresh()
      })
      this.refreshers.push(() => {
        const waiting = this.listening === item.action
        b.textContent = waiting ? `> ${item.name}: press a key <` : `${item.name}: ${keyName(keybinds.get(item.action))}`
        b.classList.toggle('waiting', waiting)
        b.classList.toggle('clash', !waiting && keybinds.clashes(item.action))
      })
    } else if (item.kind === 'link') {
      b.textContent = item.text
      b.addEventListener('click', () => this.show(item.page))
    } else {
      if (item.disabled) b.disabled = true
      if (item.selected) b.classList.add('selected-opt')
      b.addEventListener('click', () => {
        item.run()
        this.refresh()
      })
      this.refreshers.push(() => (b.textContent = item.text()))
    }
    return b
  }

  /** a button-shaped slider: drag (mouse or finger), or the arrow keys */
  private slider(item: Extract<Item, { kind: 'slider' }>): HTMLElement {
    const el = document.createElement('div')
    el.className = `button opt-btn opt-slider${item.wide ? ' wide' : ''}`
    el.tabIndex = 0
    el.setAttribute('role', 'slider')
    el.setAttribute('aria-valuemin', String(item.min))
    el.setAttribute('aria-valuemax', String(item.max))
    const fill = document.createElement('div')
    fill.className = 'opt-fill'
    const knob = document.createElement('div')
    knob.className = 'opt-knob'
    const text = document.createElement('span')
    text.className = 'opt-text'
    el.append(fill, knob, text)

    const value = () => (item.get ? item.get() : (options.get()[item.key] as number))
    const draw = (v: number) => {
      const t = (v - item.min) / (item.max - item.min)
      fill.style.width = `${t * 100}%`
      knob.style.left = `calc(${t} * (100% - var(--knob)))`
      text.textContent = item.text(v)
      el.setAttribute('aria-valuenow', String(v))
      el.setAttribute('aria-valuetext', item.text(v))
    }
    const commit = (v: number) => {
      options.set({ [item.key]: v } as Partial<Options>)
      draw(value())
    }
    const snap = (v: number) => {
      const s = Math.round((v - item.min) / item.step) * item.step + item.min
      return Math.max(item.min, Math.min(item.max, Math.round(s * 1000) / 1000))
    }
    // the knob's centre travels from half a knob in to half a knob from the end (style.css --knob)
    const at = (clientX: number) => {
      const r = el.getBoundingClientRect()
      const t = (clientX - r.left - KNOB / 2) / Math.max(1, r.width - KNOB)
      return snap(item.min + Math.max(0, Math.min(1, t)) * (item.max - item.min))
    }
    let dragging = false
    let pending = value()
    const preview = (v: number) => {
      pending = v
      draw(v)
      if (item.live) commit(v)
    }
    el.addEventListener('pointerdown', e => {
      e.preventDefault()
      el.focus()
      el.setPointerCapture(e.pointerId)
      dragging = true
      preview(at(e.clientX))
    })
    el.addEventListener('pointermove', e => dragging && preview(at(e.clientX)))
    const end = () => {
      if (!dragging) return
      dragging = false
      commit(pending)
    }
    el.addEventListener('pointerup', end)
    el.addEventListener('pointercancel', end)
    el.addEventListener('keydown', e => {
      const d = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0
      if (!d) return
      e.preventDefault()
      commit(snap(value() + d * item.step))
    })
    this.refreshers.push(() => !dragging && draw(value()))
    return el
  }
}
