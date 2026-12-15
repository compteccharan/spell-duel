import type { SpellElement } from "./types";

type Props = {
  element: SpellElement | string;
  className?: string;
};

/** Element glyph placeholder — swap for SVG/pixel sigils later. */
export function ElementSigil({ element, className = "" }: Props) {
  const key = String(element).toLowerCase();
  return (
    <span
      className={`asset-sigil asset-sigil-${key} ${className}`.trim()}
      aria-hidden
      data-asset="element-sigil"
      data-element={key}
      title={key}
    />
  );
}
