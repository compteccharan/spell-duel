import type { ReactNode } from "react";
import type { SpellTier } from "./types";

type Props = {
  tier: SpellTier | string;
  children?: ReactNode;
  className?: string;
  /** Small chip next to cast lines. */
  small?: boolean;
};

const TIERS = [
  "common",
  "uncommon",
  "rare",
  "epic",
  "legendary",
  "mythic",
] as const;

function normTier(tier: string): (typeof TIERS)[number] {
  const key = String(tier).toLowerCase().replace("mythical", "mythic");
  return (TIERS as readonly string[]).includes(key)
    ? (key as (typeof TIERS)[number])
    : "common";
}

/** Tier badge from public/art/tiers (pixel pill with gem). */
export function TierFrame({
  tier,
  children,
  className = "",
  small = false,
}: Props) {
  const key = normTier(String(tier));
  return (
    <span
      className={[
        "sd-badge",
        `sd-badge--${key}`,
        small ? "sd-badge--sm" : "",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      data-asset="tier-frame"
      data-tier={key}
      data-testid="tier-badge"
      role="img"
      aria-label={children != null ? undefined : key}
    >
      {children ? <span className="sr-only">{children}</span> : null}
    </span>
  );
}
