/**
 * Content coverage (content phase 13): can every item really be had, and every recipe really be made?
 *
 * What the world gives is gathered for real: blocks from generated chunks (the overworld in every
 * generation version, a village, the Cinderlands, the Drift), what each drops with every kind of tool
 * (loot pools tried both ways), what grows from them, harvests, stripping and hardening; every
 * creature's drops, eggs and wool; chest and dig loot; townsfolk's and the peddler's trades; buckets
 * and bottles. Then recipes (crafting, smelting, stonecutting, brewing) are closed over until nothing
 * new comes. Run by `npm run coverage` (server) and the content tests; not part of the game's bundle.
 */
import { B, BLOCK_DEFS, BREAKS_INTO, GROW, HARDENS, HARVEST, STRIP, blockDrops } from './blocks.ts'
import { BLOCK_DATA, ITEM_REGISTRY, LOOT_REGISTRY, MOB_DATA, RECIPE_REGISTRY, resolveIngredient, recipeIngredients } from './content/index.ts'
import { PEDDLER_TRADES, PROFESSIONS } from './content/data/townsfolk.ts'
import { CHUNK } from './constants.ts'
import { generateChunk, villageInCell } from './worldgen.ts'
import { CINDER_X0 } from './cinder.ts'
import { DRIFT_X0, DRIFT_Z0 } from './drift.ts'
import { SKY_X0, SKY_Z0 } from './skylands.ts'
import { WOODS } from './content/index.ts'

/**
 * Items no play gives, on purpose (the check skips them):
 *  - bedrock: unbreakable
 *  - basalt_jade_ore: jade forms only high in the mountains, never in the deep basalt layer (the
 *    block exists for completeness of the ore family; generating it would change existing worlds)
 */
export const NOT_OBTAINABLE: Record<string, string> = {
  bedrock: 'unbreakable by design',
  basalt_jade_ore: 'jade forms only in mountains, above the basalt layer'
}
/** items used in ways recipes and trades do not show (ammunition, buckets, bottles, the anvil, rails) */
const SPECIAL_USES = new Set(['arrow', 'backpack', 'bucket', 'water_bucket', 'lava_bucket', 'milk_bucket', 'glass_bottle', 'water_bottle', 'enchanted_book', 'minecart', 'chest_minecart', 'funnel_minecart', 'saddle'])

export type Coverage = {
  /** items no way of play gives */
  unobtainable: string[]
  /** recipes whose ingredients cannot all be had */
  uncraftable: string[]
  /** items that can be had but nothing uses (no recipe, trade, food, tool, block...) : for information */
  unused: string[]
  /** how many items can be had, of how many */
  obtainable: number
  total: number
  /** blocks seen in generated worlds */
  worldBlocks: number
}

/** a few chunks of every kind of world: the block ids that appear */
export const sampleWorldBlocks = (seeds = [0.42, 0.13, 0.77], stride = 7, reach = 56) => {
  const seen = new Set<number>()
  const out = new Uint16Array(CHUNK * CHUNK * 128)
  const take = () => {
    for (let i = 0; i < out.length; i++) seen.add(out[i])
  }
  for (const seed of seeds) {
    for (const version of [1, 2, 3, 4, 5])
      for (let cx = -reach; cx <= reach; cx += stride * (version >= 4 ? 1 : 2))
        for (let cz = -reach; cz <= reach; cz += stride * (version >= 4 ? 1 : 2)) {
          generateChunk(seed, cx, cz, out, { version })
          take()
        }
    // a whole village (its houses hold every workstation)
    for (let gx = -3; gx <= 3; gx++)
      for (let gz = -3; gz <= 3; gz++) {
        const v = villageInCell(seed, gx, gz)
        if (!v) continue
        for (let cx = Math.floor((v.x - 44) / CHUNK); cx <= Math.floor((v.x + 44) / CHUNK); cx++)
          for (let cz = Math.floor((v.z - 44) / CHUNK); cz <= Math.floor((v.z + 44) / CHUNK); cz++) {
            generateChunk(seed, cx, cz, out, { version: 4 })
            take()
          }
      }
    // the Cinderlands and the Drift
    const c0 = Math.floor(CINDER_X0 / CHUNK)
    for (let cx = c0 - 30; cx <= c0 + 30; cx += 3)
      for (let cz = -30; cz <= 30; cz += 3) {
        generateChunk(seed, cx, cz, out, { version: 4 })
        take()
      }
    const dx0 = Math.floor(DRIFT_X0 / CHUNK)
    const dz0 = Math.floor(DRIFT_Z0 / CHUNK)
    for (let cx = dx0 - 40; cx <= dx0 + 40; cx += 2)
      for (let cz = dz0 - 40; cz <= dz0 + 40; cz += 2) {
        generateChunk(seed, cx, cz, out, { version: 4 })
        take()
      }
    // the Skylands
    const sx0 = Math.floor(SKY_X0 / CHUNK)
    const sz0 = Math.floor(SKY_Z0 / CHUNK)
    for (let cx = sx0 - 30; cx <= sx0 + 30; cx += 2)
      for (let cz = sz0 - 30; cz <= sz0 + 30; cz += 2) {
        generateChunk(seed, cx, cz, out, { version: 5 })
        take()
      }
  }
  seen.delete(B.air)
  return seen
}

const TOOLS = [null, 'diamond_pickaxe', 'diamond_axe', 'diamond_shovel', 'diamond_hoe', 'diamond_sword', 'shears']
/** everything a block can drop (every tool, both ways through loot pools, gentle mining too) */
const dropsOf = (id: number) => {
  const items = new Set<string>()
  for (const tool of TOOLS)
    for (const r of [0, 0.999])
      for (const gentle of [false, true]) for (const s of blockDrops(id, tool, () => r, { gentle })) items.add(s.id)
  return items
}
const lootItems = (table: string | null | undefined) => {
  const t = table ? LOOT_REGISTRY.get(table) : undefined
  return t ? t.entries.map(e => e.item) : []
}

export const contentCoverage = (worldBlocks: Set<number> = sampleWorldBlocks()): Coverage => {
  const have = new Set<string>()
  const blocks = new Set<number>(worldBlocks)
  const add = (id: string | undefined) => {
    if (id && ITEM_REGISTRY.has(id) && !have.has(id)) {
      have.add(id)
      return true
    }
    return false
  }
  // blocks placed by the world's own rules: the exit gate's egg; what a placed item becomes as it grows
  blocks.add(B.wyrm_egg)
  // creatures: every kind can be met (spawning, villages, patrols, raids, summoning, the Drift)
  for (const m of MOB_DATA) {
    if (!m) continue
    for (const it of lootItems(m.loot)) add(it)
    add(m.lays?.item)
    add(m.shear?.item)
  }
  // every chest, keep, tower and dig table
  for (const t of LOOT_REGISTRY.values()) if (t.id.startsWith('chests/') || t.id.startsWith('archaeology/')) for (const e of t.entries) add(e.item)

  const itemBlock = new Map<string, number>()
  for (const it of ITEM_REGISTRY.values()) if (it.block !== undefined) itemBlock.set(it.id, it.block)
  for (const d of BLOCK_DEFS) if (d?.item && !itemBlock.has(d.name)) itemBlock.set(d.name, d.id)

  const recipes = [...RECIPE_REGISTRY.values()]
  const usable = (ing: string) => resolveIngredient(ing).some(i => have.has(i))
  let grew = true
  for (let round = 0; grew && round < 64; round++) {
    grew = false
    // blocks: what they drop, become and give
    for (const id of [...blocks]) {
      for (const it of dropsOf(id)) grew = add(it) || grew
      const next: number[] = []
      const g = GROW[id]
      if (g?.kind === 'stage' || g?.kind === 'age') next.push(g.next)
      if (g?.kind === 'fruit') next.push(g.fruit)
      if (g?.kind === 'tree') {
        const w = WOODS.find(x => x.id === g.wood)
        if (w) next.push(w.log, w.leaves)
      }
      if (HARVEST[id]) {
        next.push(HARVEST[id]!.into)
        for (const it of lootItems(HARVEST[id]!.loot)) grew = add(it) || grew
      }
      if (STRIP[id]) next.push(STRIP[id])
      if (HARDENS[id]) next.push(HARDENS[id])
      if (BREAKS_INTO[id] > 0) next.push(BREAKS_INTO[id])
      for (const n of next)
        if (!blocks.has(n)) {
          blocks.add(n)
          grew = true
        }
    }
    // placing what one has puts its block in the world (to grow, strip, harden...)
    for (const it of have) {
      const b = itemBlock.get(it)
      if (b !== undefined && !blocks.has(b)) {
        blocks.add(b)
        grew = true
      }
    }
    // buckets, bottles, the altar
    if (have.has('bucket')) {
      grew = add('water_bucket') || grew
      grew = add('lava_bucket') || grew
      grew = add('milk_bucket') || grew
    }
    if (have.has('glass_bottle')) grew = add('water_bottle') || grew
    // Thirsty Moss put by poured water drinks it up and is Soaked Moss (soak.ts)
    if (have.has('thirsty_moss') && have.has('water_bucket') && !blocks.has(B.soaked_moss)) {
      blocks.add(B.soaked_moss)
      grew = true
    }
    if (have.has('book') && have.has('enchanting_altar')) grew = add('enchanted_book') || grew
    // an anvil wears as it works: chipped, then damaged
    if (have.has('anvil')) {
      grew = add('chipped_anvil') || grew
      grew = add('damaged_anvil') || grew
    }
    // recipes whose every ingredient can be had
    for (const r of recipes) {
      if (have.has(r.result.item)) continue
      if (recipeIngredients(r).every(usable)) grew = add(r.result.item) || grew
    }
    // trades (jade and goods for goods)
    for (const tr of [...PROFESSIONS.flatMap(p => p.trades), ...PEDDLER_TRADES])
      if (have.has(tr.buy[0]) && (!tr.buy2 || have.has(tr.buy2[0]))) grew = add(tr.sell[0]) || grew
  }

  const items = [...ITEM_REGISTRY.values()].filter(i => !i.hidden && i.id !== 'unloaded' && !NOT_OBTAINABLE[i.id])
  const unobtainable = items.filter(i => !have.has(i.id)).map(i => i.id)
  const uncraftable = recipes.filter(r => !recipeIngredients(r).every(usable)).map(r => r.id)
  // what is used for something: an ingredient, a trade's price, food, a tool / weapon / armour, a fuel, a block to place, an effect
  const used = new Set<string>()
  for (const r of recipes) for (const ing of recipeIngredients(r)) for (const i of resolveIngredient(ing)) used.add(i)
  for (const tr of [...PROFESSIONS.flatMap(p => p.trades), ...PEDDLER_TRADES]) {
    used.add(tr.buy[0])
    if (tr.buy2) used.add(tr.buy2[0])
  }
  for (const m of MOB_DATA) for (const i of [...(m?.breed ?? []), m?.tame?.item]) if (i) used.add(i)
  const unused = items
    .filter(i => have.has(i.id) && !used.has(i.id) && !SPECIAL_USES.has(i.id) && !i.food && i.durability === undefined && !i.armor && !i.fuel && i.block === undefined && !BLOCK_DATA.some(b => b?.name === i.id) && !i.use && !i.effects)
    .map(i => i.id)
  return { unobtainable, uncraftable, unused, obtainable: items.length - unobtainable.length, total: items.length, worldBlocks: worldBlocks.size }
}
