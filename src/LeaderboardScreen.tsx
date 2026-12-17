import { useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../convex/_generated/api";
import { ElementSigil } from "./assets-slots";
import AuthBar from "./components/AuthBar";
import MuteToggle from "./components/MuteToggle";
import Summoning from "./components/Summoning";
import { getDisplayName, getGuestId } from "./lib/guest";
import { playUiClick } from "./audio/sfx";

type Board = "pvp" | "ai";

const GEMS = [
  "/art/tiers/gem_mythic.svg",
  "/art/tiers/gem_legendary.svg",
  "/art/tiers/gem_epic.svg",
  "/art/tiers/gem_rare.svg",
];

type Props = {
  onBack: () => void;
  backLabel?: string;
};

export default function LeaderboardScreen({
  onBack,
  backLabel = "Back to lobby",
}: Props) {
  const [guestId] = useState(() => getGuestId());
  const [tab, setTab] = useState<Board>("pvp");
  const ensureGuest = useMutation(api.players.ensureGuest);
  const board = useQuery(api.leaderboard.getLeaderboard, { board: tab });
  const profile = useQuery(api.players.getProfile, { guestId });

  useEffect(() => {
    void ensureGuest({ guestId, displayName: getDisplayName() });
  }, [ensureGuest, guestId]);

  const youId = profile?.playerId;

  return (
    <div className="duel-shell profile-shell leaderboard-shell">
      <MuteToggle />
      <header className="duel-header">
        <p className="brand">Spell Duel</p>
        <p className="tagline">Hall of spells</p>
        <AuthBar showProfileLink={false} />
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
      </header>

      <div className="leaderboard-panel" data-testid="leaderboard">
        <div className="leaderboard-tabs" role="tablist" aria-label="Boards">
          <button
            type="button"
            role="tab"
            className={tab === "pvp" ? "leaderboard-tab is-active" : "leaderboard-tab"}
            aria-selected={tab === "pvp"}
            data-testid="leaderboard-tab-pvp"
            onClick={() => {
              playUiClick();
              setTab("pvp");
            }}
          >
            PvP
          </button>
          <button
            type="button"
            role="tab"
            className={tab === "ai" ? "leaderboard-tab is-active" : "leaderboard-tab"}
            aria-selected={tab === "ai"}
            data-testid="leaderboard-tab-ai"
            onClick={() => {
              playUiClick();
              setTab("ai");
            }}
          >
            vs AI
          </button>
        </div>
        <p className="leaderboard-note">
          {tab === "pvp"
            ? "Ranked by PvP wins, then win rate. Vs-AI records stay on the other tab."
            : "Ranked by wins against the AI, then win rate. These never change your PvP rank."}
        </p>

        {board === undefined ? (
          <Summoning label="Summoning the hall..." />
        ) : board.rows.length === 0 ? (
          <p className="muted">No wizards have a decided record on this board yet.</p>
        ) : (
          <ol className="leaderboard-list">
            {board.rows.map((row) => {
              const you = youId != null && row.playerId === youId;
              const gem = GEMS[Math.min(row.rank - 1, GEMS.length - 1)]!;
              return (
                <li
                  key={row.playerId}
                  className={you ? "leaderboard-row leaderboard-row--you" : "leaderboard-row"}
                  data-testid="leaderboard-row"
                  data-you={you ? "true" : "false"}
                  data-rank={row.rank}
                >
                  <img
                    className="leaderboard-row__gem"
                    src={gem}
                    alt=""
                  />
                  <ElementSigil
                    element={row.avatar}
                    medal
                    className="leaderboard-row__sigil"
                  />
                  <div className="leaderboard-row__name">
                    <span className="leaderboard-row__rank">{row.rank}</span>
                    <span>{row.displayName}</span>
                    {you ? <span className="leaderboard-row__you">You</span> : null}
                  </div>
                  <div className="leaderboard-row__stats">
                    <span>
                      {row.wins}–{row.losses}
                    </span>
                    <span>{row.winRate}%</span>
                    {tab === "pvp" ? <span>streak {row.bestStreak}</span> : null}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </div>
  );
}
