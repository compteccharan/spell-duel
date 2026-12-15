import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  players: defineTable({
    displayName: v.string(),
    isGuest: v.boolean(),
    workosUserId: v.optional(v.string()),
    guestId: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_workosUserId", ["workosUserId"])
    .index("by_guestId", ["guestId"]),

  rooms: defineTable({
    code: v.string(),
    hostPlayerId: v.id("players"),
    challengerPlayerId: v.optional(v.id("players")),
    status: v.union(
      v.literal("waiting"),
      v.literal("ready"),
      v.literal("closed"),
    ),
    activeDuelId: v.optional(v.id("duels")),
    // Set by leaveRoom when the room closes (who left / closed it).
    closedByPlayerId: v.optional(v.id("players")),
    createdAt: v.number(),
  })
    .index("by_code", ["code"])
    .index("by_status", ["status"]),

  duels: defineTable({
    roomId: v.id("rooms"),
    player1Id: v.id("players"),
    player2Id: v.id("players"),
    isVsAi: v.boolean(),
    status: v.union(v.literal("active"), v.literal("finished")),
    player1Hp: v.number(),
    player2Hp: v.number(),
    // Alternating turns: host goes first on the opening duel; rematch gives
    // the previous loser the first cast. Convex mutations are serializable,
    // so a turn check here is race-free (unlike simultaneous).
    turnPlayerId: v.id("players"),
    // Legacy optional: older rows may still carry this; new duels omit it.
    firstPlayerId: v.optional(v.id("players")),
    winnerId: v.optional(v.id("players")),
    // Optional so pre-existing finished rows remain valid.
    endReason: v.optional(v.union(v.literal("ko"), v.literal("forfeit"))),
    startedAt: v.number(),
    endedAt: v.optional(v.number()),
  })
    .index("by_roomId", ["roomId"])
    .index("by_status", ["status"]),

  spells: defineTable({
    text: v.string(),
    player: v.string(),
    damage: v.number(),
    createdAt: v.number(),
    roomId: v.optional(v.id("rooms")),
    duelId: v.optional(v.id("duels")),
    playerId: v.optional(v.id("players")),
  })
    .index("by_player", ["player"])
    .index("by_duelId", ["duelId"])
    .index("by_duelId_and_playerId", ["duelId", "playerId"]),
});
