/**
 * The local player's status effects at work (content phase 9). The effects themselves come with the
 * inventory (the server's in multiplayer); here the browser, which simulates the player's own health,
 * runs the ones that touch it: Regeneration, Poison (never below half a heart), Withering, Hunger,
 * Burning (not in water or with Fire Ward), Absorption's golden hearts, and the instant ones (Healing,
 * Harming, Saturation) when a potion is drunk or splashes. Movement, mining and the eyes read the
 * levels directly (control, sky). No allocation per frame.
 */
import type Survival from '../survival'
import type Inventory from '../inventory'
import { effectLevel, tickSeconds, absorptionHealth } from '../../../server/src/sim/effects.ts'
import { fireproofSet } from '../../../server/src/sim/enchant.ts'

export default class LocalEffects {
  constructor(inventory: Inventory, survival: Survival, now: () => number, inWater: () => boolean) {
    this.inventory = inventory
    this.survival = survival
    this.now = now
    this.inWater = inWater
  }

  inventory: Inventory
  survival: Survival
  now: () => number
  inWater: () => boolean
  private regen = 0
  private poison = 0
  private wither = 0
  private burn = 0
  /** the Absorption effect whose golden hearts were given (its end time) */
  private absorbedFor = -1

  /** the level of an effect right now */
  level(id: string) {
    return effectLevel(this.inventory.effects, id, this.now())
  }

  /** is the player burning (the screen shows flames)? Not in water, with Fire Resistance or a full cinderinum set */
  get burning() {
    return this.level('burning') > 0 && this.level('fire_resistance') === 0 && !this.inWater() && !fireproofSet(this.inventory.equip)
  }

  tick(dt: number) {
    const s = this.survival
    if (s.dead) return
    const fx = this.inventory.effects
    const now = this.now()
    const r = effectLevel(fx, 'regeneration', now)
    if (r && s.health < 20 && (this.regen -= dt) <= 0) {
      this.regen = tickSeconds('regeneration', r)
      s.heal(1)
    }
    const p = effectLevel(fx, 'poison', now)
    if (p && (this.poison -= dt) <= 0) {
      this.poison = tickSeconds('poison', p)
      if (s.health > 1) s.damage(1)
    }
    const w = effectLevel(fx, 'wither', now)
    if (w && (this.wither -= dt) <= 0) {
      this.wither = tickSeconds('wither', w)
      s.damage(1)
    }
    const h = effectLevel(fx, 'hunger', now)
    if (h) s.exhaust(0.1 * h * dt)
    if (this.burning && (this.burn -= dt) <= 0) {
      this.burn = 1
      s.damage(1)
    }
    // golden hearts once per Absorption; gone when it ends
    const a = fx.absorption
    if (a && a.t > now) {
      if (a.t !== this.absorbedFor) {
        this.absorbedFor = a.t
        s.absorb = absorptionHealth(a.a + 1)
      }
    } else if (this.absorbedFor !== -1) {
      this.absorbedFor = -1
      s.absorb = 0
    }
  }

  /** an instant effect: Healing / Harming (amount in health), Saturation */
  instant(effect: string, amount: number) {
    const s = this.survival
    if (effect === 'instant_health') s.heal(amount)
    else if (effect === 'instant_damage') s.damage(amount)
    else if (effect === 'saturation') s.eat({ hunger: Math.round(amount / 4), saturation: amount / 2 })
  }
}
