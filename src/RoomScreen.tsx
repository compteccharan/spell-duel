import { useEffect, useState, type FormEvent } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../convex/_generated/api";
import { getGuestId } from "./lib/guest";
import { CAST_FIZZLE, errorMessage } from "./lib/ui";
import { resolveCastElement } from "./lib/elements";
import TurnTimer from "./components/TurnTimer";
import AuthBar from "./components/AuthBar";
import CompactPlayHeader from "./components/CompactPlayHeader";
import MuteToggle from "./components/MuteToggle";
import DuelArenaBlock from "./components/DuelArenaBlock";
import { playCast, playFizzle, playUiClick } from "./audio/sfx";
import { useDuelPresentation } from "./lib/useDuelPresentation";

type Props = {
  code: string;
  displayName: string;
  onLeave: () => void;
  onProfile?: () => void;
};

function roomLink(code: string): string {
  const url = new URL(window.location.href);
  url.searchParams.set("room", code);
  return url.toString();
}

export default function RoomScreen({
  code,
  displayName,
  onLeave,
  onProfile,
}: Props) {
  const [guestId] = useState(() => getGuestId());
  const room = useQuery(api.rooms.getRoom, { code, guestId });
  const joinRoom = useMutation(api.rooms.joinRoom);
  const castInRoom = useMutation(api.rooms.castInRoom);
  const rematch = useMutation(api.rooms.rematch);
  const leaveRoom = useMutation(api.rooms.leaveRoom);

  const [joined, setJoined] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [spell, setSpell] = useState("");
  const [busy, setBusy] = useState(false);
  const [castError, setCastError] = useState<string | null>(null);
  const [copyNote, setCopyNote] = useState<string | null>(null);

  const presentation = useDuelPresentation(room ?? undefined, {
    waitForCastBaseline: true,
  });

  useEffect(() => {
    if (room === undefined) return;
    if (room === null) {
      setJoined(true);
      return;
    }
    if (room.yourPlayerId) {
      setJoined(true);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        await joinRoom({ code, guestId, displayName });
        if (!cancelled) {
          setJoined(true);
          setJoinError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setJoinError(errorMessage(err, "Could not join room."));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [room, code, guestId, displayName, joinRoom]);

  async function onCopyLink() {
    playUiClick();
    try {
      await navigator.clipboard.writeText(roomLink(code));
      setCopyNote("Link copied");
      window.setTimeout(() => setCopyNote(null), 1500);
    } catch {
      setCopyNote("Copy failed");
      window.setTimeout(() => setCopyNote(null), 1500);
    }
  }

  async function onCast(e?: FormEvent) {
    e?.preventDefault();
    if (busy || !spell.trim()) return;
    setBusy(true);
    setCastError(null);
    playCast(resolveCastElement(null, spell));
    try {
      await castInRoom({
        roomCode: code,
        guestId,
        text: spell,
      });
      setSpell("");
    } catch (err) {
      playFizzle();
      setCastError(errorMessage(err, CAST_FIZZLE));
    } finally {
      setBusy(false);
    }
  }

  async function onRematch() {
    playUiClick();
    presentation.resetPresentation();
    setBusy(true);
    setCastError(null);
    setSpell("");
    try {
      await rematch({ roomCode: code, guestId });
    } catch (err) {
      setCastError(errorMessage(err, "Rematch failed."));
    } finally {
      setBusy(false);
    }
  }

  async function onBack() {
    playUiClick();
    try {
      await leaveRoom({ roomCode: code, guestId });
    } catch {
      // ignore leave errors
    }
    onLeave();
  }

  if (joinError) {
    return (
      <div className="duel-shell">
        <MuteToggle />
        <header className="duel-header">
          <p className="brand">Spell Duel</p>
          <p className="tagline">Room error</p>
          <AuthBar onProfile={onProfile} pendingRoomCode={code} />
        </header>
        <div className="result-panel">
          <h1 className="result-title">Room error</h1>
          <p className="result-sub">{joinError}</p>
          <button type="button" className="cast-btn" onClick={onLeave}>
            Back to lobby
          </button>
        </div>
      </div>
    );
  }

  if (room === undefined || !joined) {
    return (
      <div className="duel-shell">
        <MuteToggle />
        <CompactPlayHeader
          subtitle={`Entering room ${code}…`}
          onProfile={onProfile}
          pendingRoomCode={code}
        />
      </div>
    );
  }

  if (room === null) {
    return (
      <div className="duel-shell">
        <MuteToggle />
        <CompactPlayHeader
          subtitle="Room not found"
          onProfile={onProfile}
          pendingRoomCode={code}
        />
        <div className="result-panel">
          <h1 className="result-title">Room not found</h1>
          <p className="result-sub">That code does not match an open room.</p>
          <button type="button" className="cast-btn" onClick={onLeave}>
            Back to lobby
          </button>
        </div>
      </div>
    );
  }

  const me = room.yourPlayerId;
  const duel = room.duel;
  const finished = duel?.status === "finished";
  const iWon = Boolean(finished && me != null && duel?.winnerId === me);

  if (room.status === "closed") {
    if (duel?.endReason === "abandoned") {
      return (
        <div className="duel-shell">
          <MuteToggle />
          <div className="result-panel">
            <p className="brand">Spell Duel</p>
            <h1 className="result-title">Duel abandoned</h1>
            <p className="result-sub">
              Both wizards went idle. The arena closed the duel.
            </p>
            <button type="button" className="cast-btn" onClick={onLeave}>
              Back to lobby
            </button>
          </div>
        </div>
      );
    }

    if (duel?.endReason === "merged") {
      return (
        <div className="duel-shell">
          <MuteToggle />
          <div className="result-panel">
            <p className="brand">Spell Duel</p>
            <h1 className="result-title">Duel closed</h1>
            <p className="result-sub">
              Your guest seat merged into this account, so the arena ended the
              duel.
            </p>
            <button type="button" className="cast-btn" onClick={onLeave}>
              Back to lobby
            </button>
          </div>
        </div>
      );
    }

    if (iWon) {
      const forfeited = duel?.endReason === "forfeit";
      return (
        <div className="duel-shell">
          <MuteToggle />
          <div className="result-panel">
            <p className="brand">Spell Duel</p>
            <h1 className="result-title">Victory</h1>
            <p className="result-sub">
              {forfeited
                ? "Your rival left the duel (forfeit)."
                : "Your rival left the room."}
            </p>
            <button type="button" className="cast-btn" onClick={onLeave}>
              Back to lobby
            </button>
          </div>
        </div>
      );
    }

    if (me != null && room.closedByPlayerId === me) {
      return (
        <div className="duel-shell">
          <MuteToggle />
          <div className="result-panel">
            <p className="brand">Spell Duel</p>
            <h1 className="result-title">You left the room</h1>
            <p className="result-sub">The room is closed.</p>
            <button type="button" className="cast-btn" onClick={onLeave}>
              Back to lobby
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className="duel-shell">
        <MuteToggle />
        <div className="result-panel">
          <p className="brand">Spell Duel</p>
          <h1 className="result-title">Room closed</h1>
          <p className="result-sub">This room is no longer open.</p>
          <button type="button" className="cast-btn" onClick={onLeave}>
            Back to lobby
          </button>
        </div>
      </div>
    );
  }

  const waiting = room.status === "waiting" || !room.challenger || !duel;

  if (waiting) {
    return (
      <div className="duel-shell">
        <MuteToggle />
        <CompactPlayHeader
          subtitle="Waiting for a challenger…"
          onProfile={onProfile}
          pendingRoomCode={code}
          actions={
            <>
              <button type="button" className="ghost-btn" onClick={onCopyLink}>
                Copy link
              </button>
              <button type="button" className="ghost-btn" onClick={onBack}>
                Leave
              </button>
            </>
          }
          below={
            copyNote ? (
              <p className="echo-hint" role="status">
                {copyNote}
              </p>
            ) : null
          }
        />
        <div className="lobby-panel">
          <p className="room-code-display">{room.code}</p>
          <p className="lobby-hint">Share this code or the link below.</p>
        </div>
      </div>
    );
  }

  const hostName = room.host?.displayName ?? "Host";
  const foeName = room.challenger?.displayName ?? "Challenger";
  const iAmHost = me === room.host?.playerId;
  const myHp = iAmHost ? duel.player1Hp : duel.player2Hp;
  const foeHp = iAmHost ? duel.player2Hp : duel.player1Hp;
  const pending = Boolean(duel.pendingCastId);
  const myTurn = me !== null && duel.turnPlayerId === me && !pending;
  const inputLocked = busy || !myTurn || pending;

  if (finished) {
    return (
      <div className="duel-shell">
        <MuteToggle />
        <div className="result-panel" data-testid="result-banner">
          <p className="brand">Spell Duel</p>
          <h1 className="result-title">{iWon ? "Victory" : "Defeat"}</h1>
          <p className="result-sub">
            {iWon
              ? "Your rival falls. Rematch when ready."
              : "Your rival lands the last blow."}
          </p>
          <div className="lobby-actions">
            <button
              type="button"
              className="cast-btn"
              data-testid="rematch-button"
              disabled={busy}
              onClick={onRematch}
            >
              Rematch
            </button>
            <button type="button" className="ghost-btn" onClick={onBack}>
              Leave
            </button>
          </div>
          {castError ? (
            <p className="cast-error" role="alert">
              {castError}
            </p>
          ) : null}
        </div>
      </div>
    );
  }

  const turnName =
    duel.turnPlayerId === room.host?.playerId ? hostName : foeName;
  const turnLabel = pending
    ? "Judging spell..."
    : myTurn
      ? "Your turn"
      : "Opponent's turn";

  const myStats = iAmHost ? room.stats?.player1 : room.stats?.player2;
  const foeStats = iAmHost ? room.stats?.player2 : room.stats?.player1;

  return (
    <div className={presentation.shellClass}>
      <MuteToggle />
      <div className="cast-particles" aria-hidden />
      <CompactPlayHeader
        subtitle={
          <>
            Room {room.code} · {turnLabel}
            {!pending && !myTurn ? ` (${turnName})` : ""}
          </>
        }
        onProfile={onProfile}
        pendingRoomCode={code}
        actions={
          <>
            <button type="button" className="ghost-btn" onClick={onCopyLink}>
              Copy link
            </button>
            <button type="button" className="ghost-btn" onClick={onBack}>
              Leave
            </button>
          </>
        }
        below={
          <>
            <TurnTimer
              deadline={duel.turnDeadline ?? null}
              paused={pending}
              turnMs={room.turnMs}
            />
            {copyNote ? (
              <p className="echo-hint" role="status">
                {copyNote}
              </p>
            ) : null}
          </>
        }
      />

      <DuelArenaBlock
        myLabel={iAmHost ? hostName : foeName}
        foeLabel={iAmHost ? foeName : hostName}
        myHp={myHp}
        foeHp={foeHp}
        maxHp={room.startHp}
        myStats={myStats}
        foeStats={foeStats}
        myPlayerId={me}
        lastCast={room.lastCast}
        castElement={presentation.castElement}
        flash={presentation.flash}
        shake={presentation.shake}
        casting={presentation.casting}
        youState={presentation.youState}
        foeState={presentation.foeState}
        setYouState={presentation.setYouState}
        setFoeState={presentation.setFoeState}
        impactKind={presentation.impactKind}
        impactKey={presentation.impactKey}
        floats={presentation.floats}
        youRune={presentation.youRune}
        foeRune={presentation.foeRune}
        revealKey={presentation.revealKey}
        foeSpriteKind="rival"
      />

      <form className="cast-form" onSubmit={onCast}>
        <label className="sr-only" htmlFor="room-spell-input">
          Spell text
        </label>
        <input
          id="room-spell-input"
          data-testid="spell-input"
          className="spell-input"
          type="text"
          autoComplete="off"
          maxLength={200}
          placeholder={
            pending
              ? "Judging spell..."
              : myTurn
                ? "fire ice bolt…"
                : "Opponent's turn"
          }
          value={spell}
          disabled={inputLocked}
          onChange={(e) => setSpell(e.target.value)}
        />
        <button
          type="submit"
          className="cast-btn"
          data-testid="cast-button"
          disabled={inputLocked || !spell.trim()}
        >
          Cast
        </button>
      </form>
      {castError ? (
        <p className="cast-error" role="alert">
          {castError}
        </p>
      ) : null}
    </div>
  );
}
