/**
 * Classify Gemini / Mastra failures without logging stacks.
 * Quota (429) opens a long cooldown; other model errors open a short one.
 * Local timeouts are ignored so a slow call does not open the breaker.
 */

export type LlmFailureKind = "quota" | "error";

/** Quota / 429: stop calling Gemini for 10 minutes. */
export const QUOTA_COOLDOWN_MS = 10 * 60 * 1000;
/** Other model errors: stop calling Gemini for 1 minute. */
export const ERROR_COOLDOWN_MS = 60 * 1000;

export const LLM_BREAKER_KEY = "global";

const QUOTA_RE =
  /429|quota|resource_exhausted|rate[-_\s]?limit|too many requests|exceeded your/i;
const TIMEOUT_RE = /ai-timeout|\btimeout\b|\btimed out\b/i;

function collectErrorText(err: unknown): string {
  const bits: string[] = [];
  const seen = new Set<unknown>();
  const walk = (value: unknown, depth: number) => {
    if (value == null || depth > 4 || seen.has(value)) return;
    if (typeof value === "number" || typeof value === "boolean") {
      bits.push(String(value));
      return;
    }
    if (typeof value === "string") {
      bits.push(value.slice(0, 300));
      return;
    }
    if (typeof value !== "object") return;
    seen.add(value);
    const record = value as Record<string, unknown>;
    for (const key of [
      "message",
      "status",
      "code",
      "statusText",
      "name",
      "reason",
      "statusCode",
    ]) {
      if (key in record) walk(record[key], depth + 1);
    }
    if ("cause" in record) walk(record.cause, depth + 1);
    if ("error" in record) walk(record.error, depth + 1);
  };
  walk(err, 0);
  return bits.join(" ");
}

/**
 * `quota` → 10 minute breaker, `error` → 1 minute breaker, `null` → do not trip
 * (timeouts and empty failures).
 */
export function classifyLlmError(err: unknown): LlmFailureKind | null {
  const text = collectErrorText(err);
  if (QUOTA_RE.test(text)) return "quota";
  if (!text.trim() || TIMEOUT_RE.test(text)) return null;
  return "error";
}

export function cooldownMsForFailure(kind: LlmFailureKind): number {
  return kind === "quota" ? QUOTA_COOLDOWN_MS : ERROR_COOLDOWN_MS;
}

/**
 * Breaker kind after Mastra, then optional GenAI.
 * Omit `genai` when that engine did not run.
 * Quota on either attempt opens the long cooldown (Mastra quota skips GenAI).
 * The short cooldown opens only when both attempts returned `error`.
 * Timeouts and other unclassified results (`null`) do not trip.
 */
export function breakerKindAfterEngines(
  mastra: LlmFailureKind | null,
  genai?: LlmFailureKind | null,
): LlmFailureKind | null {
  if (mastra === "quota") return "quota";
  if (genai === undefined) return null;
  if (genai === "quota") return "quota";
  if (mastra === "error" && genai === "error") return "error";
  return null;
}
