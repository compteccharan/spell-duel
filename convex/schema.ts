import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { tierValidator } from "./lib/tiers";

const spellStatusValidator = v.union(
  v.literal("pending"),
  v.literal("applied"),
  v.literal("fizzled"),
);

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
    /** Epoch ms when the current turn expires (paused while pendingCastId set). */
    turnDeadline: v.optional(v.number()),
    /** Bumped each time the turn changes; fizzle jobs compare against this. */
    turnCounter: v.optional(v.number()),
    /** Spell currently awaiting AI judgement; locks casting. */
    pendingCastId: v.optional(v.id("spells")),
    /** Consecutive turn fizzles; abandon after MAX_CONSECUTIVE_FIZZLES. */
    consecutiveFizzles: v.optional(v.number()),
    // Legacy optional: older rows may still carry this; new duels omit it.
    firstPlayerId: v.optional(v.id("players")),
    winnerId: v.optional(v.id("players")),
    // Optional so pre-existing finished rows remain valid.
    endReason: v.optional(
      v.union(v.literal("ko"), v.literal("forfeit"), v.literal("abandoned")),
    ),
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
    status: v.optional(spellStatusValidator),
    tier: v.optional(tierValidator),
    narration: v.optional(v.string()),
    /** Display name for practice casts (no players row). */
    casterName: v.optional(v.string()),
    /** Guest id for LLM rate-limit buckets (practice + rooms). */
    guestId: v.optional(v.string()),
    multiplier: v.optional(v.number()),
    elements: v.optional(v.array(v.string())),
    /** Time from turn start (or previous apply) to this cast, ms. */
    castTimeMs: v.optional(v.number()),
    baseDamage: v.optional(v.number()),
    normalizedKey: v.optional(v.string()),
    appliedAt: v.optional(v.number()),
    repeated: v.optional(v.boolean()),
  })
    .index("by_player", ["player"])
    .index("by_duelId", ["duelId"])
    .index("by_duelId_and_playerId", ["duelId", "playerId"]),

  judgements: defineTable({
    normalizedKey: v.string(),
    tier: tierValidator,
    multiplier: v.number(),
    /** Narration with {caster} placeholder; filled per caster at apply time. */
    narrationTemplate: v.string(),
    timesCast: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_normalizedKey", ["normalizedKey"]),

  /** Fixed-window rate limits for LLM judge calls (guest + global). */
  rateLimits: defineTable({
    key: v.string(),
    windowStart: v.number(),
    count: v.number(),
  }).index("by_key", ["key"]),
});
