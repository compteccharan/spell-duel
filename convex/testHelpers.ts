/**
 * Internal test-only helpers for timer / failure-path / account checks.
 * Never expose as public mutations.
 */
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { loadAiTurnContext } from "./aiDuel";
import { llmIdentityBudgetKey } from "./lib/constants";
import { newPlayerDefaults } from "./lib/identity";
import { LLM_BREAKER_KEY } from "./lib/llmErrors";
import { baseDamage, cacheKey, elementsForSpell } from "./lib/scoring";
import { aiBoardPatch, pvpBoardPatch } from "./lib/leaderboard";
import { applyDuelStatsOnce } from "./lib/stats";

/** Push a duel's turnDeadline into the past so castInRoom rejects as too slow. */
export const setTurnDeadlinePast = internalMutation({
  args: { duelId: v.id("duels") },
  handler: async (ctx, args) => {
    const duel = await ctx.db.get(args.duelId);
    if (!duel) return { ok: false as const, reason: "missing" };
    await ctx.db.patch(args.duelId, {
      turnDeadline: Date.now() - 1,
      pendingCastId: undefined,
    });
    return { ok: true as const };
  },
});

/**
 * Insert a pending spell and lock the duel without scheduling judge/watchdog.
 * Lets tests call watchdogPendingCast / applyJudgement directly.
 */
export const createStuckPendingCast = internalMutation({
  args: {
    duelId: v.id("duels"),
    text: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const duel = await ctx.db.get(args.duelId);
    if (!duel || duel.status !== "active") {
      return { ok: false as const, reason: "no-active-duel" };
    }
    if (duel.pendingCastId) {
      return { ok: false as const, reason: "already-pending" };
    }

    const caster = await ctx.db.get(duel.turnPlayerId);
    if (!caster) return { ok: false as const, reason: "no-caster" };

    const text = (args.text ?? "fire ice bolt").trim();
    const { damage: floorDamage, repeated } = baseDamage(text, []);
    const now = Date.now();
    const spellId = await ctx.db.insert("spells", {
      text,
      player: caster.guestId ?? String(caster._id),
      guestId: caster.guestId,
      casterName: caster.displayName,
      damage: 0,
      createdAt: now,
      roomId: duel.roomId,
      duelId: duel._id,
      playerId: caster._id,
      status: "pending",
      baseDamage: floorDamage,
      normalizedKey: cacheKey(text),
      elements: elementsForSpell(text),
      castTimeMs: 0,
      repeated,
    });

    await ctx.db.patch(duel._id, {
      pendingCastId: spellId,
      turnDeadline: undefined,
    });

    return { ok: true as const, spellId };
  },
});

/** Read a judgements cache row by normalized key (cache-leak checks). */
export const getJudgementByKey = internalQuery({
  args: { normalizedKey: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("judgements")
      .withIndex("by_normalizedKey", (q) =>
        q.eq("normalizedKey", args.normalizedKey),
      )
      .unique();
    if (!row) return null;
    return {
      normalizedKey: row.normalizedKey,
      tier: row.tier,
      multiplier: row.multiplier,
      narrationTemplate: row.narrationTemplate,
      timesCast: row.timesCast,
    };
  },
});

/** Delete a judgements cache row so leak tests can use a fresh key. */
export const deleteJudgementByKey = internalMutation({
  args: { normalizedKey: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("judgements")
      .withIndex("by_normalizedKey", (q) =>
        q.eq("normalizedKey", args.normalizedKey),
      )
      .unique();
    if (!row) return { ok: true as const, deleted: false as const };
    await ctx.db.delete(row._id);
    return { ok: true as const, deleted: true as const };
  },
});

/** Read player row by WorkOS subject (account checks). */
export const getPlayerByWorkos = internalQuery({
  args: { workosUserId: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("players")
      .withIndex("by_workosUserId", (q) =>
        q.eq("workosUserId", args.workosUserId),
      )
      .unique();
    if (!row) return null;
    return {
      playerId: row._id,
      displayName: row.displayName,
      nameLower: row.nameLower ?? null,
      avatar: row.avatar ?? null,
      wins: row.wins ?? 0,
      losses: row.losses ?? 0,
      matchesPlayed: row.matchesPlayed ?? 0,
      totalDamage: row.totalDamage ?? 0,
      practiceCasts: row.practiceCasts ?? 0,
      bestSpellText: row.bestSpellText ?? null,
      currentWinStreak: row.currentWinStreak ?? 0,
      mergedGuestIds: row.mergedGuestIds ?? [],
      guestId: row.guestId ?? null,
      isGuest: row.isGuest,
    };
  },
});

/** Read player row by guest id. */
export const getPlayerByGuest = internalQuery({
  args: { guestId: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("players")
      .withIndex("by_guestId", (q) => q.eq("guestId", args.guestId.trim()))
      .unique();
    if (!row) return null;
    return {
      playerId: row._id,
      displayName: row.displayName,
      nameLower: row.nameLower ?? null,
      wins: row.wins ?? 0,
      losses: row.losses ?? 0,
      aiWins: row.aiWins ?? 0,
      aiLosses: row.aiLosses ?? 0,
      pvpListed: row.pvpListed === true,
      aiListed: row.aiListed === true,
      pvpWinRateBps: row.pvpWinRateBps ?? 0,
      aiWinRateBps: row.aiWinRateBps ?? 0,
      bestWinStreak: row.bestWinStreak ?? 0,
      matchesPlayed: row.matchesPlayed ?? 0,
      totalDamage: row.totalDamage ?? 0,
      mergedGuestIds: row.mergedGuestIds ?? [],
      workosUserId: row.workosUserId ?? null,
      isGuest: row.isGuest,
    };
  },
});

/** Set duel HP so tests can KO through applyJudgement with one hit. */
export const setDuelHp = internalMutation({
  args: {
    duelId: v.id("duels"),
    player1Hp: v.optional(v.number()),
    player2Hp: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const duel = await ctx.db.get(args.duelId);
    if (!duel) return { ok: false as const, reason: "missing" };
    const patch: { player1Hp?: number; player2Hp?: number } = {};
    if (args.player1Hp != null) patch.player1Hp = args.player1Hp;
    if (args.player2Hp != null) patch.player2Hp = args.player2Hp;
    await ctx.db.patch(args.duelId, patch);
    return { ok: true as const };
  },
});

/** Re-run stats apply (tests assert idempotency). Kept test-only. */
export const applyDuelStats = internalMutation({
  args: { duelId: v.id("duels") },
  handler: async (ctx, args) => {
    return await applyDuelStatsOnce(ctx, args.duelId);
  },
});

/** Count spells owned by a player (merge ownership checks). */
export const countSpellsByPlayer = internalQuery({
  args: { playerId: v.id("players") },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("spells")
      .withIndex("by_playerId", (q) => q.eq("playerId", args.playerId))
      .collect();
    return rows.length;
  },
});

/** Count matchHistory rows for a player. */
export const countMatchHistoryByPlayer = internalQuery({
  args: { playerId: v.id("players") },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("matchHistory")
      .withIndex("by_playerId_and_endedAt", (q) =>
        q.eq("playerId", args.playerId),
      )
      .collect();
    return rows.length;
  },
});

/** Look up guestMerges claim by browser guest id. */
export const getGuestMergeClaim = internalQuery({
  args: { guestId: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("guestMerges")
      .withIndex("by_guestId", (q) => q.eq("guestId", args.guestId.trim()))
      .unique();
    if (!row) return null;
    return {
      guestId: row.guestId,
      accountId: row.accountId,
      guestPlayerIds: row.guestPlayerIds ?? [],
      mergedAt: row.mergedAt,
    };
  },
});

/**
 * Insert a pending practice spell (no duel) for judge/memory tests.
 * Does not schedule judge/watchdog — callers invoke judgeCast / applyJudgement.
 */
export const createPracticePendingCast = internalMutation({
  args: {
    text: v.optional(v.string()),
    casterName: v.optional(v.string()),
    playerId: v.optional(v.id("players")),
    guestId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const text = (args.text ?? "ember spark").trim().slice(0, 200);
    const { damage: floorDamage, repeated } = baseDamage(text, []);
    let casterName = (args.casterName?.trim() || "Wizard").slice(0, 40);
    let guestId = args.guestId?.trim();
    let playerId = args.playerId;
    if (playerId) {
      const player = await ctx.db.get(playerId);
      if (player) {
        casterName = player.displayName;
        guestId = player.guestId ?? guestId;
      }
    }
    const now = Date.now();
    const spellId = await ctx.db.insert("spells", {
      text,
      player: guestId ?? (playerId ? String(playerId) : "practice"),
      guestId,
      casterName,
      damage: 0,
      createdAt: now,
      playerId,
      status: "pending",
      baseDamage: floorDamage,
      normalizedKey: cacheKey(text),
      elements: elementsForSpell(text),
      castTimeMs: 0,
      repeated,
      allowLlm: false,
    });
    return {
      ok: true as const,
      spellId,
      normalizedKey: cacheKey(text),
      casterName,
    };
  },
});

/** Ensure a throwaway guest player exists for memory/judge tests. */
export const ensureTestGuestPlayer = internalMutation({
  args: {
    guestId: v.string(),
    displayName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const guestId = args.guestId.trim().slice(0, 80);
    if (!guestId) return { ok: false as const, reason: "bad-guest" };
    const existing = await ctx.db
      .query("players")
      .withIndex("by_guestId", (q) => q.eq("guestId", guestId))
      .unique();
    if (existing) {
      return { ok: true as const, playerId: existing._id, created: false as const };
    }
    const displayName = (args.displayName?.trim() || "MemTest Wizard").slice(0, 40);
    const playerId = await ctx.db.insert("players", {
      displayName,
      nameLower: displayName.toLowerCase(),
      guestId,
      isGuest: true,
      ...newPlayerDefaults(),
    });
    return { ok: true as const, playerId, created: true as const };
  },
});

/** Read a duel row for merge / endReason assertions. */
export const getDuel = internalQuery({
  args: { duelId: v.id("duels") },
  handler: async (ctx, args) => {
    const duel = await ctx.db.get(args.duelId);
    if (!duel) return null;
    return {
      duelId: duel._id,
      roomId: duel.roomId,
      status: duel.status,
      player1Id: duel.player1Id,
      player2Id: duel.player2Id,
      turnPlayerId: duel.turnPlayerId,
      winnerId: duel.winnerId ?? null,
      endReason: duel.endReason ?? null,
      statsAppliedAt: duel.statsAppliedAt ?? null,
      isVsAi: duel.isVsAi === true,
      aiDifficulty: duel.aiDifficulty ?? null,
      aiThinking: duel.aiThinking === true,
      aiTaunt: duel.aiTaunt ?? null,
      pendingCastId: duel.pendingCastId ?? null,
      player1Hp: duel.player1Hp,
      player2Hp: duel.player2Hp,
    };
  },
});

/** Read a room row for merge seat assertions. */
export const getRoomByCode = internalQuery({
  args: { code: v.string() },
  handler: async (ctx, args) => {
    const room = await ctx.db
      .query("rooms")
      .withIndex("by_code", (q) => q.eq("code", args.code.trim().toUpperCase()))
      .unique();
    if (!room) return null;
    return {
      roomId: room._id,
      code: room.code,
      status: room.status,
      hostPlayerId: room.hostPlayerId,
      challengerPlayerId: room.challengerPlayerId ?? null,
      activeDuelId: room.activeDuelId ?? null,
    };
  },
});

/** Seed a judged spell onto a player for best-spell / damage / merge checks. */
export const seedAppliedSpell = internalMutation({
  args: {
    playerId: v.id("players"),
    text: v.string(),
    damage: v.number(),
    tier: v.string(),
    duelId: v.optional(v.id("duels")),
  },
  handler: async (ctx, args) => {
    const player = await ctx.db.get(args.playerId);
    if (!player) return { ok: false as const };
    const now = Date.now();
    const spellId = await ctx.db.insert("spells", {
      text: args.text,
      player: player.workosUserId ?? player.guestId ?? String(player._id),
      guestId: player.guestId,
      rateLimitKey: player.workosUserId ?? player.guestId,
      casterName: player.displayName,
      playerId: args.playerId,
      duelId: args.duelId,
      damage: args.damage,
      createdAt: now,
      appliedAt: now,
      status: "applied",
      tier: args.tier as
        | "common"
        | "uncommon"
        | "rare"
        | "epic"
        | "legendary"
        | "mythic",
      elements: elementsForSpell(args.text),
      normalizedKey: cacheKey(args.text),
      repeated: false,
    });
    return { ok: true as const, spellId };
  },
});

/** Test-only: human casts in this duel use the local judge (no Gemini). */
export const setForceLocalJudge = internalMutation({
  args: { duelId: v.id("duels"), value: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const duel = await ctx.db.get(args.duelId);
    if (!duel) return { ok: false as const };
    await ctx.db.patch(args.duelId, {
      forceLocalJudge: args.value !== false,
    });
    return { ok: true as const };
  },
});

/** Test-only: force the next AI turn onto the fallback path. */
export const setForceAiModelFailure = internalMutation({
  args: { duelId: v.id("duels"), value: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const duel = await ctx.db.get(args.duelId);
    if (!duel) return { ok: false as const };
    await ctx.db.patch(args.duelId, {
      forceAiModelFailure: args.value !== false,
    });
    return { ok: true as const };
  },
});

/** Test-only: force the next AI turn to take the deliberate fizzle path. */
export const setForceAiFizzle = internalMutation({
  args: { duelId: v.id("duels"), value: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const duel = await ctx.db.get(args.duelId);
    if (!duel) return { ok: false as const };
    await ctx.db.patch(args.duelId, {
      forceAiFizzle: args.value !== false,
    });
    return { ok: true as const };
  },
});

/**
 * Test-only: run AI turn immediately (0 think delay).
 * Sets force flags on the duel so any already-scheduled runAiTurn also
 * sees them; schedules one immediate run with the current turnCounter
 * (stale duplicates bail via turnCounter / pendingCastId).
 */
export const forceRunAiTurn = internalMutation({
  args: {
    duelId: v.id("duels"),
    forceModelFailure: v.optional(v.boolean()),
    forceFizzle: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const duel = await ctx.db.get(args.duelId);
    if (!duel || !duel.isVsAi || duel.status !== "active") {
      return { ok: false as const, reason: "inactive" };
    }
    const turnCounter = duel.turnCounter ?? 0;
    const patch: {
      aiThinking: boolean;
      turnDeadline: undefined;
      forceAiModelFailure?: boolean;
      forceAiFizzle?: boolean;
    } = {
      aiThinking: true,
      turnDeadline: undefined,
    };
    if (args.forceModelFailure) patch.forceAiModelFailure = true;
    if (args.forceFizzle) patch.forceAiFizzle = true;
    await ctx.db.patch(duel._id, patch);
    await ctx.scheduler.runAfter(0, internal.ai.runAiTurn.runAiTurn, {
      duelId: duel._id,
      turnCounter,
      forceModelFailure: args.forceModelFailure === true,
      forceFizzle: args.forceFizzle === true,
    });
    return { ok: true as const, turnCounter };
  },
});

/** Test-only: read AI turn context (counter-element hint, etc.). */
export const getAiTurnSnapshot = internalQuery({
  args: { duelId: v.id("duels") },
  handler: async (ctx, args) => {
    const snap = await loadAiTurnContext(ctx, args.duelId);
    if (!snap) return null;
    return {
      turnCounter: snap.turnCounter,
      aiThinking: snap.aiThinking,
      playerLastElement: snap.playerLastElement,
      playerLastTier: snap.playerLastTier,
      counterElement: snap.counterElement,
      forceAiModelFailure: snap.forceAiModelFailure,
      forceAiFizzle: snap.forceAiFizzle,
    };
  },
});

/** Test-only: read whether a player row is an AI seat. */
export const getPlayerAiFlags = internalQuery({
  args: { playerId: v.id("players") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.playerId);
    if (!row) return null;
    return {
      playerId: row._id,
      isAi: row.isAi === true,
      aiRivalKey: row.aiRivalKey ?? null,
      guestId: row.guestId ?? null,
      displayName: row.displayName,
    };
  },
});

const breakerKind = v.union(v.literal("quota"), v.literal("error"));

async function loadLlmBreakerRow(ctx: QueryCtx | MutationCtx) {
  return await ctx.db
    .query("llmBreaker")
    .withIndex("by_key", (q) => q.eq("key", LLM_BREAKER_KEY))
    .unique();
}

/** Test-only: identity LLM budget count for a guest or WorkOS subject. */
export const getLlmBudgetCount = internalQuery({
  args: { rateLimitKey: v.string() },
  handler: async (ctx, args) => {
    const key = llmIdentityBudgetKey(args.rateLimitKey.trim());
    const row = await ctx.db
      .query("rateLimits")
      .withIndex("by_key", (q) => q.eq("key", key))
      .unique();
    return { count: row?.count ?? 0 };
  },
});

/** Test-only: read the global breaker row without changing it. */
export const snapshotLlmBreaker = internalQuery({
  args: {},
  handler: async (ctx) => {
    const row = await loadLlmBreakerRow(ctx);
    if (!row) return { present: false as const };
    return {
      present: true as const,
      llmCooldownUntil: row.llmCooldownUntil,
      reason: row.reason,
      trippedAt: row.trippedAt,
    };
  },
});

/**
 * Test-only: set the global cooldown relative to now (negative expires it).
 * Production status() reads this same row, so checks must restore afterwards.
 */
export const forceLlmBreakerTrip = internalMutation({
  args: {
    kind: breakerKind,
    cooldownMs: v.number(),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const until = now + args.cooldownMs;
    const row = await loadLlmBreakerRow(ctx);
    if (row) {
      await ctx.db.patch(row._id, {
        llmCooldownUntil: until,
        reason: args.kind,
        trippedAt: now,
      });
    } else {
      await ctx.db.insert("llmBreaker", {
        key: LLM_BREAKER_KEY,
        llmCooldownUntil: until,
        reason: args.kind,
        trippedAt: now,
      });
    }
    return {
      open: until > now,
      llmCooldownUntil: until,
      reason: args.kind,
      trippedAt: now,
    };
  },
});

/**
 * Test-only: put back a snapshotLlmBreaker result.
 * When the snapshot had no row, delete only the row this check tripped
 * (`ownedTrippedAt`). Any other row, including a live open cooldown, stays.
 */
export const restoreLlmBreaker = internalMutation({
  args: {
    present: v.boolean(),
    llmCooldownUntil: v.optional(v.number()),
    reason: v.optional(breakerKind),
    trippedAt: v.optional(v.number()),
    ownedTrippedAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const row = await loadLlmBreakerRow(ctx);
    if (args.present) {
      const llmCooldownUntil = args.llmCooldownUntil;
      const reason = args.reason;
      const trippedAt = args.trippedAt;
      if (llmCooldownUntil == null || reason == null || trippedAt == null) {
        return { ok: false as const, reason: "incomplete-snapshot" as const };
      }
      if (row) {
        await ctx.db.patch(row._id, {
          llmCooldownUntil,
          reason,
          trippedAt,
        });
      } else {
        await ctx.db.insert("llmBreaker", {
          key: LLM_BREAKER_KEY,
          llmCooldownUntil,
          reason,
          trippedAt,
        });
      }
      return { ok: true as const, restored: true as const };
    }
    if (
      row &&
      args.ownedTrippedAt != null &&
      row.trippedAt === args.ownedTrippedAt
    ) {
      await ctx.db.delete(row._id);
      return { ok: true as const, cleared: true as const };
    }
    return { ok: true as const, cleared: false as const };
  },
});

/**
 * Test-only: insert a known set of board rows (huge win counts) so ordering
 * checks do not depend on other players already in the deployment.
 * The rival is indexed on purpose; the public query must still drop isAi.
 */
export const seedLeaderboardFixture = internalMutation({
  args: {
    tag: v.string(),
    baseWins: v.number(),
  },
  handler: async (ctx, args) => {
    const tag = args.tag.replace(/[^a-zA-Z0-9]/g, "").slice(0, 12);
    const base = Math.max(0, Math.floor(args.baseWins));
    const now = Date.now();

    async function put(opts: {
      slug: string;
      name: string;
      isAi?: boolean;
      wins: number;
      losses: number;
      aiWins: number;
      aiLosses: number;
      streak: number;
      forceListed?: boolean;
    }) {
      const isAi = opts.isAi === true;
      const pvp = pvpBoardPatch(isAi, opts.wins, opts.losses);
      const ai = aiBoardPatch(isAi, opts.aiWins, opts.aiLosses);
      if (opts.forceListed) {
        pvp.pvpListed = true;
        ai.aiListed = true;
      }
      const playerId = await ctx.db.insert("players", {
        displayName: opts.name,
        nameLower: opts.name.toLowerCase(),
        isGuest: !isAi,
        ...(isAi
          ? { isAi: true as const }
          : { guestId: `lb-${tag}-${opts.slug}` }),
        createdAt: now,
        updatedAt: now,
        wins: opts.wins,
        losses: opts.losses,
        aiWins: opts.aiWins,
        aiLosses: opts.aiLosses,
        bestWinStreak: opts.streak,
        currentWinStreak: opts.streak,
        avatar: isAi ? "shadow" : "fire",
        ...pvp,
        ...ai,
      });
      return { playerId, displayName: opts.name };
    }

    const bravo = await put({
      slug: "bravo",
      name: `LB ${tag} Bravo`,
      wins: base + 40,
      losses: 10,
      aiWins: 0,
      aiLosses: 0,
      streak: 7,
    });
    const alpha = await put({
      slug: "alpha",
      name: `LB ${tag} Alpha`,
      wins: base + 20,
      losses: 0,
      aiWins: base + 80,
      aiLosses: 1,
      streak: 3,
    });
    const gamma = await put({
      slug: "gamma",
      name: `LB ${tag} Gamma`,
      wins: base + 20,
      losses: base + 20,
      aiWins: 0,
      aiLosses: 0,
      streak: 1,
    });
    const aiOnly = await put({
      slug: "aionly",
      name: `LB ${tag} AiOnly`,
      wins: 0,
      losses: 0,
      aiWins: base + 10,
      aiLosses: 2,
      streak: 0,
    });
    const zero = await put({
      slug: "zero",
      name: `LB ${tag} Zero`,
      wins: 0,
      losses: 0,
      aiWins: 0,
      aiLosses: 0,
      streak: 0,
      forceListed: true,
    });
    const rival = await put({
      slug: "rival",
      name: `LB ${tag} Rival`,
      isAi: true,
      wins: base + 500,
      losses: 0,
      aiWins: base + 500,
      aiLosses: 0,
      streak: 9,
      forceListed: true,
    });

    return { tag, bravo, alpha, gamma, aiOnly, zero, rival };
  },
});
