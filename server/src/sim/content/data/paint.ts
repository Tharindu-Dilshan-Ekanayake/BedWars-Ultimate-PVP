/**
 * Colours for everything, and many more things to build with (the user, 2026-12-16: "colours for every
 * block, many items in the inventory, so players can build next-level beautiful things"). All of it in
 * the creative inventory (client/src/ui/creative): the Painted tab, the Home tab, the Garden tab, and the
 * Modern City tab for the street things.
 *
 * Paint is a tint, not a texture: one light grey texture per material (painted planks, bricks, stucco,
 * stone bricks, a window frame, fabric...) is multiplied by one of the 16 paint colours (ids.ts
 * TINT_PAINT + colour, PAINT_RGB), so 16 colours of a material cost one atlas tile. Shapes (stairs, slabs,
 * walls, fences, furniture) carry the tint of their block.
 *
 * Block ids (fixed: saves keep them):
 *   3200 + (material * 16 + colour) * 16 + k    building materials (MATERIALS): stairs k 0-7 (facing * 2 + top),
 *                                               slab 8, top slab 9, double slab 10, wall / fence 11, block 12
 *   5008 + (kind * 16 + colour) * 4 + facing    furniture and things in 16 colours (KINDS; one that looks the
 *                                               same every way: facing 0 only)
 *   5776 + slot * 4 + facing                    street things (STREET)
 *   5840 + slot * 4 + facing                    garden things (GARDEN)
 */
import type { BlockData } from '../types.ts'
import { RENDER_LOW, RENDER_SHAPE, TINT_FOLIAGE, TINT_PAINT } from '../ids.ts'
import { COLORS } from './building.ts'
import { LAMP_COLORS } from './decor.ts'
import { SOFA, SOFA_COLLIDE, facesOf, turnFaces } from './city.ts'

const MATERIAL_BASE = 3200
const KIND_BASE = 5008
const STREET_BASE = 5776
const GARDEN_BASE = 5840

const cube = (t: string) => [t, t, t, t, t, t]
const shaped = { render: RENDER_SHAPE, opaque: false, lightOpacity: 0 }
const stone = { hardness: 1.5, tool: 'pickaxe' as const, sound: 'stone' as const }
const wood = { hardness: 2, tool: 'axe' as const, sound: 'wood' as const }
const metal = { hardness: 3, tool: 'pickaxe' as const, sound: 'stone' as const }
const glass = { hardness: 0.4, sound: 'glass' as const, loot: null }
const cloth = { hardness: 0.8, sound: 'leaf' as const }
const leafy = { hardness: 0.2, sound: 'leaf' as const }
const paint = (c: number) => TINT_PAINT + c

// ------------------------------------------------------------ building materials

type Material = {
  /** the block's name ('' : no block of its own, the shapes are made from `base`) */
  block: (c: string) => string
  /** the shapes' names start with this */
  prefix: (c: string) => string
  /** the texture (painted when `tinted`), or the texture of colour c */
  faces: (c: string) => string[]
  tinted: boolean
  extra: Partial<BlockData>
  /** the 12th shape: a wall, a fence, or none */
  side: 'wall' | 'fence' | null
  /** stairs and slabs */
  steps: boolean
}
const MATERIALS: Material[] = [
  { block: c => `${c}_painted_planks`, prefix: c => `${c}_painted_wood`, faces: () => cube('paint_planks'), tinted: true, extra: wood, side: 'fence', steps: true },
  { block: c => `${c}_painted_bricks`, prefix: c => `${c}_painted_brick`, faces: () => cube('paint_bricks'), tinted: true, extra: stone, side: 'wall', steps: true },
  { block: c => `${c}_stucco`, prefix: c => `${c}_stucco`, faces: () => cube('stucco'), tinted: true, extra: stone, side: 'wall', steps: true },
  { block: c => `${c}_stone_bricks`, prefix: c => `${c}_stone_brick`, faces: () => cube('paint_stone_bricks'), tinted: true, extra: stone, side: 'wall', steps: true },
  // the 16 concretes and tiles (their own colours): their stairs and slabs (and the concrete's walls)
  { block: () => '', prefix: c => `${c}_concrete`, faces: c => cube(`${c}_concrete`), tinted: false, extra: stone, side: 'wall', steps: true },
  { block: () => '', prefix: c => `${c}_tile`, faces: c => cube(`${c}_tiles`), tinted: false, extra: stone, side: null, steps: true },
  // a window: a painted frame and cross bars round clear glass (panes join up into a window wall)
  { block: () => '', prefix: c => `${c}_window`, faces: () => cube('paint_window'), tinted: true, extra: glass, side: null, steps: false }
]

const materialBlocks = (): BlockData[] =>
  MATERIALS.flatMap((m, mi) =>
    COLORS.flatMap((c, ci): BlockData[] => {
      const at = MATERIAL_BASE + (mi * 16 + ci) * 16
      const faces = m.faces(c)
      const look = { faces, ...(m.tinted ? { tint: paint(ci) } : {}), ...m.extra, category: 'building' as const }
      const out: BlockData[] = []
      const name = m.block(c)
      if (name) out.push({ id: at + 12, name, ...look })
      const pre = m.prefix(c)
      if (m.steps) {
        for (let facing = 0; facing < 4; facing++)
          for (let top = 0; top < 2; top++) out.push({ id: at + facing * 2 + top, name: `${pre}_stairs`, ...look, ...shaped, shape: { kind: 'stairs', facing, top: top === 1 } })
        out.push({ id: at + 8, name: `${pre}_slab`, ...look, ...shaped, shape: { kind: 'slab' }, merge: at + 10 })
        out.push({ id: at + 9, name: `${pre}_slab`, ...look, ...shaped, shape: { kind: 'slab', top: true }, merge: at + 10 })
        out.push({ id: at + 10, name: `${pre}_double_slab`, ...look, item: false, loot: null })
      }
      if (m.side) out.push({ id: at + 11, name: `${pre}_${m.side}`, ...look, ...shaped, shape: { kind: m.side } })
      // the window: one pane
      if (!m.steps && !m.side) out.push({ id: at, name: pre, ...look, ...shaped, shape: { kind: 'pane' } })
      return out
    })
  )

// ------------------------------------------------------------ furniture and things in 16 colours

type Kind = {
  name: (c: string) => string
  /** faces for north: front (south), side, top, back, bottom */
  faces: [string, string, string?, string?, string?]
  /** a shape of its own (chair, table, table lamp), else boxes */
  shape?: 'chair' | 'table' | 'table_lamp'
  boxes?: number[]
  collide?: number[]
  still?: boolean
  extra: Partial<BlockData>
  /** only these colours (the others exist already) */
  only?: readonly string[]
}
const ARMCHAIR = [2, 0, 3, 14, 2, 13, 3, 2, 4, 13, 7, 14, 1, 2, 3, 3, 10, 14, 13, 2, 3, 15, 10, 14, 1, 2, 1, 15, 16, 4]
const KINDS: Kind[] = [
  { name: c => `${c}_couch`, faces: ['fabric', 'fabric', 'fabric_top'], boxes: SOFA, collide: SOFA_COLLIDE, extra: { ...cloth, sound: 'wood' } },
  { name: c => `${c}_armchair`, faces: ['fabric', 'fabric', 'fabric_top'], boxes: ARMCHAIR, collide: [1, 0, 3, 15, 7, 14, 1, 2, 1, 15, 16, 4], extra: { ...cloth, sound: 'wood' } },
  // a chair to sit on and a table (the wooden ones' shapes), painted
  { name: c => `${c}_painted_chair`, faces: ['paint_planks', 'paint_planks'], shape: 'chair', extra: wood },
  { name: c => `${c}_painted_table`, faces: ['paint_planks', 'paint_planks'], shape: 'table', still: true, extra: wood },
  // curtains: hung at the back of the cell (put them in front of a window)
  { name: c => `${c}_curtains`, faces: ['curtain', 'curtain', 'curtain'], boxes: [0, 0, 0, 16, 16, 2], extra: { ...cloth, solid: false } },
  // a floor lamp: a foot, a pole, a shade that glows
  { name: c => `${c}_floor_lamp`, faces: ['lampshade', 'lampshade', 'lampshade_top'], boxes: [5, 0, 5, 11, 1, 11, 7, 1, 7, 9, 10, 9, 4, 10, 4, 12, 16, 12], collide: [5, 0, 5, 11, 16, 11], still: true, extra: { ...glass, light: 14 } },
  // table lamps in the colours there were none of (the table lamp's shape, its shade painted)
  { name: c => `${c}_table_lamp`, faces: ['lampshade', 'lampshade', 'lampshade_top'], shape: 'table_lamp', still: true, extra: { ...glass, light: 13, solid: false, support: 'solid' }, only: COLORS.filter(c => !(LAMP_COLORS as readonly string[]).includes(c)) },
  { name: c => `${c}_bean_bag`, faces: ['fabric', 'fabric', 'fabric_top'], boxes: [2, 0, 2, 14, 6, 14, 3, 6, 3, 13, 9, 12, 3, 6, 3, 13, 13, 6], still: true, extra: cloth },
  { name: c => `${c}_ottoman`, faces: ['fabric', 'fabric', 'fabric_top'], boxes: [2, 0, 2, 14, 1, 14, 1, 1, 1, 15, 8, 15], still: true, extra: cloth },
  // a garden or cafe parasol: a pole and a canopy (on a table it shades the table)
  { name: c => `${c}_parasol`, faces: ['parasol', 'parasol', 'parasol', 'parasol', 'parasol_under'], boxes: [7, 0, 7, 9, 12, 9, 0, 12, 0, 16, 13, 16, 2, 13, 2, 14, 15, 14, 5, 15, 5, 11, 16, 11], collide: [7, 0, 7, 9, 16, 9], still: true, extra: { ...cloth, solid: false } },
  // a shop's awning: stepped down and out from the wall at its back (hang it over a door or a window)
  { name: c => `${c}_awning`, faces: ['awning', 'awning', 'awning', 'awning', 'awning_under'], boxes: [0, 13, 0, 16, 16, 4, 0, 11, 4, 16, 14, 8, 0, 9, 8, 16, 12, 12, 0, 7, 12, 16, 10, 16], extra: { ...cloth, solid: false } },
  // a neon sign: glowing tubes on a dark board against the wall at its back
  { name: c => `${c}_neon_sign`, faces: ['neon_tubes', 'neon_side', 'neon_side'], boxes: [1, 3, 0, 15, 13, 2], extra: { ...glass, light: 11, solid: false } }
]

const kindBlocks = (): BlockData[] =>
  KINDS.flatMap((k, ki) =>
    COLORS.flatMap((c, ci): BlockData[] => {
      if (k.only && !k.only.includes(c)) return []
      const at = KIND_BASE + (ki * 16 + ci) * 4
      const [front, side, top = side, back = side, bottom = top] = k.faces
      const north = facesOf(front, side, top, back, bottom)
      return (k.still ? [0] : [0, 1, 2, 3]).map(
        (facing): BlockData => ({
          id: at + facing,
          name: k.name(c),
          faces: k.shape ? north : turnFaces(north, facing),
          ...shaped,
          ...(k.shape === 'chair' ? { shape: { kind: 'chair', facing } } : k.shape ? { shape: { kind: k.shape } } : { shape: { kind: 'boxes', facing }, boxes: k.boxes }),
          ...(k.collide ? { collide: k.collide } : {}),
          tint: paint(ci),
          category: 'misc',
          ...k.extra
        })
      )
    })
  )

// ------------------------------------------------------------ street and garden things

type Thing = {
  slot: number
  name: string
  faces: [string, string, string?, string?, string?]
  boxes?: number[]
  collide?: number[]
  still?: boolean
  extra?: Partial<BlockData>
}
const thingBlocks = (base: number, list: Thing[]): BlockData[] =>
  list.flatMap(t => {
    const [front, side, top = side, back = side, bottom = top] = t.faces
    const north = facesOf(front, side, top, back, bottom)
    return (t.still ? [0] : [0, 1, 2, 3]).map(
      (facing): BlockData => ({
        id: base + t.slot * 4 + facing,
        name: t.name,
        faces: turnFaces(north, facing),
        ...(t.boxes ? { ...shaped, shape: { kind: 'boxes' as const, facing }, boxes: t.boxes } : {}),
        ...(t.collide ? { collide: t.collide } : {}),
        category: 'misc',
        ...t.extra
      })
    )
  })

const STREET: Thing[] = [
  // a shop's display window: a big pane of clear glass in a dark frame (a whole block)
  { slot: 0, name: 'shop_window', faces: ['shop_window', 'shop_window'], still: true, extra: { ...glass, opaque: false, cullSame: true, lightOpacity: 0, category: 'building' } },
  { slot: 1, name: 'parking_meter', faces: ['parking_meter', 'metal_grey', 'metal_grey'], boxes: [7, 0, 7, 9, 10, 9, 5, 10, 6, 11, 16, 10], collide: [6, 0, 6, 10, 16, 10], extra: metal },
  { slot: 2, name: 'mailbox', faces: ['mailbox_front', 'mailbox_side', 'mailbox_side'], boxes: [7, 0, 7, 9, 8, 9, 4, 8, 3, 12, 15, 13], collide: [4, 0, 3, 12, 15, 13], extra: metal },
  { slot: 3, name: 'bollard', faces: ['bollard', 'bollard', 'metal_grey'], boxes: [6, 0, 6, 10, 12, 10], still: true, extra: metal },
  { slot: 4, name: 'bike_rack', faces: ['metal_grey', 'metal_grey', 'metal_grey'], boxes: [1, 0, 7, 3, 10, 9, 1, 9, 7, 15, 11, 9, 13, 0, 7, 15, 10, 9], collide: [1, 0, 7, 15, 11, 9], extra: metal },
  { slot: 5, name: 'vending_machine', faces: ['vending_front', 'vending_side', 'vending_side'], boxes: [1, 0, 2, 15, 16, 15], extra: { ...metal, light: 6 } },
  { slot: 6, name: 'cash_machine', faces: ['atm_front', 'metal_grey', 'metal_grey'], boxes: [2, 0, 3, 14, 16, 14], extra: metal }
]

const GARDEN: Thing[] = [
  // hedges: leafy walls (they join up like walls)
  { slot: 0, name: 'box_hedge', faces: ['oak_leaves', 'oak_leaves'], still: true, extra: { ...shaped, shape: { kind: 'wall' }, tint: TINT_FOLIAGE, ...leafy } },
  { slot: 1, name: 'flowering_hedge', faces: ['flowering_hedge', 'flowering_hedge'], still: true, extra: { ...shaped, shape: { kind: 'wall' }, ...leafy } },
  // garden paths: a little lower than the grass round them
  { slot: 2, name: 'gravel_path', faces: ['gravel', 'gravel'], still: true, extra: { render: RENDER_LOW, height: 15, opaque: false, hardness: 0.6, tool: 'shovel', sound: 'sand', category: 'building' } },
  { slot: 3, name: 'paver_path', faces: ['pavers', 'pavers'], still: true, extra: { render: RENDER_LOW, height: 15, opaque: false, ...stone, category: 'building' } },
  // stepping stones: flat stones lying in the grass (a carpet-thin layer)
  { slot: 4, name: 'stepping_stones', faces: ['stepping_stones', 'stepping_stones'], still: true, extra: { ...shaped, shape: { kind: 'carpet' }, ...stone, support: 'solid' } },
  { slot: 5, name: 'bird_bath', faces: ['smooth_stone', 'smooth_stone', 'bird_bath_top'], boxes: [6, 0, 6, 10, 8, 10, 2, 8, 2, 14, 11, 14], still: true, extra: stone },
  // a trellis with climbing roses (joins up like a pane)
  { slot: 6, name: 'trellis', faces: ['trellis', 'trellis'], still: true, extra: { ...shaped, shape: { kind: 'pane' }, ...wood } },
  { slot: 7, name: 'garden_gnome', faces: ['gnome_front', 'gnome_side', 'gnome_top', 'gnome_side', 'gnome_side'], boxes: [5, 0, 6, 11, 6, 10, 6, 6, 6, 10, 9, 10, 6, 9, 6, 10, 13, 10], extra: stone },
  { slot: 8, name: 'house_plant', faces: ['planter_side', 'planter_side', 'planter_top'], boxes: [4, 0, 4, 12, 6, 12], still: true, extra: { ...wood, cross: { texture: 'house_plant', inset: 0, y0: 5, y1: 16 } } }
]

export const PAINT_BLOCKS: BlockData[] = [...materialBlocks(), ...kindBlocks(), ...thingBlocks(STREET_BASE, STREET), ...thingBlocks(GARDEN_BASE, GARDEN)]

// ------------------------------------------------------------ the creative inventory's tabs (in this order)

/** the Painted tab: material by material, each in its 16 colours */
export const PAINTED_ITEMS: string[] = MATERIALS.flatMap(m => {
  const kinds = [...(m.block('white') ? [(c: string) => m.block(c)] : []), ...(m.steps ? [(c: string) => `${m.prefix(c)}_stairs`, (c: string) => `${m.prefix(c)}_slab`] : []), ...(m.side ? [(c: string) => `${m.prefix(c)}_${m.side}`] : []), ...(!m.steps && !m.side ? [(c: string) => m.prefix(c)] : [])]
  return kinds.flatMap(k => COLORS.map(c => k(c)))
})
/** the Home tab: each kind in its colours */
export const HOME_ITEMS: string[] = KINDS.filter(k => !/parasol|awning|neon/.test(k.name('white'))).flatMap(k => COLORS.filter(c => !k.only || k.only.includes(c)).map(c => k.name(c)))
/** to the Modern City tab: the street things, awnings, neon signs */
export const STREET_ITEMS: string[] = [
  ...STREET.map(t => t.name),
  ...COLORS.map(c => `${c}_awning`),
  ...COLORS.map(c => `${c}_neon_sign`)
]
/** the Garden tab: hedges, paths, garden things, parasols */
export const GARDEN_ITEMS: string[] = [...GARDEN.map(t => t.name), ...COLORS.map(c => `${c}_parasol`)]
