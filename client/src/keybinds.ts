/**
 * Key binds: which keyboard key does what (Options > Controls > Key Binds), kept on this device
 * (localStorage `mc-keys`). Keys are physical keys (`KeyboardEvent.code`), so they stay put on any
 * keyboard layout; left and right Shift / Ctrl / Alt count as one. Two actions may share a key (both
 * happen; the Key Binds page shows them in red). Esc (menu), F3 (dev overlay) and the mouse buttons
 * are fixed. The arrow keys also move, unless they are bound to something.
 */
export type Action =
  | 'forward'
  | 'back'
  | 'left'
  | 'right'
  | 'jump'
  | 'sneak'
  | 'sprint'
  | 'flyDown'
  | 'inventory'
  | 'chat'
  | 'waypoint'
  | 'fullscreen'
  | 'isleHome'
  | 'hotbar1'
  | 'hotbar2'
  | 'hotbar3'
  | 'hotbar4'
  | 'hotbar5'
  | 'hotbar6'
  | 'hotbar7'
  | 'hotbar8'
  | 'hotbar9'

export type ActionInfo = { id: Action; name: string; group: 'Movement' | 'Game' | 'Hotbar'; def: string }

export const ACTIONS: ActionInfo[] = [
  { id: 'forward', name: 'Walk Forward', group: 'Movement', def: 'KeyW' },
  { id: 'back', name: 'Walk Backward', group: 'Movement', def: 'KeyS' },
  { id: 'left', name: 'Strafe Left', group: 'Movement', def: 'KeyA' },
  { id: 'right', name: 'Strafe Right', group: 'Movement', def: 'KeyD' },
  { id: 'jump', name: 'Jump', group: 'Movement', def: 'Space' },
  { id: 'sneak', name: 'Sneak', group: 'Movement', def: 'KeyC' },
  { id: 'sprint', name: 'Sprint', group: 'Movement', def: 'Shift' },
  // creative flight: Space up, this (or Shift / Sneak, like the classic games) down
  { id: 'flyDown', name: 'Fly Down (creative)', group: 'Movement', def: 'KeyV' },
  { id: 'inventory', name: 'Inventory', group: 'Game', def: 'KeyE' },
  { id: 'chat', name: 'Chat (multiplayer)', group: 'Game', def: 'KeyT' },
  { id: 'waypoint', name: 'Waypoint Here', group: 'Game', def: 'KeyB' },
  { id: 'fullscreen', name: 'Full Screen', group: 'Game', def: 'KeyF' },
  { id: 'isleHome', name: 'Build Ground / Lobby', group: 'Game', def: 'KeyH' },
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => ({ id: `hotbar${n}` as Action, name: `Hotbar Slot ${n}`, group: 'Hotbar' as const, def: `Digit${n}` }))
]

/** keys that can't be bound (the menu and the dev overlay) */
export const RESERVED = new Set(['Escape', 'F3'])

/** the arrow keys move when nothing else uses them */
const ARROWS: Record<string, Action> = { ArrowUp: 'forward', ArrowDown: 'back', ArrowLeft: 'left', ArrowRight: 'right' }

/** a keyboard event's key: its code (left / right modifiers as one); events without a code (made in code) by their key */
export const normCode = (code: string | undefined, key: string): string => {
  const c = code || fromKey(key)
  const m = /^(Shift|Control|Alt|Meta)(Left|Right)$/.exec(c)
  return m ? m[1] : c
}
const fromKey = (key: string) => {
  if (key === ' ') return 'Space'
  if (/^[a-z]$/i.test(key)) return 'Key' + key.toUpperCase()
  if (/^[0-9]$/.test(key)) return 'Digit' + key
  return key
}

const NAMES: Record<string, string> = {
  Space: 'Space',
  Shift: 'Shift',
  Control: 'Ctrl',
  Alt: 'Alt',
  Meta: 'Meta',
  Tab: 'Tab',
  CapsLock: 'Caps Lock',
  Enter: 'Enter',
  Backspace: 'Backspace',
  ArrowUp: 'Up Arrow',
  ArrowDown: 'Down Arrow',
  ArrowLeft: 'Left Arrow',
  ArrowRight: 'Right Arrow',
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/'
}
/** how a key is written on the Key Binds page */
export const keyName = (code: string) => {
  if (!code) return 'Not Bound'
  if (NAMES[code]) return NAMES[code]
  if (code.startsWith('Key')) return code.slice(3)
  if (code.startsWith('Digit')) return code.slice(5)
  if (code.startsWith('Numpad')) return 'Num ' + code.slice(6)
  return code
}

const STORE = 'mc-keys'
const defaults = (): Record<Action, string> => Object.fromEntries(ACTIONS.map(a => [a.id, a.def])) as Record<Action, string>
const load = (): Record<Action, string> => {
  const b = defaults()
  try {
    const raw = JSON.parse(localStorage.getItem(STORE) ?? 'null')
    // binds saved before Shift sprinted (sneak Shift, sprint Ctrl, the old defaults): the new ones
    if (raw && typeof raw === 'object' && raw.v !== 2 && raw.sneak === 'Shift' && raw.sprint === 'Control') {
      raw.sneak = 'KeyC'
      raw.sprint = 'Shift'
    }
    if (raw && typeof raw === 'object')
      for (const a of ACTIONS) {
        const v = (raw as Record<string, unknown>)[a.id]
        if (typeof v === 'string' && !RESERVED.has(v)) b[a.id] = v
      }
  } catch {
    // unreadable: the defaults
  }
  return b
}

let binds = load()
let byCode = new Map<string, Action[]>()
const index = () => {
  byCode = new Map()
  for (const a of ACTIONS) {
    const c = binds[a.id]
    if (!c) continue
    const list = byCode.get(c)
    if (list) list.push(a.id)
    else byCode.set(c, [a.id])
  }
}
index()
const listeners = new Set<() => void>()
const NONE: Action[] = []

export const keybinds = {
  get: (a: Action) => binds[a],
  isDefault: (a: Action) => binds[a] === ACTIONS.find(x => x.id === a)?.def,

  /** the actions a key does (an arrow moves when nothing else uses it) */
  actionsOf(code: string): readonly Action[] {
    const list = byCode.get(code)
    if (list) return list
    const arrow = ARROWS[code]
    return arrow ? [arrow] : NONE
  },

  /** another action uses the same key */
  clashes: (a: Action) => (byCode.get(binds[a])?.length ?? 0) > 1,

  set(a: Action, code: string) {
    if (RESERVED.has(code) || binds[a] === code) return
    binds = { ...binds, [a]: code }
    this.save()
  },

  reset() {
    binds = defaults()
    this.save()
  },

  save() {
    index()
    try {
      localStorage.setItem(STORE, JSON.stringify({ ...binds, v: 2 }))
    } catch {
      // storage blocked: for this visit only
    }
    for (const l of listeners) l()
  },

  onChange(fn: () => void) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  }
}

/** the actions of a keyboard event */
export const actionsOfEvent = (e: { code?: string; key: string }) => keybinds.actionsOf(normCode(e.code, e.key))
