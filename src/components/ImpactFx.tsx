import { useEffect, useState, type CSSProperties } from "react";
import type { ImpactKind } from "../lib/elements";

type Props = {
  kind: ImpactKind | null;
  /** Bump to replay the same kind. */
  playKey: number;
  className?: string;
  style?: CSSProperties;
};

/** One-shot impact FX on the target; removed after animationend. */
export default function ImpactFx({
  kind,
  playKey,
  className = "",
  style,
}: Props) {
  const [active, setActive] = useState<ImpactKind | null>(null);

  useEffect(() => {
    if (!kind || playKey <= 0) {
      setActive(null);
      return;
    }
    setActive(null);
    const id = window.requestAnimationFrame(() => setActive(kind));
    return () => window.cancelAnimationFrame(id);
  }, [kind, playKey]);

  if (!active) return null;

  return (
    <div
      className={`sd-fx sd-fx--${active} is-play ${className}`.trim()}
      style={style}
      aria-hidden
      onAnimationEnd={() => setActive(null)}
    />
  );
}
