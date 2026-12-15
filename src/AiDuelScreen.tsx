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
import CompactPlayHeader from "./components/CompactPlayHeader";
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

export default function AiDuelScreen({
  code,
  displayName: _displayName,
  onLeave,
  onProfile,
}: Props) {
  const [guestId] = useState(() => getGuestId());
  const room = useQuery(api.rooms.getRoom, { code, guestId });
  const castInRoom = useMutation(api.rooms.castInRoom);
  const rematch = useMutation(api.aiDuel.rematchAiDuel);
  const leaveAi = useMutation(api.aiDuel.leaveAiDuel);

  const [spell, setSpell] = useState("");
  const [busy, setBusy] = useState(false);
  const [casting, setCasting] = useState(false);
  const [castError, setCastError] = useState<string | null>(null);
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
  }, []);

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

  useEffect(() => {
    if (!room?.duel || room.duel.status !== "finished") return;
    if (resultSoundRef.current) return;
    resultSoundRef.current = true;
    const me = room.yourPlayerId;
    if (me && room.duel.winnerId === me) playVictory();
    else playDefeat();
  }, [room]);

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
    setBusy(true);
    setCastError(null);
    try {
      await rematch({ roomCode: code, guestId });
    } catch (err) {
      setCastError(errorMessage(err, "Could not rematch."));
    } finally {
      setBusy(false);
    }
  }

  async function onBack() {
    playUiClick();
    try {
      await leaveAi({ roomCode: code, guestId });
    } catch {
      // still leave UI
    }
    onLeave();
  }

  if (room === undefined) {
    return (
      <div className="duel-shell">
        <MuteToggle />
        <CompactPlayHeader subtitle="Loading AI duel…" onProfile={onProfile} />
      </div>
    );
  }

  if (room === null) {
    return (
      <div className="duel-shell">
        <MuteToggle />
        <div className="result-panel" data-testid="result-banner">
          <p className="brand">Spell Duel</p>
          <h1 className="result-title">Duel not found</h1>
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
  const aiName = room.challenger?.displayName ?? "AI Rival";
  const difficulty = duel?.aiDifficulty ?? "adept";
  const thinking = Boolean(duel?.aiThinking);

  if (finished || room.status === "closed") {
    return (
      <div className="duel-shell">
        <MuteToggle />
        <div className="result-panel" data-testid="result-banner">
          <p className="brand">Spell Duel</p>
          <h1 className="result-title">{iWon ? "Victory" : "Defeat"}</h1>
          <p className="result-sub">
            {iWon
              ? `${aiName} falls. Rematch when ready.`
              : `${aiName} lands the last blow.`}
          </p>
          <div className="lobby-actions">
            <button
              type="button"
              className="cast-btn"
              data-testid="rematch-button"
              disabled={busy || room.status === "closed"}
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

  if (!duel) {
    return (
      <div className="duel-shell">
        <MuteToggle />
        <CompactPlayHeader
          subtitle="Preparing rival…"
          onProfile={onProfile}
          actions={
            <button type="button" className="ghost-btn" onClick={onBack}>
              Leave
            </button>
          }
        />
      </div>
    );
  }

  const hostName = room.host?.displayName ?? "You";
  const myHp = duel.player1Hp;
  const foeHp = duel.player2Hp;
  const pending = Boolean(duel.pendingCastId);
  const myTurn = me !== null && duel.turnPlayerId === me && !pending && !thinking;
  const inputLocked = busy || !myTurn || pending || thinking;

  const turnLabel = thinking
    ? `${aiName} is thinking...`
    : pending
      ? "Judging spell..."
      : myTurn
        ? "Your turn"
        : "Rival's turn";

  const myStats = room.stats?.player1;
  const foeStats = room.stats?.player2;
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
      <CompactPlayHeader
        subtitle={
          <>
            <span data-testid="ai-name">{aiName}</span>
            {" · "}
            {difficulty} · {turnLabel}
          </>
        }
        onProfile={onProfile}
        actions={
          <button type="button" className="ghost-btn" onClick={onBack}>
            Leave
          </button>
        }
        below={
          <>
            <TurnTimer
              deadline={myTurn ? (duel.turnDeadline ?? null) : null}
              paused={pending || thinking}
              turnMs={room.turnMs}
            />
            {thinking ? (
              <p className="ai-thinking" data-testid="ai-thinking" role="status">
                {aiName} is thinking...
              </p>
            ) : null}
            {duel.aiTaunt ? (
              <p className="ai-taunt" data-testid="ai-taunt" role="status">
                {duel.aiTaunt}
              </p>
            ) : null}
          </>
        }
      />

      <div className="arena-layout">
        <div className="arena-row">
          {myStats ? (
            <StatsPanel label={hostName} stats={myStats} side="me" />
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
                label={hostName}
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
                label={aiName}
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
            <StatsPanel label={aiName} stats={foeStats} side="opponent" />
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
        <label className="sr-only" htmlFor="ai-spell-input">
          Spell text
        </label>
        <input
          id="ai-spell-input"
          data-testid="spell-input"
          className="spell-input"
          type="text"
          autoComplete="off"
          maxLength={200}
          placeholder={
            thinking
              ? `${aiName} is thinking...`
              : pending
                ? "Judging spell..."
                : myTurn
                  ? "fire ice bolt…"
                  : "Rival's turn"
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
