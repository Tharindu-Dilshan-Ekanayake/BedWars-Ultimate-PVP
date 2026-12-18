/**
 * Content phase 11: circuits (spark dust, its wire, torches, levers, buttons, pressure plates, relays,
 * gauges, lamps), pistons, watchers, machines (launcher, dropper, funnel, crafter), rails and carts.
 * Block id encodings: content/ids.ts.
 *
 * The game is BedWars only (2026-12-17): these blocks and items stay in the catalog (their ids and
 * textures), but nothing in a match makes or uses them.
 */
import { B, RENDER_SHAPE, RENDER_TORCH } from '../ids.ts'
import { FACING_FACE, OPPOSITE_FACE } from '../templates.ts'
import type { BlockData, ItemData, LootTable } from '../types.ts'

/** 6-way facings (n e s w up down) -> the face index their front is on */
export const FACE6 = [...FACING_FACE, 2, 3]
const R = 'redstone' as const
/** see-through shapes: light passes, neighbours stay drawn */
const shaped = { render: RENDER_SHAPE, opaque: false, lightOpacity: 0 }

/** faces of a 6-way block: front, back, the rest side (up / down facing: front and back on top and bottom) */
const faces6 = (f: number, front: string, side: string, back: string, top = side, bottom = top) => {
  const out = [side, side, top, bottom, side, side]
  if (f >= 4) {
    out[2] = side
    out[3] = side
  }
  out[FACE6[f]] = front
  out[OPPOSITE_FACE[FACE6[f]]] = back
  return out
}
const F4 = [0, 1, 2, 3]
const F6 = [0, 1, 2, 3, 4, 5]

/** a lever or button family: 4 wall placements (attached n e s w), 4 floor facings, each off / on */
const switches = (base: number, name: string, tex: string, kind: 'lever' | 'button', hardness: number, label?: string): BlockData[] =>
  [0, 1, 2, 3, 4, 5, 6, 7].flatMap(place =>
    [0, 1].map(on => ({
      id: base + place * 2 + on,
      name,
      label,
      faces: [tex, tex, tex, tex, tex, tex],
      ...shaped,
      solid: false,
      shape: { kind, facing: place & 3, top: place >= 4, open: on === 1 },
      support: place < 4 ? ('wall' as const) : ('solid' as const),
      attach: place < 4 ? place : undefined,
      toggle: kind === 'lever' ? base + place * 2 + (1 - on) : on ? undefined : base + place * 2 + 1,
      hardness,
      sound: (tex.includes('planks') ? 'wood' : 'stone') as 'wood' | 'stone',
      item: place === 4 && on === 0,
      category: R
    }))
  )

/** rails: 10 shapes (plain) or 6 shapes (straight and rising) x off / on */
const RAIL_TEX = ['rail_ns', 'rail_ew', 'rail_ew', 'rail_ew', 'rail_ns', 'rail_ns', 'rail_curve_se', 'rail_curve_sw', 'rail_curve_nw', 'rail_curve_ne']
const railFaces = (t: string) => ['rail_side', 'rail_side', t, 'rail_side', 'rail_side', 'rail_side']
const specialRails = (base: number, name: string, tex: string): BlockData[] =>
  F6.flatMap(s =>
    [0, 1].map(on => ({
      id: base + s * 2 + on,
      name,
      faces: railFaces(`${tex}_${on ? 'on' : 'off'}_${s === 1 || s === 2 || s === 3 ? 'ew' : 'ns'}`),
      ...shaped,
      solid: false,
      shape: { kind: 'rail' as const, level: s, open: on === 1 },
      support: 'solid' as const,
      hardness: 0.7,
      tool: 'pickaxe' as const,
      sound: 'stone' as const,
      item: s === 0 && on === 0,
      category: R
    }))
  )

/** machines that face 6 ways and remember a trigger (on): launcher, dropper, crafter */
const machine6 = (base: number, name: string, front: string, side: string, top: string, back: string, hardness: number, frontOn = front): BlockData[] =>
  F6.flatMap(f =>
    [0, 1].map(on => ({
      id: base + f * 2 + on,
      name,
      faces: faces6(f, on ? frontOn : front, side, back, top, back === top ? top : 'machine_bottom'),
      hardness,
      tool: 'pickaxe' as const,
      requires: 'wood' as const,
      sound: 'stone' as const,
      item: f === 2 && on === 0,
      category: R
    }))
  )

export const CIRCUIT_BLOCKS: BlockData[] = [
  // spark wire: power 0..15 (dust on the ground; it climbs one block up the side of a block)
  ...Array.from({ length: 16 }, (_, p) => ({
    id: B.spark_wire_0 + p,
    name: 'spark_wire',
    faces: Array(6).fill(`spark_wire_${p === 0 ? 0 : p < 6 ? 1 : p < 11 ? 2 : 3}`),
    ...shaped,
    solid: false,
    shape: { kind: 'wire' as const, level: p },
    support: 'solid' as const,
    hardness: 0,
    sound: 'stone' as const,
    item: false,
    loot: 'drop/spark_dust'
  })),
  { id: B.spark_block, name: 'spark_block', faces: Array(6).fill('spark_block'), hardness: 5, tool: 'pickaxe', requires: 'wood', category: R },
  // spark torches: on a block or on a wall; lit unless the block they are on is powered
  { id: B.spark_torch, name: 'spark_torch', faces: Array(6).fill('spark_torch'), render: RENDER_TORCH, opaque: false, solid: false, lightOpacity: 0, light: 7, support: 'solid', hardness: 0, sound: 'wood', category: R },
  { id: B.spark_torch_off, name: 'spark_torch', faces: Array(6).fill('spark_torch_off'), render: RENDER_TORCH, opaque: false, solid: false, lightOpacity: 0, support: 'solid', hardness: 0, sound: 'wood', item: false },
  ...F4.flatMap(f => [
    { id: B.wall_spark_torch_n + f, name: 'spark_torch', faces: Array(6).fill('spark_torch'), render: RENDER_TORCH, opaque: false, solid: false, lightOpacity: 0, light: 7, support: 'wall' as const, attach: f, hardness: 0, sound: 'wood' as const, item: false },
    { id: B.wall_spark_torch_off_n + f, name: 'spark_torch', faces: Array(6).fill('spark_torch_off'), render: RENDER_TORCH, opaque: false, solid: false, lightOpacity: 0, support: 'wall' as const, attach: f, hardness: 0, sound: 'wood' as const, item: false }
  ]),
  ...switches(B.lever_0, 'lever', 'lever', 'lever', 0.5),
  ...switches(B.stone_button_0, 'stone_button', 'stone', 'button', 0.5),
  ...switches(B.wood_button_0, 'wood_button', 'oak_planks', 'button', 0.5, 'Wooden Button'),
  ...[0, 1].flatMap(down => [
    { id: B.stone_plate + down, name: 'stone_plate', label: 'Stone Pressure Plate', faces: Array(6).fill('stone'), ...shaped, solid: false, shape: { kind: 'plate' as const, open: down === 1 }, support: 'solid' as const, hardness: 0.5, tool: 'pickaxe' as const, sound: 'stone' as const, item: down === 0, category: R },
    { id: B.wood_plate + down, name: 'wood_plate', label: 'Wooden Pressure Plate', faces: Array(6).fill('oak_planks'), ...shaped, solid: false, shape: { kind: 'plate' as const, open: down === 1 }, support: 'solid' as const, hardness: 0.5, tool: 'axe' as const, sound: 'wood' as const, item: down === 0, category: R }
  ]),
  // relay: passes power one way after 1..4 steps (right-click: the delay); gauge: compares or subtracts (right-click: the mode)
  ...F4.flatMap(f =>
    [1, 2, 3, 4].flatMap(delay =>
      [0, 1].map(on => {
        const id = B.relay_0 + f * 8 + (delay - 1) * 2 + on
        return {
          id,
          name: 'relay',
          faces: [on ? 'relay_side_on' : 'relay_side', on ? 'relay_side_on' : 'relay_side', 'relay_top', 'smooth_stone', on ? 'relay_side_on' : 'relay_side', on ? 'relay_side_on' : 'relay_side'],
          ...shaped,
          shape: { kind: 'relay' as const, facing: f, level: delay, open: on === 1 },
          support: 'solid' as const,
          toggle: B.relay_0 + f * 8 + (delay % 4) * 2 + on,
          hardness: 0,
          sound: 'stone' as const,
          item: f === 0 && delay === 1 && on === 0,
          category: R
        }
      })
    )
  ),
  ...F4.flatMap(f =>
    [0, 1].flatMap(sub =>
      [0, 1].map(on => ({
        id: B.gauge_0 + f * 4 + sub * 2 + on,
        name: 'gauge',
        faces: [on ? 'relay_side_on' : 'relay_side', on ? 'relay_side_on' : 'relay_side', 'gauge_top', 'smooth_stone', on ? 'relay_side_on' : 'relay_side', on ? 'relay_side_on' : 'relay_side'],
        ...shaped,
        shape: { kind: 'relay' as const, facing: f, level: 0, top: sub === 1, open: on === 1 },
        support: 'solid' as const,
        toggle: B.gauge_0 + f * 4 + (1 - sub) * 2 + on,
        hardness: 0,
        sound: 'stone' as const,
        item: f === 0 && sub === 0 && on === 0,
        category: R
      }))
    )
  ),
  { id: B.spark_lamp, name: 'spark_lamp', faces: Array(6).fill('spark_lamp'), hardness: 0.3, sound: 'glass', category: R },
  { id: B.spark_lamp + 1, name: 'spark_lamp', faces: Array(6).fill('spark_lamp_on'), hardness: 0.3, sound: 'glass', light: 15, item: false },
  // pistons: a full block; extended, the base is a shape and the head stands in front
  ...[0, 1].flatMap(sticky =>
    F6.flatMap(f =>
      [0, 1].map(ext => ({
        id: (sticky ? B.sticky_piston_0 : B.piston_0) + f * 2 + ext,
        name: sticky ? 'sticky_piston' : 'piston',
        faces: faces6(f, ext ? 'piston_inner' : sticky ? 'piston_top_sticky' : 'piston_top', 'piston_side', 'piston_bottom'),
        ...(ext ? { ...shaped, shape: { kind: 'piston' as const, facing: f } } : {}),
        hardness: 1.5,
        tool: 'pickaxe' as const,
        sound: 'stone' as const,
        item: f === 4 && ext === 0,
        category: R
      }))
    )
  ),
  ...F6.flatMap(f =>
    [0, 1].map(sticky => ({
      id: B.piston_head_0 + f * 2 + sticky,
      name: sticky ? 'sticky_piston' : 'piston',
      faces: faces6(f, sticky ? 'piston_top_sticky' : 'piston_top', 'piston_side', 'piston_top'),
      ...shaped,
      shape: { kind: 'piston_head' as const, facing: f },
      hardness: 1.5,
      tool: 'pickaxe' as const,
      sound: 'stone' as const,
      item: false,
      loot: null
    }))
  ),
  // watcher: looks ahead; a change there sends a short pulse out of its back
  ...F6.flatMap(f =>
    [0, 1].map(on => ({
      id: B.watcher_0 + f * 2 + on,
      name: 'watcher',
      faces: faces6(f, 'watcher_face', 'watcher_side', on ? 'watcher_back_on' : 'watcher_back', 'watcher_top'),
      hardness: 3,
      tool: 'pickaxe' as const,
      requires: 'wood' as const,
      sound: 'stone' as const,
      item: f === 0 && on === 0,
      category: R
    }))
  ),
  ...machine6(B.launcher_0, 'launcher', 'launcher_front', 'machine_side', 'machine_top', 'machine_top', 3.5),
  ...machine6(B.dropper_0, 'dropper', 'dropper_front', 'machine_side', 'machine_top', 'machine_top', 3.5),
  ...machine6(B.crafter_0, 'crafter', 'crafter_front', 'crafter_side', 'crafter_top', 'crafter_bottom', 1.5, 'crafter_front_on'),
  // funnel: takes items in at the top, passes them on through its spout (down or to a side)
  ...[0, 1, 2, 3, 4].map(f => ({
    id: B.funnel_0 + f,
    name: 'funnel',
    faces: ['funnel_side', 'funnel_side', 'funnel_top', 'funnel_side', 'funnel_side', 'funnel_side'],
    ...shaped,
    shape: { kind: 'funnel' as const, facing: f === 0 ? 0 : f - 1, top: f === 0 },
    hardness: 3,
    tool: 'pickaxe' as const,
    requires: 'wood' as const,
    sound: 'stone' as const,
    item: f === 0,
    category: R
  })),
  // rails
  ...RAIL_TEX.map((t, s) => ({
    id: B.rail_0 + s,
    name: 'rail',
    faces: railFaces(t),
    ...shaped,
    solid: false,
    shape: { kind: 'rail' as const, level: s },
    support: 'solid' as const,
    hardness: 0.7,
    tool: 'pickaxe' as const,
    sound: 'stone' as const,
    item: s === 0,
    category: R
  })),
  ...specialRails(B.powered_rail_0, 'powered_rail', 'powered_rail'),
  ...specialRails(B.detector_rail_0, 'detector_rail', 'detector_rail'),
  ...specialRails(B.activator_rail_0, 'activator_rail', 'activator_rail')
]

export const CIRCUIT_ITEMS: ItemData[] = [
  { id: 'spark_dust', name: 'Spark Dust', category: R, places: B.spark_wire_0 },
  { id: 'minecart', name: 'Cart', category: R, stack: 1 },
  { id: 'chest_minecart', name: 'Cart with Chest', category: R, stack: 1 },
  { id: 'funnel_minecart', name: 'Cart with Funnel', category: R, stack: 1 }
]

export const CIRCUIT_LOOT: LootTable[] = [
  { id: 'drop/spark_dust', entries: [{ item: 'spark_dust' }] }
]

