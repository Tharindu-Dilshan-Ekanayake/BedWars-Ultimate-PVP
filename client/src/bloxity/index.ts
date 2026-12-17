/**
 * Boxity integration - the single place the game talks to window.Legion.SDK.
 *
 * - init() on startup (before any namespace is used); a late SDK is taken in when it comes
 * - ONE auth.onUserChanged subscription is the source of truth for auth
 * - settings, ads, chat, player events and avatar changes are fanned out to
 *   the game through small typed listeners
 *
 * The SDK is loaded by <script src="https://sdk.bloxity.io/v1/legion-sdk.min.js">
 * in index.html. Everything here is a no-op when it is missing, so the game
 * still runs on a page that has no Boxity at all.
 */
import { getBloxityEnv, onBloxityEnvChanged } from './env'
import { loadEmotes } from './avatar'

/** Game id this game is registered under on bloxity.io (same as the hosting id). */
export const GAME_SLUG = 'build-a-fort'
/**
 * Ads, for now OFF (set true to bring them back): no banners on any screen (every screen is declared
 * `show: false` and the game never asks for an ad screen), and the game's own death screen (no ad
 * countdown before Respawn). Ad breaks the Boxity portal starts by itself are not the game's to stop;
 * the game still pauses and mutes for them.
 */
export const ADS_ENABLED = false
/**
 * Boxity hosting id of the game server (<id>.host.bloxity.io). Empty means
 * "not hosted on Boxity": the client then connects to a local dev server.
 * The game socket never goes to host.bloxity.io (the matchmaker hands out
 * endpoints); only the menu's HTTP API calls do (network/api.ts).
 * The dev server (npm run dev) always plays on the local server (ws://<page host>:2567): there the
 * SDK's matchmaker points at localhost and would only fail (404) and retry for a minute. The built
 * game (deployed to Legion) uses the hosted server.
 */
export const HOSTING_ID = import.meta.env.DEV ? '' : 'build-a-fort'
/** where a guest's made-up name is kept (this device) */
const GUEST_NAME_KEY = 'minebuild.guestName'
/** this browser's guest secrets (a guest's multiplayer progress): one for each tab open at once */
const GUEST_KEYS = 'minebuild.guestKeys'
const GUEST_KEY_RE = /^[A-Za-z0-9_-]{32,64}$/
/** tabs open at once that each keep a guest of their own (more share the last) */
const GUEST_TABS = 8

/** a new guest secret: 24 random bytes as base64url (32 characters) */
const newGuestSecret = () => {
  const b = crypto.getRandomValues(new Uint8Array(24))
  return btoa(String.fromCharCode(...b))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}
/** the secrets kept (null: this browser keeps nothing) */
const readGuestKeys = (): string[] | null => {
  try {
    const v = JSON.parse(localStorage.getItem(GUEST_KEYS) || '[]') as unknown
    return Array.isArray(v) ? v.filter((k): k is string => typeof k === 'string' && GUEST_KEY_RE.test(k)).slice(0, GUEST_TABS) : []
  } catch {
    return null
  }
}
const writeGuestKeys = (keys: string[]) => {
  try {
    localStorage.setItem(GUEST_KEYS, JSON.stringify(keys))
    return localStorage.getItem(GUEST_KEYS) === JSON.stringify(keys)
  } catch {
    return false
  }
}

/**
 * The secrets are kept in IndexedDB too. Chrome writes localStorage to disk in batches, the next batch
 * up to a minute after the last one, so a browser killed in between (a crash, a phone closing the tab,
 * measured with a headless Chrome closed outright 25 s after the first visit) forgot its guest and with
 * it the island kept on the server under that guest. An IndexedDB write is on disk once its
 * transaction completes, so the secret is used only after that. IndexedDB missing: localStorage alone.
 */
const IDENTITY_DB = 'minebuild-identity'
const idbOpen = () =>
  new Promise<IDBDatabase | null>(resolve => {
    try {
      const r = indexedDB.open(IDENTITY_DB, 1)
      r.onupgradeneeded = () => r.result.createObjectStore('kv')
      r.onsuccess = () => resolve(r.result)
      r.onerror = r.onblocked = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
/** the secrets IndexedDB keeps ([] none or no IndexedDB) */
const idbGuestKeys = async (): Promise<string[]> => {
  const db = await idbOpen()
  if (!db) return []
  return new Promise<string[]>(resolve => {
    try {
      const q = db.transaction('kv', 'readonly').objectStore('kv').get(GUEST_KEYS)
      q.onsuccess = () => {
        const v = q.result as unknown
        resolve(Array.isArray(v) ? v.filter((k): k is string => typeof k === 'string' && GUEST_KEY_RE.test(k)).slice(0, GUEST_TABS) : [])
      }
      q.onerror = () => resolve([])
    } catch {
      resolve([])
    }
  }).finally(() => db.close())
}
/** keep the secrets in IndexedDB (true once on disk) */
const idbWriteGuestKeys = async (keys: string[]) => {
  const db = await idbOpen()
  if (!db) return false
  return new Promise<boolean>(resolve => {
    try {
      const t = db.transaction('kv', 'readwrite', { durability: 'strict' })
      t.objectStore('kv').put(keys, GUEST_KEYS)
      t.oncomplete = () => resolve(true)
      t.onerror = t.onabort = () => resolve(false)
      t.commit?.()
    } catch {
      resolve(false)
    }
  }).finally(() => db.close())
}
/** a lock held for as long as this tab lives; false: another tab holds it */
const holdForTab = (locks: LockManager, name: string) =>
  new Promise<boolean>(resolve => {
    locks
      .request(name, { ifAvailable: true }, lock => {
        resolve(!!lock)
        return lock ? new Promise<void>(() => undefined) : undefined
      })
      .catch(() => resolve(false))
  })
/** this tab's guest secret: the first that no other open tab holds (made when there is none); '' none */
const takeGuestKey = async (): Promise<string> => {
  const locks = typeof navigator !== 'undefined' && 'locks' in navigator ? navigator.locks : null
  const pick = async () => {
    const stored = readGuestKeys()
    if (!stored) return ''
    // the copy on disk wins when localStorage lost some (or all); each copy gets what the other has
    const kept = await idbGuestKeys()
    const keys = kept.length > stored.length ? kept : stored
    if (keys !== stored) writeGuestKeys(keys)
    if (keys.length > kept.length) await idbWriteGuestKeys(keys)
    for (let i = 0; i < GUEST_TABS; i++) {
      if (i >= keys.length) {
        keys.push(newGuestSecret())
        if (!writeGuestKeys(keys)) return ''
        // used only once it is on disk
        await idbWriteGuestKeys(keys)
      }
      // (a browser without locks: one guest for all its tabs)
      if (!locks || (await holdForTab(locks, `minebuild-guest-${i}`))) return keys[i]
    }
    return keys[GUEST_TABS - 1]
  }
  // one tab picks at a time: two tabs opened together never make two secrets for one place
  return locks ? locks.request('minebuild-guest-list', pick) : pick()
}

export const SETTING_KEYS = [
  'master_volume',
  'music_volume',
  'graphics_quality',
  'show_fps',
  'camera_sensitivity',
  'enable_chat',
  'fullscreen'
] as const
export type SettingKey = (typeof SETTING_KEYS)[number]

export type ScreenType = 'menu' | 'lobby' | 'results' | 'panel' | 'gameplay'

type Listener<T> = (value: T) => void

class Emitter<T> {
  private set = new Set<Listener<T>>()
  on = (cb: Listener<T>) => {
    this.set.add(cb)
    return () => {
      this.set.delete(cb)
    }
  }
  emit = (v: T) => {
    for (const cb of this.set) {
      try {
        cb(v)
      } catch (e) {
        console.error('[bloxity] listener error', e)
      }
    }
  }
}

class Boxity {
  /** null when the SDK script did not load */
  sdk: LegionSDK | null = null
  initialized = false
  /** true while a Boxity ad break is running (simulation paused, audio muted) */
  adBreak = false

  // fan-out
  readonly onUser = new Emitter<LegionUser | null>()
  readonly onSetting = new Emitter<{ key: SettingKey; value: string }>()
  readonly onAdBreak = new Emitter<boolean>()
  readonly onRespawn = new Emitter<void>()
  readonly onEmote = new Emitter<string>()
  readonly onChat = new Emitter<LegionChatMessage>()
  readonly onAvatar = new Emitter<LegionEquipped>()
  readonly onProportions = new Emitter<LegionProportions>()

  private screenHandle: LegionAdScreen | null = null
  private unsubs: (() => void)[] = []

  private settle = () => {}
  /**
   * Settles once the SDK is in (init found it) or known to be missing (giveUp). Joining a room waits for
   * it: the matchmaker and the player's identity are the SDK's. The menu does not (main.ts: 1.5 s at most).
   */
  readonly ready = new Promise<void>(resolve => (this.settle = resolve))
  /** what the game told the platform before the SDK came (a late SDK is told it then) */
  private loaded = false
  private inGameplay = false
  private room = ''

  /**
   * Call on startup, before anything else touches the SDK. Its script not in yet (slow on a phone): the
   * game goes on without it, and init() is called again when it arrives (or giveUp() when it never does).
   */
  init() {
    if (this.initialized) return
    const sdk = window.Legion?.SDK ?? null
    if (!sdk) return
    this.initialized = true
    this.sdk = sdk

    try {
      sdk.init({ gameSlug: GAME_SLUG })
    } catch (e) {
      console.error('[bloxity] init failed', e)
      this.sdk = null
      this.settle()
      return
    }

    // features Boxity draws itself (emote picker), and the players' walking animations (bloxity/avatar.ts)
    sdk.game.registerFeature('emotes')
    sdk.game.registerFeature('walks')

    // ad breaks: pause + mute; resume + restore
    this.unsubs.push(
      sdk.ads.onBreakStart(() => {
        this.adBreak = true
        this.onAdBreak.emit(true)
      }),
      sdk.ads.onBreakEnd(() => {
        this.adBreak = false
        this.onAdBreak.emit(false)
      })
    )

    // every screen the game has; gameplay banners stay OFF (default). Ads off: no banners anywhere
    if (ADS_ENABLED)
      sdk.ads.declareScreens({
        menu: {
          slots: [
            { position: 'middle-left', sizes: ['300x600', '160x600'] },
            { position: 'middle-right', sizes: ['300x600', '160x600'] },
            { position: 'bottom-center', sizes: ['728x90', '320x50'] }
          ]
        },
        panel: {},
        gameplay: {}
      })
    else {
      sdk.ads.declareScreens({ menu: { show: false }, lobby: { show: false }, results: { show: false }, panel: { show: false }, gameplay: { show: false } })
      try {
        sdk.ads.hideScreen()
      } catch {
        /* ignore */
      }
    }

    // settings: registering a listener also shows the control in the portal menu
    for (const key of SETTING_KEYS) {
      this.unsubs.push(
        sdk.settings.listen(key, value => this.onSetting.emit({ key, value }))
      )
    }
    // every setting applied once now (listen already fires with the current value; this is the SDK's own catch-all)
    try {
      sdk.settings.triggerAll()
    } catch {
      /* an older SDK */
    }

    // player events from the portal
    this.unsubs.push(
      sdk.player.onEvent((event, data) => {
        if (event === 'respawn_request') this.onRespawn.emit()
        else if (event === 'play_emote' && typeof data === 'string') this.onEmote.emit(data)
      })
    )

    // chat (Boxity draws the chat box; we only draw bubbles)
    this.unsubs.push(sdk.chat.onMessage(m => this.onChat.emit(m)))

    // avatar changes of the local player
    this.unsubs.push(
      sdk.avatar.onAvatarChanged(eq => this.onAvatar.emit(eq)),
      sdk.avatar.onProportionsChanged(p => this.onProportions.emit(p))
    )

    // emote catalogue (clips) - once at startup
    void loadEmotes(getBloxityEnv().apiUrl)
    this.unsubs.push(onBloxityEnvChanged(env => void loadEmotes(env.apiUrl)))

    // THE auth subscription: fires immediately with the current state
    this.unsubs.push(
      sdk.auth.onUserChanged(user => {
        console.log(
          '[bloxity] user:',
          user ? `${user.displayName || user.username} (@${user.username})` : 'guest / logged out'
        )
        this.onUser.emit(user)
      })
    )

    // came after the menu was up: what the platform missed meanwhile
    try {
      if (this.loaded) sdk.game.loadingEnd()
      if (this.room) sdk.game.updateRoom(this.room)
      if (this.inGameplay) sdk.game.gameplayStart()
    } catch (e) {
      console.warn('[bloxity] late catch-up failed', e)
    }
    this.settle()
    console.log('[bloxity] init ok', { env: getBloxityEnv(), embedded: this.isEmbedded() })
  }

  /** the SDK never came (failed to load, blocked, or 15 s): the game runs without Boxity */
  giveUp() {
    if (this.initialized) return
    this.initialized = true
    console.warn('[bloxity] SDK not loaded; running without Boxity')
    this.settle()
  }

  // ------------------------------------------------------------ helpers

  isEmbedded() {
    try {
      return !!this.sdk?.portal.isEmbeddedInLegion()
    } catch {
      return false
    }
  }

  /** Current user, always read fresh (never cached). */
  getUser() {
    return this.sdk?.auth.getUser() ?? null
  }

  getToken() {
    return this.sdk?.auth.getToken() ?? null
  }

  /** Boxity guest identity (name + pfp) when not signed in. */
  getGuest() {
    try {
      return this.sdk?.auth.getGuest?.() ?? null
    } catch {
      return null
    }
  }

  /**
   * The name a player without a Bloxity account plays under: Boxity's guest name, else one made up
   * once and kept on this device ("Guest 4821"). (The game has no sign in / out of its own: a player
   * is signed in with their Bloxity account, or plays as a guest.)
   */
  guestName() {
    const g = this.getGuest()
    const name = g?.displayName || g?.username
    if (name) return name
    try {
      let saved = localStorage.getItem(GUEST_NAME_KEY)
      if (!saved) {
        saved = `Guest ${1000 + Math.floor(Math.random() * 9000)}`
        localStorage.setItem(GUEST_NAME_KEY, saved)
      }
      return saved
    } catch {
      return 'Guest'
    }
  }

  private guestSecret: Promise<string> | null = null
  /**
   * The secret that brings a guest's multiplayer progress back on their next visit (inventory, island,
   * where they were): made once, kept by this browser and sent only to the game server, which keeps a
   * hash of it. Each tab open at the same time holds one of its own, so two tabs are still two players;
   * the first tab gets the usual one. '' when this browser keeps nothing (that guest's progress lasts a
   * visit). A player signed in sends it too: what they played here as a guest becomes their account's.
   */
  guestKey(): Promise<string> {
    return (this.guestSecret ??= takeGuestKey().catch(() => ''))
  }

  getEquipped(): LegionEquipped {
    try {
      return this.sdk?.avatar.getEquipped() ?? {}
    } catch {
      return {}
    }
  }

  getProportions(): Partial<LegionProportions> {
    try {
      return this.sdk?.avatar.getProportions() ?? {}
    } catch {
      return {}
    }
  }

  async getFriends() {
    try {
      return (await this.sdk?.social.getFriends()) ?? []
    } catch {
      return []
    }
  }

  /**
   * Invite friends: Boxity's link to this game carrying a code (`ref`: Build Ground's room code, ui/rooms.ts
   * linkedRoom). In a room (`inRoom`) it also carries the room, so the friend lands in the same one;
   * elsewhere none. Without the SDK: this page's own address (?join=).
   */
  inviteLink(code: string, inRoom: boolean) {
    try {
      const link = this.sdk?.social.getInviteFriendsLink({ ref: code, ...(inRoom ? {} : { roomId: '', partyId: '' }) })
      if (link) return link
    } catch {
      /* the page's own address below */
    }
    return `${location.origin}${location.pathname}?join=${encodeURIComponent(code)}`
  }

  /**
   * Boxity's invite into the room played now: the friend gets a message, and its Join opens the game in this
   * room. The room is told to Boxity first (updateRoom), so the invite carries the right one.
   */
  async inviteFriend(userId: string) {
    if (!this.sdk || !userId) return false
    try {
      if (this.room) this.sdk.game.updateRoom(this.room)
      return !!(await this.sdk.social.inviteFriend(userId))
    } catch (e) {
      console.warn('[bloxity] invite failed', e)
      return false
    }
  }

  /** Boxity's sign-in popup (a guest asked to sign in); true once signed in */
  async signIn() {
    try {
      return !!(await this.sdk?.auth.showAuthPopup())
    } catch {
      return false
    }
  }

  async getGemsBalance() {
    try {
      return (await this.sdk?.gems.getBalance()) ?? 0
    } catch {
      return 0
    }
  }

  /** Shop helpers: skus only, prices come from Boxity's catalog. */
  getProducts() {
    return this.sdk?.gems.getProducts() ?? Promise.resolve([])
  }
  requestPurchase(sku: string) {
    return this.sdk?.gems.requestPurchase(sku) ?? Promise.resolve({ success: false, error: 'no sdk' })
  }

  /** Push a value changed in the game's own settings screen to Boxity. */
  setSetting(values: Partial<Record<SettingKey, string | number | boolean>>) {
    try {
      this.sdk?.settings.set(values)
    } catch {
      /* ignore */
    }
  }

  // ------------------------------------------------------------ lifecycle

  loadingStep(text: string) {
    this.sdk?.game.loadingStep(text)
  }
  loadingEnd() {
    this.loaded = true
    this.sdk?.game.loadingEnd()
  }
  gameplayStart() {
    this.inGameplay = true
    this.sdk?.game.gameplayStart()
  }
  gameplayEnd() {
    this.inGameplay = false
    this.sdk?.game.gameplayEnd()
  }
  updateRoom(roomId: string) {
    this.room = roomId
    this.sdk?.game.updateRoom(roomId)
  }
  playerJoined(username: string) {
    if (username) this.sdk?.game.playerJoined(username)
  }
  playerInRoom(username: string) {
    if (username) this.sdk?.game.playerInRoom(username)
  }

  /** Report an opened screen; Boxity places banners around it. */
  screen(type: ScreenType) {
    if (!this.sdk || !ADS_ENABLED) return
    try {
      this.screenHandle = this.sdk.ads.screen(type)
    } catch (e) {
      console.warn('[bloxity] ads.screen failed', e)
    }
  }
  hideScreen() {
    if (!this.sdk) return
    try {
      if (this.screenHandle) this.screenHandle.hide()
      else this.sdk.ads.hideScreen()
    } catch {
      /* ignore */
    }
    this.screenHandle = null
  }

  /** Chat bubble above a player's root object (two short lines, 4 s). */
  attachBubble(THREE: unknown, root: unknown, m: LegionChatMessage) {
    if (!this.sdk) return
    try {
      this.sdk.chat.attachBubble(THREE, root, this.sdk.chat.bubbleText(m))
    } catch (e) {
      console.warn('[bloxity] bubble failed', e)
    }
  }

  requestFullscreen(on: boolean) {
    if (!this.sdk) return
    on ? this.sdk.portal.requestFullscreen() : this.sdk.portal.exitFullscreen()
  }

  /** Boxity's avatar customizer (Options: Skin Customization) */
  showCustomizer() {
    try {
      this.sdk?.avatar.showCustomizer()
    } catch (e) {
      console.warn('[bloxity] customizer failed', e)
    }
  }

  dispose() {
    for (const u of this.unsubs) u()
    this.unsubs = []
  }
}

export const boxity = new Boxity()
