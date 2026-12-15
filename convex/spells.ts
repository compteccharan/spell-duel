import { mutation } from "./_generated/server";
import { v } from "convex/values";
import { baseDamage } from "./lib/scoring";

/** Persist a cast and return computed damage for the local duel loop. */
export const castSpell = mutation({
  args: {
    text: v.string(),
    player: v.string(),
  },
  handler: async (ctx, args) => {
    const damage = baseDamage(args.text);
    await ctx.db.insert("spells", {
      text: args.text,
      player: args.player,
      damage,
      createdAt: Date.now(),
    });
    return { damage };
  },
});
