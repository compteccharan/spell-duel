/**
 * Duel the AI: start/rematch + server-side AI turn (Mastra rival → same judge path).
 */
import {
  internalMutation,
  internalQuery,
  mutation,
} from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { ConvexError, v } from "convex/values";
import { START_HP, TURN_MS } from "./lib/constants";
import {
  baseDamage,
  cacheKey,
  elementsForSpell,
  pickFallbackSpell,
  type FallbackDifficulty,
} from "./lib/scoring";
import { WATCHDOG_MS, opponentId } from "./lib/duel";
import { makeRoomCode } from "./lib/roomCode";
import {
  ensureActorPlayer,
  newPlayerDefaults,
  rateLimitKeyForPlayer,
  resolveActor,
} from "./lib/identity";
import { nameKey } from "./lib/names";
import { applyDuelStatsOnce } from "./lib/stats";
import { sanitizeNarration } from "./lib/tiers";
import {
  aiGuestId,
  cannedTaunt,
  counterElement,
  isAiDifficulty,
  rivalByKey,
  rivalForDifficulty,
  type AiDifficulty,
  type AiRival,
} from "./ai/rivals";
import { scheduleAiThinking } from "./lib/aiSchedule";

const MAX_CODE_ATTEMPTS = 12;

async function ensureAiPlayer(
  ctx: MutationCtx,
  rival: AiRival,
): Promise<Id<"players">> {
  const guestId = aiGuestId(rival.key);
  const existing = await ctx.db
    .query("players")
    .withIndex("by_guestId", (q) => q.eq("guestId", guestId))
    .unique();
  if (existing) {
    if (
      existing.displayName !== rival.name ||
      existing.avatar !== rival.favoriteElement ||
      !existing.isAi
    ) {
      await ctx.db.patch(existing._id, {
        displayName: rival.name,
        nameLower: nameKey(rival.name),
        avatar: rival.favoriteElement,
        isAi: true,
        updatedAt: Date.now(),
      });
    }
    return existing._id;
  }
  return await ctx.db.insert("players", {
    displayName: rival.name,
    nameLower: nameKey(rival.name),
    isGuest: true,
    guestId,
    isAi: true,
    ...newPlayerDefaults(),
    avatar: rival.favoriteElement,
  });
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
  const now = Date.now();
  const turnCounter = 0;
  const humanFirst = turnPlayerId === humanId;
  const duelId = await ctx.db.insert("duels", {
    roomId: room._id,
    player1Id: humanId,
    player2Id: aiId,
    isVsAi: true,
    aiDifficulty: difficulty,
    aiRivalKey: rivalKey,
    aiThinking: false,
    status: "active",
    player1Hp: START_HP,
    player2Hp: START_HP,
    turnPlayerId,
    turnCounter,
    turnDeadline: humanFirst ? now + TURN_MS : undefined,
    startedAt: now,
  });
  await ctx.db.patch(room._id, {
    status: "ready",
    activeDuelId: duelId,
    challengerPlayerId: aiId,
  });
  if (humanFirst) {
    await ctx.scheduler.runAfter(TURN_MS, internal.judgement.fizzleTurn, {
      duelId,
      turnCounter,
    });
  } else {
    await scheduleAiThinking(ctx, duelId, 0);
  }
  return duelId;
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

    let code = "";
    for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt++) {
      code = makeRoomCode((max) => Math.floor(Math.random() * max));
      const collision = await ctx.db
        .query("rooms")
        .withIndex("by_code", (q) => q.eq("code", code))
        .unique();
      if (!collision) break;
      if (attempt === MAX_CODE_ATTEMPTS - 1) {
        throw new ConvexError("Could not allocate a room code. Try again.");
      }
    }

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

    if (room.activeDuelId) {
      const duel = await ctx.db.get(room.activeDuelId);
      if (duel && duel.status === "active" && duel.isVsAi) {
        await ctx.db.patch(duel._id, {
          status: "finished",
          winnerId: duel.player2Id,
          endReason: "forfeit",
          endedAt: Date.now(),
          pendingCastId: undefined,
          turnDeadline: undefined,
          aiThinking: false,
        });
        await applyDuelStatsOnce(ctx, duel._id);
      }
    }

    await ctx.db.patch(room._id, {
      status: "closed",
      closedByPlayerId: player._id,
    });
    return { ok: true as const };
  },
});

/** Context for the AI turn action. */
export const getAiTurnContext = internalQuery({
  args: { duelId: v.id("duels") },
  handler: async (ctx, args) => {
    const duel = await ctx.db.get(args.duelId);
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
  },
});

/** Insert AI pending spell (or intentional fizzle) after the rival agent returns. */
export const commitAiCast = internalMutation({
  args: {
    duelId: v.id("duels"),
    text: v.string(),
    taunt: v.string(),
    fizzle: v.optional(v.boolean()),
    engine: v.optional(v.string()),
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

    const ai = await ctx.db.get(duel.player2Id);
    const human = await ctx.db.get(duel.player1Id);
    if (!ai || !human) return { ok: false as const, reason: "missing-players" };

    const now = Date.now();
    const taunt = args.taunt.replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, 120);

    if (args.fizzle) {
      const nextCounter = (duel.turnCounter ?? 0) + 1;
      await ctx.db.insert("spells", {
        text: "",
        player: aiGuestId(duel.aiRivalKey ?? "ai"),
        damage: 0,
        createdAt: now,
        roomId: duel.roomId,
        duelId: duel._id,
        playerId: ai._id,
        guestId: ai.guestId,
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
    const rlKey = rateLimitKeyForPlayer(human);

    const spellId = await ctx.db.insert("spells", {
      text,
      player: rlKey,
      guestId: human.guestId ?? undefined,
      rateLimitKey: rlKey,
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
    });

    await ctx.db.patch(duel._id, {
      pendingCastId: spellId,
      turnDeadline: undefined,
      aiThinking: false,
      aiTaunt: taunt || undefined,
      forceAiModelFailure: undefined,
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

/** If AI thinking stalls with no pending cast, force a fallback cast. */
export const aiTurnWatchdog = internalMutation({
  args: { duelId: v.id("duels") },
  handler: async (ctx, args) => {
    const duel = await ctx.db.get(args.duelId);
    if (!duel || !duel.isVsAi || duel.status !== "active") {
      return { ok: false as const, reason: "inactive" };
    }
    if (duel.pendingCastId) return { ok: false as const, reason: "pending" };
    if (duel.turnPlayerId !== duel.player2Id) {
      return { ok: false as const, reason: "not-ai-turn" };
    }
    if (!duel.aiThinking) return { ok: false as const, reason: "not-thinking" };

    const difficulty =
      duel.aiDifficulty && isAiDifficulty(duel.aiDifficulty)
        ? duel.aiDifficulty
        : "adept";
    const text = pickFallbackSpell(difficulty as FallbackDifficulty);
    await ctx.db.patch(duel._id, {
      forceAiModelFailure: true,
      aiTaunt: cannedTaunt(difficulty),
    });
    await ctx.scheduler.runAfter(0, internal.ai.runAiTurn.runAiTurn, {
      duelId: duel._id,
      forceModelFailure: true,
    });
    return { ok: true as const, forced: true as const, text };
  },
});

/** Test helper: force the next AI turn onto the fallback path. */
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

/** Test helper: run AI turn immediately (0 think delay). */
export const forceRunAiTurn = internalMutation({
  args: {
    duelId: v.id("duels"),
    forceModelFailure: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const duel = await ctx.db.get(args.duelId);
    if (!duel || !duel.isVsAi || duel.status !== "active") {
      return { ok: false as const, reason: "inactive" };
    }
    if (args.forceModelFailure) {
      await ctx.db.patch(duel._id, { forceAiModelFailure: true });
    }
    await ctx.db.patch(duel._id, {
      aiThinking: true,
      turnDeadline: undefined,
    });
    await ctx.scheduler.runAfter(0, internal.ai.runAiTurn.runAiTurn, {
      duelId: duel._id,
      forceModelFailure: args.forceModelFailure === true,
    });
    return { ok: true as const };
  },
});
