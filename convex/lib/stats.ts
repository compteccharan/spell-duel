import type { MutationCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { internal } from "../_generated/api";
import { TIERS, type Tier, isEpicPlus, isTier } from "./tiers";
import { opponentId } from "./duel";
import { rivalByKey } from "../ai/rivals";
import { formatDuelMemory } from "./memoryText";

function tierRank(tier: Tier | null | undefined): number {
  if (!tier || !isTier(tier)) return -1;
  return TIERS.indexOf(tier);
}

/** True when `a` outranks `b` by tier, then by damage. */
export function isBetterSpell(
  a: { tier: Tier | null; damage: number },
  b: { tier: Tier | null; damage: number },
): boolean {
  const tr = tierRank(a.tier) - tierRank(b.tier);
  if (tr !== 0) return tr > 0;
  return a.damage > b.damage;
}

type BestCast = {
  text: string;
  tier: Tier | null;
  damage: number;
};

async function bestCastForPlayer(
  ctx: MutationCtx,
  duelId: Id<"duels">,
  playerId: Id<"players">,
): Promise<BestCast | null> {
  const rows = await ctx.db
    .query("spells")
    .withIndex("by_duelId_and_playerId", (q) =>
      q.eq("duelId", duelId).eq("playerId", playerId),
    )
    .collect();

  let best: BestCast | null = null;
  for (const s of rows) {
    if (s.status !== "applied") continue;
    const tier = s.tier && isTier(s.tier) ? s.tier : null;
    const cand = { text: s.text, tier, damage: s.damage };
    if (!best || isBetterSpell(cand, best)) best = cand;
  }
  return best;
}

async function damageAndElements(
  ctx: MutationCtx,
  duelId: Id<"duels">,
  playerId: Id<"players">,
): Promise<{ damage: number; elements: Record<string, number> }> {
  const rows = await ctx.db
    .query("spells")
    .withIndex("by_duelId_and_playerId", (q) =>
      q.eq("duelId", duelId).eq("playerId", playerId),
    )
    .collect();

  let damage = 0;
  const elements: Record<string, number> = {};
  for (const s of rows) {
    if (s.status !== "applied") continue;
    damage += s.damage;
    for (const el of s.elements ?? []) {
      elements[el] = (elements[el] ?? 0) + 1;
    }
  }
  return { damage, elements };
}

function mergeElementCounts(
  existing: Record<string, number> | undefined,
  add: Record<string, number>,
): Record<string, number> {
  const out: Record<string, number> = { ...(existing ?? {}) };
  for (const [k, n] of Object.entries(add)) {
    out[k] = (out[k] ?? 0) + n;
  }
  return out;
}

function maybeUpgradeBest(
  player: Doc<"players">,
  cast: BestCast | null,
): Partial<Doc<"players">> {
  if (!cast || !cast.text) return {};
  const current = {
    tier: (player.bestSpellTier as Tier | undefined) ?? null,
    damage: player.bestSpellDamage ?? 0,
  };
  if (!isBetterSpell(cast, current) && player.bestSpellText) return {};
  return {
    bestSpellText: cast.text,
    bestSpellTier: cast.tier ?? undefined,
    bestSpellDamage: cast.damage,
  };
}

function aiOpponentLabel(duel: Doc<"duels">, foe: Doc<"players"> | null): string {
  const rival = duel.aiRivalKey ? rivalByKey(duel.aiRivalKey) : null;
  const name = rival?.name ?? foe?.displayName ?? "AI Rival";
  const diff = duel.aiDifficulty
    ? duel.aiDifficulty.charAt(0).toUpperCase() + duel.aiDifficulty.slice(1)
    : null;
  return diff ? `${name} · ${diff}` : name;
}

/**
 * Apply career stats exactly once per finished duel (KO / forfeit / abandon).
 * Idempotent via duels.statsAppliedAt.
 * Vs-AI: updates aiWins/aiLosses only (never PvP wins/losses/streaks).
 */
export async function applyDuelStatsOnce(
  ctx: MutationCtx,
  duelId: Id<"duels">,
): Promise<{ applied: boolean }> {
  const duel = await ctx.db.get(duelId);
  if (!duel || duel.status !== "finished") {
    return { applied: false };
  }
  if (duel.statsAppliedAt != null) {
    return { applied: false };
  }

  // Merge-closed self-duels must never count toward career stats.
  if (duel.endReason === "merged") {
    await ctx.db.patch(duelId, { statsAppliedAt: Date.now() });
    return { applied: false };
  }

  const now = Date.now();
  const endReason = duel.endReason ?? "ko";
  const endedAt = duel.endedAt ?? now;
  const vsAi = duel.isVsAi === true;

  const players: Id<"players">[] = [duel.player1Id, duel.player2Id];
  const memoryJobs: Array<{
    playerId: Id<"players">;
    content: string;
  }> = [];

  for (const playerId of players) {
    const player = await ctx.db.get(playerId);
    if (!player) continue;
    // Never write career stats onto synthetic AI seats.
    if (player.isAi) continue;

    const foeId = opponentId(duel, playerId);
    const foe = await ctx.db.get(foeId);
    const opponentName = vsAi
      ? aiOpponentLabel(duel, foe)
      : (foe?.displayName ?? "Rival");

    const { damage, elements } = await damageAndElements(ctx, duelId, playerId);
    const best = await bestCastForPlayer(ctx, duelId, playerId);
    const bestPatch = maybeUpgradeBest(player, best);

    if (vsAi) {
      let result: "win" | "loss" | "draw" = "draw";
      let aiWins = player.aiWins ?? 0;
      let aiLosses = player.aiLosses ?? 0;

      if (endReason === "abandoned" || !duel.winnerId) {
        result = "draw";
      } else if (duel.winnerId === playerId) {
        result = "win";
        aiWins += 1;
      } else {
        result = "loss";
        aiLosses += 1;
      }

      await ctx.db.patch(playerId, {
        aiWins,
        aiLosses,
        totalDamage: (player.totalDamage ?? 0) + damage,
        elementCounts: mergeElementCounts(player.elementCounts, elements),
        updatedAt: now,
        ...bestPatch,
      });

      await ctx.db.insert("matchHistory", {
        playerId,
        duelId,
        opponentName,
        result,
        endReason,
        bestCastText: best?.text,
        bestCastTier: best?.tier ?? undefined,
        bestCastDamage: best?.damage,
        endedAt,
      });

      memoryJobs.push({
        playerId,
        content: formatDuelMemory({
          result:
            result === "win" ? "won" : result === "loss" ? "lost" : "draw",
          opponentName,
          endReason,
          elements,
          bestCastText: best?.text,
          bestCastTier: best?.tier,
          damageDealt: damage,
          vsAi,
        }),
      });
      continue;
    }

    let result: "win" | "loss" | "draw" = "draw";
    let wins = player.wins ?? 0;
    let losses = player.losses ?? 0;
    let currentWinStreak = player.currentWinStreak ?? 0;
    let bestWinStreak = player.bestWinStreak ?? 0;

    if (endReason === "abandoned" || !duel.winnerId) {
      result = "draw";
      currentWinStreak = 0;
    } else if (duel.winnerId === playerId) {
      result = "win";
      wins += 1;
      currentWinStreak += 1;
      bestWinStreak = Math.max(bestWinStreak, currentWinStreak);
    } else {
      result = "loss";
      losses += 1;
      currentWinStreak = 0;
    }

    await ctx.db.patch(playerId, {
      wins,
      losses,
      matchesPlayed: (player.matchesPlayed ?? 0) + 1,
      totalDamage: (player.totalDamage ?? 0) + damage,
      currentWinStreak,
      bestWinStreak,
      elementCounts: mergeElementCounts(player.elementCounts, elements),
      updatedAt: now,
      ...bestPatch,
    });

    await ctx.db.insert("matchHistory", {
      playerId,
      duelId,
      opponentName,
      result,
      endReason,
      bestCastText: best?.text,
      bestCastTier: best?.tier ?? undefined,
      bestCastDamage: best?.damage,
      endedAt,
    });

    memoryJobs.push({
      playerId,
      content: formatDuelMemory({
        result: result === "win" ? "won" : result === "loss" ? "lost" : "draw",
        opponentName,
        endReason,
        elements,
        bestCastText: best?.text,
        bestCastTier: best?.tier,
        damageDealt: damage,
        vsAi,
      }),
    });
  }

  await ctx.db.patch(duelId, { statsAppliedAt: now, memoryScheduledAt: now });

  // Schedule Supermemory writes (Node action); failures never stall the duel.
  for (const job of memoryJobs) {
    await ctx.scheduler.runAfter(0, internal.memory.storePlayerMemory, {
      playerId: job.playerId,
      content: job.content,
      documentId: `duel-${duelId}-player-${job.playerId}`,
    });
  }

  return { applied: true };
}

/**
 * Practice casts count toward totalDamage + best spell + element usage +
 * practiceCasts, but never wins/losses/streaks/matchesPlayed.
 */
export async function applyPracticeSpellStats(
  ctx: MutationCtx,
  spell: Doc<"spells">,
): Promise<void> {
  if (!spell.playerId || spell.status !== "applied") return;
  // Room casts are handled at duel finish.
  if (spell.duelId) return;

  const player = await ctx.db.get(spell.playerId);
  if (!player) return;

  const tier = spell.tier && isTier(spell.tier) ? spell.tier : null;
  const cast: BestCast = {
    text: spell.text,
    tier,
    damage: spell.damage,
  };
  const elements: Record<string, number> = {};
  for (const el of spell.elements ?? []) {
    elements[el] = (elements[el] ?? 0) + 1;
  }

  await ctx.db.patch(player._id, {
    totalDamage: (player.totalDamage ?? 0) + spell.damage,
    practiceCasts: (player.practiceCasts ?? 0) + 1,
    elementCounts: mergeElementCounts(player.elementCounts, elements),
    updatedAt: Date.now(),
    ...maybeUpgradeBest(player, cast),
  });

  // Bounded: only notable (epic+) practice casts get a memory write.
  if (tier && isEpicPlus(tier) && !player.isAi) {
    await ctx.scheduler.runAfter(0, internal.memory.storePracticeMemory, {
      playerId: player._id,
      spellId: spell._id,
      spellText: spell.text,
      tier,
      damage: spell.damage,
      elements: spell.elements ?? [],
    });
  }
}
