import { useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../convex/_generated/api";
import { ElementSigil, TierFrame, type SpellTier } from "./assets-slots";
import AuthBar from "./components/AuthBar";
import MuteToggle from "./components/MuteToggle";
import Summoning from "./components/Summoning";
import { getDisplayName, getGuestId } from "./lib/guest";
import { playUiClick } from "./audio/sfx";

type Props = {
  onBack: () => void;
  backLabel?: string;
  onLeaderboard?: () => void;
};

function fmtDate(ms: number): string {
  try {
    return new Date(ms).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return "—";
  }
}

export default function ProfileScreen({
  onBack,
  backLabel = "Back to lobby",
  onLeaderboard,
}: Props) {
  const [guestId] = useState(() => getGuestId());
  const ensureGuest = useMutation(api.players.ensureGuest);
  const profile = useQuery(api.players.getProfile, { guestId });

  useEffect(() => {
    void ensureGuest({ guestId, displayName: getDisplayName() });
  }, [ensureGuest, guestId]);

  return (
    <div className="duel-shell profile-shell">
      <MuteToggle />
      <header className="duel-header">
        <p className="brand">Spell Duel</p>
        <p className="tagline">Arcane dossier</p>
        <AuthBar showProfileLink={false} />
        <div className="header-actions">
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
          <button
            type="button"
            className="ghost-btn"
            onClick={() => {
              playUiClick();
              onBack();
            }}
          >
            {backLabel}
          </button>
        </div>
      </header>

      {profile === undefined || profile === null ? (
        <Summoning label="Summoning dossier..." />
      ) : (
        <div className="profile-panel">
          <div className="profile-identity">
            <ElementSigil
              element={profile.avatar}
              medal
              glow
              className="profile-avatar"
            />
            <h2 className="profile-name" data-testid="display-name">
              {profile.displayName}
            </h2>
            {profile.favoriteElement ? (
              <p className="profile-fav">
                Favorite{" "}
                <ElementSigil element={profile.favoriteElement} medal />{" "}
                {profile.favoriteElement}
              </p>
            ) : null}
          </div>

          <ul className="profile-stats">
            <li>
              Wins{" "}
              <strong data-testid="profile-wins">{profile.wins}</strong>
            </li>
            <li>
              Losses{" "}
              <strong data-testid="profile-losses">{profile.losses}</strong>
            </li>
            <li>
              Win rate{" "}
              <strong data-testid="profile-winrate">
                {profile.winRate}%
              </strong>
            </li>
            <li data-testid="profile-ai-record">
              vs AI{" "}
              <strong>
                {profile.aiWins}–{profile.aiLosses}
              </strong>
            </li>
            <li>
              Matches <strong>{profile.matchesPlayed}</strong>
            </li>
            <li>
              Damage <strong>{profile.totalDamage}</strong>
            </li>
            <li>
              Streak{" "}
              <strong>
                {profile.currentWinStreak} (best {profile.bestWinStreak})
              </strong>
            </li>
            <li>
              Practice casts <strong>{profile.practiceCasts}</strong>
            </li>
          </ul>

          <div className="profile-best" data-testid="profile-best-spell">
            <h3>Best spell</h3>
            {profile.bestSpell ? (
              <p>
                {profile.bestSpell.tier ? (
                  <TierFrame tier={profile.bestSpell.tier as SpellTier} />
                ) : null}{" "}
                “{profile.bestSpell.text}” · {profile.bestSpell.damage} dmg
              </p>
            ) : (
              <p className="muted">No judged casts yet.</p>
            )}
          </div>

          <div className="profile-matches" data-testid="profile-matches">
            <h3>Last matches</h3>
            {profile.matches.length === 0 ? (
              <p className="muted">No room duels yet.</p>
            ) : (
              <ul className="profile-match-list">
                {profile.matches.map((m) => (
                  <li key={`${m.duelId}-${m.endedAt}`}>
                    <span className={`match-result match-${m.result}`}>
                      {m.result}
                    </span>{" "}
                    vs {m.opponentName} · {m.endReason} · {fmtDate(m.endedAt)}
                    {m.bestCast ? (
                      <span className="match-cast">
                        {m.bestCast.tier ? (
                          <span
                            className={`sd-gem sd-gem--${m.bestCast.tier}`}
                            aria-hidden
                          />
                        ) : null}{" "}
                        {m.bestCast.text}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
