import { mutation, query } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { ConvexError, v } from "convex/values";
import { START_HP, TURN_MS } from "./lib/constants";
import { baseDamage, cacheKey, elementsForSpell } from "./lib/scoring";
import { isTier, type Tier } from "./lib/tiers";
import {
  STATS_SPELL_LIMIT,
  WATCHDOG_MS,
  opponentId,
  statsForPlayer,
  type PlayerStats,
} from "./lib/duel";
import { isBetterSpell } from "./lib/stats";
import { isValidRoomCode } from "./lib/roomCode";
import {
  ensureActorPlayer,
  rateLimitKeyForPlayer,
  resolveActor,
} from "./lib/identity";
import {
  allocateRoomCode,
  closeRoom,
  forfeitActiveDuel,
  startActiveDuel,
} from "./lib/roomDuel";
import { isAiDifficulty, type AiDifficulty } from "./ai/rivals";

/*
 * Turn model: ALTERNATING — host first on the opening duel; rematch goes first
 * to the previous loser. Why not simultaneous? Two typists racing invites draws
 * and double-casts; Convex mutations are serializable so a turnPlayerId check
 * is trivial and fair.
 *
 * Casts are pending → AI judge action → applyJudgement. A 20s turnDeadline
 * fizzles the turn if the counter is unchanged; pending judgement pauses it.
 *
 * Identity: signed-in users are resolved from ctx.auth (guestId ignored);
 * guests keep using guestId.
 */

async function roomByCode(ctx: QueryCtx | MutationCtx, code: string) {
  const normalized = code.trim().toUpperCase();
  return await ctx.db
    .query("rooms")
    .withIndex("by_code", (q) => q.eq("code", normalized))
    .unique();
}

async function startPvpDuel(
  ctx: MutationCtx,
  room: Doc<"rooms">,
  turnPlayerId: Id<"players">,
): Promise<Id<"duels">> {
  if (!room.challengerPlayerId) {
    throw new ConvexError("Room is not ready.");
  }
  return await startActiveDuel(ctx, {
    room,
    player1Id: room.hostPlayerId,
    player2Id: room.challengerPlayerId,
    turnPlayerId,
    isVsAi: false,
  });
}

/** Loser goes first. Abandoned rooms stay closed, so rematch always has a winner. */
function rematchFirstPlayer(prev: Doc<"duels">): Id<"players"> {
  return opponentId(prev, prev.winnerId!);
}

/** Create a waiting room with a short shareable code. */
export const createRoom = mutation({
  args: {
    guestId: v.optional(v.string()),
    displayName: v.string(),
  },
  handler: async (ctx, args) => {
    const hostPlayerId = await ensureActorPlayer(
      ctx,
      args.guestId,
      args.displayName,
      { explicit: true },
    );

    const code = await allocateRoomCode(ctx);
    await ctx.db.insert("rooms", {
      code,
      hostPlayerId,
      status: "waiting",
      createdAt: Date.now(),
    });
    return { code };
  },
});

/** Join an existing room by code; starts the duel when the second player arrives. */
export const joinRoom = mutation({
  args: {
    code: v.string(),
    guestId: v.optional(v.string()),
    displayName: v.string(),
    // Lobby join sets true so a submitted name (incl. Wizard/empty→default)
    // updates the stored player. RoomScreen auto-rejoin omits / passes false.
    explicit: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const normalized = args.code.trim().toUpperCase();
    if (!isValidRoomCode(normalized)) {
      throw new ConvexError("Enter a valid 5-character room code.");
    }

    const room = await roomByCode(ctx, normalized);
    if (!room) {
      throw new ConvexError("Room not found.");
    }
    if (room.status === "closed") {
      throw new ConvexError("This room is closed.");
    }

    const explicit = args.explicit === true;

    // Cheap idempotent re-entry when RoomScreen mounts after Lobby already joined.
    const seated = await resolveActor(ctx, args.guestId);
    if (seated && room.hostPlayerId === seated._id) {
      if (explicit) {
        await ensureActorPlayer(ctx, args.guestId, args.displayName, {
          explicit: true,
        });
      }
      return { code: room.code, role: "host" as const };
    }
    if (seated && room.challengerPlayerId === seated._id) {
      if (explicit) {
        await ensureActorPlayer(ctx, args.guestId, args.displayName, {
          explicit: true,
        });
      }
      return { code: room.code, role: "challenger" as const };
    }

    const playerId = await ensureActorPlayer(
      ctx,
      args.guestId,
      args.displayName,
      { explicit },
    );

    if (room.challengerPlayerId || room.status === "ready") {
      throw new ConvexError("Room is full.");
    }

    // startDuel patches status:"ready" + activeDuelId; only set challenger here.
    await ctx.db.patch(room._id, { challengerPlayerId: playerId });
    const readyRoom: Doc<"rooms"> = { ...room, challengerPlayerId: playerId };
    // Host goes first on the opening duel.
    await startPvpDuel(ctx, readyRoom, room.hostPlayerId);

    return { code: room.code, role: "challenger" as const };
  },
});

/** Reactive room snapshot for both clients (HP, turn, last cast, timer, stats). */
export const getRoom = query({
  args: {
    code: v.string(),
    guestId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const room = await roomByCode(ctx, args.code);
    if (!room) return null;

    const host = await ctx.db.get(room.hostPlayerId);
    const challenger = room.challengerPlayerId
      ? await ctx.db.get(room.challengerPlayerId)
      : null;

    const me = await resolveActor(ctx, args.guestId);
    const yourPlayerId =
      me &&
      (me._id === room.hostPlayerId || me._id === room.challengerPlayerId)
        ? me._id
        : null;

    let duel: Doc<"duels"> | null = null;
    if (room.activeDuelId) {
      duel = await ctx.db.get(room.activeDuelId);
    }

    let lastCast: {
      text: string;
      damage: number;
      repeated: boolean;
      casterName: string;
      casterPlayerId: Id<"players">;
      createdAt: number;
      tier: Tier | null;
      narration: string | null;
      status: string;
      elements: string[];
    } | null = null;

    let bestCast: {
      text: string;
      damage: number;
      tier: Tier | null;
      casterName: string;
      casterPlayerId: Id<"players">;
    } | null = null;

    let pendingCast: {
      spellId: Id<"spells">;
      text: string;
      casterName: string;
      casterPlayerId: Id<"players">;
    } | null = null;

    let stats: {
      player1: PlayerStats;
      player2: PlayerStats;
    } | null = null;

    if (duel) {
      if (duel.pendingCastId) {
        const pending = await ctx.db.get(duel.pendingCastId);
        if (pending?.playerId) {
          const caster = await ctx.db.get(pending.playerId);
          pendingCast = {
            spellId: pending._id,
            text: pending.text,
            casterName: caster?.displayName ?? "Wizard",
            casterPlayerId: pending.playerId,
          };
        }
      }

      const recent = await ctx.db
        .query("spells")
        .withIndex("by_duelId", (q) => q.eq("duelId", duel!._id))
        .order("desc")
        .take(STATS_SPELL_LIMIT);
      const spell = recent.find(
        (s) => s.status === "applied" || s.status === "fizzled",
      );
      if (spell?.playerId) {
        const caster = await ctx.db.get(spell.playerId);
        lastCast = {
          text: spell.text,
          damage: spell.damage,
          repeated: spell.repeated ?? false,
          casterName: caster?.displayName ?? "Wizard",
          casterPlayerId: spell.playerId,
          createdAt: spell.appliedAt ?? spell.createdAt,
          tier: spell.tier && isTier(spell.tier) ? spell.tier : null,
          narration: spell.narration ?? null,
          status: spell.status ?? "applied",
          elements: spell.elements ?? [],
        };
      }

      let bestRow: (typeof recent)[number] | null = null;
      for (const row of recent) {
        if (row.status !== "applied" || !row.playerId) continue;
        const cand = {
          tier: row.tier && isTier(row.tier) ? row.tier : null,
          damage: row.damage,
        };
        const current = bestRow
          ? {
              tier:
                bestRow.tier && isTier(bestRow.tier) ? bestRow.tier : null,
              damage: bestRow.damage,
            }
          : null;
        if (!current || isBetterSpell(cand, current)) bestRow = row;
      }
      if (bestRow?.playerId) {
        const caster = await ctx.db.get(bestRow.playerId);
        bestCast = {
          text: bestRow.text,
          damage: bestRow.damage,
          tier: bestRow.tier && isTier(bestRow.tier) ? bestRow.tier : null,
          casterName: caster?.displayName ?? "Wizard",
          casterPlayerId: bestRow.playerId,
        };
      }

      const [player1, player2] = await Promise.all([
        statsForPlayer(ctx, duel, duel.player1Id),
        statsForPlayer(ctx, duel, duel.player2Id),
      ]);
      stats = { player1, player2 };
    }

    return {
      code: room.code,
      status: room.status,
      yourPlayerId,
      closedByPlayerId: room.closedByPlayerId ?? null,
      host: host
        ? {
            playerId: host._id,
            displayName: host.displayName,
            avatar: host.avatar ?? null,
          }
        : null,
      challenger: challenger
        ? {
            playerId: challenger._id,
            displayName: challenger.displayName,
            avatar: challenger.avatar ?? null,
          }
        : null,
      duel: duel
        ? {
            duelId: duel._id,
            status: duel.status,
            player1Id: duel.player1Id,
            player2Id: duel.player2Id,
            player1Hp: duel.player1Hp,
            player2Hp: duel.player2Hp,
            turnPlayerId: duel.turnPlayerId,
            turnDeadline:
              duel.pendingCastId || duel.aiThinking
                ? null
                : (duel.turnDeadline ?? null),
            turnCounter: duel.turnCounter ?? 0,
            pendingCastId: duel.pendingCastId ?? null,
            winnerId: duel.winnerId ?? null,
            endReason: duel.endReason ?? null,
            startedAt: duel.startedAt,
            endedAt: duel.endedAt ?? null,
            isVsAi: duel.isVsAi === true,
            aiDifficulty: duel.aiDifficulty ?? null,
            aiRivalKey: duel.aiRivalKey ?? null,
            aiThinking: duel.aiThinking === true,
            aiTaunt: duel.aiTaunt ?? null,
          }
        : null,
      lastCast,
      bestCast,
      pendingCast,
      stats,
      startHp: START_HP,
      turnMs: TURN_MS,
    };
  },
});

/**
 * Server-authoritative cast for live rooms.
 * Inserts a pending spell, locks the turn, schedules the AI judge.
 * Damage / turn switch happen in applyJudgement.
 */
export const castInRoom = mutation({
  args: {
    roomCode: v.string(),
    guestId: v.optional(v.string()),
    text: v.string(),
  },
  handler: async (ctx, args) => {
    const text = args.text.trim();
    if (!text) {
      throw new ConvexError("Spell text is empty.");
    }
    if (text.length > 200) {
      throw new ConvexError("Spell text must be 200 characters or fewer.");
    }

    const room = await roomByCode(ctx, args.roomCode);
    if (!room) {
      throw new ConvexError("Room not found.");
    }
    if (room.status !== "ready") {
      throw new ConvexError("Room is not ready.");
    }
    if (!room.activeDuelId) {
      throw new ConvexError("No active duel.");
    }

    const caster = await resolveActor(ctx, args.guestId);
    if (!caster) {
      throw new ConvexError("You are not in this room.");
    }
    if (
      room.hostPlayerId !== caster._id &&
      room.challengerPlayerId !== caster._id
    ) {
      throw new ConvexError("You are not in this room.");
    }

    const duel = await ctx.db.get(room.activeDuelId);
    if (!duel || duel.status !== "active") {
      throw new ConvexError("Duel is not active.");
    }
    if (duel.pendingCastId) {
      throw new ConvexError("A spell is already being judged.");
    }
    if (duel.turnPlayerId !== caster._id) {
      throw new ConvexError("It is not your turn.");
    }
    const now = Date.now();
    if (duel.turnDeadline != null && now > duel.turnDeadline) {
      throw new ConvexError("Too slow - the turn passed");
    }

    const recent = await ctx.db
      .query("spells")
      .withIndex("by_duelId_and_playerId", (q) =>
        q.eq("duelId", duel._id).eq("playerId", caster._id),
      )
      .order("desc")
      .take(8);
    const recentSpells = recent
      .filter((row) => row.status !== "fizzled" && row.status !== "pending")
      .map((row) => row.text);

    const { damage: floorDamage, repeated } = baseDamage(text, recentSpells);
    const turnStartedAt =
      duel.turnDeadline != null
        ? duel.turnDeadline - TURN_MS
        : duel.startedAt;
    const castTimeMs = Math.max(0, now - turnStartedAt);
    const rlKey = rateLimitKeyForPlayer(caster);

    const spellId = await ctx.db.insert("spells", {
      text,
      player: rlKey,
      guestId: caster.guestId ?? args.guestId,
      rateLimitKey: rlKey,
      casterName: caster.displayName,
      damage: 0,
      createdAt: now,
      roomId: room._id,
      duelId: duel._id,
      playerId: caster._id,
      status: "pending",
      baseDamage: floorDamage,
      normalizedKey: cacheKey(text),
      elements: elementsForSpell(text),
      castTimeMs,
      repeated,
    });

    // Lock turn + pause timer (deadline cleared until apply).
    await ctx.db.patch(duel._id, {
      pendingCastId: spellId,
      turnDeadline: undefined,
    });

    await ctx.scheduler.runAfter(0, internal.judge.judgeCast, { spellId });
    await ctx.scheduler.runAfter(
      WATCHDOG_MS,
      internal.judgement.watchdogPendingCast,
      { spellId },
    );

    return { spellId, pending: true as const, repeated };
  },
});

/**
 * Start a fresh duel in the same room. Idempotent: if an active duel already
 * exists, return it so double-clicks do not spawn two duels.
 * AI rooms rematch as vs-AI (same difficulty/rival) — never as fake PvP.
 */
export const rematch = mutation({
  args: {
    roomCode: v.string(),
    guestId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const room = await roomByCode(ctx, args.roomCode);
    if (!room) {
      throw new ConvexError("Room not found.");
    }
    if (room.status === "closed") {
      throw new ConvexError("This room is closed.");
    }
    if (!room.challengerPlayerId) {
      throw new ConvexError("Waiting for opponent.");
    }

    const player = await resolveActor(ctx, args.guestId);
    if (
      !player ||
      (room.hostPlayerId !== player._id &&
        room.challengerPlayerId !== player._id)
    ) {
      throw new ConvexError("You are not in this room.");
    }

    const challenger = await ctx.db.get(room.challengerPlayerId);
    let isAiRoom = challenger?.isAi === true;
    let difficulty: AiDifficulty = "adept";
    let rivalKey = challenger?.aiRivalKey ?? "sylvara";

    // Opening rematch without a prior duel: host first (same as join).
    let turnPlayerId: Id<"players"> = room.hostPlayerId;
    if (room.activeDuelId) {
      const current = await ctx.db.get(room.activeDuelId);
      if (current?.status === "active") {
        return { duelId: current._id, reused: true as const };
      }
      if (current) {
        if (current.isVsAi) isAiRoom = true;
        if (current.aiDifficulty && isAiDifficulty(current.aiDifficulty)) {
          difficulty = current.aiDifficulty;
        }
        if (current.aiRivalKey) rivalKey = current.aiRivalKey;
        turnPlayerId = rematchFirstPlayer(current);
      }
    }

    if (isAiRoom) {
      if (room.hostPlayerId !== player._id) {
        throw new ConvexError("You are not in this duel.");
      }
      const duelId = await startActiveDuel(ctx, {
        room,
        player1Id: room.hostPlayerId,
        player2Id: room.challengerPlayerId,
        turnPlayerId,
        isVsAi: true,
        aiDifficulty: difficulty,
        aiRivalKey: rivalKey,
      });
      return { duelId, reused: false as const };
    }

    const duelId = await startPvpDuel(ctx, room, turnPlayerId);
    return { duelId, reused: false as const };
  },
});

/**
 * Leave a room. Closes the room in one patch. Leaving mid-duel forfeits:
 * the active duel finishes with the opponent as winner and endReason
 * "forfeit". Leaving after a KO only closes the room (endReason stays "ko").
 */
export const leaveRoom = mutation({
  args: {
    roomCode: v.string(),
    guestId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const room = await roomByCode(ctx, args.roomCode);
    if (!room) return { ok: true as const };
    if (room.status === "closed") return { ok: true as const };

    const player = await resolveActor(ctx, args.guestId);
    if (!player) return { ok: true as const };

    const isHost = room.hostPlayerId === player._id;
    const isChallenger = room.challengerPlayerId === player._id;
    if (!isHost && !isChallenger) return { ok: true as const };

    if (room.activeDuelId) {
      const duel = await ctx.db.get(room.activeDuelId);
      if (duel && duel.status === "active") {
        const winnerId = isHost ? room.challengerPlayerId : room.hostPlayerId;
        if (winnerId) {
          await forfeitActiveDuel(ctx, duel, winnerId);
        }
      }
    }

    await closeRoom(ctx, room, player._id);
    return { ok: true as const };
  },
});
