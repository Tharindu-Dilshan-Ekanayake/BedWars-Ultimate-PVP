# Bed Battles

Bed Battles is an original voxel BedWars-style game (Boxity game id: `bed-battles`; repository: `BedWars-Ultimate-PVP`) built with Three.js + TypeScript, with multiplayer via [Colyseus](https://colyseus.io).

```
client/   front end (Vite + Three.js + @colyseus/sdk)
server/   back end  (Colyseus 0.18 game server, port 2567)
```

## Match types and Quick Play

- **Four islands:** Solo (4 players), Doubles (8), 3v3v3v3 (12), 4v4v4v4 (16).
- **Eight islands** round a bigger middle (2026-12-22): Solo 8 (8 players) and Doubles 8 (16), in eight
  colours (Red, Blue, Green, Yellow, Aqua, Pink, Orange, Purple). Types: `MODES` in
  `server/src/sim/modes.ts` (`teams: 4 | 8`); the map: `bwTeams(layout)` / `generateBedwars(..., layout)` in
  `server/src/sim/bedwars.ts`, room state `layout`; the lobby has a portal per type (`sim/lobby.ts`).
- **Title page:** the BED BATTLES logo (`#bw-logo` in `client/index.html`), a card per type, Play, and
  **Quick Play** (or Q): into the type where most players are waiting (the lobby room writes
  `<type>_w` counts every 2 s; `quickMode` in `sim/modes.ts`), or a random type when nobody waits.
- **Private rooms** may be any of the six types (`PRIVATE_TYPES`); the host can switch between them before
  the match starts.
- Empty seats fill with bots after about 30 s (`BW_BOT_WAIT`; `BW_BOTS=0` turns them off).

## Setup

```bash
npm run install:all
```

## Run (two terminals)

```bash
npm run dev:server   # Colyseus server -> ws://localhost:2567
npm run dev:client   # Vite dev server -> http://localhost:5173
```

Open the client and click **Multiplayer**. Open a second tab or another device to see the
other player. **Singleplayer** opens the world list and works offline.

To play from another device on the same network, open `http://<your-PC-IP>:5173`
(run the client with `npm --prefix client run dev -- --host`). Without a Boxity hosting
id the client connects to `ws://<page host>:2567` (the local server above).

## World

- Chunked voxel engine (16 x 16 x 128 chunks). Chunks are generated and meshed in a web
  worker; only visible faces are drawn, with sky light, torch light and ambient occlusion
  baked per vertex. 2 x 2 chunks are merged into one draw call. One shared texture atlas.
- World generation (`server/src/sim/worldgen.ts`) is deterministic and shared by the server
  and the browser: biomes (ocean, beach, plains, forest, desert, snowy, mountains, peaks),
  spaghetti and cheese caves, lava below y 5, coal / iron / gold / diamond ores at Java-like
  depths (plus the extra copper and ruby ores, see below), oak, birch and spruce trees and
  cacti that cross chunk borders.
- 20-minute day / night cycle with sun, moon, stars and clouds (`server/src/sim/time.ts`): 10 minutes
  of day and 10 of night (each with its 45 s sunrise / sunset), always automatic: there is no day / night
  button or key (the user, 2026-12-16). Everything eases in and out: daylight, the
  twilight glow (from half a minute before each sunrise / sunset to half a minute after), the sun's
  speed round the horizon (slower by day, eased over up to 90 s each side), the sun and moon sinking
  into the haze, and the birdsong and crickets fading into each other. The moon and stars keep one
  calm pace of their own (the sun races round below the world in the short night): the moon is
  highest at midnight, up all night, faint by day. The sky's clock is smooth every frame: single
  player adds the time the simulation has not stepped yet (it steps a tenth of a second at a time, so
  the sun, the light and the clouds moved in small jumps, standing still for 6-12 frames at a time);
  multiplayer runs its own steady clock (`client/src/network/clock.ts`, `WorldClock`): it runs at the
  real pace and only leans toward the server's time, at most 15 % faster or slower, until they
  agree. Its guess of the server's time comes from the least late of the patches (they are never
  early) and slips back slowly, so a busy server running a little slow is followed too. Following
  each patch (as before, 2026-12-07) made the sky stop dead whenever patches came late, bunched or
  not at all for a moment (a phone on mobile data, a busy server) and then race to catch up
  (measured: 43 stalled frames in 75 s on a delayed network, the pace 0.84 - 1.12; now none,
  0.99 - 1.02). It never stops, jumps or runs backwards; a night slept through is followed at once
  (behind the sleep fade).
  Caves and covered places are
  dark; torches light them. Zombies and skeletons spawn in darkness (night or caves, never
  near torches) and burn in daylight; animals spawn on grass by day.
- **Weather** (`server/src/sim/weather.ts` for the rules, `client/src/weather/` to draw it): rain,
  snow and thunderstorms. The world's time is cut into 5-minute spells: about 6 in 10 clear, 3 in 10
  rain, 1 in 10 a thunderstorm; a new spell fades in over half a minute and a world's first 10 minutes
  are clear. Snow falls on snowy land, glaciers and high peaks; nothing falls in deserts, canyons, the
  Cinderlands or the Drift. The weather comes from the world's seed and clock, so every player of a
  world sees the same shower and the same lightning at the same moment, a saved world comes back with
  its weather, and **nothing is sent over the network** for it.
  - Look: a grey sky (darker in a storm, the sunset glow, sun, moon and stars fade behind it), dimmer
    cooler light, a little closer fog; lightning is a jagged bolt with one soft flash: the sky lights up,
    the open land a little (the fog hardly, so the land never melts into a white sky), a far strike is
    fainter and down a pit or under rock there is hardly any (2026-12-08: the old bright-dim-bright
    flicker turned night into day for half a second and read as the world vanishing).
  - Drops: **one draw call** for all of them (LOW 900, MEDIUM 2200, HIGH 3600 quads; light showers draw
    fewer). They fall, drift with the wind, wrap round the player and stop at roofs, leaves and the
    ground in the vertex shader (a 64 x 64 height texture round the player, refreshed 8 rows a frame
    from the terrain's height cache): no rain indoors. Nothing per drop on the CPU, nothing allocated
    per frame.
  - Sound (Web Audio, no files): a rain loop (muffled under a roof, faint in caves, a deeper roar in a
    storm), drops pattering, a soft wind with snow, thunder after each flash (later and quieter the
    further away it struck); birds keep quiet in the rain.
  - Rules: rain puts out burning zombies; a thunderstorm by day counts as dark (monsters can spawn out
    of doors, townsfolk go in, and you can sleep through it).
  - Cost (measured): CPU 0.01 ms a frame (HIGH) to 0.05 ms (LOW on a CPU slowed 4x); standing still on
    LOW with the CPU slowed 4x, 70 fps clear and 68 fps in a storm; HIGH 143 fps either way.
- Water you can swim in (15 s of breath, then drowning), lava that burns, cactus that hurts.
- **Flowing water** (`server/src/sim/water.ts`, the same code on the server and in single player): a
  source (the sea, a lake, a poured bucket) spreads one block every quarter second, 7 blocks out and
  lower each block, falls down drops and spreads again where it lands, and dries up when its source is
  scooped or walled off. A cell between two sources on ground becomes a source (a 2 x 1 pool refills a
  bucket). Dig beside water and it runs in at once; it washes plants away; the current carries you
  towards lower water and drops. Only changes start it (the seas never move), at most 600 cells a step.
- **Thirsty Moss** (`server/src/sim/soak.ts`): a moss block dried in a furnace. Put it by water a player
  poured (or let poured water reach it) and it drinks it all up at once, drops of water drawn into it
  with a slurp, and turns into **Soaked Moss**. Soaked Moss turns thirsty again **squeezed into an
  empty bucket** (right-click it: the bucket comes out full of water, with a spray and a squish), dried
  in a furnace, or after 4 seconds **beside heat** (lava, a campfire, a lit furnace, smoker or blast
  furnace), in a puff of steam with a sizzle; in the Cinderlands it dries the moment it is put down.
  A world saved while Soaked Moss was drying finishes the job once it is loaded again (the loaders
  look over its Soaked Moss: `GameSession.loadCrops`). Soaked Moss **drips**: now and then a drop falls from under it and plinks where it lands (the browser
  finds the Soaked Moss within 16 blocks once a second among the edits of the chunks round the camera:
  `client/src/world/drips.ts`; off on LOW with the other particles). Only poured water: the water cells that are world edits, joined to the moss through water. Water joined to the
  world's own (seas, lakes, rivers: as generated) is the sea's and the moss leaves it alone, poured or
  not (a stream that ran into the sea is part of it, and the sea would only run back in). It follows
  the water up to 24 blocks and drinks 640 cells at most, the poured sources first, so what is left of
  a stream dries up by itself (a waterfall's source up on a ledge goes too). It runs once, when moss is
  put down or water comes to it (about half a millisecond for a bucket's spread of 113 cells, under
  3 ms for the most a moss drinks), the same on the server and in single player; the tooltips say what
  the two do.
- **Flowing lava** does the same, slower (a block a second) and shorter (3 blocks), and makes no new
  sources. Where water and lava meet it is always **stone**: water touching lava (a pool or a flow)
  turns it to stone, both running into one cell make stone, lava falling onto water makes stone. A water
  and lava channel is an endless stone generator.

## Survival

- **Difficulty: Normal or Peaceful**, picked when a Survival world is made (single player: Create New
  World; multiplayer: Create World and Private Server's Host, by the world's creator only). It is the
  world's for good: nothing in the game or the menu API changes it (`WorldRecord.difficulty`, set only
  by the room that creates a world or by `/api/worlds/reserve`; joins, messages and `/api/me/world`
  ignore it; Creative and One Block are always Normal). Browse Worlds, My Worlds, Join Friend and Your
  Private Servers show a Peaceful / Normal tag on every Survival world; the single player list says
  "Survival Mode (Peaceful)". Peaceful (`server/src/sim/difficulty.ts`, `MobSim.peaceful`,
  `GameSession.peaceful`): no monster ever spawns (night, caves, patrols, structures; saved ones are
  left out when the world loads), no raids, no PvP (blows, arrows, pets biting players); animals,
  pets, townsfolk and the peddler stay; the Void Wyrm still comes (the way to the Drift is intact).
  Hunger never drops (it refills by 1 a second) and health comes back by 1 every 1.5 s. Some monster
  drops cannot be found (50 of 932 items: Husk Skull, so no Ashen Revenant or Star Beacon, Wail
  Tears, Ember Gel, Spider Eyes and the potions made from them); everything else, crafting, mining
  and building are the same.
- Health, hunger and saturation follow Java Edition rules (normal difficulty): fall damage
  above 3 blocks, but 70 % gentler (`BALANCE.player.fallDamage` 0.3: a 5-block drop takes half a
  heart, 10 blocks a heart, 23 blocks 3 hearts instead of all 10), regeneration when hunger is 18+,
  starvation down to half a heart.
- Player physics follow Java: walk 4.3 blocks/s, sprint (hold Shift, or double-tap W) 5.6, sneak
  (C) 1.3
  without falling off edges, 1.25-block jump. The same speed at any frame rate: a slow frame (a busy
  village, a weak phone) runs its physics in steps of at most 1/20 s instead of being cut short.
  Walls hold exactly: a body touching one (closer than 1 mm) never slips into it, and only a body
  really inside blocks (5 cm or more: a block placed on it) is pushed out, the shortest way first, so
  walking along walls and jumping at ledges never jerks the player a block sideways or up.
- Hold left-click to mine: the outline and the cracks fit the block's own shape (a slab, a torch, a
  lantern). Crack lines branch out from near the middle and grow with each stage (a dark line with a
  faint light edge), swelling a little with each dig; a crumb or two chips off the face being dug.
  When it breaks the block is simply gone and a shower of tiny crumbs (much smaller than the block you
  pick up), each 3 x 3 pixels of its own texture (a grass block's top gives green bits), drifts out,
  falls and heaps where it stood, thinning out within a second or two. On every graphics level: 64 on
  HIGH, 48 on MEDIUM, 32 on LOW (half that with Fewer particles, none with Particles OFF); one instanced
  draw, 2 triangles a crumb, a pool of 320. No dust. Break times use Java hardness and tool tiers;
  stone needs a wooden pickaxe, iron a stone one, gold and diamond an iron one. Drops fall as
  item entities that you pick up by walking over them.
- `E` opens the inventory with 2x2 crafting; right-click a crafting table for 3x3 and a
  furnace to smelt. Recipes: planks (oak, birch, spruce), sticks, crafting table, furnace,
  torches, wooden / stone / copper / iron / ruby / diamond tools, iron / gold / diamond / coal /
  copper / ruby blocks, sandstone, stone bricks, chest, bed, hoes, bread, bone meal, backpack. Smelting (10 s per item): iron and
  gold ore, raw copper, sand to glass, cobblestone to stone, logs to charcoal, raw meat to
  cooked meat.
- **Recipe Book**: the **Recipes** button next to the crafting grid. It shows the recipes you
  have unlocked (any ingredient or the result has been in your inventory; remembered with your
  progress), with tabs (Building, Tools, Combat, Food, Redstone, Misc), search and "craftable
  only". Green = you can make it here, red = something is missing, grey = needs a crafting
  table; click to lay it into the grid, shift-click for as many as fit. Smelting recipes show as
  furnace hints. In multiplayer the server checks every fill like any other click.
- **Chests**: 8 planks make a chest (27 slots). Right-click to open it; shift-click moves
  items between the chest and the inventory. Two chests placed side by side (same facing)
  join into a **double chest** (54 slots, one wide box); breaking one half drops only its
  items and turns the other back into a single chest. Breaking a chest (or a creeper) drops
  it and everything in it. In multiplayer every player sees the same contents, live, and the
  server checks each move (the chest must be within reach).
- **Beds**: sheep drop white wool; 3 wool over 3 planks make a bed (two blocks long, placed
  the way you look, 9/16 high: you step onto it). Right-click it to set your respawn point;
  at night (no monsters within 8 blocks) you sleep and the night passes. In multiplayer every
  player in the world must be in bed (Java's rule); the server checks the bed, the night and
  the monsters. You respawn next to your bed; if it is gone: "Your home bed was missing or
  obstructed". The bed is saved per world (single player) and per account (multiplayer).
- **Farming**: short grass grows on plains and in forests; breaking it drops wheat seeds 1
  time in 8. Hoes (every tier) turn grass / dirt with air above into farmland, wet when water
  is within 4 blocks. Seeds grow through 8 stages, about 45 s per stage on wet farmland and
  90 s on dry; ripe wheat drops 1 wheat and 0-3 seeds. Bone meal (from bones) grows a crop
  2-5 stages. 3 wheat make bread (5 hunger). Crops pop off when the farmland goes; they keep
  growing after a reload / server restart. Old saved worlds keep their terrain: the plants
  only appear on top of untouched grass.
- Dying drops the inventory where the player died (backpack contents included).
- **Single player worlds**: **Single Player** on the title opens *My World*, your worlds saved on this
  device with a picture of where you were, the last played date and the play time. Play one,
  create a new one (name and optional seed), rename one or delete one (it asks first).
  Each mode has its own list: My World shows only the worlds of the mode chosen on the title
  (Survival, Creative, One Block once it is out), with the mode's name by the title. A line
  under it says how many worlds the other modes have ("Also here: 2 Survival worlds"); its
  button opens that mode's list (the title's mode follows). An imported world of another mode
  opens its mode's list, selected. `WorldsScreen.refresh` / `renderElsewhere`.
  Worlds are personal: an account's worlds show only to that Bloxity account, so people sharing a
  device never see, open, rename or delete each other's worlds. Guest worlds (made while not
  signed in, or in the first moment after the game opens, before the portal says who is playing)
  show to everyone on the device, and a guest world played signed in becomes that account's: a
  world never goes missing because the player signed in. When worlds of another account are on
  the device, the list says how many ("sign in to see them"). Signing in or out on the title
  screen switches the list. Worlds saved before this belong to whoever opens the list first on
  the device. A world saves everything (blocks, chests, furnaces, inventory, stats, position,
  time, waypoints) automatically every 60 s, when the tab is hidden and on `Save and Exit`.
  Worlds live in the browser's IndexedDB (edits packed at 3 bytes each); the game asks the
  browser to keep them even when the device runs short of space (`navigator.storage.persist`).
  A save that does not go through is never silent: the player is told, and `Save and Exit`
  then downloads the world as a backup file. **Backup** downloads the selected world as a
  `.minebuild.json` file and **Import** adds one back as a new world (to keep worlds safe, or
  to move them to another device). The single save of earlier versions is imported once as
  "My World". Saves from before the world engine rewrite cannot be loaded.
- **Account saves** (`client/src/saves/cloud.ts` and `cloud.worker.ts`, server `server/src/api/saves.ts`):
  signed in, the account keeps every single player world too, so a new laptop, a phone or a browser
  whose data was cleared shows the same worlds. Each device plays its own copy (it works offline);
  the account's copy follows: a saved world goes up at most every 5 minutes while it is played, at
  once when the player leaves it, and within a minute of the tab being hidden. My World lists the
  account's worlds this device does not have ("In your account": Play gets it first, the entering
  screen says "Getting it from your account") and marks the ones in step ("Saved to your account");
  a world played on another device since is got again before it is played. Two devices that both
  played a world apart (one offline): nothing is lost, the second play becomes "Name (2)" and the
  player is told. Rename and delete are the account's too (every device; offline: once it is back),
  and a sync never deletes or renames the world being played. Packing, gzip and the network run in a
  worker (pieces of 512 KB for big worlds), never on a frame; saves and the account side's writes
  to the device go one at a time (`UI.serial`), and a save keeps what the account side wrote to the
  world's entry (its copy's time, a new id or name). The account keeps 50 worlds of 12 MB (gzipped)
  at most; a world too big for it stays on the device (the player is told; Backup still works).
  Guests keep their worlds on the device only (the list says "sign in to keep them in your account
  too"); a guest world played signed in becomes the account's, and goes up.

## Content (data-driven)

Everything in the game is data in `server/src/sim/content/`, shared by the server, the browser and
the mesher worker; the game systems only read it.

- `data/blocks.ts`, `data/items.ts`, `data/recipes.ts`, `data/loot.ts`, `data/mobs.ts`,
  `data/tools.ts` (tool tiers x tool types), `data/woods.ts` (wood types), `data/ores.ts` (ores and
  where they generate), `data/plants.ts` (crops, flowers and the world generation amounts, NATURE).
  Recipes are shaped, shapeless, smelting or stonecutting; ingredients are item ids or `#tags`
  (`#planks`, `#logs`, `#oak_logs`..., `#saplings`, `#flowers`, `#coals`). Blocks drop what their
  loot table says (none = the block itself); entries can share a pool (either / or: gravel gives
  flint one time in ten, else gravel).
- Families come from templates (`templates.ts`): one wood type line gives its seven blocks (log,
  stripped log, wood, stripped wood, leaves, planks, sapling), their recipes, charcoal, fuel, leaf
  drops and tree shape; one ore line gives a stone and a basalt variant; one crop line gives its
  growth stages; stems, berry bushes and flowers likewise; one tool tier gives five tools with
  their recipes; storage blocks get both 9 <-> 1 recipes. Block ids (`ids.ts`) are stored in saves
  and never change; new blocks take free numbers (195 of 255 used).
- Blocks carry their rules as data: what they stand on (`support`), how they grow when planted
  (`grow`: stages, a sapling's tree, a stem's gourd, tall plants), what an axe strips them into,
  what they leave when broken (ice: water), what a right-click picks (berries).
- When the server or the game starts, every reference is checked (`sim/checkContent.ts`): recipe
  ingredients, results and stack sizes, tags, loot items and counts, block loot tables, tool
  materials, mob loot, duplicate ids, two smelting recipes for one item, and recipes another
  recipe would always take over. The server does not start with a problem; the browser logs it.

## Nature (content phase 2)

All original or everyday names, every texture painted in code.

- **Trees:** 8 wood types. Oak, birch and spruce; maple (orange crowns, forests), willow (hanging
  strands, low and wet ground), palm (beaches; its leaves drop coconuts), jacaranda (purple
  umbrella crowns, warm plains) and redwood (12-17 logs tall, cold forests). Each has a log,
  stripped log (right-click an axe), wood, stripped wood, leaves, planks and a sapling. Leaves
  drop saplings (5 %); planted saplings grow into their tree (about 4 minutes, with light and
  room). Cutting a tree makes its leaves fall over the next seconds (leaves that no longer reach a
  log within 4 steps), dropping saplings and apples / coconuts.
- **Rocks and ores:** granite, marble and limestone blobs in stone; below about y 10 the stone is
  basalt, the deep layer, and every ore there is a harder basalt variant that drops the same.
  New ores: tin (raw tin -> tin ingot), azurite (3-6, stone pickaxe), sulfur (2-4, near the
  bottom), glimmer (3-5 glimmer dust, glows, iron pickaxe) and jade (mountains only). Ore height
  ranges, vein sizes and biomes are data (`data/ores.ts`).
- **Ground:** clay on shallow sea floors (4 clay balls), mud in wet lowlands, red sand patches in
  deserts (smelts into glass too), moss on forest floors, packed ice on peaks, obsidian crust on
  lava pools (diamond pickaxe). Cold seas stay open water: the sea never freezes over (that rule was
  taken out of every generation version; it only ever turned the top sea layer to ice, so the land
  and saved edits stay where they were). Ice blocks still melt into water when broken.
- **Plants:** 8 flowers in patches of one kind (rose, marigold, buttercup, clover, bluebell,
  lavender, daisy, foxglove), toadstools and button mushrooms in forests, dry shrubs in deserts,
  blueberry bushes (right-click picks ripe berries, the bush grows them back), reeds beside water
  (planted ones grow 3 tall), pumpkins and melons (and their stems), wild carrots and potatoes.
- **Farming:** wheat, carrots, potatoes and beetroot (beetroot seeds from short grass) grow on
  farmland, faster on wet farmland, and only with light (open sky or a light within 4 blocks).
  Pumpkin / melon stems ripen and grow their gourd on a free block beside them. Cacti and reeds
  grow upwards. Bone meal pushes plants on, may grow a sapling at once, and makes grass and
  flowers spring up on grass. Landing on farmland from a jump tramples it back into dirt (the
  crop pops off; the server checks the player is there).
- **Dirt in the sun greens** (2026-12-17, `greenLater` / `greenUp` in `server/src/sim/session.ts`): dirt
  put down, or uncovered by taking away what was on it, turns to grass 6 - 16 s later by day if nothing
  solid is above it (a flower or a torch on it lets the light through; under water or glass it stays
  dirt). By night it takes about a minute (moonlight). Only changed blocks are watched (at most 4096 at
  once), so it costs nothing where nobody builds. The older slow spread from grass beside it still runs.
- Existing worlds keep their terrain: new features use their own random streams and old ore veins,
  trees and heights are unchanged (checked against chunks saved before the change).

## Building (content phase 3)

- **Shapes:** stairs (turned the way you look; click the upper half of a side or a ceiling for
  upside-down stairs), slabs (two halves of the same slab make a double slab), walls, fences, glass
  panes (they join each other and solid blocks), fence gates, doors (two blocks tall), trapdoors,
  carpets. Right-click opens and closes doors (both halves), gates and trapdoors. One shape module
  (`server/src/sim/shapes.ts`) gives the drawn boxes (mesher) and the collision boxes (physics:
  stairs and slabs are walked up, fences and walls are too high to step over, open doors and gates
  let you through).
- **Stone families** with stairs / slabs / walls: cobblestone, mossy cobblestone, stone, smooth
  stone, stone bricks (mossy, cracked, chiseled), granite, marble, limestone and their polished
  forms, polished basalt and basalt bricks, sandstone, red sandstone, smooth sandstone, bricks
  (fired clay), mud bricks (packed mud), quartz.
- **Wood:** every wood type gets stairs, a slab, a fence, a fence gate, a door and a trapdoor.
- **Colours:** 16 dyes from the flowers and minerals (rose, marigold, buttercup, clover, bluebell,
  lavender, daisy, foxglove, azurite, coal, button mushrooms, beetroot, bone meal, cactus) and by
  mixing; per colour wool, carpet, stained glass and panes, terracotta, glazed terracotta, concrete
  powder (it hardens into concrete next to water) and concrete.
- **Copper** ages by itself once placed: copper -> tarnished -> weathered -> verdigris (block, cut
  copper, its stairs and slabs); an axe scrapes it back a stage.
- **Stonecutter:** pick a material you carry, click a shape (stairs, slabs, walls, bricks,
  polished...), shift-click to cut every one.
- Block ids are 16-bit now (up to 4096 kinds). Saves, server records and network messages keep the
  old 3-byte edits; only blocks from id 256 up take a fourth byte (flagged in the position's spare
  bit), so every older world loads unchanged. The terrain atlas is 512 x 512 (up to 1024 textures).

## Combat and gear (content phase 4)

- **Tools** in 8 tiers: wood, gold, stone, copper, bronze, iron, ruby, diamond (gold is fast but
  wears out quickly; bronze sits between copper and iron). Bronze: 3 copper ingots and 1 tin ingot
  make 4 bronze ingots. Every tool, weapon and piece of armour wears down (durability bar) and
  breaks with a snap; mining with a sword wears it twice as fast.
- **Charged swings** (Java 1.9+ rules): after each swing the attack charges up again (the bar
  under the crosshair). Swords are quick (0.6 s), axes slow and heavy; a quick tap does 60 % (Java:
  20 %, so fast clicking and phone taps still hurt; it counts for player-vs-player hits too).
  **Player against player** (multiplayer): blows and arrows hit other players 1.5x as hard
  (`BALANCE.combat.pvpDamage`: an iron sword wins a fight in 3 hits instead of 4, 4 instead of 7
  through iron armour), but no single one does more than 19 before armour, so nobody falls to one hit
  from full health. On touch controls another player close to the crosshair (about 25 degrees) counts
  as aimed at, as monsters do. Just joined or back from the dead: 4 s nobody can hurt you. Anything in
  the hand hits: an empty hand, a block, food, a bow, a torch, a shield (1, x 1.5 between players),
  tools and weapons their own damage (every tool beats a bare hand: hoes 1.5 to 3, pickaxes 2 to 5,
  shovels 2.5 to 5.5, swords 4 to 7, axes 7 to 9); left click, the Attack button, or a tap on the
  player in tap mode (it never places or eats what you hold). Every blow knocks the other player back.
  **A hurt player flashes red** for everyone, and their cry is heard from where they are (any harm:
  blows, arrows, falls, fire): their own browser sets `ACT_HURT` (128 in `PlayerState.act`) for the
  first 0.4 s of their hurt cooldown; the striker sees the flash at once (`RemotePlayers.struck`, not
  while the other is still in their cooldown). Dressed avatars tint their own materials, the simple
  boxes their instance colour: no draw call added. **Creative** worlds: blows land too (pushed back,
  the red flash, the cry) but hurt nobody and wear nothing, one on a player every half second
  (`GameSession.attackPlayer` sends the one hit a `tap`; `Survival.tap` starts only the hurt cooldown,
  so the flash shows). A Peaceful world has no blows. A fully charged hit while falling is a
  **critical hit** (x 1.5, golden sparks and its own sound). Mobs are briefly invulnerable after a hit
  (0.4 s; a harder hit then does only the difference). Numbers in `BALANCE.combat`.
- **Armour**: helmet, chestplate, leggings and boots in leather, copper, gold, bronze, iron, ruby
  and diamond (full sets 7 to 20 points; ruby and diamond add toughness against big hits). Wear it
  from the inventory screen (slots left of the crafting grid), shift-click, or right-click it in
  your hand. The armour bar shows above the hearts. Each hit wears every piece.
- **Shield** (planks and an iron ingot): hold right-click to raise it (in the hand or in the off
  hand). After a moment it stops every hit from the front, including arrows and explosions; the
  shield takes the wear. You walk slowly while blocking.
- **Bow and arrows** (sticks and reeds; flint, a stick and leaves make 4 arrows): hold right-click
  to draw (the view zooms in), let go to shoot. Power grows with the draw (full after 1 s, 6 to 9
  damage); arrows fly in an arc and drop where they land, to be picked up again. The server traces
  every shot. The off hand's arrows are used first.
- **Off hand**: any item (a shield, a torch, arrows); it shows at the lower left. **X** (or the
  ⇄ touch button, top right) swaps it with the held item. Right-click with a hand that has no use
  there (a pickaxe, a sword, nothing) places the off-hand block: mine with a pickaxe and drop torches
  as you go.
- **Light in the hand**: a torch, lantern, glowstone or other glowing block held in either hand
  lights the ground and walls around its holder (about 80% of the placed block's light, a little
  flicker), moving with them; other players' too (the 3 nearest). Per pixel in the terrain shader:
  no extra draw calls. LOW: only your own.
- **Food**: eating takes 1.6 s (bites and a munch; you walk slowly). New dishes: mushroom stew,
  beetroot soup, vegetable stew and fruit salad (in a bowl, which you get back), pumpkin pie and
  blueberry muffins (sugar comes from reeds).
- Getting hit knocks you back; your health takes the hit after armour.
- **Phones**: the **Attack** button hits (held, it strikes again each time the swing is fully
  charged); the **Use** button draws the bow (press again to shoot), raises and lowers a shield, eats
  (it finishes by itself) and puts armour on. With Tap & hold (Options > Controls) taps on the world do it
  instead.
- **Aim assist (touch).** A monster within 25 degrees of the crosshair, in reach, with nothing solid
  in between, is struck even when the crosshair is just off it, and the view turns to it (0.15 s).
- Grass, flowers, crops and torches no longer cut the reach short: a zombie in tall grass can be hit
  (mouse and touch).
- Rules: `server/src/sim/combat.ts` (shared by the server and the browser, unit-tested).

## Workshop, storage and lights (content phase 5)

- **Smoker** (logs round a furnace): cooks food twice as fast, nothing else. **Blast furnace** (iron,
  a furnace, smooth stone): smelts ores and raw metal twice as fast. Both work like the furnace
  (same screen, fuel, saving, multiplayer).
- **Campfire** (sticks, coal or charcoal, logs): right-click with raw food to put up to 4 on it; they
  cook together in 30 s without fuel and pop out. Light 15; standing in it burns.
- **Barrel**: 27 slots like a chest (never joins into a double).
- **Composter**: right-click with seeds, leaves, saplings, crops, flowers, food (Java's chances) to fill
  it; when full, right-click for bone meal.
- **Cauldron** and **buckets** (3 iron ingots): an empty bucket scoops up water or lava (the liquid you
  look at) or a full cauldron's water; a full one pours beside the block clicked or fills a cauldron.
- **Lighting**: torches go on walls (click the side of a block), **lanterns** (iron nuggets round a
  torch) stand on blocks or hang under them and from **chains**, **jack o'lanterns** (pumpkin + torch),
  **glimmer lamps** (4 glimmer dust), **paper lanterns** (paper round a torch; dye them in 16 colours;
  they need no support). Any bright light (10+) keeps monsters from spawning, not just torches.
- **Decoration**: **ladders** (climb by walking into them or jumping; sneak to hold on; a slow slide
  down otherwise; at the top the body steps up onto the floor the ladder leads to, as from the
  ground: the climb alone stopped a hair under the edge, so players bobbed at the top of a stilt
  hut's ladder and never got in), **bookshelves** (paper from reeds, books from paper and leather), **iron bars**,
  **flower pots** (bricks) for 19 plants: right-click a flower, sapling, mushroom or shrub in, and again
  to take it out.
- **Storage blocks**: hay bales, bone blocks, tin, azurite, jade and sulfur blocks; iron and gold nuggets.
- **Workstations for later trades**: cartography table, fletching table, smithing table, loom.
- Wall torches and ladders fall off when their wall goes; a hanging lantern when its ceiling (or chain) goes.
- Rules: data in `server/src/sim/content/data/workshop.ts`; furnace kinds in `sim/furnace.ts`; shapes in
  `sim/shapes.ts`; composting, pots, buckets in `sim/blocks.ts` and `sim/session.ts`.

## First-person hand

The player's own Boxity avatar arm is drawn in the lower right, like in block games
(`client/src/hand/`): the right arm part of the avatar (its mesh and its skin texture with the shirt
sleeve) is taken from an off-screen copy of the player's avatar and updates when the look changes.
It holds the selected item: blocks as a small cube with their faces, tools, food and plants as a
pixel sprite with depth, gripped in the fist: a tool by the end of its handle (head up and forward),
a torch or plant by its foot, a shield by its middle. Mining, placing, using or hitting strike with
it: fast out and slow back (0.3 s), the arm reaching in and up towards the crosshair while the item
pitches forward about the fist, then a small dip on the way back; holding the button keeps striking.
It dips when the item changes, bobs when walking, lags a little behind the view, and is lit like the
world (darker at night and in caves). The hotbar's items get their hand models built ahead in idle
moments, so picking one never stalls a frame. Narrow phone screens move it in and shrink it a little.
Cost: one extra render pass with 2 draw calls and a few hundred triangles.

## Sound and feel

- **Footsteps** that sound like the ground: their own sounds, not the block-breaking ones
  (`STEPS` in `client/src/audio/sfx.ts`, made by `crunch.ts` in the worker with the rest: 11 kinds
  x 4 variants, 0.15 - 0.25 s each, 32 kHz, about 1.1 MB). Each is one soft contact: a smooth hush
  of the ground's own colour that swells in over 3 - 13 ms and fades, a light grain on top and a
  soft weight under it: grass swishes, dirt pats, sand shuffles, leaves rustle, gravel shifts, snow
  presses down with a faint creak, stone and glass tap softly, wood knocks warm, metal clinks, wool
  and carpets pat. Remade on 2026-12-08 for smooth walking: the steps before were two hits (the
  heel, then the toe: at 2.6 steps a second that galloped), hissed up to 16 kHz (the centre of the
  sound at 5 - 10 kHz on grass, sand, snow, gravel and leaves; now 0.75 - 2.8 kHz on every ground),
  thumped (wool 81 %, dirt 72 % of the energy under 150 Hz; now under 3 %) and rang (wood, glass,
  metal: a pitched knock on every step; now only metal's faint clink).
  `client/src/audio/underfoot.ts` gives each block its kind (the sound groups lump gravel and snow
  with sand, wool with leaves, metal blocks with stone). The block underfoot is the one holding up
  most of the body (`supportBlock` in `client/src/control/physics.ts`): at a ledge the grass you
  stand on, not the air under your middle (that sounded like stone); a carpet, not the floor under
  it; a fence's top.
  - One step every 2.08 blocks walked, the classic games' rhythm at this game's pace: about 2.6 a
    second walking, 3.4 sprinting (a little louder). A walk starts with a step. A running jump
    lands on a step; a drop of more than a block (a jump, a fall) lands with a heavier thud. Ladders
    sound their rungs. Sneaking (as in Java), flying, swimming and gliding make none.
  - Other players' steps are heard from where they walk, within 16 blocks, quieter further off, at
    most 6 at once (none while they sneak or sit).
  - Levels by loudness, not peak (no variant stands out): about -22 dB (A-weighted, the loudest
    50 ms), sand, snow, leaves, metal and glass -23, wool -24, so no ground is much louder than
    another (the steps before ranged -19 to -25 dB; earlier still, sand, snow and gravel steps were
    nearly silent, -54 dB).
    Each step is its own short-lived source (none skipped, pitch set before it starts).
- Digging ticks while mining, breaking and placing sounds, doors and gates creaking open and
  knocking shut, a pop when items are picked up, soft clicks on buttons.
- The world's ambience: birdsong in the day, crickets at night, drips and a low wind in caves; the
  generative music on top (`client/src/audio/`). All synthesized in idle time, no audio files.
- Phones have sound too: it starts with the first tap (browsers need a gesture).
- Bits fly off broken blocks in the block's colours (one pooled instanced mesh; off on LOW).

## Mobs (content phase 6)

- **Monsters** (in the dark: night on the surface, caves any time, never near a bright light): zombies,
  skeletons, the **boomer** (a swollen puffball that swells, flashes and bursts), spiders (they pounce;
  in daylight they leave players alone unless hit; string and spider eyes), **gloops** (jelly cubes
  that hop at you and split into two small ones; gel), and by biome **mummies** in deserts (they do
  not burn in the sun; sometimes paper) and **frost skeletons** in snow (arrows).
  Monsters have 40 % of their listed health (`BALANCE.combat.monsterHealth`: a zombie 8 instead of
  20, so 2 stone-sword hits instead of 4) and do half damage (`BALANCE.combat.monsterDamage`: a
  zombie bite 1.5 instead of 3, a skeleton's arrow 1, a boomer's burst at most 15 instead of 30); the
  two bosses keep all their health and hit as hard as listed, animals are unchanged.
- **Safe (re)spawns**: when a player comes into a world or back from the dead (at their bed or the
  spawn point), the wandering monsters within 32 blocks of the spot vanish in a grey puff, nothing
  already flying at them lands, and no monster goes for them, hurts them or spawns within 32 blocks
  while they find their feet: 6 seconds at least, then until they walk 6 blocks off the spot (20 s at
  most, so a slow phone still loading the world is not eaten meanwhile); striking a creature or
  shooting ends it early. Raiders, bosses, kept creatures and calm neutral ones stay, but leave the
  player be. The spot stays a **haven**: no monster spawns within 24 blocks of a spot a player came in
  or back at (the latest 16 spots; monsters can still walk in from outside). In multiplayer the server
  does it (the bed and the spawn spot both), in single player the browser's own simulation
  (`MobSim.safeSpawn`).
- **No monsters on the forest floor by day**: the dark-spot search for cave monsters took any cell
  with something over it, so leaves made the forest floor a "cave" and zombies came out under trees
  at noon (and did not burn, shaded). By day a spot now needs a real roof (anything solid but leaves
  and logs: `MobSim.roofed`); at night nothing changes.
- A creature drawn with two skins (the sheep: its wool is a second skin) is built with one geometry
  group per skin (2 draw calls), so all of it shows and it can be hit like any other.
- **Animals** (by day on their ground, in herds): cows, pigs, sheep, **chickens** (feathers, eggs every
  few minutes; fried eggs), **deer** (shy: they bolt unless you hold their food; venison) and **wolves**.
- **Breeding**: feed two animals their food (wheat for cows and sheep, carrots / potatoes / beetroot for
  pigs, seeds for chickens, apples or blueberries for deer, meat for tamed wolves): hearts, they meet,
  a baby comes along that grows up in 10 minutes (feed it to grow faster). Animals follow a player
  holding their food. Where no more animals may be kept, an adult does not eat (the food stays yours).
- **Wolves**: hitting one turns its pack on you. Bones tame one (a third of the time): it sits, then
  follows you (it catches up when you are far), fights what you fight and what attacks you; right-click
  to sit / stand; feed it meat to heal. You cannot hurt your own wolf.
- **Shears** (2 iron): shear sheep for 1-3 wool (it grows back). 4 string make wool; feathers make arrows.
- Fed, bred and tamed animals never despawn and are saved with the world (single player and the
  server's world record, up to 64 per world).
- Every creature walks (legs swing in the vertex shader: still one draw call per kind), babies are half
  size, gloops squash and stretch, and they make their sounds (moo, oink, bleat, cluck, snort, bark and
  growl, groan, bone rattle, the boomer's fuse hiss, spider chitter, gloop squelch), quieter with distance.
- One simulation (`server/src/sim/`) runs on the Colyseus server for multiplayer and in the browser
  for single player, so both behave the same.
- Left-click a mob within reach to hit it. Damage follows Java (fist 1, swords 4-7, axes 7-9).
  Mobs drop rotten flesh, bones, gunpowder, raw beef, leather, porkchop and mutton (all raw meat
  is edible).
- Creeper explosions remove blocks for everyone, drop about a third of them and hurt players
  within 6 blocks.
- Each mob type is one instanced draw call (merged box model, skinned with original textures
  painted in code).

## Biomes and structures (content phase 7)

- **Generation versions.** Each world remembers the generation it was made with: `gen` in the
  server's world record and room state, and in the single player save. Worlds made before this phase
  are version 1 and generate exactly as before; version 1 is checked byte for byte against 150
  baseline chunks. New worlds are version 2 (`GEN_LATEST` in `server/src/sim/worldgen.ts`). **Version 2
  is now frozen**: any later change to generation needs version 3, or it would shift the terrain of
  existing worlds under their saved edits.
- **Six finer biomes** (version 2). They refine the old ones without changing the height of the land:
  - **meadow**: flowers and jacaranda trees;
  - **marsh**: shallow ponds on mud, reeds, mushrooms, willows, fewer trees;
  - **autumn forest**: maples, pumpkins;
  - **redwood grove**: redwoods, moss, berry bushes;
  - **canyon**: banded terracotta cliffs, red sand flats, dry shrubs, cacti;
  - **glacier**: snowfields with sheets of packed ice, ice spikes, a few lonely spruces.
- **Seven structures**, built with the world. Each comes from its chunk's own random stream and stays
  inside that chunk, so the result never depends on generation order:
  - **well** (plains, meadows, deserts);
  - **ruined watchtower** (plains, meadows, forests, mountains);
  - **woodcutter's camp** (forests, groves);
  - **sun shrine** (deserts, canyons), with a chest hidden under the altar;
  - **stilt hut** (marshes);
  - **snow hut** (snowy lands, glaciers);
  - **vault**: a lantern-lit mossy room with bookshelves deep underground anywhere on land.

  About 3 surface structures per 100 chunks, plus about 3 vaults.
- Trees never grow through a structure. Spawn points are never inside one.
- **Loot.** Structure chests (and the camp's barrel) roll their loot table (`chests/*` in
  `content/data/loot.ts`) the first time anyone opens, breaks or blows them up. The server decides in
  multiplayer. Rolling turns the chest into an ordinary edit, so it never refills; a chest a player
  placed never fills. A chest holds 3-5 stacks on average, and an empty roll is tried again.
- **Creatures** follow the new biomes:
  - gloops come out on the surface in marshes;
  - mummies roam canyons;
  - frost skeletons roam glaciers;
  - wolves roam groves and glaciers;
  - deer roam autumn forests and groves;
  - farm animals graze in meadows.
- **Cost.** A version 2 chunk's mesh is 1.1% bigger. Chunk generation (in the mesher worker) costs
  about 0.2 ms more, for the extra trees. Measured at a fixed seed, the load test gives the same phone
  frame times for version 1 and version 2 worlds.

## Enchanting, anvil, grindstone, experience (content phase 8)

- **Experience.** It comes as glowing orbs: from creatures (monsters 5, animals 2, babies none),
  gems and minerals mined (coal, diamond, ruby, azurite, sulfur, glimmer, jade), smelting (paid when
  the output is taken), breeding and the grindstone. Orbs fly to a player within 7 blocks. Levels
  show on a green bar above the hotbar, and gaining one rings a chime. Dying drops half the points
  as orbs (at most 200); the rest is lost. The points live in the inventory (`xp`), saved on the
  server, and the server decides everything in multiplayer.
- **Enchanting altar** (book, 2 azurite, a diamond, 3 obsidian). Put in one tool, weapon, armour piece,
  bow or book, plus azurite. The altar shows three offers whose strength comes from the bookshelves
  around it: a ring two blocks out with air between, at most 15 counting. Offer 1, 2 or 3 costs that
  many levels and azurite, and you need the offer's level. Offers stay the same until you enchant
  something (a per-player seed), so reopening never rerolls them.
- **Anvil** (4 iron blocks, 3 ingots):
  - repair with the tool's material (each unit mends a quarter);
  - combine two of the same item (two equal levels make the next level up);
  - put an enchanted book's enchantments on;
  - rename single items.
  
  Every job makes the next one dearer, and at 40 levels the anvil refuses ("Too costly!"). It may chip
  with use: anvil, chipped, damaged, gone.
- **Grindstone** (sticks, smooth stone, planks). Takes every enchantment but curses off and gives
  part of their value back as orbs; an enchanted book becomes a book again. Two of the same worn item
  become one, a little mended.
- **27 enchantments** (original names; `content/data/enchants.ts`; rules in `server/src/sim/enchant.ts`):
  - tools: Swiftcut (mines faster), Steadfast (wears slower), Bounty (more from ores), Featherhand
    (blocks drop themselves), Wellspring (experience mends; found only);
  - melee: Keen Edge, Hallowed (vs the undead), Crawlerbane (vs spiders and gloops), Plunder, Ember,
    Gale;
  - bow: Longshot, Thrust, Kindle, Endless Quiver;
  - armour: Ward, Emberward, Blastward, Arrowward, Soft Landing, Tidestride, Hushstep, Deep Breath,
    Bramble;
  - curses (found only; the grindstone cannot remove them): Clinging (cannot be taken off), Fading
    (gone when you die).
  
  Enchantments in the same group never go together, for example Keen Edge / Hallowed / Crawlerbane, or
  the four protections. Structure chests can hold enchanted books and gear.
- Enchanted items glow violet in every slot. Hovering a slot (or long-pressing it on a phone) shows a
  tooltip: the name (an anvil name in italics), the enchantments (curses in red) and the uses left.
  Dropped items keep their wear, enchantments and name.

## The Cinderlands, brewing, status effects (content phase 9)

- **The Cinderlands.** A realm of red caverns under a bedrock sky, with a sea of lava below y 31.
  - It lives in a far band of the same world (x from 393 216 on), so chunks, edits, saving, streaming
    and creatures need nothing new (`server/src/sim/cinder.ts`).
  - Three regions: **Ember Wastes** (glowcaps hang from the ceiling, smoulder blocks by the lava),
    **Charwood** (ember moss, giant charstalk fungi under glowing ember caps) and **Ash Dunes** (deep
    ember sand, basalt pillars). The rock holds sunquartz ore.
  - **Cinder Keeps**: walled courts of cinder bricks with corner towers, a firethorn garden and a
    chest.
  - There the sky turns a dark red, a glow lights every cavern, the fog closes in, and there is no
    sun, moon, stars, clouds or minimap.
- **Ember Gate** (4 obsidian, 4 glimmer dust, a ruby). Right-click it to cross between the world and
  the Cinderlands (8 : 1), onto safe ground. A gate is built beside the arrival when none stands near,
  so the way back is right there.
- **Creatures** (fireproof):
  - **Cinderwisp**: hovers and shoots volleys of three fireballs that set you alight; drops wisp rods.
  - **Wailer**: a huge pale drifting jelly whose big fireball bursts; its wail brings Darkness; drops
    wail tears.
  - **Ember Gloop**: splits, and its touch burns; drops ember gel.
  - **Ashen Husk**: leaves you alone until hit, then the pack comes; its touch starves.
  
  Fireballs can be dodged by stepping aside, and Fire Ward stops them. Only the realm's own creatures
  spawn there.
- **Brewing.** Fill glass bottles at water or a cauldron. In the **Alembic** (a wisp rod, glass,
  cinderstone), firethorn turns water into a murky draught, and a reagent then makes the potion:
  - sugar: Swiftness; gel: Leaping; ember gel: Fire Ward; gilded melon: Healing; spider eye: Poison;
    wail tear: Regeneration; wisp powder: Might; gilded carrot: Night Sight; reeds: Gills; feather:
    Feather Fall; jade: Toughness; glowcap dust: Haste;
  - a soured eye turns potions into Sluggishness, Harming, Invisibility, Frailty, Weariness, Withering
    and Levitation;
  - glimmer dust makes a potion last longer, sulfur makes it stronger, gunpowder makes it a splash
    potion.
  
  There are 96 potion items, all generated from the potion table (`content/data/effects.ts`,
  `content/potion-templates.ts`). One wisp powder fuels 20 brews, and a brew takes 20 s. The alembic is
  a container, so it saves and syncs like a chest (`sim/brewing.ts`).
- **24 status effects.** Swiftness, Sluggishness, Haste, Weariness, Might, Frailty, Healing, Harming,
  Leaping, Regeneration, Toughness, Fire Ward, Gills, Invisibility (monsters do not see you), Night
  Sight, Poison, Withering, Hunger, Absorption (golden hearts), Saturation, Levitation, Feather Fall,
  Darkness and Luck (rules: `sim/effects.ts`).
  - They come from potions (drunk, or splashed within 4 blocks), foods (a gilded apple gives
    absorption and regeneration; rotten flesh hunger; spider eyes poison), creatures and smoulder
    blocks (burning). Milk clears them all; milk a cow with a bucket.
  - Active effects show under the minimap with their time left (top left in One Block), and burning
    flames the screen.
  - They live in the inventory, so they are saved and the server decides them in multiplayer. The
    browser runs the ones that touch the player's own body and health.
- **Performance.** A Cinderlands chunk generates in about 1.3 ms. Caverns show more faces than open
  land, so the render distance there is shorter: 5 -> 3, 4 -> 3, 3 -> 2 chunks. Measured: phone LOW
  75k triangles and 9 draw calls; desktop HIGH 200k and 16.

## Townsfolk, trading, raids (content phase 10)

- **Villages** (world generation version 3: new worlds only; older worlds stay exactly as they were).
  - About half of all 384-block cells hold a village, on flat, dry plains, meadow, desert or snow.
  - A village has a well on a gravel plaza with lamp posts, 5 to 8 houses facing the plaza, one or two
    fields of crops, and gravel paths to every door (`server/src/sim/villages.ts`).
  - Every house has a bed and one profession's workstation. Houses are oak in the plains, spruce and
    stone in the snow, and sandstone with palm in the desert.
- **Townsfolk.** They move in the first time a player comes near: one per house, plus two by the well.
  - They wander the village by day and keep to their workstation at night. They run from monsters and
    raiders, and walk through doors.
  - A townsperson without work takes the profession of a free workstation near them. The new block,
    the **Lectern**, is the Scholar's.
  - The 13 professions: Farmer, Butcher, Armorsmith, Toolsmith, Weaponsmith, Fletcher, Scholar,
    Herbalist, Mapmaker, Provisioner, Tanner, Mason and Weaver. Each wears its own clothes, hat and
    apron. All townsfolk are still one draw call: a skin atlas, with the column picked per instance in
    the vertex shader.
- **Trading** (right-click a townsperson with work; content `content/data/townsfolk.ts`, rules
  `sim/townsfolk.ts`).
  - Jade is the money. Each profession has 10 trades over 5 levels: Novice, Apprentice, Journeyman,
    Expert and Master.
  - Trading gives them experience, and each new level opens two more trades. It gives the player
    experience orbs too.
  - Each trade runs out after its uses. Townsfolk restock at their workstation twice a day.
  - Prices rise with demand. A Village Hero pays less, and so does everyone at a townsperson who was
    cured.
  - Some trades sell enchanted gear or books.
  - Once a townsperson has traded, they keep their profession for good.
- **Hollow townsfolk.** A townsperson killed by a zombie rises hollow half the time, still wearing
  their old work. Weaken one with a splash of Frailty, then give it a gilded apple: it shakes for a
  minute or so and is cured.
- **The Peddler** comes by now and then in the daytime with six random wares (saplings, dyes, rare
  blocks, a potion), and leaves after 15 minutes.
- **Raids.**
  - In generation 3 worlds, marauder patrols roam the land. Kill a patrol's **captain** (the one with
    a banner on its back) and you carry an **Ill Omen**. Each further captain makes it stronger, up to
    level V.
  - Walk into a village with townsfolk while you carry it and a raid comes: a horn sounds, then waves
    of **marauders** (bows), **brutes** (axes), **hexers** (fangs snap up where you stand: step
    aside), **hags** (they throw potions and drink to heal) and **tuskers** (huge beasts).
  - A raid has 2 + omen level waves (at most 7). Raiders hunt townsfolk too.
  - A bar at the top of the screen shows the wave and how much of it still stands. Win, and everyone
    who stood by is a **Village Hero** (cheaper trades for 40 minutes). If every townsperson dies, the
    village falls.
- **Saving.** Townsfolk (work, level, trades, demand), the villages they live in and hollow ones being
  cured are saved with the world. Each world holds at most 128 townsfolk.
- **Sound.** Original synthesized sounds:
  - creatures: the townsfolk murmur, a raider grunt, the hag's cackle, the tusker's roar;
  - trading: a coin-and-chime for a trade, a refusal;
  - raids: the raid horn, a victory fanfare, the hexer's fangs.
- **Performance.** A village in view on desktop HIGH: 38 draw calls, 133k triangles. On phone LOW: 27
  draw calls, 78k triangles. Each new creature is one instanced draw call while any are in view, and
  townsfolk of all professions share one.

## Circuits, pistons, machines, rails (content phase 11)

- **Spark dust** (2 copper ingots and a glimmer dust make 8, so every world has it, old or new). Laid
  on the ground it becomes **wire**.
  - Wire carries power 15 down to 0, one less per block. It climbs one block up the side of a block,
    and glows brighter the more power it carries.
  - It powers the block under it and whatever it points at. On its own it points every way; joined to
    one thing, it runs in a line.
- **Power sources:** the lever (flip it), stone and wooden buttons (they spring back after 1 s / 1.5
  s), stone and wooden pressure plates (players and creatures press them; wooden ones items too), the
  spark block, and the **spark torch**.
  - A spark torch is lit unless the block it stands on is powered, so it works as an inverter. One that
    flickers more than 8 times in 3 s burns out for 6 s.
- **Relay** (right-click: 1..4 steps of 0.1 s): passes power one way, at full strength, after its delay.
- **Gauge**: its output is the power behind it, or how full the container behind it is.
  - Compare mode (the default) drops to 0 when a side input is stronger.
  - Subtract mode (right-click) gives the back power minus the side power.
- **Spark lamp** lights while powered. Doors, trapdoors and gates open while powered and close again
  when the power that opened them goes.
- **Pistons** push up to 12 blocks; fragile blocks in the way break. A sticky piston (add gel) pulls
  the block back with it. Containers, beds, doors, bedrock and obsidian do not move.
- **Watcher**: looks ahead, and sends a short pulse out of its back when the block it looks at changes.
- **Machines** (they act each time power comes on):
  - The **launcher** shoots arrows (they hit creatures), throws splash potions, pours and scoops
    buckets, and uses bone meal. Anything else it throws out.
  - The **dropper** puts an item into the container in front of it, or throws it out.
  - The **crafter** makes the recipe laid in its 3 x 3 grid once, into a container in front of it or
    out.
  - Their screens are 3 x 3.
- **Funnel**: every 0.4 s it moves one item on, down or into the side its spout points at (into a
  furnace: from above into the input, from the side into the fuel). Then it takes one in from a
  container above, or picks up an item lying on it. It stops while powered.
- **Rails:**
  - Placed rails join their neighbours: straight, rising one block, or curved (plain rails only).
  - A **powered rail** speeds carts up while powered and brakes them when not. A stopped cart starts
    off away from a wall.
  - A **detector rail** gives power while a cart is on it. An **activator rail** throws the rider off.
- **Carts:**
  - Right-click a rail with a cart. Right-click the cart to ride it (sneak gets off); forward pushes it
    the way you look. Walking into a cart shoves it. Slopes pull carts down.
  - A **cart with a chest** holds 27 items. A **cart with a funnel** holds 5, picks up items near it
    and takes from a container above.
  - Hit a cart to break it back into its items. Carts and their contents are saved with the world.
- **How it runs** (`server/src/sim/circuits.ts`, `sim/rails.ts`):
  - Nothing scans the world. A change marks its neighbourhood, those cells are looked at, and a wire
    network is solved at once (breadth first). Delays go through a small scheduler at 10 steps a
    second.
  - Plates, detector rails and funnels are short lists polled every few steps. Circuit parts are found
    again from the world's edits when it loads.
  - Each block family with an on bit starts at an even id, so `id & 1` is that bit.
- **Performance:**
  - Idle: 0.16 ms per world tick. 200 burning-out torch clocks: 0.14 ms average.
  - Flipping a lever on a solid 40 x 40 field of wire (1600 cells): about 9 ms (worst tick 23 ms).
  - The circuit test yard in view: 35 draw calls and 129k triangles on desktop; 13 draw calls and 41k
    triangles on a phone.

## The Drift, bosses, beacons, archaeology, trims (content phase 12)

- **The Drift.** Islands of pale driftstone float over the void in a far band of the same world (z
  from 393 216 on, `server/src/sim/drift.ts`). It generates in every world version: it was never
  reachable on foot before.
  - The main island has eight obsidian spires, each crowned with a **heart crystal**.
  - The outer islands carry **starbloom**, whose starfruit sends whoever eats it somewhere close by.
  - On the bigger outer islands, now and then a **Drift Tower** of bricks and void glass with a chest
    at the top. Its loot can include **glider wings**.
- **Getting there.** **Voidstalkers** walk the dark: tall and neutral, they blink away when hit and
  drop void pearls. Four void pearls, four obsidian and a glimmer dust make a **Drift Gate**. Its far
  side is the main island, and a gate home appears beside the arrival.
- **The Void Wyrm** wakes when a player reaches the main island.
  - It circles the spires, breathes void fire and now and then dives at someone.
  - It heals while heart crystals stand. They burst when mined or shot, and hurt whoever is close.
  - When it falls, an exit gate and its egg rise in the middle, with a great deal of experience. It
    stays defeated (saved with the world).
- **The Ashen Revenant.** Ashen husks sometimes drop a husk skull. Three skulls on a T of four ember
  sand raise it.
  - It flies, hovers, and shoots volleys of withering bolts.
  - It drops the **Revenant Star**.
  - Both bosses show a bar at the top of the screen.
- **Glider wings** (worn on the chest): jump again while falling to glide. Diving gains speed and
  climbing loses it. Hitting a wall fast hurts. Landing or water ends the glide.
- **Star beacon** (glass, a Revenant Star, obsidian) on a pyramid of metal or gem blocks (iron, gold,
  diamond, jade, ruby, azurite, copper, tin, bronze), 1 to 4 levels.
  - It shines a beam into the sky and gives everyone near its effect: swiftness or haste (level 1),
    toughness or leaping (2), might (3), regeneration (4). Right-click it for the next effect.
  - At level 4 the effect is level II, and the range grows with the pyramid.
- **Tide heart** (tidestone, azurite blocks, a wail tear).
  - It wakes under water inside a frame of at least 16 tidestone or azurite blocks two blocks out.
  - Swimmers near it can breathe, see and dig faster.
  - With 32 frame blocks it also strikes monsters in the water near it.
- **Archaeology** (new worlds only: generation version 4; older worlds stay exactly as they were).
  - Dig sites in sand and grass hide **disturbed sand and gravel**; there is more round desert shrines
    and wells.
  - A **brush** (right-click) uncovers what is in them: four kinds of relic shards, trim templates,
    gold, jade.
  - Four shards make a **relic pot**.
- **Armour trims** at the smithing table: a trim template (wave, spire, ember, vine) + a piece of
  armour + an ingot or gem (eight colours) trims the armour.
  - Its tooltip names the trim, and its icon shows the colour in a corner.
  - A template plus seven diamonds and a cobblestone makes two.
- **Performance:**
  - The Drift draws light: 9 draw calls and 26k triangles on desktop HIGH, 10 and 27k on a phone.
  - Beacon beams are found among the world's edits every 2 s (never by scanning chunks). At most 8
    are drawn (MEDIUM 4, LOW 2), each one draw call with shared geometry.

## Final pass: coverage, balance, benchmarks (content phase 13)

- **Recipe coverage** (`cd server && npm run coverage`, `server/src/sim/coverage.ts`). It walks every
  way to get things: world blocks (sampled from generated chunks in every realm), crafting, smelting,
  stonecutting, brewing, smithing, trades, loot tables, mob drops and brushing. It reports:
  - items nobody can get;
  - recipes whose ingredients nobody can get;
  - items that are never used.

  Today: **770 of 770 items can be had, 0 dead recipes, 0 unused items**. The only blocks that are
  never obtainable are listed on purpose in `NOT_OBTAINABLE` (bedrock, and an ore that only exists to
  be mined into its drop).
- **Balance in one file** (`server/src/sim/content/data/balance.ts`). `BALANCE` holds the numbers that
  set how the game plays:
  - creature caps, breeding;
  - townsfolk prices and discounts, patrols, the peddler;
  - raid waves and effect lengths;
  - boss healing, crystal bursts;
  - circuit step, piston push limit, torch burnout;
  - cart speed, friction, cart limit;
  - beacon and tide heart ranges.

  `checkBalance()` runs inside `validateContent`, so a bad value (negative, a chance above 1, caps
  over the instance budget, a hero discount of 100 %) stops the server from starting. World
  generation numbers are not here on purpose: they are frozen per generation version.
- **Simulation benchmark** (`cd server && npm run simbench`, `server/scripts/simbench.ts`). It runs
  real world ticks (20 a second) in the heaviest situations, against the server budget (average
  10 ms or less, no tick at 100 ms or more):
  - 25 players with every creature cap full;
  - a village under a level V raid;
  - the Void Wyrm fight;
  - 40 carts on a loop;
  - a 1600-wire field switched every 2 s;
  - 200 torch clocks;
  - One Block: 25 islands, each player breaking their block 3 times a second, every island starting a
    new phase (and its wave) during the run.

  All pass, with averages of 0.6 ms or less.
- **Client performance test** (`cd client && npm run perftest`, `client/scripts/perftest.mjs`). It
  starts its own Vite and headless Chrome, builds each scene in single player and measures FPS, draw
  calls and triangles:
  - scenes: open land, a village, a raid, a 400-wire field, 40 carts, the Cinderlands, the Drift;
  - desktop HIGH, and phone LOW with the CPU slowed 4x.

  It exits 1 when a budget breaks. A save's world-list picture (`ui.snapshot`, drawn between frames)
  leaves `renderer.info` with the last frame's own counts. Before, the two added up: the test and the
  Options' readout saw 136k triangles and 45 draw calls on phone LOW open land just after the save 4 s
  into a new world, while the frame itself drew about 68k.

### Content overview (all phases)

| Phase | What it added |
|---|---|
| 1 | Data-driven content: registries for blocks, items, recipes, loot and tags, checked at start |
| 2 | Nature: trees and woods, rocks and ores, ground blocks, plants, farming |
| 3 | Building: block shapes, stone families, wood sets, colours, copper, the stonecutter |
| 4 | Combat and gear: tools, charged swings and critical hits, armour, shield, bow, off hand, food |
| 5 | Workshop, storage, lights: smoker, blast furnace, campfire, barrel, composter, cauldron, buckets, lanterns, decoration |
| 6 | Mobs: new monsters and animals, breeding, taming wolves, shears |
| 7 | Biomes and structures (generation 2): six finer biomes, seven structures |
| 8 | Enchanting, anvil, grindstone, experience |
| 9 | The Cinderlands, brewing, status effects |
| 10 | Townsfolk, trading, raids, villages (generation 3) |
| 11 | Circuits, pistons, machines, rails and carts |
| 12 | The Drift, two bosses, beacons, tide hearts, archaeology (generation 4), armour trims |
| 13 | Coverage test, balance file, simulation benchmark, client performance test |

In numbers: 774 items (770 that play can give; the rest are internal or `NOT_OBTAINABLE`), 1466 block states, 488 crafting + 46 smelting + 73 stonecutting + 111 brewing
recipes, 26 enchantments, 27 status effects, 33 kinds of creature (2 bosses).

## One Block mode

**Released** on 2026-12-08 (held back as *Soon* from 2026-12-07): the title's gold card says *New!*
(`ONEBLOCK_OPEN` in `client/src/features.ts`; set it back to the dev-only `?oneblock` check there
to hold the mode back again).

The third game mode on the title (the gold card). You start on a single block on a small wooden
platform in an empty void. Break it, and a new block comes in its place, every time. You build your
island out of what comes.

- **The world.** A One Block world is generation `GEN_VOID` (100, `server/src/sim/worldgen.ts`):
  - no land and no realms;
  - nothing under y = 0, so a fall goes into the void.

  It travels like any generation version (saves, the room state, the terrain worker), so nothing
  else needed a new path. The world map shows only what is built (no land preview).
- **Islands** (`server/src/sim/oneblock.ts`, logic only, no world access):
  - Single player has one island, at 0, 63, 0.
  - In multiplayer every player gets their own island the first time they join, kept by their
    account. Islands are 256 blocks apart, on rings round 0, 0 (1089 places).
  - A guest's island is let go when they leave, like the rest of a guest's progress.
  - Players start and respawn on their own island, unless they have a bed.
  - A new island starts with a 5 x 5 oak plank platform a level under the block, the block on its
    middle plank (`PLATFORM_RADIUS`; only where nothing is): room to stand beside the block, and the
    reward chests land on it. Islands made before it keep what they have.
  - Its player starts with a wooden pickaxe in hand (`OneBlock.STARTER_TOOL`), given once, when the
    island is made (a guest's island carried to their account brings no second one).
- **Phases** (`server/src/sim/content/data/oneblock.ts`). By blocks broken, in order:
  - The Lone Block (a sure opening: logs, dirt, grass, leaves, cobblestone, then the first chest);
  - Green Meadows, Underground, Frozen Peaks, Sunken Shores, Blossom Wilds, Murky Marsh;
  - Forgotten Crypt, Sunscorched Sands, The Cinderlands, The Drift.

  Each phase has weighted blocks, creatures that sometimes come with a block, a chest chance with its
  own loot table, and a wave of monsters as it begins. `oneBlockProblems()` checks every name.
- **A phase's first block.** Every phase after the tutorial opens with a block of its own (`first`):
  grass for Green Meadows, stone for Underground, snow for Frozen Peaks, sand for Sunken Shores, a
  jacaranda log for Blossom Wilds, mud for Murky Marsh, mossy cobblestone for the Crypt, sandstone for
  the Sands, cinderstone and driftstone for the last two. You see at once where you are.
- **Chests.** A chest comes as the block now and then (never within 5 blocks of the last one). Each
  has a rarity (`CHEST_ROLLS`, `ONEBLOCK_CHEST_ODDS`):
  - common: the phase's loot table once;
  - rare (18 %): it twice, plus `oneblock/rare` (jade, iron, gold, bone meal; now and then a gilded
    apple or an enchanted book). A blue glitter and a chime, *Rare chest!* over the block;
  - epic (5 %): it three times, plus `oneblock/epic` (diamonds and jade always, often an enchanted
    book, sometimes a diamond pickaxe). A purple burst, a fanfare, *EPIC CHEST!* and a banner.
- **A monster in the next block.** The next block's creature is rolled one break ahead
  (`Island.next`, `IsleRoll.warn`). When a monster waits in it, red words over the block say so
  (*⚠ Monster inside!*, *A Zombie comes with the next block*) with a low warning sound, until it comes.
  Peaceful islands never roll one.
- **Words over the block** (`client/src/ui/oneblock/holo.ts`): *Break the block!* at the start, a new
  phase's name and what it brings (*Snow, ice and the howl of wolves*), *10 blocks to go*, the chests'
  rarity and the monster warning. One DOM element moved over the block in the frames it shows (one
  reused vector, nothing allocated), smaller and fainter further off, gone past 40 blocks or with the
  block out of view.
- **Phases page** (*Phases* on the panel, <kbd>J</kbd>): every phase in order with its first block's
  icon, the one you are on, the ones done and the locked ones (*???* until reached). **Go back** to any
  phase you reached and play it again, its blocks, creatures and chests; a chest standing as the
  block spills its loot first. Phase rewards come only for phases past your furthest one (`top`), and
  going back to your furthest phase picks up its progress where it was. No travel while the Wyrm is up.
- **Phase skies** (`look` in the phase data, `isleMood` in `main.ts`): within 150 blocks of the island
  the sky, fog and light lean toward the phase's colour (grey-blue Underground, icy Frozen Peaks, pink
  Blossom Wilds, a dusty gold over the Sands, red Cinderlands, violet Drift), eased over seconds. Some
  phases send their own flakes drifting down (snow, petals, spores, ash, sparks); dry ones have no rain.
  Flakes are off on LOW and fewer on MEDIUM.
- **Teams and visits** (multiplayer; *Islands* on the panel, <kbd>K</kbd>):
  - invite a player who is online to your island (3 more at most, `TEAM_MAX`); they get a card to join
    or say no (60 s). Team members play the owner's island: their breaks count for it, everyone sees
    the same panel (*Your island · team of 3*, *alice's island · team of 2*), and the owner can send
    someone home. **Leave** takes you back to your own island;
  - anyone can **visit** another island, but only its team can break, place, open or use anything
    within 96 blocks of it, or hurt its animals (`ISLE_ZONE`, `GameSession.isleLets`);
  - the page lists the players online and the **top islands** (phase, cycle, blocks broken).
- **Phase rewards.** Finishing a phase puts a **reward chest beside the block**, filled from the next
  phase's loot table (the Drift's, with a bow and arrows, for the Wyrm). The block itself is already a
  block of the new phase, so play goes on at once. Where the chest goes (`REWARD_CELLS` in
  `oneblock.ts`, `GameSession.isleReward`):
  - the ring next to the block at its own level, then one level up (on a floor built round it), then
    rings 2 and 3 the same way, and a level down only after all that;
  - in each, the free cell nearest the block, on the side of the nearest player when there is a choice;
  - only air, never a cell with a player or a creature in it; its front faces the block;
  - with no room anywhere, the loot drops on the block instead.

  A gold burst and a jingle (lid, coins, a run up C major) mark the chest, and a little experience
  comes on the block (more each phase). The owner's banner says which happened (`IslandView.w`: 1 a
  chest, 2 dropped).
- **Creatures from the block.**
  - Animals come only on an island with room to stand. They are kept for good, at most 12 near an
    island.
  - Monsters from the block are capped at 8 per island.
- **Waves.** As a phase begins, a horn sounds and its monsters come one by one after 4 seconds. They
  appear on the open tops of the island: a roofed shelter keeps them out. Island monsters do not burn
  by day. Waves grow by up to 3 more of each kind in later cycles.
- **Creatures and the void's edge.** No creature walks off into the void, not even when it is after a
  player. A knockback still sends one over.
- **The Skyfarer**, an island trader (`GameSession.isleTraders`). 45 s after the first phase is done,
  by day and with someone on the island, he lands on the platform beside the block, stays 5 minutes
  ("A visitor!" on the panel) and flies on; he is back 6 to 10 minutes later. Goods for goods, never
  jade: 6 of the 31 `ISLE_TRADES` (`content/data/townsfolk.ts`) of the phases reached, always one or
  two from the newest (dirt for ice, seeds or potatoes; cobblestone for a lava bucket or iron ingots;
  sand for glass; obsidian for diamonds in the Drift). After the first cycle any trade may come. He is
  not saved: a world loaded later waits for his next visit.
  - In the game he is the **Trader**: "Trader" in gold over his head (`MobRenderer.tagTraders`: the
    `NameTags` instanced quads, one draw call, for every peddler in view) and on his trade screen.
  - **Trade button** (`client/src/ui/trade/prompt.ts`). While a trader (him, a peddler or a townsperson
    with work) is within 4 blocks and about level (`GameWorld.nearestTrader`, looked for 5 times a
    second), touch screens show a gold **Trade** pill over the action buttons (beside Use when held
    sideways, under the panel) and a mouse gets a hint under the crosshair with the key (R; Key Binds >
    Trade). A tap, a click or the key trades with the nearest one, as a right-click on him does.
- **The Wyrm.** After the Drift, the Void Wyrm circles the island ("The Wyrm Wakes").
  - If nobody is near, it flies off and comes back with the next block broken.
  - When it falls you get a reward chest beside the block (placed the same way) and plenty of
    experience. Then the phases begin again at Green Meadows, one cycle on.
  - The Drift's own Wyrm is not counted as fallen.
- **Never air.**
  - The server sets the broken block to air without telling anyone, then puts the next block down
    once the drops and the chest's contents are out. Nobody falls through, and what stands on the
    block stays.
  - The browser does not show an island block as air before the server answers.
  - A block taken some other way (blown up, pushed, washed out) comes back after 1.5 seconds.
  - **Repair** on the panel puts a missing block back at once.
- **The void.** Below y = -12 you come back onto your island, 2 hearts down. This counts as a
  **Recovery** on the panel. Items that fall below y = -20 are gone.
- **No map.** The void has nothing to map, so One Block has no minimap, no world map (<kbd>M</kbd> and
  <kbd>N</kbd> say so) and no map button on phones (`body.oneblock`). Effects show top left instead.
- **The panel** (`client/src/ui/oneblock`) sits top right, in the minimap's corner; on a phone under the
  chat / inventory / menu buttons, or held sideways in the corner with those buttons to its left, and
  never down over Use / Attack. Folded on phones until tapped. It shows:
  - the phase and its progress bar;
  - total breaks, players online, the next phase;
  - the last block that came, and recoveries;
  - **Home** (also the <kbd>H</kbd> key, in Key Binds), **Repair**, **Phases** (<kbd>J</kbd>) and, in
    multiplayer, **Islands** (<kbd>K</kbd>).

  A banner crosses the screen for 5 seconds when a phase is finished: "Tutorial complete!" or
  "Phase 3 complete!", the new phase's name (or The Wyrm Wakes), a gold reward strip with the chest
  ("Reward chest beside your block!"), and what comes next (monsters, or new blocks). The Wyrm's fall
  gets one too. It is as wide as its lines, and on a phone the panel fades under it while it shows.
  The DOM changes only when the island does.
- **Sounds**, synthesized like the rest (`client/src/audio/effects.ts`):
  - a soft whoomp and shimmer for each new block;
  - coins and an arpeggio for a chest;
  - a run of bells for a rare block (under 2.5 % of the phase's weights);
  - a drum and a swelling chord for a new phase;
  - a lid, coins and a bright run for a reward chest (it sits on the phase chord);
  - a sparkle for a rare chest, a fanfare for an epic one, a low warning for a monster in the next block.
- **Achievements:** *Island Pioneer* (finish a phase), *Treasure Island* (an epic chest), *Full Circle*
  (bring the Wyrm down and start again).
- **Saving.** Single player saves the island in `WorldSave.oneblock`. Multiplayer saves the islands in
  `WorldRecord.oneblock` (both stores).
- **Online only** (the user, 2026-12-08). In One Block mode the title shows Quick Join alone (Multiplayer,
  Single Player and Private Server are hidden), and My World has no One Block (`ONEBLOCK_SP` in
  `client/src/features.ts`; the single player code stays for the tests: `ui.chooseMode('oneblock')`, then
  `ui.createWorld`).
  - Quick Join (`POST /api/quickplay/oneblock`) goes first to the world with the player's island: the
    account's One Block world played last (the token is optional), else this browser guest's (its guest
    secret rides in the body, never in an address; the server looks up `guest_<hash>`), else `home`, the
    One Block world this browser remembers (`localStorage['minebuild.oneblockHome']`: a browser killed
    outright can lose its last few seconds of localStorage, so it is only the last resort). An island
    there makes the player a member (a reserved seat, and in even when the world has been quiet).
    Otherwise the busiest One Block world with a free seat, else a new one ("One Block Skies").
  - Nobody fights: no PvP in One Block (`GameSession.pvpOpen`; pets do not bite players either). Only an
    island's own team builds, breaks, opens or uses anything on its ground (`isleLets`), and only they
    milk, shear, feed, tame or ride its animals (`useMob`); visitors look.
- **The safe edge** (the user, 2026-12-08). Over a drop of 3 blocks or more, an open cell right beside a
  block's open top holds the player up as if a block were there: a ring one block wide round every floor,
  so a step past the edge never drops anyone into the void (`client/src/control/physics.ts` `ghostCell`,
  `moveBody(..., ghost)`; on foot only, never for creatures). It is only ever a floor met from above
  (never a wall or a ceiling), and never two blocks out, so no height is reachable that was not before.
  Faint glass tiles show it round the feet while the player is on it or beside it
  (`client/src/ghostEdge.ts`: one instanced mesh, at most 25 tiles; LOW: no shimmer).
- **Animals from the block** (`GameSession.isleCreature`). One for each 4 places to stand within 8 of
  the block (`ISLE_ROOM_PER`, `ISLE_ROOM_RADIUS`), 12 at most (`ISLE_ANIMALS`): the first 5 x 5 platform
  holds 6, a bigger island more. A farm animal new to the island brings its mate (a pair to breed). They
  come on a free spot (`isleSpotPick`: not in another creature, not on the block or on leaves, about the
  block's level), and nobody walks up onto the block (`MobSim.noStand`), so it is always free to break.
  The panel names what came ("A pair of cows came with the block! Feed them wheat for young"); an animal
  with no room is told of now and then ('crowded', at most every 3 minutes).
  - Kept animals (the block's, their young, pets) count per island, 16 at most (`ISLE_KEEP`;
    `MobSim.keepRoomAt` -> `GameSession.isleKeepRoom`), not against the world's 64 (`keptAnimals`): a
    sky of islands filled that, and then no island's animals could have young. Feeding or taming on a
    full island keeps the food, and the panel says so ('full', at most every 30 s).
  - The world's mode is `'oneblock'` (room state `mode` 2).

## Every screen: touch controls, held items, other players

- **Which controls.** Phones and tablets get on-screen controls; laptops and desktops (even with a
  touch screen) play with mouse and keyboard and see none (`client/src/utils/index.ts`).
  - iPads say they are Macs, so a Mac with touch counts as a tablet.
  - `?touch=1` or `?touch=0` in the address forces it (remembered on that device); `?touch=auto`
    goes back to detecting.
  - **Touch screen laptops** switch as they are used: a tap on the screen brings the touch
    controls (the mouse lock lets go); a mouse or trackpad click, or a movement key (WASD, Space,
    arrows, E), goes back to mouse and keyboard. Typing in a text box never switches, and a tablet
    with only a keyboard keeps its touch controls.
  - **Options > Controls > Touch Controls**: Auto (the above), ON or OFF (pinned; same store as
    `?touch=`).
- **Touch controls** (`client/src/ui/joystick/`):
  - a thumbstick on the left that jumps to where the thumb lands. Past a small dead zone it walks
    at the keyboard's speed (4.3 blocks a second, the same game on every screen), however far it is
    pushed. **Sprint** like a keyboard's double-tap W: push forward, let go, and push forward again
    within 0.45 s (the knob turns gold); it lasts while the stick stays forward;
  - on the right, two rows in portrait and landscape: **Use** and **Attack** (big, red) above,
    sneak (a toggle) and jump (big) below, clear of the minimap; in creative a **Fly** / **Land** pill
    over Attack;
  - the thumb on **Attack** or **Use** looks as well: drag it (past a few pixels) and the view turns
    while the button stays held, so mining, fighting and building aim with one thumb. The other
    thumb can still drag the world to look;
  - map, inventory and menu at the top. While an inventory, chest or machine screen is open only a
    close button stays.
  - messages (tips, "inventory full"...) wrap inside the screen and show higher up, 28 % down the
    screen (in portrait never above the minimap's bottom), on a dark pill: above the hotbar, as on a
    computer, a long one ran off both edges over Jump and Sneak.
  - **Attack** held: mines the block under the crosshair, or strikes a monster in reach (again each
    time the swing is charged; aim assist, see Combat). **Use**: places the held block; held, it keeps
    placing every 0.25 s while you turn or walk: walls, floors and bridges. It also eats, draws the
    bow, raises the shield and opens doors, chests and tables.
  - On the world: drag to look. Several fingers work at once.
  - **Options > Controls > Touch Actions:** Buttons (the default) or Tap & Hold: no Attack / Use
    buttons, tap the world to use or place, hold it to mine or attack (the old way; kept on the
    device, `mc-touch-actions`).
- **Fits every screen** (`client/src/ui/layout.ts`):
  - the hotbar, hearts and hunger shrink to fit narrow screens (and beside the controls in landscape);
    Options > GUI Scale sets their size (60-125 %) within that;
  - the touch buttons grow on tablets;
  - inventory, chest and machine screens shrink to fit;
  - safe areas (notches) are kept clear.
- **Held items** (`client/src/hand/index.ts`):
  - stairs, slabs, fences, walls, anvils and other shaped blocks are held as their real shape;
  - torches, flowers, saplings and small blocks (lanterns, doors, ladders, rails, levers) are held
    upright from the bottom, sized from their drawn pixels.
- **Other players** (`client/src/network/remotePlayers.ts`, `nameTags.ts`):
  - **Names.** Every player's name floats over their head. All names are drawn in one draw call: an
    atlas, plus an instanced quad per player that faces the camera. The names fade out from 36 to
    48 blocks.
  - **Avatars.** The nearest players wear their whole Boxity avatar: 10 on HIGH, 6 on MEDIUM, 3 on
    LOW. A phone below 48 fps shows boxes (with names) until it is back at 57 fps or more.
  - **Cost.** Each avatar now shares one skeleton between its body parts; there used to be six, each
    uploading its bones every frame. On a phone-speed CPU, 4 avatars went from costing 30 fps to
    about 10. Avatars out of view are not drawn.
  - **In their hands.** Other players hold what they hold: the item in the main hand and the off
    hand (a block in front of the fist, a tool or a sword with its handle in the fist, a torch
    pointing forwards, a shield on the forearm). The server puts the ids in the room state from its
    own inventory (`held`, `off` in `PlayerState`), so nobody can show a fake item. The meshes are
    the first-person hand's own, cached once per item (`FirstPersonHand.heldModel`); each held
    item is one more draw call per dressed avatar.
  - **What they do** (`RemoteAvatar.animate` in `client/src/bloxity/avatar.ts`). Legs and arms
    swing as they walk (wider when they run); the head turns up and down with their view; a hit,
    a placed block or a use swings the right arm, and mining keeps it swinging; eating lifts the
    food to the mouth; a drawn bow is held out with both arms; a raised shield comes up in front;
    sneaking leans the body forward with the feet still on the ground (a box figure too). Each
    player's position message also carries the pitch, the actions (`act`, `ACT_*` flags in
    `server/src/sim/constants.ts`) and a swing counter; they are only looks, the server checks the
    real hits, bites and blocks on their own messages. Six bones are turned from their rest pose,
    no allocation per frame; players more than 40 blocks away keep their last pose.
  - **Solid** (`Control.bumpPlayers`). Players bump into each other, as in the classic games: walking
    or sprinting into another stops at their body (0.6 apart, middle to middle) and slides round it;
    nobody walks through anybody or stands on a head. Two players in one place (a teleport, a
    respawn) ease apart at 2.5 blocks a second each, never into a wall nor off an edge while
    sneaking. No block can be put inside another player either. Each game moves only its own player,
    against the others as drawn (`RemotePlayers.solids`: those within 8 blocks, filled each frame
    with no allocation); the dead are not in the way.

## Options

The menu's **Options...** button (title screen and pause menu) opens a page of buttons and sliders,
two columns (one on narrow screens), in the menu's own look (`client/src/ui/options/`). Every change
applies at once; Done (or Esc) goes back a page. Kept on the device (`mc-options` in localStorage).

| Page | Options |
|---|---|
| Options | FOV (50-110), Online..., Skin Customization (Boxity's avatar customizer; off outside Boxity), Music & Sounds..., Video Settings..., Controls..., Language..., Chat Settings..., Accessibility Settings..., Reset Settings |
| Video Settings | Render Distance (of the graphics level in use), Graphics (Low / Medium / High / Auto; Low by default), Render Distance per Graphics... (Low, Medium and High each keep their own), Clouds, Particles (All / Fewer / OFF), GUI Scale, Show FPS, Fullscreen (Boxity's portal when embedded), Hand Bobbing, Reset Video Settings |
| Music & Sounds | Master Volume, Music (0 stops it), Sound Effects (blocks, effects, creatures and the ambience share one gain) |
| Controls | Mouse / Look Sensitivity (10-300 %), Invert Mouse / Look (mouse and touch), Touch Controls (Auto / ON / OFF), Touch Actions (phones), Key Binds... (every key can be changed) |
| Accessibility Settings | GUI Scale, Show FPS, Minimap (N too), Hand Bobbing, Player Name Tags |
| Online / Chat Settings | Player Name Tags, Chat (the world chat box), Chat Bubbles (Boxity's bubbles over players' heads) |
| Language | English (US) |

- **Boxity.** Master and music volume, Show FPS and sensitivity follow Boxity's own settings both
  ways (Boxity's changes come in without being sent back).
- **Render distance tops** keep each preset in its triangle budget (worst of 8 views on a hilly
  world, `lowdist.mjs`; laptop 1366 x 768 for MEDIUM / HIGH):

  | Preset | Top | Worst view at the top | Budget |
  |---|---|---|---|
  | LOW | 5 chunks | 91.4k (phone) | 100k |
  | MEDIUM | 8 chunks | 194.6k, 72 draw calls | 300k |
  | HIGH | 8 chunks | 244.2k, 76 draw calls (far meshes from 6; 307k without) | 300k |

  Each level keeps its own distance (defaults Low 4, Medium 6, High 8; `distLow` / `distMedium` /
  `distHigh`): choosing a level uses its distance. LOW's short view (a slow phone) still wins.
  Saved options from before version 2 (`mc-options-v`) that still had Low at the old default 5 move
  to 4 once; Low can still be raised to 5.
- **Key Binds** (`client/src/keybinds.ts`, kept as `mc-keys`). Movement (forward, back, strafe,
  jump, sneak (C), sprint (Shift, held: letting go walks again)), inventory, world map, waypoint, minimap, full screen, trade (R) and the nine hotbar
  slots. Click a bind and press a key; Esc keeps the old one. Keys are physical keys (`code`), so they
  stay put on any keyboard layout, and left / right Shift, Ctrl and Alt count as one. A key used
  twice shows red (both happen). The arrow keys also move unless bound to something. Esc, F3 and the
  mouse buttons are fixed. The touch buttons call the actions directly, so rebinding never changes
  them. Binds saved before Shift sprinted (sneak on Shift, sprint on Ctrl) move to the new keys
  once.
- Nothing runs per frame: the options are read when they change (particles when a block breaks).

## Low-end PCs: quality, resolution, greedy meshing

- **Starting quality** (`client/src/bloxity/quality.ts`). A new player starts on **Low**
  (`DEFAULT_GRAPHICS`). Choosing Auto in Options picks it from the graphics chip's name as well as
  cores and memory:
  - software or older Intel (HD/UHD) chips start on LOW;
  - newer integrated chips (Iris, Radeon Graphics) start on MEDIUM;
  - dedicated cards start on HIGH.
- **Keeping it smooth while playing:**
  - **Resolution first.** Under 50 fps the render resolution steps down: on a LOW PC to about
    560 000 pixels (60 % of a small laptop screen, ~52 % of 1080p), elsewhere to 75 %. With room to
    spare it comes back up. Phones are left out: their limit is the processor.
  - **Preset.** Under 45 fps for 3 s it drops a step (under 30: straight to LOW).
  - **View distance.** LOW at its lowest resolution and still slow shortens the view to 3 chunks.
  - **Climbing.** An auto-detected preset climbs a step when there is plenty of room, never back to
    one it dropped from.
- **Graphics setting.** Low / Medium / High / Auto in Options > Video Settings, kept on the device
  (`mc-graphics` in localStorage; nothing stored = Low).
- **Greedy meshing** (`client/src/voxel/mesher.ts`).
  - Full-cube faces with the same light and AO on all four corners are merged with their neighbours
    of the same block, tile, tint, light and AO.
  - The texture repeats per block: a `rep` attribute, wrapped inside the tile by the shader.
  - Faces with uneven light or AO are drawn as before, so lighting looks the same.
  - About 15 % fewer terrain triangles.
- **Cave culling** (`client/src/voxel/sections.ts`).
  - **Per section.** Each chunk is cut into 8 sections of 16 blocks. The worker flood-fills each one
    through see-through blocks and records which of its 6 faces connect.
  - **The search.** When the camera enters another section (or terrain changes), a search spreads
    from the camera's section. It passes through a section only between connected faces, and never
    turns back towards the camera. Sections it never reaches (caves behind rock, the stone under a
    hill) are not drawn.
  - **Drawing.** Each region's triangles are sorted section by section (merged quads stay inside a
    section), and a region draws only the slice from its lowest to its highest reached section. That
    is one draw call, or none when nothing is reached.
  - **Inside a block.** With the camera inside a solid block it draws everything.
  - **Testing.** `terrain.caveCulling = false` turns it off (tests compare both: the pictures match
    pixel for pixel).
  - **Savings.** 20-25 % fewer triangles on the surface, 40-55 % in caves.
- **Plants by distance.** Grass, flowers, saplings and crops are see-through crossed quads (each pixel
  tested and often thrown away, the costly kind on a weak GPU).
  - They are drawn out to a distance set by the preset: LOW 24 blocks, MEDIUM 40, HIGH 64 (about the
    fog).
  - Past it a plant shrinks into its block in the shader (no pixels, no remeshing), growing back over
    3 blocks so nothing pops.
- **Grass on HIGH only.** Short grass is most of the plants (thousands of see-through blades in a
  meadow, about 10 % of the screen on a phone). LOW and MEDIUM leave it out of the terrain meshes
  (flowers, clover, crops and saplings stay): 5-9k fewer terrain triangles, 0.4-0.7 MB less mesh,
  sometimes one draw call less. The grass block's green top stays, and the crosshair passes through
  the hidden grass (nothing invisible to mine). Switching preset remeshes the loaded chunks in the
  worker.
- **View distance 5 on every preset, far meshes (LOD).** LOW used to see 3 chunks, MEDIUM 4.
  - Chunks from 3 chunks away on LOW (4 on MEDIUM, 6 on HIGH) are meshed flat: one light per face,
    in steps of 3 levels, no corner shading, tints rounded. Almost every face then merges with its
    neighbours. They have no plants either (past the plant distance they were shrunk to nothing).
  - The worker decides from the player's chunk: a chunk turns far at lod + 1 and near again under
    lod, so walking to and fro over a chunk border remeshes nothing more.
  - It looks the same: those chunks are 25+ blocks away and into the fog (a picture differs by
    1.3 %, mostly moving sheep).
- **Still water merged.** The surface of still water joins the greedy pass (2 px under the block top):
  a sea was 2 triangles a block, now about one quad per chunk section.
- **Measured** (`lowdist.mjs`, worst of 8 views, phone 412 x 915):

  | LOW worst view | 3 chunks (before) | 5 chunks, no LOD | 5 chunks now |
  |---|---|---|---|
  | hilly world | 69.5k | 114.1k | 91.4k |
  | hilly world 2 | 57.2k | 99.8k | 87.3k |
  | coast | 29.4k | 73.1k | 42.6k |

  Draw calls 23-28. Mesh memory 12.7 MB (18.4 without LOD). MEDIUM at 5 chunks: at most 120k
  triangles, HIGH 152k (laptop 1366 x 768, budget 300k), up to 49 draw calls. LOW's triangle guard
  (below, Load test) still pulls the view in by half a chunk when a view stays above 90k.
- **Solid and cutout meshes.** Tiles with see-through pixels (leaves, plants, glass, panes, doors,
  ladders, rails; found once from the atlas, `cutoutTiles`) go to a second mesh per region.
  - That mesh shares the solid mesh's vertices (uploaded once) with its own index list.
  - Only the cutout material tests alpha (`discard`). The solid terrain's shader has none, so a GPU
    can reject hidden pixels early for nearly all terrain.
  - It costs about one more draw call per region: LOW 22 to 29, HIGH 40 to 51.
  - It looks the same: a before / after picture differs no more than two shots of the same build do.
- **Dropped items and XP orbs.** They are two instanced meshes in all (`client/src/mobs/itemBillboards.ts`;
  they were one sprite and one draw call each). How many are drawn and how far follows the preset
  (LOW 96 within 24 blocks).
- **Dev perf overlay.** **F3**, or `?perf` in the address, in dev builds shows:
  - FPS and frame times;
  - draw calls and triangles (now and peak);
  - geometries, textures and shader programs;
  - quality, resolution and view distance, and the JS heap.

  Production builds leave it out.
- **Already in place from earlier work:**
  - flat `Uint16Array` chunks;
  - face-culled chunk meshes merged per 2 x 2 chunks;
  - a worker for generation and meshing (transferable arrays, region rebuilds capped per frame);
  - one atlas and a cheap custom shader, no shadow maps;
  - baked sky and block light with AO;
  - box-vs-voxel physics and a DDA block raycast;
  - multiplayer sending only edits per chunk, block changes only to players in range.

## Feel and look

- **Mining takes the same time everywhere.**
- **Flying: creative only.** Survival has no flying (no fly key, no fly button). In creative,
  press Space twice, or on touch screens tap **Fly** (a pill over Attack that then says **Land**; a
  double-tapped Jump works too). Space / Jump rises, Shift, V or the down arrow sinks, double-tap W
  flies fast, touching the ground lands. Players never found the double tap, so a creative world says
  how to fly a moment after it starts, until the player has flown once (remembered on the device:
  `minebuild-flown`).
- **Held tools.** They reach forward out of the fist, turned about 80 degrees so their side and depth
  show. Shields and bows face forward, and on narrow phone screens tools turn back towards the camera
  a little.
- **Colours.**
  - Fresher grass and leaf greens (dry lands are sunny green, not mustard).
  - A deeper day sky and a faintly warm sun.
  - A gentle colour grade in the terrain shader: about 18 % more saturation, a soft contrast curve,
    warmth in bright light. It costs a few multiplies per pixel and adds no extra pass, so phones
    pay nothing for it.
- **3D mushrooms.** The toadstool and the button mushroom are small models (a stem and a two-step
  cap), not crossed pictures: the sides take the sprite's pixels, the cap tops their own tiles
  (`toadstool_cap`, `button_mushroom_cap`). `emitMushroom` in `client/src/voxel/mesher.ts`; 8-9 quads
  each, and they are rare. Their icons and potted versions stay flat.
- **3D flowers (Medium and High graphics).** The eight flowers are small models too: a stem, leaves
  and a head shaped per kind (cupped rose, round marigold and daisy, bell, spikes for lavender and
  foxglove), coloured from a shared `flower_parts` swatch tile. Only chunks within 3 of the player
  (`FLOWER_NEAR` in `client/src/voxel/worker.ts`) mesh them in 3D; farther ones keep the crossed
  picture, so a flower meadow on High costs about +12k triangles (283k of the 300k budget). Low
  keeps flat flowers (`flowers3d` in `client/src/bloxity/quality.ts`).
- **The bottom HUD.** Ten pixel-art hearts on the left and ten drumsticks on the right, a segmented
  green experience bar under them (the level above its middle), then the hotbar: nine joined slots
  with grey borders and a thick white frame round the chosen one. The hearts are drawn once in code
  (9 x 8 pixels: full, half, empty and golden for Absorption) and used as CSS images.

- **Sunsets and sunrises** (`client/src/sky/index.ts`). The sky is a dome with a gradient (deep blue
  overhead, paler at the horizon) instead of one flat colour. When the sun is low, its side of the sky
  glows orange round the sun and peach to pink along the horizon, the top turns violet blue, clouds
  are lit pink and orange, the sun itself goes orange and the land gets warm light; the glow fades
  out a while after the sun has gone. The fog takes the horizon's colour. Before, the flat sky colour
  was mixed towards orange while it darkened, which came out a muddy grey brown. Cost: one draw call,
  about 550 triangles, a few multiplies per pixel, and only for pixels where the sky shows (the dome
  sits on the far plane and is drawn after the land, like a skybox). Under water, in lava, in the
  Cinderlands, the Drift and Darkness the flat colour stays.
- **Smooth motion.** Things that used to jump now move over a few frames:
  - **Walking.** The player, the camera, mobs and other players move by each frame's own timestamp
    (requestAnimationFrame's), not by the clock when the frame's code happens to run (that started a
    varying few ms into each frame, more on a slow computer): walking a straight line, the distance
    per shown frame was 10.5 % uneven at full speed and 37 % with the processor slowed 4 times (a
    judder, worst on LOW computers); now 0.1 % and 0.0 %.
  - **The minimap** slides with the player every frame (the painted ground is a little larger than
    the view and moved by a CSS transform; the arrow turns the same way) instead of being redrawn 4
    times a second on LOW a whole block at a time; the ground is repainted only on stepping into
    another block. Map tiles of chunks arriving are built 1 ms a frame (up to 24 at once before).
  - **New creatures.** Their models (a sheep's 16 coats: 18 ms) are all built on entering a world if
    the title did not build them already, never when one first walks into view.
  - **Stairs and slabs.** Stepping up lifts the body half a block at once; the eye follows over about
    a tenth of a second (`stepOffset` in `client/src/control/index.ts`), so a staircase is one even
    climb. Biggest camera move in one frame on a half-step staircase: 0.15 blocks (was 0.5).
  - **Mobs turn** towards a new heading over a few frames instead of spinning round in one snapshot.
  - **Killed mobs** go red, tip over onto their side (0.4 s, like the classic games), then shrink
    into a small white puff at 0.8 s (no puff on LOW). A mob that leaves in any other way (out of
    range, a boomer blowing up, a cured or departing townsperson) still just goes.
  - **Dropped items and experience orbs** are drawn between their snapshots like mobs (falling: 100 %
    of frames move, was 1 in 6), and an item the player picks up flies into them (0.15 s) instead of
    vanishing (the pickup message and the item's removal can come in either order).
  - **Pens hold.** Fences, walls and closed gates are 1.5 blocks high for mobs too (players already
    collided with that): animals used to treat a fence as a one-block step and hop out (`tall` in
    `server/src/sim/mobs.ts`). Ten animals in a fenced pen for 60 s: all 10 still inside (was 2).
  - **Other players' head tilt** is eased like their position, and a newly chosen item rises into the
    hand quickly and settles gently instead of stopping dead.
- **Animals, closer to Java** (`server/src/sim/mobs.ts`, `session.ts`; checked one by one in a browser test):
  - **Sheep come in colours**: wild ones mostly white, about 5 % each light grey, grey and black, 3 %
    brown, a rare pink one. A dye on a sheep colours it (one dye used); shears give wool of its colour,
    a woolly sheep killed drops one of its colour and a shorn one none. A lamb's wool mixes its parents'
    as dyes mix (red + white = pink), else takes one parent's. The colour is saved (`wc`) and sent in the
    mob's `v`. Drawn from one 512 x 64 skin atlas (16 cells, 8 x 2): still one draw call for every sheep.
  - **Sheep graze**: now and then (a shorn one more often, a lamb most) a sheep stands with its head
    in the grass, the grass block turns to dirt (or a tuft goes) and its wool is back; a lamb grows a
    minute. Shorn sheep on grass for 30 s: 5 of 6 had their wool back.
    While it eats, the sheep bows its head to the ground and chews (2 s): a spare bit of `v` says
    "grazing", and the vertex shader turns the head and wool cap about the neck, eased in and out.
    Same draw call, nothing allocated per frame.
    Cows put their heads down to the grass too (now and then, 2.5-4.5 s), but only to look the part:
    the grass stays (6 cows for 40 s: 5 grazed, no block changed).
    Pigs root in the grass the same way (6 pigs for 40 s: 4 did, no block changed); a pig's head is low, so
    it hardly drops (each model sets its own `neckDrop`), and the snout stops just above the grass.
    Chickens peck: for 1.5-3 s quick dips to the grass and half way back up, each bird to its own beat
    (6 for 40 s: 5 pecked, no block changed); the head tucks back a little (`neckFwd`) to stay on the chest.
    Deer graze too, warily: never with a player within 8 blocks, and one who comes within 6 makes it look
    up and bolt. Its mouth is too close to the shoulder to reach the grass by turning alone, so neck, head,
    antlers and ears bow further (`headBow` 1.5) and the neck's foot slides down the chest (6 deer for 40 s:
    4 grazed, no block changed).
    Wolves eat meat, not grass: a wild wolf that kills a sheep or deer goes to the meat it dropped (if
    nobody takes it first; it gives up after 15 s), eats it head down for 3 s and is whole again; a tamed
    wolf fed meat eats from the hand (head down a moment; a sitting one stays sitting).
    Every farm animal fed by hand (pig, cow, sheep, chicken, deer, horse) eats it the same way: it stands
    head down for 1.3 s (a chicken pecks), then goes on (in love: to its partner); a hit stops it. A fed
    sheep eats the wheat, not the grass (the block stays, its wool doesn't grow back from it).
  - **Horses** (new, `type 33`): herds of 2-5 on plains and meadows in eight coats (chestnut, bay, black,
    white, dapple grey, palomino, dun with its dark stripe, pinto); they graze with the neck right down
    (`headBow` 1.5). Apples tame one (1 in 3; a tamed horse doesn't sit, it trusts its owner); wheat,
    sugar or a gilded apple feed and breed them (a foal takes a parent's coat, now and then its own).
    A **saddle** (new: 5 leather + an iron ingot, or found in camp chests) goes on a tamed horse; then its
    owner rides it: forward gallops the way you look (about 7 blocks a second), it steps up blocks, sneak
    gets off; a hurt ridden horse does not bolt; strangers can't ride it. Killed it drops leather and
    its saddle. Saved with coat and saddle (`wc`, `sd`). Drawn from one 256 x 128 coat atlas (4 x 2); a
    saddled horse is a second model: two draw calls at most for every horse. Its call is a whinny.
  - **Killing**: an animal that dies burning (Ember, fire) drops cooked meat; animals give 1-3
    experience (was 2); a hit lifts it off its feet a little; a full sword swing (not a critical one)
    sweeps, a point to each creature right beside the one hit (not tamed ones, townsfolk, carts).
  - **Falls hurt**: a point per block after the third (a cow dropped 10 blocks: 10 -> 3); chickens
    flutter and jelly cubes bounce unhurt. Knocked off a cliff by a player, the experience is theirs.
  - **Panic**: a hurt animal with nothing to run from (fire, a fall, a wolf) dashes this way and that.
  - **Wild wolves hunt** sheep and deer close by now and then (never a kept one) and the prey drops
    what it drops.
  - **Eggs can be thrown** (and launched): one in eight hatches a chick, one in 32 of those four.
  - **Idle animals watch** a player close by for a few seconds.

## Art and sound

All art and sound is original and made in code when the game starts. The game ships no image,
sound or music files (the font is the only downloaded asset).

- **Block textures:** 16 x 16 pixel art painted per texture (`client/src/voxel/textures.ts`;
  ores, storage blocks, chests and white wool in `atlasPaint.ts`) into one 512 x 512 atlas. Grass,
  leaves and short grass are grey and tinted per biome, as before.
- **Item icons:** shapes with pixel-art shading (`client/src/items/icons.ts`). Block items are
  rendered from the atlas.
- **Mob skins:** painted into each mob's box UV layout (`client/src/mobs/skins.ts`). The
  exploding mob is a mossy stone figure with glowing seams.
- **Block sounds** (breaking, placing, digging: `client/src/audio/crunch.ts`, recipes in
  `client/src/audio/sfx.ts`): per kind of material (11: grass, dirt, sand, gravel, snow, stone,
  metal, wood, wool, leaves, glass; `underfoot.ts` tells gravel, snow, wool and metal apart from the
  7 block sound groups), 4 variants each. Each sound is thousands of tiny random impacts (grains
  of soil, blades of grass, fibres of wood, chips of stone) ringing through a few resonances of the
  material that wander at every impact, the way crumbling soil, gravel or splintering wood really
  sound. Hard materials crack at the first contact; a block's weight is low filtered noise, never a
  low sine. The old sounds were built on decaying 70 - 90 Hz sines struck 3 - 5 times, which is
  how a drum is synthesized: players heard drums (58 - 90 % of the energy under 150 Hz in dirt,
  grass and stone; now 0 - 3 %). Glass shards, stone chips and splinters ring as they fly; metal
  clanks; the crumbling after the hit comes at random, so no two variants share a rhythm.
  Placing is one contact of the same material; digging plays it quieter and 150 cents lower,
  every 0.25 s. Loudness (A-weighted, the loudest 50 ms): about -22 dB, the soft materials quieter.
  Made at 32 kHz in the synth worker, placing first and breaking last (the placing sound stands in
  meanwhile): 88 sounds, 3.2 MB, 1 - 2 ms each. Each play is its own short-lived source (at most
  8 block sounds at once; none while the audio is suspended). Footsteps are made the same way, as
  one soft contact (see Sound and feel).
- **Funny sounds** (2026-12-17, `client/src/audio/effects.ts`, made in the synth worker with the other
  effects): a cartoon spring on each jump (`boing`, soft: heard often), a slide whistle up when flight
  starts and down when it ends (`whee`, `whoop`), a bonk on landing from more than 4 blocks (`bonk`),
  and a bubbly double bloop when someone comes into the room (`bloop`).
- **Music:** generative ambient (`client/src/audio/music.ts`): pad chords, a soft bass and a
  sparse plucked melody in a random key, through a small comb reverb. Pieces of 1.5 - 2.5
  minutes alternate with quiet gaps. Notes are scheduled by a 300 ms timer (never per frame),
  and music plays while the game holds pointer lock. Audio stays off on phones, as before.
- **Title screen:** a still photo of the world's most beautiful spot behind the menu: a village
  on terraced flower meadows under a snowy peak, on a warm morning (`client/src/ui/titlebg/`,
  `title-1920.webp` 248 KB, and `title-1280.webp` 135 KB for phones, LOW and small screens). It
  is the game's own render (HIGH) of `TITLE_VIEW` (fixed seed and spot, `client/src/ui/titleworld/`).
  Nothing moves and nothing is drawn behind it: on the title the game renders no 3D scene and
  generates no terrain. Until the photo has decoded, a hill town painted in code at 480 x 270
  shows (about 25-60 ms once), and the photo fades in over it. The player's name badge sits in
  the top-right corner. On a phone in landscape (a screen under 500 px high) the title packs in:
  a smaller logo and slimmer buttons, centred, so every button shows down to 568 x 260 (and the
  page scrolls rather than cut anything off). Favicon: `client/src/static/favicon.svg`.
  - Dev tool: `?titleworld=1` (development only, not in the production bundle) puts the live
    world back behind the menu, to re-take the photo (`node title-capture.mjs`-style screenshot of
    the canvas with `sweep: 0`).
- **Font:** [Pixelify Sans](https://github.com/eifetx/Pixelify-Sans) from
  `@fontsource/pixelify-sans` (SIL Open Font License 1.1). Only the Latin subset loads (~8 KB).

The earlier Minecraft textures, sounds, music, fonts and menu image were removed; they remain
in the git history.

## Mod-style features

Java mods cannot run in a browser, so the most popular mod ideas are built into the game.
They work the same in single player and multiplayer (where the server checks everything).
Like the rest of the game's art, their textures and icons are original pixel art drawn in code.

- **Extra ores.** Copper ore (y 8-70, a little less common than iron; needs a stone pickaxe)
  drops raw copper, which smelts into copper ingots. Ruby ore (y 2-22, a little more common
  than diamond; needs an iron pickaxe) drops rubies. Both make full tool sets and storage
  blocks. Copper tools mine like stone ones but faster and last longer (190 uses); ruby tools
  mine everything, sit between iron and diamond (900 uses). Existing saved worlds keep every
  hill, tree and ore they had: the new ores only appear in stone that was never touched.
- **Backpacks.** Cows drop leather (0-2). Seven leather around a copper ingot make a backpack:
  right-click (tap on phones) while holding it to open its 27 slots. Shift-click moves items
  between it and the inventory. Its contents travel with the item and are saved with it. A
  backpack never goes inside a backpack or a furnace, and if one is dropped (death, full
  inventory) its contents fall out next to it, so nothing is ever lost.
- **Minimap.** Top right: a north-up map of the area around you (one pixel per block, the real
  block colours, shading for hills, deeper water darker), your direction, other players (blue),
  mobs (red hostile, white passive), waypoints, and your coordinates. `N` hides it. It hides
  while a menu is open (pause, Options); on phones in landscape it takes the top right corner
  (smaller, clear of the Use and Attack buttons) with the chat / map / inventory / menu buttons in a
  row to its left. Menus and lists scroll with a
  finger on phones (the game view itself never scrolls).
- **World map.** `M` (or the map button on phones): every chunk you explored this session,
  drag to move, wheel or +/- to zoom, players and waypoints with names.
- **Creative: everyone on the map.** In a creative world the server sends every player's name and
  place every 2 s (`map_players`; not the invisible, nothing when you are alone), so the world map
  shows all of them, also those far outside your view, and the minimap shows them at its edge on
  their side. Survival keeps far players hidden.
- **Waypoints.** `B` marks the spot you stand on, or name one in the world map (Add here). They
  float in the world with their distance, show on both maps, and can be hidden, recoloured or
  deleted from the world map. Dying adds a `Death` waypoint where you fell. Up to 32 per world,
  saved with single player saves and, in multiplayer, with your Boxity account per world.

## Jobs, daily rewards, achievements, Star Fall (2026-12-07)

Four things that give a reason to come back, all original content, single player and multiplayer alike.

- **Jobs from townsfolk** (`server/src/sim/jobs.ts`, `GameSession.jobOp`). A working townsperson's
  trade screen opens with an errand card: *bring* goods of their trade (16 wheat, 6 iron ingots, 8
  leather...) or *slay* some monsters (not offered in Peaceful). The offer is settled by the profession
  and the townsperson and turns over every three days. One job per player at a time; it is handed in to
  any townsperson of that profession for jade (3 - 5) and some experience for them (`job_done` spell).
  The tracker sits top left while playing (`.job-hud`, green when ready). Saved with the player
  (`PlayerRecord.job`, `WorldSave.job`); a slaying job counts kills through the sim's `onKill`.
  Messages: `job { seq, mobId, op: take | turn_in | drop }` answered with the `trades` view; `job`
  from the server when it changes.
- **Daily reward** (`server/src/sim/daily.ts`, `client/src/daily`, `client/src/ui/daily`). The first
  time a player stands in a world each UTC day, a card offers that day's gift of a seven-day streak
  (6 bread, 16 torches, 2 jade, 24 arrows, 4 iron, 5 jade, a diamond + 8 jade), the days taken ticked,
  today's lit. A missed day starts the week again. Accounts in multiplayer: the record lives in the
  store (`loadDaily` / `saveDaily`: `accounts/<key>.json` or `mc_accounts`), the claim is the server's
  (`daily_claim`, answered with `daily`), and the device mirrors it; single player and guests use the
  device's record (`minebuild-daily:<scope>`). Day seven reaches the *Regular* achievement.
- **Achievements** (`client/src/achievements`, `client/src/ui/feats`). 29 milestones kept per account
  on the device (`minebuild-feats:<scope>`): items ever held (Inventory.seen), blocks placed / broken,
  distance walked, heights and far lands, mornings slept into, trades, jobs, kills and tamings (the
  sim's `feat` events), a fallen star, the streak. A gold banner with the `achieve` chime; the list
  (progress bars for counters) from the title's **Achievements** button. Creative counts only the
  exploring ones (everything else there is free).
- **Star Fall** (`GameSession.tickStar`). Around midnight (not in One Block) a star falls 40 - 90
  blocks from a random player onto open ground: a bright streak across the sky (`MobRenderer.star`),
  a toast with the compass way and distance (multiplayer: a chat line with the place), then a Star
  Beacon shard whose beam shows from afar. The first player within 4.5 blocks takes 6 jade, a diamond
  and 4 glimmer dust (`star_claim` burst, the *Star Catcher* achievement); an unclaimed shard is gone
  by day. One star a night.
- Also this pass: the **breaking sound** of each material is its own now (remade on 2026-12-08:
  see Block sounds, no more low thump) and **footsteps** are smooth (one soft contact: no gallop,
  hiss or thump);
  rain, drops and thunder are about 5 dB quieter; the title's **playing now** badge asks every 10 s.

## Multiplayer

- **1 world = 1 room.** Every multiplayer world has a permanent id (`W01`, `W02`, ...) and at
  most one live room. Joining a world (`joinOrCreate('world', { worldId })`) lands in its live
  room, or loads the saved world and opens one; a new world is a `create` and gets the next id.
  Up to 25 players online per world (`WORLD_MAX_ONLINE`). A new player starts on the ground at a
  spot at least 64 blocks from everyone else (survival and creative alike), never on someone. The server picks the seed and runs
  the same world generator, so every client and the server see the same terrain. Players are
  only ever placed by the matchmaker (`joinOrCreate` with the world id); the game never moves
  anyone between rooms itself.
- **Quick Join** (the title's big first button, under the mode cards; green, blue in Creative, gold in
  One Block) is one tap into online play: it asks `/api/quickplay` for the busiest active world of the
  chosen mode with a free public seat and no queue, and joins it (a new world when every one is
  full, as Quick Play does). The button itself says what is happening ("Finding a world...",
  "Joining Oak Town...", then "World Full" or "Server Offline" for a moment on a failure); nothing
  else opens. Without internet it opens My World instead (One Block, online only, says "No internet").
  `UI.quickJoinFromTitle`.
- **Multiplayer menu.** **Multiplayer** (the plain button under Quick Join) opens it, always on the
  **Browse Worlds** tab (the first one):
  - **Continue**: the world you played last, with its online count (`?world=W02` picks one in
    development). **Quick Play** (next to it; the only button for a new player) joins the most
    populated active world that still has a public seat and no queue, and only makes a new world
    when every active world is full.
  - **My Worlds**: every world you have played, pinned ones first (with a star), then by last
    played. Each row shows the name, the world id small under it (so friends can find the same
    world), the online count, a **member** tag, and when you last played (or visited), with
    **Play**, **Rename** and **Pin**. A guest (no Bloxity account) gets the worlds this device
    played instead (the last 20, kept in the browser, with a private server's invite code so they
    can get back in), each with **Play** and **Remove**.
    Rename is private: only you see your name for a world ("TT"); everyone else still sees
    the public name. A world is shown as your name, else its public name, else its id.
  - **Browse Worlds**: worlds played in the last 14 days, most online first (full ones say so).
  - **Create World**: a new world with a public name; you join it at once.
  - **Join by Code**: a world id (`W05`) or an invite code (`W05-7KQ`). Only the creator sees
    their world's invite code (in My Worlds, click it to copy). A wrong code is refused.
  - **Join Friend**: friends playing the game (Boxity friend list and presence) and the world
    each one is in; **Join** goes to that world.
- **World chat** (`client/src/ui/chat/`, server `server/src/sim/chat.ts`): everyone in the same
  multiplayer world can talk. **T** (or **/**) opens the chat box in game (the key can be rebound:
  Key Binds > Chat), Enter sends, Esc closes; on touch screens the speech-bubble button at the top
  opens it. New lines show bottom left for 10 seconds (6 at most), opened the last 50 show, and
  each message also floats over the sender's head as a Boxity chat bubble.
  - The server cleans every message (invisible formatting removed, line breaks made spaces, at most
    120 characters) and passes it to the room with the sender's name. Nothing is stored.
  - Rate limit per player: a burst of 4, then one more every 1.5 seconds; past it the sender alone
    gets "You are sending messages too fast".
  - Options > Chat Settings > Chat hides the box (and other players' lines); text only ever goes
    in as text, never as HTML.
- **Private Server** (title screen button, `client/src/ui/privateserver/`): play with friends only.
  - **Join a Server**: type the server address a friend gave you (`W12-7KQ`: the world id and its
    invite code). Members may type just the id.
  - **Host a Private World**: **Create New World** saves a new survival world at once
    (`POST /api/worlds/reserve`: the world record with `private: true` and its invite code) and shows
    its address straight away, before anyone plays; **Copy Code & Start Server** copies it and joins.
    It is never in Browse or Quick Play. Only its creator, its members (anyone who joined with the
    address once, signed in) and people with the address get in; anyone else is told "That server is
    private". Guests can host and join too (a guest needs the address each time). New servers are
    rate limited (3 a minute per player or address, 120 a minute for the whole server).
  - In game the creator sees its address in a banner (Copy, 20 s) and in the pause menu.
    Signed-in players see their private servers under **Your Private Servers** (address, Copy,
    Play). Only the creator is ever sent the address.
  - New worlds never take the default world's id (`W01`), so a private server can never lock
    plain Multiplayer out.
  - Your names and pins are saved on the server with your account, so they follow you to every
    device. Players who are not signed in have no list; Continue still takes them to the last
    world played on that device. Bloxity's own friend invites (`?roomId=`) still join directly.
- **Seats.** 25 players online per world (`WORLD_MAX_ONLINE`); capacity counts online players
  only. 5 of the seats (`WORLD_RESERVED_SEATS`) are kept for the world's **members**: players
  with 2 hours in that world (`WORLD_MEMBER_HOURS`), players who joined with the creator's invite
  code, and the creator. The other 20 are open to anyone. A world whose public seats are taken
  shows "members only".
- **Queue.** A returning player always goes to the world they chose; they are never moved to
  another one. If it is full (a member takes a reserved seat when one is free), they wait in a
  queue: members first, then whoever came first. The queue shows their position and a wait
  estimate (from how often players left lately) with **Wait**, **Play Single Player
  Meanwhile**, **Visit Another World** and **Leave Queue**. While waiting in single player or in
  another world, a small badge keeps the place. When a seat frees up: "Your world has space!
  Join now?"; the seat is held for 30 s (`WORLD_QUEUE_OFFER_SECONDS`) and **Join Now** (or J)
  saves and leaves what they are playing and joins. Nobody can take a held seat or jump the
  queue. A missed offer gives the seat to the next player. Players who are not signed in cannot
  queue (they are asked to sign in).
- **Visits** (joining another world while queued) do not change the world played last, Continue
  or pins; My Worlds shows "visited".
- **AFK.** No input for 10 minutes (`WORLD_AFK_SECONDS`): the player is warned a minute before,
  then leaves the world to free the seat, and the menu says why (no automatic rejoin).
- **A reconnect keeps the land.** Joining the same world again (after a dropped connection, a
  server update, or a sign-in as another account) no longer wipes the terrain (that left the
  player floating in an empty sky for seconds, often noticed at a day / night change). With the
  same seed and generation, `VoxelTerrain.resync` asks the server for the edits of every chunk
  in view again and fixes only the blocks that differ (`applyResync`; a chunk that lost an edit
  is remade). A renewed sign-in token of the same account does not rejoin at all
  (`Network.onUserChanged`). Measured: during a rejoin the drawn regions stayed at 38 of 38 every
  frame; the edit the player had missed came back and the block only they had went.
- **Inactive worlds.** No players for 14 days (`WORLD_INACTIVE_DAYS`): not in Browse or Quick
  Play, data kept, only members can join; it is active again as soon as a member plays.
- **World busy on another server.** With several pods, a world can be open on a pod the
  matchmaker did not pick. The client then tries again after 1, 2 and 4 s; if the world is
  still busy it shows "Your world is busy on another server, retrying..." with a countdown,
  tries again every 10 s on its own, and has Retry and Cancel buttons. See
  [docs/bloxity-routing.md](docs/bloxity-routing.md) for the question to Bloxity about routing
  by world id across pods.
- **Nearby only.** Each player receives only what is near them: other players within 128
  blocks, mobs 64, items 48, furnaces 24 (Colyseus `StateView`, refreshed twice a second), block
  changes and explosions within 192 blocks (chunks farther away bring their changes when they
  load). Everyone sees how many players are online.
- The server owns every player's inventory. Mining, placing, inventory clicks, crafting,
  furnaces, eating and attacks are checked against it (block, reach, support, items held).
  The browser predicts each action so it feels instant, and the server's answer corrects it:
  refused edits are rolled back, and items that were never earned cannot be placed or crafted.
  Furnaces, mobs, items and the time of day are server state shared by everyone.
- Block edits stream per chunk. A joining player downloads only the edits of the chunks in
  view, so joining an old world costs the same as joining a new one (a 200 000-edit world:
  about 200 kB at render distance 5). Live edits arrive as small messages.
- **Smooth movement of others** (`client/src/network/interp.ts`). Player positions are sent 10
  times per second, on a steady 100 ms beat (the position exactly at the beat, worked out from the
  two frames around it, so frame timing does not add jitter). Other clients draw each player and
  mob about 145 ms in the past, moving evenly between the two snapshots around that moment, instead
  of chasing the newest one. A player walking a steady 4.3 blocks/s used to be drawn surging
  between about 2 and 7.5 blocks/s (40 % wobble from frame to frame, legs pulsing with it); now
  the wobble is under 4 % (legs under 2 %). Walking mobs went from 2.4 % to 1.1 % speed change
  between frames. Arrival jitter is filtered (snapshots are timed on the sender's beat), a pause
  is held instead of glided over, and a jump of more than 8 blocks (teleport, respawn) is drawn
  at once. Fixed-size typed arrays: nothing is allocated per frame.
- **Crash protection** (`server/src/rooms/WorldRoom.ts`, `server/src/index.ts`). A world room
  catches errors in its timers, simulation steps and leave handling (`onUncaughtException`, logged
  at most 20 times a minute) so one bad step cannot take the server down; message handlers
  check their input; a failed promise is logged instead of stopping the process. Colyseus kicks a
  client that sends malformed data or more than 60 messages a second. Stress test (4 worlds, 88
  real players moving and mining, 12 clients sending 16 000 junk messages and 857 broken frames
  and rejoining 224 times, plus one flooder): the server stayed up, no real player was
  disconnected, tick 0.54 ms average, event loop worst 40 ms; joins 17 ms (95 %: 32 ms).
- Measured locally with 25 bot players spreading out over 270 blocks on a 200 000-edit world,
  each asking for its whole view every 2 s: server tick 0.75 ms on average (worst 14 ms) of a
  100 ms budget, mining round trip 5 ms (95th percentile 11 ms).

## Load test

```bash
npm run build      # once: the test runs server/build
npm run loadtest   # 25 bots in one world, then the client's fps as the 25th player
npm --prefix client run loadtest -- --bots 25 --seconds 60 --fps-seconds 20 --no-browser --profile --out report.json
```

`client/scripts/loadtest.mjs` runs everything on this machine and removes it afterwards: the
game server from `server/build` on a free port (saving into a temp folder), a stand-in for
Boxity's token check (bots get accounts, so the creator's invite code makes five of them
members and the world fills all 25 seats), 25 bots (builders mining near the spawn, players
standing around, explorers walking out and asking for chunks like a real client), and, with
Chrome or Edge installed, the Vite dev server and headless Chrome joining as the 25th player:
desktop (HIGH, 2x pixels) and phone (LOW, CPU 4x slower). It prints pass / fail lines against
the performance budgets, saves a JSON report, and exits with 1 when a line fails. `--profile`
also saves a CPU profile per browser run (open it in Chrome DevTools).

The server only answers `GET /api/stats` (CPU, memory, event loop delay, tick times) when
`STATS_KEY` is set, and only to requests sending it in `x-stats-key`; the load test sets it.

Last run (Ryzen 7 250, Radeon 780M integrated GPU): server tick 0.42 ms average (worst 10 ms)
of 100 ms, CPU 6 % of one core (peak 11 %), 114 MB; mining round trip 2.3 ms (95th percentile
6.7 ms); 2.4 kB/s download per player. Desktop HIGH about 144 fps (95 % of frames above 140),
76 draw calls, 199k triangles; phone LOW with a 4x slower CPU 132 fps (95 % of frames above 71),
14 draw calls, 79k triangles. Headless Chrome is not held to 60 Hz, so fps shows the headroom.
On LOW, other players are simple figures: two fully dressed avatars took half of every frame on
the slowed phone. Every preset also keeps under its triangle budget (LOW 100k on screen, MEDIUM and HIGH 300k):
when a view stays above 90 % of it for a second (hilly worlds, lots of building), or any frame
goes past it (turning towards a busy view), the render
distance pulls in by half a chunk (the fog follows), again each second while it is still above,
down to 2 chunks. It steps back out by half a chunk when the view, scaled to the wider distance,
would stay under 80 % for 4 seconds, never past where it started. Choosing another preset or
distance hands control back to the player (`client/src/main.ts`, `guardTriangles`). Each preset also caps how many terrain regions are
re-merged per frame (`regionRebuilds`: LOW 1, MEDIUM 3, HIGH 8). With 25 players building
nearby, the merges otherwise came in bursts that made long frames on the slowed phone.

**Circuits and fast changes** (`client/src/voxel/index.ts`, `client/src/voxel/worker.ts`). A
switched wire field (400 wires and lamps, switched twice a second) went from 45-47 fps (95 %: 26-30)
to 53-60 fps (95 %: 34-43) on the slowed phone (three runs; the same field standing still: 59-60,
95 %: 48-50). JS terrain work in its long frames went from 9-21 ms
to 0-8 ms. It does four things:

- **Patched in place.** A chunk whose mesh keeps its shape (a wire's colour, a lamp's tile, the
  light) has only its vertices written into the region's buffers and only that range uploaded:
  no merge of the other chunks, no new GPU buffers. The mesh worker fingerprints each mesh's
  shape (`shapeOf` in `voxel/mesher.ts`), so the check is one comparison.
- **Room to grow.** A region whose own chunks change (not one still filling up as chunks load)
  is merged again with about 25 % spare room per chunk slot and index list. A chunk whose shape
  changed (a lamp's light splitting merged faces, a block placed) usually still fits its slot:
  its vertices and the index lists are rewritten in place. A merge only happens when it does not.
  A range still waiting for its upload is widened to take the next patch in, never replaced
  (`markRange`): a region gets several patches before its next upload whenever it is not drawn
  (behind the player, under rock: three uploads only what it draws) or a backlog is applied in one
  frame. Replaced, the earlier patches never reached the GPU and their new index lists drew old
  vertices: holes, and blocks beside a broken one showing its picture (2026-12-08; the first try read
  `needsUpdate`, which three 0.137 only has as a setter). The scratchpad test reads every region's
  buffers back from the GPU and compares them with the browser's copy.
- **One remesh per burst.** A chunk remeshed less than 150 ms ago waits for the rest of the burst
  (`REMESH_GAP_MS`; circuits step every 0.1 s). A region updated less than 200 ms ago does the
  same (`REGION_GAP_MS`). The first change of a burst (a block placed) still shows at once.
- **Spread out.** A patch counts as a quarter of a merge against `regionRebuilds` (a full one
  with new index lists), and past the first update a frame stops after 2 ms (`REGION_FRAME_MS`).
- **The player's own edits first.** A block the player places, breaks, fills or uses
  (`GameWorld.own`; in multiplayer also the server's answer for the cell just used, a door's other
  half too) is sent as urgent: its chunks skip `REMESH_GAP_MS`, mesh before anything else, their
  region skips `REGION_GAP_MS` and goes out at once, and the game thread applies it the same frame,
  past the per-frame caps. Building or mining 8 blocks a second on the slowed phone showed each block
  after 22-35 ms (worst 28-36) instead of 90-109 ms (worst about 200); in multiplayer a placed block
  shows in about 20 ms on desktop and 33 ms on the slowed phone.

`regionUpdates` (dev) counts patches, merges and chunk meshes. While a field was switched 12
times, 100 updates were patches and 14 were merges.

**Screens without a page restyle** (`client/src/ui/index.ts`, `client/src/style.css`). The touch
buttons change while an inventory, chest or machine screen is open (only the red close button).
That was a `body:has(.inv-screen:not(.hidden))` rule, and Chrome restyled the whole page on every
open and close (171 elements). A MutationObserver on the screens now sets `.inv-open` on
`.touch-ui` itself: 67 elements restyled on open (the screen itself), 4 on close. On the slowed
phone an inventory open went from 52-86 ms to 39-45 ms. New rules that react to a screen opening
should use a class like this, not `body:has(...)`.

**One side, one pass** (`client/src/voxel/material.ts`, `client/src/sky/index.ts`). three.js draws
a transparent double-sided mesh twice a frame (backs, then fronts) and marks its material changed
each time, so every draw re-checks the shader program. Water did that: 11 water meshes, 22 draws
and 420 material changes a second. Water now draws its fronts, and its backs only while the eye is
under water (`setWaterView`, switched when the eye goes in or out). Clouds draw their undersides
from below the layer and their tops from above. Avatar accessories cut their holes with alpha
test and are no longer "transparent". No material changes per frame now (LOW and HIGH). On the
slowed phone, open land's frame work went from 2.3 s to 1.4 s of every 5.4 s profiled (rendering
1.6 s to 1.0 s); after it, open land ran at 60 fps (95 %: 51) and the switched wire field at 60
(95 %: 48).
Waypoint labels keep the screen size from resize events and move a label only when it moved a
whole pixel: reading the window size each frame after moving labels made the page lay itself out
again every frame.

The load-test world's seed is random, so frame times vary from run to run with the terrain. Machine
load matters too: Windows SmartScreen often keeps the CPU above 90 %, and the slowed phone run
feels it most.

Smooth-movement check (December 2026, Vite dev server, so held to 60 Hz): three runs each of the code
before and after the snapshot interpolation, taken in turns. Phone LOW before: 59.1, 59.9, 54.3 fps
(95 % of frames: 59.5, 59.5, 30); after: 59.0, 59.3, 58.4 (95 %: 59.5 in all three). Desktop HIGH
60 fps in all six. Server in the "after" runs: tick 0.43-0.86 ms average, CPU 5-14 %, 98-141 MB, no
disconnects. Two earlier single runs of the new code had a bad phone run (37 and 54 fps) and so had
one "before" run: the slowed phone run depends on the random seed and what else the machine is doing.

## Saved worlds and players

- Worlds survive server restarts and crashes: seed, every edited block, chests, furnaces and
  the time of day.
- Storage: MongoDB when `MONGODB_URI` is set (optional `MONGODB_DB` picks the database),
  otherwise files under `server/data/` (or `DATA_DIR`) for local development. MongoDB
  collections: `mc_worlds` (seed, time, furnaces, lease), `mc_chunks` (one small document per
  edited chunk, 3 bytes per edit), `mc_chests` (one document per chest) and `mc_players`.
- One live room per world, on any server: a lease (60 s, renewed every 15 s) makes sure only
  one room or pod ever runs and writes a world; a second room for it is refused ("world ... is
  open on another server"). A server restarted on the same machine takes its world back at
  once; any other server can take it once the lease runs out. Worlds saved before permanent
  ids (`world-1`) become `W01` ... when the file store starts.
- Menu data comes from the server over HTTP (`/api/worlds/browse`, `/api/worlds/info`,
  `/api/me/worlds`, `/api/me/world`, `/api/rooms/worlds`), read from the same store by any server:
  rooms write their online count into it while they hold the world's lease, so counts are right
  across servers and drop to 0 when a room is gone. The calls that touch a player's own data
  need their Boxity token (checked with Boxity, remembered for a minute) and are rate limited.
- The world is permanent, the room is temporary: changes are saved every 60 s
  (`WORLD_SAVE_SECONDS`; only the chunks and chests that changed) and whenever a player
  leaves; when the last player leaves the room saves and closes 30 s later
  (`WORLD_EMPTY_CLOSE_SECONDS`, so a quick rejoin skips loading). Each world keeps its public
  name, creator, creation and last-active time.
- Player progress (inventory, health, hunger, position, playtime, last played, and the player's
  private name and pin for the world) is saved per world for each verified Boxity account (`legion_<accountId>`, from the token the server checks with
  Boxity). Players without a token play normally but are not saved. Progress made as a
  Boxity guest moves to the account once, when that guest signs up.
- Limits: 2 000 000 edited blocks per world (about 70 MB of server memory, 6 MB stored);
  after that, new edits are refused. Each player can ask for 300 chunks per second (bursts
  of 1200, about four full views), so one client cannot flood the server.

## Fast loading

The first frame on a phone with a 4x slower CPU on slow 4G went from 10.8 s to about 8 s, and
the page was ready (DOMContentLoaded) in about 6 s instead of 28 s. What does it:

- **Nothing that is not needed at boot is made at boot.**
  - Item icons are drawn the first time they show, block icons from the atlas
    (`client/src/items/`, `setBlockIconPainter`).
  - Mob models are built the first time a mob is seen (`client/src/mobs/index.ts`).
  - Both are warmed in idle time 3 s after the first frame, and only while the player is in a
    menu or the browser has 10 ms to spare.
- **Multiplayer code loads on demand:** Colyseus is its own chunk (`multiplayer`, 72 KB gzip),
  fetched when a multiplayer screen first needs it and preloaded in idle time.
- **Sounds are made in a worker** (`client/src/audio/synth.worker.ts`): block sounds and effects
  are sample math, sent back as transferred buffers. On a slow phone one effect took longer than
  a frame.
- **Boot yields between steps** so the boot screen keeps painting. The title shows a photo, not
  a live world. The build targets ES2022 (no down-levelling).
- `performance.mark('mb:*')` marks the boot timeline (main, engine, ui, frame, enter, playable).
- **Second pass: the menu sooner.** On a phone with a 4x slower CPU on slow 4G, the menu now shows
  at about 5.2 s, down from 7.4 s; on normal 4G (9 Mbps) at about 4.4 s. Nothing the menu does not
  show is made before it:
  - **Block textures** are painted after the menu shows, in 6 ms slices (`paintAtlasIdle` in
    `client/src/voxel/atlas.ts`; about 3 s later on that phone). Whatever needs the pixels first paints
    the rest at once: entering a world, the held block, particles. An icon paints only its own tiles
    (the title's mode cards show two). The pixels are the same either way (checked by hash).
  - **The sound system** starts 1 s after the menu shows, or at the first tap or key if that comes
    first (`Audio.start`). Making the browser's audio engine took about 0.4 s on that phone, and it is
    silent until a tap anyway. Volumes set before it exists are kept for it.
  - **The painted title picture** is painted 1.2 s after the first frame, and only if the photo is
    still not in (it painted a quarter second for a photo that arrived a moment later).
  - **The HUD fit** (`client/src/ui/layout.ts`) reads the window size only when it changes. Reading it
    right after the menus were built made the browser lay out the whole page there (0.17 s on that
    phone). It also restyles the page only when a value really changed.
  - `mb:atlas` marks when the last texture is painted.
  - **The platform SDK** (`legion-sdk.min.js`, 44 KB brotli, `no-cache`) loads beside the game's
    code (`async`), not before it: measured locally on that phone it took 2 s and held the game's
    script back all that time. The engine, the renderer and the terrain worker start meanwhile;
    `main.ts` awaits `window.__sdkLoad` (settled by the tag's onload / onerror, 15 s at most) only
    before `boxity.init()`, so nothing of the SDK is used before it is in. Menu on normal 4G: 3.3 to
    3.8 s (was 4.0); with the SDK blocked, 2.7 s.
- **Third pass: into the world in 0.4 s** (was 2 s on that phone). Entering a world put the player
  down last, after building every creature model and compiling the shaders in one 1.7 s task; the
  terrain worker could not even deliver its chunks until that task ended. Now `UI.enterWorld` places
  the player and asks the worker for the land first, compiles the shaders (usually done already: the
  title compiles them 2.5 s after it shows, in `ui.warmShaders`, once), and builds the creature
  models in 24 ms slices between the arriving chunks (`MobRenderer.buildAllSoon`; a creature seen
  before its turn gets its model then). Tap to `mb:playable`: 0.4 s; first visit to standing in a new
  Survival world on normal 4G: 5.1 s (was 6.8), on slow 4G 6.4 s (was 8.6).
- **The entering screen: no more standing in an empty sky.** Choosing a world (create, play, join,
  Quick Join) puts up a screen at the tap (`ui/enterScreen.ts`): the boot screen's evening sky and
  turning block, the world's name, a green bar with a step ("Shaping the land", "Building around
  you", "Ready!") and a tip. It shows before the heavy part of starting the world (`nextPaint`), so
  it is on screen 7 ms after the tap instead of 0.8 s. It goes once the land round the player (out
  to 3 chunks, or the view distance) is drawn: made, meshed and in its region's meshes
  (`VoxelTerrain.landAround`; empty chunks such as One Block's void count as drawn), the player is
  on their block, and 2 frames have been drawn. Meanwhile the player waits (`Control.held`) and the
  terrain is in a hurry (`VoxelTerrain.loading`): up to 16 region uploads and 12 ms a frame, and
  no 200 ms pause between a region's rebuilds. Always (not only then), the worker meshes the
  nearest chunk as soon as its neighbours are made, instead of first making every missing chunk
  in view (the land round the player is drawn sooner). A long jump (over 16 blocks: a far respawn, an
  Ember Gate) brings it up without a title only if the land within 1.5 chunks of the landing spot
  is not drawn. Limits: 15 s once the world is in, 30 s if it never comes. Marks: `mb:enter`,
  `mb:playable`, `mb:shown`. Measured (desktop, a new Survival world): tap to `mb:shown` 0.7 to
  1.2 s; One Block 0.74 s; playing a saved world again 0.32 s; a long jump 0.54 s; a phone with a
  4x slower CPU 2.1 s.
- **Fourth pass: Build a Fort straight into a room** (2026-12-16). There is no title page, so the way
  in is the load. On a phone with a 4x slower CPU on slow 4G (production build, live servers, cold
  cache), page start to standing in the lobby (`mb:playable`) went from 8.3 to 9.6 s down to 6.5 to
  7.7 s:
  - **The join starts with the page** (`warmJoin` in `client/src/network/index.ts`, called at `mb:main`):
    Quick Play's pick (`quickPlaySoon`), the Colyseus chunk, the guest key and, once the SDK is in, the
    matchmaker's endpoint are asked for side by side. They used to come one after another once the
    boot was over (about 3 s). `client/index.html` opens the connections to the API and matchmaker
    servers while the code downloads (`preconnect`, the matchmaker twice: the SDK asks it without
    cookies, Colyseus with them).
  - **`hello` goes with the join's acknowledgement** (`Network.attach`): the server's `welcome` comes
    right after the first state, one round trip sooner (about 0.25 s).
  - **The block textures are painted by the terrain worker** on a first launch
    (`client/src/voxel/atlasPaint.ts`: the painters on a plain pixel buffer, no canvas). They were over a
    second of the page's time on that phone and, still unfinished when the room was in, a 0.4 s task
    while entering. A returning player's come from the cache as before; an icon, the held block and
    particles paint only their own tile. Checked: the worker's pixels and the page's are the same.
  - **Shaders compile in small tasks** from the first frame (`warmShadersSoon` in `client/src/main.ts`),
    not in one 1.1 s task in the middle of the join: up to 40 ms of programs a task under the entering
    screen, one program a task in play; entering a room later finishes the rest.
  - **The lobby's boards** paint one picture per task, each title sized with one text measure.
  - What is left is mostly the platform's servers: the SDK script (about 2.3 s to arrive), the
    endpoint (0.6 to 1.5 s), the matchmaker (about 1.1 s) and the relay's socket (about 0.8 s).
- **Fifth pass: walk in the lobby while the room is joined** (2026-12-16). The Build Ground lobby is the
  same land in every room, so the page makes it itself as it starts (`openLocalLobby` in
  `client/src/ui/index.ts`) and the player walks in it while the join above runs. On the same phone and
  4G, page start to walking (`mb:shown`) is 4.2 to 4.6 s; the room comes 2 to 3 s later.
  - Until the room is in (`world.local`): nothing is built, broken or used (`mayEdit`), the ground past
    the gate is a wall (`setLayoutWall(true, true)`), the sky is at midday, and the bar at the top says
    how the join goes. A failed join is tried again while the player walks (5, 10, 20, 30 s); a room
    gone or a wrong code shows the connect screen.
  - The room then takes the local lobby's place where the player stands, with no loading screen
    (`joinWorld`): the land stays, each chunk asks the server for its edits (`VoxelTerrain.goRemote`), a
    chunk with many is made again in place in the worker (`remake`, its old mesh shown until the new one
    is in), a few blocks go in as live edits, and the sky sweeps to the room's hour. A room that is not a
    Build Ground (an older server) is entered the old way.
  - Every Build Ground room has the same grass and leaf colours and rain (`GROUND_LOOK_SEED` in
    `server/src/sim/ground.ts`), so the local lobby looks the same as the room's.
  - The entering screen waits for the shaders (`enterScreen.waitFor`), so the first steps do not stutter.
    Build Ground builds no creature models (no creatures ever come there).
  - Tests: `client/scripts/perftest.mjs` waits for the room itself, not the local lobby.
  - (2026-12-17) Every way in walks the local lobby, not only the start: a room change, the connect
    screen's Try Again, and a dropped connection (back in the local lobby, the bar counting down to each
    try: "Connection lost: trying again in N s"). The land no longer stands frozen behind a screen. Only
    being sent away (idle too long, the same account in another tab) shows the connect screen. Your own
    room (`playMine`) opens from the local lobby too: before, it was refused there, so a player whose last
    room was their own got "Could not join a room" at the start.
  - The hotbar holds the starter building blocks from the first moment (`STARTER_HOTBAR`). The server
    gives them to any player whose hotbar is empty, not only one with an empty bag.

## Every device: compatibility and smoothness

One build for phones, tablets, Chromebooks, old laptops and gaming PCs.

- **Browsers:** Safari and iOS 15+, Chrome and Android 89+, Firefox 89+, Edge, Samsung Internet.
  - `client/src/polyfills.ts` adds what iOS 15.0 to 15.3 and Chrome before 92 to 98 lack: `at`,
    `findLast` and `structuredClone` (saving failed without it).
  - A browser with WebGL 1 only runs the game (tested with WebGL 2 turned off).
  - With no WebGL at all, or a browser too old for the game's code, the boot screen says what to try
    (update the browser, turn on hardware acceleration), with a Reload button, instead of a blank page.
- **Tablets and iPads** get the touch controls. An iPad says it is a Mac, so a Mac with touch counts as a
  tablet. The controls switch live between touch and mouse.
- **Fast-screen phones (120 / 144 Hz)** draw at most every other refresh (60 / 72 fps). Otherwise
  they heat up and slow down within minutes. Computers are not capped.
- **A phone that still cannot keep 45 fps** on LOW after 10 s of play gets the short view, as a slow PC
  does at its lowest resolution.
- **Less work per frame:**
  - The scene no longer works out the world position of every still object each frame. That is about
    40 % less matrix work; hidden arrows, flight sprites and beams skip it too.
  - Laptops with two graphics chips ask for the strong one (`powerPreference`). Phones keep the default
    (battery).
- **Checked:**
  - A 4-minute flight over about 1,500 blocks: after a forced garbage collection, memory follows the
    land loaded. Scene objects, page nodes and shader programs stay level, so there is no leak.
  - Fast flight on a phone with a 4x slower CPU: 85 fps on average. The rare longer frames are garbage
    collection and a first visit to a village.
  - `client/scripts/perftest.mjs` now counts frames actually drawn.

## Production

```bash
npm run build   # client -> client/dist, server -> server/build
npm start       # runs server/build/index.js
```

The game ships to Boxity Legion (game id `bed-battles`) from GitHub Actions
(`.github/workflows/deploy.yml`): `main` deploys the `prod` channel, `dev` the `dev` channel,
each push to the live platform and (once `LEGION_DEPLOY_TOKEN_STAGE` exists) to stage.

1. **Server image.** `server/Dockerfile` builds the game server (node 24 alpine, runs as
   the non-root `node` user, node is PID 1 so SIGTERM reaches it). The workflow pushes it to
   `ghcr.io/<owner>/bed-battles-server:<channel>-<sha>`; make that package public once after
   the first push so Legion can pull it.
2. **Deploy call.** A JSON `POST /v1/apps/bed-battles/deploy` with the channel, image,
   version (the commit) and `seatCap` 8 (a room's `ROOM_SEATS`: the matchmaker fills a pod
   to 8 players, then starts the next pod, and scales back to zero when everyone leaves).
3. **Frontend.** `client/dist` is zipped (without source maps) and uploaded for the same
   version. It is served at `https://bed-battles.play.bloxity.io` (prod) and
   `https://bed-battles.dev.play.bloxity.io` (dev); the backend's HTTP API is
   `https://bed-battles.host.bloxity.io` (dev: `bed-battles.dev.host.bloxity.io`).

Legion injects `PORT`, `MONGODB_URI`, `BLOXITY_GAME_ID` and the rest; `/health` answers at
once. On a deploy the old pod gets SIGTERM: every world tells its players a server update is
coming, saves, and gives its world back; the browsers resolve the matchmaker again and rejoin
the same world on the new pod (retrying for a few seconds while the old pod lets go of it).
One build runs on every platform: the platform tells the game its environment, nothing is
baked in at build time. The only secret is the repository secret `LEGION_DEPLOY_TOKEN`
(never in a file).

## Boxity

The game is integrated with the Boxity SDK (`window.Legion.SDK`, loaded in
`client/index.html`). See `BLOXITY_CODE_METADATA.md` for what is wired, where, and the
developer to-do (game slug, hosting id, deploy secrets). Highlights:

- Multiplayer connects through the Boxity matchmaker (`Legion.SDK.net.resolveEndpoint`);
  the server verifies every player's token with Boxity and makes guest ids itself.
- Other players wear their Boxity look (character kit, manual fallback, custom
  characters) and play Boxity emotes; world chat lines float over the sender as Boxity
  chat bubbles.
- Settings (volume, graphics quality, FPS, sensitivity, fullscreen), ad breaks, screen
  ads, friend-join toasts and `?roomId=` joins are handled in `client/src/bloxity/`.
- Game events: the server declares 18 knobs (`server/src/sim/knobs.ts`: XP and job jade
  multipliers, sky / fog / light / weather / hour, run speed, jumps, gravity, mining, crops,
  fall damage, monsters, animals, falling stars) and follows the values Boxity sets while an
  event runs (`server/src/events.ts`); every world and single player apply them. Boxity
  plans the events (a Christmas event from the knobs tagged `christmas`) and draws their
  screens; the game draws none. Keys never change.
