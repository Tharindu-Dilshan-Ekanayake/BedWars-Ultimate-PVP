/**
 * Potions generated from the potion types (content/data/effects.ts): for each type a drinkable
 * potion and a splash potion, in its plain, long and strong forms, and the brewing recipes that
 * make them. Nothing here is written out one by one.
 */
import { BASE_REAGENT, EFFECTS, LONG_REAGENT, POTION_TYPES, SOUR_REAGENT, SPLASH_REAGENT, STRONG_REAGENT } from './data/effects.ts'
import type { ItemData, PotionType, RecipeData } from './types.ts'

export type PotionForm = '' | '_long' | '_strong'
const effectName = (id: string) => EFFECTS.find(e => e.id === id)?.name ?? id

/** item id of a potion: potion_<type>[_long|_strong], splash_potion_... */
export const potionId = (type: string, form: PotionForm = '', splash = false) => `${splash ? 'splash_' : ''}potion_${type}${form}`

/** the forms a type comes in */
export const formsOf = (t: PotionType): PotionForm[] => ['', ...(t.long ? (['_long'] as const) : []), ...(t.strong !== undefined ? (['_strong'] as const) : [])]

/** what a potion of this type and form does */
export const potionEffect = (t: PotionType, form: PotionForm) => ({
  id: t.effect,
  amp: form === '_strong' ? (t.strongAmp ?? 1) : 0,
  seconds: form === '_long' ? t.long! : form === '_strong' ? t.strong! : t.seconds
})

export const potionItems = (): ItemData[] =>
  POTION_TYPES.flatMap(t =>
    formsOf(t).flatMap(form =>
      [false, true].map(splash => {
        const e = potionEffect(t, form)
        const suffix = form === '_long' ? ' (long)' : form === '_strong' ? ' II' : ''
        return {
          id: potionId(t.id, form, splash),
          name: `${splash ? 'Splash ' : ''}Potion of ${effectName(t.effect)}${suffix}`,
          category: 'misc' as const,
          stack: 1 as const,
          use: splash ? ('throw' as const) : ('drink' as const),
          ...(splash ? {} : { returns: 'glass_bottle' }),
          effects: [e]
        }
      })
    )
  )

export const brewingRecipes = (): RecipeData[] => {
  const out: RecipeData[] = [{ id: 'brew_murky_draught', type: 'brewing', input: 'water_bottle', reagent: BASE_REAGENT, result: { item: 'murky_draught' } }]
  const add = (input: string, reagent: string, result: string) => out.push({ id: `brew_${result}_from_${input}`, type: 'brewing', input, reagent, result: { item: result } })
  for (const t of POTION_TYPES) {
    if (t.found) continue
    if (t.reagent) add('murky_draught', t.reagent, potionId(t.id))
    if (t.long) add(potionId(t.id), LONG_REAGENT, potionId(t.id, '_long'))
    if (t.strong !== undefined) add(potionId(t.id), STRONG_REAGENT, potionId(t.id, '_strong'))
    // souring turns one potion into another (the same form where the new type has it)
    for (const src of t.sour ?? []) {
      if (src === 'water') {
        add('water_bottle', SOUR_REAGENT, potionId(t.id))
        continue
      }
      const from = POTION_TYPES.find(p => p.id === src)!
      for (const form of formsOf(from)) add(potionId(src, form), SOUR_REAGENT, potionId(t.id, formsOf(t).includes(form) ? form : ''))
    }
  }
  // gunpowder makes any drinkable potion a splash potion
  for (const t of POTION_TYPES) for (const form of formsOf(t)) add(potionId(t.id, form), SPLASH_REAGENT, potionId(t.id, form, true))
  return out
}
