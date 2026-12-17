import { internalMutation, query } from "./_generated/server";
import { aiBoardPatch, pvpBoardPatch } from "./lib/leaderboard";
import type { Doc } from "./_generated/dataModel";
import { internal } from "./_generated/api";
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

/**
 * One-off backfill: players whose stats were last written before the board
 * fields existed have no pvpListed/aiListed, so the indexed boards skip them.
 * Recomputes membership and win-rate keys from current stats. Idempotent;
 * pages through the players table. Run with:
 *   npx convex run leaderboard:backfillBoardMembership '{}' [--prod]
 */
export const backfillBoardMembership = internalMutation({
  args: {
    cursor: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("players")
      .paginate({ cursor: args.cursor ?? null, numItems: 200 });
    let updated = 0;
    for (const player of page.page) {
      const isAi = player.isAi === true;
      const patch = {
        ...pvpBoardPatch(isAi, player.wins ?? 0, player.losses ?? 0),
        ...aiBoardPatch(isAi, player.aiWins ?? 0, player.aiLosses ?? 0),
      };
      if (
        player.pvpListed !== patch.pvpListed ||
        player.pvpWinRateBps !== patch.pvpWinRateBps ||
        player.aiListed !== patch.aiListed ||
        player.aiWinRateBps !== patch.aiWinRateBps
      ) {
        await ctx.db.patch(player._id, patch);
        updated += 1;
      }
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(
        0,
        internal.leaderboard.backfillBoardMembership,
        { cursor: page.continueCursor },
      );
    }
    return { scanned: page.page.length, updated, isDone: page.isDone };
  },
});
