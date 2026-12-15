import { query } from "./_generated/server";

/** Lightweight health check query used to verify Convex client wiring. */
export const health = query({
  args: {},
  handler: async () => {
    return { ok: true as const };
  },
});
