import type { SpellTier } from "../assets-slots";

export type Stats = {
  hp: number;
  casts: number;
  totalDamage: number;
  echoes: number;
  fizzles: number;
  highestTier: SpellTier | null;
  avgCastTimeMs: number | null;
  fastestCastTimeMs: number | null;
};

type Props = {
  label: string;
  stats: Stats;
  side: "me" | "opponent";
};

function fmtMs(ms: number | null): string {
  if (ms == null) return "—";
  return `${(ms / 1000).toFixed(1)}s`;
}

export default function StatsPanel({ label, stats, side }: Props) {
  return (
    <aside className={`stats-panel stats-${side}`} aria-label={`${label} stats`}>
      <h3 className="stats-title">{label}</h3>
      <ul className="stats-list">
        <li>
          HP <strong>{stats.hp}</strong>
        </li>
        <li>
          Casts <strong>{stats.casts}</strong>
        </li>
        <li>
          Damage <strong>{stats.totalDamage}</strong>
        </li>
        <li>
          Avg cast <strong>{fmtMs(stats.avgCastTimeMs)}</strong>
        </li>
        <li>
          Fastest <strong>{fmtMs(stats.fastestCastTimeMs)}</strong>
        </li>
        <li>
          Highest{" "}
          <strong className={stats.highestTier ? `tier-text-${stats.highestTier}` : ""}>
            {stats.highestTier ?? "—"}
          </strong>
        </li>
        <li>
          Echoes <strong>{stats.echoes}</strong>
        </li>
        <li>
          Fizzles <strong>{stats.fizzles}</strong>
        </li>
      </ul>
    </aside>
  );
}
