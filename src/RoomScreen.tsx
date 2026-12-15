import { useEffect, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../convex/_generated/api";
import { getGuestId } from "./lib/guest";
import { CAST_FIZZLE, errorMessage, type FloatNum } from "./lib/ui";
import HpBar from "./components/HpBar";

type Props = {
  code: string;
  displayName: string;
  onLeave: () => void;
};

function roomLink(code: string): string {
  const url = new URL(window.location.href);
  url.searchParams.set("room", code);
  return url.toString();
}

export default function RoomScreen({ code, displayName, onLeave }: Props) {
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
  const [casting, setCasting] = useState(false);
  const [castError, setCastError] = useState<string | null>(null);
  const [copyNote, setCopyNote] = useState<string | null>(null);
  const [floats, setFloats] = useState<FloatNum[]>([]);
  const [lastSeenCastAt, setLastSeenCastAt] = useState<number | null>(null);
  const castBaselineReady = useRef(false);

  // Join only when not already seated (Lobby may have joined; URL deep-links still join).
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

  // Damage floats: baseline from first snapshot so reload does not replay old casts.
  useEffect(() => {
    if (!room || room.status === "closed") return;

    if (!castBaselineReady.current) {
      castBaselineReady.current = true;
      setLastSeenCastAt(room.lastCast?.createdAt ?? null);
      return;
    }

    const cast = room.lastCast;
    if (!cast || cast.createdAt === lastSeenCastAt) return;
    setLastSeenCastAt(cast.createdAt);

    const myId = room.yourPlayerId;
    if (!myId) return;

    // Float on the opponent of the caster (damage lands on them).
    const side: "you" | "dummy" =
      cast.casterPlayerId === myId ? "dummy" : "you";
    const id = Date.now() + Math.random();
    setFloats((prev) => [...prev, { id, value: cast.damage, side }]);
    window.setTimeout(() => {
      setFloats((prev) => prev.filter((f) => f.id !== id));
    }, 900);
  }, [room, lastSeenCastAt]);

  async function onCopyLink() {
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
    setCasting(true);
    setCastError(null);
    window.setTimeout(() => setCasting(false), 450);
    try {
      await castInRoom({
        roomCode: code,
        guestId,
        text: spell,
      });
      setSpell("");
    } catch (err) {
      setCastError(errorMessage(err, CAST_FIZZLE));
    } finally {
      setBusy(false);
    }
  }

  async function onRematch() {
    setBusy(true);
    setCastError(null);
    setSpell("");
    castBaselineReady.current = false;
    setLastSeenCastAt(null);
    setFloats([]);
    try {
      await rematch({ roomCode: code, guestId });
    } catch (err) {
      setCastError(errorMessage(err, "Rematch failed."));
    } finally {
      setBusy(false);
    }
  }

  async function onBack() {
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
        <div className="result-panel">
          <p className="brand">Spell Duel</p>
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
        <p className="tagline">Entering room {code}…</p>
      </div>
    );
  }

  if (room === null) {
    return (
      <div className="duel-shell">
        <div className="result-panel">
          <p className="brand">Spell Duel</p>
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

  // Closed rooms: victory/forfeit first, then who closed, then generic close.
  if (room.status === "closed") {
    if (iWon) {
      const forfeited = duel?.endReason === "forfeit";
      return (
        <div className="duel-shell">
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
        <header className="duel-header">
          <p className="brand">Spell Duel</p>
          <p className="tagline">Waiting for a challenger…</p>
        </header>
        <div className="lobby-panel">
          <p className="room-code-display">{room.code}</p>
          <p className="lobby-hint">Share this code or the link below.</p>
          <div className="lobby-actions">
            <button type="button" className="cast-btn" onClick={onCopyLink}>
              Copy link
            </button>
            <button type="button" className="ghost-btn" onClick={onBack}>
              Leave
            </button>
          </div>
          {copyNote ? (
            <p className="echo-hint" role="status">
              {copyNote}
            </p>
          ) : null}
        </div>
      </div>
    );
  }

  const hostName = room.host?.displayName ?? "Host";
  const foeName = room.challenger?.displayName ?? "Challenger";
  const iAmHost = me === room.host?.playerId;
  const myHp = iAmHost ? duel.player1Hp : duel.player2Hp;
  const foeHp = iAmHost ? duel.player2Hp : duel.player1Hp;
  const myTurn = me !== null && duel.turnPlayerId === me;

  if (finished) {
    return (
      <div className="duel-shell">
        <div className="result-panel">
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

  return (
    <div className={`duel-shell ${casting ? "is-casting" : ""}`}>
      <header className="duel-header">
        <p className="brand">Spell Duel</p>
        <p className="tagline">
          Room {room.code} · {myTurn ? "Your turn" : `${turnName}'s turn`}
        </p>
        <div className="lobby-actions header-actions">
          <button type="button" className="ghost-btn" onClick={onCopyLink}>
            Copy link
          </button>
          <button type="button" className="ghost-btn" onClick={onBack}>
            Leave
          </button>
        </div>
        {copyNote ? (
          <p className="echo-hint" role="status">
            {copyNote}
          </p>
        ) : null}
      </header>

      <div className="arena">
        <HpBar label={iAmHost ? hostName : foeName} hp={myHp} side="you" />
        <div className="vs">vs</div>
        <HpBar
          label={iAmHost ? foeName : hostName}
          hp={foeHp}
          side="dummy"
        />

        {floats.map((f) => (
          <span
            key={f.id}
            className={`dmg-float dmg-float-${f.side}`}
            aria-hidden
          >
            −{f.value}
          </span>
        ))}
      </div>

      {room.lastCast ? (
        <p className="last-cast" role="status">
          {room.lastCast.casterName} cast “{room.lastCast.text}” for{" "}
          {room.lastCast.damage}
          {room.lastCast.repeated ? " · Echo! weaker" : ""}
        </p>
      ) : (
        <p className="last-cast muted">No spells cast yet.</p>
      )}

      <form className="cast-form" onSubmit={onCast}>
        <label className="sr-only" htmlFor="room-spell-input">
          Spell text
        </label>
        <input
          id="room-spell-input"
          className="spell-input"
          type="text"
          autoComplete="off"
          maxLength={200}
          placeholder={myTurn ? "fire ice bolt…" : "Waiting for opponent…"}
          value={spell}
          disabled={busy || !myTurn}
          onChange={(e) => setSpell(e.target.value)}
        />
        <button
          type="submit"
          className="cast-btn"
          disabled={busy || !myTurn || !spell.trim()}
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
