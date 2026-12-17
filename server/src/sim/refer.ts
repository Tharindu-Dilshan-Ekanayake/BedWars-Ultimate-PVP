/**
 * Invite a friend: every signed-in account has a friend code. A friend who enters it (once ever,
 * their own account) gets FRIEND_JADE jade, and so does the one who invited them, for their first
 * FRIEND_MAX friends. The jade lands in the inventory in the next Survival or One Block world.
 * Shared by the server (api/refer.ts, rooms/WorldRoom.ts) and the client (ui/invite).
 */
export const FRIEND_JADE = 10
export const FRIEND_MAX = 20
/** the item handed out */
export const FRIEND_ITEM = 'jade'
