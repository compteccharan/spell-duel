import type { SpellElement } from "./types";
import { normalizeElement } from "../lib/elements";

type Props = {
  element: SpellElement | string;
  className?: string;
  /** Round medallion for HUD / announcer chips. */
  medal?: boolean;
  glow?: boolean;
};

/** Element glyph from public/art/sigils. */
export function ElementSigil({
  element,
  className = "",
  medal = false,
  glow = false,
}: Props) {
  const key = normalizeElement(element);
  const classes = [
    "sd-sigil",
    `sd-sigil--${key}`,
    medal ? "sd-sigil--medal" : "",
    glow ? "is-glow" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <span
      className={classes}
      aria-hidden
      data-asset="element-sigil"
      data-element={key}
      title={key}
    />
  );
}
