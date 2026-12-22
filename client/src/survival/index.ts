/**
 * Survival stats: health, hunger, saturation and exhaustion with Java
 * Edition's rules (normal difficulty; a Peaceful world: hunger stays full, health comes back), fall
 * damage (70 % gentler than Java's: BALANCE.player.fallDamage) and death.
 */
import { BALANCE } from '../../../server/src/sim/content/data/balance.ts'

export const MAX_HEALTH = 20
export const MAX_HUNGER = 20
/** peaceful: seconds per hunger point back, and per half heart (unless healEvery says) */
const PEACEFUL_FEED_EVERY = 1
const PEACEFUL_HEAL_EVERY = 1.5

export default class Survival {
  health = MAX_HEALTH
  hunger = MAX_HUNGER
  saturation = 5
  exhaustion = 0
  dead = false
  /** extra health from Absorption (golden hearts): taken first */
  absorb = 0
  /**
   * a Peaceful world (the world sets it): hunger never falls (it fills back up) and health comes back
   * on its own, fed or not; falls, fire, lava and drowning still hurt
   */
  peaceful = false
  /** with peaceful: seconds per half heart back (null: PEACEFUL_HEAL_EVERY; BedWars sets its own) */
  healEvery: number | null = null

  private regenTimer = 0
  private feedTimer = 0
  private starveTimer = 0
  private hurtTimer = 0
  private listeners = new Set<() => void>()
  onDeath: (() => void) | null = null
  onHurt: ((amount: number) => void) | null = null

  onChange(cb: () => void) {
    this.listeners.add(cb)
    return () => {
      this.listeners.delete(cb)
    }
  }
  private changed() {
    for (const cb of this.listeners) cb()
  }

  /** Java exhaustion costs */
  exhaust(amount: number) {
    this.exhaustion += amount
  }

  damage(amount: number) {
    if (this.dead || amount <= 0) return
    // brief invulnerability like Java's hurt cooldown (0.5 s)
    if (this.hurtTimer > 0) return
    this.hurtTimer = 0.5
    if (this.absorb > 0) {
      const soak = Math.min(this.absorb, amount)
      this.absorb -= soak
      amount -= soak
    }
    this.health = Math.max(0, this.health - amount)
    this.onHurt?.(amount)
    this.changed()
    if (this.health <= 0) {
      this.dead = true
      this.onDeath?.()
    }
  }

  /** just hurt (the first 0.4 s of the hurt cooldown): others see this player flash red (ACT_HURT) */
  get hurtFlash() {
    return this.hurtTimer > 0.1
  }

  heal(amount: number) {
    if (this.dead) return
    this.health = Math.min(MAX_HEALTH, this.health + amount)
    this.changed()
  }

  /**
   * Is eating worth it now? Food with effects (the Gilded Apple) always is; in a Peaceful world (a
   * match: hunger stays full) plain food heals instead, so it is worth it while hurt.
   */
  wantsFood(hasEffects: boolean) {
    if (this.dead) return false
    return hasEffects || (this.peaceful ? this.health < MAX_HEALTH : this.hunger < MAX_HUNGER)
  }

  /** Eat: returns false when full. In a Peaceful world the food heals its hunger value instead (bread: 2.5 hearts). */
  eat(food: { hunger: number; saturation: number }) {
    if (this.dead) return false
    if (this.peaceful) {
      if (this.health >= MAX_HEALTH) return false
      this.heal(food.hunger)
      return true
    }
    if (this.hunger >= MAX_HUNGER) return false
    this.hunger = Math.min(MAX_HUNGER, this.hunger + food.hunger)
    this.saturation = Math.min(this.hunger, this.saturation + food.saturation)
    this.changed()
    return true
  }

  /**
   * Landing after a fall: Java's point per block past 3, times BALANCE.player.fallDamage (0.3: 70 % less,
   * so a drop of up to about 4.5 blocks is free and a 23-block drop takes 6 instead of all 20), rounded to
   * half hearts; factor: armour enchantments (Soft Landing, Ward)
   */
  fall(distance: number, factor = 1) {
    const dmg = Math.round((distance - 3) * factor * BALANCE.player.fallDamage)
    if (dmg > 0) this.damage(dmg)
  }

  respawn() {
    this.health = MAX_HEALTH
    this.hunger = MAX_HUNGER
    this.saturation = 5
    this.exhaustion = 0
    this.dead = false
    this.absorb = 0
    this.regenTimer = this.starveTimer = this.hurtTimer = this.feedTimer = 0
    this.changed()
  }

  tick(delta: number) {
    if (this.dead) return
    if (this.hurtTimer > 0) this.hurtTimer -= delta

    // Peaceful: hunger fills back up and health comes back by itself (no exhaustion, no starving)
    if (this.peaceful) {
      this.exhaustion = 0
      this.starveTimer = 0
      if (this.hunger < MAX_HUNGER) {
        this.feedTimer += delta
        if (this.feedTimer >= PEACEFUL_FEED_EVERY) {
          this.feedTimer = 0
          this.hunger = Math.min(MAX_HUNGER, this.hunger + 1)
          this.saturation = Math.max(this.saturation, Math.min(5, this.hunger))
          this.changed()
        }
      } else this.feedTimer = 0
      if (this.health < MAX_HEALTH) {
        this.regenTimer += delta
        if (this.regenTimer >= (this.healEvery ?? PEACEFUL_HEAL_EVERY)) {
          this.regenTimer = 0
          this.health = Math.min(MAX_HEALTH, this.health + 1)
          this.changed()
        }
      } else this.regenTimer = 0
      return
    }

    // exhaustion -> saturation -> hunger
    while (this.exhaustion >= 4) {
      this.exhaustion -= 4
      if (this.saturation > 0) this.saturation = Math.max(0, this.saturation - 1)
      else this.hunger = Math.max(0, this.hunger - 1)
      this.changed()
    }

    // natural regeneration: hunger >= 18, 1 health per 4 s, costs exhaustion
    if (this.hunger >= 18 && this.health < MAX_HEALTH) {
      this.regenTimer += delta
      if (this.regenTimer >= 4) {
        this.regenTimer = 0
        this.health = Math.min(MAX_HEALTH, this.health + 1)
        this.exhaust(6)
        this.changed()
      }
    } else {
      this.regenTimer = 0
    }

    // starvation: hunger 0 -> 1 damage per 4 s, down to half a heart (normal)
    if (this.hunger <= 0) {
      this.starveTimer += delta
      if (this.starveTimer >= 4) {
        this.starveTimer = 0
        if (this.health > 1) {
          this.hurtTimer = 0
          this.damage(1)
        }
      }
    } else {
      this.starveTimer = 0
    }
  }
}
