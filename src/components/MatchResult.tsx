import { TierFrame, type SpellTier } from "../assets-slots";
import { playUiClick } from "../audio/sfx";
import MuteToggle from "./MuteToggle";

export type ResultCast = {
  text: string;
  damage: number;
  tier?: string | null;
  casterName?: string | null;
};

type Props = {
  title: string;
  subtitle: string;
  myLabel: string;
  foeLabel: string;
  myHp: number;
  foeHp: number;
  bestCast: ResultCast | null;
  onRematch?: () => void;
  rematchDisabled?: boolean;
  onLeave?: () => void;
  leaveLabel?: string;
  onProfile?: () => void;
  onLeaderboard?: () => void;
  error?: string | null;
};

export default function MatchResult({
  title,
  subtitle,
  myLabel,
  foeLabel,
  myHp,
  foeHp,
  bestCast,
  onRematch,
  rematchDisabled,
  onLeave,
  leaveLabel = "Leave",
  onProfile,
  onLeaderboard,
  error,
}: Props) {
  return (
    <div className="duel-shell result-shell">
      <MuteToggle />
      <div className="result-panel" data-testid="result-banner">
        <p className="brand">Spell Duel</p>
        <h1 className="result-title">{title}</h1>
        <p className="result-sub">{subtitle}</p>
        <p className="result-hp" data-testid="result-hp">
          <span>
            {myLabel} <strong>{myHp}</strong>
          </span>
          <span aria-hidden> · </span>
          <span>
            {foeLabel} <strong>{foeHp}</strong>
          </span>
        </p>
        <div className="result-best" data-testid="result-best-cast">
          <h2>Best cast</h2>
          {bestCast ? (
            <p>
              {bestCast.tier ? (
                <TierFrame tier={bestCast.tier as SpellTier} small />
              ) : null}{" "}
              {bestCast.casterName ? `${bestCast.casterName}: ` : null}“
              {bestCast.text}” · {bestCast.damage}
            </p>
          ) : (
            <p className="muted">No spell landed.</p>
          )}
        </div>
        <div className="lobby-actions">
          {onRematch ? (
            <button
              type="button"
              className="cast-btn"
              data-testid="rematch-button"
              disabled={rematchDisabled}
              onClick={onRematch}
            >
              Rematch
            </button>
          ) : null}
          {onLeave ? (
            <button type="button" className="ghost-btn" onClick={onLeave}>
              {leaveLabel}
            </button>
          ) : null}
        </div>
        {onProfile || onLeaderboard ? (
          <div className="lobby-actions">
            {onProfile ? (
              <button
                type="button"
                className="ghost-btn"
                onClick={() => {
                  playUiClick();
                  onProfile();
                }}
              >
                Profile
              </button>
            ) : null}
            {onLeaderboard ? (
              <button
                type="button"
                className="ghost-btn"
                data-testid="leaderboard-link"
                onClick={() => {
                  playUiClick();
                  onLeaderboard();
                }}
              >
                Leaderboard
              </button>
            ) : null}
          </div>
        ) : null}
        {error ? (
          <p className="cast-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}
