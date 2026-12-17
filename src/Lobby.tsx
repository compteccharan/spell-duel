import { useState, type FormEvent } from "react";
import { useConvexAuth, useMutation } from "convex/react";
import { api } from "../convex/_generated/api";
import { getGuestId, sanitizeClientName } from "./lib/guest";
import { classifyClientError } from "./lib/friendlyError";
import AuthBar from "./components/AuthBar";
import ErrorBanner from "./components/ErrorBanner";
import MuteToggle from "./components/MuteToggle";
import Summoning from "./components/Summoning";
import { ElementSigil } from "./assets-slots";
import { playUiClick } from "./audio/sfx";

type AiDifficulty = "apprentice" | "adept" | "archmage";

type Props = {
  displayName: string;
  onDisplayNameChange: (name: string) => void;
  onPractice: () => void;
  onAiDuel: (code: string) => void;
  onEnterRoom: (code: string) => void;
  onProfile: () => void;
  onLeaderboard: () => void;
};

export default function Lobby({
  displayName,
  onDisplayNameChange,
  onPractice,
  onAiDuel,
  onEnterRoom,
  onProfile,
  onLeaderboard,
}: Props) {
  const { isLoading: authLoading } = useConvexAuth();
  const createRoom = useMutation(api.rooms.createRoom);
  const joinRoom = useMutation(api.rooms.joinRoom);
  const startAiDuel = useMutation(api.aiDuel.startAiDuel);
  const [guestId] = useState(() => getGuestId());
  const [joinCode, setJoinCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const [lastAction, setLastAction] = useState<
    | { type: "create" }
    | { type: "join" }
    | { type: "ai"; difficulty: AiDifficulty }
    | null
  >(null);

  function commitDisplayName(): string {
    const next = sanitizeClientName(displayName) || displayName;
    if (next !== displayName) onDisplayNameChange(next);
    return next;
  }

  async function onCreate() {
    playUiClick();
    const name = commitDisplayName();
    setLastAction({ type: "create" });
    setBusy(true);
    setError(null);
    try {
      const { code } = await createRoom({ guestId, displayName: name });
      onEnterRoom(code);
    } catch (err) {
      setError(classifyClientError(err, "Could not create room.").message);
    } finally {
      setBusy(false);
    }
  }

  async function onJoin(e?: FormEvent) {
    e?.preventDefault();
    const code = joinCode.trim().toUpperCase();
    if (!code) return;
    playUiClick();
    const name = commitDisplayName();
    setLastAction({ type: "join" });
    setBusy(true);
    setError(null);
    try {
      const result = await joinRoom({
        code,
        guestId,
        displayName: name,
        explicit: true,
      });
      onEnterRoom(result.code);
    } catch (err) {
      setError(classifyClientError(err, "Could not join room.").message);
    } finally {
      setBusy(false);
    }
  }

  async function onStartAi(difficulty: AiDifficulty) {
    playUiClick();
    const name = commitDisplayName();
    setLastAction({ type: "ai", difficulty });
    setBusy(true);
    setError(null);
    try {
      const result = await startAiDuel({
        difficulty,
        guestId,
        displayName: name,
      });
      onAiDuel(result.code);
    } catch (err) {
      setError(classifyClientError(err, "Could not start AI duel.").message);
    } finally {
      setBusy(false);
    }
  }

  function retryLast() {
    if (!lastAction || busy) return;
    if (lastAction.type === "create") void onCreate();
    else if (lastAction.type === "join") void onJoin();
    else void onStartAi(lastAction.difficulty);
  }

  if (authLoading) {
    return (
      <div className="duel-shell lobby-shell">
        <MuteToggle />
        <header className="duel-header">
          <p className="brand">Spell Duel</p>
          <p className="tagline">Practice, duel the AI, or challenge a rival.</p>
        </header>
        <Summoning label="Summoning the lobby..." />
      </div>
    );
  }

  return (
    <div className="duel-shell lobby-shell">
      <MuteToggle />
      <header className="duel-header">
        <p className="brand">Spell Duel</p>
        <p className="tagline">Practice, duel the AI, or challenge a rival.</p>
        <AuthBar onProfile={onProfile} />
      </header>

      <div className="lobby-hero" aria-hidden>
        <div
          className="lobby-hero__arena"
          style={{ backgroundImage: 'url("/art/scene/scene_flat.svg")' }}
        />
        <span
          className="lobby-hero__rune"
          style={{ backgroundImage: 'url("/art/fx/rune_circle_violet.svg")' }}
        />
        <ElementSigil element="arcane" medal glow className="lobby-hero__sigil" />
      </div>

      <div className="lobby-panel lobby-panel--wide">
        <label className="lobby-field">
          <span className="lobby-label">Display name</span>
          <input
            className="spell-input"
            type="text"
            maxLength={24}
            value={displayName}
            disabled={busy}
            data-testid="display-name"
            onChange={(e) => onDisplayNameChange(e.target.value)}
            onBlur={() => {
              commitDisplayName();
            }}
          />
        </label>

        <div className="lobby-tiles">
          <button
            type="button"
            className="lobby-tile"
            disabled={busy}
            data-testid="mode-practice"
            onClick={() => {
              playUiClick();
              commitDisplayName();
              onPractice();
            }}
          >
            <span
              className="lobby-tile__art"
              style={{
                backgroundImage: 'url("/art/sprites/dummy_idle0.svg")',
              }}
            />
            <span className="lobby-tile__title">Practice</span>
            <span className="lobby-tile__hint">Train vs the Dummy</span>
          </button>

          <button
            type="button"
            className="lobby-tile"
            disabled={busy}
            data-testid="mode-ai"
            onClick={() => {
              playUiClick();
              setAiOpen((o) => !o);
            }}
          >
            <span
              className="lobby-tile__art"
              style={{
                backgroundImage: 'url("/art/sprites/rival_idle0.svg")',
              }}
            />
            <span className="lobby-tile__title">Duel the AI</span>
            <span className="lobby-tile__hint">A rival that thinks</span>
          </button>

          <button
            type="button"
            className="lobby-tile"
            disabled={busy}
            data-testid="mode-create"
            onClick={onCreate}
          >
            <span
              className="lobby-tile__art lobby-tile__art--sigil"
              style={{
                backgroundImage: 'url("/art/sigils/fire_medal.svg")',
              }}
            />
            <span className="lobby-tile__title">Create Room</span>
            <span className="lobby-tile__hint">Host a 1v1 duel</span>
          </button>

          <button
            type="button"
            className="lobby-tile"
            disabled={busy}
            data-testid="leaderboard-link"
            onClick={() => {
              playUiClick();
              onLeaderboard();
            }}
          >
            <span
              className="lobby-tile__art lobby-tile__art--sigil"
              style={{
                backgroundImage: 'url("/art/tiers/gem_legendary.svg")',
              }}
            />
            <span className="lobby-tile__title">Leaderboard</span>
            <span className="lobby-tile__hint">PvP and vs AI</span>
          </button>

          <div className="lobby-tile lobby-tile--join">
            <span
              className="lobby-tile__art lobby-tile__art--sigil"
              style={{
                backgroundImage: 'url("/art/tiers/gem_rare.svg")',
              }}
            />
            <span className="lobby-tile__title">Join</span>
            <form className="lobby-tile__join" onSubmit={onJoin}>
              <label className="sr-only" htmlFor="join-code">
                Room code
              </label>
              <input
                id="join-code"
                className="spell-input"
                type="text"
                autoComplete="off"
                maxLength={5}
                placeholder="CODE"
                value={joinCode}
                disabled={busy}
                data-testid="join-code"
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
              />
              <button
                type="submit"
                className="cast-btn"
                disabled={busy || joinCode.trim().length < 5}
                data-testid="mode-join"
              >
                Join
              </button>
            </form>
          </div>
        </div>

        {aiOpen ? (
          <div className="ai-difficulty" role="group" aria-label="AI difficulty">
            <p className="lobby-label">Choose difficulty</p>
            <div className="ai-difficulty__row">
              <button
                type="button"
                className="cast-btn lobby-btn"
                disabled={busy}
                data-testid="ai-difficulty-apprentice"
                onClick={() => onStartAi("apprentice")}
              >
                Apprentice
              </button>
              <button
                type="button"
                className="cast-btn lobby-btn"
                disabled={busy}
                data-testid="ai-difficulty-adept"
                onClick={() => onStartAi("adept")}
              >
                Adept
              </button>
              <button
                type="button"
                className="cast-btn lobby-btn"
                disabled={busy}
                data-testid="ai-difficulty-archmage"
                onClick={() => onStartAi("archmage")}
              >
                Archmage
              </button>
            </div>
          </div>
        ) : null}

        {busy ? <Summoning label="Summoning..." /> : null}
        {error ? (
          <ErrorBanner message={error} onRetry={retryLast} />
        ) : null}
      </div>
    </div>
  );
}
