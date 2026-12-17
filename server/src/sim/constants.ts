/**
 * World constants shared by the server, the browser and the mesher worker.
 * Block coordinates follow Minecraft: block (x, y, z) fills [x, x+1) x [y, y+1) x [z, z+1).
 */
export const CHUNK = 16
export const HEIGHT = 128
export const SEA_LEVEL = 32
/** cells carved below this y fill with lava */
export const LAVA_LEVEL = 5

export const PLAYER_HEIGHT = 1.8
export const PLAYER_HALF_WIDTH = 0.3
/** camera height above the feet (Java 1.62) */
export const EYE_HEIGHT = 1.62
/** camera height while sneaking */
export const SNEAK_EYE_HEIGHT = 1.32

/** what a player is doing, as others see it (PlayerState.act, bit flags) */
export const ACT_SNEAK = 1
export const ACT_SPRINT = 2
/** holding the mine button: the arm keeps swinging */
export const ACT_MINE = 4
/** eating or drinking */
export const ACT_EAT = 8
/** drawing a bow */
export const ACT_BOW = 16
/** a shield held up */
export const ACT_GUARD = 32
/** sitting on a chair (decoration, 2026-12) */
export const ACT_SIT = 64
/** just hurt (any harm: a blow, an arrow, a fall, fire): others see them flash red for a moment */
export const ACT_HURT = 128
export const ACT_MASK = 255

/** one full day/night cycle in seconds (Java: 20 minutes) */
export const DAY_LENGTH = 1200
