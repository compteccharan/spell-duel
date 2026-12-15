/**
 * Node action: AI rival generates taunt+spell, then commits via mutation
 * into the same judgeCast / applyJudgement path as human casts.
 */
"use node";

import { internalAction } from "../_generated/server";
import { internal } from "../_generated/api";
import { v } from "convex/values";
import {
  pickFallbackSpell,
  type FallbackDifficulty,
} from "../lib/scoring";
import {
  APPRENTICE_FIZZLE_CHANCE,
  cannedTaunt,
  rivalByKey,
  rivalForDifficulty,
  type AiDifficulty,
} from "./rivals";
import { generateRivalCast } from "./rivalAgent";

type AiTurnResult =
  | { ok: false; reason: string }
  | {
      ok: true;
      fizzled?: boolean;
      spellId?: string;
      engine?: string | null;
    };

export const runAiTurn = internalAction({
  args: {
    duelId: v.id("duels"),
    /** Test-only: skip model and use fallback list. */
    forceModelFailure: v.optional(v.boolean()),
  },
  handler: async (ctx, args): Promise<AiTurnResult> => {
    const snap = await ctx.runQuery(internal.aiDuel.getAiTurnContext, {
      duelId: args.duelId,
    });
    if (!snap) return { ok: false, reason: "missing" };
    if (snap.pendingCastId) {
      return { ok: false, reason: "already-pending" };
    }
    if (snap.turnPlayerId !== snap.aiPlayerId) {
      return { ok: false, reason: "not-ai-turn" };
    }

    const difficulty = snap.difficulty as AiDifficulty;
    const forceFailure =
      args.forceModelFailure === true || snap.forceAiModelFailure === true;

    // Apprentice: ~15% deliberate fizzle (server RNG, not the model).
    if (
      !forceFailure &&
      difficulty === "apprentice" &&
      Math.random() < APPRENTICE_FIZZLE_CHANCE
    ) {
      return await ctx.runMutation(internal.aiDuel.commitAiCast, {
        duelId: args.duelId,
        text: "",
        taunt: cannedTaunt("apprentice"),
        fizzle: true,
        engine: "fizzle",
      });
    }

    const fallbackSpell = pickFallbackSpell(
      difficulty as FallbackDifficulty,
    );

    const rival =
      rivalByKey(snap.rivalKey) ?? rivalForDifficulty(difficulty);

    let allowLlm = !forceFailure;
    if (allowLlm) {
      const budget = await ctx.runMutation(internal.judgement.consumeLlmBudget, {
        guestId: snap.humanGuestId ?? undefined,
        rateLimitKey: snap.humanRateLimitKey,
      });
      allowLlm = budget.allowLlm;
    }

    const { output, engine } = await generateRivalCast({
      rival,
      difficulty,
      playerLastElement: snap.playerLastElement,
      playerLastTier: snap.playerLastTier,
      counterElement: snap.counterElement,
      allowLlm,
      forceFailure,
      fallbackSpell,
    });

    const taunt = output.taunt || cannedTaunt(difficulty);
    const spell = output.spell || fallbackSpell;

    return await ctx.runMutation(internal.aiDuel.commitAiCast, {
      duelId: args.duelId,
      text: spell,
      taunt,
      fizzle: false,
      engine,
    });
  },
});
