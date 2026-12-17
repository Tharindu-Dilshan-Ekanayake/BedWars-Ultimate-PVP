import Survival from '../../survival'
import { ADS_ENABLED, boxity } from '../../bloxity'
import { makeIcons } from '../../items/icons'
import { EFFECT_REGISTRY } from '../../../../server/src/sim/content/index.ts'

/** the hunger bar's drumstick and the armour bar's chestplate (drawn in code) */
const foodIcon = makeIcons().hunger
const armorIcon = makeIcons().armor

/**
 * The hearts: 9 x 8 pixel art drawn once in code (outline K, red R, a highlight H, shade D), as CSS
 * images: full, half (the left half full), empty, and golden ones for Absorption.
 */
const HEART = ['.KK...KK.', 'KRRK.KRRK', 'KRHRKRRDK', 'KRRRRRRDK', '.KRRRRDK.', '..KRRDK..', '...KDK...', '....K....']
type HeartColours = Record<'K' | 'R' | 'H' | 'D', string>
const RED: HeartColours = { K: '#2a0606', R: '#e3262b', H: '#ffc8c8', D: '#a8151b' }
const EMPTY: HeartColours = { K: '#2a0606', R: '#4a1315', H: '#5c1b1d', D: '#3a0d0f' }
const GOLD: HeartColours = { K: '#2e1d02', R: '#f2c21b', H: '#fff4b8', D: '#b9860b' }
const heartImage = (fill: HeartColours, rest: HeartColours, split = 9) => {
  const c = document.createElement('canvas')
  c.width = 9
  c.height = 8
  const g = c.getContext('2d')
  if (!g) return 'none'
  HEART.forEach((row, y) => {
    for (let x = 0; x < 9; x++) {
      const ch = row[x] as keyof HeartColours | '.'
      if (ch === '.') continue
      g.fillStyle = (x < split ? fill : rest)[ch]
      g.fillRect(x, y, 1, 1)
    }
  })
  return `url(${c.toDataURL()})`
}
const setHeartImages = () => {
  const root = document.documentElement.style
  root.setProperty('--heart-full', heartImage(RED, RED))
  root.setProperty('--heart-half', heartImage(RED, EMPTY, 5))
  root.setProperty('--heart-empty', heartImage(EMPTY, EMPTY))
  root.setProperty('--heart-gold', heartImage(GOLD, GOLD))
  root.setProperty('--heart-gold-half', heartImage(GOLD, EMPTY, 5))
}

/**
 * Survival HUD: hearts and hunger above the hotbar (armour above the hearts while any is worn), a red
 * hurt flash, and the death screen (centre of the screen; Boxity's banners sit at the edges).
 */
export default class Hud {
  constructor(survival: Survival) {
    this.survival = survival
    setHeartImages()

    this.root.className = 'hud hidden'
    this.hearts.className = 'hearts'
    this.hunger.className = 'hunger'
    this.air.className = 'air hidden'
    for (let i = 0; i < 10; i++) {
      const b = document.createElement('span')
      b.className = 'bubble'
      this.air.appendChild(b)
    }
    for (let i = 0; i < 10; i++) {
      const h = document.createElement('span')
      h.className = 'heart'
      this.hearts.appendChild(h)
      const f = document.createElement('img')
      f.className = 'food'
      f.src = foodIcon()
      f.alt = ''
      this.hunger.appendChild(f)
    }
    this.armor.className = 'armor-bar hidden'
    for (let i = 0; i < 10; i++) {
      const a = document.createElement('img')
      a.className = 'armor-pt'
      a.src = armorIcon()
      a.alt = ''
      this.armor.appendChild(a)
    }
    // experience: a segmented bar between the hearts / food and the hotbar, the level above its middle
    this.xpBar.className = 'xp-bar'
    this.xpFill.className = 'xp-fill'
    this.xpBar.appendChild(this.xpFill)
    this.xpLevel.className = 'xp-level'
    this.root.append(this.xpBar, this.xpLevel)
    // golden hearts (Absorption) over the red ones
    this.gold.className = 'hearts gold hidden'
    for (let i = 0; i < 10; i++) {
      const h = document.createElement('span')
      h.className = 'heart'
      this.gold.appendChild(h)
    }
    // the active effects, under the minimap
    this.effectsEl.className = 'effects-list'
    document.body.appendChild(this.effectsEl)
    const left = document.createElement('div')
    left.className = 'hud-left'
    left.append(this.armor, this.gold, this.hearts)
    const right = document.createElement('div')
    right.className = 'hud-right'
    right.append(this.air, this.hunger)
    this.root.append(left, right)
    document.body.appendChild(this.root)

    this.flash.className = 'hurt-flash'
    document.body.appendChild(this.flash)

    this.death.className = 'death hidden'
    this.death.innerHTML = `
      <h2>You died!</h2>
      <button id="respawn" class="button" disabled>Respawn</button>
      <button id="death-menu" class="button">Title Screen</button>`
    document.body.appendChild(this.death)
    this.respawnButton = this.death.querySelector('#respawn') as HTMLButtonElement
    this.death.querySelector('#death-menu')?.addEventListener('click', () => {
      this.hideDeath()
      this.onTitle?.()
    })
    this.respawnButton.addEventListener('click', () => this.tryRespawn())

    survival.onChange(this.render)
    survival.onHurt = () => {
      this.flash.classList.add('show')
      setTimeout(() => this.flash.classList.remove('show'), 250)
    }
    this.render()
  }

  survival: Survival
  root = document.createElement('div')
  hearts = document.createElement('div')
  hunger = document.createElement('div')
  air = document.createElement('div')
  armor = document.createElement('div')
  gold = document.createElement('div')
  effectsEl = document.createElement('div')
  private effectsKey = ''
  xpBar = document.createElement('div')
  xpFill = document.createElement('div')
  xpLevel = document.createElement('div')
  private xpShown = -1
  private airShown = -1
  private armorShown = -1
  flash = document.createElement('div')
  death = document.createElement('div')
  respawnButton: HTMLButtonElement
  onRespawn: (() => void) | null = null
  onTitle: (() => void) | null = null
  private deathHandle: ReturnType<LegionSDK['deathScreen']['show']> | null = null
  private unsubCountdown: (() => void) | null = null

  setVisible(v: boolean) {
    this.root.classList.toggle('hidden', !v)
  }

  /** armour points (0..20): 10 chestplates, half ones for odd points; hidden with none worn */
  setArmor(points: number) {
    const p = Math.max(0, Math.min(20, Math.round(points)))
    if (p === this.armorShown) return
    this.armorShown = p
    this.armor.classList.toggle('hidden', p === 0)
    const pts = this.armor.children
    for (let i = 0; i < 10; i++) {
      const v = p - i * 2
      pts[i].className = `armor-pt ${v >= 2 ? 'full' : v >= 1 ? 'half' : 'empty'}`
    }
  }

  /** the active effects: a coloured badge, the name and level, the time left (redrawn when a second ticks) */
  setEffects(list: { id: string; level: number; left: number }[], visible: boolean) {
    // (the known ones: a row each, in step with effectRows)
    const shown = list.filter(e => EFFECT_REGISTRY.has(e.id)).slice(0, 8)
    const key = visible ? shown.map(e => `${e.id}${e.level}`).join('|') : ''
    if (key === this.effectsKey) {
      // the same effects: only their times move on, written in place (the rows made again each second
      // restyled and laid the HUD out every second an effect lasted)
      if (!visible) return
      for (let i = 0; i < shown.length && i < this.effectRows.length; i++) {
        const e = shown[i]
        const s = Math.max(0, Math.ceil(e.left))
        const r = this.effectRows[i]
        const text = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
        if (r.time.textContent !== text) r.time.textContent = text
        if (r.ending !== e.left < 10) r.row.classList.toggle('ending', (r.ending = e.left < 10))
      }
      return
    }
    this.effectsKey = key
    this.effectsEl.textContent = ''
    this.effectRows.length = 0
    if (!visible) return
    for (const e of shown) {
      const d = EFFECT_REGISTRY.get(e.id)
      if (!d) continue
      const row = document.createElement('div')
      row.className = `effect${d.bad ? ' bad' : ''}${e.left < 10 ? ' ending' : ''}`
      const badge = document.createElement('span')
      badge.className = 'effect-badge'
      badge.style.background = d.color
      const name = document.createElement('span')
      name.className = 'effect-name'
      name.textContent = `${d.name}${e.level > 1 ? ` ${['', 'I', 'II', 'III', 'IV', 'V'][e.level] ?? e.level}` : ''}`
      const time = document.createElement('span')
      time.className = 'effect-time'
      const s = Math.max(0, Math.ceil(e.left))
      time.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
      row.append(badge, name, time)
      this.effectsEl.appendChild(row)
      this.effectRows.push({ row, time, ending: e.left < 10 })
    }
  }
  /** the effect rows shown (in the list's order), for their times */
  private effectRows: { row: HTMLElement; time: HTMLElement; ending: boolean }[] = []

  /** experience: level and how far into it (0..1) */
  setXp(level: number, progress: number) {
    const key = level * 1000 + Math.round(progress * 200)
    if (key === this.xpShown) return
    this.xpShown = key
    this.xpFill.style.width = `${Math.max(0, Math.min(1, progress)) * 100}%`
    this.xpLevel.textContent = level > 0 ? String(level) : ''
  }

  /** breath bubbles (0..1), shown only while not full; drawn right to left like Java */
  setAir(fraction: number) {
    const n = Math.max(0, Math.min(10, Math.ceil(fraction * 10)))
    const shown = fraction >= 1 ? -1 : n
    if (shown === this.airShown) return
    this.airShown = shown
    this.air.classList.toggle('hidden', shown < 0)
    const bubbles = this.air.children
    for (let i = 0; i < 10; i++) bubbles[i].classList.toggle('popped', 9 - i >= n)
  }

  render = () => {
    const h = this.survival.health
    const ab = Math.min(20, Math.ceil(this.survival.absorb))
    this.gold.classList.toggle('hidden', ab <= 0)
    const golds = this.gold.children
    for (let i = 0; i < 10; i++) {
      const v = ab - i * 2
      golds[i].className = `heart ${v >= 2 ? 'full' : v >= 1 ? 'half' : 'gone'}`
    }
    const hearts = this.hearts.children
    for (let i = 0; i < 10; i++) {
      const v = h - i * 2
      hearts[i].className = `heart ${v >= 2 ? 'full' : v >= 1 ? 'half' : 'empty'}`
    }
    const food = this.survival.hunger
    const foods = this.hunger.children
    for (let i = 0; i < 10; i++) {
      // drawn right to left like Java
      const v = food - (9 - i) * 2
      foods[i].className = `food ${v >= 2 ? 'full' : v >= 1 ? 'half' : 'empty'}`
    }
    this.hearts.classList.toggle('low', h <= 4 && h > 0)
  }

  /**
   * Local player died. Boxity may show ads around the game and the Respawn
   * button waits for its countdown; outside Boxity the countdown is 0.
   */
  showDeath() {
    this.death.classList.remove('hidden')
    this.respawnButton.disabled = true
    this.respawnButton.textContent = 'Respawn'
    this.unsubCountdown?.()
    const sdk = boxity.sdk
    // (ads off: the game's own screen, Respawn at once)
    if (sdk && ADS_ENABLED) {
      this.deathHandle = sdk.deathScreen.show()
      this.unsubCountdown = this.deathHandle.onCountdown(n => {
        this.respawnButton.disabled = n > 0
        this.respawnButton.textContent = n > 0 ? `Respawn in ${n}` : 'Respawn'
      })
    } else {
      this.deathHandle = null
      this.respawnButton.disabled = false
    }
  }

  private tryRespawn() {
    if (this.deathHandle) {
      if (!this.deathHandle.respawn()) return
    }
    this.death.classList.add('hidden')
    this.unsubCountdown?.()
    this.unsubCountdown = null
    this.deathHandle = null
    this.onRespawn?.()
  }

  /** Leaving to a menu while dead: hide instead of respawning. */
  hideDeath() {
    this.death.classList.add('hidden')
    this.unsubCountdown?.()
    this.unsubCountdown = null
    if (this.deathHandle) {
      boxity.sdk?.deathScreen.hide()
      this.deathHandle = null
    }
  }

  get deathOpen() {
    return !this.death.classList.contains('hidden')
  }
}
