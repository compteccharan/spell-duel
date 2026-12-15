import { mutation } from "./_generated/server";
import { internal } from "./_generated/api";
import { ConvexError, v } from "convex/values";
import { baseDamage, cacheKey, elementsForSpell } from "./lib/scoring";
import { WATCHDOG_MS } from "./lib/duel";
import {
  ensureActorPlayer,
  rateLimitKeyForPlayer,
} from "./lib/identity";

/**
 * Practice cast: insert a pending spell and schedule the AI judge.
 * Returns spellId; client subscribes via getSpell until status is applied.
 * Dummy retaliation stays local on the client.
 *
 * Identity: signed-in → ctx.auth player (guestId ignored); else guest player.
 */
export const castSpell = mutation({
  args: {
    text: v.string(),
    // Echo history key; server also scopes by playerId when available.
    player: v.string(),
    guestId: v.optional(v.string()),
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

    // Lobby/Practice displayName is an explicit identity edit, same as rooms.
    const playerId = await ensureActorPlayer(
      ctx,
      args.guestId,
      args.displayName ?? "Wizard",
      { explicit: true },
    );
    const playerDoc = await ctx.db.get(playerId);
    if (!playerDoc) {
      throw new ConvexError("Player not found.");
    }

    const echoKey = args.player;
    const recent = await ctx.db
      .query("spells")
      .withIndex("by_player", (q) => q.eq("player", echoKey))
      .order("desc")
      .take(8);
    const recentSpells = recent
      .filter((row) => row.status !== "fizzled" && row.status !== "pending")
      .map((row) => row.text);

    const { damage: floorDamage, repeated } = baseDamage(text, recentSpells);
    const now = Date.now();
    const rlKey = rateLimitKeyForPlayer(playerDoc);

    const spellId = await ctx.db.insert("spells", {
      text,
      player: echoKey,
      guestId: playerDoc.guestId ?? args.guestId,
      rateLimitKey: rlKey,
      casterName: playerDoc.displayName,
      playerId,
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
