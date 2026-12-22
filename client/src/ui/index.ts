import FPS from './fps'
import Hotbar from './hotbar'
import Hud from './hud'
import InventoryScreen from './inventory'
import ContainerScreen from './container'
import { CHEST_SIZE } from '../../../server/src/sim/chests.ts'
import { armorTotals } from '../../../server/src/sim/combat.ts'
import EnterScreen from './enterScreen'
import { getItem } from '../items'
import { shownEffects } from '../../../server/src/sim/effects.ts'
import { installTooltips } from './tooltip'
import Control from '../control'
import Joystick, { touchActions } from './joystick'
import ChatBox from './chat'
import { fitLayout, fitLayoutNow, setGuiScale } from './layout'
import OptionsScreen from './options'
import { actionsOfEvent } from '../keybinds'
import { options, type ChangeSource, type OptionKey, type Options } from './options/store'
import { terrainUniforms } from '../voxel/material'
import { isMobile, onTouchMode } from '../utils'
import * as THREE from 'three'
import Network, { CLOSE_AFK, CLOSE_REPLACED, pinError, type JoinTarget } from '../network'
import VoxelTerrain from '../voxel'
import GameWorld from '../world'
import { boxity, type SettingKey } from '../bloxity'
import { DEFAULT_GRAPHICS, quality, qualityFromSetting } from '../bloxity/quality'
import {
  BW_MAPS,
  BW_MAP_CSS,
  BW_VIEW_CHUNKS,
  CURRENCIES,
  CURRENCY_CSS,
  CURRENCY_NAME,
  DIAMOND_EVERY,
  JADE_EVERY,
  JADE_GENS,
  SHOP,
  SHOP_TABS,
  SPECTATE_SPOT,
  TEAM_LOOKS,
  UPGRADES,
  UPGRADE_COST,
  VOID_Y,
  WAIT_SPOT,
  bwDiamondGens,
  bwLayout,
  shopItem,
  shopRefusal,
  teamDef,
  upgradePrice
} from '../../../server/src/sim/bedwars.ts'
import { LOBBY_SPAWN, LOBBY_VIEW_CHUNKS, LOBBY_VOID_Y, LOBBY_Y, lobbyPortalAt } from '../../../server/src/sim/lobby.ts'
import { LOBBY_ROOM, MENU_ORDER, MODES, PRIVATE_ROOM, PRIVATE_TYPES, modeById, type ModeDef } from '../../../server/src/sim/modes.ts'
import LobbyDecor from './lobby'
import ModeMenu from './modeMenu'
import { GEN_LOBBY } from '../../../server/src/sim/gens.ts'
import type BedWarsHud from './bedwars'
import type { BwHost, BwSoundKind } from './bedwars'
import type { BwFx } from '../../../server/src/sim/bedwars.ts'
import type { EffectName } from '../audio/effects'
import { bootDone, bootStep } from '../boot'
import { LOAD_LOGO, LOAD_SCENE, LOAD_SKY } from './loadScene'
import type { InvOp } from '../inventory'

type Spawn = { x: number; y: number; z: number }
/** the camera's turn when the lobby menu opens (it turns on from there) */
const _menuEuler = new THREE.Euler(0, 0, 0, 'YXZ')
/**
 * The lobby menu's camera: out over the void, circling the island (this far from its middle, this high over
 * its top, this fast: radians a second), looking at the monument (this high)
 */
const MENU_ORBIT = 36
const MENU_RISE = 12
const MENU_TURN = 0.05
const MENU_LOOK = 3
/**
 * A wide screen keeps the menu on the left (style.css .mode-menu): the camera looks this far left of the
 * monument so the island shows on the right. Asked once here; the browser keeps the answer (no layout read)
 */
const MENU_SIDE = 18
const menuWide = typeof matchMedia === 'function' ? matchMedia('(min-width: 960px) and (min-aspect-ratio: 4/3)') : null

/** BedWars: health comes back half a heart this often (s); hunger never runs down there */
const BW_HEAL_EVERY = 2.5
/** BedWars: name tags in the team's colour (index: team id) */
const TEAM_COLORS: readonly string[] = ['#fff', ...TEAM_LOOKS.map(t => t.css)]
/** BedWars' waiting room: (x, y, z) (feet) is in it; a player put there comes in falling from this high over it */
const inWaitRoom = (x: number, y: number, z: number) => Math.abs(y - WAIT_SPOT.y) < 0.6 && Math.abs(x - WAIT_SPOT.x) < 7 && Math.abs(z - WAIT_SPOT.z) < 7
const WAIT_DROP = 14
/** BedWars: the match's sounds, made of the game's own */
const BW_SOUNDS: Record<BwSoundKind, EffectName> = {
  bed: 'horn',
  win: 'fanfare',
  lose: 'deny',
  kill: 'levelup',
  tick: 'click',
  start: 'enchant',
  buy: 'trade',
  deny: 'deny',
  alarm: 'wail',
  boom: 'fireball',
  upgrade: 'anvil',
  warp: 'blink',
  throw: 'launch',
  fuse: 'steam',
  build: 'piston'
}

export default class UI {
  constructor(terrain: VoxelTerrain, control: Control, network: Network, world: GameWorld, renderer?: THREE.WebGLRenderer) {
    this.terrain = terrain
    this.network = network
    this.control = control
    this.world = world
    this.fps = new FPS(renderer)
    this.fps.viewChunks = () => terrain.radius
    // inventory changes go through the world: server-checked in multiplayer
    const ops = (op: InvOp) => world.invOp(op)
    this.hotbar = new Hotbar(control.inventory, ops)
    this.hud = new Hud(control.survival)
    control.inventory.onChange(() => this.hud.setArmor(armorTotals(control.inventory.equip).points))
    this.inventoryScreen = new InventoryScreen(control.inventory, ops)
    // the screen over the land being made when a world opens (no standing in an empty sky), and over a
    // long jump (respawn, gate, island) to land not drawn yet
    this.enterScreen = new EnterScreen(terrain, control)
    control.onFar = (x, z) => this.playing && this.enterScreen.showIfNeeded(x, z)
    installTooltips()
    this.chestScreen = new ContainerScreen(control.inventory, ops, {
      title: n => (n > CHEST_SIZE ? 'Large Chest' : 'Chest'),
      size: CHEST_SIZE * 2,
      slots: () => world.chest?.slots ?? null
    })
    // while the inventory or a chest is open the touch buttons shrink to a close button:
    // one class on .touch-ui, set when a screen shows or hides (a body:has(...) rule for this made the
    // browser restyle the whole page on every open and close, a 40 ms stall on phones)
    const invOpen = () => {
      const open = !!document.querySelector('.inv-screen:not(.hidden)')
      document.querySelector('.touch-ui')?.classList.toggle('inv-open', open)
      if (open !== this.invScreenOpen) this.screenToast(open)
    }
    const invWatch = new MutationObserver(invOpen)
    document.querySelectorAll('.inv-screen').forEach(el => invWatch.observe(el, { attributes: true, attributeFilter: ['class'] }))
    // burning: flames lick up the screen
    this.burnEl.className = 'burn-overlay hidden'
    document.body.appendChild(this.burnEl)
    this.joystick = new Joystick(control, (renderer?.domElement ?? document.querySelector('canvas')) as HTMLCanvasElement)
    document.body.classList.toggle('mobile', isMobile)
    // touch <-> mouse while playing (a touch screen laptop, DevTools' device toolbar): swap the controls
    onTouchMode(touch => {
      fitLayoutNow()
      if (touch) {
        // the mouse lock goes without opening the pause menu (pointerlockchange sees touch mode)
        if (document.pointerLockElement) document.exitPointerLock()
        if (this.playing) {
          this.joystick.init()
          this.joystick.setVisible(!this.menuOpen)
        }
      } else this.joystick.setVisible(false)
    })
    // the HUD fits every screen; touch controls size to it
    fitLayout()
    this.crossHair.className = 'cross-hair hidden'
    this.crossHair.innerHTML = '+'
    // the attack indicator: fills up again after each swing (hidden when ready)
    this.chargeEl.className = 'attack-charge hidden'
    this.chargeEl.appendChild(document.createElement('div'))
    this.crossHair.appendChild(this.chargeEl)
    document.body.appendChild(this.crossHair)
    this.hotbar.setVisible(false)
    this.refreshRoomButtons()

    // the boot screen is up while the game goes into a room (no title page: the user, 2026-12-16)
    boxity.screen('lobby')

    // the pause menu's Resume
    this.play?.addEventListener('click', () => {
      if (!this.playing) return
      if (isMobile) this.onPlay()
      else control.control.lock()
    })

    // the pause menu's Lobby (in a match): out of it, back to the lobby, whose portals lead to the matches
    this.bedwarsBtn?.addEventListener('click', () => void this.enter(() => this.joinLobby(), 'Lobby'))
    // (what comes before the screens are loaded waits for them: a few messages at most)
    // (and until the room's world is entered: a spawn told with the hello comes after the entering, not before)
    network.onBw = m => {
      // the match is over: everyone back to the lobby (the mouse stays in the game)
      if ((m as { k?: string }).k === 'lobby') {
        if (this.world.bedwars) void this.enter(() => this.joinLobby(), 'Lobby', true)
        return
      }
      if (this.bwHud && this.bwReady) this.bwHud.handle(m)
      else if (this.bwQueue.length < 32) this.bwQueue.push(m)
    }
    world.onShop = () => this.bwHud?.openShop()
    this.buildConnect()

    // the game opens in the lobby as it loads (no title page): the boot screen stays up while the room is
    // joined (?mode=solo|doubles|threes|fours: straight into a match of that type; Boxity's Join button,
    // ?roomId=: that room, network.join). A failure: the connect screen says why (the server's trouble:
    // tried again by itself)
    setTimeout(() => void this.enter(() => this.firstJoin()), 0)

    // the connection dropped: the connect screen, which tries again by itself; sent away (idle, another
    // tab): the connect screen says why
    network.onDisconnect = code => {
      !isMobile && control.control.unlock()
      this.leaveRoom()
      if (code === CLOSE_AFK || code === CLOSE_REPLACED) {
        const why =
          code === CLOSE_AFK
            ? `You were idle${network.afkMinutes >= 1 ? ` for ${network.afkMinutes} minute${network.afkMinutes === 1 ? '' : 's'}` : ''}, so you left the room to free your seat.`
            : 'You joined this room from another tab or device.'
        this.showConnect(why, false)
      } else this.showConnect('The connection to the match was lost.', true)
    }
    // (urgent: it shows over an open inventory too)
    network.onAfkWarn = seconds => this.toast(`You are idle: move or you will leave the world in ${seconds} s`, 2800, true)

    // ---- Options (the menu's Options... button, ui/options), kept on this device
    this.optionsScreen = new OptionsScreen({
      graphics: { choice: () => quality.choice(), current: () => quality.get().name, choose: c => quality.choose(c), default: DEFAULT_GRAPHICS },
      touchActions: { get: () => touchActions(), set: v => this.setTouchActions(v) },
      fullscreen: { get: () => this.isFullscreen(), set: on => this.setFullscreen(on) },
      // (read when the page opens: the SDK may come after the menu)
      get customizeSkin() {
        return boxity.isEmbedded() ? () => boxity.showCustomizer() : null
      },
      onOpen: () => boxity.screen('panel'),
      onClose: () => boxity.screen('menu')
    })
    this.setting?.addEventListener('click', () => this.optionsScreen.open())
    // ---- the lobby's menu (ui/modeMenu.ts): match types, Play, Join by a room's code
    this.modeMenu = new ModeMenu({
      play: mode => this.playMode(mode),
      join: (code, pin) => this.joinByCode(code, pin),
      create: (team, teams, bots) => this.createPrivate(team, teams, bots),
      walk: () => this.walkLobby(),
      options: () => this.optionsScreen.open(),
      busy: () => this.optionsScreen.isOpen || this.entering || this.joining
    })
    control.tapActions = touchActions() === 'tap'
    // what each option does: now, and whenever one changes
    const applyOptions = (o: Readonly<Options>, changed: readonly OptionKey[] | null, from: ChangeSource) => {
      const has = (k: OptionKey) => !changed || changed.includes(k)
      if (has('fov')) control.setFov(o.fov)
      if (has('gui')) setGuiScale(o.gui)
      if (has('showFps')) this.fps.setVisible(o.showFps)
      if (has('master')) control.audio.setMasterVolume(o.master / 100)
      if (has('music')) {
        control.audio.setMusicVolume(o.music / 100)
        control.audio.setDisabled(o.music === 0)
      }
      if (has('sfx')) control.audio.setEffectsVolume(o.sfx / 100)
      if (has('sensitivity')) control.control.pointerSpeed = o.sensitivity / 100
      if (has('invert')) control.control.invertY = o.invert
      if (has('chat')) this.chat.setShown(this.playing && this.network.connected && o.chat && this.ownChat())
      // the player's own changes go to Boxity's settings as well (Boxity's own come in as 'boxity')
      if (!changed || from !== 'player') return
      const out: Partial<Record<SettingKey, number | boolean>> = {}
      if (has('master')) out.master_volume = o.master
      if (has('music')) out.music_volume = o.music
      if (has('showFps')) out.show_fps = o.showFps
      if (has('sensitivity')) out.camera_sensitivity = o.sensitivity / 100
      if (has('chat')) out.enable_chat = o.chat
      if (Object.keys(out).length) boxity.setSetting(out)
    }
    applyOptions(options.get(), null, 'player')
    options.onChange(applyOptions)

    // quality preset (auto-detect, Boxity graphics_quality, or FPS drop) sets the view distance
    // a soft click for every button
    document.addEventListener('click', e => {
      if ((e.target as HTMLElement | null)?.closest?.('.button, button')) control.audio.playEffect('click')
    })
    this.terrain.regionRebuilds = quality.get().regionRebuilds
    this.terrain.setGrass(quality.get().grass)
    this.terrain.setFlowers3d(quality.get().flowers3d)
    this.terrain.setLod(quality.get().lodChunks)
    quality.onChange(p => {
      terrainUniforms.uPlantFar.value = p.plantDistance
      this.terrain.setGrass(p.grass)
      this.terrain.setFlowers3d(p.flowers3d)
      this.terrain.setLod(p.lodChunks)
      this.terrain.regionRebuilds = p.regionRebuilds
      this.terrain.setRadius(this.terrain.radius, p.meshMargin)
      this.applyDistance()
      this.optionsScreen?.levelChanged()
    })

    // ---- Boxity settings (strings) -> game
    boxity.onSetting.on(({ key, value }) => {
      switch (key) {
        case 'master_volume':
          options.set({ master: Math.round(parseFloat(value) || 0) }, 'boxity')
          break
        case 'music_volume':
          options.set({ music: Math.round(parseFloat(value) || 0) }, 'boxity')
          break
        case 'graphics_quality':
          quality.set(qualityFromSetting(value))
          break
        case 'show_fps':
          options.set({ showFps: value === 'true' }, 'boxity')
          break
        case 'camera_sensitivity': {
          // Boxity: 0.1 - 5 (a multiplier); the options: 10 - 300 %
          const s = parseFloat(value)
          options.set({ sensitivity: Number.isFinite(s) ? Math.round(s * 100) : 100 }, 'boxity')
          break
        }
        case 'enable_chat':
          options.set({ chat: value !== 'false' }, 'boxity')
          break
        case 'fullscreen':
          this.boxityFullscreen = value === 'true'
          boxity.requestFullscreen(this.boxityFullscreen)
          this.optionsScreen.refresh()
          break
      }
    })

    // ---- Boxity auth: the ONE subscription drives the whole auth UI
    boxity.onUser.on(user => this.renderPlayer(user))
    // no Boxity at all (no SDK): no user event ever comes; the tag shows the guest name now
    this.renderPlayer(boxity.getUser())

    // ---- Boxity menu "Reset Character": instant respawn at the spawn point
    boxity.onRespawn.on(() => {
      if (!this.playing) return
      control.respawn(this.spawn.x, this.spawn.y, this.spawn.z)
    })

    // ---- death (the match says when they come back)
    control.survival.onDeath = () => this.onDie()

    // spectators fly: the touch Sneak button follows
    control.onFly = () => this.joystick.syncButtons()

    this.toastEl.className = 'toast'
    document.body.appendChild(this.toastEl)

    // ---- inventory / chest screens
    const relock = () => {
      if (this.playing && !isMobile) control.control.lock()
    }
    // world chat (T): lines from the server; what this player types goes to everyone in the world
    this.chat.onClose = relock
    this.chat.onSend = text => {
      if (!network.sendChat(text)) this.toast('Chat works in multiplayer worlds')
    }
    network.onChat = (line, own) => {
      if (!options.get().chat || !network.connected || !this.ownChat()) return
      this.chat.add(line, own)
      if (!own && line.from && options.get().bubbles) network.remotePlayers.showLine(line.from, line.name, line.text)
    }
    this.joystick.onChat = () => this.openChat()
    // chests: the world checks it (and asks the server in multiplayer), then the screen shows its slots
    let opening = false
    control.onOpenChest = async (x, y, z) => {
      if (!this.playing || this.anyScreenOpen() || opening) return
      opening = true
      const ok = await world.openChest(x, y, z)
      opening = false
      if (!ok || !this.playing || this.anyScreenOpen() || !this.chestScreen.show()) return
      control.audio.playSound('wood')
      boxity.screen('panel')
      !isMobile && control.control.unlock()
    }
    this.inventoryScreen.onClose = relock
    this.chestScreen.onClose = relock
    this.joystick.onInventory = () => {
      if (this.anyScreenOpen()) this.closeScreens()
      else this.openInventory()
    }
    // the bag box beside the hotbar (mouse and keys): as E
    this.hotbar.onBag = this.joystick.onInventory
    this.joystick.onPause = () => {
      this.closeScreens()
      this.onPause()
    }

    // keys (Options > Key Binds; defaults E inventory, T chat,
    // F fullscreen; never P: Boxity's pause menu). Esc closes screens. Typing a name never triggers them.
    document.body.addEventListener('keydown', (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return
      const acts = actionsOfEvent(e)
      const inWorld = !!document.pointerLockElement && !control.survival.dead
      if (acts.includes('inventory')) {
        if (this.anyScreenOpen()) this.closeScreens()
        else if (inWorld) this.openInventory()
      }
      if ((acts.includes('chat') || (e.code === 'Slash' && !acts.length)) && inWorld && !this.anyScreenOpen()) {
        // the key itself is not typed into the box
        e.preventDefault()
        this.openChat()
      }
      if (e.key === 'Escape') this.closeScreens()
      if (acts.includes('fullscreen') && this.playing) this.setFullscreen(!this.isFullscreen())
      // a private room's panel (code, PIN, the host's settings and Start)
      if (acts.includes('room') && this.bwHud?.hasRoom && (inWorld || this.bwHud.isRoomOpen)) {
        if (this.bwHud.isRoomOpen) this.bwHud.closeRoom()
        else if (!this.anyScreenOpen()) this.bwHud.openRoom()
      }
    })


    // play / pause handler
    document.addEventListener('pointerlockchange', () => {
      if (document.pointerLockElement) this.onPlay()
      else if (!this.anyScreenOpen() && this.playing && !isMobile) this.onPause()
    })

    document.addEventListener('contextmenu', e => e.preventDefault())

    // click the world to grab the mouse again
    document.querySelector('canvas')?.addEventListener('click', (e: Event) => {
      e.preventDefault()
      if (!this.playing || this.anyScreenOpen()) return
      !isMobile && control.control.lock()
    })
  }

  terrain: VoxelTerrain
  fps: FPS
  hotbar: Hotbar
  hud: Hud
  inventoryScreen: InventoryScreen
  private burnEl = document.createElement('div')
  private burnShown = false
  private effectsTimer = 0

  /** flames on the screen while burning */
  setBurning(on: boolean) {
    if (on === this.burnShown) return
    this.burnShown = on
    this.burnEl.classList.toggle('hidden', !on)
  }
  chestScreen: ContainerScreen
  joystick: Joystick
  /** world chat (T) */
  chat = new ChatBox()
  /** the start / pause menu is showing */
  menuOpen = true
  /** a multiplayer join is running */
  private joining = false
  private toastEl = document.createElement('div')
  private toastTimer: ReturnType<typeof setTimeout> | null = null
  network: Network
  control: Control
  world: GameWorld

  menu = document.querySelector('.menu')
  crossHair = document.createElement('div')
  private chargeEl = document.createElement('div')
  private chargeShown = -1

  // the pause menu's buttons
  play = document.querySelector('#play')
  setting = document.querySelector('#setting')
  private bedwarsBtn = document.querySelector<HTMLButtonElement>('#play-bedwars')
  /** the room played now, over the pause menu's buttons */
  private roomEl = document.querySelector<HTMLElement>('#menu-room')
  private roomName = ''
  // player badge (Boxity identity)
  badge = document.querySelector('#player-badge')
  badgePfp = document.querySelector('#player-pfp') as HTMLImageElement | null
  badgeName = document.querySelector('#player-name')
  badgeGems = document.querySelector('#player-gems')

  /** the Options screen (ui/options) */
  optionsScreen: OptionsScreen
  /** the lobby's menu (ui/modeMenu.ts): in the lobby, in place of the pause menu */
  private modeMenu: ModeMenu
  /** Boxity's portal is full screen (embedded: the page itself never is) */
  private boxityFullscreen = false

  private isFullscreen() {
    return boxity.isEmbedded() ? this.boxityFullscreen : !!document.fullscreenElement
  }

  /** full screen: Boxity's portal when embedded, else the page */
  private setFullscreen(on: boolean) {
    if (boxity.isEmbedded()) {
      this.boxityFullscreen = on
      boxity.requestFullscreen(on)
      this.optionsScreen.refresh()
    } else if (on && !document.fullscreenElement) document.body.requestFullscreen?.().catch(() => {})
    else if (!on && document.fullscreenElement) document.exitFullscreen().catch(() => {})
  }

  /** touch actions: Attack / Use buttons, or tap & hold the world (kept on this device) */
  private setTouchActions(v: 'buttons' | 'tap') {
    this.joystick.setActions(v)
    this.control.tapActions = v === 'tap'
    try {
      localStorage.setItem('mc-touch-actions', v)
    } catch {
      // storage blocked: for this visit only
    }
  }

  playing = false
  spawn: Spawn = { x: 0.5, y: 64, z: 0.5 }

  // ------------------------------------------------------------ the room

  /**
   * The render distance: the whole map (or the whole lobby) from anywhere on it, nothing to choose; only
   * its chunks are ever loaded (voxel/index.ts), far ones with simpler meshes (the preset's lodChunks),
   * and the triangle guard (main.ts) still pulls the view in while a view is heavy. LOW's short view (a slow
   * phone at its lowest resolution) wins.
   */
  private applyDistance() {
    const p = quality.get()
    const whole = this.world.lobby ? LOBBY_VIEW_CHUNKS : BW_VIEW_CHUNKS
    this.terrain.setRadius(p.short ? Math.min(p.renderDistance, whole) : whole)
  }

  /** the screen over the land being made (entering a world, a long jump) */
  enterScreen: EnterScreen

  /** put the player into the loaded world (terrain already started); title: the room's name for the entering screen */
  private enterWorld(pos: Spawn, spawn: Spawn, title: string) {
    // (the menu's camera was out: it is the player's eyes again in the new world)
    this.orbiting = false
    // the land round the player is made and drawn behind the entering screen (up already when the world
    // was chosen on this device; a multiplayer world: from here)
    this.enterScreen.show(title)
    this.spawn = spawn
    // the player's place first, and the land round it asked of the terrain worker at once: it generates
    // while the main thread builds the rest below (1.4 s on a slow phone that the worker used to sit out)
    this.control.respawn(pos.x, pos.y, pos.z)
    this.terrain.update()
    // (the shaders: compiled a task at a time since the first frame, the entering screen waits for them: main.ts)
    this.inventoryScreen.warm()
    this.control.active = true
    this.control.paused = false
    this.enterScreen.start()
    this.onPlay()
  }

  /**
   * Join a room of kind `roomName` (the lobby, or a match type's: one waiting for players, or a new one,
   * on the server the player is on) and stand in its world. The room's world says what it is (the page's
   * ?roomId= may name another kind on the first join).
   */
  private async joinRoom(target: JoinTarget): Promise<'joined' | 'failed'> {
    if (this.joining || this.playing) return 'failed'
    this.joining = true
    this.say('Connecting...')
    boxity.screen('lobby')
    try {
      const snap = await this.network.join(target)
      // where the player stands, from the server; the inventory arrives as 'inv_state'
      const w = snap.welcome
      const lobbyGen = snap.gen === GEN_LOBBY
      // (the server always says; the plaza or the waiting room otherwise)
      const spawn = w?.spawn ?? (lobbyGen ? { ...LOBBY_SPAWN } : { ...WAIT_SPOT })
      const kind = this.network.room?.name
      const mode = MODES.find(m => m.room === kind)
      const title = lobbyGen ? 'Lobby' : kind === PRIVATE_ROOM ? 'Private Room' : mode ? `Bed Battles · ${mode.name}` : 'Bed Battles'
      this.world.stop()
      this.terrain.newWorld(snap.seed, [], true, snap.gen, snap.map, snap.layout)
      // (a hint from the place left, such as the lobby's "walk into a portal", is not true here)
      this.toastEl.classList.remove('show')
      this.toastUntil = 0
      const pos = w?.pos ?? spawn
      this.enterWorld(pos, spawn, title)
      performance.mark('mb:room')
      // (the room's world: the BedWars map, or the lobby)
      const bw = this.world.bedwars
      const lobby = this.world.lobby
      // (a match's waiting room: in falling from the sky once the land is drawn)
      if (bw && inWaitRoom(pos.x, pos.y, pos.z)) this.control.dropIn(WAIT_DROP)
      // BedWars: a fall off the islands is death (watchers: back over the middle); the lobby: back on the
      // plaza, unhurt. Hunger stays full and health comes back by itself
      this.control.voidSpot = bw ? SPECTATE_SPOT : lobby ? LOBBY_SPAWN : null
      this.control.voidKillY = bw ? VOID_Y : null
      this.control.voidBackY = lobby ? LOBBY_VOID_Y : null
      this.control.survival.peaceful = bw || lobby
      this.control.survival.healEvery = bw || lobby ? BW_HEAL_EVERY : null
      this.network.remotePlayers.teamColors = bw ? TEAM_COLORS : []
      document.body.classList.toggle('bedwars', bw)
      document.body.classList.toggle('lobby', lobby)
      this.applyDistance()
      if (bw) void this.showBedwars()
      if (lobby) this.showLobby()
      // (the pause menu shows the room's code: friends who type it in the lobby menu's Join come in)
      const code = this.network.room?.roomId
      this.roomName = code ? `${title} · Code ${code}` : title
      this.refreshRoomButtons()
      // the lobby: its menu (the mouse out of the game); a match: the mouse in it
      if (lobby) this.openModeMenu()
      else !isMobile && this.control.control.lock()
      // (the page's link was a private room's, which asked for its PIN: the menu's Join asks for it)
      const wantsPin = this.network.takePinWanted()
      if (lobby && wantsPin) this.modeMenu.askPin(wantsPin, "This room is private: type its PIN (ask its host)")
      return 'joined'
    } catch (e) {
      // a private room refused the PIN: joinCodeOrBack goes back to the lobby, its menu asking again
      const pe = pinError(e)
      if (pe) {
        this.pinRefused = pe === 'wrong' ? 'Wrong PIN' : 'This room is private: type its PIN'
        return 'failed'
      }
      console.error('[multiplayer] could not connect', e)
      this.fail('Could not reach the server.', true)
      return 'failed'
    } finally {
      this.joining = false
    }
  }

  // ------------------------------------------------------------ the way in (no title page)

  /** the boot screen (index.html) is up: it stays until the player stands in a room (or the way in failed) */
  private bootUp = true
  /** the first frame is drawn (main.ts firstFrame) */
  private framed = false
  /** main.ts, once the first frame is drawn: the boot screen goes as soon as a room is in too */
  firstFrame() {
    this.framed = true
    if (this.playing || this.connectOpen) this.endBoot()
  }
  /** the boot screen away (the entering screen under it looks the same: it seems to carry on) */
  private endBoot() {
    if (!this.bootUp || !this.framed) return
    this.bootUp = false
    bootDone()
  }

  /** the one line saying what is happening on the way in: the boot screen's, the connect screen's or the entering screen's */
  private say(text: string) {
    if (this.bootUp) bootStep(text, 97)
    else if (this.connectOpen) this.connectNote.textContent = text
    else this.enterScreen.step(text)
  }
  /** why the last way in failed, and whether trying again by itself may help (the server, not the code) */
  private failure = ''
  private failureRetry = false
  private fail(why: string, retry: boolean) {
    this.failure = why
    this.failureRetry = retry
  }

  /** a way in is running (one at a time) */
  private entering = false
  /**
   * Into a room by `way` (from another room: that one is left first, the entering screen covering the
   * change, titled `title`; at the start the boot screen covers it). keepLock: the mouse stays in the game
   * (walked into a portal, or a match sent everyone back: no click to come back in). A failure: the connect
   * screen says why.
   */
  private async enter(way: () => Promise<'joined' | 'failed'>, title = 'Bed Battles', keepLock = false) {
    if (this.entering || this.joining) return
    // out of the room played (another one is joined)
    if (this.playing) {
      if (!keepLock && !isMobile) this.control.control.unlock()
      this.leaveRoom()
    }
    this.hideConnect()
    // (the boot screen says how joining goes at the start; after it, the entering screen)
    if (!this.bootUp) this.enterScreen.show(title)
    if (!navigator.onLine) {
      this.showConnect('No internet connection.', true)
      return
    }
    this.entering = true
    this.failure = ''
    this.failureRetry = false
    try {
      const r = await way()
      if (r !== 'joined' && !this.playing) this.showConnect(this.failure || 'Could not join a match.', this.failureRetry)
    } finally {
      this.entering = false
    }
  }

  // ------------------------------------------------------------ BedWars

  /** the page's first way in: ?mode= goes straight into a match of that type (links, tests), else the lobby */
  private firstJoin() {
    const mode = modeById(new URLSearchParams(location.search).get('mode'))
    return mode ? this.joinMatch(mode) : this.joinLobby()
  }
  /** the lobby (one with room, or a new one) */
  private joinLobby() {
    this.say('Going to the lobby...')
    return this.joinRoom(LOBBY_ROOM)
  }
  /** a match of type `mode` waiting for players (or a new one); the screens come with it (ui/bedwars) */
  private joinMatch(mode: ModeDef) {
    this.say(`Finding a ${mode.name} match...`)
    // (the screens load while the room is joined)
    void this.loadBedwars()
    return this.joinRoom(mode.room)
  }

  // ------------------------------------------------------------ the lobby

  /** the lobby's veils and the boards over its portals (ui/lobby.ts): while in the lobby */
  private lobbyDecor: LobbyDecor | null = null
  private lastFrame = performance.now()
  private showLobby() {
    this.lobbyDecor?.dispose()
    this.lobbyDecor = new LobbyDecor(this.world.scene)
  }
  /** the lobby's menu up: the mouse out of the game (a match that ended kept it in) */
  private openModeMenu() {
    if (document.pointerLockElement) document.exitPointerLock()
    this.onPause()
  }
  /** the lobby menu's Play: a match of that type (the mouse goes into the game on the click: no second click after it loads) */
  private playMode(mode: ModeDef) {
    if (this.entering || this.joining || !this.world.lobby) return
    this.modeMenu.hide()
    !isMobile && this.control.control.lock()
    void this.enter(() => this.joinMatch(mode), `Bed Battles · ${mode.name}`, true)
  }
  /**
   * The lobby menu's Join: the room with this code if it takes one more (null: on the way), else why not.
   * A private room: its PIN first (pin: ask for it), checked by the room before the lobby is left.
   */
  private async joinByCode(code: string, pin: string): Promise<{ why: string; pin?: boolean } | null> {
    if (this.entering || this.joining) return { why: 'Already on the way to a room' }
    if (code === this.network.room?.roomId) return { why: 'You are in this room already' }
    const found = await this.network.findRoom(code, pin)
    if (!found) return { why: `No room with the code ${code} has a free seat` }
    if (found.pin && !pin) return { why: 'This room is private: type its PIN (ask its host)', pin: true }
    if (found.pin && found.pinOk === false) return { why: 'Wrong PIN', pin: true }
    // (left the lobby meanwhile)
    if (!this.world.lobby || !this.modeMenu.isOpen) return null
    this.modeMenu.hide()
    !isMobile && this.control.control.lock()
    void this.enter(() => this.joinCodeOrBack(code, found.pin ? pin : ''), found.pin ? 'Private Room' : `Room ${code}`, true)
    return null
  }
  /** why a private room refused the last join ('' none) */
  private pinRefused = ''
  /**
   * Into the room with this code; a private room that refuses the PIN (another server's, whose PIN could not
   * be checked from the lobby) sends the player back to the lobby, its menu asking for the PIN again
   */
  private async joinCodeOrBack(code: string, pin: string): Promise<'joined' | 'failed'> {
    this.pinRefused = ''
    void this.loadBedwars()
    const r = await this.joinRoom({ code, pin })
    const why = this.pinRefused
    if (r === 'joined' || !why) return r
    this.pinRefused = ''
    const back = await this.joinRoom(LOBBY_ROOM)
    if (back === 'joined') this.modeMenu.askPin(code, why)
    return back
  }
  /** the lobby menu's Create Room: a new private room (its PIN made here), the player its host */
  private createPrivate(team: number, teams: number, bots: boolean) {
    if (this.entering || this.joining || !this.world.lobby) return
    this.modeMenu.hide()
    !isMobile && this.control.control.lock()
    void this.enter(
      () => {
        this.say('Making your private room...')
        void this.loadBedwars()
        return this.joinRoom({ create: { team, teams, bots } })
      },
      'Private Room',
      true
    )
  }
  /** the lobby menu's Walk Around: into the lobby (its portals lead to the matches too) */
  private walkLobby() {
    if (!this.playing) return
    if (isMobile) this.onPlay()
    else this.control.control.lock()
    this.toast(`Walk into a portal to play${isMobile ? '' : ' (Esc: the menu)'}`, 5000)
  }
  /** the camera's way round the island while the lobby menu is open (radians), and when the menu's counts are read next */
  private menuYaw = 0
  private countsIn = 0
  /** the camera is out circling the island (the lobby menu): back to the player's eyes once it closes */
  private orbiting = false
  /** main.ts: the lobby menu's camera is out (no hand drawn). (Only while the menu is open: a match joined
   *  straight from the menu left the flag up, and the hand and its sword never showed in that match.) */
  get menuView() {
    return this.orbiting && this.modeMenu.isOpen
  }
  /**
   * Once a frame in the lobby: the veils shimmer, and feet in a portal go to a match of its type. Plain
   * arithmetic on the player's position (sim/lobby.ts lobbyPortalAt); nothing allocated.
   */
  private lobbyFrame(decor: LobbyDecor, dt: number) {
    decor.update(dt)
    // the menu open: the camera circles the island behind it, out over the void (the player waits where
    // they are: the controls are paused), and its counts are read twice a second
    if (this.modeMenu.isOpen) {
      this.menuYaw -= dt * MENU_TURN
      const cam = this.control.camera
      cam.position.set(0.5 + Math.sin(this.menuYaw) * MENU_ORBIT, LOBBY_Y + MENU_RISE, 0.5 + Math.cos(this.menuYaw) * MENU_ORBIT)
      // left of the monument (as the camera sees it) on a wide screen: its right is (cos, 0, -sin) of the turn
      const side = menuWide?.matches ? MENU_SIDE : 0
      cam.lookAt(0.5 - Math.cos(this.menuYaw) * side, LOBBY_Y + MENU_LOOK, 0.5 + Math.sin(this.menuYaw) * side)
      this.orbiting = true
      if ((this.countsIn -= dt) <= 0) {
        this.countsIn = 0.5
        this.modeMenu.setCounts(this.network.room?.state?.counts)
      }
    } else if (this.orbiting) {
      // closed: the eyes back on the player, looking at the monument
      this.orbiting = false
      const b = this.control.body
      this.control.teleport(b.x, b.y, b.z)
      this.control.face(Math.atan2(b.x - 0.5, b.z - 0.5))
    }
    if (!this.playing || this.entering || this.joining || this.control.survival.dead) return
    const b = this.control.body
    const i = lobbyPortalAt(b.x, b.y, b.z)
    if (i < 0) return
    const mode = MODES[i]
    void this.enter(() => this.joinMatch(mode), `Bed Battles · ${mode.name}`, true)
  }
  /** BedWars' funny moments (main.ts draws them: particles, comic words, a sound) */
  onBwFx: ((f: BwFx, x: number, y: number, z: number) => void) | null = null
  /** the BedWars screens (ui/bedwars: loaded when first needed) */
  private bwHud: BedWarsHud | null = null
  private bwLoad: Promise<BedWarsHud> | null = null
  private bwQueue: unknown[] = []
  /** the screens are loaded and the room's world entered: the match's messages go straight to them */
  private bwReady = false
  private loadBedwars() {
    return (this.bwLoad ??= import('./bedwars').then(m => (this.bwHud = new m.default(this.bwHost()))))
  }
  private async showBedwars() {
    const hud = await this.loadBedwars()
    // (left again while it loaded)
    if (!this.world.bedwars) return
    hud.setShown(true)
    this.bwReady = true
    for (const msg of this.bwQueue.splice(0)) hud.handle(msg)
  }
  private bwHost(): BwHost {
    const c = this.control
    return {
      rules: { CURRENCIES, CURRENCY_CSS, CURRENCY_NAME, SHOP, SHOP_TABS, shopItem, shopRefusal, teamDef, UPGRADES, UPGRADE_COST, upgradePrice, bwDiamondGens, bwLayout, JADE_GENS, DIAMOND_EVERY, JADE_EVERY, BW_MAPS, BW_MAP_CSS },
      respawn: (x, y, z, yaw) => {
        c.setFlying(false)
        c.voidKillY = VOID_Y
        c.respawn(x, y, z)
        if (inWaitRoom(x, y, z)) c.dropIn(WAIT_DROP)
        if (yaw !== undefined) c.face(yaw)
        this.world.bwWatching = false
        this.world.bwRevived()
        this.crossHair.classList.remove('hidden')
      },
      // watching: flying, nobody sees them (the server keeps them a ghost) and they see no hand of their own
      spectate: (x, y, z) => {
        this.world.bwWatching = true
        c.voidKillY = null
        c.respawn(x, y, z)
        c.setFlying(true)
        this.world.bwRevived()
        this.crossHair.classList.remove('hidden')
      },
      // a warp pearl landed: there at once (the land round is in: the whole map is)
      warp: (x, y, z) => c.teleport(x, y, z),
      resync: () => this.terrain.resync(),
      // (another map: made new here from the start, the land streams in round the waiting room)
      newMap: (map, layout) => {
        if (map !== this.terrain.genMap || layout !== this.terrain.genLayout) this.terrain.newWorld(this.terrain.seed, [], true, this.terrain.genVersion, map, layout)
      },
      buy: i => this.network.room?.send('bw_buy', { i }),
      start: () => this.network.room?.send('bw_start', {}),
      roomSettings: (team, teams, bots, map) => this.network.room?.send('bw_priv', { team, teams, bots, map }),
      sizes: MENU_ORDER.map(i => PRIVATE_TYPES[i]).map(m => ({ team: m.team, teams: m.teams, name: m.name, css: m.css })),
      upgrade: id => this.network.room?.send('bw_up', { u: id }),
      labels: () => this.world.bwLabels(),
      signs: layout => this.world.showSigns(layout),
      setInPlay: (team, inPlay) => {
        this.world.bwTeam = team
        this.world.bwInPlay = inPlay
      },
      sound: k => c.audio.playEffect(BW_SOUNDS[k]),
      fx: (f, x, y, z) => this.onBwFx?.(f, x, y, z),
      count: id => c.inventory.count(id),
      onInventory: cb => void c.inventory.onChange(cb),
      icon: id => getItem(id)?.icon ?? '',
      itemName: id => getItem(id)?.name ?? id,
      release: () => {
        boxity.screen('panel')
        !isMobile && c.control.unlock()
      },
      grab: () => {
        boxity.screen('gameplay')
        !isMobile && c.control.lock()
      },
      playing: () => this.playing && !this.menuOpen
    }
  }

  /**
   * The connect screen (the boot screen's look): only when the way in failed or the room was lost (no
   * server, no internet, idle too long). It says why and has Try Again; when the server was the trouble it
   * tries again by itself, a little later each time.
   */
  private connectEl = document.createElement('div')
  private connectMsg = document.createElement('div')
  private connectNote = document.createElement('div')
  private connectOpen = false
  private connectTimer: ReturnType<typeof setInterval> | null = null
  private connectTries = 0
  private buildConnect() {
    const el = this.connectEl
    el.className = 'enter-screen ls connect-screen hidden'
    // the bridge stands built (style.css .connect-screen)
    el.innerHTML = LOAD_SKY + '<div class="ls-head">' + LOAD_LOGO + '</div>' + LOAD_SCENE
    this.connectMsg.className = 'cs-msg'
    this.connectNote.className = 'cs-retry'
    const buttons = document.createElement('div')
    buttons.className = 'cs-buttons'
    const again = document.createElement('button')
    again.className = 'button cs-play'
    again.textContent = 'Try Again'
    again.addEventListener('click', () => void this.enter(() => this.joinLobby(), 'Lobby'))
    buttons.append(again)
    el.append(this.connectMsg, buttons, this.connectNote)
    document.body.appendChild(el)
  }
  private showConnect(why: string, retry: boolean) {
    // (the mouse may still be in the game: a way in that kept it failed)
    if (document.pointerLockElement) document.exitPointerLock()
    this.connectOpen = true
    this.enterScreen.hide()
    this.connectMsg.textContent = why
    this.connectNote.textContent = ''
    this.connectEl.classList.remove('hidden')
    boxity.screen('menu')
    this.endBoot()
    if (this.connectTimer) clearInterval(this.connectTimer)
    this.connectTimer = null
    if (!retry) {
      this.connectTries = 0
      return
    }
    // 5 s, then 10, 20, 30 at most
    let left = Math.min(30, 5 * 2 ** this.connectTries++)
    const tick = () => {
      if (left <= 0) {
        if (this.connectTimer) clearInterval(this.connectTimer)
        this.connectTimer = null
        void this.enter(() => this.joinLobby(), 'Lobby')
        return
      }
      this.connectNote.textContent = `Trying again in ${left} s...`
      left--
    }
    tick()
    this.connectTimer = setInterval(tick, 1000)
  }
  private hideConnect() {
    if (this.connectTimer) clearInterval(this.connectTimer)
    this.connectTimer = null
    if (!this.connectOpen) return
    this.connectOpen = false
    this.connectEl.classList.add('hidden')
  }

  /** The pause menu: the room's name over its buttons; Lobby only in a match */
  private refreshRoomButtons() {
    if (this.roomEl && this.roomEl.textContent !== this.roomName) this.roomEl.textContent = this.roomName
    this.bedwarsBtn?.classList.toggle('hidden', !this.world.bedwars)
  }

  // ------------------------------------------------------------ screens

  openInventory() {
    if (!this.playing) return
    this.inventoryScreen.open()
    boxity.screen('panel')
    !isMobile && this.control.control.unlock()
  }

  /** the game's own chat box: only outside Boxity (embedded, Boxity draws the chat over the game) */
  private ownChat() {
    return !boxity.isEmbedded()
  }

  /** the world chat's input (outside Boxity; Options > Chat Settings can hide the chat) */
  openChat() {
    if (!this.playing || this.anyScreenOpen() || this.control.survival.dead || !this.ownChat()) return
    if (!this.network.connected) {
      this.toast('Chat works in multiplayer worlds')
      return
    }
    if (!options.get().chat) {
      this.toast('Chat is hidden (Options > Chat Settings)')
      return
    }
    this.chat.open()
    !isMobile && this.control.control.unlock()
  }

  /** an inventory-like screen is open (the game is not paused) */
  anyScreenOpen() {
    return (
      this.chat.isOpen ||
      this.inventoryScreen.isOpen ||
      this.chestScreen.isOpen ||
      !!this.bwHud?.isShopOpen ||
      !!this.bwHud?.isRoomOpen
    )
  }

  closeScreens() {
    this.chat.close(false)
    this.inventoryScreen.close()
    this.chestScreen.close()
    this.bwHud?.closeShop()
    this.bwHud?.closeRoom()
  }

  /** a short message above the hotbar */
  toast(text: string, ms = 2800, urgent = false) {
    this.toastText = text
    this.toastUntil = performance.now() + ms
    this.toastUrgent = urgent
    // a hint never lies over an open inventory / chest screen (it did, the user 2026-12-16): it waits for
    // the screen to close (screenToast)
    if (!urgent && this.invScreenOpen) return
    this.showToast(ms)
  }
  private showToast(ms: number) {
    this.toastEl.textContent = this.toastText
    this.toastEl.classList.add('show')
    this.toastTimer && clearTimeout(this.toastTimer)
    this.toastTimer = setTimeout(() => this.toastEl.classList.remove('show'), ms)
  }
  /** the message last asked for: its text, when its time is up, and whether it may lie over a screen */
  private toastText = ''
  private toastUntil = 0
  private toastUrgent = false
  /** the inventory or a chest is open */
  private invScreenOpen = false
  /**
   * The inventory or a chest opened or closed (only then, never per frame): a hint showing
   * hides under it, and when the screen closes it comes back for the rest of its time (2 s at least).
   * The idle warning stays over the screen.
   */
  private screenToast(open: boolean) {
    this.invScreenOpen = open
    if (this.toastUrgent) return
    if (open) {
      this.toastEl.classList.remove('show')
      return
    }
    const left = this.toastUntil - performance.now()
    if (left > 0 && this.toastText) this.showToast(Math.max(2000, left))
  }

  /** The local player died: the match says when they come back (ui/bedwars' death screen); the mouse stays in the game */
  onDie() {
    this.closeScreens()
    // (the lobby hurts nobody; should anything kill there: straight back on the plaza)
    if (this.world.lobby) {
      setTimeout(() => this.world.lobby && this.control.respawn(LOBBY_SPAWN.x, LOBBY_SPAWN.y, LOBBY_SPAWN.z), 0)
      return
    }
    this.world.bwDied()
  }

  /**
   * The name tag at the top right of the title screen (from onUserChanged): the Bloxity account's
   * name and picture, or the guest name with a GUEST mark. There is no Log in / Log out: the game
   * plays as whoever is signed in to Bloxity, else as a guest.
   */
  private renderPlayer(user: LegionUser | null) {
    const guest = user ? null : boxity.getGuest()
    const name = user ? user.displayName || user.username : boxity.guestName()
    const pfp = user ? user.pfp : guest?.pfp
    this.badge?.classList.remove('hidden')
    this.badge?.classList.toggle('guest', !user)
    this.badgeName && (this.badgeName.textContent = name)
    if (this.badgePfp) {
      this.badgePfp.src = pfp || ''
      this.badgePfp.classList.toggle('hidden', !pfp)
    }
    // no picture: the name's first letter in its place
    const initial = this.badge?.querySelector<HTMLElement>('#player-initial')
    if (initial) {
      initial.textContent = (name.replace(/^guest\s*/i, '')[0] || name[0] || '?').toUpperCase()
      initial.classList.toggle('hidden', !!pfp)
    }

    if (user) {
      void boxity.getFriends().then(friends => console.log(`[bloxity] ${friends.length} friends`))
      void boxity.getGemsBalance().then(gems => {
        if (!this.badgeGems) return
        this.badgeGems.textContent = `${gems.toLocaleString()} gems`
        this.badgeGems.classList.remove('hidden')
      })
    } else {
      this.badgeGems?.classList.add('hidden')
    }
  }

  onPlay = () => {
    if (!this.control.active) return
    this.chat.setShown(this.network.connected && options.get().chat && this.ownChat())
    if (isMobile) {
      this.joystick.init()
      this.joystick.setVisible(true)
    }
    this.menu?.classList.add('hidden')
    this.modeMenu.hide()
    this.crossHair.classList.remove('hidden')
    this.hotbar.setVisible(true)
    this.hud.setVisible(true)
    this.menuOpen = false
    this.control.paused = false
    if (!this.playing) {
      this.playing = true
      this.connectTries = 0
      quality.playStarted()
      boxity.gameplayStart()
    }
    // in a room: the boot screen goes (the entering screen under it carries on)
    this.endBoot()
    this.refreshRoomButtons()
    if (!this.anyScreenOpen()) boxity.screen('gameplay')
  }

  onPause = () => {
    this.menuOpen = true
    // (a hint showing would lie over the menu's buttons; it is not brought back after)
    this.toastEl.classList.remove('show')
    this.toastUntil = 0
    // the lobby: its own menu (match types, room codes) in place of the pause menu; the camera goes out
    // over the void the way the player looks, and circles the island from there
    if (this.world.lobby) {
      _menuEuler.setFromQuaternion(this.control.camera.quaternion, 'YXZ')
      this.menuYaw = _menuEuler.y
      this.countsIn = 0
      // (the hotbar and the touch controls would lie over its buttons; Walk Around brings them back: onPlay)
      this.hotbar.setVisible(false)
      this.joystick.setVisible(false)
      this.modeMenu.show(this.network.room?.roomId ?? '')
    } else this.menu?.classList.remove('hidden')
    this.crossHair.classList.add('hidden')
    // (the room keeps running while the menu is open)
    boxity.screen('menu')
  }

  /** out of the room (to another one, or the connect screen): the world stopped, the play screens away */
  leaveRoom = () => {
    // BedWars off: its screens away, the usual rules back
    if (document.body.classList.contains('bedwars')) {
      document.body.classList.remove('bedwars')
      this.bwQueue.length = 0
      this.bwReady = false
      this.bwHud?.reset()
      this.world.bwTeam = 0
      this.world.bwInPlay = false
      this.world.bwWatching = false
      this.control.voidKillY = null
      this.control.survival.peaceful = false
      this.control.survival.healEvery = null
      this.network.remotePlayers.teamColors = []
      if (this.control.flying) this.control.setFlying(false)
    }
    // the lobby off: its veils and labels go, the usual rules back
    if (document.body.classList.contains('lobby')) {
      document.body.classList.remove('lobby')
      this.lobbyDecor?.dispose()
      this.lobbyDecor = null
      this.control.voidBackY = null
      this.control.survival.peaceful = false
      this.control.survival.healEvery = null
    }
    this.world.freeLabels()
    this.enterScreen.hide()
    this.closeScreens()
    this.chat.setShown(false)
    this.menuOpen = true
    this.network.connected && this.network.leave()
    this.control.active = false
    this.world.stop()
    this.terrain.stop()
    this.playing = false
    this.menu?.classList.add('hidden')
    this.modeMenu.hide()
    this.roomName = ''
    this.hotbar.setVisible(false)
    this.joystick.setVisible(false)
    this.hud.setVisible(false)
    this.crossHair.classList.add('hidden')
    this.refreshRoomButtons()
    boxity.gameplayEnd()
  }

  update = () => {
    this.fps.update()
    const now = performance.now()
    const dt = Math.min(0.1, (now - this.lastFrame) / 1000)
    this.lastFrame = now
    if (this.lobbyDecor) this.lobbyFrame(this.lobbyDecor, dt)
    // the effects list, four times a second (the DOM changes only when a second ticks)
    if (++this.effectsTimer >= 15) {
      this.effectsTimer = 0
      this.hud.setEffects(shownEffects(this.control.inventory.effects, this.world.time), this.playing)
    }
    this.hud.setAir(this.control.air / 15)
    // the attack indicator, in 16 steps (the DOM changes only when a step does)
    const step = this.playing ? Math.floor(this.control.attackCharge * 16) : 16
    if (step !== this.chargeShown) {
      this.chargeShown = step
      this.chargeEl.classList.toggle('hidden', step >= 16)
      ;(this.chargeEl.firstElementChild as HTMLElement).style.width = `${(step / 16) * 100}%`
    }
    // a screen opened over a drawn bow or a meal: it stops
    if (this.control.using && (!this.playing || this.anyScreenOpen() || this.menuOpen)) this.control.cancelUse()
  }
}
