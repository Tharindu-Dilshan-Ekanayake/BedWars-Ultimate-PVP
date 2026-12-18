/**
 * Numeric block ids and render / tint codes. Chunks store block ids in Uint16Arrays and saves keep
 * them, so an id never changes once released; new blocks take free numbers (unloaded = 255).
 */

/**
 * block ids are 0 .. BLOCK_LIMIT - 1 (lookup tables are this long). At most 8191: the mesher's greedy key
 * keeps id + 1 in 13 bits (client/src/voxel/mesher.ts gKey)
 */
export const BLOCK_LIMIT = 8191

export const RENDER_NONE = 0
export const RENDER_CUBE = 1
export const RENDER_LIQUID = 2
export const RENDER_TORCH = 3
export const RENDER_CACTUS = 4
/** plants: two diagonal planes (short grass) */
export const RENDER_CROSS = 5
/** crops: four planes in a # (wheat) */
export const RENDER_CROP = 6
/** a box lower than a full block (beds), height in LOW_HEIGHT */
export const RENDER_LOW = 7
/** boxes from sim/shapes.ts (stairs, slabs, walls, fences, panes, gates, doors, trapdoors, carpets) */
export const RENDER_SHAPE = 8

export const TINT_NONE = 0
export const TINT_GRASS = 1
export const TINT_FOLIAGE = 2
export const TINT_BIRCH = 3
export const TINT_SPRUCE = 4
export const TINT_WATER = 5
/** grass colour on every face (short grass plants) */
export const TINT_PLANT = 6
/**
 * paint (data/paint.ts): TINT_PAINT + colour (data/building.ts COLORS order) multiplies a light texture by
 * that colour, PAINT_RGB (r g b, 0-255, three a colour): 16 colours of a material from one texture
 */
export const TINT_PAINT = 16
export const PAINT_RGB = [
  255, 255, 255, // white
  178, 180, 176, // light gray
  104, 108, 114, // gray
  46, 46, 52, // black
  142, 94, 58, // brown
  200, 54, 48, // red
  244, 132, 36, // orange
  252, 214, 64, // yellow
  134, 204, 44, // lime
  88, 128, 40, // green
  34, 160, 168, // cyan
  86, 190, 234, // light blue
  64, 76, 192, // blue
  144, 58, 200, // purple
  210, 84, 200, // magenta
  248, 160, 190 // pink
]

export const B = {
  air: 0,
  grass_block: 1,
  dirt: 2,
  stone: 3,
  cobblestone: 4,
  bedrock: 5,
  sand: 6,
  gravel: 7,
  sandstone: 8,
  oak_log: 9,
  oak_leaves: 10,
  oak_planks: 11,
  birch_log: 12,
  birch_leaves: 13,
  birch_planks: 14,
  spruce_log: 15,
  spruce_leaves: 16,
  spruce_planks: 17,
  coal_ore: 18,
  iron_ore: 19,
  gold_ore: 20,
  diamond_ore: 21,
  glass: 22,
  quartz_block: 23,
  diamond_block: 24,
  iron_block: 25,
  gold_block: 26,
  coal_block: 27,
  crafting_table: 28,
  furnace_n: 29,
  furnace_e: 30,
  furnace_s: 31,
  furnace_w: 32,
  lit_furnace_n: 33,
  lit_furnace_e: 34,
  lit_furnace_s: 35,
  lit_furnace_w: 36,
  water: 37,
  lava: 38,
  snow_block: 39,
  snowy_grass: 40,
  cactus: 41,
  torch: 42,
  stone_bricks: 43,
  // extra ores (mod-style, original textures drawn in the atlas)
  copper_ore: 44,
  ruby_ore: 45,
  copper_block: 46,
  ruby_block: 47,
  // chests: one id per facing (front towards the player who placed it)
  chest_n: 48,
  chest_e: 49,
  chest_s: 50,
  chest_w: 51,
  // double chest halves: left / right as seen from the front, per facing
  chest_l_n: 52,
  chest_l_e: 53,
  chest_l_s: 54,
  chest_l_w: 55,
  chest_r_n: 56,
  chest_r_e: 57,
  chest_r_s: 58,
  chest_r_w: 59,
  // beds: two blocks, facing = direction from the foot to the head
  bed_foot_n: 60,
  bed_foot_e: 61,
  bed_foot_s: 62,
  bed_foot_w: 63,
  bed_head_n: 64,
  bed_head_e: 65,
  bed_head_s: 66,
  bed_head_w: 67,
  white_wool: 68,
  // farming
  farmland: 69,
  farmland_wet: 70,
  short_grass: 71,
  wheat_0: 72,
  wheat_7: 79,

  // ---- content phase 2: Overworld nature
  // wood families: the first three types gain a stripped log, wood, stripped wood and sapling
  stripped_oak_log: 80,
  oak_wood: 81,
  stripped_oak_wood: 82,
  oak_sapling: 83,
  stripped_birch_log: 84,
  birch_wood: 85,
  stripped_birch_wood: 86,
  birch_sapling: 87,
  stripped_spruce_log: 88,
  spruce_wood: 89,
  stripped_spruce_wood: 90,
  spruce_sapling: 91,
  // new wood types: 7 ids each, in this order: log, leaves, planks, stripped log, wood, stripped wood, sapling
  maple_log: 92,
  maple_leaves: 93,
  maple_planks: 94,
  stripped_maple_log: 95,
  maple_wood: 96,
  stripped_maple_wood: 97,
  maple_sapling: 98,
  willow_log: 99,
  willow_leaves: 100,
  willow_planks: 101,
  stripped_willow_log: 102,
  willow_wood: 103,
  stripped_willow_wood: 104,
  willow_sapling: 105,
  palm_log: 106,
  palm_leaves: 107,
  palm_planks: 108,
  stripped_palm_log: 109,
  palm_wood: 110,
  stripped_palm_wood: 111,
  palm_sapling: 112,
  jacaranda_log: 113,
  jacaranda_leaves: 114,
  jacaranda_planks: 115,
  stripped_jacaranda_log: 116,
  jacaranda_wood: 117,
  stripped_jacaranda_wood: 118,
  jacaranda_sapling: 119,
  redwood_log: 120,
  redwood_leaves: 121,
  redwood_planks: 122,
  stripped_redwood_log: 123,
  redwood_wood: 124,
  stripped_redwood_wood: 125,
  redwood_sapling: 126,
  // rocks: granite / marble / limestone blobs, basalt is the deep layer
  granite: 127,
  marble: 128,
  limestone: 129,
  basalt: 130,
  // ores in basalt (same order as the stone ores), then the new ores (stone, basalt)
  basalt_coal_ore: 131,
  basalt_iron_ore: 132,
  basalt_gold_ore: 133,
  basalt_diamond_ore: 134,
  basalt_copper_ore: 135,
  basalt_ruby_ore: 136,
  tin_ore: 137,
  basalt_tin_ore: 138,
  azurite_ore: 139,
  basalt_azurite_ore: 140,
  sulfur_ore: 141,
  basalt_sulfur_ore: 142,
  glimmer_ore: 143,
  basalt_glimmer_ore: 144,
  jade_ore: 145,
  basalt_jade_ore: 146,
  // ground
  clay: 147,
  mud: 148,
  red_sand: 149,
  moss_block: 150,
  ice: 151,
  packed_ice: 152,
  obsidian: 153,
  // plants: 8 flowers, then mushrooms, a shrub, berry bushes (4 stages), reeds
  rose: 154,
  marigold: 155,
  buttercup: 156,
  clover: 157,
  bluebell: 158,
  lavender: 159,
  daisy: 160,
  foxglove: 161,
  toadstool: 162,
  button_mushroom: 163,
  dry_shrub: 164,
  blueberry_bush_0: 165,
  reeds: 169,
  // gourds on stems (4 stages each) and wild vegetables
  pumpkin: 170,
  melon: 171,
  pumpkin_stem_0: 172,
  melon_stem_0: 176,
  wild_carrots: 180,
  wild_potatoes: 181,
  // crops (4 stages each)
  carrots_0: 182,
  potatoes_0: 186,
  beetroots_0: 190,

  // ---- content phase 3: base blocks of the building families (their stairs, slabs, walls, the
  // wood / colour / copper families take fixed ranges from 256 up: building-templates.ts)
  smooth_stone: 194,
  mossy_cobblestone: 195,
  mossy_stone_bricks: 196,
  cracked_stone_bricks: 197,
  chiseled_stone_bricks: 198,
  polished_granite: 199,
  polished_marble: 200,
  polished_limestone: 201,
  polished_basalt: 202,
  basalt_bricks: 203,
  red_sandstone: 204,
  smooth_sandstone: 205,
  bricks: 206,
  packed_mud: 207,
  mud_bricks: 208,
  terracotta: 209,
  glass_pane: 210,
  stonecutter: 211,
  // content phase 4
  bronze_block: 212,
  // ---- content phase 5: workstations, storage, lighting, decoration
  // smoker / blast furnace: 4 facings, then 4 lit (like the furnace)
  smoker_n: 213,
  lit_smoker_n: 217,
  blast_furnace_n: 221,
  lit_blast_furnace_n: 225,
  barrel: 229,
  /** composter fill levels 0..6, 7 = ready (bone meal) */
  composter_0: 230,
  composter_ready: 237,
  /** cauldron: empty, then water levels 1..3 */
  cauldron: 239,
  water_cauldron_1: 240,
  /** torches on a wall: n / e / s / w = the side the wall is on */
  wall_torch_n: 243,
  lantern: 247,
  hanging_lantern: 248,
  campfire: 249,
  /** ladders: n / e / s / w = the side the wall is on */
  ladder_n: 250,
  glimmer_lamp: 254,
  // (ids from 1792: more phase 5 blocks; 1408 + colour * 16 + 8 = paper lanterns)
  jack_o_lantern_n: 1792,
  bookshelf: 1796,
  iron_bars: 1797,
  chain: 1798,
  hay_bale: 1799,
  bone_block: 1800,
  tin_block: 1801,
  azurite_block: 1802,
  jade_block: 1803,
  sulfur_block: 1804,
  cartography_table: 1805,
  fletching_table: 1806,
  smithing_table: 1807,
  loom: 1808,
  paper_lantern: 1809,
  flower_pot: 1810,
  /** potted plants follow the empty pot: data/workshop.ts POTTABLE order */
  potted_first: 1811,
  // content phase 8 (data/enchanting.ts)
  enchanting_altar: 1830,
  /** grindstones: n / e / s / w */
  grindstone_n: 1831,
  /** anvils: 3 wear states (anvil, chipped, damaged) x n / e / s / w */
  anvil_n: 1835,
  // content phase 9 (data/cinder.ts)
  cinderstone: 1847,
  ember_sand: 1848,
  smoulder_block: 1849,
  glowcap: 1850,
  sunquartz_ore: 1851,
  ember_moss: 1852,
  charstalk_stem: 1853,
  ember_cap: 1854,
  charstalk_planks: 1855,
  ember_sprout: 1856,
  /** firethorn: 4 growth stages */
  firethorn_0: 1857,
  cinder_bricks: 1861,
  sunquartz_block: 1862,
  ember_gate: 1863,
  /** alembic, then alembic brewing */
  alembic: 1864,
  // content phase 10 (data/workshop.ts): the scholar's workstation
  lectern: 1866,
  // content phase 11 (data/circuits.ts): circuits, pistons, machines, rails.
  // Every family with an on bit starts at an even id: `id & 1` is that bit.
  /** spark wire: power 0..15 */
  spark_wire_0: 1867,
  spark_block: 1883,
  spark_torch: 1884,
  spark_torch_off: 1885,
  /** wall spark torches n / e / s / w (lit), then unlit */
  wall_spark_torch_n: 1886,
  wall_spark_torch_off_n: 1890,
  /** lever / buttons: place (0..3 on a wall n e s w, 4..7 on the floor facing n e s w) * 2 + on */
  lever_0: 1894,
  stone_button_0: 1910,
  wood_button_0: 1926,
  /** pressure plates: up, pressed */
  stone_plate: 1942,
  wood_plate: 1944,
  /** relay: facing * 8 + (delay - 1) * 2 + on */
  relay_0: 1946,
  /** gauge: facing * 4 + subtract * 2 + on */
  gauge_0: 1978,
  spark_lamp: 1994,
  /** pistons: facing (n e s w up down) * 2 + extended; heads: facing * 2 + sticky */
  piston_0: 1996,
  sticky_piston_0: 2008,
  piston_head_0: 2020,
  /** watcher, launcher, dropper, crafter: facing (6) * 2 + on */
  watcher_0: 2032,
  launcher_0: 2044,
  dropper_0: 2056,
  /** funnel: facing (down n e s w) */
  funnel_0: 2068,
  crafter_0: 2074,
  /** rails: shape 0..9 (ns, ew, rising e w n s, curves se sw nw ne); powered / detector / activator: shape 0..5 * 2 + on */
  rail_0: 2086,
  powered_rail_0: 2096,
  detector_rail_0: 2108,
  activator_rail_0: 2120,
  // content phase 12 (data/drift.ts): the Drift, its bosses, beacons, tide hearts, archaeology
  driftstone: 2132,
  driftstone_bricks: 2133,
  starbloom: 2134,
  heart_crystal: 2135,
  drift_gate: 2136,
  wyrm_egg: 2137,
  /** star beacons: effect (speed haste resistance jump might regeneration) * 2 + lit (ids 2138, 2139 unused) */
  star_beacon: 2148,
  /** tide heart, then awake */
  tide_heart: 2140,
  tidestone: 2142,
  disturbed_sand: 2143,
  disturbed_gravel: 2144,
  relic_pot: 2145,
  husk_skull: 2146,
  void_glass: 2147,
  /** flowing water (water.ts): level 1..7 at water_flow + level - 1 (7 next to a source), falling water at water_flow + 7 */
  water_flow: 2160,
  /** flowing lava (water.ts): level 1..7 at lava_flow + level - 1, falling lava at lava_flow + 7 */
  lava_flow: 2168,
  // decoration (2026-12): hanging ivy, ferns
  ivy: 2176,
  fern: 2177,
  /** data/decor.ts: signs (standing: facing; on a wall: side), paintings (design * 4 + side), banners (colour * 4 + side) */
  sign_0: 2180,
  wall_sign_n: 2184,
  painting_0: 2192,
  banner_0: 2224,
  /** 2 x 2 paintings: design * 16 + part (0 bottom left, 1 bottom right, 2 top left, 3 top right, from the front) * 4 + side */
  big_painting_0: 2288,
  /** data/decor.ts lights: table lamps (+ colour slot, LAMP_COLORS), the floor lamp, a lamp post, a street lamp's
   *  head, a garden lamp, a chandelier, wall lamps (+ side) */
  table_lamp_0: 2352,
  floor_lamp: 2368,
  lamp_post: 2369,
  street_lamp: 2370,
  garden_lamp: 2371,
  chandelier: 2372,
  wall_lamp_n: 2376,
  /** coloured beds (BED_COLORS): colour * 8 + (head 4) + facing (the red one is bed_foot_n...) */
  color_bed_0: 2384,
  /** Thirsty Moss drinks the poured water about it and becomes Soaked Moss (a furnace dries it again) */
  thirsty_moss: 2448,
  soaked_moss: 2449,
  /** players' asks (2026-12): autumn crowns in the autumn forest (generation 5): red oak, golden birch */
  red_oak_leaves: 2450,
  golden_birch_leaves: 2451,
  /** cinderinum: a black-orange gem deep in Cinderlands rock (data/cinder.ts) */
  cinderinum_ore: 2452,
  cinderinum_block: 2453,
  /** the Skylands (data/skylands.ts): sky islands over the clouds, skymond in their rock */
  skystone: 2454,
  skymond_ore: 2455,
  skymond_block: 2456,
  sky_gate: 2457,
  cloud_block: 2458,
  skystone_bricks: 2459,
  skybloom: 2460,
  /** BedWars (sim/bedwars.ts): TNT, sold only in its shop; placed in a match it burns down and blows up (rooms/bedwars.ts) */
  tnt: 2461,
  /** client only: chunk not loaded yet (solid, invisible, unbreakable) */
  unloaded: 255
} as const
