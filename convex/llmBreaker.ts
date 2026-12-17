/**
 * One global Gemini circuit breaker. While llmCooldownUntil is in the future,
 * judge, rival generation, and memory narration skip the model.
 */
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { v } from "convex/values";
import {
  LLM_BREAKER_KEY,
  cooldownMsForFailure,
  type LlmFailureKind,
} from "./lib/llmErrors";

const kindValidator = v.union(v.literal("quota"), v.literal("error"));

async function loadRow(ctx: QueryCtx | MutationCtx) {
  return await ctx.db
    .query("llmBreaker")
    .withIndex("by_key", (q) => q.eq("key", LLM_BREAKER_KEY))
    .unique();
}

/** Same open rule as `status`: cooldown still in the future. */
export async function readLlmBreakerSnapshot(ctx: QueryCtx | MutationCtx) {
  const row = await loadRow(ctx);
  const now = Date.now();
  const open = !!row && row.llmCooldownUntil > now;
  return {
    open,
    llmCooldownUntil: row?.llmCooldownUntil ?? 0,
    reason: open && row ? row.reason : null,
  };
}

/** Whether the breaker is currently open. Safe to call before any model use. */
export const status = internalQuery({
  args: {},
  handler: async (ctx) => {
    return await readLlmBreakerSnapshot(ctx);
  },
});

/**
 * Open or extend the breaker. `tripped` is true only on a fresh open so
 * callers log a single warn line per trip.
 */
export const trip = internalMutation({
  args: { kind: kindValidator },
  handler: async (ctx, args) => {
    const kind = args.kind as LlmFailureKind;
    const now = Date.now();
    const until = now + cooldownMsForFailure(kind);
    const row = await loadRow(ctx);
    if (row && row.llmCooldownUntil > now) {
      if (until > row.llmCooldownUntil) {
        await ctx.db.patch(row._id, {
          llmCooldownUntil: until,
          reason: kind,
          trippedAt: now,
        });
        return {
          tripped: false as const,
          llmCooldownUntil: until,
          reason: kind,
        };
      }
      return {
        tripped: false as const,
        llmCooldownUntil: row.llmCooldownUntil,
        reason: row.reason,
      };
    }
    if (row) {
      await ctx.db.patch(row._id, {
        llmCooldownUntil: until,
        reason: kind,
        trippedAt: now,
      });
    } else {
      await ctx.db.insert("llmBreaker", {
        key: LLM_BREAKER_KEY,
        llmCooldownUntil: until,
        reason: kind,
        trippedAt: now,
      });
    }
    return {
      tripped: true as const,
      llmCooldownUntil: until,
      reason: kind,
    };
  },
});

// Trip/restore hooks used by checks live in testHelpers.ts so a check cannot
// delete a live cooldown through this module.
