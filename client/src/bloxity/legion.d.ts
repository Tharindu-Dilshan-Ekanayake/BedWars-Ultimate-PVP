/**
 * Minimal typings for the Boxity SDK (global `window.Legion.SDK`), loaded by
 * <script src="https://sdk.bloxity.io/v1/legion-sdk.min.js"> in index.html.
 * Only the surface this game uses is typed.
 */
export {}

declare global {
  interface LegionUser {
    _id: string
    username: string
    displayName?: string
    email?: string
    pfp?: string
    avatar?: unknown
  }

  interface LegionFriend {
    _id: string
    username: string
    displayName?: string
    pfp?: string
    presence?: {
      status: 'online' | 'in-game' | 'in_game' | 'away' | 'offline'
      currentGame?: string
      currentRoom?: string
      gameSlug?: string
      gameName?: string
    }
  }

  /** ids only; '-1' / '' / null / 'undefined' mean "not equipped" */
  type LegionEquipped = Record<string, string | null | undefined>

  interface LegionAccessorySlot {
    type: string
    field: string
    bone: string
    mirrorBone?: string
    mirroredFile?: boolean
    origin: [number, number, number]
    inheritScale: boolean
    dir: string
    label: string
  }

  interface LegionProportions {
    height: number
    shoulderWidth: number
    armLength: number
    legOffsetX: number
    torsoScaleX: number
    neckHeight: number
    headScale: number
  }

  interface LegionCharacter {
    id: string
    name: string
    glbUrl: string
    textureUrl?: string
    rig: {
      joints: Record<string, number[]>
      anchors: Record<string, number>
      height: number
      fit?: {
        head: { min: number[]; max: number[] }
        torso: { min: number[]; max: number[] }
      }
    }
  }

  interface LegionDressHandle {
    update(outfitKey: string): Promise<boolean>
    say(text: string): void
    onChange(cb: (key: string) => void): () => void
    dispose(): void
  }

  interface LegionChatMessage {
    userId: string
    username: string
    text: string
    isGif: boolean
    at: number
    isLocalPlayer: boolean
  }

  interface LegionAdScreen {
    state: 'pending' | 'showing' | 'closed'
    onStateChange(cb: (state: string, reason?: string) => void): () => void
    hide(): void
  }

  interface LegionEmoteClip {
    len: number
    loop: boolean
    tracks: Record<string, [number, number, number, number][]>
  }
  interface LegionEmote {
    id: string
    name: string
    price: number
    free: boolean
    icon?: string
    clip: LegionEmoteClip
  }

  interface LegionSDK {
    init(opts: { gameSlug: string }): void
    environment(): {
      env: 'prod' | 'stage' | 'local'
      apiUrl: string
      playUrl: string
      portalUrl: string
      staticUrl: string
    }
    onEnvironmentChanged(cb: (env: unknown) => void): () => void

    auth: {
      getUser(): LegionUser | null
      getGuest?(): { username: string; displayName: string; pfp: string } | null
      getToken(): string | null
      isLoggedIn(): boolean
      showAuthPopup(): Promise<LegionUser | null>
      logout(): void
      onUserChanged(cb: (user: LegionUser | null) => void): () => void
      authenticateWithServer(url: string): Promise<unknown>
    }

    avatar: {
      getEquipped(): LegionEquipped
      getAccessorySlots(): LegionAccessorySlot[]
      getAccessoryUrls(
        field: string,
        id: string | null | undefined
      ): { mesh: string; texture: string } | null
      getOverlaySlots(): { type: string; field: string; dir: string; label: string }[]
      getSkinTextureUrl(): string
      getSkinTextureUrlFor(equipped: LegionEquipped): string
      getOutfitKey(): string
      getOutfitKeyFor?(equipped: LegionEquipped): string
      getProportions(): LegionProportions
      getCharacter(): Promise<LegionCharacter | null>
      getCharacterFor(equipped: LegionEquipped): Promise<LegionCharacter | null>
      characterAccessoryMatrix(character: LegionCharacter, bone: string): number[] | null
      onAvatarChanged(cb: (equipped: LegionEquipped) => void): () => void
      onProportionsChanged(cb: (p: LegionProportions) => void): () => void
      showCustomizer(): void
      getEmotes?(): Promise<LegionEmote[]>
      getEmoteCatalog?(): Promise<LegionEmote[]>
      /** walking animations (registerFeature('walks')): null = the game's own walk */
      getWalk?(): Promise<{ id: string; name: string; clip: LegionEmoteClip } | null>
      getWalkById?(id: string): Promise<{ id: string; name: string; clip: LegionEmoteClip } | null>
    }

    character?: {
      isEnabled(): boolean
      canDress(outfitKey: string): boolean
      dress(opts: {
        THREE: unknown
        GLTFLoader: unknown
        root: unknown
        outfitKey: string
        proportions?: 'game'
        playerId?: string
        chatBubbles?: boolean
      }): Promise<LegionDressHandle | null>
    }

    social: {
      getFriends(): Promise<LegionFriend[]>
      inviteFriend(userId: string): Promise<boolean>
      getInviteFriendsLink(options?: Record<string, string>): string
    }

    settings: {
      listen(key: string, cb: (value: string) => void): () => void
      get(key: string): string
      getAll(): Record<string, string>
      set(values: Record<string, string | number | boolean>): void
      triggerAll(): void
      refresh(): void
    }

    game: {
      loadingStep(text: string): void
      loadingEnd(): void
      gameplayStart(): void
      gameplayEnd(): void
      updateRoom(roomId: string, partyId?: string): void
      playerJoined(username: string): void
      playerInRoom(username: string): void
      registerFeature(name: string, version?: number): void
    }

    net: {
      resolveEndpoint(
        hostingId: string,
        opts?: { version?: string }
      ): Promise<{ endpoint: string; roomId: string; cold?: boolean }>
    }

    ads: {
      isAvailable(): boolean
      showRewarded(placement: string): Promise<{
        status: string
        reason?: string
        rewardToken?: string
        test?: boolean
      }>
      declareScreens(screens: Record<string, unknown>): void
      screen(type: string, opts?: Record<string, unknown>): LegionAdScreen
      hideScreen(): void
      onBreakStart(cb: (e?: unknown) => void): () => void
      onBreakEnd(cb: (e?: unknown) => void): () => void
    }

    deathScreen: {
      show(opts?: unknown): {
        onCountdown(cb: (n: number) => void): () => void
        respawn(): boolean
        ready: Promise<void>
      }
      hide(): void
    }

    leaderboard: {
      define(boards: unknown[]): void
      submit(id: string, score: number): Promise<unknown>
      open(id: string): boolean
    }

    player: {
      onEvent(cb: (event: string, data?: unknown) => void): () => void
    }

    chat: {
      bubbleSeconds: number
      onMessage(cb: (m: LegionChatMessage) => void): () => void
      bubbleText(m: LegionChatMessage): string
      attachBubble(THREE: unknown, root: unknown, text: string, opts?: unknown): unknown
    }

    gems: {
      requestPurchase(
        sku: string,
        metadata?: Record<string, unknown>
      ): Promise<{ success: boolean; transactionId?: string; error?: string }>
      getBalance(): Promise<number>
      getProducts(): Promise<
        {
          sku: string
          name: string
          description: string
          price: number
          icon?: string
          kind?: string
          owned?: boolean
        }[]
      >
    }

    party: {
      enable(opts: { maxPartySize: number }): void
      getLaunch(): Promise<unknown>
      joined(roomId: string): void
      failed(reason: string): void
    }

    portal: {
      isInIframe(): boolean
      isEmbeddedInLegion(): boolean
      requestFullscreen(): void
      exitFullscreen(): void
      showMenu(relock?: boolean): void
    }

    api: {
      get(path: string): Promise<unknown>
      post(path: string, body?: unknown): Promise<unknown>
    }
  }

  interface Window {
    Legion?: { SDK: LegionSDK }
    BLOXITY_ENV?: unknown
  }
}
