/**
 * Internal test-only helpers for timer / failure-path checks.
 * Never expose as public mutations.
 */
import { internalMutation } from "./_generated/server";
import { v } from "convex/values";
import { baseDamage, cacheKey, elementsForSpell } from "./lib/scoring";

/** Push a duel's turnDeadline into the past so castInRoom rejects as too slow. */
export const setTurnDeadlinePast = internalMutation({
  args: { duelId: v.id("duels") },
  handler: async (ctx, args) => {
    const duel = await ctx.db.get(args.duelId);
    if (!duel) return { ok: false as const, reason: "missing" };
    await ctx.db.patch(args.duelId, {
      turnDeadline: Date.now() - 1,
      pendingCastId: undefined,
    });
    return { ok: true as const };
  },
});

/**
 * Insert a pending spell and lock the duel without scheduling judge/watchdog.
 * Lets tests call watchdogPendingCast / applyJudgement directly.
 */
export const createStuckPendingCast = internalMutation({
  args: {
    duelId: v.id("duels"),
    text: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const duel = await ctx.db.get(args.duelId);
    if (!duel || duel.status !== "active") {
      return { ok: false as const, reason: "no-active-duel" };
    }
    if (duel.pendingCastId) {
      return { ok: false as const, reason: "already-pending" };
    }

    const caster = await ctx.db.get(duel.turnPlayerId);
    if (!caster) return { ok: false as const, reason: "no-caster" };

    const text = (args.text ?? "fire ice bolt").trim();
    const { damage: floorDamage, repeated } = baseDamage(text, []);
    const now = Date.now();
    const spellId = await ctx.db.insert("spells", {
      text,
      player: caster.guestId ?? String(caster._id),
      guestId: caster.guestId,
      casterName: caster.displayName,
      damage: 0,
      createdAt: now,
      roomId: duel.roomId,
      duelId: duel._id,
      playerId: caster._id,
      status: "pending",
      baseDamage: floorDamage,
      normalizedKey: cacheKey(text),
      elements: elementsForSpell(text),
      castTimeMs: 0,
      repeated,
    });

    await ctx.db.patch(duel._id, {
      pendingCastId: spellId,
      turnDeadline: undefined,
    });

    return { ok: true as const, spellId };
  },
});
