import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { tierValidator } from "./lib/tiers";

const spellStatusValidator = v.union(
  v.literal("pending"),
  v.literal("applied"),
  v.literal("fizzled"),
);

const endReasonValidator = v.union(
  v.literal("ko"),
  v.literal("forfeit"),
  v.literal("abandoned"),
  /** Guest merged into an account that was the other seat — no stats. */
  v.literal("merged"),
);

const aiDifficultyValidator = v.union(
  v.literal("apprentice"),
  v.literal("adept"),
  v.literal("archmage"),
);

export default defineSchema({
  players: defineTable({
    displayName: v.string(),
    isGuest: v.boolean(),
    workosUserId: v.optional(v.string()),
    guestId: v.optional(v.string()),
    /** Element sigil choice (one of 10 elements). */
    avatar: v.optional(v.string()),
    /** Lowercased display name for uniqueness checks. */
    nameLower: v.optional(v.string()),
    /** Synthetic AI rival seat (never a human account). */
    isAi: v.optional(v.boolean()),
    /** Stable rival key for AI seats (lookup); never a client guest credential. */
    aiRivalKey: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.optional(v.number()),
    /** Legacy merge list; idempotency now uses guestMerges. Kept optional for old rows. */
    mergedGuestIds: v.optional(v.array(v.string())),
    // Career stats (updated once per finished duel via statsAppliedAt).
    wins: v.optional(v.number()),
    losses: v.optional(v.number()),
    /** Separate vs-AI record (not PvP wins/losses/streaks). */
    aiWins: v.optional(v.number()),
    aiLosses: v.optional(v.number()),
    matchesPlayed: v.optional(v.number()),
    /** Room + practice damage dealt. */
    totalDamage: v.optional(v.number()),
    /** Practice casts only (wins/losses stay room-only). */
    practiceCasts: v.optional(v.number()),
    bestSpellText: v.optional(v.string()),
    bestSpellTier: v.optional(tierValidator),
    bestSpellDamage: v.optional(v.number()),
    currentWinStreak: v.optional(v.number()),
    bestWinStreak: v.optional(v.number()),
    /**
     * PvP board membership: true only for humans with a decided win or loss.
     * Indexed with wins then win-rate basis points so the top 20 is a bounded
     * index read. Win rate breaks ties; it is not the primary rank.
     */
    pvpListed: v.optional(v.boolean()),
    pvpWinRateBps: v.optional(v.number()),
    /** Vs-AI board. Separate from PvP wins/streaks. */
    aiListed: v.optional(v.boolean()),
    aiWinRateBps: v.optional(v.number()),
    /** element → cast count for favorite element. */
    elementCounts: v.optional(v.record(v.string(), v.number())),
  })
    .index("by_workosUserId", ["workosUserId"])
    .index("by_guestId", ["guestId"])
    .index("by_nameLower", ["nameLower"])
    .index("by_aiRivalKey", ["aiRivalKey"])
    .index("by_pvp_board", ["pvpListed", "wins", "pvpWinRateBps"])
    .index("by_ai_board", ["aiListed", "aiWins", "aiWinRateBps"]),

  /**
   * Indexed claim that a browser guestId was merged into an account.
   * Survives guest-row deletion so a second account cannot re-claim.
   * guestPlayerIds keep Supermemory namespaces reachable after the guest row is deleted.
   */
  guestMerges: defineTable({
    guestId: v.string(),
    accountId: v.id("players"),
    /** Deleted guest player doc ids whose memory namespaces still hold history. */
    guestPlayerIds: v.optional(v.array(v.id("players"))),
    mergedAt: v.number(),
  })
    .index("by_guestId", ["guestId"])
    .index("by_accountId", ["accountId"]),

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
    .index("by_status", ["status"])
    .index("by_hostPlayerId", ["hostPlayerId"])
    .index("by_challengerPlayerId", ["challengerPlayerId"])
    .index("by_closedByPlayerId", ["closedByPlayerId"]),

  duels: defineTable({
    roomId: v.id("rooms"),
    player1Id: v.id("players"),
    player2Id: v.id("players"),
    isVsAi: v.boolean(),
    /** AI difficulty when isVsAi. */
    aiDifficulty: v.optional(aiDifficultyValidator),
    /** Rival key from convex/ai/rivals.ts. */
    aiRivalKey: v.optional(v.string()),
    /** True while the server is generating the AI cast. */
    aiThinking: v.optional(v.boolean()),
    /** Last AI taunt line for the announcer. */
    aiTaunt: v.optional(v.string()),
    /**
     * Test-only: next AI turn skips the model and uses fallback spells.
     * Never set from client mutations. The AI turn watchdog passes
     * forceModelFailure to runAiTurn instead of patching this field.
     */
    forceAiModelFailure: v.optional(v.boolean()),
    /**
     * Test-only: next AI turn takes the apprentice fizzle path.
     * Never set from client mutations.
     */
    forceAiFizzle: v.optional(v.boolean()),
    /**
     * Test-only: human casts in this duel use the local judge (no Gemini).
     * Never set from client mutations.
     */
    forceLocalJudge: v.optional(v.boolean()),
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
    endReason: v.optional(endReasonValidator),
    startedAt: v.number(),
    endedAt: v.optional(v.number()),
    /** Set when career stats have been applied (idempotent finish). */
    statsAppliedAt: v.optional(v.number()),
    /**
     * Legacy unused: was always written with statsAppliedAt and never read
     * productively. Kept optional so old rows validate; new code never writes it.
     */
    memoryScheduledAt: v.optional(v.number()),
  })
    .index("by_roomId", ["roomId"])
    .index("by_status", ["status"])
    .index("by_player1Id", ["player1Id"])
    .index("by_player2Id", ["player2Id"]),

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
    /** Guest id or WorkOS subject for LLM rate-limit buckets. */
    guestId: v.optional(v.string()),
    /** Explicit rate-limit key (subject or guest); preferred over guestId. */
    rateLimitKey: v.optional(v.string()),
    multiplier: v.optional(v.number()),
    elements: v.optional(v.array(v.string())),
    /** Time from turn start (or previous apply) to this cast, ms. */
    castTimeMs: v.optional(v.number()),
    baseDamage: v.optional(v.number()),
    normalizedKey: v.optional(v.string()),
    appliedAt: v.optional(v.number()),
    repeated: v.optional(v.boolean()),
    /**
     * Budget decision from runAiTurn for AI casts. When false, judgeCast
     * must not call paid models even if the spell is uncached.
     */
    allowLlm: v.optional(v.boolean()),
  })
    .index("by_player", ["player"])
    .index("by_duelId", ["duelId"])
    .index("by_duelId_and_playerId", ["duelId", "playerId"])
    .index("by_playerId", ["playerId"]),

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

  /** Fixed-window rate limits for LLM judge calls (identity + global). */
  rateLimits: defineTable({
    key: v.string(),
    windowStart: v.number(),
    count: v.number(),
  }).index("by_key", ["key"]),

  /**
   * Global Gemini circuit breaker. One row (key "global").
   * While llmCooldownUntil is in the future, judge / rivals / memory narration
   * skip the model and use local fallbacks.
   */
  llmBreaker: defineTable({
    key: v.string(),
    llmCooldownUntil: v.number(),
    reason: v.union(v.literal("quota"), v.literal("error")),
    trippedAt: v.number(),
  }).index("by_key", ["key"]),

  /** Per-player match log for profile (last 10 queried by endedAt). */
  matchHistory: defineTable({
    playerId: v.id("players"),
    duelId: v.id("duels"),
    opponentName: v.string(),
    result: v.union(
      v.literal("win"),
      v.literal("loss"),
      v.literal("draw"),
    ),
    endReason: endReasonValidator,
    bestCastText: v.optional(v.string()),
    bestCastTier: v.optional(tierValidator),
    bestCastDamage: v.optional(v.number()),
    endedAt: v.number(),
  }).index("by_playerId_and_endedAt", ["playerId", "endedAt"]),

  /**
   * Supermemory read/write attempt log (no content/secrets).
   * Used by internal tests / observability only.
   */
  memoryAttempts: defineTable({
    kind: v.union(v.literal("write"), v.literal("read")),
    containerTag: v.string(),
    ok: v.boolean(),
    reason: v.optional(v.string()),
    at: v.number(),
  }).index("by_containerTag_and_at", ["containerTag", "at"]),
});
