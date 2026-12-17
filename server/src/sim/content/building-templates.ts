/**
 * Building families from templates (content phase 3): stairs / slabs / walls of every stone-like
 * family, the wood shapes (stairs, slab, fence, gate, door, trapdoor) of every wood type, the 16
 * colours (wool, carpet, stained glass and panes, terracotta, glazed terracotta, concrete and its
 * powder, dyes), and copper that ages through four stages (block, cut copper, its stairs and slab).
 *
 * Block ids: fixed ranges by slot, so a family's ids never move.
 *   stone family:  256 + slot * 16  : stairs 0-7 (facing * 2 + top), slab 8, top slab 9, double 10, wall 11
 *   wood type:     768 + slot * 64  : stairs 0-7, slab 8-10, fence 11, gate 12-19 (facing * 2 + open),
 *                                     door 20-35 (facing * 4 + upper * 2 + open), trapdoor 36-51 (facing * 4 + top * 2 + open)
 *   colour:       1408 + index * 16 : wool 0, carpet 1, stained glass 2, pane 3, terracotta 4, glazed 5, concrete 6, powder 7,
 *                                     paper lantern 8, glow lamp 9, tiles 10, quilted wool 11, candle 12
 *   copper stage: 1664 + stage * 16 : block 0, cut 1, cut stairs 2-9, cut slab 10-12
 */
import { B, RENDER_SHAPE } from './ids.ts'
import { COLORS, COPPER_AGE_SECONDS, COPPER_STAGES, DYE_MIXES, DYE_SOURCES, STONE_FAMILIES, type StoneFamily } from './data/building.ts'
import type { BlockData, ItemData, LootTable, RecipeData, WoodData } from './types.ts'

export const STONE_BASE = 256
export const WOOD_BASE = 768
export const COLOR_BASE = 1408
export const COPPER_BASE = 1664

const cube = (t: string) => [t, t, t, t, t, t]
/** what a shaped block copies from the block it is made of */
const mined = (base: BlockData) => ({
  faces: base.faces,
  hardness: base.hardness ?? 1,
  tool: base.tool,
  requires: base.requires,
  sound: base.sound,
  tint: base.tint
})
const shaped = { render: RENDER_SHAPE, opaque: false, lightOpacity: 0 }

/** stairs (8 states), bottom / top slab, the double slab, wall: from `start` (offsets as above) */
const shapeSet = (base: BlockData, prefix: string, start: number, want: { stairs: boolean; slab: boolean; wall: boolean }, slabBase = 8): BlockData[] => {
  const m = mined(base)
  const out: BlockData[] = []
  if (want.stairs)
    for (let facing = 0; facing < 4; facing++)
      for (let top = 0; top < 2; top++) out.push({ id: start + facing * 2 + top, name: `${prefix}_stairs`, ...m, ...shaped, shape: { kind: 'stairs', facing, top: top === 1 } })
  if (want.slab) {
    const dbl = start + slabBase + 2
    out.push({ id: start + slabBase, name: `${prefix}_slab`, ...m, ...shaped, shape: { kind: 'slab' }, merge: dbl })
    out.push({ id: start + slabBase + 1, name: `${prefix}_slab`, ...m, ...shaped, shape: { kind: 'slab', top: true }, merge: dbl })
    out.push({ id: dbl, name: `${prefix}_double_slab`, ...m, loot: `drop/2_${prefix}_slab`, item: false })
  }
  if (want.wall) out.push({ id: start + 11, name: `${prefix}_wall`, ...m, ...shaped, shape: { kind: 'wall' } })
  return out
}
const shapeLoot = (prefix: string): LootTable => ({ id: `drop/2_${prefix}_slab`, entries: [{ item: `${prefix}_slab`, min: 2, max: 2 }] })
/** crafting and stonecutting recipes of a shape set made from `material` */
const shapeRecipes = (material: string, prefix: string, want: { stairs: boolean; slab: boolean; wall: boolean }, cutter: boolean): RecipeData[] => [
  ...(want.stairs ? [{ id: `${prefix}_stairs`, type: 'shaped' as const, pattern: ['M  ', 'MM ', 'MMM'], key: { M: material }, result: { item: `${prefix}_stairs`, count: 4 } }] : []),
  ...(want.slab ? [{ id: `${prefix}_slab`, type: 'shaped' as const, pattern: ['MMM'], key: { M: material }, result: { item: `${prefix}_slab`, count: 6 } }] : []),
  ...(want.wall ? [{ id: `${prefix}_wall`, type: 'shaped' as const, pattern: ['MMM', 'MMM'], key: { M: material }, result: { item: `${prefix}_wall`, count: 6 } }] : []),
  ...(cutter && want.stairs ? [{ id: `${prefix}_stairs_from_cutting`, type: 'stonecutting' as const, input: material, result: { item: `${prefix}_stairs` } }] : []),
  ...(cutter && want.slab ? [{ id: `${prefix}_slab_from_cutting`, type: 'stonecutting' as const, input: material, result: { item: `${prefix}_slab`, count: 2 } }] : []),
  ...(cutter && want.wall ? [{ id: `${prefix}_wall_from_cutting`, type: 'stonecutting' as const, input: material, result: { item: `${prefix}_wall` } }] : [])
]

// ------------------------------------------------------------ stone families

export const stoneFamilyId = (f: StoneFamily, offset: number) => STONE_BASE + f.slot * 16 + offset
export const stoneFamilyBlocks = (byName: Map<string, BlockData>): BlockData[] =>
  STONE_FAMILIES.flatMap(f => {
    const base = byName.get(f.base)
    if (!base) throw new Error(`stone family ${f.prefix}: no base block ${f.base}`)
    return shapeSet(base, f.prefix, stoneFamilyId(f, 0), f)
  })
export const stoneFamilyLoot = (): LootTable[] => STONE_FAMILIES.filter(f => f.slab).map(f => shapeLoot(f.prefix))
export const stoneFamilyRecipes = (): RecipeData[] => STONE_FAMILIES.flatMap(f => shapeRecipes(f.base, f.prefix, f, true))

// ------------------------------------------------------------ wood shapes

export const woodShapeId = (slot: number, offset: number) => WOOD_BASE + slot * 64 + offset
export const woodShapeBlocks = (w: WoodData, slot: number, planks: BlockData): BlockData[] => {
  const start = woodShapeId(slot, 0)
  const m = mined(planks)
  const out = shapeSet(planks, w.id, start, { stairs: true, slab: true, wall: false })
  out.push({ id: start + 11, name: `${w.id}_fence`, ...m, ...shaped, shape: { kind: 'fence' } })
  for (let facing = 0; facing < 4; facing++)
    for (let open = 0; open < 2; open++) {
      const id = start + 12 + facing * 2 + open
      out.push({ id, name: `${w.id}_fence_gate`, ...m, ...shaped, shape: { kind: 'gate', facing, open: open === 1 }, toggle: open ? id - 1 : id + 1, category: 'redstone' })
    }
  for (let facing = 0; facing < 4; facing++)
    for (let upper = 0; upper < 2; upper++)
      for (let open = 0; open < 2; open++) {
        const id = start + 20 + facing * 4 + upper * 2 + open
        out.push({
          id,
          name: `${w.id}_door`,
          ...m,
          ...shaped,
          faces: cube(upper ? `${w.id}_door_top` : `${w.id}_door_bottom`),
          shape: { kind: 'door', facing, upper: upper === 1, open: open === 1 },
          toggle: open ? id - 1 : id + 1,
          partner: upper ? { dy: -1, id: id - 2 } : { dy: 1, id: id + 2 },
          ...(upper ? { item: false } : { support: 'solid' as const }),
          loot: `drop/${w.id}_door`,
          category: 'redstone'
        })
      }
  for (let facing = 0; facing < 4; facing++)
    for (let top = 0; top < 2; top++)
      for (let open = 0; open < 2; open++) {
        const id = start + 36 + facing * 4 + top * 2 + open
        out.push({ id, name: `${w.id}_trapdoor`, ...m, ...shaped, faces: cube(`${w.id}_trapdoor`), shape: { kind: 'trapdoor', facing, top: top === 1, open: open === 1 }, toggle: open ? id - 1 : id + 1, category: 'redstone' })
      }
  return out
}
export const woodShapeLoot = (w: WoodData): LootTable[] => [shapeLoot(w.id), { id: `drop/${w.id}_door`, entries: [{ item: `${w.id}_door` }] }]
export const woodShapeRecipes = (w: WoodData): RecipeData[] => {
  const P = `${w.id}_planks`
  return [
    ...shapeRecipes(P, w.id, { stairs: true, slab: true, wall: false }, false),
    { id: `${w.id}_fence`, type: 'shaped', pattern: ['PSP', 'PSP'], key: { P, S: 'stick' }, result: { item: `${w.id}_fence`, count: 3 } },
    { id: `${w.id}_fence_gate`, type: 'shaped', pattern: ['SPS', 'SPS'], key: { P, S: 'stick' }, result: { item: `${w.id}_fence_gate` } },
    { id: `${w.id}_door`, type: 'shaped', pattern: ['PP', 'PP', 'PP'], key: { P }, result: { item: `${w.id}_door`, count: 3 } },
    { id: `${w.id}_trapdoor`, type: 'shaped', pattern: ['PPP', 'PPP'], key: { P }, result: { item: `${w.id}_trapdoor`, count: 2 } }
  ]
}
/** wooden shapes burn like planks (a slab half as long) */
export const woodShapeFuel = (w: WoodData): Record<string, number> => ({
  [`${w.id}_stairs`]: 15,
  [`${w.id}_slab`]: 7.5,
  [`${w.id}_fence`]: 15,
  [`${w.id}_fence_gate`]: 15,
  [`${w.id}_door`]: 10,
  [`${w.id}_trapdoor`]: 15
})

// ------------------------------------------------------------ colours

export const colorId = (index: number, offset: number) => (index === 0 && offset === 0 ? B.white_wool : COLOR_BASE + index * 16 + offset)
export const colorBlocks = (): BlockData[] =>
  COLORS.flatMap((c, i) => {
    const wool = colorId(i, 0)
    const out: BlockData[] = []
    if (i > 0) out.push({ id: wool, name: `${c}_wool`, faces: cube(`${c}_wool`), hardness: 0.8, sound: 'leaf' })
    out.push(
      { id: colorId(i, 1), name: `${c}_carpet`, faces: cube(`${c}_wool`), ...shaped, shape: { kind: 'carpet' }, hardness: 0.1, support: 'solid', sound: 'leaf' },
      { id: colorId(i, 2), name: `${c}_stained_glass`, faces: cube(`${c}_stained_glass`), opaque: false, cullSame: true, hardness: 0.3, loot: null, sound: 'glass' },
      { id: colorId(i, 3), name: `${c}_stained_glass_pane`, faces: cube(`${c}_stained_glass`), ...shaped, shape: { kind: 'pane' }, hardness: 0.3, loot: null, sound: 'glass' },
      { id: colorId(i, 4), name: `${c}_terracotta`, faces: cube(`${c}_terracotta`), hardness: 1.25, tool: 'pickaxe', requires: 'wood' },
      { id: colorId(i, 5), name: `${c}_glazed_terracotta`, faces: cube(`${c}_glazed_terracotta`), hardness: 1.4, tool: 'pickaxe', requires: 'wood' },
      { id: colorId(i, 6), name: `${c}_concrete`, faces: cube(`${c}_concrete`), hardness: 1.8, tool: 'pickaxe', requires: 'wood' },
      { id: colorId(i, 7), name: `${c}_concrete_powder`, faces: cube(`${c}_concrete_powder`), hardness: 0.5, tool: 'shovel', sound: 'sand', hardensTo: colorId(i, 6) },
      // decoration (2026-12): glowing lamps, glossy checker tiles, quilted wool (slot 8 is the paper lantern)
      { id: colorId(i, 9), name: `${c}_glow_lamp`, faces: cube(`${c}_glow_lamp`), light: 15, hardness: 0.3, sound: 'glass' },
      { id: colorId(i, 10), name: `${c}_tiles`, faces: cube(`${c}_tiles`), hardness: 1.5, tool: 'pickaxe', requires: 'wood' },
      { id: colorId(i, 11), name: `${c}_quilted_wool`, faces: cube(`${c}_quilted_wool`), hardness: 0.8, sound: 'leaf' },
      // a candle: a little wax stick with a flame on top (warm light, softer than a torch)
      {
        id: colorId(i, 12),
        name: `${c}_candle`,
        faces: [`${c}_candle_side`, `${c}_candle_side`, `${c}_candle_top`, `${c}_candle_top`, `${c}_candle_side`, `${c}_candle_side`],
        ...shaped,
        solid: false,
        shape: { kind: 'candle' },
        cross: { texture: 'candle_flame', inset: 5.5, y0: 7, y1: 12.5 },
        light: 12,
        support: 'solid',
        hardness: 0.1,
        sound: 'leaf',
        category: 'misc'
      }
    )
    return out
  })
export const dyeItems = (): ItemData[] => COLORS.map(c => ({ id: `${c}_dye`, name: `${c.split('_').map(w => w[0].toUpperCase() + w.slice(1)).join(' ')} Dye`, category: 'misc' as const }))
export const colorRecipes = (): RecipeData[] => [
  ...DYE_SOURCES.map(([src, c, n]): RecipeData => ({ id: `${c}_dye_from_${src}`, type: 'shapeless', ingredients: [src], result: { item: `${c}_dye`, count: n } })),
  ...DYE_MIXES.map(([a, b, c]): RecipeData => ({ id: `${c}_dye_from_mixing`, type: 'shapeless', ingredients: [`${a}_dye`, `${b}_dye`], result: { item: `${c}_dye`, count: 2 } })),
  { id: 'green_dye_from_cactus', type: 'smelting', input: 'cactus', result: { item: 'green_dye' } },
  { id: 'glass_pane', type: 'shaped', pattern: ['GGG', 'GGG'], key: { G: 'glass' }, result: { item: 'glass_pane', count: 16 } },
  { id: 'terracotta', type: 'smelting', input: 'clay', result: { item: 'terracotta' } },
  ...COLORS.flatMap((c, i): RecipeData[] => [
    ...(i > 0 ? [{ id: `${c}_wool`, type: 'shapeless' as const, ingredients: ['white_wool', `${c}_dye`], result: { item: `${c}_wool` } }] : []),
    { id: `${c}_carpet`, type: 'shaped', pattern: ['WW'], key: { W: `${c}_wool` }, result: { item: `${c}_carpet`, count: 3 } },
    { id: `${c}_stained_glass`, type: 'shaped', pattern: ['GGG', 'GDG', 'GGG'], key: { G: 'glass', D: `${c}_dye` }, result: { item: `${c}_stained_glass`, count: 8 } },
    { id: `${c}_stained_glass_pane`, type: 'shaped', pattern: ['GGG', 'GGG'], key: { G: `${c}_stained_glass` }, result: { item: `${c}_stained_glass_pane`, count: 16 } },
    { id: `${c}_terracotta`, type: 'shaped', pattern: ['TTT', 'TDT', 'TTT'], key: { T: 'terracotta', D: `${c}_dye` }, result: { item: `${c}_terracotta`, count: 8 } },
    { id: `${c}_glazed_terracotta`, type: 'smelting', input: `${c}_terracotta`, result: { item: `${c}_glazed_terracotta` } },
    { id: `${c}_concrete_powder`, type: 'shapeless', ingredients: [`${c}_dye`, 'sand', 'sand', 'sand', 'sand', 'gravel', 'gravel', 'gravel', 'gravel'], result: { item: `${c}_concrete_powder`, count: 8 } },
    { id: `${c}_glow_lamp`, type: 'shapeless', ingredients: [`${c}_stained_glass`, 'glimmer_dust'], result: { item: `${c}_glow_lamp` } },
    { id: `${c}_tiles`, type: 'shaped', pattern: ['CC', 'CC'], key: { C: `${c}_concrete` }, result: { item: `${c}_tiles`, count: 4 } },
    { id: `${c}_quilted_wool`, type: 'shaped', pattern: ['WW', 'WW'], key: { W: `${c}_wool` }, result: { item: `${c}_quilted_wool`, count: 4 } },
    { id: `${c}_candle`, type: 'shapeless', ingredients: ['string', `${c}_dye`, 'bone_meal'], result: { item: `${c}_candle`, count: 2 } }
  ])
]

// ------------------------------------------------------------ copper

export const copperId = (stage: number, offset: number) => (stage === 0 && offset === 0 ? B.copper_block : COPPER_BASE + stage * 16 + offset)
const copperName = (stage: number, part: 'block' | 'cut') => (part === 'block' ? (stage === 0 ? 'copper_block' : `${COPPER_STAGES[stage]}copper`) : `${COPPER_STAGES[stage]}cut_copper`)
/** every copper block ages into the same block one stage on; an axe scrapes it one stage back */
const ageing = (stage: number, offset: number) => ({
  ...(stage < 3 ? { grow: { kind: 'age' as const, next: copperId(stage + 1, offset), seconds: COPPER_AGE_SECONDS } } : {}),
  ...(stage > 0 ? { strip: copperId(stage - 1, offset) } : {})
})
export const copperBlocks = (): BlockData[] =>
  [0, 1, 2, 3].flatMap(stage => {
    const out: BlockData[] = []
    const metal = { hardness: 3, tool: 'pickaxe' as const, requires: 'stone' as const }
    if (stage > 0) out.push({ id: copperId(stage, 0), name: copperName(stage, 'block'), faces: cube(copperName(stage, 'block')), ...metal, ...ageing(stage, 0) })
    const cut: BlockData = { id: copperId(stage, 1), name: copperName(stage, 'cut'), faces: cube(copperName(stage, 'cut')), ...metal, ...ageing(stage, 1) }
    out.push(cut)
    // stairs 2-9 and slab 10-12: shapeSet lays stairs at +0..7 and the slab at +8 from its start
    for (const b of shapeSet(cut, copperName(stage, 'cut'), copperId(stage, 2), { stairs: true, slab: true, wall: false })) {
      const offset = b.id - COPPER_BASE - stage * 16
      out.push({ ...b, ...ageing(stage, offset) })
    }
    return out
  })
/** the first stage's block ages too (it is defined with the storage blocks) */
export const copperBlockAgeing = ageing(0, 0)
export const copperLoot = (): LootTable[] => [0, 1, 2, 3].map(s => shapeLoot(copperName(s, 'cut')))
export const copperRecipes = (): RecipeData[] =>
  [0, 1, 2, 3].flatMap((s): RecipeData[] => [
    { id: copperName(s, 'cut'), type: 'shaped', pattern: ['CC', 'CC'], key: { C: copperName(s, 'block') }, result: { item: copperName(s, 'cut'), count: 4 } },
    { id: `${copperName(s, 'cut')}_from_cutting`, type: 'stonecutting', input: copperName(s, 'block'), result: { item: copperName(s, 'cut'), count: 4 } },
    ...shapeRecipes(copperName(s, 'cut'), copperName(s, 'cut'), { stairs: true, slab: true, wall: false }, true)
  ])
