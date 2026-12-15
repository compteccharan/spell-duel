import { useEffect, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../convex/_generated/api";
import { getGuestId } from "./lib/guest";
import { CAST_FIZZLE, errorMessage, type FloatNum } from "./lib/ui";
import {
  impactFxForElement,
  resolveCastElement,
  type ImpactKind,
  type SpellElementId,
} from "./lib/elements";
import HpBar from "./components/HpBar";
import TurnTimer from "./components/TurnTimer";
import StatsPanel from "./components/StatsPanel";
import ArenaScene from "./components/ArenaScene";
import RuneCircle from "./components/RuneCircle";
import ImpactFx from "./components/ImpactFx";
import AnnouncerReveal from "./components/AnnouncerReveal";
import AuthBar from "./components/AuthBar";
import MuteToggle from "./components/MuteToggle";
import {
  ElementSigil,
  type SpellTier,
  type SpriteState,
} from "./assets-slots";
import {
  playCast,
  playDefeat,
  playFizzle,
  playUiClick,
  playVictory,
  startAmbient,
  stopAmbient,
} from "./audio/sfx";
import {
  CAST_SEQ,
  isEpicPlus,
  useCastSequence,
} from "./lib/useCastSequence";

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
  const [casting, setCasting] = useState(false);
  const [castError, setCastError] = useState<string | null>(null);
  const [copyNote, setCopyNote] = useState<string | null>(null);
  const [floats, setFloats] = useState<FloatNum[]>([]);
  const [lastSeenCastAt, setLastSeenCastAt] = useState<number | null>(null);
  const [fxElement, setFxElement] = useState<SpellElementId | null>(null);
  const [shake, setShake] = useState(false);
  const [flash, setFlash] = useState(false);
  const [youState, setYouState] = useState<SpriteState>("idle");
  const [foeState, setFoeState] = useState<SpriteState>("idle");
  const [impactKind, setImpactKind] = useState<ImpactKind | null>(null);
  const [impactKey, setImpactKey] = useState(0);
  const [revealKey, setRevealKey] = useState(0);
  const castBaselineReady = useRef(false);
  const resultSoundRef = useRef(false);
  const ambientOn = useRef(false);
  const lastDuelIdRef = useRef<string | null>(null);
  const { schedule, bumpEpoch, runCastSequence } = useCastSequence();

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

  // Ambient while in an open room arena (waiting or fighting).
  // Key on a boolean so Convex snapshot updates do not restart ambient.
  const roomOpen = Boolean(room && room.status !== "closed");
  useEffect(() => {
    if (!roomOpen) {
      if (ambientOn.current) {
        stopAmbient();
        ambientOn.current = false;
      }
      return;
    }
    if (!ambientOn.current) {
      startAmbient();
      ambientOn.current = true;
    }
    return () => {
      if (ambientOn.current) {
        stopAmbient();
        ambientOn.current = false;
      }
    };
  }, [roomOpen]);

  // Rematch / new duel: reset presentation on every client when duel id changes
  // (clicking rematch alone only resets the initiator; observers must too).
  const duelId = room?.duel?.duelId ?? null;
  useEffect(() => {
    if (!duelId) return;
    if (lastDuelIdRef.current === null) {
      lastDuelIdRef.current = duelId;
      return;
    }
    if (lastDuelIdRef.current !== duelId) {
      lastDuelIdRef.current = duelId;
      bumpEpoch();
      castBaselineReady.current = false;
      resultSoundRef.current = false;
      setLastSeenCastAt(null);
      setFloats([]);
      setYouState("idle");
      setFoeState("idle");
      setCasting(false);
      setFxElement(null);
      setImpactKind(null);
      setShake(false);
      setFlash(false);
    }
  }, [duelId, bumpEpoch]);

  // Damage floats + FX: baseline from first snapshot so reload does not replay old casts.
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
    setRevealKey((k) => k + 1);

    const myId = room.yourPlayerId;
    if (!myId) return;

    if (cast.status === "fizzled") {
      playFizzle();
      return;
    }

    const iAmCaster = cast.casterPlayerId === myId;
    const side: "you" | "dummy" = iAmCaster ? "dummy" : "you";
    const id = Date.now() + Math.random();
    setFloats((prev) => [...prev, { id, value: cast.damage, side }]);

    const el = resolveCastElement(cast.elements, cast.text);
    const tier = (cast.tier as SpellTier | null) ?? "common";
    setFxElement(el);
    setCasting(true);

    if (iAmCaster) setYouState("cast");
    else setFoeState("cast");

    // Own cast already played playCast on submit; opponent casts need it here.
    if (!iAmCaster) playCast(el);

    const fx = impactFxForElement(el, tier);
    const epoch = runCastSequence({
      tier,
      damage: cast.damage,
      onEpicPulse: () => {
        setShake(true);
        setFlash(true);
      },
      onEpicPulseEnd: () => {
        setShake(false);
        setFlash(false);
      },
      onImpact: () => {
        if (iAmCaster) setFoeState("hit");
        else setYouState("hit");
        setImpactKind(fx);
        setImpactKey((k) => k + 1);
      },
      onCleanup: () => {
        setCasting(false);
        setFxElement(null);
      },
    });

    schedule(
      CAST_SEQ.cleanupMs,
      () => setFloats((prev) => prev.filter((f) => f.id !== id)),
      epoch,
    );
  }, [room, lastSeenCastAt, runCastSequence, schedule]);

  // Victory / defeat once when duel finishes (not on page load of a finished room).
  useEffect(() => {
    if (!room?.duel || room.duel.status !== "finished") return;
    if (!castBaselineReady.current) return;
    if (resultSoundRef.current) return;
    const me = room.yourPlayerId;
    if (!me) return;
    resultSoundRef.current = true;
    if (room.duel.winnerId === me) playVictory();
    else playDefeat();
    if (room.duel.winnerId === me) setFoeState("ko");
    else setYouState("ko");
  }, [room]);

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
    bumpEpoch();
    setBusy(true);
    setCastError(null);
    setSpell("");
    castBaselineReady.current = false;
    setLastSeenCastAt(null);
    setFloats([]);
    resultSoundRef.current = false;
    setYouState("idle");
    setFoeState("idle");
    setCasting(false);
    setFxElement(null);
    setImpactKind(null);
    setShake(false);
    setFlash(false);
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
        <header className="duel-header">
          <p className="brand">Spell Duel</p>
          <p className="tagline">Entering room {code}…</p>
          <AuthBar onProfile={onProfile} pendingRoomCode={code} />
        </header>
      </div>
    );
  }

  if (room === null) {
    return (
      <div className="duel-shell">
        <MuteToggle />
        <header className="duel-header">
          <p className="brand">Spell Duel</p>
          <p className="tagline">Room not found</p>
          <AuthBar onProfile={onProfile} pendingRoomCode={code} />
        </header>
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
        <header className="duel-header">
          <p className="brand">Spell Duel</p>
          <p className="tagline">Waiting for a challenger…</p>
          <AuthBar onProfile={onProfile} pendingRoomCode={code} />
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
  const pending = Boolean(duel.pendingCastId);
  const myTurn = me !== null && duel.turnPlayerId === me && !pending;
  const inputLocked = busy || !myTurn || pending;

  if (finished) {
    return (
      <div className="duel-shell">
        <MuteToggle />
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
  const turnLabel = pending
    ? "Judging spell..."
    : myTurn
      ? "Your turn"
      : "Opponent's turn";

  const myStats = iAmHost ? room.stats?.player1 : room.stats?.player2;
  const foeStats = iAmHost ? room.stats?.player2 : room.stats?.player1;
  const castElement = room.lastCast
    ? resolveCastElement(room.lastCast.elements, room.lastCast.text)
    : null;
  const shellClass = [
    "duel-shell",
    "has-arena",
    casting ? "is-casting" : "",
    fxElement ? `cast-fx-${fxElement}` : "",
    shake ? "is-shaking" : "",
    room.lastCast?.tier ? `tier-glow-${room.lastCast.tier}` : "",
  ]
    .filter(Boolean)
    .join(" ");

  const lastTier = room.lastCast?.tier as SpellTier | undefined;
  const youRune =
    lastTier && isEpicPlus(lastTier) && room.lastCast?.casterPlayerId === me
      ? "gold"
      : "violet";
  const foeRune =
    lastTier && isEpicPlus(lastTier) && room.lastCast?.casterPlayerId !== me
      ? "gold"
      : "ember";

  return (
    <div className={shellClass}>
      <MuteToggle />
      <div className="cast-particles" aria-hidden />
      <header className="duel-header">
        <p className="brand">Spell Duel</p>
        <p className="tagline" data-testid="turn-label">
          Room {room.code} · {turnLabel}
          {!pending && !myTurn ? ` (${turnName})` : ""}
        </p>
        <TurnTimer
          deadline={duel.turnDeadline ?? null}
          paused={pending}
          turnMs={room.turnMs}
        />
        <AuthBar
          onProfile={onProfile}
          pendingRoomCode={code}
        />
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

      <div className="arena-layout">
        <div className="arena-row">
        {myStats ? (
          <StatsPanel
            label={iAmHost ? hostName : foeName}
            stats={myStats}
            side="me"
          />
        ) : null}

        <ArenaScene flash={flash} shake={shake}>
          <RuneCircle
            variant={youRune}
            charging={casting && room.lastCast?.casterPlayerId === me}
            className="arena-rune arena-rune--you"
          />
          <RuneCircle
            variant={foeRune}
            charging={casting && room.lastCast?.casterPlayerId !== me}
            className="arena-rune arena-rune--foe"
          />
          <div className="arena arena-on-scene">
            <HpBar
              label={iAmHost ? hostName : foeName}
              hp={myHp}
              side="you"
              testId="hp-me"
              maxHp={room.startHp}
              spriteKind="player"
              spriteState={youState}
              onCastEnd={() => setYouState("idle")}
              onHitEnd={() => setYouState(myHp <= 0 ? "ko" : "idle")}
            />
            <div className="vs">vs</div>
            <HpBar
              label={iAmHost ? foeName : hostName}
              hp={foeHp}
              side="dummy"
              testId="hp-opponent"
              maxHp={room.startHp}
              spriteKind="rival"
              spriteState={foeState}
              onCastEnd={() => setFoeState("idle")}
              onHitEnd={() => setFoeState(foeHp <= 0 ? "ko" : "idle")}
            />
            <ImpactFx
              kind={impactKind}
              playKey={impactKey}
              className={
                room.lastCast?.casterPlayerId === me
                  ? "arena-impact arena-impact--foe"
                  : "arena-impact arena-impact--you"
              }
            />
            {floats.map((f) => (
              <span
                key={f.id}
                className={`dmg-float dmg-float-${f.side} sd-dmg`}
                aria-hidden
              >
                −{f.value}
              </span>
            ))}
          </div>
        </ArenaScene>

        {foeStats ? (
          <StatsPanel
            label={iAmHost ? foeName : hostName}
            stats={foeStats}
            side="opponent"
          />
        ) : null}
        </div>
      </div>

      {room.lastCast ? (
        <div className="last-cast-block" data-testid="last-cast">
          <p className="last-cast last-cast--compact" role="status">
            {room.lastCast.tier ? (
              <span
                className={`sd-gem sd-gem--${room.lastCast.tier}`}
                aria-label={room.lastCast.tier}
                title={room.lastCast.tier}
              />
            ) : null}
            {castElement ? (
              <ElementSigil
                element={castElement}
                medal
                className="inline-sigil"
              />
            ) : null}
            {room.lastCast.status === "fizzled"
              ? room.lastCast.narration
              : `${room.lastCast.casterName} cast “${room.lastCast.text}” for ${room.lastCast.damage}${
                  room.lastCast.repeated ? " · Echo! weaker" : ""
                }`}
          </p>
          {room.lastCast.status !== "fizzled" ? (
            <AnnouncerReveal
              tier={room.lastCast.tier as SpellTier | null}
              narration={room.lastCast.narration}
              element={castElement}
              revealKey={revealKey}
            />
          ) : null}
        </div>
      ) : (
        <p className="last-cast muted" data-testid="last-cast">
          No spells cast yet.
        </p>
      )}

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
