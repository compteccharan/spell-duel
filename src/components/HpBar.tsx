import { useEffect, useRef, useState, type CSSProperties } from "react";
import { START_HP } from "../lib/game";
import {
  WizardSprite,
  type SpriteKind,
  type SpriteState,
} from "../assets-slots";

export { START_HP };

type Props = {
  label: string;
  hp: number;
  side: "you" | "dummy";
  testId?: string;
  /** Server startHp from getRoom when in a live room; Practice uses shared constant. */
  maxHp?: number;
  spriteKind?: SpriteKind;
  spriteState?: SpriteState;
  spriteScale?: number;
  onCastEnd?: () => void;
  onHitEnd?: () => void;
  showSprite?: boolean;
};

export default function HpBar({
  label,
  hp,
  side,
  testId,
  maxHp = START_HP,
  spriteKind,
  spriteState = "idle",
  spriteScale = 5,
  onCastEnd,
  onHitEnd,
  showSprite = true,
}: Props) {
  const pct = Math.max(0, Math.min(1, hp / maxHp));
  const [trail, setTrail] = useState(pct);
  const prevHp = useRef(hp);
  const [hit, setHit] = useState(false);

  useEffect(() => {
    if (hp < prevHp.current) {
      setHit(true);
      const t = window.setTimeout(() => setHit(false), 320);
      prevHp.current = hp;
      return () => window.clearTimeout(t);
    }
    prevHp.current = hp;
    setTrail(pct);
  }, [hp, pct]);

  useEffect(() => {
    const id = window.setTimeout(() => setTrail(pct), 50);
    return () => window.clearTimeout(id);
  }, [pct]);

  const isPlayer = side === "you";
  const low = pct <= 0.25 && pct > 0;

  return (
    <div
      className={`fighter fighter-${side} ${hit ? "is-hp-hit" : ""}`}
      data-testid={testId}
    >
      <div className="fighter-label">{label}</div>
      {showSprite ? (
        <WizardSprite
          side={isPlayer ? "you" : "opponent"}
          kind={spriteKind ?? (isPlayer ? "player" : "dummy")}
          state={spriteState}
          scale={spriteScale}
          onCastEnd={onCastEnd}
          onHitEnd={onHitEnd}
        />
      ) : null}
      <div
        className={[
          "sd-hp",
          isPlayer ? "sd-hp--player" : "sd-hp--rival",
          low ? "is-low" : "",
          hit ? "is-hit" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        style={
          {
            ["--hp" as string]: pct,
            ["--hp-trail" as string]: trail,
          } as CSSProperties
        }
        role="meter"
        aria-valuenow={hp}
        aria-valuemin={0}
        aria-valuemax={maxHp}
        aria-label={`${label} hit points`}
      >
        <div className="sd-hp__window">
          <i
            className="sd-hp__trail"
            style={{ width: `${trail * 100}%` }}
          />
          <i className="sd-hp__fill" style={{ width: `${pct * 100}%` }} />
        </div>
      </div>
      <div className="hp-text">
        {hp} / {maxHp}
      </div>
    </div>
  );
}
