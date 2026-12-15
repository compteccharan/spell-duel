import type { QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { isTier, TIERS, type Tier } from "./tiers";

/** Max spell rows scanned for per-duel stats (bounded history). */
export const STATS_SPELL_LIMIT = 64;

/** Consecutive turn fizzles before the duel is abandoned (both players idle). */
export const MAX_CONSECUTIVE_FIZZLES = 6;

/** Stuck-pending watchdog: apply local fallback if judgeCast never finishes. */
export const WATCHDOG_MS = 15_000;

export type PlayerStats = {
  hp: number;
  casts: number;
  totalDamage: number;
  echoes: number;
  fizzles: number;
  highestTier: Tier | null;
  avgCastTimeMs: number | null;
  fastestCastTimeMs: number | null;
};

export function opponentId(
  duel: Doc<"duels">,
  casterId: Id<"players">,
): Id<"players"> {
  return duel.player1Id === casterId ? duel.player2Id : duel.player1Id;
}

export function hpField(
  duel: Doc<"duels">,
  playerId: Id<"players">,
): "player1Hp" | "player2Hp" {
  return duel.player1Id === playerId ? "player1Hp" : "player2Hp";
}

/** Per-player duel stats from a bounded slice of duel-scoped spell history. */
export async function statsForPlayer(
  ctx: QueryCtx,
  duel: Doc<"duels">,
  playerId: Id<"players">,
): Promise<PlayerStats> {
  const rows = await ctx.db
    .query("spells")
    .withIndex("by_duelId_and_playerId", (q) =>
      q.eq("duelId", duel._id).eq("playerId", playerId),
    )
    .order("desc")
    .take(STATS_SPELL_LIMIT);

  let casts = 0;
  let totalDamage = 0;
  let echoes = 0;
  let fizzles = 0;
  let highest: Tier | null = null;
  const times: number[] = [];

  for (const s of rows) {
    if (s.status === "fizzled") {
      fizzles += 1;
      continue;
    }
    if (s.status === "pending") continue;
    casts += 1;
    totalDamage += s.damage;
    if (s.repeated) echoes += 1;
    if (s.castTimeMs != null) times.push(s.castTimeMs);
    if (s.tier && isTier(s.tier)) {
      if (!highest || TIERS.indexOf(s.tier) > TIERS.indexOf(highest)) {
        highest = s.tier;
      }
    }
  }

  const hp = duel[hpField(duel, playerId)];

  return {
    hp,
    casts,
    totalDamage,
    echoes,
    fizzles,
    highestTier: highest,
    avgCastTimeMs:
      times.length > 0
        ? Math.round(times.reduce((a, b) => a + b, 0) / times.length)
        : null,
    fastestCastTimeMs: times.length > 0 ? Math.min(...times) : null,
  };
}
