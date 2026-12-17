import FPS from './fps'
import Hotbar from './hotbar'
import Hud from './hud'
import InventoryScreen from './inventory'
import ContainerScreen from './container'
import { BACKPACK_SIZE } from '../../../server/src/sim/items.ts'
import { CHEST_SIZE } from '../../../server/src/sim/chests.ts'
import { armorTotals } from '../../../server/src/sim/combat.ts'
import WaypointLabels from './waypoints'
import Waypoints from '../waypoints'
import EnterScreen from './enterScreen'
import { B, BLOCK_DEFS, containerSize } from '../../../server/src/sim/blocks.ts'
import { getItem } from '../items'
import { shownEffects } from '../../../server/src/sim/effects.ts'
import { installTooltips } from './tooltip'
import Control from '../control'
import Joystick, { touchActions } from './joystick'
import SignEditor from './sign'
import ChatBox from './chat'
import { fitLayout, fitLayoutNow, setGuiScale } from './layout'
import OptionsScreen from './options'
import { actionsOfEvent, keyName, keybinds } from '../keybinds'
import { DIST_KEY, options, type ChangeSource, type OptionKey, type Options } from './options/store'
import { terrainUniforms } from '../voxel/material'
import { isMobile, onTouchMode } from '../utils'
import * as THREE from 'three'
import Network, { CLOSE_AFK, CLOSE_REPLACED, WorldBusyError, isBadInvite, isWorldFull, isWorldInactive, isWorldMissing, isWorldPrivate, type WorldTarget } from '../network'
import { ApiError, modeOfWorld, myWorlds, parseWorldCode, quickPlay, takeQuickPlay, type QuickPick } from '../network/api'
import GroundBar from './ground'
import { lastPlay, linkedRoom, myRoom, setLastPlay, setMyRoom } from './rooms'
import type { FriendsPanel, InvitePanel, RoomCode } from './friends'
import VoxelTerrain from '../voxel'
import GameWorld from '../world'
import { GAME_SLUG, boxity, type SettingKey } from '../bloxity'
import { DEFAULT_GRAPHICS, quality, qualityFromSetting } from '../bloxity/quality'
import { GROUND_GATE, GROUND_LOOK_SEED, LAYOUT_SPAN, LAYOUT_VIEW_CHUNKS, LOBBY_SPAWN, STARTER_HOTBAR, inGround } from '../../../server/src/sim/ground.ts'
import { GEN_GROUND } from '../../../server/src/sim/gens.ts'
import { bootDone, bootStep } from '../boot'
import { setLayoutWall } from '../control/physics'
import type { InvOp } from '../inventory'

type Spawn = { x: number; y: number; z: number }

/** send the waypoint list to the server at most this often (ms) */
const WAYPOINT_SYNC_MS = 500
/** this device's player has flown in creative (then the "how to fly" hint is not shown again) */
const FLOWN_KEY = 'minebuild-flown'
const hasFlown = () => {
  try {
    return localStorage.getItem(FLOWN_KEY) === '1'
  } catch {
    return false
  }
}
const markFlown = () => {
  try {
    localStorage.setItem(FLOWN_KEY, '1')
  } catch {
    // private mode: the hint just shows again
  }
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
    // Build Ground: the Build Ground / Lobby button (H too); a block off the ground says where to build
    this.groundBar = new GroundBar(
      () => this.goAcross(),
      () => void this.openInvite()
    )
    control.onRefused = () => this.offGround()
    installTooltips()
    this.backpackScreen = new ContainerScreen(control.inventory, ops, {
      title: 'Backpack',
      space: 'pack',
      size: BACKPACK_SIZE,
      slots: () => control.inventory.pack,
      locked: () => control.inventory.openPack
    })
    this.chestScreen = new ContainerScreen(control.inventory, ops, {
      title: n => (world.chest && this.terrain.getBlock(...(world.chest.key.split(',').map(Number) as [number, number, number])) === B.barrel ? 'Barrel' : n > CHEST_SIZE ? 'Large Chest' : 'Chest'),
      space: 'chest',
      size: CHEST_SIZE * 2,
      slots: () => world.chest?.slots ?? null
    })
    // content phase 11: a launcher / dropper / crafter (3 x 3), a funnel or a funnel cart (5)
    const machineTitle = () => {
      const key = world.chest?.key ?? ''
      if (key[0] === 'c') return 'Cart with Funnel'
      const id = this.terrain.getBlock(...(key.split(',').map(Number) as [number, number, number]))
      return getItem(BLOCK_DEFS[id]?.name)?.name ?? 'Machine'
    }
    this.machineScreen = new ContainerScreen(control.inventory, ops, { title: machineTitle, space: 'chest', size: 9, slots: () => world.chest?.slots ?? null, cls: 'machine9-screen' })
    this.funnelScreen = new ContainerScreen(control.inventory, ops, { title: machineTitle, space: 'chest', size: 5, slots: () => world.chest?.slots ?? null, cls: 'machine5-screen' })
    // while an inventory / chest / machine screen is open the touch buttons shrink to a close button:
    // one class on .touch-ui, set when a screen shows or hides (a body:has(...) rule for this made the
    // browser restyle the whole page on every open and close, a 40 ms stall on phones)
    const invOpen = () => {
      const open = !!document.querySelector('.inv-screen:not(.hidden)')
      document.querySelector('.touch-ui')?.classList.toggle('inv-open', open)
      if (open !== this.invScreenOpen) this.screenToast(open)
    }
    const invWatch = new MutationObserver(invOpen)
    document.querySelectorAll('.inv-screen').forEach(el => invWatch.observe(el, { attributes: true, attributeFilter: ['class'] }))
    world.onCartOpen = size => {
      if (!this.playing || this.anyScreenOpen()) return
      const screen = size === 5 ? this.funnelScreen : this.chestScreen
      if (!screen.show()) return
      control.audio.playSound('wood')
      boxity.screen('panel')
      !isMobile && control.control.unlock()
    }
    // burning: flames lick up the screen
    this.burnEl.className = 'burn-overlay hidden'
    document.body.appendChild(this.burnEl)
    this.joystick = new Joystick(control, (renderer?.domElement ?? document.querySelector('canvas')) as HTMLCanvasElement)
    // waypoints (B): labels in the world (Build Ground has no map)
    this.waypoints = new Waypoints()
    this.labels = new WaypointLabels(control.camera, this.waypoints)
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
    // multiplayer: the player's own changes go to the server (saved with their progress)
    let syncTimer: ReturnType<typeof setTimeout> | null = null
    this.waypoints.onChange(byPlayer => {
      if (!byPlayer || !network.connected || syncTimer) return
      syncTimer = setTimeout(() => {
        syncTimer = null
        if (network.connected) network.sendWaypoints(this.waypoints.list)
      }, WAYPOINT_SYNC_MS)
    })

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

    // Build Ground is the game's one mode (the user, 2026-12-16; style.css body.ground-game). The pause
    // menu changes room: a public one, the player's own private room, or a friend's room by its code
    document.body.classList.add('ground-game')
    this.publicBtn?.addEventListener('click', () => void this.enter(() => this.joinPublic()))
    this.friendsBtn?.addEventListener('click', () => void this.openFriends())
    this.buildConnect()

    // a world open on another server: keep retrying, the player can retry now or give up
    this.busyEl.className = 'busy-panel world-busy hidden'
    this.busyEl.innerHTML = `
      <div class="busy-box">
        <div class="busy-title">Your world is busy on another server, retrying...</div>
        <div class="busy-world"></div>
        <div class="busy-next"></div>
        <div class="busy-buttons">
          <button class="button busy-retry">Retry</button>
          <button class="button busy-cancel">Cancel</button>
        </div>
      </div>`
    document.body.appendChild(this.busyEl)
    this.busyEl.querySelector('.busy-retry')!.addEventListener('click', () => this.busyTarget && void this.joinWorld(this.busyTarget, { fromPanel: true }))
    this.busyEl.querySelector('.busy-cancel')!.addEventListener('click', () => {
      this.hideBusy()
      if (this.world.local) this.leaveRoom()
      if (!this.playing) this.showConnect('Your room is still busy on another server.', false)
    })

    // Build Ground: the game goes straight into the lobby as it loads (no title page): the lobby made here
    // first, walked in while a room is joined (openLocalLobby). A friend's invite link (its room code): that
    // room; Boxity's Join button (?roomId=): that room; else the way the player came in last: their own
    // private room, or the busiest public room with a free seat (or a new room). The server's trouble:
    // tried again by itself while the player walks; anything else: the connect screen says why
    setTimeout(() => {
      this.openLocalLobby()
      const linked = linkedRoom()
      if (linked) void this.enter(() => this.joinWorld(linked))
      else if (new URLSearchParams(location.search).get('roomId')) void this.enter(() => this.joinWorld({}))
      else void this.enter(() => this.defaultWay())
    }, 0)

    // the connection dropped: back in the local lobby, walked while the room is joined again (the pill counts
    // down to each try); sent away (idle, another tab): the connect screen says why
    network.onDisconnect = code => {
      !isMobile && control.control.unlock()
      this.leaveRoom()
      if (code === CLOSE_AFK || code === CLOSE_REPLACED) {
        const why =
          code === CLOSE_AFK
            ? `You were idle${network.afkMinutes >= 1 ? ` for ${network.afkMinutes} minute${network.afkMinutes === 1 ? '' : 's'}` : ''}, so you left the room to free your seat.`
            : 'You joined this room from another tab or device.'
        this.showConnect(why, false)
      } else {
        this.openLocalLobby()
        this.fail('The connection to the room was lost.', true)
        this.localFailed('Connection lost')
      }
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
    control.tapActions = touchActions() === 'tap'
    // what each option does: now, and whenever one changes
    const applyOptions = (o: Readonly<Options>, changed: readonly OptionKey[] | null, from: ChangeSource) => {
      const has = (k: OptionKey) => !changed || changed.includes(k)
      if (has('fov')) control.setFov(o.fov)
      if (has('distLow') || has('distMedium') || has('distHigh')) this.applyDistance()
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
      if (this.hud.deathOpen) this.hud.hideDeath()
      control.respawn(this.spawn.x, this.spawn.y, this.spawn.z)
    })

    // ---- survival: death and respawn
    control.survival.onDeath = () => this.onDie()
    this.hud.onRespawn = () => this.onRespawn()
    // (no title page: the death screen's other button takes them back to the lobby too)
    this.hud.onTitle = () => this.onRespawn()

    // ---- farming: hoe and bone meal
    control.onUse = (x, y, z) => world.useOn(x, y, z)
    control.onTrample = (x, y, z) => world.trample(x, y, z)
    // chairs: how to get up, the first few times
    let sitTips = 0
    control.onSit = on => {
      if (on && sitTips++ < 3) this.toast('Jump or Sneak to stand up')
    }
    // creative flight: say how it works the first few times (and remember the player found it: no more
    // "how to fly" hint as creative worlds start)
    let flyTips = 0
    control.onFly = on => {
      this.joystick.syncButtons()
      if (on) markFlown()
      if (on && flyTips++ < 3)
        this.toast(document.body.classList.contains('mobile') ? 'Flying: Jump rises, the down arrow sinks, Land drops' : 'Flying: hold Space to rise, Shift or V to go down, double-tap W to fly fast. Double-tap Space to drop')
    }

    this.toastEl.className = 'toast'
    document.body.appendChild(this.toastEl)

    // ---- inventory / crafting screens
    control.onOpenCrafting = () => this.openInventory(3)
    const relock = () => {
      if (this.playing && !isMobile) control.control.lock()
    }
    // world chat (T): lines from the server; what this player types goes to everyone in the world
    this.chat.onClose = relock
    // signs: written when put up, or with a right-click on one
    this.signEditor.onClose = relock
    this.signEditor.onDone = (x, y, z, lines) => world.writeSign(x, y, z, lines)
    control.onEditSign = (x, y, z) => {
      if (!this.playing || this.anyScreenOpen()) return
      this.signEditor.open(x, y, z, world.signLines(x, y, z))
      boxity.screen('panel')
      !isMobile && control.control.unlock()
    }
    this.chat.onSend = text => {
      if (!network.sendChat(text)) this.toast('Chat works in multiplayer worlds')
    }
    // survival multiplayer: the server picks where we come back after dying (apart from the others)
    network.onSpawnSpot = (x, y, z) => {
      this.spawn = { x, y, z }
    }
    network.onChat = (line, own) => {
      if (!options.get().chat || !network.connected || !this.ownChat()) return
      this.chat.add(line, own)
      if (!own && line.from && options.get().bubbles) network.remotePlayers.showLine(line.from, line.name, line.text)
    }
    this.joystick.onChat = () => this.openChat()
    control.onOpenBackpack = () => {
      if (!this.playing || this.anyScreenOpen()) return
      world.invOp({ op: 'openPack' })
      if (!this.backpackScreen.show()) return
      boxity.screen('panel')
      !isMobile && control.control.unlock()
    }
    // chests: the world checks it (and asks the server in multiplayer), then the screen shows its slots
    let opening = false
    control.onOpenChest = async (x, y, z) => {
      if (!this.playing || this.anyScreenOpen() || opening) return
      opening = true
      const ok = await world.openChest(x, y, z)
      opening = false
      const here = this.terrain.getBlock(x, y, z)
      const screen = containerSize(here) === 9 ? this.machineScreen : containerSize(here) === 5 ? this.funnelScreen : this.chestScreen
      if (!ok || !this.playing || this.anyScreenOpen() || !screen.show()) return
      control.audio.playSound('wood')
      boxity.screen('panel')
      !isMobile && control.control.unlock()
    }
    this.inventoryScreen.onClose = relock
    this.backpackScreen.onClose = relock
    this.chestScreen.onClose = relock
    this.machineScreen.onClose = relock
    this.funnelScreen.onClose = relock
    this.joystick.onInventory = () => {
      if (this.anyScreenOpen()) this.closeScreens()
      else this.openInventory(2)
    }
    // the bag box beside the hotbar (mouse and keys): as E
    this.hotbar.onBag = this.joystick.onInventory
    this.joystick.onPause = () => {
      this.closeScreens()
      this.onPause()
    }

    // keys (Options > Key Binds; defaults E inventory, B new waypoint,
    // F fullscreen; never P: Boxity's pause menu). Esc closes screens. Typing a name never triggers them.
    document.body.addEventListener('keydown', (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return
      const acts = actionsOfEvent(e)
      const inWorld = !!document.pointerLockElement && !control.survival.dead
      if (acts.includes('inventory')) {
        if (this.anyScreenOpen()) this.closeScreens()
        else if (inWorld) this.openInventory(2)
      }
      if ((acts.includes('chat') || (e.code === 'Slash' && !acts.length)) && inWorld && !this.anyScreenOpen()) {
        // the key itself is not typed into the box
        e.preventDefault()
        this.openChat()
      }
      if (acts.includes('waypoint') && inWorld) {
        const b = control.body
        this.waypoints.add('', b.x, b.y, b.z)
      }
      if (acts.includes('isleHome') && inWorld && this.world.ground && !this.anyScreenOpen()) this.goAcross()
      if (e.key === 'Escape') this.closeScreens()
      if (acts.includes('fullscreen') && this.playing) this.setFullscreen(!this.isFullscreen())
    })


    // play / pause handler
    document.addEventListener('pointerlockchange', () => {
      if (document.pointerLockElement) this.onPlay()
      else if (!this.anyScreenOpen() && !this.hud.deathOpen && this.playing && !isMobile) this.onPause()
    })

    document.addEventListener('contextmenu', e => e.preventDefault())

    // click the world to grab the mouse again
    document.querySelector('canvas')?.addEventListener('click', (e: Event) => {
      e.preventDefault()
      if (!this.playing || this.anyScreenOpen() || this.hud.deathOpen) return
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
  backpackScreen: ContainerScreen
  chestScreen: ContainerScreen
  machineScreen: ContainerScreen
  funnelScreen: ContainerScreen
  joystick: Joystick
  /** world chat (T) */
  chat = new ChatBox()
  signEditor = new SignEditor()
  waypoints: Waypoints
  labels: WaypointLabels
  /** the start / pause menu is showing */
  menuOpen = true
  /** a multiplayer join is running */
  private joining = false
  private busyEl = document.createElement('div')
  /** the world we keep trying while it is busy on another server */
  private busyTarget: WorldTarget | null = null
  private busyTimer: ReturnType<typeof setInterval> | null = null
  private busyAt = 0
  private toastEl = document.createElement('div')
  private toastTimer: ReturnType<typeof setTimeout> | null = null
  /** every shader the world may draw made now, while entering (set by main): not mid-play, when the
   *  first creature / dropped block / spark shows (a phone stalled a frame or more on each) */
  warmShaders: (() => void) | null = null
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
  private publicBtn = document.querySelector<HTMLButtonElement>('#play-public')
  private friendsBtn = document.querySelector<HTMLButtonElement>('#play-friends')
  /** the room played now, over the pause menu's buttons */
  private roomEl = document.querySelector<HTMLElement>('#menu-room')
  private roomName = ''
  /** Build Ground: through the gate onto the ground, or from the ground back to the lobby (the bar's button, H) */
  goAcross() {
    if (!this.playing || !this.world.ground) return
    // the local lobby: the ground's builds are not in yet
    if (this.world.local) {
      this.toast('Joining a room: the Build Ground opens in a moment', 2500)
      return
    }
    const b = this.control.body
    const spot = inGround(Math.floor(b.x), Math.floor(b.z)) ? LOBBY_SPAWN : GROUND_GATE
    // (onto free cells there once its land is in: someone may have built over the spot), looking north:
    // into the ground, or at the gate from the lobby
    this.control.jumpTo(spot.x, spot.y, spot.z)
    this.control.face(0)
    this.control.audio.playEffect('blink')
  }
  /** Build Ground: the bar at the top left (Build Ground / Lobby, Invite) */
  groundBar: GroundBar
  /** when the player was last told where to build (once in a while, not on every frame of a press) */
  private refusedAt = 0

  /** the Build Ground / Lobby key's name for a hint ('' on a phone: the button is tapped) */
  private acrossKey() {
    const code = isMobile ? '' : keybinds.get('isleHome')
    return code ? keyName(code) : ''
  }

  /** Build Ground: a block off the ground was mined, placed or used: say where building is */
  private offGround() {
    const now = performance.now()
    if (now - this.refusedAt < 3000 || !this.world.ground) return
    this.refusedAt = now
    if (this.world.local) {
      this.toast('Joining a room: building starts in a moment', 2500)
      return
    }
    const key = this.acrossKey()
    this.toast(`Build on the Build Ground, past the gate! ${key ? `Press ${key}` : 'Tap Build Ground'} to go there`, 3000)
  }

  /** Build Ground: as the player comes in, where the room builds */
  private groundHint() {
    const key = this.acrossKey()
    setTimeout(() => this.playing && this.toast(`Through the gate is the Build Ground: build anything there, together! ${key ? `Press ${key}` : 'Tap Build Ground'} to go`, 6000), 900)
  }

  // player badge (Boxity identity)
  badge = document.querySelector('#player-badge')
  badgePfp = document.querySelector('#player-pfp') as HTMLImageElement | null
  badgeName = document.querySelector('#player-name')
  badgeGems = document.querySelector('#player-gems')

  /** the Options screen (ui/options) */
  optionsScreen: OptionsScreen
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

  // ------------------------------------------------------------ worlds

  /**
   * The render distance. A Build Ground room: the whole layout from anywhere on it, nothing to choose
   * ("not a big map: the players should see all the ground", 2026-12-16); only the layout's chunks are
   * ever loaded (voxel/index.ts), far ones with simpler meshes (the preset's lodChunks), and the triangle
   * guard (main.ts) still pulls the view in while a view is heavy. LOW's short view (a slow phone at its
   * lowest resolution) wins. Elsewhere: the Options' distance for the graphics level in use.
   */
  private applyDistance() {
    const p = quality.get()
    if (this.world.ground) {
      this.terrain.setRadius(p.short ? p.renderDistance : LAYOUT_VIEW_CHUNKS)
      return
    }
    const chosen = options.get()[DIST_KEY[p.name]]
    const r = p.short ? Math.min(chosen, p.renderDistance) : Math.min(chosen, p.maxDistance)
    this.terrain.setRadius(Math.max(2, Math.min(8, r)))
  }

  /** the screen over the land being made (entering a world, a long jump) */
  enterScreen: EnterScreen

  /**
   * put the player into the loaded world (terrain already started); title: the world's name for the
   * entering screen. local: the local lobby as the game starts (its shaders: main.ts, a program a task)
   */
  private enterWorld(pos: Spawn, spawn: Spawn, title: string, local = false) {
    // the land round the player is made and drawn behind the entering screen (up already when the world
    // was chosen on this device; a multiplayer world: from here)
    this.enterScreen.show(title)
    this.spawn = spawn
    // the player's place first, and the land round it asked of the terrain worker at once: it generates
    // while the main thread builds the rest below (1.4 s on a slow phone that the worker used to sit out)
    this.control.respawn(pos.x, pos.y, pos.z)
    this.terrain.update()
    // the shaders (usually compiled while the room was joined already; the local lobby: a program a task
    // under the entering screen, which waits for them: main.ts), then the creature models not built yet,
    // a slice at a time between the arriving chunks (not when each first walks into view)
    if (!local) this.warmShaders?.()
    if (local) setTimeout(() => this.inventoryScreen.warm(), 0)
    else this.inventoryScreen.warm()
    // (Build Ground: no creatures ever come, sim/session.ts; a model wanted all the same is built when first
    // seen. Asked of the world's kind, not world.ground: that one waits for the room)
    if (this.terrain.genVersion !== GEN_GROUND) this.world.renderer.buildAllSoon()
    this.control.active = true
    this.control.paused = false
    this.enterScreen.start()
    this.onPlay()
  }

  /**
   * Join a room (matchmaker only: joinOrCreate with its worldId). A room busy on another server shows
   * the busy panel, which keeps retrying. fromPanel: a retry of the busy panel (one try each; the panel
   * is the retry loop). quick: Quick Play's pick (full: it picks again).
   */
  async joinWorld(target: WorldTarget, opts: { fromPanel?: boolean; quick?: boolean; mine?: boolean; noLock?: boolean } = {}): Promise<'joined' | 'full' | 'failed' | 'gone'> {
    const fromPanel = !!opts.fromPanel
    if (this.joining || (this.playing && !this.world.local)) return 'failed'
    this.joining = true
    this.say('Connecting...')
    boxity.screen('lobby')
    try {
      const snap = await this.network.join(target, !fromPanel)
      // the player pressed Cancel on the busy panel while this try was running: stay out
      if (fromPanel && !this.busyTarget) {
        this.network.leave()
        return 'failed'
      }
      this.hideBusy()
      // saved progress: position and stats from the server, inventory arrives as 'inv_state'
      const w = snap.welcome
      this.waypoints.set(w?.waypoints ?? [])
      // (the server always says; the lobby's middle otherwise)
      const spawn = w?.spawn ?? { ...LOBBY_SPAWN }
      // the local lobby: the room's takes its place where the player stands (the land stays, the room's
      // builds come in: voxel goRemote; the server puts everyone in the lobby, and takes the player's
      // place from their next move)
      const inPlace = this.world.local && snap.gen === GEN_GROUND
      this.world.local = false
      this.groundBar.setStatus('')
      if (inPlace) {
        this.terrain.goRemote(snap.seed)
        this.spawn = spawn
        this.connectTries = 0
        // (the room's builds and players coming in are not a slow device: quality's grace starts again)
        quality.playStarted()
        this.chat.setShown(options.get().chat && this.ownChat())
        performance.mark('mb:room')
      } else {
        this.world.stop()
        this.terrain.newWorld(snap.seed, [], true, snap.gen)
        this.enterWorld(w?.pos ?? spawn, spawn, w?.publicName || w?.world || 'Build Ground')
        // Build Ground: everyone comes into the lobby looking at the gate (north)
        if (this.world.ground) this.control.face(0)
      }
      // the layout's edge is a wall, and a fall out of the world (dug through the bottom) lands back in the lobby
      setLayoutWall(this.world.ground)
      this.control.voidSpot = this.world.ground ? LOBBY_SPAWN : null
      // the whole layout in view: so is everyone in the room, with their real avatar
      this.network.remotePlayers.viewRange = this.world.ground ? LAYOUT_SPAN : 0
      this.applyDistance()
      if (w?.survival) this.control.survival.load(w.survival)
      // the room's game mode (creative: the server runs it so too)
      this.world.setCreative(snap.mode === 'creative')
      this.dueFlyHint()
      if (this.world.ground) this.groundHint()
      if (w && !w.persistent) console.log('[multiplayer] playing as a guest: progress on this server is not saved')
      // a private room: its code for the Invite button (the server tells its maker and the friends who came
      // in with it); the player's own is kept for Play Alone / With Friends next time
      const code = w?.invite || (w?.world && target.invite ? `${w.world}-${target.invite}` : '')
      this.roomCode = w?.private ? code : ''
      if (opts.mine && this.roomCode) setMyRoom(this.roomCode)
      this.groundBar.setInvite(this.roomCode)
      this.roomName = w?.private ? (opts.mine || this.roomCode === myRoom() ? 'Your private room' : w?.publicName || "A friend's room") : 'Public room'
      this.refreshRoomButtons()
      !isMobile && !opts.noLock && !inPlace && this.control.control.lock()
      return 'joined'
    } catch (e) {
      if (e instanceof WorldBusyError) {
        // still busy: (re)start the panel's countdown, unless the player gave up meanwhile
        if (!fromPanel || this.busyTarget) this.showBusy(target, e.worldId)
        return 'failed'
      }
      if (fromPanel) this.hideBusy()
      // full: Quick Play picks another room
      if (isWorldFull(e) && opts.quick) return 'full'
      // the player's own room is gone (or its code no longer opens it): a new one is made (playMine)
      if (opts.mine && (isWorldMissing(e) || isBadInvite(e))) return 'gone'
      console.error('[multiplayer] could not connect', e)
      const short = isWorldMissing(e)
        ? 'Room Not Found'
        : isBadInvite(e)
          ? 'Invalid Code'
          : isWorldFull(e)
            ? 'Room Full'
            : isWorldInactive(e)
              ? 'Room Inactive'
              : isWorldPrivate(e)
                ? 'Private Room'
                : 'Server Offline'
      this.fail(short === 'Server Offline' ? 'Could not reach the server.' : `${short}.`, short === 'Server Offline' || short === 'Room Inactive')
      return 'failed'
    } finally {
      this.joining = false
    }
  }

  /**
   * Quick Play: the server picks the busiest room with a free seat, or a new room is made when every
   * one is full. A room that filled up meanwhile: pick again.
   */
  async quickPlay(): Promise<'joined' | 'full' | 'failed'> {
    for (let attempt = 0; attempt < 3; attempt++) {
      let pick: QuickPick
      try {
        // (the first pick was asked for as the page started: network warmJoin)
        pick = await ((attempt === 0 && takeQuickPlay('plots')) || quickPlay([], 'plots'))
      } catch (e) {
        this.fail(e instanceof ApiError && e.kind === 'offline' ? 'Could not reach the server.' : 'Rooms are not available right now.', true)
        return 'failed'
      }
      const target: WorldTarget = pick.worldId ? { worldId: pick.worldId } : { create: true, mode: 'plots', publicName: 'Build Ground' }
      this.say(pick.worldId ? 'Joining a room...' : 'Opening a new room...')
      const r = await this.joinWorld(target, { quick: true })
      // ('gone' is only for the player's own room)
      if (r !== 'full') return r === 'gone' ? 'failed' : r
    }
    this.fail('Every room filled up just now.', true)
    return 'failed'
  }

  // ------------------------------------------------------------ the way in (no title page)

  /** the boot screen (index.html) is up: it stays until the player stands in a room (or the way in failed) */
  private bootUp = true
  /** the first frame is drawn (main.ts firstFrame) */
  private framed = false
  /** main.ts, once the first frame is drawn: the boot screen goes as soon as a room is in too */
  firstFrame() {
    this.framed = true
    if (this.playing || this.connectOpen || this.busyTarget) this.endBoot()
  }
  /** the boot screen away (the entering screen under it looks the same: it seems to carry on) */
  private endBoot() {
    if (!this.bootUp || !this.framed) return
    this.bootUp = false
    bootDone()
  }

  /** the one line saying what is happening on the way in: the boot screen's, the connect screen's or the entering screen's */
  private say(text: string) {
    if (this.world.local) this.groundBar.setStatus(text)
    else if (this.bootUp) bootStep(text, 97)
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
   * Into a room by `way` (from the lobby of another one: that room is left first, the entering screen
   * covering the change). A failure: the connect screen says why.
   */
  private async enter(way: () => Promise<'joined' | 'full' | 'failed' | 'gone'>) {
    if (this.entering || this.joining || this.openingMine) return
    // out of the room played (another one is joined)
    if (this.playing && !this.world.local) {
      !isMobile && this.control.control.unlock()
      this.leaveRoom()
    }
    // every way in walks the local lobby while it runs, as at the start: a room change, the connect screen's
    // Try Again (the land stood frozen behind it before, with nothing to say a room was being joined)
    if (!this.playing) {
      this.hideConnect()
      this.openLocalLobby()
    }
    // (a failure: the player walks on, and it is tried again the same way)
    this.localWay = way
    if (!navigator.onLine) {
      this.fail('No internet connection.', true)
      this.localFailed()
      return
    }
    this.entering = true
    this.failure = ''
    this.failureRetry = false
    try {
      // (a screen open in the local lobby stays)
      this.hideConnect()
      const r = await way()
      // (the busy panel retries by itself)
      if (r !== 'joined' && !this.busyTarget) {
        if (this.world.local) this.localFailed()
        else if (!this.playing) this.showConnect(this.failure || 'Could not join a room.', this.failureRetry)
      }
    } finally {
      this.entering = false
    }
  }

  /**
   * The local lobby (the user, 2026-12-16: walk in the lobby while the room is joined). As the game starts
   * the Build Ground lobby is made here (its land is the same in every room: sim/ground.ts) and the player
   * walks in it while the way in runs: on a phone over 4G the room takes seconds more than the lobby (the
   * platform's script, its matchmaker and relay). Nothing is built, broken or used, and the ground past the
   * gate is a wall, until the room is in: its lobby then takes this one's place where the player stands
   * (joinWorld). The pill at the top says how joining goes.
   */
  private openLocalLobby() {
    if (this.playing) return
    this.world.local = true
    this.terrain.newWorld(GROUND_LOOK_SEED, [], false, GEN_GROUND)
    this.waypoints.set([])
    // (Build Ground rooms are creative: the room says so again once in)
    this.world.setCreative(true)
    // the building blocks a new player starts with, in the hotbar from the first moment (the room's own
    // bag takes their place once in: the server gives the same to an empty hotbar)
    const inv = this.control.inventory
    if (inv.slots.every(s => !s)) {
      STARTER_HOTBAR.forEach((id, i) => (inv.slots[i] = { id, count: 64 }))
      inv.changed()
    }
    this.network.remotePlayers.viewRange = LAYOUT_SPAN
    this.applyDistance()
    this.enterWorld(LOBBY_SPAWN, LOBBY_SPAWN, 'Build Ground', true)
    this.control.face(0)
    setLayoutWall(true, true)
    this.control.voidSpot = LOBBY_SPAWN
    this.roomName = 'Joining a room...'
    this.refreshRoomButtons()
    this.groundBar.setStatus('Joining a room...')
    performance.mark('mb:local')
  }
  /** the local lobby's way in (tried again after a failure) */
  private localWay: () => Promise<'joined' | 'full' | 'failed' | 'gone'> = () => this.defaultWay()
  /**
   * The way in failed in the local lobby: the server's trouble (or no internet) is tried again by itself
   * while the player walks on (5 s, then 10, 20, 30 at most; the pause menu's buttons try at once), anything
   * else (a room gone, a wrong code) is the connect screen's
   */
  private localFailed(what = 'No room yet') {
    if (!this.failureRetry) {
      this.leaveRoom()
      this.showConnect(this.failure || 'Could not join a room.', false)
      return
    }
    if (this.connectTimer) clearInterval(this.connectTimer)
    let left = Math.min(30, 5 * 2 ** this.connectTries++)
    const tick = () => {
      if (left <= 0 || !this.world.local) {
        if (this.connectTimer) clearInterval(this.connectTimer)
        this.connectTimer = null
        if (this.world.local) void this.enter(this.localWay)
        return
      }
      this.groundBar.setStatus(`${what}: trying again in ${left} s`)
      left--
    }
    tick()
    this.connectTimer = setInterval(tick, 1000)
  }
  /** the way in when nothing says otherwise: the way the player came in last (their own room, or a public one) */
  private defaultWay() {
    return lastPlay() === 'mine' ? this.playMine() : this.joinPublic()
  }

  /** a public room: the busiest with a free seat (or a new one) */
  private async joinPublic() {
    setLastPlay('public')
    this.say('Finding a room...')
    return this.quickPlay()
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
    el.className = 'enter-screen connect-screen hidden'
    // the fort stands built (index.html .fort), its blocks no longer falling
    el.innerHTML =
      '<div class="es-stars"></div><div class="es-hills"></div><div class="es-title">BUILD A FORT</div>' +
      '<div class="fort" aria-hidden="true"><div class="ghost"></div><div class="rise"><div class="stone"></div><i class="slit l"></i><i class="slit r"></i><i class="gate"></i></div><i class="flag l"></i><i class="flag r"></i><i class="drop"></i></div>'
    this.connectMsg.className = 'cs-msg'
    this.connectNote.className = 'cs-retry'
    const buttons = document.createElement('div')
    buttons.className = 'cs-buttons'
    const again = document.createElement('button')
    again.className = 'button cs-play'
    again.textContent = 'Try Again'
    again.addEventListener('click', () => void this.enter(() => this.defaultWay()))
    buttons.append(again)
    el.append(this.connectMsg, buttons, this.connectNote)
    document.body.appendChild(el)
  }
  private showConnect(why: string, retry: boolean) {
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
        void this.enter(() => this.defaultWay())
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

  // ------------------------------------------------------------ with friends, or alone

  /** the private room played now: its code to send friends ('' : a public room) */
  private roomCode = ''
  /** the With Friends and Invite panels (ui/friends: loaded when one first opens) */
  private friendsUi: Promise<typeof import('./friends')> | null = null
  private friendsPanel: FriendsPanel | null = null
  private invitePanel: InvitePanel | null = null
  private loadFriendsUi() {
    return (this.friendsUi ??= import('./friends').catch(e => {
      this.friendsUi = null
      throw e
    }))
  }

  /**
   * With Friends: the player's own private room (only those invited or with its code come in, up to 8),
   * made the first time. Its code is kept on this device, and an account finds it again on another one.
   * invite: the Invite panel once in.
   */
  async playMine(invite = false): Promise<'joined' | 'full' | 'failed' | 'gone'> {
    // (from the local lobby too: walked in while the room is opened)
    if ((this.playing && !this.world.local) || this.joining || this.openingMine) return 'failed'
    this.openingMine = true
    setLastPlay('mine')
    this.say('Opening your room...')
    try {
      // (whose room: the identity is the SDK's)
      await boxity.ready
      const code = parseWorldCode(myRoom() || (await this.accountRoom()))
      const opts = { mine: true, noLock: invite }
      let r = code?.invite ? await this.joinWorld(code, opts) : 'gone'
      if (r === 'gone') {
        setMyRoom('')
        const user = boxity.getUser()
        const name = (user?.displayName || user?.username || boxity.guestName()).slice(0, 24)
        r = await this.joinWorld({ create: true, private: true, mode: 'plots', publicName: `${name}'s Room` }, opts)
      }
      if (r === 'joined' && invite) void this.openInvite()
      return r
    } finally {
      this.openingMine = false
    }
  }
  /** playMine is finding or making the player's room (the other ways in wait) */
  private openingMine = false

  /** a signed-in player's own private room kept in their account (made on another device); '' none */
  private async accountRoom() {
    if (!boxity.getUser()) return ''
    try {
      const { worlds } = await myWorlds()
      const mine = worlds.filter(w => w.private && w.invite && modeOfWorld(w) === 'plots').sort((a, b) => b.lastPlayed - a.lastPlayed)[0]
      return mine?.invite ?? ''
    } catch {
      return ''
    }
  }

  /**
   * The pause menu's With Friends: in a private room, the Invite panel (friends and the code); elsewhere the
   * player's own private room (then Invite), or a friend's room by its code
   */
  private async openFriends() {
    if (this.entering || this.joining || this.openingMine) return
    if (this.playing && this.roomCode) return this.openInvite()
    const ui = await this.loadFriendsUi()
    await boxity.ready
    this.friendsPanel ??= new ui.FriendsPanel({
      myRoom: () => myRoom(),
      parseCode: text => parseWorldCode(text),
      openMine: () => void this.enter(() => this.playMine(true)),
      joinCode: (code: RoomCode) => void this.enter(() => this.joinWorld(code)),
      onClose: () => boxity.screen(this.playing && !this.menuOpen ? 'gameplay' : 'menu')
    })
    this.friendsPanel.open()
    boxity.screen('panel')
  }

  /** Invite, in a private room: its code and link to send friends */
  private async openInvite() {
    if (!this.roomCode) return
    const ui = await this.loadFriendsUi()
    // back to building once it closes (a desktop's mouse is the game's again), unless the pause menu is
    // open under it (opened from there)
    this.invitePanel ??= new ui.InvitePanel({
      friends: () => boxity.getFriends(),
      invite: userId => boxity.inviteFriend(userId),
      signedIn: () => !!boxity.getUser(),
      game: GAME_SLUG,
      onClose: () => {
        if (this.playing && !this.menuOpen && !isMobile) this.control.control.lock()
        if (this.playing && !this.menuOpen) boxity.screen('gameplay')
      }
    })
    if (!this.roomCode) return
    this.invitePanel.open(this.roomCode, boxity.inviteLink(this.roomCode, true))
    boxity.screen('panel')
  }

  /** the busy panel: tries again every 10 s on its own, Retry tries now */
  private showBusy(target: WorldTarget, worldId: string) {
    this.busyTarget = target
    this.busyAt = performance.now()
    this.busyEl.querySelector('.busy-world')!.textContent = worldId ? `World ${worldId}` : ''
    this.busyEl.classList.remove('hidden')
    boxity.screen('panel')
    // (over the boot screen it would not show)
    this.endBoot()
    if (this.busyTimer) return
    this.busyTimer = setInterval(() => {
      if (!this.busyTarget) return
      const left = Math.max(0, 10 - Math.floor((performance.now() - this.busyAt) / 1000))
      this.busyEl.querySelector('.busy-next')!.textContent = this.joining ? 'Trying...' : `Next try in ${left} s`
      ;(this.busyEl.querySelector('.busy-retry') as HTMLButtonElement).disabled = this.joining
      if (left === 0 && !this.joining) void this.joinWorld(this.busyTarget, { fromPanel: true })
    }, 250)
  }

  private hideBusy() {
    this.busyTarget = null
    if (this.busyTimer) clearInterval(this.busyTimer)
    this.busyTimer = null
    this.busyEl.classList.add('hidden')
  }

  /** The pause menu's room buttons: Public Room in a private room, With Friends always; the room's name over them */
  private refreshRoomButtons() {
    this.publicBtn?.classList.toggle('hidden', !this.roomCode)
    if (this.friendsBtn) {
      const label = this.roomCode ? 'Invite Friends' : 'With Friends'
      if (this.friendsBtn.textContent !== label) this.friendsBtn.textContent = label
    }
    if (this.roomEl && this.roomEl.textContent !== this.roomName) this.roomEl.textContent = this.roomName
  }

  // ------------------------------------------------------------ screens

  openInventory(size: 2 | 3) {
    if (!this.playing) return
    this.inventoryScreen.open(size)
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
      this.signEditor.isOpen ||
      this.inventoryScreen.isOpen ||
      this.backpackScreen.isOpen ||
      this.chestScreen.isOpen ||
      this.machineScreen.isOpen ||
      this.funnelScreen.isOpen
    )
  }

  closeScreens() {
    this.chat.close(false)
    this.signEditor.close(false)
    this.inventoryScreen.close()
    this.backpackScreen.close()
    this.chestScreen.close()
    this.machineScreen.close()
    this.funnelScreen.close()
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
  /** an inventory / chest / machine screen is open */
  private invScreenOpen = false
  /**
   * An inventory / chest / machine screen opened or closed (only then, never per frame): a hint showing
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

  /** a creative world is starting: say how to fly once the game is on (until the player has flown once) */
  private flyHintDue = false
  private dueFlyHint() {
    this.flyHintDue = this.world.creative && !hasFlown()
  }

  /** The local player died: own death UI in the centre, Boxity countdown on Respawn. */
  onDie() {
    this.closeScreens()
    // mod-style: a waypoint where you died, so you can find your things
    const b = this.control.body
    this.waypoints.setDeath(b.x, b.y, b.z)
    this.crossHair.classList.add('hidden')
    this.hud.showDeath()
    !isMobile && this.control.control.unlock()
  }

  onRespawn() {
    // the room's spawn (the server picks it: network.onSpawnSpot)
    const at = this.spawn
    this.control.respawn(at.x, at.y, at.z)
    this.crossHair.classList.remove('hidden')
    !isMobile && this.control.control.lock()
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
    // creative: how to fly, a moment after the game starts (players never found the double tap)
    if (this.flyHintDue) {
      this.flyHintDue = false
      setTimeout(() => {
        if (!this.playing || this.menuOpen || !this.world.creative || this.control.flying) return
        this.toast(document.body.classList.contains('mobile') ? 'To fly: tap Fly (or double-tap Jump)' : 'To fly: press Space twice quickly', 7000)
      }, 1200)
    }
    this.chat.setShown(this.network.connected && options.get().chat && this.ownChat())
    if (isMobile) {
      this.joystick.init()
      this.joystick.setVisible(true)
    }
    this.menu?.classList.add('hidden')
    this.crossHair.classList.remove('hidden')
    this.hotbar.setVisible(true)
    this.hud.setVisible(true)
    this.groundBar.set(this.world.ground)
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
    this.menu?.classList.remove('hidden')
    this.crossHair.classList.add('hidden')
    // the Lobby / Invite bar would lie over the menu's title (and, held upright, Boxity's badge); back on Resume
    this.groundBar.set(false)
    // (the room keeps running while the menu is open)
    boxity.screen('menu')
  }

  /** out of the room (to another one, or the connect screen): the world stopped, the play screens away */
  leaveRoom = () => {
    this.world.local = false
    this.groundBar.setStatus('')
    this.enterScreen.hide()
    this.closeScreens()
    this.chat.setShown(false)
    this.menuOpen = true
    this.labels.setShown(false)
    this.hud.hideDeath()
    this.network.connected && this.network.leave()
    this.control.active = false
    this.world.stop()
    this.terrain.stop()
    this.playing = false
    this.menu?.classList.add('hidden')
    this.groundBar.set(false)
    this.roomCode = ''
    this.roomName = ''
    this.groundBar.setInvite('')
    this.hotbar.setVisible(false)
    this.joystick.setVisible(false)
    this.hud.setVisible(false)
    this.crossHair.classList.add('hidden')
    this.refreshRoomButtons()
    boxity.gameplayEnd()
  }

  update = () => {
    this.fps.update()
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
    // a screen opened over a drawn bow / raised shield / meal: it stops
    if (this.control.using && (!this.playing || this.anyScreenOpen() || this.menuOpen)) this.control.cancelUse()
    if (!this.playing) return
    const b = this.control.body
    const free = !this.menuOpen && !this.anyScreenOpen() && !this.hud.deathOpen
    this.labels.setShown(free)
    this.labels.update(b.x, b.y, b.z)
    // Build Ground: the bar's button says where it goes (a compare a frame; the DOM changes only at the edge)
    this.groundBar.setOnGround(inGround(Math.floor(b.x), Math.floor(b.z)))
  }
}
