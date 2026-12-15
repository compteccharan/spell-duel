import type { ReactNode } from "react";
import { normTier } from "../../convex/lib/tierList";
import type { SpellTier } from "./types";

type Props = {
  tier: SpellTier | string;
  children?: ReactNode;
  className?: string;
  /** Small chip next to cast lines. */
  small?: boolean;
};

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
      {...(small ? {} : { "data-testid": "tier-badge" })}
      role="img"
      aria-label={children != null ? undefined : key}
    >
      {children ? <span className="sr-only">{children}</span> : null}
    </span>
  );
}
