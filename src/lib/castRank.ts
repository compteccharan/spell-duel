import { TIERS, type Tier } from "../../convex/lib/tierList";

function tierRank(tier: string | null): number {
  if (!tier) return -1;
  const key = tier.toLowerCase();
  return (TIERS as readonly string[]).includes(key)
    ? TIERS.indexOf(key as Tier)
    : -1;
}

/** Higher tier wins; damage breaks a tier tie. */
export function isBetterCast(
  a: { tier: string | null; damage: number },
  b: { tier: string | null; damage: number },
): boolean {
  const diff = tierRank(a.tier) - tierRank(b.tier);
  if (diff !== 0) return diff > 0;
  return a.damage > b.damage;
}
