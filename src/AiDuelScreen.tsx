import { useEffect, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../convex/_generated/api";
import { getGuestId } from "./lib/guest";
import { CAST_FIZZLE } from "./lib/ui";
import { classifyClientError } from "./lib/friendlyError";
import { resolveCastElement } from "./lib/elements";
import TurnTimer from "./components/TurnTimer";
import CompactPlayHeader from "./components/CompactPlayHeader";
import MuteToggle from "./components/MuteToggle";
import DuelArenaBlock from "./components/DuelArenaBlock";
import CastButton from "./components/CastButton";
import ErrorBanner from "./components/ErrorBanner";
import MatchResult from "./components/MatchResult";
import Summoning from "./components/Summoning";
import { playCast, playFizzle, playUiClick } from "./audio/sfx";
import { useDuelPresentation } from "./lib/useDuelPresentation";

type Props = {
  code: string;
  onLeave: () => void;
  onProfile?: () => void;
  onLeaderboard?: () => void;
};

export default function AiDuelScreen({
  code,
  onLeave,
  onProfile,
  onLeaderboard,
}: Props) {
  const [guestId] = useState(() => getGuestId());
  const room = useQuery(api.rooms.getRoom, { code, guestId });
  const castInRoom = useMutation(api.rooms.castInRoom);
  const rematch = useMutation(api.aiDuel.rematchAiDuel);
  const leaveAi = useMutation(api.aiDuel.leaveAiDuel);

  const [spell, setSpell] = useState("");
  const [busy, setBusy] = useState(false);
  const [castError, setCastError] = useState<string | null>(null);
  const [castBanner, setCastBanner] = useState<string | null>(null);
  const spellRef = useRef<HTMLInputElement>(null);

  const presentation = useDuelPresentation(room ?? undefined);

  async function onCast(e?: FormEvent) {
    e?.preventDefault();
    if (busy || !spell.trim()) return;
    setBusy(true);
    setCastError(null);
    setCastBanner(null);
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
      const friendly = classifyClientError(err, CAST_FIZZLE);
      if (friendly.banner) setCastBanner(friendly.message);
      else setCastError(friendly.message);
    } finally {
      setBusy(false);
    }
  }

  async function onRematch() {
    playUiClick();
    setBusy(true);
    setCastError(null);
    setCastBanner(null);
    try {
      await rematch({ roomCode: code, guestId });
    } catch (err) {
      const friendly = classifyClientError(err, "Could not rematch.");
      if (friendly.banner) setCastBanner(friendly.message);
      else setCastError(friendly.message);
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

  const focusTurn = Boolean(
    room &&
      room.yourPlayerId &&
      room.duel &&
      room.duel.status === "active" &&
      room.duel.turnPlayerId === room.yourPlayerId &&
      !room.duel.pendingCastId &&
      !room.duel.aiThinking &&
      !busy,
  );
  useEffect(() => {
    if (focusTurn) spellRef.current?.focus();
  }, [focusTurn]);

  if (room === undefined) {
    return (
      <div className="duel-shell">
        <MuteToggle />
        <CompactPlayHeader
          subtitle="Loading AI duel…"
          onProfile={onProfile}
          pendingRoomCode={code}
          pendingMode="ai"
        />
        <Summoning label="Summoning your rival..." />
      </div>
    );
  }

  if (room === null) {
    return (
      <div className="duel-shell">
        <MuteToggle />
        <ErrorBanner
          message="That AI duel could not be found."
          onBack={onLeave}
        />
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

  if ((finished || room.status === "closed") && duel) {
    return (
      <MatchResult
        title={iWon ? "Victory" : "Defeat"}
        subtitle={
          iWon
            ? `${aiName} falls. Rematch when ready.`
            : `${aiName} lands the last blow.`
        }
        myLabel={room.host?.displayName ?? "You"}
        foeLabel={aiName}
        myHp={duel.player1Hp}
        foeHp={duel.player2Hp}
        bestCast={room.bestCast}
        onRematch={onRematch}
        rematchDisabled={busy || room.status === "closed"}
        onLeave={onBack}
        onProfile={onProfile}
        onLeaderboard={onLeaderboard}
        error={castBanner ?? castError}
      />
    );
  }

  if (finished || room.status === "closed") {
    return (
      <div className="duel-shell">
        <MuteToggle />
        <ErrorBanner message="This duel is closed." onBack={onLeave} />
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
          pendingRoomCode={code}
          pendingMode="ai"
          actions={
            <button type="button" className="ghost-btn" onClick={onBack}>
              Leave
            </button>
          }
        />
        <Summoning label="Summoning your rival..." />
      </div>
    );
  }

  const hostName = room.host?.displayName ?? "You";
  const myHp = duel.player1Hp;
  const foeHp = duel.player2Hp;
  const pending = Boolean(duel.pendingCastId);
  const myTurn =
    me !== null && duel.turnPlayerId === me && !pending && !thinking;
  const inputLocked = busy || !myTurn || pending || thinking;

  const turnLabel = thinking
    ? `${aiName} is thinking...`
    : pending
      ? "Judging spell..."
      : myTurn
        ? "Your turn"
        : "Rival's turn";

  return (
    <div className={presentation.shellClass}>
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
        pendingRoomCode={code}
        pendingMode="ai"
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

      <DuelArenaBlock
        myLabel={hostName}
        foeLabel={aiName}
        myHp={myHp}
        foeHp={foeHp}
        maxHp={room.startHp}
        myStats={room.stats?.player1}
        foeStats={room.stats?.player2}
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

      <div className="cast-dock">
        <form className="cast-form" onSubmit={onCast}>
          <label className="sr-only" htmlFor="ai-spell-input">
            Spell text
          </label>
          <input
            ref={spellRef}
            id="ai-spell-input"
            data-testid="spell-input"
            className="spell-input"
            type="text"
            autoComplete="off"
            enterKeyHint="go"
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
          <CastButton
            judging={pending || busy}
            disabled={inputLocked || !spell.trim()}
          />
        </form>
        {castBanner ? (
          <ErrorBanner message={castBanner} onRetry={() => void onCast()} />
        ) : null}
        {castError ? (
          <p className="cast-error" role="alert">
            {castError}
          </p>
        ) : null}
      </div>
    </div>
  );
}
