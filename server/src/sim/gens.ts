/**
 * World generation "versions": each travels with the room's state to the browser's terrain worker,
 * which builds the same land from it.
 *
 * Retired numbers, never give them to anything else: 100 (One Block's empty world) and 101 (the Build
 * Ground), both removed 2026-12-17 when the game became BedWars only.
 */
/**
 * BedWars (bedwars.ts): four team islands, diamond islands and a middle island over the void, the same
 * map in every room (no seed). Nothing under y = 0: a fall goes into the void.
 */
export const GEN_BEDWARS = 102
/**
 * The lobby (lobby.ts): a small island over the void with a portal for each match type, the same in
 * every room. Nothing under y = 0, like BedWars.
 */
export const GEN_LOBBY = 103
