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
    swing: t.uint8(),
    // BedWars: the player's team (sim/bedwars.ts TEAM_LOOKS: 1 red, 2 blue, 3 green, 4 yellow, 5 aqua, 6 pink, 7 orange, 8 purple; 0 none)
    team: t.uint8()
  },
  'PlayerState'
)
export type PlayerState = SchemaType<typeof PlayerState>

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

export const WorldState = schema(
  {
    // world seed: every client generates the same terrain from it
    seed: t.float64(),
    // world generation version (GEN_BEDWARS: the BedWars map; sim/gens.ts)
    gen: t.uint8(),
    // the BedWars map (sim/bedwars.ts BW_MAPS: a new one for every match)
    map: t.uint8(),
    // its layout: 4 or 8 team islands (sim/bedwars.ts BwLayout: the match type's teams)
    layout: t.uint8(),
    // world time in seconds (day / night)
    time: t.float64(),

    // players online in this match (everyone sees the count; only nearby players are sent)
    online: t.uint8(),

    // per-player views (interest management): each client only receives the players and items near it
    // (WorldRoom.updateViews); its own player always
    players: t.map(PlayerState).view(),

    // dropped items, keyed by entity id
    // (block edits are not room state: clients ask for them per chunk, see WorldRoom 'chunks')
    items: t.map(ItemState).view(),

    // what is written on signs, keyed by "x,y,z": the lines with '\n' between them (sim/signs.ts); everyone gets them (the lobby labels its ways in)
    signs: t.map('string'),

    // the lobby's menu: players on this server per match type ('solo', 'doubles', 'threes', 'fours') and in
    // lobbies ('lobby'); written by the lobby every few seconds (rooms/lobby.ts), empty in a match
    counts: t.map('uint16')
  },
  'WorldState'
)
export type WorldState = SchemaType<typeof WorldState>
