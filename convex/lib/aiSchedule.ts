import type { MutationCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { internal } from "../_generated/api";
import {
  AI_TURN_WATCHDOG_MS,
  randomThinkDelayMs,
} from "../ai/rivals";

/**
 * Mark thinking + schedule the AI cast action and watchdog after a delay.
 * Both jobs carry `turnCounter` so a stale watchdog/run cannot act on a
 * later AI turn.
 */
export async function scheduleAiThinking(
  ctx: MutationCtx,
  duelId: Id<"duels">,
  turnCounter: number,
  delayMs?: number,
) {
  const delay = delayMs ?? randomThinkDelayMs();
  await ctx.db.patch(duelId, {
    aiThinking: true,
    turnDeadline: undefined,
  });
  await ctx.scheduler.runAfter(delay, internal.ai.runAiTurn.runAiTurn, {
    duelId,
    turnCounter,
  });
  await ctx.scheduler.runAfter(
    delay + AI_TURN_WATCHDOG_MS,
    internal.aiDuel.aiTurnWatchdog,
    { duelId, turnCounter },
  );
}
