import type { ActionCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import type { LlmFailureKind } from "./llmErrors";

/** True while the server-side Gemini cooldown is in the future. */
export async function isLlmBreakerOpen(
  ctx: Pick<ActionCtx, "runQuery">,
): Promise<boolean> {
  const state = await ctx.runQuery(internal.llmBreaker.status, {});
  return state.open === true;
}

/**
 * Record a model failure. Logs one short warn only when the breaker newly opens.
 */
export async function tripLlmBreaker(
  ctx: Pick<ActionCtx, "runMutation">,
  kind: LlmFailureKind,
  label: string,
): Promise<void> {
  const result = await ctx.runMutation(internal.llmBreaker.trip, { kind });
  if (result.tripped) {
    const until = new Date(result.llmCooldownUntil).toISOString();
    console.warn(`llm breaker open: ${kind} until ${until} (${label})`);
  }
}
