import { useEffect, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { getGuestId, newMatchId, playerKey } from "./lib/guest";
import { CAST_FIZZLE, errorMessage, type FloatNum } from "./lib/ui";
import HpBar, { START_HP } from "./components/HpBar";
import {
  ElementSigil,
  TierFrame,
  playSound,
  type SpellElement,
  type SpellTier,
} from "./assets-slots";

type Phase = "fighting" | "won" | "lost";

type Props = {
  onBack?: () => void;
  displayName?: string;
};

type LastPracticeCast = {
  text: string;
  damage: number;
  tier: SpellTier | null;
  narration: string | null;
  repeated: boolean;
  elements: string[];
};

export default function DuelScreen({ onBack, displayName = "Wizard" }: Props) {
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
  const [lastCast, setLastCast] = useState<LastPracticeCast | null>(null);
  const [fxElement, setFxElement] = useState<string | null>(null);
  const [shake, setShake] = useState(false);
  const [pendingSpellId, setPendingSpellId] = useState<Id<"spells"> | null>(
    null,
  );
  const appliedRef = useRef<Id<"spells"> | null>(null);
  const youHpRef = useRef(youHp);
  const dummyHpRef = useRef(dummyHp);
  youHpRef.current = youHp;
  dummyHpRef.current = dummyHp;

  const pendingSpell = useQuery(
    api.judgement.getSpell,
    pendingSpellId ? { spellId: pendingSpellId } : "skip",
  );

  function pushFloat(value: number, side: "you" | "dummy") {
    const id = Date.now() + Math.random();
    setFloats((prev) => [...prev, { id, value, side }]);
    window.setTimeout(() => {
      setFloats((prev) => prev.filter((f) => f.id !== id));
    }, 900);
  }

  function rematch() {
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
    setLastCast(null);
    setPendingSpellId(null);
    appliedRef.current = null;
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
    setBusy(false);
    setPendingSpellId(null);
    setLastCast(judged);
    setSpell("");

    const el = judged.elements[0] ?? null;
    setFxElement(el);
    setCasting(true);
    const big =
      judged.tier === "epic" ||
      judged.tier === "legendary" ||
      judged.tier === "mythic";
    playSound(big ? "epic" : "cast");
    if (big) {
      setShake(true);
      window.setTimeout(() => setShake(false), 500);
    }
    window.setTimeout(() => {
      setCasting(false);
      setFxElement(null);
    }, 700);

    // Pure outcome compute outside setters (StrictMode double-invokes updaters).
    const nextDummy = Math.max(0, dummyHpRef.current - judged.damage);
    pushFloat(judged.damage, "dummy");
    setDummyHp(nextDummy);
    dummyHpRef.current = nextDummy;

    if (nextDummy <= 0) {
      setPhase("won");
      playSound("ko");
      return;
    }

    const retaliate = 5 + Math.floor(Math.random() * 11);
    const nextYou = Math.max(0, youHpRef.current - retaliate);
    pushFloat(retaliate, "you");
    playSound("hit");
    setYouHp(nextYou);
    youHpRef.current = nextYou;
    if (nextYou <= 0) setPhase("lost");
  }, [pendingSpell, pendingSpellId]);

  async function onCast(e?: FormEvent) {
    e?.preventDefault();
    if (phase !== "fighting" || busy || pendingSpellId) return;
    const text = spell.trim();
    if (!text) return;

    setBusy(true);
    setJudging(true);
    setEchoHint(false);
    setCastError(null);

    try {
      const { spellId, repeated } = await castSpell({
        text,
        player: playerKey(guestId, matchId),
        guestId,
        displayName,
      });
      setEchoHint(repeated);
      setPendingSpellId(spellId);
      // Keep busy/judging until getSpell reports applied — never release early.
    } catch (error) {
      setCastError(errorMessage(error, CAST_FIZZLE));
      setJudging(false);
      setBusy(false);
    }
  }

  if (phase !== "fighting") {
    return (
      <div className="duel-shell">
        <div className="result-panel">
          <p className="brand">Spell Duel</p>
          <h1 className="result-title">{phase === "won" ? "Victory" : "Defeat"}</h1>
          <p className="result-sub">
            {phase === "won"
              ? "The Dummy falls. Your spellcraft holds."
              : "The Dummy lands the last blow."}
          </p>
          <div className="lobby-actions">
            <button type="button" className="cast-btn" onClick={rematch}>
              Rematch
            </button>
            {onBack ? (
              <button type="button" className="ghost-btn" onClick={onBack}>
                Lobby
              </button>
            ) : null}
          </div>
        </div>
      </div>
    );
  }

  const shellClass = [
    "duel-shell",
    casting ? "is-casting" : "",
    fxElement ? `cast-fx-${fxElement}` : "",
    shake ? "is-shaking" : "",
    lastCast?.tier ? `tier-glow-${lastCast.tier}` : "",
  ]
    .filter(Boolean)
    .join(" ");

  const inputLocked = busy || judging || pendingSpellId != null;

  return (
    <div className={shellClass}>
      <div className="cast-particles" aria-hidden />
      <header className="duel-header">
        <p className="brand">Spell Duel</p>
        <p className="tagline" data-testid="turn-label">
          Practice ·{" "}
          {judging || pendingSpellId
            ? "Judging spell..."
            : "Type a spell. Cast. Survive."}
        </p>
        {onBack ? (
          <button type="button" className="ghost-btn header-back" onClick={onBack}>
            Lobby
          </button>
        ) : null}
      </header>

      <div className="arena">
        <HpBar label="You" hp={youHp} side="you" testId="hp-me" />
        <div className="vs">vs</div>
        <HpBar label="Dummy" hp={dummyHp} side="dummy" testId="hp-opponent" />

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

      {lastCast ? (
        <div className="last-cast-block" data-testid="last-cast">
          <div className="last-cast-meta">
            {lastCast.tier ? (
              <TierFrame tier={lastCast.tier} />
            ) : null}
            {(lastCast.elements as SpellElement[]).map((el) => (
              <ElementSigil key={el} element={el} />
            ))}
          </div>
          <p className="last-cast" role="status">
            You cast “{lastCast.text}” for {lastCast.damage}
            {lastCast.repeated ? " · Echo! weaker" : ""}
          </p>
          {lastCast.narration ? (
            <p className="cast-narration" data-testid="narration">
              {lastCast.narration}
            </p>
          ) : null}
        </div>
      ) : null}

      <form className="cast-form" onSubmit={onCast}>
        <label className="sr-only" htmlFor="spell-input">
          Spell text
        </label>
        <input
          id="spell-input"
          data-testid="spell-input"
          className="spell-input"
          type="text"
          autoComplete="off"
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
        <button
          type="submit"
          className="cast-btn"
          data-testid="cast-button"
          disabled={inputLocked || !spell.trim()}
        >
          Cast
        </button>
      </form>
      {echoHint ? (
        <p className="echo-hint" role="status">
          Echo! weaker
        </p>
      ) : null}
      {castError ? (
        <p className="cast-error" role="alert">
          {castError}
        </p>
      ) : null}
    </div>
  );
}
