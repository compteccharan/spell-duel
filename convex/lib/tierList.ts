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
