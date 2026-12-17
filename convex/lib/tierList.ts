/** Dependency-free tier names + normalize — safe for client audio/UI imports. */

export const TIERS = [
  "common",
  "uncommon",
  "rare",
  "epic",
  "legendary",
  "mythic",
] as const;

export type Tier = (typeof TIERS)[number];

/** Normalize judge / UI tier strings (incl. "mythical" → mythic). */
export function normTier(tier: string): Tier {
  const key = String(tier).toLowerCase().replace("mythical", "mythic");
  return (TIERS as readonly string[]).includes(key)
    ? (key as Tier)
    : "common";
}

/** Rank of a tier name (case-insensitive, "mythical" = mythic); -1 if unknown. */
export function tierRank(tier: string | null | undefined): number {
  if (!tier) return -1;
  const key = String(tier).toLowerCase().replace("mythical", "mythic");
  return (TIERS as readonly string[]).indexOf(key);
}

/** True when a outranks b by tier, then by damage. Shared by server and client. */
export function isBetterSpell(
  a: { tier: string | null | undefined; damage: number },
  b: { tier: string | null | undefined; damage: number },
): boolean {
  const diff = tierRank(a.tier) - tierRank(b.tier);
  if (diff !== 0) return diff > 0;
  return a.damage > b.damage;
}
