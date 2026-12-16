/** Shared duel / practice starting HP after AI-judge rebalance. */
export const START_HP = 180;
/** Server-authoritative turn length (ms). */
export const TURN_MS = 20_000;

/** Identity LLM budget row. Checks and consumeLlmBudget must share this key. */
export function llmIdentityBudgetKey(identityKey: string): string {
  return `id:${identityKey}`;
}
