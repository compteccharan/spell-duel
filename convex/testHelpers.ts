/**
 * Internal test-only helpers for timer / failure-path checks.
 * Never expose as public mutations.
 */
import { internalMutation, internalQuery } from "./_generated/server";
import { v } from "convex/values";
import { baseDamage, cacheKey, echoKey, elementsForSpell } from "./lib/scoring";
import {
  CASTER_TOKEN,
  fillNarrationTemplate,
  narrationTemplateFromLine,
} from "./lib/tiers";

/**
 * Pure lib assertions for narration templating + Unicode cache keys.
 * Run via: npx convex run testHelpers:libChecks
 */
export const libChecks = internalQuery({
  args: {},
  handler: async () => {
    const shortName = "A";
    const line = `${shortName} cast an unbelievably lame spark that fizzled into awkward silence`;
    const templated = narrationTemplateFromLine(line, shortName);
    if (
      templated !==
      `${CASTER_TOKEN} cast an unbelievably lame spark that fizzled into awkward silence`
    ) {
      throw new Error(
        `short name A garbled narration template: ${templated}`,
      );
    }
    if (!templated.includes("unbelievably")) {
      throw new Error("substring 'a' inside words must stay intact");
    }
    const filled = fillNarrationTemplate(templated, shortName);
    if (!filled.startsWith("A ")) {
      throw new Error(`filled narration should start with caster: ${filled}`);
    }

    const regexName = "A.+*?^${}()|[]\\";
    const regexLine = `${regexName} summoned a storm-laced strike that tore across the floor`;
    const regexTemplate = narrationTemplateFromLine(regexLine, regexName);
    if (
      regexTemplate !==
      `${CASTER_TOKEN} summoned a storm-laced strike that tore across the floor`
    ) {
      throw new Error(
        `regex metacharacters in caster name broke replace: ${regexTemplate}`,
      );
    }

    const fireball = "火球";
    const iceWall = "冰墙";
    if (echoKey(fireball) !== "" || echoKey(iceWall) !== "") {
      throw new Error("ASCII echoKey should drop CJK to empty");
    }
    if (cacheKey(fireball) === cacheKey(iceWall)) {
      throw new Error("火球 and 冰墙 must have distinct Unicode cache keys");
    }
    if (cacheKey(fireball) !== "火球" || cacheKey(iceWall) !== "冰墙") {
      throw new Error(
        `unexpected cacheKey values: ${cacheKey(fireball)} / ${cacheKey(iceWall)}`,
      );
    }
    if (baseDamage(fireball, [iceWall]).repeated) {
      throw new Error(
        "different CJK spells must not count as echoes when ASCII echoKey is empty",
      );
    }
    if (!baseDamage(fireball, [fireball]).repeated) {
      throw new Error("same CJK spell should still echo via cacheKey");
    }
    if (cacheKey("!!!") !== "") {
      throw new Error("punctuation-only key must be empty");
    }

    return { ok: true as const };
  },
});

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
