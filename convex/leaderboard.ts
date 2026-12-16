import { query } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { v } from "convex/values";
import {
  LEADERBOARD_LIMIT,
  LEADERBOARD_SCAN,
  winRatePercent,
} from "./lib/leaderboard";

/**
 * Public top-20 boards.
 *
 * `by_pvp_board` is (pvpListed, wins, pvpWinRateBps). Equality on pvpListed
 * plus order("desc") reads the highest wins, then the highest win rate,
 * without scanning players. The AI board uses aiWins / aiWinRateBps the same
 * way. AI rival rows are dropped even if a bad write listed them.
 */
export const getLeaderboard = query({
  args: {
    board: v.union(v.literal("pvp"), v.literal("ai")),
  },
  handler: async (ctx, args) => {
    const pvp = args.board === "pvp";
    const raw = pvp
      ? await ctx.db
          .query("players")
          .withIndex("by_pvp_board", (q) => q.eq("pvpListed", true))
          .order("desc")
          .take(LEADERBOARD_SCAN)
      : await ctx.db
          .query("players")
          .withIndex("by_ai_board", (q) => q.eq("aiListed", true))
          .order("desc")
          .take(LEADERBOARD_SCAN);

    const rows = [];
    for (const player of raw) {
      if (player.isAi) continue;
      const wins = pvp ? (player.wins ?? 0) : (player.aiWins ?? 0);
      const losses = pvp ? (player.losses ?? 0) : (player.aiLosses ?? 0);
      if (wins + losses <= 0) continue;
      rows.push(toRow(player, wins, losses, rows.length + 1, pvp));
      if (rows.length >= LEADERBOARD_LIMIT) break;
    }

    return { board: args.board, rows };
  },
});

function toRow(
  player: Doc<"players">,
  wins: number,
  losses: number,
  rank: number,
  pvp: boolean,
) {
  return {
    rank,
    playerId: player._id,
    displayName: player.displayName,
    avatar: player.avatar ?? "arcane",
    wins,
    losses,
    winRate: winRatePercent(wins, losses),
    bestStreak: pvp ? (player.bestWinStreak ?? 0) : 0,
  };
}
