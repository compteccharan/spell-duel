import { START_HP } from "../lib/game";
import { WizardSprite } from "../assets-slots";

export { START_HP };

export default function HpBar({
  label,
  hp,
  side,
  testId,
  maxHp = START_HP,
}: {
  label: string;
  hp: number;
  side: "you" | "dummy";
  testId?: string;
  /** Server startHp from getRoom when in a live room; Practice uses shared constant. */
  maxHp?: number;
}) {
  const pct = Math.max(0, Math.min(100, (hp / maxHp) * 100));
  return (
    <div className={`fighter fighter-${side}`} data-testid={testId}>
      <div className="fighter-label">{label}</div>
      <WizardSprite side={side === "you" ? "you" : "opponent"} />
      <div
        className="hp-track"
        role="meter"
        aria-valuenow={hp}
        aria-valuemin={0}
        aria-valuemax={maxHp}
      >
        <div className="hp-fill" style={{ width: `${pct}%` }} />
      </div>
      <div className="hp-text">
        {hp} / {maxHp}
      </div>
    </div>
  );
}
