import { schema, t, type SchemaType } from '@colyseus/schema'

export const PlayerState = schema(
  {
    // eye (camera) position and yaw
    x: t.float32(),
    y: t.float32(),
    z: t.float32(),
    ry: t.float32(),
    // look pitch (radians, up is +): others see the head turn up and down
    rx: t.float32(),

    // identity the SERVER verified: 'legion_<accountId>' or 'guest_<sessionId>'
    playerId: t.string(),
    username: t.string(),
    displayName: t.string(),

    // Boxity avatar: JSON of equipped ids (allowlisted on the server) + proportions
    equipped: t.string(),
    proportions: t.string(),

    // emote currently playing: Boxity emote catalogue id + server time it started
    emote: t.string(),
    emoteAt: t.float64(),

    // dead players are ignored by mobs and item pickup
    dead: t.boolean(),

    // what others see in the player's hands: item ids from the server's own inventory ('' = empty)
    held: t.string(),
    off: t.string(),
    // what the player is doing, for others' animations (ACT_* in sim/constants.ts). Only looks:
    // the server checks the real actions (hits, eating, blocking) on their own messages
    act: t.uint8(),
    // counts the player's arm swings (a hit, a placed block, a use): others swing once per step
    swing: t.uint8()
  },
  'PlayerState'
)
export type PlayerState = SchemaType<typeof PlayerState>

export const MobState = schema(
  {
    type: t.uint8(),
    x: t.float32(),
    y: t.float32(),
    z: t.float32(),
    ry: t.float32(),
    health: t.float32(),
    // creeper fuse 0..1
    fuse: t.float32(),
    // wall-clock ms of the last hit (clients tint the mob red briefly)
    hurtAt: t.float64(),
    // undead in daylight
    burning: t.boolean(),
    // baby, tamed, sitting, sheared, in love, angry, captain, curing (sim/mobs.ts FLAG_*)
    flags: t.uint8(),
    // townsfolk: profession + 1 (low 4 bits), level - 1 (above); 0 = none (sim/mobs.ts mobVariant)
    v: t.uint8(),
    // content phase 11: a cart's rider (session id; '' = none)
    rider: t.string()
  },
  'MobState'
)
export type MobState = SchemaType<typeof MobState>

export const ItemState = schema(
  {
    x: t.float32(),
    y: t.float32(),
    z: t.float32(),
    item: t.string(),
    count: t.uint8()
  },
  'ItemState'
)
export type ItemState = SchemaType<typeof ItemState>

export const FurnaceState = schema(
  {
    inId: t.string(),
    inCount: t.uint8(),
    fuelId: t.string(),
    fuelCount: t.uint8(),
    outId: t.string(),
    outCount: t.uint8(),
    burn: t.float32(),
    burnMax: t.float32(),
    cook: t.float32()
  },
  'FurnaceState'
)
export type FurnaceState = SchemaType<typeof FurnaceState>

export const WorldState = schema(
  {
    // world seed: every client generates the same terrain from it
    seed: t.float64(),
    // world generation version (1: worlds made before content phase 7, 2: finer biomes + structures)
    gen: t.uint8(),
    // game mode: 0 survival, 1 creative, 2 One Block (chosen when the world was made)
    mode: t.uint8(),
    // a Peaceful Survival world: no monsters, no raids, no PvP (chosen by its creator, never changed)
    peaceful: t.boolean(),
    // world time in seconds (day / night)
    time: t.float64(),

    // players online in this world (everyone sees the count; only nearby players are sent)
    online: t.uint8(),

    // per-player views (interest management): each client only receives the players, mobs,
    // items and furnaces near it (WorldRoom.updateViews); its own player always
    players: t.map(PlayerState).view(),

    // server-simulated mobs and dropped items, keyed by entity id
    mobs: t.map(MobState).view(),
    items: t.map(ItemState).view(),

    // furnaces keyed by "x,y,z"
    // (block edits are not room state: clients ask for them per chunk, see WorldRoom 'chunks')
    furnaces: t.map(FurnaceState).view(),

    // what is written on signs, keyed by "x,y,z": the lines with '\n' between them (sim/signs.ts); everyone gets them
    signs: t.map('string')
  },
  'WorldState'
)
export type WorldState = SchemaType<typeof WorldState>
