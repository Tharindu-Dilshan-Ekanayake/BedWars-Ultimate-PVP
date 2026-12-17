# Routing players to a world's room across pods (question for the Bloxity team)

## How the game works

- Every multiplayer world has a permanent id (`W01`, `W02`, ...). A world has **at most one
  live room** at a time: the room runs the world while players are in it, saves it, and closes
  when the last player leaves.
- Players only reach rooms through the Bloxity matchmaker, as the integration guide asks:
  `Legion.SDK.net.resolveEndpoint(hostingId)`, then
  `new Client(endpoint).joinOrCreate('world', { worldId: 'W05', ... })`.
- The room is defined with `filterBy(['worldId'])`, so on the pod that already runs W05 the
  join lands in W05's room. We never pick a room by id ourselves (except `?roomId=`) and never
  move players between rooms.
- The world's data is in MongoDB (`MONGODB_URI`). A lease in the database makes sure only one
  room on one pod runs and saves a world at a time.

## The limitation

`resolveEndpoint` returns an endpoint pinned to one pod. With **more than one pod**, a player
who wants W05 can be sent to a pod that does not run W05. There, `joinOrCreate` tries to open a
second W05 room, the lease refuses it, and the player gets
"world W05 is open on another server". The game retries after 1, 2 and 4 s (each retry resolves a
new endpoint), then shows "Your world is busy on another server, retrying..." with a countdown; it
keeps trying every 10 s and has Retry and Cancel buttons.
With one pod this never happens; with several it can happen to anyone whose world is already
open elsewhere.

## Question

**Can the Bloxity matchmaker route `joinOrCreate` by a join option (here `worldId`) across
pods?** For example, sticky routing: resolve the endpoint of the pod that already hosts a room
whose `filterBy` value matches, and only pick a free pod when no such room exists. Something
like `resolveEndpoint(hostingId, { routeBy: { worldId: 'W05' } })` would be enough.

If that is not possible, is there a supported way for a game to get the endpoint of the pod
that hosts a given room (without picking a room by id ourselves)?

## Friend invites and Join Friend

The game does not build its own private-room invite flow. Bloxity's friend invite (`?roomId=`)
keeps working as it does today. The game's invite code is the world id to share, plus a short
secret only the world's creator sees (e.g. "W05-7KQ"; next step: it makes the friend a member of
the world). A friend who enters it joins W05 through the same matchmaker call, and the server
checks the secret. Anyone can also join by the plain world id ("W05").

Join Friend reads the friend list from `Legion.SDK.social.getFriends()` and uses
`presence.currentRoom` (the game reports its room with `game.updateRoom(roomId)`). The game
server maps that room id to the world it runs (from its database), and the player joins that
world through the matchmaker. **Question: is `presence.currentRoom` the Colyseus room id we pass
to `updateRoom`, and is it filled for friends in the same game?**

## Queue for full worlds

Seats, membership and the queue are stored in MongoDB, so any pod answers the queue and every
pod's room checks it on join (a held seat cannot be taken, nobody skips the queue). The player
always joins themselves, through the matchmaker by world id, when their seat is offered. With
several pods, that join has the same routing limit as above: it may land on a pod that does not
run the world and get the "busy on another server" retries.

## The menu's HTTP calls

The multiplayer menu (My Worlds, Browse, private rename / pin, Join Friend lookup) calls the
game server over HTTP at `https://<hostingId>.host.bloxity.io/api/...`, as the guide allows
("keep <id>.host.bloxity.io for HTTP only: auth, API calls, webhooks"). Any pod can answer: the
data is in MongoDB. **Question: what is the HTTP base on stage / dev (pages on
`<id>.dev.play.bloxity.io`)? Should the client take it from `Legion.SDK.environment()`?** The
client builds it in one place (`client/src/network/api.ts`, `apiBase()`).
