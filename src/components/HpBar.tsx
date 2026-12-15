const START_HP = 100;

export { START_HP };

export default function HpBar({
  label,
  hp,
  side,
}: {
  label: string;
  hp: number;
  side: "you" | "dummy";
}) {
  const pct = Math.max(0, Math.min(100, hp));
  return (
    <div className={`fighter fighter-${side}`}>
      <div className="fighter-label">{label}</div>
      <div className={`wizard-glyph wizard-${side}`} aria-hidden />
      <div
        className="hp-track"
        role="meter"
        aria-valuenow={hp}
        aria-valuemin={0}
        aria-valuemax={START_HP}
      >
        <div className="hp-fill" style={{ width: `${pct}%` }} />
      </div>
      <div className="hp-text">
        {hp} / {START_HP}
      </div>
    </div>
  );
}
