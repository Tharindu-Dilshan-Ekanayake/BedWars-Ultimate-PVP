/** tiles per row of the block atlas (512 px atlas of 16 px tiles: up to 1024 textures). Its own module:
 *  the main thread needs only this number from the mesher, which runs in the terrain worker */
export const ATLAS_TILES = 32
