---
gameSlug: bed-battles
displayName: Bed Battles
hostingId: bed-battles
canDie: false
hasScore: false
gameplayAds: false
screens: [menu, lobby, panel, gameplay]
roomSize: 8
seatCap: 8
sdk: https://sdk.bloxity.io/v1/legion-sdk.min.js
---

# Boxity integration notes

Answers the integration needs from the developer. hasScore was read from the
code (a sandbox with no score of any kind); change it here and in the code if
the design changes.

- **canDie: false** - the game is Build Ground only: every room is creative and
  peaceful, with no damage, hunger or hostile mobs, so players never die. (The
  old survival death UI in [ui/hud](client/src/ui/hud/index.ts) is still in the
  code but is never reached.)
- **roomSize: 8** - one room is 8 players. There is no title page: the game
  loads straight into the room's lobby (32 x 24, lit at night), and past its
  gate lies one 160 x 160 build ground that all 8 build on together
  ([sim/ground.ts](server/src/sim/ground.ts), lobby
  [sim/lobby.ts](server/src/sim/lobby.ts)). Nothing else exists round them
  (empty sky, an invisible wall at the edge). The whole lobby and ground are
  always in view, with every player's real avatar (also on Low graphics). The
  build is saved with the room's world.
- **Rooms and friends** - six match types: Solo, Doubles, 3v3v3v3 and 4v4v4v4
  on four islands, Solo 8 and Doubles 8 on eight islands round a bigger middle
  ([sim/modes.ts](server/src/sim/modes.ts), `layout` 4 or 8 in
  [sim/bedwars.ts](server/src/sim/bedwars.ts)). The title page (logo "BED
  BATTLES") and its Play fill a public match of the picked type; Quick Play (or
  Q) goes where most players wait (lobby counts `<type>_w`), else to a random
  type; Private Room makes a room with a 5-letter code and a 4-digit
  PIN (the host picks the team size and the bots, and starts the match). Exit /
  leave buttons are Boxity's own menu (top left: the game puts nothing there).
  Every room (lobbies, matches waiting or running, private rooms with a lock
  in the name and no PIN in the data) is reported to the matchmaker every 2 s
  ([legion-room-reporter.ts](server/src/legion-room-reporter.ts), needs
  `MATCHMAKER_REPORT_URL`, `BLOXITY_REPORT_TOKEN`, `BLOXITY_GAME_ID`).
- **Maps** - four BedWars maps with the same islands and spots, made of
  different blocks: Sky Gardens, Candy Clouds, Frost Peaks, Desert Ruins
  (`THEMES`, `BW_MAPS` in [sim/bedwars.ts](server/src/sim/bedwars.ts)). A room
  picks one at random and a new one for every match; a private room's host may
  pick one (room state `map`, message `{ k: 'map' }`, the browser remakes the
  world). The map's name is on the scoreboard and in the room's listing.
- **Funny moments** - comic words over hits, fireball bursts, poofs, broken
  beds and final kills ([fx/comic.ts](client/src/fx/comic.ts)); confetti,
  feathers, fire and smoke from the particle pool (none on Low); a clown horn
  and a party popper (`audio/effects.ts`). The server says where (`{ k: 'fx' }`).
  The shop's Fireball (item id `blast_orb`) flies with embers and throws
  players up (the fireball jump).
- **Chat** - embedded in Boxity, the platform's chat is used (`enable_chat`
  setting); the game's own chat box is only for the game outside Boxity.
- **Emotes and walks** - both registered; a player's equipped walk plays on
  their avatar while they walk ([bloxity/avatar.ts](client/src/bloxity/avatar.ts)).
- **hasScore: false** - a creative sandbox with no points, time or kills, so
  no leaderboards are declared. If a score is added later, declare the boards
  once with `Legion.SDK.leaderboard.define([...])` right after init in
  [bloxity/index.ts](client/src/bloxity/index.ts) (ids are permanent).
- **gameplayAds: false** - gameplay is reported as a screen so Boxity can
  manage it, but banners during play stay off (default).
- **Rewarded ads** - not wired: the game has no revive, boost or currency to
  grant.

## Where things live

| Concern | File |
| --- | --- |
| SDK init, auth source of truth, settings, ads, chat, player events | `client/src/bloxity/index.ts` |
| Environment helper (never derived from hostname) | `client/src/bloxity/env.ts`, `server/src/bloxity/env.ts` |
| Quality presets (LOW / MEDIUM / HIGH) | `client/src/bloxity/quality.ts` |
| Other players' avatars (character kit / manual / custom character), emotes; always the real avatar (a slow phone poses them less often, `quality.avatarsSlow`; a look that failed to load is tried again, `RemoteAvatar.retryLater`; no box while one is coming, `BOX_AFTER_MS`) | `client/src/bloxity/avatar.ts`, `client/src/network/remotePlayers.ts` |
| Matchmaker connect (`joinOrCreate` by world id), ?roomId=, rejoin on sign-in, busy-world retries | `client/src/network/index.ts`; busy panel in `client/src/ui/index.ts`; multi-pod note `docs/bloxity-routing.md` |
| World generation, blocks, chunk store (shared server / browser) | `server/src/sim/worldgen.ts`, `blocks.ts`, `voxel.ts` |
| Game rules: mining, placing, drops, furnaces, mobs, day cycle (shared; automatic, 10 min day + 10 min night, no button) | `server/src/sim/session.ts`, `furnace.ts`, `mobs.ts`, `time.ts`, sky clock `skyclock.ts` |
| Inventory, crafting, items (shared; the server's copy wins in multiplayer) | `server/src/sim/inventory.ts`, `crafting.ts`, `items.ts`; a player with an empty bag gets building blocks on joining a Build Ground room: `STARTER_HOTBAR` in `server/src/sim/ground.ts`, given in `WorldRoom.onJoin` |
| Chests (shared rules and storage; contents sent only to players who open one) | `server/src/sim/chests.ts`, `server/src/rooms/WorldRoom.ts`, `client/src/ui/container/` |
| Double chests, beds (sleep, respawn), farming (crops, farmland, bone meal) | `server/src/sim/session.ts`, `blocks.ts`, `worldgen.ts`, `client/src/control/physics.ts` (bed collision), `client/src/voxel/mesher.ts` (plant, crop and bed shapes) |
| Content registries (blocks, items, recipes, loot, mobs, tool tiers, wood types, ores, crops, flowers, world generation amounts; templates; startup check) | `server/src/sim/content/`, `server/src/sim/checkContent.ts`; systems reading them: `sim/blocks.ts`, `items.ts`, `crafting.ts`, `furnace.ts`, `mobs.ts`, `worldgen.ts` |
| Nature: tree shapes, growth (crops, stems, bushes, reeds, saplings), bone meal, stripping, leaf decay, trampling, support rules | `server/src/sim/trees.ts`, `sim/session.ts` (growCrops, growOnce, useOn, leavesLostLog, trample), `sim/blocks.ts` (canStand, useAction); world generation `sim/worldgen.ts` |
| First-person hand (avatar arm + held item) | `client/src/hand/index.ts`; arm from `client/src/bloxity/avatar.ts` (RemoteAvatar); wired in `client/src/main.ts` |
| Building families (stairs, slabs, walls, fences, panes, gates, doors, trapdoors, carpets; colours; copper; stonecutter) | data `server/src/sim/content/data/building.ts`, templates `content/building-templates.ts`, shapes `server/src/sim/shapes.ts`; rules in `sim/session.ts` (toggle, slabs, doors, concrete, copper) and `sim/inventory.ts` (`cut`); drawing `client/src/voxel/mesher.ts` (emitShape); collision `client/src/control/physics.ts`; screen `client/src/ui/stonecutter/` |
| Sound effects, ambience, particles, comic words | `client/src/audio/` (sfx, effects, ambient, music), `client/src/particles/index.ts`, `client/src/fx/comic.ts` |
| Combat (armour, shields, charged hits, crits, bow, i-frames) | rules `server/src/sim/combat.ts`; applied in `sim/session.ts` (`defend`, `attack`, `shoot`, `setGuard`) and `sim/mobs.ts` (`hurtMob`, arrows in flight); room messages `attack` (crit), `shoot`, `guard` in `server/src/rooms/WorldRoom.ts`; input `client/src/control/index.ts`; poses `client/src/hand/index.ts` |
| Armour / off hand slots, eating, bowls | `equip` in `server/src/sim/inventory.ts` (`wear` op, `fitsEquip`, saved with the inventory); UI `client/src/ui/inventory/index.ts`; armour bar `client/src/ui/hud/index.ts` |
| Workstations, storage, lights, decoration (smoker, blast furnace, campfire, barrel, composter, cauldron, lanterns, ladders, pots, paper lanterns...) | data `server/src/sim/content/data/workshop.ts` (ids in `content/ids.ts`: 213-254, 1792+, paper lanterns 1408 + colour * 16 + 8); furnace kinds `sim/furnace.ts` (`kind`, `smeltsIn`, campfire `onDrop`); shapes `sim/shapes.ts` (lantern, ladder, campfire, composter, cauldron, chain, pot, paper); rules `sim/blocks.ts` (`furnaceKindOf`, `COMPOST`, `POTTED`, `bucketUse`, `PLACE_VARIANT`, wall / ceiling support) and `sim/session.ts` (`bucket`, `popAttached`, compost / pot use); room message `bucket`; drawing `client/src/voxel/mesher.ts` (crossed planes in shapes, wall torches), textures `client/src/voxel/textures.ts`; climbing `client/src/control/index.ts` (`onLadder`) |
| Creatures (ai, spawning by biome / ground / darkness, breeding, babies, taming, shearing, eggs, gloops splitting, saving kept animals) | data `server/src/sim/content/data/mobs.ts` (+ loot `data/loot.ts`); sim `server/src/sim/mobs.ts` (`interact`, `spawnMob`, `toJSON` / `load`, `mobFlags`); session `useMob`; room message `use_mob`, schema `MobState.flags`, world record `mobs`; models `client/src/mobs/models.ts` (walk shader, variants `5s` `8t` `8ts`), skins `client/src/mobs/skins.ts`, renderer `client/src/mobs/index.ts` (hearts, sounds); sounds `client/src/audio/effects.ts` + `audio/index.ts` (`playMobSound`) |
| Finer biomes, structures, structure loot, world generation versions (old worlds stay version 1; version 2 is frozen) | biomes `refineBiome` / `biomeAt(seed, x, z, gen)` and the version 2 passes (`refineSurface`, `chunkBiomeTrees`, `placeBiomePlants`, `chunkStructures`, `keptTrees`, `structureLootAt`) in `server/src/sim/worldgen.ts` (`GEN_LATEST`); builders `server/src/sim/structures.ts`; loot tables `chests/*` in `content/data/loot.ts`; loot rolled on first open by `lootFill` in `sim/session.ts`; version saved as `gen` in the world record (`server/src/persist/`), room state `WorldState.gen`, `server/src/rooms/WorldRoom.ts`; client `Terrain.newWorld(..., version)` in `client/src/voxel/index.ts`, worker init `version`, SP save `gen` (`client/src/saves/index.ts`, `client/src/ui/index.ts`) |
| Enchanting, anvil, grindstone, experience (content phase 8) | data `server/src/sim/content/data/enchants.ts` (enchantments, enchantability) and `data/enchanting.ts` (altar, anvil states, grindstone: ids 1830+, recipes); rules `server/src/sim/enchant.ts` (offers, anvil, grindstone, finds, effect numbers, `countShelves`) and `sim/xp.ts` (levels, orbs, death drop); inventory `xp`, `enchSeed`, stack `ench` / `name` / `work`, ops `enchant` / `anvil` / `grind`, Curse of Clinging (`sim/inventory.ts`); effects in `sim/blocks.ts` (`breakSeconds` Swiftcut, `blockDrops` Bounty / Featherhand, `ORE_XP`), `sim/session.ts` (attack, shoot, defend, `mend`, `playerDied`, stations, furnace XP), `sim/mobs.ts` (orbs, kill / breeding XP, fire, Plunder, item extras), `sim/furnace.ts` (`SMELT_XP`); room context in `server/src/rooms/WorldRoom.ts`; screens `client/src/ui/workstation/`, tooltips `client/src/ui/tooltip.ts`, glint + tips in `ui/hotbar` `renderSlot`, XP bar `ui/hud`, orbs `client/src/mobs/index.ts`, armour effects in `client/src/control/index.ts` |
| The Cinderlands, brewing, status effects (content phase 9) | realm `server/src/sim/cinder.ts` (band x >= 393216, generation, keeps, `toCinder` / `toWorld`, `findCinderSpot`), hooked in `sim/worldgen.ts`; Ember Gate `session.useGate` (+ `probe` world in `client/src/world`), room message `gate` -> `travel`; content `content/data/cinder.ts`, `data/effects.ts`, `content/potion-templates.ts`; effects `sim/effects.ts` (inventory `effects`), local `client/src/effects/index.ts`; brewing `sim/brewing.ts` (alembic = container, hidden state slots), screen `client/src/ui/alembic/`; creatures in `content/data/mobs.ts` + `sim/mobs.ts` (`flyer`, fireballs, neutral, fireproof); splash `session.throwPotion` (message `throw`); visuals: realm mood `client/src/sky/index.ts` + `uAmbient` in `voxel/material.ts`, fireballs / potions `client/src/mobs/index.ts`, models / skins 14-18; effects list, golden hearts `ui/hud`, burning overlay `ui/index.ts`; shorter distance in the realm `ui.setRealm` |
| Townsfolk, trading, villages, raids (content phase 10) | content `server/src/sim/content/data/townsfolk.ts` (professions, trades, peddler wares, mobs 19-26, loot), effects `bad_omen` / `hero` in `data/effects.ts`, lectern block (id 1866, `data/workshop.ts`); villages (generation 3) `server/src/sim/villages.ts`, hooked in `sim/worldgen.ts` (`villageInCell`, `villageAt`, `placeVillage`, `GEN_LATEST = 3`); trade rules `sim/townsfolk.ts` (`JOB_OF`, prices, levels, restock, save); AI, moving in, zombies converting, curing, peddler, patrols, raids in `sim/mobs.ts` (`townsfolk`, `work`, `hunt`, `populate`, `visitors`, `startRaid`, `raidNear`, `mobVariant`, `FLAG_CAPTAIN` / `FLAG_CURING`; villages record = saved entry `t: -1`); session `tradeView` / `trade` / `omens` (`sim/session.ts`); room message `trade` -> `trades`, events `spell`, `raid`, schema `MobState.v` (`server/src/rooms/`); screen `client/src/ui/trade/`, raid bar in `client/src/ui/index.ts`; models / skins 19-26 with skin columns (`variants`, `aWalk.z` in the walk shader) in `client/src/mobs/`; sounds in `client/src/audio/effects.ts`; spell motes `client/src/particles/index.ts` (`motes`), wiring `client/src/main.ts` |
| Circuits, pistons, machines, rails, carts (content phase 11) | content `server/src/sim/content/data/circuits.ts` (blocks, items, recipes, cart mobs 27-29; ids 1867-2131 in `content/ids.ts`, families with an on bit start at even ids); engine `server/src/sim/circuits.ts` (`Circuits`, `CIRCUIT_KIND`, power `emit` / `blockPower` / `input`, wire solving, scheduler, pistons, machines, funnels, plates, detector rails, `circuitPlace`); host + hooks in `sim/session.ts` (`circuitHost`, `setBlock` -> `circuits.changed`, `loadCrops` -> `loadEdits`, `placeCart`, `funnelCarts`, cart containers `c...` keys, `splashAt`); rails `sim/rails.ts` (shapes, `shapeRail`); carts in `sim/mobs.ts` (`cartTick`, `launchItem`, `cartAt`, `ridden`, `onRide`); shapes 22-30 + `wireLinks` in `sim/shapes.ts`; containers `isMachine` / `containerSize` in `sim/blocks.ts`; room messages `cart`, `ride` -> `ride`, `cart_open`, schema `MobState.rider` (`server/src/rooms/`); client placement / riding `client/src/control/index.ts`, world `client/src/world/index.ts`, machine screens (`cls`) `client/src/ui/container/`, textures `client/src/voxel/textures.ts`, cart models / skin `client/src/mobs/`, icons `client/src/items/icons.ts`, sounds `client/src/audio/effects.ts` |
| The Drift, bosses, beacons, tide hearts, archaeology, trims (content phase 12) | content `server/src/sim/content/data/drift.ts` (blocks 2132-2159, items, recipes, loot, mobs 30-32, `BEACON_EFFECTS`, `TRIMS`, `TRIM_MATERIALS`); realm `server/src/sim/drift.ts` (band z >= 393216, islands, spires, towers, `driftArrival`, `exitGate`), hooked in `sim/worldgen.ts` (biome `drift`, `placeDigs` = generation 4, `GEN_LATEST = 4`); bosses in `sim/mobs.ts` (`wyrmTick`, `driftWatch`, `bossNear`, `blink`, `wyrmDefeated` saved in the `t: -1` record, flight `fx`); session `useGate` (Drift Gate), `shrines` (beacons, tide hearts), `summonRevenant`, `burstCrystal`, `blinkPlayer`, brushing (`useAction` 'brush'); smithing op `smith` / `smithResult` and item `trim` in `sim/inventory.ts`; room message `boss`, op context `smithingNear`; client: glider in `client/src/control/index.ts`, Drift sky in `client/src/sky/index.ts`, beams `client/src/beams.ts`, smithing screen `client/src/ui/workstation/`, boss bar `client/src/ui/index.ts`, trims in `ui/hotbar` |
| Final pass: recipe coverage, balance numbers, benchmarks (content phase 13) | coverage `server/src/sim/coverage.ts` (`contentCoverage`, `sampleWorldBlocks`, `NOT_OBTAINABLE`) + `server/scripts/coverage.ts` (`npm run coverage`); balance `server/src/sim/content/data/balance.ts` (`BALANCE`, `checkBalance` called from `validateContent` in `content/index.ts`; read by `sim/mobs.ts`, `sim/circuits.ts`, `sim/session.ts`, `sim/townsfolk.ts`); simulation benchmark `server/scripts/simbench.ts` (`npm run simbench`); client performance test `client/scripts/perftest.mjs` (`npm run perftest`, uses `client/scripts/cdp.mjs`) |
| Every screen: touch controls, screen fitting, held item shapes, other players' avatars and name tags | detection `client/src/utils/index.ts` (`isMobile`, `?touch=`, touch laptops switch on tap / click / movement key: `setTouchMode`, `onTouchMode`; Options > Controls > Touch Controls `touchPreference` / `setTouchPreference`); touch controls `client/src/ui/joystick/` (thumbstick -> `control.stick`, buttons, Break (hammer icon) / Use `touchActions`, look / tap / hold fingers), aim assist `assistTarget` in `client/src/world/index.ts`, entity reach past plants `entityReach` in `client/src/control/index.ts`; bottom HUD (pixel hearts, segmented XP bar, joined hotbar) `client/src/ui/hud/index.ts` + `client/src/style.css`; fitting `client/src/ui/layout.ts` (`--k`, `--tc`, `--fit`; with a mouse the bar also leaves room for the bag box), hotbar `client/src/ui/hotbar/index.ts` (mouse and keys: each slot's bound key 1-9 in its corner and a bag box with the inventory key E beside the bar, `onBag`; hidden on touch, `body.mobile`); held items `client/src/hand/index.ts` (`shapeGeometry`, upright sprites); players `client/src/network/remotePlayers.ts` + `nameTags.ts` (one draw call), shared skeleton `client/src/bloxity/avatar.ts` (`shareSkeleton`), adaptive phone avatars `client/src/bloxity/quality.ts` (`dressedNow`) |
| Options screen (FOV, video, music & sounds, controls, key binds, accessibility, online, chat, language) | screen `client/src/ui/options/index.ts` (`OptionsScreen`, pages, button-shaped sliders, key bind capture), key binds `client/src/keybinds.ts` (`keybinds`, `actionsOfEvent`, `mc-keys`; used by `Control.setMovementHandler` / `press` / `release`, `ui/hotbar`, `ui/index.ts`), default graphics `DEFAULT_GRAPHICS` (Low), store `client/src/ui/options/store.ts` (`options`, `mc-options`), applied in `client/src/ui/index.ts` (`applyOptions`, `applyDistance`: the whole layout in Build Ground, `LAYOUT_VIEW_CHUNKS`; Boxity sync) and `client/src/main.ts` (`applyWorldOptions`: clouds, hand bobbing, name tags, chat bubbles, particles); hooks `Audio.setEffectsVolume`, `PointerLock.invertY`, `Control.setFov`, `NameTags.hidden`, `Sky.cloudsOn`, `setGuiScale` in `ui/layout.ts`, `boxity.showCustomizer` |
| Low-end PCs: GPU-based quality, adaptive resolution, graphics setting, greedy meshing, instanced items, dev perf overlay | `client/src/bloxity/quality.ts` (`gpuTier`, `detect`, `reportFps`, `scale`, `choose`), `client/src/core/index.ts` (pixel ratio x scale), graphics setting in Options > Video Settings (`client/src/ui/options/`), far meshes (LOD) `lodChunks` in `quality.ts` + `far` in `voxel/mesher.ts` / `wantsFar` in `voxel/worker.ts`, short grass on HIGH only (`grass`, `setHideGrass`), 3D flowers on MEDIUM / HIGH near the player only (`flowers3d` in `quality.ts`, `setFlowers3d` in `voxel/index.ts`, `FLOWER_NEAR` / `wants3d` in `voxel/worker.ts`, `FLOWER_MODELS` / `emitFlower` in `voxel/mesher.ts`; 3D mushrooms `emitMushroom`), still water merged (`emitGreedy`), greedy meshing `client/src/voxel/mesher.ts` (`emitGreedy`, `rep`), solid / cutout split (`cutoutTiles` in `voxel/atlas.ts`, `Builder.split` + `cutIndex` in `voxel/mesher.ts`, `buildMeshes` + `cutoutMaterial`), plants by distance (`uPlantFar`, `plantDistance`), region patching in place (`patchRegion`, chunk slots with room to grow `merge(..., slack)` / `grow`, `sectionIndex`, `REGION_GAP_MS` in `voxel/index.ts`; shape fingerprint `shapeOf` in `voxel/mesher.ts`; one remesh per burst `REMESH_GAP_MS` in `voxel/worker.ts`), cave culling `client/src/voxel/sections.ts` (`sectionVisibility` in the worker, `SectionCuller`; `VoxelTerrain.cull`, section-sorted index `bands`) + `voxel/material.ts` + `voxel/index.ts` + `voxel/worker.ts`, items `client/src/mobs/itemBillboards.ts`, overlay `client/src/ui/fps/index.ts` |
| Name and boot screen: "Bed Battles" (Boxity game id `bed-battles`); no title page, straight into the lobby; a fort of blocks that builds up as the game loads, also on the entering and connect screens | inline boot screen and the `.fort` rules in `client/index.html`, steps / fade `client/src/boot.ts` (`--p`, called from `client/src/main.ts`), entering screen `client/src/ui/enterScreen.ts` + `.enter-screen` in `client/src/style.css`, connect screen `buildConnect` in `client/src/ui/index.ts` |
| Build Ground: layout, lobby, boards, the bar at the top middle (Build Ground / Lobby / Invite) | `server/src/sim/ground.ts` (`inGround`, `inLayout`, `chunkInLayout`, `LAYOUT_SPAN`), `server/src/sim/lobby.ts` (lamps, benches, star, boards), `server/src/sim/worldgen.ts` (`generateGround`); boards' pictures `client/src/lobby/`; bar `client/src/ui/ground/`; only the layout's chunks are loaded `client/src/voxel/index.ts` / `worker.ts` (`layoutOnly`); edge wall `client/src/control/physics.ts` (`setLayoutWall`); the local lobby walked in while the room is joined `openLocalLobby` / `joinWorld` in `client/src/ui/index.ts`, `world.local` in `client/src/world/index.ts`, `goRemote` / `remake` in `client/src/voxel/`; whole-layout views on the server `LAYOUT_VIEW` in `server/src/rooms/WorldRoom.ts` |
| Paint: every block in 16 colours (painted planks, bricks, stucco, stone bricks with stairs / slabs / walls, windows), home (couches, chairs, lamps, curtains...), shops and street, garden | `server/src/sim/content/data/paint.ts` (tint `TINT_PAINT`, `PAINT_RGB` in `content/ids.ts`), painted cars in `data/city.ts`; textures `client/src/voxel/textures.ts`; tabs `client/src/ui/creative/index.ts` |
| Beds (a white head board, sheets, pillows and blanket in the bed's colour, oak frame and foot board; 9 colours; the user's photo, 2026-12-16) | model `bedHalf` in `server/src/sim/content/templates.ts` (red bed) and `data/decor.ts` (coloured beds): shape `boxes` with a texture per box, `BlockData.boxTiles` -> `BOX_TILES` (`server/src/sim/blocks.ts`), drawn by `emitShape` (`client/src/voxel/mesher.ts`), held whole (`hand/index.ts` `shapeGeometry`), icon of the whole bed (`voxel/atlas.ts` `blockIcon`); placing, sleeping, both halves: `session.ts` (`isBed`, `bedPartner`) |
| Held item pose, colours (look) | `client/src/hand/index.ts` (`HAND_POSE.flat`, `FLAT_ROT`); grass / leaf tints `client/src/voxel/mesher.ts`; colour grade `client/src/voxel/material.ts`; sky `client/src/sky/index.ts` |
| Armour tiers, tools, foods (content data) | `server/src/sim/content/data/armor.ts`, `tools.ts`, `items.ts`, `recipes.ts`; templates `content/templates.ts` (`armorItems`, `armorRecipes`) |
| Recipe Book (unlocks, tabs, search, fill the grid) | rules `server/src/sim/recipebook.ts` + the `fill` op in `server/src/sim/inventory.ts`; UI `client/src/ui/recipebook/` |
| Single player worlds (Single Player opens the My World screen, rename, per-account lists with a guest list, IndexedDB saves, old save import) | `client/src/saves/index.ts`, `client/src/ui/worlds/` |
| Multiplayer menu (Continue, Quick Play, My Worlds, private rename / pin, Browse, Create, Join by Code, Join Friend) | `client/src/ui/multiplayer/`, `client/src/network/api.ts`; server endpoints `server/src/api/menu.ts`; player world details and online counts in `server/src/persist/` |
| Private servers (Join a Server by address, Host a Private World, Your Private Servers, the creator's address banner / pause-menu line) | screen `client/src/ui/privateserver/`, wiring `client/src/ui/index.ts` (`openPrivate`, `setAddress`), join option `privateWorld` in `client/src/network/index.ts` (`isWorldPrivate`, invite kept for reconnects); server `private` on the world record (`server/src/persist/types.ts`, both stores), the access check and the `invite` / `private` welcome fields in `server/src/rooms/WorldRoom.ts`, left out of Browse / Quick Play / queue in `server/src/api/menu.ts`; the address before start: `POST /api/worlds/reserve` (`reserve` in `server/src/api/menu.ts`, `createWorldRecord` in both stores, `reserveWorld` in `client/src/network/api.ts`) |
| Other players' held items and actions (walk, look, swing, mining, eating, bow, shield, sneak) | animation `RemoteAvatar.animate` / `hold` / `setHeldModels` in `client/src/bloxity/avatar.ts`, per-player pose `client/src/network/remotePlayers.ts` (`pose`, sneak lift), item meshes `FirstPersonHand.heldModel` in `client/src/hand/index.ts`, sent with the position `Network.act` / `swings` in `client/src/network/index.ts` (set in `client/src/main.ts`), flags `ACT_*` in `server/src/sim/constants.ts`; server `PlayerState` `rx` / `held` / `off` / `act` / `swing` in `server/src/rooms/schema/WorldState.ts`, filled by `move` and `flushInventory` in `server/src/rooms/WorldRoom.ts` |
| World chat (T or /, Enter sends, rate limited, Options > Chat Settings > Chat) | box `client/src/ui/chat/` (`ChatBox`), wiring `client/src/ui/index.ts` (`openChat`, `chat`), key `chat` in `client/src/keybinds.ts`, touch button `#tc-chat` in `client/src/ui/joystick/`, `Network.sendChat` / `onChat` in `client/src/network/index.ts`, bubbles `RemotePlayers.showLine` (Boxity `attachBubble`); server `chat` message in `server/src/rooms/WorldRoom.ts`, `cleanChat` / `ChatLimiter` in `server/src/sim/chat.ts` |
| Load test (25 bots, server load, client fps) | `client/scripts/loadtest.mjs`, `client/scripts/cdp.mjs`; server numbers `server/src/api/stats.ts` (only with `STATS_KEY`) |
| Seats, membership, queue, visits, AFK kick, inactive worlds | rules and settings `server/src/rooms/seats.ts`; join checks and AFK in `server/src/rooms/WorldRoom.ts`; queue store in `server/src/persist/`; queue UI `client/src/ui/queue/` |
| Saved worlds and players (MongoDB or files), world leases, per-chunk edit streaming | `server/src/persist/`, `server/src/rooms/WorldRoom.ts` |
| Mod-style features: extra ores and tool tiers, backpacks, waypoints (shared rules) | `server/src/sim/blocks.ts`, `worldgen.ts`, `inventory.ts`, `waypoints.ts` |
| Waypoint labels, backpack screen (no map: the whole ground is in view) | `ui/waypoints/`, `ui/backpack/` |
| Original art and sound, all made in code (block textures, item icons, mob skins, block sounds, generative music) | `client/src/voxel/textures.ts`, `voxel/atlasPaint.ts` (painted by the terrain worker on a first launch), `voxel/atlas.ts`, `items/icons.ts`, `mobs/skins.ts`, `audio/sfx.ts`, `audio/music.ts`; font `@fontsource/pixelify-sans` (OFL-1.1) imported in `client/src/main.ts`; favicon `client/src/static/favicon.svg` |
| Chunk meshing + lighting worker, terrain rendering | `client/src/voxel/` |
| Player physics, mining, placing | `client/src/control/` |
| Single player / multiplayer routing, mob and item rendering | `client/src/world/index.ts`, `client/src/mobs/` |
| Sky, sun, moon, stars, clouds, fog | `client/src/sky/index.ts` |
| Server token verification, guest ids, equipped allowlist | `server/src/bloxity/*.ts`, `server/src/rooms/WorldRoom.ts` |
| /health, Gems webhook | `server/src/index.ts` |
| Game events (knobs): declare + follow Boxity's live values; Boxity draws every event screen | the 18 knobs `server/src/sim/knobs.ts` (keys permanent; `cleanKnobs`, `rewardAmount`); declare / poll / `knob`, `knobValues`, `liveEvents`, `onKnobsChange`, `reward`, `GET /api/knobs` `server/src/events.ts` (env only: `BLOXITY_API_URL`, `BLOXITY_GAME_ID`, `BLOXITY_REPORT_TOKEN`, `BLOXITY_GAME_SLUG`; off without them); worlds follow and send `knobs` (join + change) `server/src/rooms/WorldRoom.ts`; rules in `server/src/sim/session.ts` (`setKnobs`: spawn caps, crops, stars, XP orbs, job jade); browser `client/src/events/index.ts` (room message, single player asks `/api/knobs`), applied in `client/src/main.ts` (`applyKnobs`, `easeEventHour`): look `client/src/sky/index.ts` (`SkyEvent`), `client/src/weather/index.ts` (`event` flakes), player rules `Control.rules` in `client/src/control/index.ts` |
| Legion deploy (Docker image to GHCR, JSON deploy, frontend zip) | `.github/workflows/deploy.yml`, `server/Dockerfile` |
| Deploy drain (players told, worlds saved, clients rejoin the new pod) | `WorldRoom.onBeforeShutdown` / `onDispose`, `client/src/network/index.ts` `rejoinAfterDrop` |

## Developer to-do

Done: the game id is `bed-battles`, display name Bed Battles (`GAME_SLUG` and `HOSTING_ID` in
`client/src/bloxity/index.ts`; the server takes `BLOXITY_GAME_ID`, which Legion
injects, unless `BLOXITY_GAME_SLUG` is set). Legion also injects `MONGODB_URI`,
so hosted worlds and players live in the shared database.

1. Add the repository secret `LEGION_DEPLOY_TOKEN` (hosting.bloxity.io) and, for
   stage, `LEGION_DEPLOY_TOKEN_STAGE` (hosting.stage.bloxity.io). Never put a
   token in a file.
2. Push to `dev` (dev channel) or `main` (prod channel): it deploys to prod, and
   to staging once `LEGION_DEPLOY_TOKEN_STAGE` exists (a manual run deploys to
   one platform, staging by default).
3. After the first run, make the GHCR package `bed-battles-server` public once
   (GitHub > Packages > bed-battles-server > Package settings > Change visibility),
   so Legion can pull it.
4. Check that Legion injects `MATCHMAKER_REPORT_URL` (with
   `BLOXITY_REPORT_TOKEN` and `BLOXITY_GAME_ID`) into the server: without it
   the room reporter stays off and Open Rooms lists nothing.
