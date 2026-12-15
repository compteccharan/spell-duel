import { mutation } from "./_generated/server";
import { internal } from "./_generated/api";
import { ConvexError, v } from "convex/values";
import { baseDamage, echoKey, elementsForSpell } from "./lib/scoring";

/**
 * Practice cast: insert a pending spell and schedule the AI judge.
 * Returns spellId; client polls getSpell until status is applied.
 * Dummy retaliation stays local on the client.
 */
export const castSpell = mutation({
  args: {
    text: v.string(),
    // player is a client-supplied guest key for now; real identity comes later with WorkOS AuthKit.
    player: v.string(),
    displayName: v.optional(v.string()),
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
      .take(8);
    const recentSpells = recent
      .filter((row) => row.status !== "fizzled" && row.status !== "pending")
      .map((row) => row.text);

    const { damage: floorDamage, repeated } = baseDamage(text, recentSpells);
    const now = Date.now();
    const name = (args.displayName?.trim() || "Wizard").slice(0, 40);

    // Practice has no playerId row; stash display name in narration placeholder
    // until apply — judge loads casterName from playerId or defaults. For
    // practice we embed the name via a synthetic path: store on text context
    // by writing a short player display into the judgements apply path.
    // getCastContext falls back to "Wizard"; override by patching after insert
    // is not available, so we pass name through a dedicated optional field
    // using the player string suffix is fragile. Instead, create a lightweight
    // guest player lookup is overkill — store displayName in narration seed:
    // we add optional casterName on the spell via elements? Better: use
    // player field and keep displayName only for the judge prompt by storing
    // it temporarily in narration as empty and reading from a new optional.
    // Schema has no casterName — use getCastContext default and let preview
    // / practice pass displayName by writing it into `player` metadata.
    // Simplest fix used here: store `"name::"+displayName` is bad.
    // We'll extend apply path: practice spells put displayName in `player`
    // only as guest key; judge uses "Wizard" unless we add casterDisplayName.
    // Adding optional casterDisplayName on spells for practice.

    const spellId = await ctx.db.insert("spells", {
      text,
      player: args.player,
      damage: 0,
      createdAt: now,
      status: "pending",
      baseDamage: floorDamage,
      normalizedKey: echoKey(text),
      elements: elementsForSpell(text),
      repeated,
      // Reuse narration as a pre-apply caster hint only while pending; cleared
      // when the judge applies. getCastContext prefers playerId displayName.
      narration: name,
    });

    await ctx.scheduler.runAfter(0, internal.judge.judgeCast, { spellId });

    return { spellId, pending: true as const, repeated };
  },
});
