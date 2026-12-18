/**
 * Players' asks (2026-12): the Skylands, green islands floating over a sea of clouds in full daylight,
 * reached through a Sky Gate. Their pale skystone holds skymond, a white-blue gem: its tools are the
 * fastest, and a full set of its armour glides and falls softly (no flying in Survival: the user,
 * 2026-12-14). The realm itself: sim/skylands.ts.
 */
import { B, RENDER_CROSS } from '../ids.ts'
import { cube } from '../templates.ts'
import type { BlockData, ItemData, LootTable } from '../types.ts'

export const SKY_BLOCKS: BlockData[] = [
  { id: B.skystone, name: 'skystone', faces: cube('skystone'), hardness: 1.5, tool: 'pickaxe', requires: 'wood', sound: 'stone' },
  { id: B.skystone_bricks, name: 'skystone_bricks', faces: cube('skystone_bricks'), hardness: 1.5, tool: 'pickaxe', requires: 'wood', sound: 'stone' },
  { id: B.skymond_ore, name: 'skymond_ore', faces: cube('skymond_ore'), hardness: 3, tool: 'pickaxe', requires: 'iron', light: 3, loot: 'drop/skymond', sound: 'stone' },
  { id: B.skymond_block, name: 'skymond_block', faces: cube('skymond_block'), hardness: 5, tool: 'pickaxe', requires: 'iron', light: 5, sound: 'glass' },
  // the Sky Gate: right-click to cross between the world and the Skylands' first island (and back to spawn)
  { id: B.sky_gate, name: 'sky_gate', faces: cube('sky_gate'), light: 11, hardness: 25, tool: 'pickaxe', requires: 'iron', category: 'misc' },
  // a cloud: soft to stand on, and nobody is hurt falling onto one (client control)
  { id: B.cloud_block, name: 'cloud_block', faces: cube('cloud_block'), opaque: false, cullSame: true, lightOpacity: 0, hardness: 0.2, sound: 'leaf', category: 'building' },
  { id: B.skybloom, name: 'skybloom', faces: cube('skybloom'), render: RENDER_CROSS, opaque: false, solid: false, lightOpacity: 0, light: 5, support: 'solid', hardness: 0, sound: 'grass', category: 'misc' }
]

export const SKY_ITEMS: ItemData[] = [{ id: 'skymond', name: 'Skymond', category: 'misc' }]

export const SKY_LOOT: LootTable[] = [
  { id: 'drop/skymond', entries: [{ item: 'skymond' }] }
]
