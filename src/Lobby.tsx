import { useState, type FormEvent } from "react";
import { useMutation } from "convex/react";
import { api } from "../convex/_generated/api";
import { getGuestId, sanitizeClientName } from "./lib/guest";
import { errorMessage } from "./lib/ui";
import AuthBar from "./components/AuthBar";
import MuteToggle from "./components/MuteToggle";
import { playUiClick } from "./audio/sfx";

type Props = {
  displayName: string;
  onDisplayNameChange: (name: string) => void;
  onPractice: () => void;
  onEnterRoom: (code: string) => void;
  onProfile: () => void;
};

export default function Lobby({
  displayName,
  onDisplayNameChange,
  onPractice,
  onEnterRoom,
  onProfile,
}: Props) {
  const createRoom = useMutation(api.rooms.createRoom);
  const joinRoom = useMutation(api.rooms.joinRoom);
  const [guestId] = useState(() => getGuestId());
  const [joinCode, setJoinCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Keep raw input while typing; sanitize on blur / submit only. */
  function commitDisplayName(): string {
    const next = sanitizeClientName(displayName) || displayName;
    if (next !== displayName) onDisplayNameChange(next);
    return next;
  }

  async function onCreate() {
    playUiClick();
    const name = commitDisplayName();
    setBusy(true);
    setError(null);
    try {
      const { code } = await createRoom({ guestId, displayName: name });
      onEnterRoom(code);
    } catch (err) {
      setError(errorMessage(err, "Could not create room."));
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
      setError(errorMessage(err, "Could not join room."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="duel-shell">
      <MuteToggle />
      <header className="duel-header">
        <p className="brand">Spell Duel</p>
        <p className="tagline">Practice alone, or challenge a rival by code.</p>
        <AuthBar onProfile={onProfile} />
      </header>

      <div className="lobby-panel">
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

        <button
          type="button"
          className="cast-btn lobby-btn"
          disabled={busy}
          onClick={() => {
            playUiClick();
            commitDisplayName();
            onPractice();
          }}
        >
          Practice
        </button>
        <p className="lobby-hint">Local duel vs the Training Dummy.</p>

        <button
          type="button"
          className="cast-btn lobby-btn"
          disabled={busy}
          onClick={onCreate}
        >
          Create Room
        </button>

        <form className="cast-form lobby-join" onSubmit={onJoin}>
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
            onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
          />
          <button
            type="submit"
            className="cast-btn"
            disabled={busy || joinCode.trim().length < 5}
          >
            Join
          </button>
        </form>

        {error ? (
          <p className="cast-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}
