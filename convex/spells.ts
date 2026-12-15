import { mutation } from "./_generated/server";
import { internal } from "./_generated/api";
import { ConvexError, v } from "convex/values";
import { baseDamage, cacheKey, elementsForSpell } from "./lib/scoring";
import { WATCHDOG_MS } from "./lib/duel";

/**
 * Practice cast: insert a pending spell and schedule the AI judge.
 * Returns spellId; client subscribes via getSpell until status is applied.
 * Dummy retaliation stays local on the client.
 */
export const castSpell = mutation({
  args: {
    text: v.string(),
    // player is a client-supplied guest key for now; real identity comes later with WorkOS AuthKit.
    player: v.string(),
    guestId: v.string(),
    displayName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const text = args.text.trim();
    if (!text) {
      throw new ConvexError("Spell text is empty.");
    }
    if (text.length > 200) {
      throw new ConvexError("Spell text must be 200 characters or fewer.");
    }
    if (args.player.length > 80) {
      throw new ConvexError("Player key must be 80 characters or fewer.");
    }
    const guestId = args.guestId.trim();
    if (!guestId || guestId.length > 80) {
      throw new ConvexError("Invalid guest id.");
    }

    const recent = await ctx.db
      .query("spells")
      .withIndex("by_player", (q) => q.eq("player", args.player))
      .order("desc")
      .take(8);
    const recentSpells = recent
      .filter((row) => row.status !== "fizzled" && row.status !== "pending")
      .map((row) => row.text);

    const { damage: floorDamage, repeated } = baseDamage(text, recentSpells);
    const now = Date.now();
    const name = (args.displayName?.trim() || "Wizard").slice(0, 40);

    const spellId = await ctx.db.insert("spells", {
      text,
      player: args.player,
      guestId,
      casterName: name,
      damage: 0,
      createdAt: now,
      status: "pending",
      baseDamage: floorDamage,
      normalizedKey: cacheKey(text),
      elements: elementsForSpell(text),
      repeated,
    });

    await ctx.scheduler.runAfter(0, internal.judge.judgeCast, { spellId });
    await ctx.scheduler.runAfter(
      WATCHDOG_MS,
      internal.judgement.watchdogPendingCast,
      { spellId },
    );

    return { spellId, pending: true as const, repeated };
  },
});
