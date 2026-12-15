/**
 * Internal test-only helpers for timer / failure-path checks.
 * Never expose as public mutations.
 */
import { internalMutation, internalQuery } from "./_generated/server";
import { v } from "convex/values";
import { baseDamage, cacheKey, elementsForSpell } from "./lib/scoring";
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
      matchesPlayed: row.matchesPlayed ?? 0,
      totalDamage: row.totalDamage ?? 0,
      mergedGuestIds: row.mergedGuestIds ?? [],
      workosUserId: row.workosUserId ?? null,
      isGuest: row.isGuest,
    };
  },
});

/** Force-finish a duel as KO for player1 and apply stats (idempotent tests). */
export const forceFinishDuelKo = internalMutation({
  args: {
    duelId: v.id("duels"),
    winnerIsPlayer1: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const duel = await ctx.db.get(args.duelId);
    if (!duel) return { ok: false as const, reason: "missing" };
    if (duel.status === "finished" && duel.statsAppliedAt != null) {
      const again = await applyDuelStatsOnce(ctx, args.duelId);
      return {
        ok: true as const,
        alreadyFinished: true as const,
        applied: again.applied,
      };
    }
    const winnerId =
      args.winnerIsPlayer1 === false ? duel.player2Id : duel.player1Id;
    await ctx.db.patch(args.duelId, {
      status: "finished",
      winnerId,
      endReason: "ko",
      endedAt: Date.now(),
      pendingCastId: undefined,
      turnDeadline: undefined,
    });
    const first = await applyDuelStatsOnce(ctx, args.duelId);
    const second = await applyDuelStatsOnce(ctx, args.duelId);
    return {
      ok: true as const,
      applied: first.applied,
      secondApplied: second.applied,
      winnerId,
    };
  },
});

/** Seed a judged spell onto a player for best-spell / damage checks. */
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
