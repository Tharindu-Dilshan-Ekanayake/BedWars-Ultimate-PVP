/**
 * BedWars on screen (loaded with import() the first time a BedWars room is joined: ui/index.ts):
 * - the scoreboard at the top right: the phase (waiting, the countdown, the next event), the diamond and
 *   jade generators' clocks, every team with its bed (standing or broken) and players left, the player's
 *   own team and its upgrades; a tap on it (or holding Tab) shows everyone's kills
 * - big titles in the middle (the countdown, FIGHT!, BED DESTROYED!, ALARM!, VICTORY!), the news feed
 * - the death screen (back in a few seconds, or out: watching)
 * - the shop (the island's stand, or the Shop button): tabs, prices in iron / gold / diamonds / jade, the
 *   team upgrades (diamonds); bought on the server (sim/bedwars.ts SHOP, UPGRADES)
 * - the players' list (Tab, a tap on the board, and on its own at the end of a match: the winners, the
 *   best fighters) and the player's own record over every match (kept in this browser)
 * - labels over the diamond and jade generators with their level and clock (the host draws them: one
 *   draw call, written again once a second at most)
 * - a private room's panel (the Room button, or R): its code and PIN to share, the players in, and for its
 *   host the team size, the bots switch and Start (opened by itself for the host while the room waits)
 * Plain DOM made once. Nothing runs per frame: the DOM changes when a message comes, and a one-second timer
 * counts the clocks down while a match is on. (Only types are imported from the game: the shop and team data
 * come from the host, so the first chunk and this one share no module and no third chunk is split off.)
 */
import './style.css'
import { LOAD_LOGO, bedArt } from '../loadScene'
import type { BwFx, BwMessage, BwPlayerView, BwState, ShopTab } from '../../../../server/src/sim/bedwars.ts'

/** the match's data the screens show (sim/bedwars.ts, handed over by the host) */
export type BwRules = Pick<
  typeof import('../../../../server/src/sim/bedwars.ts'),
  'CURRENCIES' | 'CURRENCY_CSS' | 'CURRENCY_NAME' | 'SHOP' | 'SHOP_TABS' | 'shopItem' | 'shopRefusal' | 'teamDef' | 'UPGRADES' | 'UPGRADE_COST' | 'upgradePrice' | 'bwDiamondGens' | 'bwLayout' | 'JADE_GENS' | 'DIAMOND_EVERY' | 'JADE_EVERY' | 'BW_MAPS' | 'BW_MAP_CSS'
>

/** floating labels in the world (the host's: one atlas, one draw call) */
export type BwLabels = {
  /** label i reads `text` in `color` over (x, y, z) */
  set(i: number, text: string, color: string, x: number, y: number, z: number): void
  /** none shown */
  clear(): void
}

/** what the BedWars screens use of the game (ui/index.ts) */
export type BwHost = {
  rules: BwRules
  /** back on the map at (x, y, z) (feet), alive, looking along yaw */
  respawn(x: number, y: number, z: number, yaw?: number): void
  /** out of the match: flying, watching from (x, y, z) */
  spectate(x: number, y: number, z: number): void
  /** a warp pearl landed: the player is moved there (feet) */
  warp(x: number, y: number, z: number): void
  /** the map was made new on the server: the edits here go */
  resync(): void
  /** another map (sim/bedwars.ts BW_MAPS) or layout (4 or 8 islands): the world is made new here */
  newMap(map: number, layout: number): void
  /** buy SHOP[index] (the server checks the shop is near and the price) */
  buy(index: number): void
  /** buy the next level of a team upgrade (UPGRADES id) */
  upgrade(id: string): void
  /** a private room's host: start the match; the match type (team size, teams), the bots and the map (-1: at random; the server checks it is the host) */
  start(): void
  roomSettings(team: number, teams: number, bots: boolean, map: number): void
  /** the match types a private room offers (sim/modes.ts PRIVATE_TYPES), named after the public ones */
  sizes: readonly { team: number; teams: number; name: string; css: string }[]
  /** the team and whether the player plays the match now (blows, building, the shop) */
  setInPlay(team: number, inPlay: boolean): void
  sound(kind: BwSoundKind): void
  /** a funny moment at (x, y, z) (sim/bedwars.ts BwFx): the game draws it */
  fx(f: BwFx, x: number, y: number, z: number): void
  /** how many of an item the player carries; told when the inventory changes */
  count(id: string): number
  onInventory(cb: () => void): void
  /** an item's icon (a data URL) and name */
  icon(id: string): string
  itemName(id: string): string
  /** the mouse is let go while a panel is open, taken back after (desktop) */
  release(): void
  grab(): void
  /** is the play on screen (no pause menu)? */
  playing(): boolean
  /** the generators' labels (made the first time they are needed) */
  labels(): BwLabels
  /** the boards over the islands' shops and chests, for a map of `layout` islands (4 or 8) */
  signs(layout: number): void
}
export type BwSoundKind = 'bed' | 'win' | 'lose' | 'kill' | 'tick' | 'start' | 'buy' | 'deny' | 'alarm' | 'boom' | 'upgrade' | 'warp' | 'throw' | 'fuse' | 'build'

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') => {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text) e.textContent = text
  return e
}
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.max(0, Math.floor(s % 60))).padStart(2, '0')}`
const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V']
const roman = (n: number) => ROMAN[n] ?? String(n)
/** (a tap on a panel is not a look or a tap on the world under it) */
const keepTaps = (e: HTMLElement) => {
  e.addEventListener('pointerdown', ev => ev.stopPropagation())
  e.addEventListener('touchstart', ev => ev.stopPropagation(), { passive: true })
}

/** a touch screen (the Room button is tapped; no R key to name) */
const TOUCH = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches
/** teams a match of n players makes at team size `team` (as the server: rooms/bedwars.ts start) */
const teamsFor = (n: number, team: number, teams: number) => Math.min(n, teams, Math.max(2, Math.ceil(n / team)))

/** a team's bed, in its colour (the board's rows: copies of one, never parsed again) */
const BED_ICON = (() => {
  const t = document.createElement('template')
  t.innerHTML = bedArt('bw-team-ico')
  return t.content.firstElementChild as SVGSVGElement
})()
/** the record's cells on the board, before a match */
const RECORD_CELLS = ['wins', 'kills', 'finals', 'games'] as const

const FEED_MAX = 5
const FEED_MS = 7000
/** the player's record over every match, in this browser */
const STATS_KEY = 'bw-stats'
type Record_ = { games: number; wins: number; kills: number; finals: number; beds: number }
const loadRecord = (): Record_ => {
  try {
    const r = JSON.parse(localStorage.getItem(STATS_KEY) ?? 'null') as Partial<Record_> | null
    const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0)
    return { games: n(r?.games), wins: n(r?.wins), kills: n(r?.kills), finals: n(r?.finals), beds: n(r?.beds) }
  } catch {
    return { games: 0, wins: 0, kills: 0, finals: 0, beds: 0 }
  }
}
/** a player's worth in the match (the list's order, the best fighters) */
const score = (p: BwPlayerView) => p.f * 3 + p.k + p.b * 2

export default class BedWarsHud {
  constructor(private host: BwHost) {
    this.r = host.rules
    this.root.className = 'bw-root hidden'
    // the scoreboard (a tap on it: the players' list)
    this.board.className = 'bw-board'
    // the title: the game's name in blocks, the match type under it between the teams' colours
    this.boardTitle.innerHTML = LOAD_LOGO
    this.boardModeLine.append(el('i', 't1'), el('i', 't2'), this.boardMode, el('i', 't3'), el('i', 't4'))
    this.boardTitle.append(this.boardModeLine)
    this.board.append(this.boardTitle, this.boardMap, this.boardGens, this.boardTeams, this.boardRecord, this.boardMine, this.boardHint)
    this.boardMap.className = 'bw-board-map'
    // the diamond and jade generators: a gem in its colour, the level and the next one's clock
    this.boardGens.className = 'bw-board-gens hidden'
    this.gemD.className = 'bw-gen d'
    this.gemD.title = 'Diamonds: generator level, next one in'
    this.gemJ.className = 'bw-gen j'
    this.gemJ.title = 'Jade: generator level, next one in'
    this.boardGens.append(this.gemD, this.gemJ)
    this.boardTeams.className = 'bw-board-teams'
    // the player's record over every match (before a match)
    this.boardRecord.className = 'bw-board-record'
    const cells = el('div', 'bw-record-cells')
    for (const name of RECORD_CELLS) {
      const cell = el('div', 'bw-record-cell')
      const n = el('b', '', '0')
      cell.append(n, el('span', '', name))
      cells.append(cell)
      this.recordNums.push(n)
    }
    this.boardRecord.append(el('div', 'bw-record-head', 'Your record'), cells)
    this.boardMine.className = 'bw-board-mine'
    this.boardHint.className = 'bw-board-hint'
    this.board.title = 'Players (hold Tab)'
    keepTaps(this.board)
    this.board.addEventListener('click', e => {
      e.stopPropagation()
      this.listPinned = !this.listPinned
      this.paintList()
    })
    // the clock, top middle: what comes next and when (before the match: its start and the players)
    this.clockEl.append(this.clockLabel, this.clockTime, this.clockSub, this.clockSeats, this.clockJoin)
    this.clockLabel.className = 'bw-clock-label'
    this.clockTime.className = 'bw-clock-time'
    this.clockSub.className = 'bw-clock-sub'
    this.clockSeats.className = 'bw-seats'
    this.clockJoin.className = 'bw-clock-join'
    // the feed, the title, the death screen
    this.feedEl.className = 'bw-feed'
    this.titleEl.className = 'bw-title hidden'
    this.titleEl.append(this.titleBig, this.titleSmall)
    this.titleBig.className = 'bw-title-big'
    this.titleSmall.className = 'bw-title-small'
    this.deathEl.className = 'bw-death hidden'
    this.deathEl.append(this.deathBig, this.deathSmall)
    this.deathBig.className = 'bw-death-big'
    this.deathSmall.className = 'bw-death-small'
    // the players' list
    this.listEl.className = 'bw-list hidden'
    this.listEl.append(this.listHead, this.listRows, this.listFoot)
    this.listHead.className = 'bw-list-head'
    this.listRows.className = 'bw-list-rows'
    this.listFoot.className = 'bw-list-foot'
    // the Shop button (touch and mouse)
    this.shopBtn.type = 'button'
    this.shopBtn.className = 'bw-shop-btn hidden'
    this.shopBtn.innerHTML = '<i class="bw-shop-icon"></i><span>Shop</span>'
    this.shopBtn.title = 'The shop (or right-click the stand on your island)'
    keepTaps(this.shopBtn)
    this.shopBtn.addEventListener('click', e => {
      e.stopPropagation()
      this.openShop()
    })
    this.buildShop()
    this.buildRoom()
    // the board, the Shop and Room buttons and the feed in one column at the top right
    const side = el('div', 'bw-side')
    side.append(this.board, this.shopBtn, this.roomBtn, this.feedEl)
    this.root.append(side, this.clockEl, this.titleEl, this.deathEl, this.listEl)
    document.body.append(this.root, this.shopEl, this.roomEl)
    host.onInventory(() => this.shopOpen && this.paintShop())
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && this.shopOpen) this.closeShop()
      if (e.key === 'Tab' && this.shown && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) {
        // (the list while it is held; never the browser's focus moving)
        e.preventDefault()
        if (!this.tabHeld) {
          this.tabHeld = true
          this.paintList()
        }
      }
    })
    document.addEventListener('keyup', e => {
      if (e.key === 'Tab' && this.tabHeld) {
        this.tabHeld = false
        this.paintList()
      }
    })
    // (a lost focus never leaves the list stuck open)
    window.addEventListener('blur', () => {
      if (!this.tabHeld) return
      this.tabHeld = false
      this.paintList()
    })
  }

  private r: BwRules
  private root = el('div')
  private board = el('div')
  /**
   * The board's title: the game's name in blocks (index.html #bw-logo, as on the loading screens: Pixelify
   * Sans's B reads as a G), under it the match type, which comes with the state (hidden until it does)
   */
  private boardTitle = el('div', 'bw-board-title')
  private boardModeLine = el('div', 'ls-tag bw-board-mode hidden')
  /** the map's name, in its colour */
  private boardMap = el('div')
  private boardMode = el('span')
  private boardGens = el('div')
  private gemD = el('span')
  private gemJ = el('span')
  private boardRecord = el('div')
  private recordNums: HTMLElement[] = []
  /** the clock (top middle): its line, the time, the line under it */
  private clockEl = el('div', 'bw-clock hidden')
  private clockLabel = el('div')
  private clockTime = el('div')
  private clockSub = el('div')
  /** before the match: a seat for every place in it, lit as players come in (the newest pops in), and who just came */
  private clockSeats = el('div')
  private clockJoin = el('div')
  private seatsMax = 0
  private seatNames: Set<string> | null = null
  private joinUntil = 0
  private boardTeams = el('div')
  private boardMine = el('div')
  private boardHint = el('div')
  private feedEl = el('div')
  private titleEl = el('div')
  private titleBig = el('div')
  private titleSmall = el('div')
  private deathEl = el('div')
  private deathBig = el('div')
  private deathSmall = el('div')
  private listEl = el('div')
  private listHead = el('div')
  private listRows = el('div')
  private listFoot = el('div')
  private shopBtn = el('button')
  private shown = false
  private state: BwState | null = null
  /** when the state came (ms): the clocks count down from it */
  private stateAt = 0
  private timer: ReturnType<typeof setInterval> | null = null
  private titleTimer: ReturnType<typeof setTimeout> | null = null
  /** dead, waiting to come back (or to watch): until (ms; 0 none) */
  private deadUntil = 0
  private dead = false
  /** the players' list: Tab held, or opened with a tap on the board */
  private tabHeld = false
  private listPinned = false
  /** this match's end is in the record already */
  private recorded = false
  private record = loadRecord()
  private labels: BwLabels | null = null
  /** the labels' texts now (written again only when they change) */
  private labelText: string[] = []

  /** on screen (a BedWars room in play) or away */
  setShown(on: boolean) {
    if (on === this.shown) return
    this.shown = on
    this.root.classList.toggle('hidden', !on)
    if (!on) {
      this.closeShop()
      this.closeRoom()
      this.labels?.clear()
      this.labelText.length = 0
      if (this.timer) clearInterval(this.timer)
      this.timer = null
      return
    }
    this.timer ??= setInterval(() => this.tick(), 1000)
  }

  /** out of the room: everything forgotten */
  reset() {
    this.state = null
    this.dead = false
    this.deadUntil = 0
    this.listPinned = false
    this.recorded = false
    this.feedEl.textContent = ''
    this.titleEl.classList.add('hidden')
    this.deathEl.classList.add('hidden')
    this.closeShop()
    this.roomShown = false
    this.paintRoom()
    this.paintBoard()
    this.paintSeats()
    this.paintList()
    this.setShown(false)
    // (the host frees the labels' mesh when the room is left: new ones next time)
    this.labels = null
  }

  /** a message from the match */
  handle(raw: unknown) {
    const m = raw as BwMessage
    switch (m.k) {
      case 'state':
        this.state = m
        this.stateAt = performance.now()
        if (m.phase === 'ended') this.keepRecord(m)
        else this.recorded = false
        this.paintBoard()
        this.paintSeats()
        this.paintList()
        this.paintLabels()
        this.host.signs(m.layout)
        this.sayInPlay()
        this.paintRoom()
        if (this.shopOpen) this.paintShop()
        break
      case 'title':
        this.title(m.t, m.s ?? '', m.c, m.ms ?? 2000)
        break
      case 'feed':
        this.feed(m.text, m.c)
        break
      case 'dead':
        this.dead = true
        this.closeShop()
        this.deadUntil = m.left > 0 ? performance.now() + m.left * 1000 : 0
        this.deathBig.textContent = m.final ? 'ELIMINATED!' : 'YOU DIED!'
        this.paintDeath(m.final)
        this.deathEl.classList.remove('hidden')
        this.sayInPlay()
        break
      case 'start':
      case 'respawn':
        this.revived()
        this.host.respawn(m.x, m.y, m.z, m.yaw)
        break
      case 'warp':
        this.host.warp(m.x, m.y, m.z)
        break
      case 'fx':
        this.host.fx(m.f, m.x, m.y, m.z)
        break
      case 'map':
        // another map: made new here, and named big
        this.host.newMap(m.map, m.layout)
        this.title(this.r.BW_MAPS[m.map]?.toUpperCase() ?? 'NEW MAP', 'New map!', this.r.BW_MAP_CSS[m.map], 2600)
        break
      case 'reset':
        this.revived()
        // (a private room's next match: its host gets the panel again)
        this.roomShown = false
        this.listPinned = false
        this.feedEl.textContent = ''
        this.host.resync()
        this.host.respawn(m.x, m.y, m.z)
        break
      case 'spectate':
        this.revived()
        this.host.spectate(m.x, m.y, m.z)
        this.title('SPECTATING', 'Fly around and watch the match', '#cfd8e3', 2500)
        break
      case 'buy':
        this.shopMsg.textContent = m.msg
        this.shopMsg.classList.toggle('bad', !m.ok)
        this.host.sound(m.ok ? 'buy' : 'deny')
        break
      case 'sound':
        this.host.sound(m.s)
        break
    }
  }

  private revived() {
    this.dead = false
    this.deadUntil = 0
    this.deathEl.classList.add('hidden')
    this.sayInPlay()
  }

  /** the team and whether the player plays now go to the game (blows, building, the shop) */
  private sayInPlay() {
    const s = this.state
    const inPlay = !!s && s.phase === 'playing' && s.team > 0 && !s.out && !this.dead
    this.host.setInPlay(s?.team ?? 0, inPlay)
    this.shopBtn.classList.toggle('hidden', !inPlay)
    if (!inPlay) this.closeShop()
  }

  private title(big: string, small: string, color: string | undefined, ms: number) {
    this.titleBig.textContent = big
    this.titleBig.style.color = color ?? ''
    this.titleSmall.textContent = small
    this.titleEl.classList.remove('hidden')
    // (the pop again for every title: the class back on a frame later, no layout read)
    this.titleEl.classList.remove('pop')
    requestAnimationFrame(() => this.titleEl.classList.add('pop'))
    if (this.titleTimer) clearTimeout(this.titleTimer)
    this.titleTimer = setTimeout(() => this.titleEl.classList.add('hidden'), ms)
  }

  private feed(text: string, color?: string) {
    const line = el('div', 'bw-feed-line', text)
    if (color) line.style.borderLeftColor = color
    this.feedEl.append(line)
    while (this.feedEl.childElementCount > FEED_MAX) this.feedEl.firstElementChild?.remove()
    setTimeout(() => line.remove(), FEED_MS)
  }

  /** once a second: the clocks (only the text that changes is written) */
  private tick() {
    const s = this.state
    if (!s) return
    if (s.phase !== 'waiting' || s.left >= 0) this.paintPhase()
    if (s.phase === 'playing') {
      this.paintGens()
      this.paintLabels()
    }
    if (s.phase === 'ended' && this.listShown) this.paintListFoot()
    if (this.dead && this.deadUntil) this.paintDeath(false)
    if (this.joinUntil && performance.now() > this.joinUntil) {
      this.joinUntil = 0
      this.clockJoin.textContent = ''
    }
  }

  /** the seats under the clock before the match (waiting, starting): lit for the players in, the first the player's own */
  private paintSeats() {
    const s = this.state
    if (!s || (s.phase !== 'waiting' && s.phase !== 'starting')) {
      if (this.seatsMax) this.clockSeats.textContent = ''
      this.seatsMax = 0
      this.seatNames = null
      this.joinUntil = 0
      this.clockJoin.textContent = ''
      return
    }
    if (s.max !== this.seatsMax) {
      this.seatsMax = s.max
      this.clockSeats.textContent = ''
      for (let i = 0; i < s.max; i++) this.clockSeats.append(el('i', 'bw-seat'))
    }
    const pips = this.clockSeats.children
    for (let i = 0; i < pips.length; i++) {
      const cls = i < s.n ? (i === 0 ? 'bw-seat on me' : 'bw-seat on') : 'bw-seat'
      if (pips[i].className !== cls) pips[i].className = cls
    }
    // who came in since the last state (not those already in when the player came)
    const names = s.players.filter(p => !p.me).map(p => p.n)
    if (this.seatNames) {
      const fresh = names.filter(n => !this.seatNames!.has(n))
      if (fresh.length) {
        this.clockJoin.textContent = fresh.length === 1 ? `${fresh[0]} dropped in!` : `${fresh[0]} +${fresh.length - 1} dropped in!`
        this.joinUntil = performance.now() + 3500
      }
    }
    this.seatNames = new Set(names)
  }

  private secondsGone() {
    return (performance.now() - this.stateAt) / 1000
  }

  private paintPhase() {
    const s = this.state
    const mode = s?.mode ?? ''
    if (this.boardMode.textContent !== mode) {
      this.boardMode.textContent = mode
      this.boardModeLine.classList.toggle('hidden', !mode)
    }
    const map = s ? `Map · ${this.r.BW_MAPS[s.map] ?? this.r.BW_MAPS[0]}` : ''
    if (this.boardMap.textContent !== map) {
      this.boardMap.textContent = map
      this.boardMap.style.color = s ? (this.r.BW_MAP_CSS[s.map] ?? '') : ''
    }
    // the clock: what it counts to (in the colour of what comes: style.css .bw-clock.<kind>), the time big, and
    // before the match the players under it; the last ten seconds beat (hot)
    let kind = 'wait'
    let label = ''
    let time = ''
    let sub = ''
    let hot = false
    if (s) {
      const left = Math.max(0, Math.ceil(s.left - this.secondsGone()))
      // (with bots on the match starts on time all the same: the bots fill the empty seats)
      if (s.phase === 'waiting' && s.priv) {
        label = 'Private room'
        time = `${s.n}/${s.max}`
        sub = 'players in the room'
      } else if (s.phase === 'waiting' && s.left >= 0) {
        label = 'Starting in'
        time = clock(left)
        sub = `${s.n}/${s.max} players`
        hot = left <= 10
      } else if (s.phase === 'waiting') {
        label = 'Waiting for players'
        time = `${s.n}/${s.max}`
        sub = `A match needs ${s.need}`
      } else if (s.phase === 'starting') {
        kind = 'go'
        label = 'Get ready'
        time = clock(left)
        sub = `${s.n}/${s.max} players`
        hot = left <= 10
      } else if (s.phase === 'playing') {
        const t = Math.max(0, s.nextIn - this.secondsGone())
        kind = !s.next ? 'over' : s.next.startsWith('Diamond') ? 'diamond' : s.next.startsWith('Jade') ? 'jade' : s.next.startsWith('Beds') ? 'beds' : 'over'
        label = s.next ? `${s.next} in` : 'Fight!'
        time = s.next ? clock(t) : ''
        hot = !!s.next && t <= 10
      } else {
        kind = 'end'
        label = s.priv ? 'Waiting room in' : 'Back to the lobby in'
        time = clock(left)
      }
    }
    const cls = `bw-clock ${kind}${hot ? ' hot' : ''}${s ? '' : ' hidden'}`
    if (this.clockEl.className !== cls) this.clockEl.className = cls
    if (this.clockLabel.textContent !== label) this.clockLabel.textContent = label
    if (this.clockTime.textContent !== time) this.clockTime.textContent = time
    if (this.clockSub.textContent !== sub) this.clockSub.textContent = sub
  }

  /** the next diamond and jade in (s): the server's clocks, counted down here between its messages */
  private gensIn() {
    const s = this.state!
    const gone = this.secondsGone()
    const dEvery = this.r.DIAMOND_EVERY[Math.min(this.r.DIAMOND_EVERY.length - 1, s.dl - 1)]
    const jEvery = this.r.JADE_EVERY[Math.min(this.r.JADE_EVERY.length - 1, s.jl - 1)]
    // (the clocks start again when one is made: count on round)
    const d = (((s.dIn - gone) % dEvery) + dEvery) % dEvery
    const j = (((s.jIn - gone) % jEvery) + jEvery) % jEvery
    return { d: Math.ceil(d), j: Math.ceil(j) }
  }

  private paintGens() {
    const s = this.state
    const on = !!s && s.phase === 'playing'
    let d = ''
    let j = ''
    if (on) {
      const g = this.gensIn()
      d = `${roman(s.dl)} · ${clock(g.d)}`
      j = `${roman(s.jl)} · ${clock(g.j)}`
    }
    if (this.gemD.textContent !== d) this.gemD.textContent = d
    if (this.gemJ.textContent !== j) this.gemJ.textContent = j
    if (this.boardGens.classList.contains('hidden') === on) this.boardGens.classList.toggle('hidden', !on)
  }

  /** the labels over the generators: their level and clock (only while a match is on) */
  private paintLabels() {
    const s = this.state
    if (!s || s.phase !== 'playing') {
      if (this.labelText.length) {
        this.labels?.clear()
        this.labelText.length = 0
      }
      return
    }
    this.labels ??= this.host.labels()
    const g = this.gensIn()
    let i = 0
    const put = (text: string, color: string, at: { x: number; y: number; z: number }) => {
      if (this.labelText[i] !== text) {
        this.labelText[i] = text
        this.labels!.set(i, text, color, at.x, at.y + 2.4, at.z)
      }
      i++
    }
    for (const at of this.r.bwDiamondGens(this.r.bwLayout(s.layout))) put(`Diamond ${roman(s.dl)} · ${g.d}s`, '#5ee8e8', at)
    for (const at of this.r.JADE_GENS) put(`Jade ${roman(s.jl)} · ${g.j}s`, '#4cd964', at)
  }

  private paintBoard() {
    this.paintPhase()
    this.paintGens()
    const s = this.state
    this.boardTeams.textContent = ''
    const playing = !!s && (s.phase === 'playing' || s.phase === 'ended')
    // (more than four teams: two columns)
    const many = !!s && playing && s.teams.length > 4
    if (this.boardTeams.classList.contains('many') !== many) this.boardTeams.classList.toggle('many', many)
    // (the colours along the board's top: the map's four or eight teams)
    const eight = !!s && s.layout === 8
    if (this.board.classList.contains('l8') !== eight) this.board.classList.toggle('l8', eight)
    // (in play: a phone held sideways leaves the map's tag out, style.css)
    if (this.board.classList.contains('play') !== playing) this.board.classList.toggle('play', playing)
    if (s && playing) {
      for (const v of s.teams) {
        const t = this.r.teamDef(v.id)
        if (!t) continue
        // the team's bed in its colour (faded once it is broken), its name, then the bed's state
        const row = el('div', 'bw-team' + (v.alive === 0 ? ' out' : '') + (v.bed ? '' : ' nobed') + (v.id === s.team ? ' mine' : ''))
        row.style.setProperty('--c', t.css)
        const ico = BED_ICON.cloneNode(true) as SVGSVGElement
        ico.style.color = t.css
        const name = el('span', 'bw-team-name', t.name)
        name.style.color = t.css
        const bed = el('span', v.bed ? 'bw-bed ok' : v.alive > 0 ? 'bw-bed alive' : 'bw-bed gone', v.bed ? '✔' : v.alive > 0 ? String(v.alive) : '✘')
        bed.title = v.bed ? 'Bed standing' : v.alive > 0 ? 'Bed gone: players left' : 'Out'
        row.append(ico, name, bed)
        if (v.id === s.team && !many) row.append(el('span', 'bw-you', 'YOU'))
        this.boardTeams.append(row)
      }
    }
    // the player's team's upgrades, in short
    let mine = ''
    if (s && s.phase === 'playing' && s.team > 0) {
      const u = s.up
      const bits: string[] = []
      if (u.sharp) bits.push('Sharp')
      if (u.armor) bits.push(`Ward ${roman(u.armor)}`)
      if (u.haste) bits.push(`Haste ${roman(u.haste)}`)
      if (u.forge) bits.push(`Forge ${roman(u.forge)}`)
      if (u.heal) bits.push('Pool')
      if (u.trap) bits.push(`Traps ${u.trap}`)
      mine = bits.join(' · ')
    }
    if (this.boardMine.textContent !== mine) this.boardMine.textContent = mine
    // before a match: the player's record (only the numbers that changed are written)
    const before = !s || s.phase === 'waiting' || s.phase === 'starting'
    if (this.boardRecord.classList.contains('hidden') === before) this.boardRecord.classList.toggle('hidden', !before)
    if (before) {
      for (let i = 0; i < RECORD_CELLS.length; i++) {
        const n = String(this.record[RECORD_CELLS[i]])
        if (this.recordNums[i].textContent !== n) this.recordNums[i].textContent = n
      }
    }
    let hint = ''
    if (s?.priv && s.phase === 'waiting')
      hint = s.priv.host ? `You are the host: open Room${TOUCH ? '' : ' (R)'} to start` : `Waiting for ${s.priv.hostName || 'the host'} to start`
    else if (!s || s.phase === 'waiting') {
      hint = s && s.left >= 0 ? 'Bots fill the empty seats if no more players come' : `A match needs ${s?.need ?? 2} players`
    } else if (s.phase === 'starting') hint = 'Get ready! Teams are picked at the start'
    else if (s.out) hint = 'You are out: watching'
    else if (s.phase === 'playing') hint = 'Protect your bed, break the others! (Tab: players)'
    if (this.boardHint.textContent !== hint) this.boardHint.textContent = hint
  }

  private paintDeath(final: boolean) {
    if (final || !this.deadUntil) {
      this.deathSmall.textContent = final ? 'Your bed was gone. You can watch the rest of the match.' : ''
      return
    }
    const left = Math.max(0, Math.ceil((this.deadUntil - performance.now()) / 1000))
    this.deathSmall.textContent = `Respawning in ${left}...`
  }

  // ------------------------------------------------------------ the players' list, the end of a match

  private get listShown() {
    const s = this.state
    return this.shown && !!s && (s.phase === 'playing' || s.phase === 'ended') && (this.tabHeld || this.listPinned || s.phase === 'ended')
  }

  /** everyone by team: kills, final kills, beds; at the end the winners on top (written when it is shown) */
  private paintList() {
    const on = this.listShown
    this.listEl.classList.toggle('hidden', !on)
    if (!on) return
    const s = this.state!
    const ended = s.phase === 'ended'
    const win = this.r.teamDef(s.winner)
    this.listHead.textContent = ended ? (win ? `${win.name} team wins!` : 'Nobody wins this time') : 'Players'
    this.listHead.style.color = ended && win ? win.css : ''
    this.listRows.textContent = ''
    const head = el('div', 'bw-row bw-row-head')
    head.append(el('span', 'bw-row-name', 'Player'), el('span', 'bw-row-n', 'Kills'), el('span', 'bw-row-n', 'Finals'), el('span', 'bw-row-n', 'Beds'))
    this.listRows.append(head)
    // by team (the winners first at the end), the best first in each
    const teams = s.teams.map(t => t.id).sort((a, b) => (ended ? Number(b === s.winner) - Number(a === s.winner) : 0) || a - b)
    const best = ended ? [...s.players].sort((a, b) => score(b) - score(a))[0] : undefined
    for (const id of teams) {
      const t = this.r.teamDef(id)
      if (!t) continue
      for (const p of s.players.filter(q => q.t === id).sort((a, b) => score(b) - score(a))) {
        const row = el('div', 'bw-row' + (p.out ? ' out' : '') + (p.me ? ' me' : ''))
        const name = el('span', 'bw-row-name')
        const dot = el('i', 'bw-team-dot')
        dot.style.background = t.css
        name.append(dot, document.createTextNode(` ${p.n}${best && best === p && score(p) > 0 ? '  ★' : ''}`))
        row.append(name, el('span', 'bw-row-n', String(p.k)), el('span', 'bw-row-n', String(p.f)), el('span', 'bw-row-n', String(p.b)))
        this.listRows.append(row)
      }
    }
    const watching = s.players.filter(p => !p.t)
    if (watching.length) this.listRows.append(el('div', 'bw-row-watch', `Watching: ${watching.map(p => p.n).join(', ')}`))
    this.paintListFoot()
  }

  private paintListFoot() {
    const s = this.state
    let text = ''
    if (s?.phase === 'ended') {
      const me = s.players.find(p => p.me)
      text = `${me && me.t ? `You: ${me.k} kills, ${me.f} finals, ${me.b} beds. ` : ''}Back to the lobby in ${Math.max(0, Math.ceil(s.left - this.secondsGone()))}s`
    } else if (s) text = this.listPinned ? 'Tap the board to close' : 'Hold Tab'
    if (this.listFoot.textContent !== text) this.listFoot.textContent = text
  }

  /** a match ended with the player in it: into their record (once) */
  private keepRecord(s: BwState) {
    if (this.recorded) return
    this.recorded = true
    const me = s.players.find(p => p.me)
    if (!me || !me.t) return
    const r = this.record
    r.games++
    if (s.winner && me.t === s.winner) r.wins++
    r.kills += me.k
    r.finals += me.f
    r.beds += me.b
    try {
      localStorage.setItem(STATS_KEY, JSON.stringify(r))
    } catch {
      // (private browsing: kept for this visit only)
    }
  }

  // ------------------------------------------------------------ a private room's panel

  private roomBtn = el('button')
  private roomEl = el('div')
  private roomOpen = false
  /** the panel opened by itself for this room's host already (once while it waits; again after a match) */
  private roomShown = false
  private roomTimer: ReturnType<typeof setTimeout> | null = null
  private roomCode = el('div', 'bw-room-big')
  private roomPin = el('div', 'bw-room-big')
  private roomCopy = el('button', 'button bw-room-copy', 'Copy')
  private roomPlayers = el('div', 'bw-room-players')
  private roomHostBox = el('div', 'bw-room-host')
  private roomSizes: HTMLButtonElement[] = []
  private roomMaps: HTMLButtonElement[] = []
  private roomBots = el('input')
  private roomStart = el('button')
  private roomNote = el('div', 'bw-room-note')

  /** in a private room (its panel can open) */
  get hasRoom() {
    return !!this.state?.priv
  }
  get isRoomOpen() {
    return this.roomOpen
  }

  private buildRoom() {
    this.roomBtn.type = 'button'
    this.roomBtn.className = 'bw-room-btn hidden'
    this.roomBtn.innerHTML = '<i class="bw-lock"></i><span>Room</span>'
    this.roomBtn.title = 'The private room: its code and PIN, the settings and Start (R)'
    keepTaps(this.roomBtn)
    this.roomBtn.addEventListener('click', e => {
      e.stopPropagation()
      this.openRoom()
    })
    this.roomEl.className = 'bw-shop bw-room hidden'
    const box = el('div', 'bw-shop-box bw-room-box')
    box.setAttribute('role', 'dialog')
    box.setAttribute('aria-modal', 'true')
    const head = el('div', 'bw-shop-head')
    const close = el('button', 'button bw-shop-close', '✕')
    close.type = 'button'
    close.title = 'Close (R or Esc)'
    close.addEventListener('click', () => this.closeRoom())
    head.append(el('div', 'bw-shop-title bw-room-title', 'PRIVATE ROOM'), el('div', 'bw-room-gap'), close)
    // the code and the PIN, big: read out or copied for friends
    const ids = el('div', 'bw-room-ids')
    const code = el('div', 'bw-room-id')
    code.append(el('span', 'bw-room-label', 'CODE'), this.roomCode)
    const pin = el('div', 'bw-room-id')
    pin.append(el('span', 'bw-room-label', 'PIN'), this.roomPin)
    this.roomCopy.type = 'button'
    this.roomCopy.title = 'Copy the code and PIN to send to friends'
    this.roomCopy.addEventListener('click', () => this.copyRoom())
    ids.append(code, pin, this.roomCopy)
    // the host's settings (everyone sees them; only the host changes them, while the room waits)
    const sizes = el('div', 'bw-room-sizes')
    for (const s of this.host.sizes) {
      const b = el('button', 'bw-tab bw-room-size', s.name)
      b.type = 'button'
      b.style.setProperty('--mode', s.css)
      b.title = `${s.teams} teams of ${s.team}`
      b.addEventListener('click', () => this.setRoom(s, undefined))
      sizes.append(b)
      this.roomSizes.push(b)
    }
    const sw = el('label', 'bw-room-switch')
    this.roomBots.type = 'checkbox'
    this.roomBots.addEventListener('change', () => this.setRoom(undefined, this.roomBots.checked))
    sw.append(this.roomBots, el('i', 'bw-room-knob'), el('span', '', 'Fill empty seats with bots'))
    // the map: one picked for every match, or a new one at random each time
    const maps = el('div', 'bw-room-sizes bw-room-maps')
    this.r.BW_MAPS.forEach((name, i) => this.roomMaps.push(this.mapButton(maps, name, i, this.r.BW_MAP_CSS[i])))
    this.roomMaps.push(this.mapButton(maps, 'Random', -1, '#cfd8e3'))
    this.roomHostBox.append(el('div', 'bw-room-label', 'MATCH TYPE'), sizes, el('div', 'bw-room-label', 'MAP'), maps, sw)
    this.roomStart.type = 'button'
    this.roomStart.className = 'bw-room-start'
    this.roomStart.addEventListener('click', () => {
      if (!this.roomStart.disabled) this.host.start()
    })
    box.append(head, ids, this.roomPlayers, this.roomHostBox, this.roomStart, this.roomNote)
    keepTaps(box)
    this.roomEl.append(box)
    keepTaps(this.roomEl)
    // a tap outside the box closes it
    this.roomEl.addEventListener('click', e => e.target === this.roomEl && this.closeRoom())
  }

  private mapButton(box: HTMLElement, name: string, map: number, css: string) {
    const b = el('button', 'bw-tab bw-room-size bw-room-map', name)
    b.type = 'button'
    b.style.setProperty('--mode', css)
    b.dataset.map = String(map)
    b.title = map < 0 ? 'A new map at random for every match' : `Play on ${name}`
    b.addEventListener('click', () => this.setRoom(undefined, undefined, map))
    box.append(b)
    return b
  }

  /** the host changed the match type (team size, teams), the bots or the map (the server answers with the state) */
  private setRoom(type: { team: number; teams: number } | undefined, bots: boolean | undefined, map?: number) {
    const s = this.state
    const p = s?.priv
    if (!s || !p?.host || s.phase !== 'waiting') return
    this.host.roomSettings(type?.team ?? p.team, type?.teams ?? p.teams, bots ?? p.bots, map ?? p.map)
  }

  private copyRoom() {
    const p = this.state?.priv
    if (!p) return
    const said = (t: string) => {
      this.roomCopy.textContent = t
      setTimeout(() => (this.roomCopy.textContent = 'Copy'), 1600)
    }
    const text = `Join my Bed Battles private room! Code ${p.code} · PIN ${p.pin}`
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(() => said('Copied!'), () => said('Read it out'))
    else said('Read it out')
  }

  openRoom() {
    if (!this.state?.priv || this.roomOpen || !this.shown) return
    this.closeShop()
    this.roomOpen = true
    this.paintRoom()
    this.roomEl.classList.remove('hidden')
    this.host.release()
  }

  closeRoom() {
    if (this.roomTimer) clearTimeout(this.roomTimer)
    this.roomTimer = null
    if (!this.roomOpen) return
    this.roomOpen = false
    this.roomEl.classList.add('hidden')
    if (this.host.playing()) this.host.grab()
  }

  /** the Room button and the panel as the state says (only the text that changed is written) */
  private paintRoom() {
    const s = this.state
    const p = s?.priv
    const inPlay = !!s && s.phase === 'playing' && s.team > 0 && !s.out
    this.roomBtn.classList.toggle('hidden', !p || inPlay)
    if (!s || !p) {
      this.closeRoom()
      return
    }
    // the match on its way: out of the way
    if (s.phase === 'starting' || inPlay) this.closeRoom()
    // the host, the room waiting: the panel comes up by itself (a moment after coming in: the mouse was
    // just taken into the game)
    if (!this.roomShown && p.host && s.phase === 'waiting' && this.shown && !this.roomOpen) {
      this.roomShown = true
      this.roomTimer = setTimeout(() => {
        this.roomTimer = null
        const now = this.state
        if (now?.priv?.host && now.phase === 'waiting' && !this.dead && this.host.playing()) this.openRoom()
      }, 700)
    }
    if (!this.roomOpen) return
    if (this.roomCode.textContent !== p.code) this.roomCode.textContent = p.code
    if (this.roomPin.textContent !== p.pin) this.roomPin.textContent = p.pin
    this.roomPlayers.textContent = `${s.n} / ${s.max} players · ${p.teams} teams of ${p.team} · bots ${p.bots ? 'on' : 'off'} · ${p.map < 0 ? 'random maps' : (this.r.BW_MAPS[p.map] ?? '')}`
    const edit = p.host && s.phase === 'waiting'
    this.roomSizes.forEach((b, i) => {
      b.classList.toggle('on', this.host.sizes[i].team === p.team && this.host.sizes[i].teams === p.teams)
      b.disabled = !edit
    })
    for (const b of this.roomMaps) {
      b.classList.toggle('on', Number(b.dataset.map) === p.map)
      b.disabled = !edit
    }
    this.roomBots.checked = p.bots
    this.roomBots.disabled = !edit
    this.roomHostBox.classList.toggle('locked', !edit)
    let label = 'Start Match'
    let can = false
    let note = ''
    if (s.phase === 'waiting') {
      if (p.host) {
        can = p.bots || s.n >= 2
        note = !can
          ? 'Waiting for friends: share the code and PIN, or turn the bots on'
          : p.bots
            ? `Bots fill ${p.teams === 8 ? 'eight' : 'four'} teams of ${p.team} at the start`
            : `${s.n} players: ${teamsFor(s.n, p.team, p.teams)} teams`
      } else note = `Waiting for ${p.hostName || 'the host'} to start the match`
    } else if (s.phase === 'starting') {
      label = 'Starting...'
      note = 'Get ready!'
    } else if (s.phase === 'playing') {
      label = 'Match running'
      note = 'Friends who come in now watch until the next match'
    } else {
      label = 'Match over'
      note = 'The next match is in this room'
    }
    if (this.roomStart.textContent !== label) this.roomStart.textContent = label
    this.roomStart.disabled = !can
    this.roomStart.classList.toggle('hidden', !p.host)
    if (this.roomNote.textContent !== note) this.roomNote.textContent = note
  }

  // ------------------------------------------------------------ the shop

  private shopEl = el('div')
  private shopGrid = el('div')
  private shopTabs = el('div')
  private shopPurse = el('div')
  private shopMsg = el('div')
  private tab: ShopTab = 'blocks'
  private tabButtons: HTMLButtonElement[] = []
  private shopOpen = false
  /** each entry's card (made once), by its place in SHOP */
  private cards: { card: HTMLButtonElement; price: HTMLElement; note: HTMLElement; img: HTMLImageElement }[] = []
  /** each team upgrade's card, by its place in UPGRADES */
  private upCards: { card: HTMLButtonElement; name: HTMLElement; price: HTMLElement; note: HTMLElement; desc: HTMLElement }[] = []

  get isShopOpen() {
    return this.shopOpen
  }

  private buildShop() {
    this.shopEl.className = 'bw-shop hidden'
    const box = el('div', 'bw-shop-box')
    box.setAttribute('role', 'dialog')
    box.setAttribute('aria-modal', 'true')
    const head = el('div', 'bw-shop-head')
    const close = el('button', 'button bw-shop-close', '✕')
    close.type = 'button'
    close.title = 'Close (Esc)'
    close.addEventListener('click', () => this.closeShop())
    head.append(el('div', 'bw-shop-title', 'SHOP'), this.shopPurse, close)
    this.shopPurse.className = 'bw-purse'
    this.shopTabs.className = 'bw-tabs'
    for (const t of this.r.SHOP_TABS) {
      const b = el('button', 'bw-tab' + (t.id === 'upgrades' ? ' bw-tab-up' : ''), t.name)
      b.type = 'button'
      b.dataset.tab = t.id
      this.tabButtons.push(b)
      b.addEventListener('click', () => {
        this.tab = t.id
        this.paintShop()
      })
      this.shopTabs.append(b)
    }
    this.shopGrid.className = 'bw-grid'
    this.r.SHOP.forEach((e, i) => {
      const card = el('button', 'bw-card')
      card.type = 'button'
      const img = el('img', 'bw-card-icon')
      img.alt = ''
      const name = el('div', 'bw-card-name', e.count > 1 ? `${e.name} ×${e.count}` : e.name)
      const price = el('div', 'bw-card-price', `${e.price} ${this.r.CURRENCY_NAME[e.cost]}`)
      price.style.color = this.r.CURRENCY_CSS[e.cost]
      const note = el('div', 'bw-card-note')
      card.append(img, name, price, note)
      if (e.note) card.append(el('div', 'bw-card-desc', e.note))
      if (e.ench) card.classList.add('glint')
      card.addEventListener('click', () => {
        if (card.classList.contains('locked')) {
          this.host.sound('deny')
          return
        }
        this.shopMsg.textContent = '...'
        this.shopMsg.classList.remove('bad')
        this.host.buy(i)
      })
      this.shopGrid.append(card)
      this.cards.push({ card, price, note, img })
    })
    // the team upgrades: one card each, its level and the next one's price
    for (const d of this.r.UPGRADES) {
      const card = el('button', 'bw-card bw-up hidden')
      card.type = 'button'
      const img = el('img', 'bw-card-icon')
      img.alt = ''
      img.src = this.host.icon(d.icon)
      const name = el('div', 'bw-card-name', d.name)
      const price = el('div', 'bw-card-price')
      price.style.color = this.r.CURRENCY_CSS[this.r.UPGRADE_COST]
      const note = el('div', 'bw-card-note')
      const desc = el('div', 'bw-card-desc')
      card.append(img, name, price, note, desc)
      card.addEventListener('click', () => {
        if (card.classList.contains('locked')) {
          this.host.sound('deny')
          return
        }
        this.shopMsg.textContent = '...'
        this.shopMsg.classList.remove('bad')
        this.host.upgrade(d.id)
      })
      this.shopGrid.append(card)
      this.upCards.push({ card, name, price, note, desc })
    }
    this.shopMsg.className = 'bw-shop-msg'
    box.append(head, this.shopTabs, this.shopGrid, this.shopMsg)
    keepTaps(box)
    this.shopEl.append(box)
    keepTaps(this.shopEl)
    // a tap outside the box closes it
    this.shopEl.addEventListener('click', e => e.target === this.shopEl && this.closeShop())
  }

  openShop() {
    const s = this.state
    if (!s || s.phase !== 'playing' || s.out || this.dead || this.shopOpen) return
    this.closeRoom()
    this.shopOpen = true
    this.shopMsg.textContent = 'Right-click the stand on your island, or tap Shop'
    this.shopMsg.classList.remove('bad')
    this.paintShop()
    this.shopEl.classList.remove('hidden')
    this.host.release()
  }

  closeShop() {
    if (!this.shopOpen) return
    this.shopOpen = false
    this.shopEl.classList.add('hidden')
    if (this.host.playing()) this.host.grab()
  }

  /** what the shop shows now: the tab's entries, what the player can pay, what they own already */
  private paintShop() {
    const s = this.state
    const team = s?.team ?? 0
    for (const b of this.tabButtons) b.classList.toggle('on', b.dataset.tab === this.tab)
    this.shopPurse.textContent = ''
    for (const c of this.r.CURRENCIES) {
      const n = this.host.count(c)
      const chip = el('span', 'bw-coin', `${n} ${this.r.CURRENCY_NAME[c]}`)
      chip.style.color = this.r.CURRENCY_CSS[c]
      this.shopPurse.append(chip)
    }
    this.r.SHOP.forEach((e, i) => {
      const c = this.cards[i]
      const show = e.tab === this.tab
      c.card.classList.toggle('hidden', !show)
      if (!show) return
      const item = this.r.shopItem(e, team)
      const icon = this.host.icon(item)
      if (c.img.getAttribute('src') !== icon) c.img.src = icon
      const why = s ? this.r.shopRefusal(e, s.gear) : ''
      const poor = this.host.count(e.cost) < e.price
      c.card.classList.toggle('locked', !!why)
      c.card.classList.toggle('poor', !why && poor)
      c.note.textContent = why || (poor ? `Need ${e.price - this.host.count(e.cost)} more` : '')
      c.card.title = this.host.itemName(item)
    })
    const ups = this.tab === 'upgrades'
    const have = this.host.count(this.r.UPGRADE_COST)
    this.r.UPGRADES.forEach((d, i) => {
      const c = this.upCards[i]
      c.card.classList.toggle('hidden', !ups)
      if (!ups || !s) return
      const level = s.up[d.id]
      const price = this.r.upgradePrice(d, s.up)
      const max = price < 0
      const trap = d.id === 'trap'
      c.name.textContent = trap ? `${d.name} (${level}/${d.prices.length} set)` : d.prices.length > 1 ? `${d.name} ${roman(Math.min(level + 1, d.prices.length))}` : d.name
      c.price.textContent = max ? (trap ? 'All set' : 'Bought') : `${price} ${this.r.CURRENCY_NAME[this.r.UPGRADE_COST]}`
      c.card.classList.toggle('locked', max)
      c.card.classList.toggle('poor', !max && have < price)
      c.card.classList.toggle('owned', max && !trap)
      c.note.textContent = max ? '' : have < price ? `Need ${price - have} more` : ''
      // what the next level does (bought: what it does now)
      const desc = trap ? d.levels[0] : d.levels[Math.min(level, d.levels.length - 1)]
      if (c.desc.textContent !== desc) c.desc.textContent = desc
    })
  }
}
