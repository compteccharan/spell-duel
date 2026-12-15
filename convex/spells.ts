import { mutation } from "./_generated/server";
import { ConvexError, v } from "convex/values";
import { baseDamage } from "./lib/scoring";

/** Persist a cast and return computed damage for the local duel loop. */
export const castSpell = mutation({
  args: {
    text: v.string(),
    // player is a client-supplied guest key for now; real identity comes later with WorkOS AuthKit.
    player: v.string(),
  },
  handler: async (ctx, args) => {
    const text = args.text.trim();
    if (text.length > 200) {
      throw new ConvexError("Spell text must be 200 characters or fewer.");
    }
    if (args.player.length > 80) {
      throw new ConvexError("Player key must be 80 characters or fewer.");
    }

    const recent = await ctx.db
      .query("spells")
      .withIndex("by_player", (q) => q.eq("player", args.player))
      .order("desc")
      .take(5);
    const recentSpells = recent.map((row) => row.text);

    const { damage, repeated } = baseDamage(text, recentSpells);
    await ctx.db.insert("spells", {
      text,
      player: args.player,
      damage,
      createdAt: Date.now(),
    });
    return { damage, repeated };
  },
});
