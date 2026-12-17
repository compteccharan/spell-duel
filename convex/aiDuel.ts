/**
 * Duel the AI: start/rematch + server-side AI turn (Mastra rival → same judge path).
 */
import {
  internalMutation,
  internalQuery,
  mutation,
} from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { ConvexError, v } from "convex/values";
import { TURN_MS } from "./lib/constants";
import {
  baseDamage,
  cacheKey,
  elementsForSpell,
} from "./lib/scoring";
import { WATCHDOG_MS, opponentId } from "./lib/duel";
import {
  allocateRoomCode,
  closeRoom,
  forfeitActiveDuel,
  startActiveDuel,
} from "./lib/roomDuel";
import {
  ensureActorPlayer,
  newPlayerDefaults,
  rateLimitKeyForPlayer,
  resolveActor,
} from "./lib/identity";
import { aiBoardPatch, pvpBoardPatch } from "./lib/leaderboard";
import { nameKey } from "./lib/names";
import { sanitizeNarration } from "./lib/tiers";
import {
  aiSpellPlayerKey,
  counterElement,
  isAiDifficulty,
  rivalByKey,
  rivalForDifficulty,
  type AiDifficulty,
  type AiRival,
} from "./ai/rivals";

/**
 * Ensure a synthetic AI seat exists. No guestId — seats are keyed by
 * aiRivalKey and cannot be claimed via resolveActor / mergeGuest.
 */
async function ensureAiPlayer(
  ctx: MutationCtx,
  rival: AiRival,
): Promise<Id<"players">> {
  const existing = await ctx.db
    .query("players")
    .withIndex("by_aiRivalKey", (q) => q.eq("aiRivalKey", rival.key))
    .unique();

  if (existing) {
    const needsPatch =
      existing.displayName !== rival.name ||
      existing.avatar !== rival.favoriteElement ||
      !existing.isAi ||
      existing.aiRivalKey !== rival.key ||
      existing.guestId != null ||
      existing.isGuest ||
      existing.pvpListed === true ||
      existing.aiListed === true;
    if (needsPatch) {
      await ctx.db.patch(existing._id, {
        displayName: rival.name,
        nameLower: nameKey(rival.name),
        avatar: rival.favoriteElement,
        isAi: true,
        aiRivalKey: rival.key,
        isGuest: false,
        guestId: undefined,
        updatedAt: Date.now(),
        ...pvpBoardPatch(true, existing.wins ?? 0, existing.losses ?? 0),
        ...aiBoardPatch(true, existing.aiWins ?? 0, existing.aiLosses ?? 0),
      });
    }
    return existing._id;
  }

  return await ctx.db.insert("players", {
    displayName: rival.name,
    nameLower: nameKey(rival.name),
    isGuest: false,
    isAi: true,
    aiRivalKey: rival.key,
    ...newPlayerDefaults(),
    ...pvpBoardPatch(true, 0, 0),
    ...aiBoardPatch(true, 0, 0),
    avatar: rival.favoriteElement,
  });
}

/** True when this room is (or was) an AI duel seat. */
async function roomIsAiDuel(
  ctx: MutationCtx,
  room: Doc<"rooms">,
): Promise<boolean> {
  if (room.challengerPlayerId) {
    const challenger = await ctx.db.get(room.challengerPlayerId);
    if (challenger?.isAi) return true;
  }
  if (room.activeDuelId) {
    const duel = await ctx.db.get(room.activeDuelId);
    if (duel?.isVsAi) return true;
  }
  return false;
}

async function startAiDuelRow(
  ctx: MutationCtx,
  room: Doc<"rooms">,
  humanId: Id<"players">,
  aiId: Id<"players">,
  difficulty: AiDifficulty,
  rivalKey: string,
  turnPlayerId: Id<"players">,
): Promise<Id<"duels">> {
  return await startActiveDuel(ctx, {
    room,
    player1Id: humanId,
    player2Id: aiId,
    turnPlayerId,
    isVsAi: true,
    aiDifficulty: difficulty,
    aiRivalKey: rivalKey,
  });
}

/** Create a private AI duel room for the resolved actor. */
export const startAiDuel = mutation({
  args: {
    difficulty: v.string(),
    guestId: v.optional(v.string()),
    displayName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    if (!isAiDifficulty(args.difficulty)) {
      throw new ConvexError("Pick Apprentice, Adept, or Archmage.");
    }
    const difficulty = args.difficulty;
    const humanId = await ensureActorPlayer(
      ctx,
      args.guestId,
      args.displayName ?? "Wizard",
      { explicit: Boolean(args.displayName?.trim()) },
    );
    const rival = rivalForDifficulty(difficulty);
    const aiId = await ensureAiPlayer(ctx, rival);

    const code = await allocateRoomCode(ctx);
    const roomId = await ctx.db.insert("rooms", {
      code,
      hostPlayerId: humanId,
      challengerPlayerId: aiId,
      status: "waiting",
      createdAt: Date.now(),
    });
    const room = (await ctx.db.get(roomId))!;
    const duelId = await startAiDuelRow(
      ctx,
      room,
      humanId,
      aiId,
      difficulty,
      rival.key,
      humanId,
    );
    return {
      code,
      duelId,
      difficulty,
      aiName: rival.name,
      aiRivalKey: rival.key,
    };
  },
});

/** Rematch in the same AI room (same difficulty/rival). Idempotent. */
export const rematchAiDuel = mutation({
  args: {
    roomCode: v.string(),
    guestId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const code = args.roomCode.trim().toUpperCase();
    const room = await ctx.db
      .query("rooms")
      .withIndex("by_code", (q) => q.eq("code", code))
      .unique();
    if (!room) throw new ConvexError("Room not found.");
    if (room.status === "closed") {
      throw new ConvexError("This duel is closed.");
    }

    const player = await resolveActor(ctx, args.guestId);
    if (!player || room.hostPlayerId !== player._id) {
      throw new ConvexError("You are not in this duel.");
    }

    if (!(await roomIsAiDuel(ctx, room))) {
      throw new ConvexError("Not an AI duel.");
    }

    const aiId = room.challengerPlayerId;
    if (!aiId) throw new ConvexError("Missing AI rival.");

    let difficulty: AiDifficulty = "adept";
    let rivalKey = "sylvara";
    let turnPlayerId: Id<"players"> = player._id;

    if (room.activeDuelId) {
      const current = await ctx.db.get(room.activeDuelId);
      if (current?.status === "active") {
        return { duelId: current._id, reused: true as const, code: room.code };
      }
      if (current) {
        if (current.aiDifficulty && isAiDifficulty(current.aiDifficulty)) {
          difficulty = current.aiDifficulty;
        }
        if (current.aiRivalKey) rivalKey = current.aiRivalKey;
        if (current.winnerId) {
          turnPlayerId = opponentId(current, current.winnerId);
        }
      }
    }

    const rival = rivalByKey(rivalKey) ?? rivalForDifficulty(difficulty);
    await ensureAiPlayer(ctx, rival);

    const duelId = await startAiDuelRow(
      ctx,
      room,
      player._id,
      aiId,
      difficulty,
      rival.key,
      turnPlayerId,
    );
    return { duelId, reused: false as const, code: room.code };
  },
});

/** Leave / close an AI duel room (forfeit if mid-fight). */
export const leaveAiDuel = mutation({
  args: {
    roomCode: v.string(),
    guestId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const code = args.roomCode.trim().toUpperCase();
    const room = await ctx.db
      .query("rooms")
      .withIndex("by_code", (q) => q.eq("code", code))
      .unique();
    if (!room || room.status === "closed") return { ok: true as const };

    const player = await resolveActor(ctx, args.guestId);
    if (!player || room.hostPlayerId !== player._id) {
      return { ok: true as const };
    }

    if (!(await roomIsAiDuel(ctx, room))) {
      return { ok: true as const };
    }

    if (room.activeDuelId) {
      const duel = await ctx.db.get(room.activeDuelId);
      if (duel && duel.status === "active" && duel.isVsAi) {
        await forfeitActiveDuel(ctx, duel, duel.player2Id);
      }
    }

    await closeRoom(ctx, room, player._id);
    return { ok: true as const };
  },
});

/** Shared AI turn context derivation (production + test helpers). */
export async function loadAiTurnContext(
  ctx: QueryCtx,
  duelId: Id<"duels">,
) {
  const duel = await ctx.db.get(duelId);
  if (!duel || !duel.isVsAi) return null;
  if (duel.status !== "active") return null;

  const aiPlayer = await ctx.db.get(duel.player2Id);
  const human = await ctx.db.get(duel.player1Id);
  if (!aiPlayer || !human) return null;

  const difficulty =
    duel.aiDifficulty && isAiDifficulty(duel.aiDifficulty)
      ? duel.aiDifficulty
      : "adept";
  const rival =
    (duel.aiRivalKey ? rivalByKey(duel.aiRivalKey) : null) ??
    rivalForDifficulty(difficulty);

  // Derived player last cast only — never raw text for the rival prompt.
  const recent = await ctx.db
    .query("spells")
    .withIndex("by_duelId_and_playerId", (q) =>
      q.eq("duelId", duel._id).eq("playerId", human._id),
    )
    .order("desc")
    .take(8);
  const lastHuman = recent.find((s) => s.status === "applied");
  const playerLastElement = lastHuman?.elements?.[0] ?? null;
  const playerLastTier =
    typeof lastHuman?.tier === "string" ? lastHuman.tier : null;

  return {
    duelId: duel._id,
    roomId: duel.roomId,
    status: duel.status,
    turnPlayerId: duel.turnPlayerId,
    aiPlayerId: aiPlayer._id,
    humanPlayerId: human._id,
    pendingCastId: duel.pendingCastId ?? null,
    aiThinking: duel.aiThinking === true,
    forceAiModelFailure: duel.forceAiModelFailure === true,
    forceAiFizzle: duel.forceAiFizzle === true,
    difficulty,
    rivalKey: rival.key,
    rivalName: rival.name,
    rivalFavorite: rival.favoriteElement,
    rivalVoice: rival.voice,
    playerLastElement,
    playerLastTier,
    counterElement: counterElement(playerLastElement),
    humanRateLimitKey: rateLimitKeyForPlayer(human),
    humanGuestId: human.guestId ?? null,
    turnCounter: duel.turnCounter ?? 0,
  };
}

/** Context for the AI turn action. */
export const getAiTurnContext = internalQuery({
  args: { duelId: v.id("duels") },
  handler: async (ctx, args) => loadAiTurnContext(ctx, args.duelId),
});

/** Insert AI pending spell (or intentional fizzle) after the rival agent returns. */
export const commitAiCast = internalMutation({
  args: {
    duelId: v.id("duels"),
    text: v.string(),
    taunt: v.string(),
    fizzle: v.optional(v.boolean()),
    engine: v.optional(v.string()),
    /** Expected turn epoch; rejects stale generators from earlier turns. */
    turnCounter: v.optional(v.number()),
    /** Budget decision from runAiTurn — preserved for judgeCast. */
    allowLlm: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const duel = await ctx.db.get(args.duelId);
    if (!duel || duel.status !== "active" || !duel.isVsAi) {
      return { ok: false as const, reason: "inactive" };
    }
    if (duel.pendingCastId) {
      return { ok: false as const, reason: "already-pending" };
    }
    if (duel.turnPlayerId !== duel.player2Id) {
      return { ok: false as const, reason: "not-ai-turn" };
    }
    if (
      args.turnCounter !== undefined &&
      (duel.turnCounter ?? 0) !== args.turnCounter
    ) {
      return { ok: false as const, reason: "stale-turn" };
    }

    const ai = await ctx.db.get(duel.player2Id);
    const human = await ctx.db.get(duel.player1Id);
    if (!ai || !human) return { ok: false as const, reason: "missing-players" };

    const now = Date.now();
    const taunt = args.taunt.replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, 120);
    const rivalKey = duel.aiRivalKey ?? ai.aiRivalKey ?? "ai";
    const aiPlayerKey = aiSpellPlayerKey(rivalKey);
    // Human key for rate-limit accounting only — spell ownership stays on AI.
    const humanRlKey = rateLimitKeyForPlayer(human);

    if (args.fizzle) {
      const nextCounter = (duel.turnCounter ?? 0) + 1;
      await ctx.db.insert("spells", {
        text: "",
        player: aiPlayerKey,
        damage: 0,
        createdAt: now,
        roomId: duel.roomId,
        duelId: duel._id,
        playerId: ai._id,
        guestId: undefined,
        rateLimitKey: humanRlKey,
        casterName: ai.displayName,
        status: "fizzled",
        tier: "common",
        narration: sanitizeNarration(
          `${ai.displayName} stumbled and the spell fizzled`,
          ai.displayName,
        ),
        appliedAt: now,
        elements: [],
        normalizedKey: "",
        repeated: false,
      });
      await ctx.db.patch(duel._id, {
        turnPlayerId: human._id,
        turnCounter: nextCounter,
        pendingCastId: undefined,
        consecutiveFizzles: 0,
        aiThinking: false,
        aiTaunt: taunt || undefined,
        forceAiModelFailure: undefined,
        forceAiFizzle: undefined,
      });
      const deadline = now + TURN_MS;
      await ctx.db.patch(duel._id, { turnDeadline: deadline });
      await ctx.scheduler.runAfter(TURN_MS, internal.judgement.fizzleTurn, {
        duelId: duel._id,
        turnCounter: nextCounter,
      });
      return { ok: true as const, fizzled: true as const };
    }

    const text = args.text.trim().slice(0, 200);
    if (!text) return { ok: false as const, reason: "empty-spell" };

    const recent = await ctx.db
      .query("spells")
      .withIndex("by_duelId_and_playerId", (q) =>
        q.eq("duelId", duel._id).eq("playerId", ai._id),
      )
      .order("desc")
      .take(8);
    const recentSpells = recent
      .filter((row) => row.status !== "fizzled" && row.status !== "pending")
      .map((row) => row.text);
    const { damage: floorDamage, repeated } = baseDamage(text, recentSpells);

    const spellId = await ctx.db.insert("spells", {
      text,
      player: aiPlayerKey,
      guestId: undefined,
      rateLimitKey: humanRlKey,
      casterName: ai.displayName,
      damage: 0,
      createdAt: now,
      roomId: duel.roomId,
      duelId: duel._id,
      playerId: ai._id,
      status: "pending",
      baseDamage: floorDamage,
      normalizedKey: cacheKey(text),
      elements: elementsForSpell(text),
      castTimeMs: 0,
      repeated,
      allowLlm: args.allowLlm === true,
    });

    await ctx.db.patch(duel._id, {
      pendingCastId: spellId,
      turnDeadline: undefined,
      aiThinking: false,
      aiTaunt: taunt || undefined,
      forceAiModelFailure: undefined,
      forceAiFizzle: undefined,
    });

    await ctx.scheduler.runAfter(0, internal.judge.judgeCast, { spellId });
    await ctx.scheduler.runAfter(
      WATCHDOG_MS,
      internal.judgement.watchdogPendingCast,
      { spellId },
    );

    return {
      ok: true as const,
      spellId,
      engine: args.engine ?? null,
    };
  },
});

/**
 * If AI thinking stalls with no pending cast, force a fallback cast.
 * Bails when turnCounter no longer matches (stale watchdog from an earlier turn).
 */
export const aiTurnWatchdog = internalMutation({
  args: {
    duelId: v.id("duels"),
    turnCounter: v.number(),
  },
  handler: async (ctx, args) => {
    const duel = await ctx.db.get(args.duelId);
    if (!duel || !duel.isVsAi || duel.status !== "active") {
      return { ok: false as const, reason: "inactive" };
    }
    if ((duel.turnCounter ?? 0) !== args.turnCounter) {
      return { ok: false as const, reason: "stale-turn" };
    }
    if (duel.pendingCastId) return { ok: false as const, reason: "pending" };
    if (duel.turnPlayerId !== duel.player2Id) {
      return { ok: false as const, reason: "not-ai-turn" };
    }
    if (!duel.aiThinking) return { ok: false as const, reason: "not-thinking" };

    await ctx.scheduler.runAfter(0, internal.ai.runAiTurn.runAiTurn, {
      duelId: duel._id,
      turnCounter: args.turnCounter,
      forceModelFailure: true,
    });
    return { ok: true as const, forced: true as const };
  },
});
