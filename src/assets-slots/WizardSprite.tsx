import { useEffect, useRef } from "react";

export type SpriteKind = "player" | "rival" | "dummy";
export type SpriteState = "idle" | "cast" | "hit" | "ko";

type Props = {
  side: "you" | "opponent";
  /** Override sheet: practice foe uses dummy; rooms use rival. */
  kind?: SpriteKind;
  state?: SpriteState;
  /** Integer pixel scale (--s). Default 4. */
  scale?: number;
  className?: string;
  onCastEnd?: () => void;
  onHitEnd?: () => void;
};

function defaultKind(side: "you" | "opponent"): SpriteKind {
  return side === "you" ? "player" : "rival";
}

/** Pixel wizard / dummy from public/art spritesheets. */
export function WizardSprite({
  side,
  kind,
  state = "idle",
  scale = 4,
  className = "",
  onCastEnd,
  onHitEnd,
}: Props) {
  const sheet = kind ?? defaultKind(side);
  const ref = useRef<HTMLDivElement>(null);
  const stateClass =
    state === "ko"
      ? "is-ko"
      : state === "cast"
        ? "is-cast"
        : state === "hit"
          ? "is-hit"
          : "is-idle";

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (state !== "cast" && state !== "hit") return;

    const onEnd = (e: AnimationEvent) => {
      if (e.target !== el) return;
      if (state === "cast") onCastEnd?.();
      if (state === "hit") onHitEnd?.();
    };
    el.addEventListener("animationend", onEnd);
    return () => el.removeEventListener("animationend", onEnd);
  }, [state, onCastEnd, onHitEnd]);

  return (
    <div
      className={`sd-duelist ${className}`.trim()}
      style={{ ["--s" as string]: scale }}
      aria-hidden
      data-asset="wizard-sprite"
      data-side={side}
      data-kind={sheet}
      data-state={state}
    >
      <div className={state === "ko" ? undefined : "sd-bob"}>
        <div
          ref={ref}
          className={`sd-sprite sd-sprite--${sheet} ${stateClass}`}
          style={{ ["--s" as string]: scale }}
        />
      </div>
    </div>
  );
}
