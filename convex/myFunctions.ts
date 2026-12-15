import { query } from "./_generated/server";

/** Harmless template leftover — keeps Convex client wiring buildable. */
export const health = query({
  args: {},
  handler: async () => {
    return { ok: true as const };
  },
});
