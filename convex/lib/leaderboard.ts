/**
 * Denormalized leaderboard keys.
 *
 * Rank is wins, then win rate. A minimum match count for win-rate sorting
 * would let a 3–0 record outrank a much longer one. Wins come first so volume
 * leads, and win rate (basis points) only breaks ties. Players with no decided
 * win or loss on that board are left off — abandoned draws do not count.
 * Vs-AI uses aiWins/aiLosses only and never changes the PvP key.
 */

export const LEADERBOARD_LIMIT = 20;

/**
 * A few extra index rows so a corrupt AI seat sitting in the true-range
 * cannot shrink the human board. Still a bounded index read, never a scan.
 */
export const LEADERBOARD_SCAN = LEADERBOARD_LIMIT + 8;

export function winRateBps(wins: number, losses: number): number {
  const total = wins + losses;
  if (total <= 0) return 0;
  return Math.round((wins / total) * 10000);
}

/** One decimal percent, matching the profile screen. */
export function winRatePercent(wins: number, losses: number): number {
  const total = wins + losses;
  if (total <= 0) return 0;
  return Math.round((wins / total) * 1000) / 10;
}

export function pvpBoardPatch(
  isAi: boolean,
  wins: number,
  losses: number,
): { pvpListed: boolean; pvpWinRateBps: number } {
  return {
    pvpListed: !isAi && wins + losses > 0,
    pvpWinRateBps: winRateBps(wins, losses),
  };
}

export function aiBoardPatch(
  isAi: boolean,
  aiWins: number,
  aiLosses: number,
): { aiListed: boolean; aiWinRateBps: number } {
  return {
    aiListed: !isAi && aiWins + aiLosses > 0,
    aiWinRateBps: winRateBps(aiWins, aiLosses),
  };
}
