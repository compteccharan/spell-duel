import type { ReactNode } from "react";
import type { SpellTier } from "./types";

type Props = {
  tier: SpellTier | string;
  children?: ReactNode;
  className?: string;
};

/** Tier badge / frame — CSS glow now; art pack can wrap the same API later. */
export function TierFrame({ tier, children, className = "" }: Props) {
  const key = String(tier).toLowerCase();
  return (
    <span
      className={`asset-tier asset-tier-${key} ${className}`.trim()}
      data-asset="tier-frame"
      data-tier={key}
      data-testid="tier-badge"
    >
      {children ?? key}
    </span>
  );
}
