/**
 * What runs in a room (WorldRoom): a BedWars match (rooms/bedwars.ts) or the lobby (rooms/lobby.ts). The
 * room owns the connections, the players' inventories, the world and the simulation; it asks the game
 * whether an action is allowed and tells it what happened.
 */
export type Spot = { x: number; y: number; z: number }

export interface RoomGame {
  /** a player came in (their browser is not listening yet), and their browser listens now (after the welcome) */
  join(id: string): void
  hello(id: string): void
  /** a player left (before their room state goes); dropped: not by the Leave button */
  leave(id: string, dropped?: boolean): void
  /** the same player (by identity) opened the game again: their place goes to the new connection */
  handOver(oldId: string, newId: string): void
  /** where a player (re)starts now */
  spawnFor(id: string): Spot
  tick(dt: number): void

  buy(id: string, index: number): void
  buyUpgrade(id: string, uid: string): void
  mayOpenChest(id: string, x: number, y: number, z: number): boolean
  /** a bed broken: true when it was an enemy's (both halves go); else refused */
  breakBed(id: string, x: number, y: number, z: number): boolean
  mayBreak(id: string, x: number, y: number, z: number): boolean
  broke(id: string, block: number): void
  mayPlace(id: string, x: number, y: number, z: number): boolean
  placed(id: string, x: number, y: number, z: number, block: number): void
  /** may player `id` be hurt now? */
  canBeHit(id: string): boolean
  died(id: string): void
  pickedUp(id: string, item: string, count: number): void
  /** are the two on the same team (their blows do nothing to each other)? */
  sameTeam(id: string, other: string): boolean
  /** a thrown item: the game flies it; true: it flew (used up) */
  thrown(id: string, item: string, fx: number, fy: number, fz: number, ux: number, uy: number, uz: number): boolean
  /** a private room's host pressed Start, or changed the match type (team size, teams), the bots or the map (anyone else: nothing) */
  hostStart(id: string): void
  hostSettings(id: string, team: unknown, bots: unknown, map: unknown, teams?: unknown): void
}
