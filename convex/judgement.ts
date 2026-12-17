import {
  internalMutation,
  internalQuery,
  query,
} from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { TURN_MS, llmIdentityBudgetKey } from "./lib/constants";
import { cacheKey, elementsForSpell } from "./lib/scoring";
import {
  type Tier,
  DEFAULT_OPPONENT_NAME,
  fallbackNarration,
  fallbackTierForSpell,
  fillNarrationTemplate,
  finalJudgedDamage,
  isEpicPlus,
  isTier,
  narrationWithNamePlaceholders,
  sanitizeNarration,
  sanitizeOpponentName,
  tierValidator,
  toCacheNarrationTemplate,
} from "./lib/tiers";
import {
  MAX_CONSECUTIVE_FIZZLES,
  STATS_SPELL_LIMIT,
  hpField,
  opponentId,
} from "./lib/duel";
import {
  applyDuelStatsOnce,
  applyPracticeSpellStats,
} from "./lib/stats";
import { scheduleAiThinking } from "./lib/aiSchedule";
import { readLlmBreakerSnapshot } from "./llmBreaker";

const RATE_WINDOW_MS = 60_000;
const GUEST_LLM_PER_MIN = 12;
const GLOBAL_LLM_PER_MIN = 120;
const GLOBAL_RATE_KEY = "__global_llm__";

/**
 * Load the foe display name for a cast: Practice → DEFAULT_OPPONENT_NAME,
 * room → sanitized rival name (or default when missing).
 */
async function resolveOpponentName(
  ctx: MutationCtx | QueryCtx,
  duelId: Id<"duels"> | undefined,
  casterId: Id<"players"> | undefined,
): Promise<string> {
  if (!duelId || !casterId) return DEFAULT_OPPONENT_NAME;
  const duel = await ctx.db.get(duelId);
  if (!duel) return DEFAULT_OPPONENT_NAME;
  const foeId = opponentId(duel, casterId);
  const foe = await ctx.db.get(foeId);
  const trimmed = foe?.displayName?.trim();
  if (!trimmed) return DEFAULT_OPPONENT_NAME;
  return sanitizeOpponentName(trimmed);
}

async function scheduleTurnDeadline(
  ctx: MutationCtx,
  duelId: Id<"duels">,
  turnCounter: number,
  delayMs: number = TURN_MS,
) {
  const deadline = Date.now() + delayMs;
  await ctx.db.patch(duelId, { turnDeadline: deadline });
  await ctx.scheduler.runAfter(delayMs, internal.judgement.fizzleTurn, {
    duelId,
    turnCounter,
  });
  return deadline;
}

async function abandonDuel(ctx: MutationCtx, duel: Doc<"duels">) {
  const now = Date.now();
  await ctx.db.patch(duel._id, {
    status: "finished",
    endReason: "abandoned",
    winnerId: undefined,
    endedAt: now,
    pendingCastId: undefined,
    turnDeadline: undefined,
  });
  await ctx.db.patch(duel.roomId, {
    status: "closed",
  });
  await applyDuelStatsOnce(ctx, duel._id);
}

/** Load spell + context for the judge action (cache key, name, base). */
export const getCastContext = internalQuery({
  args: { spellId: v.id("spells") },
  handler: async (ctx, args) => {
    const spell = await ctx.db.get(args.spellId);
    if (!spell) return null;

    let casterName = spell.casterName?.trim() || "Wizard";
    let guestId = spell.guestId ?? null;
    let rateLimitKey = spell.rateLimitKey ?? null;
    let isAiCaster = false;
    if (spell.playerId) {
      const player = await ctx.db.get(spell.playerId);
      if (player) {
        casterName = player.displayName;
        isAiCaster = player.isAi === true;
        // AI seats have no guestId; keep spell.rateLimitKey (human accounting).
        if (!isAiCaster) {
          guestId = guestId ?? player.guestId ?? null;
          rateLimitKey =
            rateLimitKey ??
            player.workosUserId ??
            player.guestId ??
            null;
        }
      }
    }

    const opponentName = await resolveOpponentName(
      ctx,
      spell.duelId,
      spell.playerId,
    );

    let forceLocalJudge = false;
    if (spell.duelId) {
      const duel = await ctx.db.get(spell.duelId);
      forceLocalJudge = duel?.forceLocalJudge === true;
    }

    const normalizedKey = spell.normalizedKey || cacheKey(spell.text);
    const cached =
      normalizedKey === ""
        ? null
        : await ctx.db
            .query("judgements")
            .withIndex("by_normalizedKey", (q) =>
              q.eq("normalizedKey", normalizedKey),
            )
            .unique();

    const status = spell.status ?? "applied";
    // Pending casts need the breaker in this same snapshot. Settled casts
    // return before the judge reads it, so skip the extra lookup.
    const breakerOpen =
      status === "applied" || status === "fizzled"
        ? false
        : (await readLlmBreakerSnapshot(ctx)).open;

    return {
      spellId: spell._id,
      text: spell.text,
      status,
      /** Gemini cooldown is in the future. Pending casts only. */
      breakerOpen,
      casterName,
      opponentName,
      guestId,
      /** Prefer WorkOS subject, else guestId, for LLM budget buckets. */
      rateLimitKey: rateLimitKey ?? guestId,
      /** AI casts already consumed human budget in runAiTurn — skip second charge. */
      isAiCaster,
      /** Budget decision preserved from runAiTurn for AI casters. */
      allowLlm: spell.allowLlm === true,
      /** Test-only duel flag: local judge, no Gemini. */
      forceLocalJudge,
      normalizedKey,
      baseDamage: spell.baseDamage ?? spell.damage,
      duelId: spell.duelId ?? null,
      playerId: spell.playerId ?? null,
      cached: cached
        ? {
            tier: cached.tier,
            multiplier: cached.multiplier,
            narrationTemplate: cached.narrationTemplate,
          }
        : null,
    };
  },
});

async function antiFarmCounts(
  ctx: MutationCtx,
  duelId: Id<"duels"> | undefined,
  playerId: Id<"players"> | undefined,
  playerKey: string,
  normalizedKey: string,
  excludeSpellId: Id<"spells">,
) {
  let rows: Doc<"spells">[];
  if (duelId && playerId) {
    rows = await ctx.db
      .query("spells")
      .withIndex("by_duelId_and_playerId", (q) =>
        q.eq("duelId", duelId).eq("playerId", playerId),
      )
      .order("desc")
      .take(STATS_SPELL_LIMIT);
  } else {
    rows = await ctx.db
      .query("spells")
      .withIndex("by_player", (q) => q.eq("player", playerKey))
      .order("desc")
      .take(STATS_SPELL_LIMIT);
  }

  if (normalizedKey === "") {
    return { priorEpicPlusSameKey: 0, priorMythicSameKey: 0 };
  }

  const prior = rows.filter(
    (s) =>
      s._id !== excludeSpellId &&
      (s.status === "applied" || s.status === undefined) &&
      (s.normalizedKey || cacheKey(s.text)) === normalizedKey,
  );

  let priorEpicPlusSameKey = 0;
  let priorMythicSameKey = 0;
  for (const s of prior) {
    if (s.tier && isEpicPlus(s.tier as Tier)) priorEpicPlusSameKey += 1;
    if (s.tier === "mythic") priorMythicSameKey += 1;
  }

  return {
    priorEpicPlusSameKey,
    priorMythicSameKey,
  };
}

/** Cache hit: count another cast without touching tier or narration. */
async function bumpJudgementTimesCast(
  ctx: MutationCtx,
  normalizedKey: string,
) {
  const existing = await ctx.db
    .query("judgements")
    .withIndex("by_normalizedKey", (q) =>
      q.eq("normalizedKey", normalizedKey),
    )
    .unique();
  if (!existing) return;
  await ctx.db.patch(existing._id, {
    timesCast: existing.timesCast + 1,
    updatedAt: Date.now(),
  });
}

/** Insert-only judgements cache: never overwrite tier/narration once set. */
async function insertJudgementCache(
  ctx: MutationCtx,
  args: {
    normalizedKey: string;
    tier: Tier;
    multiplier: number;
    narrationTemplate: string;
  },
) {
  const existing = await ctx.db
    .query("judgements")
    .withIndex("by_normalizedKey", (q) =>
      q.eq("normalizedKey", args.normalizedKey),
    )
    .unique();
  const now = Date.now();
  if (existing) {
    await ctx.db.patch(existing._id, {
      timesCast: existing.timesCast + 1,
      updatedAt: now,
    });
    return existing._id;
  }
  return await ctx.db.insert("judgements", {
    normalizedKey: args.normalizedKey,
    tier: args.tier,
    multiplier: args.multiplier,
    narrationTemplate: args.narrationTemplate,
    timesCast: 1,
    createdAt: now,
    updatedAt: now,
  });
}

async function bumpRateWindow(
  ctx: MutationCtx,
  key: string,
  limit: number,
  now: number,
): Promise<boolean> {
  const row = await ctx.db
    .query("rateLimits")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();

  if (!row || now - row.windowStart >= RATE_WINDOW_MS) {
    if (row) {
      await ctx.db.patch(row._id, { windowStart: now, count: 1 });
    } else {
      await ctx.db.insert("rateLimits", {
        key,
        windowStart: now,
        count: 1,
      });
    }
    return true;
  }

  if (row.count >= limit) {
    return false;
  }
  await ctx.db.patch(row._id, { count: row.count + 1 });
  return true;
}

/**
 * Fixed-window LLM budget: identity ≤12/min and global ≤120/min.
 * Key is WorkOS subject when signed in, else guestId (plus global bucket).
 * Returns allowLlm=false when exceeded (caller uses local fallback).
 */
export const consumeLlmBudget = internalMutation({
  args: {
    guestId: v.optional(v.string()),
    rateLimitKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const identityKey =
      args.rateLimitKey?.trim() || args.guestId?.trim() || null;
    if (identityKey) {
      const ok = await bumpRateWindow(
        ctx,
        llmIdentityBudgetKey(identityKey),
        GUEST_LLM_PER_MIN,
        now,
      );
      if (!ok) return { allowLlm: false as const };
    }
    const globalOk = await bumpRateWindow(
      ctx,
      GLOBAL_RATE_KEY,
      GLOBAL_LLM_PER_MIN,
      now,
    );
    return { allowLlm: globalOk };
  },
});

type ApplyArgs = {
  spellId: Id<"spells">;
  tier: Tier;
  multiplier: number;
  narration: string;
  fromCache: boolean;
  cacheResult?: boolean;
  /** When true, personal history shaped narration — never write the shared cache. */
  memoryAware?: boolean;
};

async function applyJudgementCore(ctx: MutationCtx, args: ApplyArgs) {
  const spell = await ctx.db.get(args.spellId);
  if (!spell) return { ok: false as const, reason: "missing" };
  if (spell.status === "applied" || spell.status === "fizzled") {
    return { ok: true as const, idempotent: true as const };
  }

  const tier = (isTier(args.tier) ? args.tier : "common") as Tier;
  const multiplier = Math.max(0, Math.min(1, args.multiplier));
  let casterName = spell.casterName?.trim() || "Wizard";
  if (spell.playerId) {
    casterName =
      (await ctx.db.get(spell.playerId))?.displayName ?? casterName;
  }
  const opponentName = await resolveOpponentName(
    ctx,
    spell.duelId,
    spell.playerId,
  );
  const normalizedKey = spell.normalizedKey || cacheKey(spell.text);
  // Convert real names → {caster}/{opponent} once; reuse for apply + cache.
  const tokenizedTemplate = toCacheNarrationTemplate(
    args.narration,
    casterName,
    opponentName,
  );
  const personalizedTemplate =
    tokenizedTemplate ??
    narrationWithNamePlaceholders(args.narration, casterName, opponentName);
  // Memory-aware casts must not populate the shared judgements cache at all
  // (no canned fallback line, no history-influenced tier/narration leak).
  const cacheTemplate = args.memoryAware ? null : tokenizedTemplate;
  const narration = fillNarrationTemplate(
    personalizedTemplate,
    casterName,
    opponentName,
  );
  const base = spell.baseDamage ?? spell.damage;
  const repeated = spell.repeated ?? false;

  const counts = await antiFarmCounts(
    ctx,
    spell.duelId,
    spell.playerId,
    spell.player,
    normalizedKey,
    spell._id,
  );

  const damage = finalJudgedDamage({
    tier,
    multiplier,
    baseDamage: base,
    repeated,
    priorEpicPlusSameKey: counts.priorEpicPlusSameKey,
    priorMythicSameKey: counts.priorMythicSameKey,
  });

  const shouldCache =
    !args.memoryAware &&
    args.cacheResult === true &&
    normalizedKey !== "" &&
    cacheTemplate != null;
  // Memory-aware cache hits still count (timesCast) but must not replace the
  // shared generic template with personal narration.
  if (args.fromCache && args.memoryAware && normalizedKey !== "") {
    await bumpJudgementTimesCast(ctx, normalizedKey);
  } else if (shouldCache) {
    await insertJudgementCache(ctx, {
      normalizedKey,
      tier,
      multiplier,
      narrationTemplate: cacheTemplate!,
    });
  }

  const now = Date.now();
  await ctx.db.patch(spell._id, {
    status: "applied",
    tier,
    multiplier,
    narration,
    damage,
    appliedAt: now,
    elements: spell.elements ?? elementsForSpell(spell.text),
  });

  // Practice: bump damage/best-spell stats (not wins/losses).
  if (!spell.duelId) {
    const refreshed = await ctx.db.get(spell._id);
    if (refreshed) await applyPracticeSpellStats(ctx, refreshed);
    return {
      ok: true as const,
      damage,
      tier,
      narration,
      fromCache: args.fromCache,
    };
  }

  if (!spell.playerId) {
    return {
      ok: true as const,
      damage,
      tier,
      narration,
      fromCache: args.fromCache,
    };
  }

  const duel = await ctx.db.get(spell.duelId);
  if (!duel || duel.status !== "active") {
    return {
      ok: true as const,
      damage,
      tier,
      narration,
      fromCache: args.fromCache,
    };
  }

  // Only the pending cast for this duel may apply HP (idempotent lock).
  if (duel.pendingCastId && duel.pendingCastId !== spell._id) {
    return { ok: false as const, reason: "not-pending" };
  }

  const foeId = opponentId(duel, spell.playerId);
  const foeHpKey = hpField(duel, foeId);
  const nextFoeHp = Math.max(0, duel[foeHpKey] - damage);
  const nextCounter = (duel.turnCounter ?? 0) + 1;

  const patch: {
    player1Hp?: number;
    player2Hp?: number;
    turnPlayerId: Id<"players">;
    turnCounter: number;
    turnDeadline?: number;
    pendingCastId?: undefined;
    consecutiveFizzles?: number;
    status?: "finished";
    winnerId?: Id<"players">;
    endReason?: "ko" | "forfeit" | "abandoned" | "merged";
    endedAt?: number;
  } = {
    turnPlayerId: foeId,
    turnCounter: nextCounter,
    pendingCastId: undefined,
    consecutiveFizzles: 0,
  };
  patch[foeHpKey] = nextFoeHp;

  if (nextFoeHp <= 0) {
    patch.status = "finished";
    patch.winnerId = spell.playerId;
    patch.endReason = "ko";
    patch.endedAt = now;
    patch.turnDeadline = undefined;
    await ctx.db.patch(duel._id, {
      ...patch,
      aiThinking: false,
    });
    await applyDuelStatsOnce(ctx, duel._id);
  } else {
    const foeIsAi = duel.isVsAi && foeId === duel.player2Id;
    // Deadline / aiThinking are set by scheduleTurnDeadline / scheduleAiThinking.
    await ctx.db.patch(duel._id, {
      ...patch,
      turnDeadline: undefined,
      aiThinking: false,
    });
    if (foeIsAi) {
      await scheduleAiThinking(ctx, duel._id, nextCounter);
    } else {
      await scheduleTurnDeadline(ctx, duel._id, nextCounter);
    }
  }

  return {
    ok: true as const,
    damage,
    tier,
    narration,
    fromCache: args.fromCache,
  };
}

/**
 * Apply a judgement to a pending spell. Idempotent: a second call is a no-op.
 * Room duels take damage + turn switch; practice only patches the spell row.
 */
export const applyJudgement = internalMutation({
  args: {
    spellId: v.id("spells"),
    tier: tierValidator,
    multiplier: v.number(),
    narration: v.string(),
    fromCache: v.boolean(),
    /** Skip writing weak timeout/fallback results into the global cache. */
    cacheResult: v.optional(v.boolean()),
    /** Personal-history narration: skip shared judgements cache entirely. */
    memoryAware: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    return await applyJudgementCore(ctx, {
      spellId: args.spellId,
      tier: args.tier as Tier,
      multiplier: args.multiplier,
      narration: args.narration,
      fromCache: args.fromCache,
      cacheResult: args.cacheResult,
      memoryAware: args.memoryAware === true,
    });
  },
});

/** Local fallback if judgeCast never finishes (stuck pending lock). */
export const watchdogPendingCast = internalMutation({
  args: { spellId: v.id("spells") },
  handler: async (ctx, args) => {
    const spell = await ctx.db.get(args.spellId);
    if (!spell || spell.status !== "pending") {
      return { ok: false as const, reason: "not-pending" };
    }

    let casterName = spell.casterName?.trim() || "Wizard";
    if (spell.playerId) {
      casterName =
        (await ctx.db.get(spell.playerId))?.displayName ?? casterName;
    }
    const opponentName = await resolveOpponentName(
      ctx,
      spell.duelId,
      spell.playerId,
    );
    const base = spell.baseDamage ?? spell.damage;
    const tier = fallbackTierForSpell(spell.text, base);
    const multiplier = 0.45;
    const narration = fallbackNarration(
      tier,
      casterName,
      opponentName,
      spell.text,
    );

    return await applyJudgementCore(ctx, {
      spellId: args.spellId,
      tier,
      multiplier,
      narration,
      fromCache: false,
      cacheResult: false,
    });
  },
});

/** Turn timed out: record a fizzle and pass the turn (or abandon if idle). */
export const fizzleTurn = internalMutation({
  args: {
    duelId: v.id("duels"),
    turnCounter: v.number(),
  },
  handler: async (ctx, args) => {
    const duel = await ctx.db.get(args.duelId);
    if (!duel || duel.status !== "active") return { ok: false as const };
    if ((duel.turnCounter ?? 0) !== args.turnCounter) {
      return { ok: false as const, reason: "stale" };
    }
    if (duel.pendingCastId) {
      // Judgement in flight — timer resumes after apply.
      return { ok: false as const, reason: "pending" };
    }
    // AI turns never use the player turn timer.
    if (duel.isVsAi && duel.turnPlayerId === duel.player2Id) {
      return { ok: false as const, reason: "ai-turn" };
    }

    const caster = await ctx.db.get(duel.turnPlayerId);
    const name = caster?.displayName ?? "Wizard";
    const foeId = opponentId(duel, duel.turnPlayerId);
    const nextCounter = args.turnCounter + 1;
    const now = Date.now();
    const consecutiveFizzles = (duel.consecutiveFizzles ?? 0) + 1;

    await ctx.db.insert("spells", {
      text: "",
      player: caster?.guestId ?? String(duel.turnPlayerId),
      damage: 0,
      createdAt: now,
      roomId: duel.roomId,
      duelId: duel._id,
      playerId: duel.turnPlayerId,
      guestId: caster?.guestId,
      casterName: name,
      status: "fizzled",
      tier: "common",
      narration: sanitizeNarration(
        `${name} hesitated and the spell fizzled`,
        name,
      ),
      appliedAt: now,
      elements: [],
      normalizedKey: "",
      repeated: false,
    });

    if (consecutiveFizzles >= MAX_CONSECUTIVE_FIZZLES) {
      await ctx.db.patch(duel._id, {
        turnPlayerId: foeId,
        turnCounter: nextCounter,
        pendingCastId: undefined,
        consecutiveFizzles,
        aiThinking: false,
      });
      const refreshed = await ctx.db.get(duel._id);
      if (refreshed) await abandonDuel(ctx, refreshed);
      return { ok: true as const, abandoned: true as const };
    }

    const foeIsAi = duel.isVsAi && foeId === duel.player2Id;
    await ctx.db.patch(duel._id, {
      turnPlayerId: foeId,
      turnCounter: nextCounter,
      pendingCastId: undefined,
      consecutiveFizzles,
      aiThinking: false,
      turnDeadline: undefined,
    });
    if (foeIsAi) {
      await scheduleAiThinking(ctx, duel._id, nextCounter);
    } else {
      await scheduleTurnDeadline(ctx, duel._id, nextCounter);
    }
    return { ok: true as const };
  },
});

/** Practice: subscribe to a pending spell until judged. */
export const getSpell = query({
  args: { spellId: v.id("spells") },
  handler: async (ctx, args) => {
    const spell = await ctx.db.get(args.spellId);
    if (!spell) return null;
    return {
      spellId: spell._id,
      text: spell.text,
      damage: spell.damage,
      status: spell.status ?? "applied",
      tier: spell.tier ?? null,
      narration: spell.narration ?? null,
      repeated: spell.repeated ?? false,
      elements: spell.elements ?? [],
      createdAt: spell.createdAt,
      appliedAt: spell.appliedAt ?? null,
    };
  },
});
