/**
 * Shared Gemini Flash-Lite model ids + timeout helper for Mastra agents
 * (judge + AI rival). Keep both callers on the same model path.
 */

/** Prefer Flash-Lite; 2.5 is closed to new keys — use 3.5 (Mastra-routed). */
export const MODEL_ID = "google/gemini-3.5-flash-lite";
export const GENAI_MODEL = "gemini-3.5-flash-lite";

export async function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error("ai-timeout")), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
