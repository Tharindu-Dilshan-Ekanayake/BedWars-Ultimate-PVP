/**
 * The lobby room's game (sim/lobby.ts has the island and its portals): players walk round, chat and
 * walk into a portal (or pick a match type in the lobby menu), which their browser turns into a join of
 * that match type's room. Nothing is broken, built, bought or hurt here. Every few seconds the signs before
 * the portals are written again with how many play each match type on this server and how many wait for
 * one, and the menu's counts with them (the room state's signs and counts: every browser in the lobby gets them;
 * the waiting ones too, for Quick Play).
 */
import { matchMaker } from 'colyseus'
import type Inventory from '../sim/inventory.ts'
import { LOBBY_SPAWN, portalSignKey } from '../sim/lobby.ts'
import { LOBBY_ROOM, MODES, waitingKey } from '../sim/modes.ts'
import { packSign } from '../sim/signs.ts'
import type { RoomGame, Spot } from './game.ts'

/** what the lobby needs of the room */
export type LobbyHost = {
  inv(id: string): Inventory | null
  invChanged(id: string): void
  setSpawn(id: string, at: Spot): void
  /** the room state's signs ("x,y,z" -> packed lines) and the menu's counts (a match type's id, or 'lobby' -> players) */
  signs: { get(key: string): string | undefined; set(key: string, value: string): unknown }
  counts: { get(key: string): number | undefined; set(key: string, value: number): unknown }
}

/** the signs' counts are asked for this often (s) */
const COUNT_EVERY = 2

export class LobbyGame implements RoomGame {
  constructor(private host: LobbyHost) {}

  private countTimer = COUNT_EVERY
  private counting = false

  /** in with nothing in their hands, on the plaza */
  join(id: string) {
    const inv = this.host.inv(id)
    if (inv) {
      inv.clear()
      inv.effects = {}
      this.host.invChanged(id)
    }
    this.host.setSpawn(id, this.spawnFor())
    // (the signs are written again soon: the newcomer sees fresh counts)
    this.countTimer = Math.max(this.countTimer, COUNT_EVERY - 0.3)
  }
  hello() {}
  leave() {}
  handOver() {}
  spawnFor(): Spot {
    return { ...LOBBY_SPAWN }
  }

  tick(dt: number) {
    if ((this.countTimer += dt) < COUNT_EVERY || this.counting) return
    this.countTimer = 0
    this.counting = true
    void this.writeSigns().finally(() => (this.counting = false))
  }

  /** each match type's players on this server: in a match (its room private while it runs) and waiting */
  private async writeSigns() {
    for (let i = 0; i < MODES.length; i++) {
      const mode = MODES[i]
      let playing = 0
      let waiting = 0
      try {
        for (const r of await matchMaker.query({ name: mode.room })) {
          if (r.private) playing += r.clients
          else waiting += r.clients
        }
      } catch {
        // (the matchmaker's driver did not answer: the counts stay as they were)
        continue
      }
      const text = packSign([mode.name, `${mode.teams} teams of ${mode.team}`, `${playing} playing`, `${waiting} waiting`])
      const key = portalSignKey(i)
      if (this.host.signs.get(key) !== text) this.host.signs.set(key, text)
      this.count(mode.id, playing + waiting)
      // (Quick Play in the lobby menu puts a player where most wait: ui/modeMenu.ts)
      this.count(waitingKey(mode.id), waiting)
    }
    try {
      let inLobbies = 0
      for (const r of await matchMaker.query({ name: LOBBY_ROOM })) inLobbies += r.clients
      this.count('lobby', inLobbies)
    } catch {
      // (as above)
    }
  }
  private count(key: string, n: number) {
    const v = Math.min(65535, n)
    if (this.host.counts.get(key) !== v) this.host.counts.set(key, v)
  }

  buy() {}
  buyUpgrade() {}
  mayOpenChest() {
    return false
  }
  breakBed() {
    return false
  }
  mayBreak() {
    return false
  }
  broke() {}
  mayPlace() {
    return false
  }
  placed() {}
  canBeHit() {
    return false
  }
  died() {}
  pickedUp() {}
  sameTeam() {
    return false
  }
  thrown() {
    return false
  }
  hostStart() {}
  hostSettings() {}
}
