import {
  internalMutation,
  internalQuery,
  query,
} from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import {
  START_HP,
  TURN_MS,
  echoKey,
  elementsForSpell,
} from "./lib/scoring";
import {
  type Tier,
  EPIC_PLUS,
  finalJudgedDamage,
  isTier,
  narrationTemplateFromLine,
  sanitizeNarration,
} from "./lib/tiers";

const tierValidator = v.union(
  v.literal("common"),
  v.literal("uncommon"),
  v.literal("rare"),
  v.literal("epic"),
  v.literal("legendary"),
  v.literal("mythic"),
);

function opponentId(
  duel: Doc<"duels">,
  casterId: Id<"players">,
): Id<"players"> {
  return duel.player1Id === casterId ? duel.player2Id : duel.player1Id;
}

function hpField(
  duel: Doc<"duels">,
  playerId: Id<"players">,
): "player1Hp" | "player2Hp" {
  return duel.player1Id === playerId ? "player1Hp" : "player2Hp";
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

/** Load spell + context for the judge action (cache key, name, base). */
export const getCastContext = internalQuery({
  args: { spellId: v.id("spells") },
  handler: async (ctx, args) => {
    const spell = await ctx.db.get(args.spellId);
    if (!spell) return null;

    let casterName = "Wizard";
    if (spell.playerId) {
      const player = await ctx.db.get(spell.playerId);
      if (player) casterName = player.displayName;
    } else if (spell.status === "pending" && spell.narration) {
      // Practice casts stash display name in narration until apply.
      casterName = spell.narration.slice(0, 40);
    }

    const normalizedKey = spell.normalizedKey ?? echoKey(spell.text);
    const cached = await ctx.db
      .query("judgements")
      .withIndex("by_normalizedKey", (q) =>
        q.eq("normalizedKey", normalizedKey),
      )
      .unique();

    return {
      spellId: spell._id,
      text: spell.text,
      status: spell.status ?? "applied",
      casterName,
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
      .collect();
  } else {
    rows = await ctx.db
      .query("spells")
      .withIndex("by_player", (q) => q.eq("player", playerKey))
      .collect();
  }

  const prior = rows.filter(
    (s) =>
      s._id !== excludeSpellId &&
      (s.status === "applied" || s.status === undefined) &&
      (s.normalizedKey ?? echoKey(s.text)) === normalizedKey,
  );

  let priorEpicPlusSameKey = 0;
  let priorMythicSameKey = 0;
  for (const s of prior) {
    if (s.tier && EPIC_PLUS.has(s.tier as Tier)) priorEpicPlusSameKey += 1;
    if (s.tier === "mythic") priorMythicSameKey += 1;
  }

  return {
    priorSameKeyCount: prior.length,
    priorEpicPlusSameKey,
    priorMythicSameKey,
  };
}

async function upsertJudgementCache(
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
      // Refresh flavour when a live LLM judgement arrives (fixes poisoned fallbacks).
      tier: args.tier,
      multiplier: args.multiplier,
      narrationTemplate: args.narrationTemplate,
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
  },
  handler: async (ctx, args) => {
    const spell = await ctx.db.get(args.spellId);
    if (!spell) return { ok: false as const, reason: "missing" };
    if (spell.status === "applied" || spell.status === "fizzled") {
      return { ok: true as const, idempotent: true as const };
    }

    const tier = (isTier(args.tier) ? args.tier : "common") as Tier;
    const multiplier = Math.max(0, Math.min(1, args.multiplier));
    let casterName = "Wizard";
    if (spell.playerId) {
      casterName =
        (await ctx.db.get(spell.playerId))?.displayName ?? "Wizard";
    } else if (spell.narration) {
      casterName = spell.narration.slice(0, 40);
    }
    const narration = sanitizeNarration(args.narration, casterName);
    const normalizedKey = spell.normalizedKey ?? echoKey(spell.text);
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
      priorSameKeyCount: counts.priorSameKeyCount,
      priorEpicPlusSameKey: counts.priorEpicPlusSameKey,
      priorMythicSameKey: counts.priorMythicSameKey,
    });

    const template = narrationTemplateFromLine(narration, casterName);
    const shouldCache = args.cacheResult !== false;
    if (shouldCache) {
      await upsertJudgementCache(ctx, {
        normalizedKey,
        tier,
        multiplier,
        narrationTemplate: template,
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

    if (!spell.duelId || !spell.playerId) {
      return { ok: true as const, damage, tier, narration };
    }

    const duel = await ctx.db.get(spell.duelId);
    if (!duel || duel.status !== "active") {
      return { ok: true as const, damage, tier, narration };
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
      status?: "finished";
      winnerId?: Id<"players">;
      endReason?: "ko" | "forfeit";
      endedAt?: number;
    } = {
      turnPlayerId: foeId,
      turnCounter: nextCounter,
      pendingCastId: undefined,
    };
    patch[foeHpKey] = nextFoeHp;

    if (nextFoeHp <= 0) {
      patch.status = "finished";
      patch.winnerId = spell.playerId;
      patch.endReason = "ko";
      patch.endedAt = now;
      patch.turnDeadline = undefined;
      await ctx.db.patch(duel._id, patch);
    } else {
      await ctx.db.patch(duel._id, patch);
      await scheduleTurnDeadline(ctx, duel._id, nextCounter);
    }

    return { ok: true as const, damage, tier, narration };
  },
});

/** Turn timed out: record a fizzle and pass the turn. */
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

    const caster = await ctx.db.get(duel.turnPlayerId);
    const name = caster?.displayName ?? "Wizard";
    const foeId = opponentId(duel, duel.turnPlayerId);
    const nextCounter = args.turnCounter + 1;
    const now = Date.now();

    await ctx.db.insert("spells", {
      text: "",
      player: caster?.guestId ?? String(duel.turnPlayerId),
      damage: 0,
      createdAt: now,
      roomId: duel.roomId,
      duelId: duel._id,
      playerId: duel.turnPlayerId,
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

    await ctx.db.patch(duel._id, {
      turnPlayerId: foeId,
      turnCounter: nextCounter,
      pendingCastId: undefined,
    });
    await scheduleTurnDeadline(ctx, duel._id, nextCounter);
    return { ok: true as const };
  },
});

export type PlayerStats = {
  hp: number;
  casts: number;
  totalDamage: number;
  echoes: number;
  fizzles: number;
  highestTier: Tier | null;
  avgCastTimeMs: number | null;
  fastestCastTimeMs: number | null;
};

async function statsForPlayer(
  ctx: QueryCtx,
  duel: Doc<"duels">,
  playerId: Id<"players">,
): Promise<PlayerStats> {
  const rows = await ctx.db
    .query("spells")
    .withIndex("by_duelId_and_playerId", (q) =>
      q.eq("duelId", duel._id).eq("playerId", playerId),
    )
    .collect();

  let casts = 0;
  let totalDamage = 0;
  let echoes = 0;
  let fizzles = 0;
  let highest: Tier | null = null;
  const times: number[] = [];

  for (const s of rows) {
    if (s.status === "fizzled") {
      fizzles += 1;
      continue;
    }
    if (s.status === "pending") continue;
    casts += 1;
    totalDamage += s.damage;
    if (s.repeated) echoes += 1;
    if (s.castTimeMs != null) times.push(s.castTimeMs);
    if (s.tier && isTier(s.tier)) {
      if (
        !highest ||
        ["common", "uncommon", "rare", "epic", "legendary", "mythic"].indexOf(
          s.tier,
        ) >
          ["common", "uncommon", "rare", "epic", "legendary", "mythic"].indexOf(
            highest,
          )
      ) {
        highest = s.tier;
      }
    }
  }

  const hp =
    duel.player1Id === playerId ? duel.player1Hp : duel.player2Hp;

  return {
    hp,
    casts,
    totalDamage,
    echoes,
    fizzles,
    highestTier: highest,
    avgCastTimeMs:
      times.length > 0
        ? Math.round(times.reduce((a, b) => a + b, 0) / times.length)
        : null,
    fastestCastTimeMs: times.length > 0 ? Math.min(...times) : null,
  };
}

/** Per-player duel stats derived from spells rows. */
export const duelStats = query({
  args: {
    duelId: v.id("duels"),
  },
  handler: async (ctx, args) => {
    const duel = await ctx.db.get(args.duelId);
    if (!duel) return null;
    const [player1, player2] = await Promise.all([
      statsForPlayer(ctx, duel, duel.player1Id),
      statsForPlayer(ctx, duel, duel.player2Id),
    ]);
    return { player1, player2, startHp: START_HP };
  },
});

/** Practice: poll a pending spell until judged. */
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

/** Cache lookup for preview / judge actions. */
export const getCachedJudgement = internalQuery({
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
      tier: row.tier,
      multiplier: row.multiplier,
      narrationTemplate: row.narrationTemplate,
      timesCast: row.timesCast,
    };
  },
});

/** Upsert judgement cache from preview (no HP writes). */
export const recordPreviewCache = internalMutation({
  args: {
    normalizedKey: v.string(),
    tier: tierValidator,
    multiplier: v.number(),
    narrationTemplate: v.string(),
  },
  handler: async (ctx, args) => {
    if (!args.normalizedKey) return { ok: false as const };
    await upsertJudgementCache(ctx, {
      normalizedKey: args.normalizedKey,
      tier: args.tier as Tier,
      multiplier: Math.max(0, Math.min(1, args.multiplier)),
      narrationTemplate: args.narrationTemplate,
    });
    return { ok: true as const };
  },
});
