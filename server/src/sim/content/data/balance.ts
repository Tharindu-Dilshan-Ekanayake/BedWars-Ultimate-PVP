/**
 * Balance (content phase 13): the numbers that set how the game plays, in one place. Change them here
 * (the server and the browser both read them; validateContent checks they make sense).
 *
 * What the world looks like is not here: world generation must stay as it is for saved worlds (its
 * numbers live with each generation version and never change).
 */
export const BALANCE = {
  creatures: {
    /** most wandering monsters / animals at a time (kept animals, townsfolk, bosses and raids do not count) */
    maxHostile: 12,
    maxPassive: 16,
    /** monsters in the whole world at most (maxHostile is each player's share round them) */
    hostilePerWorld: 36,
    /** wanderers further than this from every player vanish (blocks) */
    despawnDistance: 72,
    /** most kept animals (fed, bred, tamed) and townsfolk per world */
    keptAnimals: 64,
    townsfolk: 128,
    /** a baby grows up (s); love lasts (s); then a rest before breeding again (s) */
    babySeconds: 600,
    loveSeconds: 30,
    breedCooldown: 300
  },
  townsfolk: {
    /** a townsperson a zombie kills rises hollow this often */
    hollowChance: 0.5,
    /** a cure takes this long (s, plus up to `cureExtra`) */
    cureSeconds: 60,
    cureExtra: 30,
    /** prices: + this share of the price per point of demand; a hero's discount (level 1, + per level); a cured townsperson's */
    demandStep: 0.05,
    heroDiscount: 0.3,
    heroDiscountPerLevel: 0.0625,
    curedDiscount: 0.25,
    /** restocks per day */
    restocksPerDay: 2
  },
  visitors: {
    /** a patrol: every `patrolEvery` + up to `patrolExtra` seconds, this often (villages' worlds only) */
    patrolEvery: 480,
    patrolExtra: 480,
    patrolChance: 0.5,
    /** the peddler: as often, how long he stays (s) */
    peddlerEvery: 600,
    peddlerExtra: 600,
    peddlerChance: 0.5,
    peddlerStays: 900
  },
  raids: {
    /** waves: 2 + the Ill Omen's level, at most this */
    maxWaves: 7,
    /** an Ill Omen lasts (s); a Village Hero (s) */
    omenSeconds: 6000,
    heroSeconds: 2400
  },
  combat: {
    /** monsters (all but the two bosses) have this share of their listed health: 0.4 = they go down in 60 % fewer hits */
    monsterHealth: 0.4,
    /** monsters' blows, arrows, spells and blasts (all but the two bosses') do this share of their damage: 0.5 = half */
    monsterDamage: 0.5,
    /** survival multiplayer: a player's blows and arrows hit other players this much harder (1.5 = a third fewer hits to win a fight) */
    pvpDamage: 1.5,
    /** a quick tap still hits with this share of the weapon's damage; the rest comes as the swing charges up (Java: 0.2) */
    tapStrength: 0.6,
    /** after a hit a creature shrugs off more hits for this long (s; Java: 0.5) */
    mobHitCooldown: 0.4
  },
  player: {
    /** a fall hurts this share of a point per block past 3 (Java: 1; 0.3 = 70 % less) */
    fallDamage: 0.3
  },
  bosses: {
    /** the Void Wyrm heals this much per second while a heart crystal stands, + per crystal */
    wyrmHeal: 0.4,
    wyrmHealPerCrystal: 0.2,
    /** a heart crystal's burst: damage at its heart, reach (blocks) */
    crystalBurst: 12,
    crystalReach: 5
  },
  circuits: {
    /** seconds per circuit step */
    step: 0.1,
    /** most blocks a piston moves */
    pushLimit: 12,
    /** a spark torch flipping more than this in `burnoutWindow` steps burns out for `burnoutSteps` */
    burnoutFlips: 8,
    burnoutWindow: 30,
    burnoutSteps: 60
  },
  carts: {
    /** top speed (blocks / s); a powered rail's push (blocks / s²); its brake (share per second); friction ridden / empty */
    maxSpeed: 8,
    poweredBoost: 14,
    brake: 12,
    frictionRidden: 0.08,
    frictionEmpty: 0.2,
    /** most carts per world */
    limit: 64
  },
  shrines: {
    /** a star beacon's reach: base + per pyramid level (blocks); its effect lasts base + per level (s) */
    beaconRange: 10,
    beaconRangePerLevel: 10,
    beaconSeconds: 9,
    beaconSecondsPerLevel: 2,
    /** a tide heart: frame blocks it needs, its reach (base + per 7 frame blocks), frame blocks to strike monsters */
    tideFrame: 16,
    tideRange: 16,
    tideRangePer7: 8,
    tideStrikeFrame: 32
  }
} as const

/** what is wrong with the balance numbers (empty: fine) */
export const checkBalance = (): string[] => {
  const errors: string[] = []
  const walk = (o: Record<string, unknown>, path: string) => {
    for (const [k, v] of Object.entries(o)) {
      const where = `${path}.${k}`
      if (typeof v === 'object' && v !== null) walk(v as Record<string, unknown>, where)
      else if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) errors.push(`balance ${where}: must be a number >= 0`)
    }
  }
  walk(BALANCE as unknown as Record<string, unknown>, 'BALANCE')
  const chances = [BALANCE.townsfolk.hollowChance, BALANCE.visitors.patrolChance, BALANCE.visitors.peddlerChance]
  if (chances.some(c => c > 1)) errors.push('balance: chances must be within 0..1')
  if (BALANCE.circuits.step < 0.02 || BALANCE.circuits.step > 1) errors.push('balance: circuits.step must be within 0.02..1 s')
  if (BALANCE.carts.maxSpeed > 20) errors.push('balance: carts.maxSpeed above 20 outruns chunk loading')
  if (BALANCE.creatures.maxHostile + BALANCE.creatures.maxPassive > 64) errors.push('balance: more than 64 wandering creatures breaks the per-model instance budget')
  if (BALANCE.creatures.hostilePerWorld + BALANCE.creatures.maxPassive > 64) errors.push('balance: more than 64 creatures in a world breaks the per-model instance budget')
  if (BALANCE.creatures.hostilePerWorld < BALANCE.creatures.maxHostile) errors.push('balance: hostilePerWorld must be at least maxHostile')
  if (BALANCE.townsfolk.heroDiscount + 4 * BALANCE.townsfolk.heroDiscountPerLevel >= 1) errors.push('balance: a hero discount of 100 % or more makes trades free')
  if (BALANCE.combat.monsterHealth <= 0 || BALANCE.combat.monsterHealth > 2) errors.push('balance: combat.monsterHealth must be within 0..2 (above 0)')
  if (BALANCE.combat.monsterDamage > 2) errors.push('balance: combat.monsterDamage must be within 0..2')
  if (BALANCE.combat.pvpDamage <= 0 || BALANCE.combat.pvpDamage > 3) errors.push('balance: combat.pvpDamage must be within 0..3 (above 0)')
  if (BALANCE.combat.tapStrength > 1) errors.push('balance: combat.tapStrength must be within 0..1')
  if (BALANCE.combat.mobHitCooldown > 2) errors.push('balance: combat.mobHitCooldown above 2 s makes creatures near unhittable')
  if (BALANCE.player.fallDamage > 2) errors.push('balance: player.fallDamage must be within 0..2')
  return errors
}
