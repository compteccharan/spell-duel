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
    winnerId: v.optional(v.id("players")),
    startedAt: v.number(),
    endedAt: v.optional(v.number()),
  })
    .index("by_roomId", ["roomId"])
    .index("by_status", ["status"]),

  spells: defineTable({
    normalizedText: v.string(),
    castCount: v.number(),
    lastCastAt: v.number(),
    createdAt: v.number(),
  })
    .index("by_normalizedText", ["normalizedText"])
    .index("by_castCount", ["castCount"]),
});
