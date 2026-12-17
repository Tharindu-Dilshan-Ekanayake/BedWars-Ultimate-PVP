/**
 * A Survival world's difficulty, chosen once when the world is made (single player: Create New World;
 * multiplayer: whoever creates it) and never changed after: nothing in the game or the server offers
 * a way to. Older worlds and every Creative / One Block world are Normal.
 *
 * - normal: monsters, raids, hunger, and players can fight each other (survival multiplayer)
 * - peaceful: no monsters (the bosses still wait where they always are), no raids, no player blows;
 *   hunger never falls and health comes back on its own. Some monster drops cannot be had there.
 */
export type Difficulty = 'normal' | 'peaceful'

/** a stored or sent difficulty (anything unknown is Normal) */
export const difficultyOf = (v: unknown): Difficulty => (v === 'peaceful' ? 'peaceful' : 'normal')

/** its name on screen */
export const difficultyName = (d: Difficulty) => (d === 'peaceful' ? 'Peaceful' : 'Normal')

/** Peaceful's own player rules (client Survival): a half heart back every `healEvery` s, a hunger point every `feedEvery` s */
export const PEACEFUL_RULES = { healEvery: 1.5, feedEvery: 1 }
