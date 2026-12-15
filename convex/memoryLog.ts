/**
 * Observability for Supermemory read/write attempts (no content/secrets),
 * plus queries that map merged guest namespaces for recall.
 */
import { internalMutation, internalQuery } from "./_generated/server";
import { v } from "convex/values";
import { MERGED_GUEST_NAMESPACE_LIMIT } from "./lib/memoryText";

export const recordAttempt = internalMutation({
  args: {
    kind: v.union(v.literal("write"), v.literal("read")),
    containerTag: v.string(),
    ok: v.boolean(),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const tag = args.containerTag.trim().slice(0, 120);
    if (!tag) return { ok: false as const };
    await ctx.db.insert("memoryAttempts", {
      kind: args.kind,
      containerTag: tag,
      ok: args.ok,
      reason: args.reason?.trim().slice(0, 64),
      at: Date.now(),
    });
    return { ok: true as const };
  },
});

/** Latest attempts for a container tag (test / observability helper). */
export const listAttempts = internalQuery({
  args: {
    containerTag: v.string(),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const tag = args.containerTag.trim();
    const limit = Math.min(20, Math.max(1, args.limit ?? 10));
    const rows = await ctx.db
      .query("memoryAttempts")
      .withIndex("by_containerTag_and_at", (q) => q.eq("containerTag", tag))
      .order("desc")
      .take(limit);
    return rows.map((r) => ({
      kind: r.kind,
      containerTag: r.containerTag,
      ok: r.ok,
      reason: r.reason ?? null,
      at: r.at,
    }));
  },
});

/**
 * Deleted guest player ids whose Supermemory namespaces should still be
 * searched for this account (bounded).
 */
export const listMergedGuestPlayerIds = internalQuery({
  args: { accountId: v.id("players") },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("guestMerges")
      .withIndex("by_accountId", (q) => q.eq("accountId", args.accountId))
      .take(12);
    const ids: Array<(typeof args)["accountId"]> = [];
    for (const row of rows) {
      for (const id of row.guestPlayerIds ?? []) {
        if (ids.includes(id)) continue;
        ids.push(id);
        if (ids.length >= MERGED_GUEST_NAMESPACE_LIMIT) {
          return ids;
        }
      }
    }
    return ids;
  },
});
