import { useState, type FormEvent } from "react";
import { useMutation } from "convex/react";
import { ConvexError } from "convex/values";
import { api } from "../convex/_generated/api";
import { getGuestId, newMatchId, playerKey } from "./lib/guest";

type FloatNum = { id: number; value: number; side: "you" | "dummy" };
type Phase = "fighting" | "won" | "lost";

const START_HP = 100;
const CAST_FIZZLE = "The spell fizzled - try again";

function HpBar({ label, hp, side }: { label: string; hp: number; side: "you" | "dummy" }) {
  const pct = Math.max(0, Math.min(100, hp));
  return (
    <div className={`fighter fighter-${side}`}>
      <div className="fighter-label">{label}</div>
      <div className={`wizard-glyph wizard-${side}`} aria-hidden />
      <div className="hp-track" role="meter" aria-valuenow={hp} aria-valuemin={0} aria-valuemax={START_HP}>
        <div className="hp-fill" style={{ width: `${pct}%` }} />
      </div>
      <div className="hp-text">{hp} / {START_HP}</div>
    </div>
  );
}

export default function DuelScreen() {
  const castSpell = useMutation(api.spells.castSpell);
  const [guestId] = useState(() => getGuestId());
  const [matchId, setMatchId] = useState(() => newMatchId());
  const [youHp, setYouHp] = useState(START_HP);
  const [dummyHp, setDummyHp] = useState(START_HP);
  const [spell, setSpell] = useState("");
  const [phase, setPhase] = useState<Phase>("fighting");
  const [busy, setBusy] = useState(false);
  const [casting, setCasting] = useState(false);
  const [floats, setFloats] = useState<FloatNum[]>([]);
  const [echoHint, setEchoHint] = useState(false);
  const [castError, setCastError] = useState<string | null>(null);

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
    setSpell("");
    setPhase("fighting");
    setFloats([]);
    setCasting(false);
    setBusy(false);
    setEchoHint(false);
    setCastError(null);
  }

  async function onCast(e?: FormEvent) {
    e?.preventDefault();
    if (phase !== "fighting" || busy) return;
    const text = spell.trim();
    if (!text) return;

    setBusy(true);
    setCasting(true);
    setEchoHint(false);
    setCastError(null);
    window.setTimeout(() => setCasting(false), 450);

    try {
      const { damage, repeated } = await castSpell({
        text,
        player: playerKey(guestId, matchId),
      });
      setEchoHint(repeated);
      const nextDummy = Math.max(0, dummyHp - damage);
      setDummyHp(nextDummy);
      pushFloat(damage, "dummy");

      if (nextDummy <= 0) {
        setPhase("won");
        setSpell("");
        return;
      }

      const retaliate = 5 + Math.floor(Math.random() * 11);
      const nextYou = Math.max(0, youHp - retaliate);
      setYouHp(nextYou);
      pushFloat(retaliate, "you");

      if (nextYou <= 0) setPhase("lost");
      setSpell("");
    } catch (error) {
      setCastError(
        error instanceof ConvexError && typeof error.data === "string"
          ? error.data
          : CAST_FIZZLE,
      );
    } finally {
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
          <button type="button" className="cast-btn" onClick={rematch}>
            Rematch
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={`duel-shell ${casting ? "is-casting" : ""}`}>
      <header className="duel-header">
        <p className="brand">Spell Duel</p>
        <p className="tagline">Type a spell. Cast. Survive.</p>
      </header>

      <div className="arena">
        <HpBar label="You" hp={youHp} side="you" />
        <div className="vs">vs</div>
        <HpBar label="Dummy" hp={dummyHp} side="dummy" />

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

      <form className="cast-form" onSubmit={onCast}>
        <label className="sr-only" htmlFor="spell-input">
          Spell text
        </label>
        <input
          id="spell-input"
          className="spell-input"
          type="text"
          autoComplete="off"
          maxLength={200}
          placeholder="fire ice bolt…"
          value={spell}
          disabled={busy}
          onChange={(e) => setSpell(e.target.value)}
        />
        <button type="submit" className="cast-btn" disabled={busy || !spell.trim()}>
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
