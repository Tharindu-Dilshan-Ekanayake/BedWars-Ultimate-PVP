/**
 * Potions generated from the potion types (content/data/effects.ts): for each type a drinkable
 * potion and a splash potion, in its plain, long and strong forms, and the brewing recipes that
 * make them. Nothing here is written out one by one.
 */
import { EFFECTS, POTION_TYPES } from './data/effects.ts'
import type { ItemData, PotionType } from './types.ts'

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
