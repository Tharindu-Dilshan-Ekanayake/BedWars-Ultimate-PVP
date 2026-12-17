/**
 * A light carried in the hand (a torch, a lantern, glowstone... in either hand) lights the ground and
 * walls round its holder, moving with them, a little flickering: the terrain shader (material.ts)
 * takes the brighter of a block's own light and this, per pixel, out to about 11 blocks (most of
 * the block's own glow: a placed torch still lights more). Up to 4 at once: your own and the nearest
 * other players' (LOW: only your own). Cost: one uniform array, a few lines in the fragment shader
 * only while someone near holds a light; no draw calls, nothing allocated per frame.
 */
import { BLOCK_DEFS, LIGHT_EMIT } from '../../../server/src/sim/blocks.ts'
import { terrainUniforms } from './material'

export const MAX_HELD_LIGHTS = 4
/** a held light glows this share of the block's own level (a torch 14 -> about 11) */
export const HELD_SHARE = 0.8

const glowById = new Map<string, number>()
/** how bright an item glows when held (its block's light level, 0-15; 0: it doesn't) */
export const heldGlow = (id: string | null | undefined) => {
  if (!id) return 0
  let g = glowById.get(id)
  if (g === undefined) {
    g = 0
    for (const d of BLOCK_DEFS)
      if (d && d.name === id) {
        g = LIGHT_EMIT[d.id]
        break
      }
    glowById.set(id, g)
  }
  return g
}

/** x, y, z, level per light, packed (the uniform's own array: three uploads it without copying) */
const lights = terrainUniforms.uHeld.value as Float32Array
let count = 0
let limit = MAX_HELD_LIGHTS
let clock = 0

/** start this frame's lights (max: how many the quality preset allows) */
export const beginHeldLights = (dt: number, max: number) => {
  count = 0
  limit = Math.min(MAX_HELD_LIGHTS, max)
  clock += dt
}

/** someone at (x, y, z) holds items glowing `glow` (the brighter hand); seed: their own flicker */
export const addHeldLight = (x: number, y: number, z: number, glow: number, seed = 0) => {
  if (glow <= 0 || count >= limit) return
  const flicker = Math.sin(clock * 9.1 + seed) * 0.18 + Math.sin(clock * 23.7 + seed * 2.3) * 0.12
  const i = count++ * 4
  lights[i] = x
  lights[i + 1] = y
  lights[i + 2] = z
  lights[i + 3] = glow * HELD_SHARE + flicker
}

export const heldLightCount = () => count

/** the frame's lights to the shader */
export const endHeldLights = () => {
  terrainUniforms.uHeldN.value = count
}
