import type { CSSProperties } from "react";

type Props = {
  variant: "violet" | "ember" | "gold";
  charging?: boolean;
  size?: number;
  className?: string;
  style?: CSSProperties;
};

/** Ground rune under a caster (public/art/fx rings). */
export default function RuneCircle({
  variant,
  charging = false,
  size = 220,
  className = "",
  style,
}: Props) {
  return (
    <div
      className={[
        "sd-rune",
        `sd-rune--${variant}`,
        "sd-rune--ground",
        charging ? "is-charging" : "is-idle",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      style={{ ["--rs" as string]: `${size}px`, ...style }}
      aria-hidden
    >
      <i className="sd-rune__outer" />
      <i className="sd-rune__mid" />
      <i className="sd-rune__inner" />
    </div>
  );
}
