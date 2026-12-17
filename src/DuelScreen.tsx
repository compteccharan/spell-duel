import { useEffect, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { getGuestId, newMatchId, playerKey } from "./lib/guest";
import { CAST_FIZZLE, type FloatNum } from "./lib/ui";
import { classifyClientError } from "./lib/friendlyError";
import { isBetterCast } from "./lib/castRank";
import {
  impactFxForElement,
  resolveCastElement,
  type ImpactKind,
  type SpellElementId,
} from "./lib/elements";
import HpBar, { START_HP } from "./components/HpBar";
import ArenaScene from "./components/ArenaScene";
import RuneCircle from "./components/RuneCircle";
import ImpactFx from "./components/ImpactFx";
import AnnouncerReveal from "./components/AnnouncerReveal";
import CompactPlayHeader from "./components/CompactPlayHeader";
import MuteToggle from "./components/MuteToggle";
import CastButton from "./components/CastButton";
import ErrorBanner from "./components/ErrorBanner";
import MatchResult from "./components/MatchResult";
import {
  ElementSigil,
  type SpellTier,
  type SpriteState,
} from "./assets-slots";
import {
  playCast,
  playDefeat,
  playFizzle,
  playImpact,
  playUiClick,
  playVictory,
} from "./audio/sfx";
import { CAST_SEQ, useCastSequence } from "./lib/useCastSequence";

type Phase = "fighting" | "won" | "lost";

type Props = {
  onBack?: () => void;
  displayName?: string;
  onProfile?: () => void;
  onLeaderboard?: () => void;
};

type LastPracticeCast = {
  text: string;
  damage: number;
  tier: SpellTier | null;
  narration: string | null;
  repeated: boolean;
  elements: string[];
};

export default function DuelScreen({
  onBack,
  displayName = "Wizard",
  onProfile,
  onLeaderboard,
}: Props) {
  const castSpell = useMutation(api.spells.castSpell);
  const [guestId] = useState(() => getGuestId());
  const [matchId, setMatchId] = useState(() => newMatchId());
  const [youHp, setYouHp] = useState(START_HP);
  const [dummyHp, setDummyHp] = useState(START_HP);
  const [spell, setSpell] = useState("");
  const [phase, setPhase] = useState<Phase>("fighting");
  const [busy, setBusy] = useState(false);
  const [casting, setCasting] = useState(false);
  const [judging, setJudging] = useState(false);
  const [floats, setFloats] = useState<FloatNum[]>([]);
  const [echoHint, setEchoHint] = useState(false);
  const [castError, setCastError] = useState<string | null>(null);
  const [castBanner, setCastBanner] = useState<string | null>(null);
  const [lastCast, setLastCast] = useState<LastPracticeCast | null>(null);
  const [bestCast, setBestCast] = useState<LastPracticeCast | null>(null);
  const spellRef = useRef<HTMLInputElement>(null);
  const [fxElement, setFxElement] = useState<SpellElementId | null>(null);
  const [shake, setShake] = useState(false);
  const [flash, setFlash] = useState(false);
  const [youState, setYouState] = useState<SpriteState>("idle");
  const [dummyState, setDummyState] = useState<SpriteState>("idle");
  const [impactKind, setImpactKind] = useState<ImpactKind | null>(null);
  const [impactKey, setImpactKey] = useState(0);
  const [revealKey, setRevealKey] = useState(0);
  const [pendingSpellId, setPendingSpellId] = useState<Id<"spells"> | null>(
    null,
  );
  const appliedRef = useRef<Id<"spells"> | null>(null);
  const youHpRef = useRef(youHp);
  const dummyHpRef = useRef(dummyHp);
  const resultSoundRef = useRef(false);
  const { schedule, bumpEpoch, runCastSequence } = useCastSequence();
  youHpRef.current = youHp;
  dummyHpRef.current = dummyHp;

  const pendingSpell = useQuery(
    api.judgement.getSpell,
    pendingSpellId ? { spellId: pendingSpellId } : "skip",
  );

  useEffect(() => {
    if (phase === "fighting" || resultSoundRef.current) return;
    resultSoundRef.current = true;
    if (phase === "won") playVictory();
    else playDefeat();
  }, [phase]);

  function pushFloat(value: number, side: "you" | "dummy", epoch: number) {
    const id = Date.now() + Math.random();
    setFloats((prev) => [...prev, { id, value, side }]);
    schedule(
      CAST_SEQ.cleanupMs,
      () => setFloats((prev) => prev.filter((f) => f.id !== id)),
      epoch,
    );
  }

  function rematch() {
    playUiClick();
    bumpEpoch();
    setMatchId(newMatchId());
    setYouHp(START_HP);
    setDummyHp(START_HP);
    youHpRef.current = START_HP;
    dummyHpRef.current = START_HP;
    setSpell("");
    setPhase("fighting");
    setFloats([]);
    setCasting(false);
    setBusy(false);
    setJudging(false);
    setEchoHint(false);
    setCastError(null);
    setCastBanner(null);
    setLastCast(null);
    setBestCast(null);
    setPendingSpellId(null);
    appliedRef.current = null;
    resultSoundRef.current = false;
    setYouState("idle");
    setDummyState("idle");
    setImpactKind(null);
    setImpactKey(0);
  }

  useEffect(() => {
    if (!pendingSpellId || !pendingSpell) return;
    if (pendingSpell.status !== "applied") return;
    if (appliedRef.current === pendingSpellId) return;
    appliedRef.current = pendingSpellId;

    const judged = {
      text: pendingSpell.text,
      damage: pendingSpell.damage,
      tier: (pendingSpell.tier as SpellTier | null) ?? null,
      narration: pendingSpell.narration,
      repeated: pendingSpell.repeated,
      elements: pendingSpell.elements,
    };

    setJudging(false);
    // Keep busy/input locked until retaliation (or KO) completes.
    setPendingSpellId(null);
    setLastCast(judged);
    setBestCast((prev) =>
      !prev || isBetterCast(judged, prev) ? judged : prev,
    );
    setSpell("");
    setRevealKey((k) => k + 1);

    const el = resolveCastElement(judged.elements, judged.text);
    setFxElement(el);
    setCasting(true);
    setYouState("cast");

    const tier = judged.tier ?? "common";
    const fx = impactFxForElement(el, tier);

    // Cast SFX already played on submit; reveal + impact follow the announcer.
    const epoch = runCastSequence({
      tier,
      damage: judged.damage,
      onEpicPulse: () => {
        setShake(true);
        setFlash(true);
      },
      onEpicPulseEnd: () => {
        setShake(false);
        setFlash(false);
      },
      onImpact: () => {
        setDummyState("hit");
        setImpactKind(fx);
        setImpactKey((k) => k + 1);
      },
      onCleanup: () => {
        setCasting(false);
        setFxElement(null);
      },
    });

    const nextDummy = Math.max(0, dummyHpRef.current - judged.damage);
    pushFloat(judged.damage, "dummy", epoch);
    setDummyHp(nextDummy);
    dummyHpRef.current = nextDummy;

    if (nextDummy <= 0) {
      setDummyState("ko");
      setPhase("won");
      setBusy(false);
      return;
    }

    schedule(
      750,
      () => {
        const retaliate = 5 + Math.floor(Math.random() * 11);
        const nextYou = Math.max(0, youHpRef.current - retaliate);
        pushFloat(retaliate, "you", epoch);
        setYouState("hit");
        playImpact("common");
        setYouHp(nextYou);
        youHpRef.current = nextYou;
        if (nextYou <= 0) {
          setYouState("ko");
          setPhase("lost");
        }
        setBusy(false);
      },
      epoch,
    );
  }, [pendingSpell, pendingSpellId, runCastSequence, schedule]);

  async function onCast(e?: FormEvent) {
    e?.preventDefault();
    if (phase !== "fighting" || busy || pendingSpellId) return;
    const text = spell.trim();
    if (!text) return;

    setBusy(true);
    setJudging(true);
    setEchoHint(false);
    setCastError(null);
    setCastBanner(null);
    playCast(resolveCastElement(null, text));

    try {
      const { spellId, repeated } = await castSpell({
        text,
        player: playerKey(guestId, matchId),
        guestId,
        displayName,
      });
      setEchoHint(repeated);
      setPendingSpellId(spellId);
    } catch (error) {
      playFizzle();
      const friendly = classifyClientError(error, CAST_FIZZLE);
      if (friendly.banner) setCastBanner(friendly.message);
      else setCastError(friendly.message);
      setJudging(false);
      setBusy(false);
    }
  }

  useEffect(() => {
    if (phase === "fighting" && !busy && !judging && !pendingSpellId) {
      spellRef.current?.focus();
    }
  }, [phase, busy, judging, pendingSpellId]);

  if (phase !== "fighting") {
    return (
      <MatchResult
        title={phase === "won" ? "Victory" : "Defeat"}
        subtitle={
          phase === "won"
            ? "The Dummy falls. Your spellcraft holds."
            : "The Dummy lands the last blow."
        }
        myLabel={displayName}
        foeLabel="Dummy"
        myHp={youHp}
        foeHp={dummyHp}
        bestCast={bestCast}
        onRematch={rematch}
        onLeave={
          onBack
            ? () => {
                playUiClick();
                onBack();
              }
            : undefined
        }
        leaveLabel="Lobby"
        onProfile={onProfile}
        onLeaderboard={onLeaderboard}
      />
    );
  }

  const shellClass = [
    "duel-shell",
    "has-arena",
    casting ? "is-casting" : "",
    fxElement ? `cast-fx-${fxElement}` : "",
    shake ? "is-shaking" : "",
    lastCast?.tier ? `tier-glow-${lastCast.tier}` : "",
  ]
    .filter(Boolean)
    .join(" ");

  const inputLocked = busy || judging || pendingSpellId != null;
  const runeVariant =
    lastCast?.tier &&
    (lastCast.tier === "epic" ||
      lastCast.tier === "legendary" ||
      lastCast.tier === "mythic")
      ? "gold"
      : "violet";
  const castElement = lastCast
    ? resolveCastElement(lastCast.elements, lastCast.text)
    : null;

  return (
    <div className={shellClass}>
      <MuteToggle />
      <div className="cast-particles" aria-hidden />
      <CompactPlayHeader
        subtitle={
          <>
            Practice ·{" "}
            {judging || pendingSpellId
              ? "Judging spell..."
              : "Type a spell. Cast. Survive."}
          </>
        }
        onProfile={onProfile}
        actions={
          onBack ? (
            <button
              type="button"
              className="ghost-btn"
              onClick={() => {
                playUiClick();
                onBack();
              }}
            >
              Lobby
            </button>
          ) : null
        }
      />

      <ArenaScene flash={flash} shake={shake}>
        <RuneCircle
          variant={runeVariant}
          charging={casting || judging}
          className="arena-rune arena-rune--you"
        />
        <RuneCircle
          variant="ember"
          charging={false}
          className="arena-rune arena-rune--foe"
        />
        <div className="arena arena-on-scene">
          <HpBar
            label="You"
            hp={youHp}
            side="you"
            testId="hp-me"
            spriteKind="player"
            spriteState={youState}
            onCastEnd={() => setYouState("idle")}
            onHitEnd={() =>
              setYouState(youHpRef.current <= 0 ? "ko" : "idle")
            }
          />
          <div className="vs">vs</div>
          <HpBar
            label="Dummy"
            hp={dummyHp}
            side="dummy"
            testId="hp-opponent"
            spriteKind="dummy"
            spriteState={dummyState}
            onHitEnd={() =>
              setDummyState(dummyHpRef.current <= 0 ? "ko" : "idle")
            }
          />
          <ImpactFx
            kind={impactKind}
            playKey={impactKey}
            className="arena-impact arena-impact--foe"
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

      {lastCast ? (
        <div className="last-cast-block" data-testid="last-cast">
          <p className="last-cast last-cast--compact" role="status">
            {lastCast.tier ? (
              <span
                className={`sd-gem sd-gem--${lastCast.tier}`}
                aria-label={lastCast.tier}
                title={lastCast.tier}
              />
            ) : null}
            {castElement ? (
              <ElementSigil element={castElement} medal className="inline-sigil" />
            ) : null}
            You cast “{lastCast.text}” for {lastCast.damage}
            {lastCast.repeated ? " · Echo! weaker" : ""}
          </p>
          <AnnouncerReveal
            tier={lastCast.tier}
            narration={lastCast.narration}
            element={castElement}
            revealKey={revealKey}
          />
        </div>
      ) : null}

      <div className="cast-dock">
        <form className="cast-form" onSubmit={onCast}>
          <label className="sr-only" htmlFor="spell-input">
            Spell text
          </label>
          <input
            ref={spellRef}
            id="spell-input"
            data-testid="spell-input"
            className="spell-input"
            type="text"
            autoComplete="off"
            enterKeyHint="go"
            maxLength={200}
            placeholder={
              judging || pendingSpellId
                ? "Judging spell..."
                : "fire ice bolt…"
            }
            value={spell}
            disabled={inputLocked}
            onChange={(e) => setSpell(e.target.value)}
          />
          <CastButton
            judging={judging || pendingSpellId != null}
            disabled={inputLocked || !spell.trim()}
          />
        </form>
        {echoHint ? (
          <p className="echo-hint" role="status">
            Echo! weaker
          </p>
        ) : null}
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
