/**
 * Shared room-code allocation, duel start, and forfeit/close helpers
 * used by both PvP rooms and AI duels.
 */
import type { MutationCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { internal } from "../_generated/api";
import { ConvexError } from "convex/values";
import { START_HP, TURN_MS } from "./constants";
import { makeRoomCode } from "./roomCode";
import { applyDuelStatsOnce } from "./stats";
import { scheduleAiThinking } from "./aiSchedule";
import type { AiDifficulty } from "../ai/rivals";

const MAX_CODE_ATTEMPTS = 12;

/** Allocate a unique short room code or throw. */
export async function allocateRoomCode(ctx: MutationCtx): Promise<string> {
  for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt++) {
    const code = makeRoomCode((max) => Math.floor(Math.random() * max));
    const collision = await ctx.db
      .query("rooms")
      .withIndex("by_code", (q) => q.eq("code", code))
      .unique();
    if (!collision) return code;
  }
  throw new ConvexError("Could not allocate a room code. Try again.");
}

export type StartActiveDuelArgs = {
  room: Doc<"rooms">;
  player1Id: Id<"players">;
  player2Id: Id<"players">;
  turnPlayerId: Id<"players">;
  isVsAi: boolean;
  aiDifficulty?: AiDifficulty;
  aiRivalKey?: string;
};

/**
 * Insert an active duel, patch the room, and schedule the first-turn
 * fizzle deadline (human) or AI thinking (AI to move).
 */
export async function startActiveDuel(
  ctx: MutationCtx,
  args: StartActiveDuelArgs,
): Promise<Id<"duels">> {
  const now = Date.now();
  const turnCounter = 0;
  const humanFirst = args.turnPlayerId === args.player1Id;
  const aiOpens = args.isVsAi && !humanFirst;

  const duelId = await ctx.db.insert("duels", {
    roomId: args.room._id,
    player1Id: args.player1Id,
    player2Id: args.player2Id,
    isVsAi: args.isVsAi,
    aiDifficulty: args.isVsAi ? args.aiDifficulty : undefined,
    aiRivalKey: args.isVsAi ? args.aiRivalKey : undefined,
    aiThinking: false,
    status: "active",
    player1Hp: START_HP,
    player2Hp: START_HP,
    turnPlayerId: args.turnPlayerId,
    turnCounter,
    turnDeadline: aiOpens ? undefined : now + TURN_MS,
    startedAt: now,
  });

  await ctx.db.patch(args.room._id, {
    status: "ready",
    activeDuelId: duelId,
    challengerPlayerId: args.player2Id,
  });

  if (aiOpens) {
    await scheduleAiThinking(ctx, duelId, turnCounter, 0);
  } else {
    await ctx.scheduler.runAfter(TURN_MS, internal.judgement.fizzleTurn, {
      duelId,
      turnCounter,
    });
  }

  return duelId;
}

/** Finish an active duel as a forfeit for the leaving player. */
export async function forfeitActiveDuel(
  ctx: MutationCtx,
  duel: Doc<"duels">,
  winnerId: Id<"players">,
): Promise<void> {
  if (duel.status !== "active") return;
  await ctx.db.patch(duel._id, {
    status: "finished",
    winnerId,
    endReason: "forfeit",
    endedAt: Date.now(),
    pendingCastId: undefined,
    turnDeadline: undefined,
    aiThinking: false,
  });
  await applyDuelStatsOnce(ctx, duel._id);
}

/** Close a room after leave/forfeit. */
export async function closeRoom(
  ctx: MutationCtx,
  room: Doc<"rooms">,
  closedByPlayerId: Id<"players">,
): Promise<void> {
  await ctx.db.patch(room._id, {
    status: "closed",
    closedByPlayerId,
  });
}
