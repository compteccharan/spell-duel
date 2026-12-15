import type { FloatNum } from "../lib/ui";
import type { ImpactKind, SpellElementId } from "../lib/elements";
import type { SpellTier, SpriteState } from "../assets-slots";
import { ElementSigil } from "../assets-slots";
import HpBar from "./HpBar";
import StatsPanel, { type Stats } from "./StatsPanel";
import ArenaScene from "./ArenaScene";
import RuneCircle from "./RuneCircle";
import ImpactFx from "./ImpactFx";
import AnnouncerReveal from "./AnnouncerReveal";

type LastCast = {
  createdAt: number;
  damage: number;
  status?: string | null;
  tier?: string | null;
  text?: string | null;
  elements?: readonly string[] | null;
  casterPlayerId?: string | null;
  narration?: string | null;
  casterName?: string | null;
  repeated?: boolean | null;
} | null;

type Props = {
  myLabel: string;
  foeLabel: string;
  myHp: number;
  foeHp: number;
  maxHp: number;
  myStats?: Stats | null;
  foeStats?: Stats | null;
  myPlayerId: string | null;
  lastCast: LastCast;
  castElement: SpellElementId | null;
  flash: boolean;
  shake: boolean;
  casting: boolean;
  youState: SpriteState;
  foeState: SpriteState;
  setYouState: (s: SpriteState) => void;
  setFoeState: (s: SpriteState) => void;
  impactKind: ImpactKind | null;
  impactKey: number;
  floats: FloatNum[];
  youRune: "gold" | "violet" | "ember";
  foeRune: "gold" | "violet" | "ember";
  revealKey: number;
  foeSpriteKind?: "player" | "rival";
};

export default function DuelArenaBlock({
  myLabel,
  foeLabel,
  myHp,
  foeHp,
  maxHp,
  myStats,
  foeStats,
  myPlayerId,
  lastCast,
  castElement,
  flash,
  shake,
  casting,
  youState,
  foeState,
  setYouState,
  setFoeState,
  impactKind,
  impactKey,
  floats,
  youRune,
  foeRune,
  revealKey,
  foeSpriteKind = "rival",
}: Props) {
  return (
    <>
      <div className="arena-layout">
        <div className="arena-row">
          {myStats ? (
            <StatsPanel label={myLabel} stats={myStats} side="me" />
          ) : null}

          <ArenaScene flash={flash} shake={shake}>
            <RuneCircle
              variant={youRune}
              charging={
                casting && lastCast?.casterPlayerId === myPlayerId
              }
              className="arena-rune arena-rune--you"
            />
            <RuneCircle
              variant={foeRune}
              charging={
                casting && lastCast?.casterPlayerId !== myPlayerId
              }
              className="arena-rune arena-rune--foe"
            />
            <div className="arena arena-on-scene">
              <HpBar
                label={myLabel}
                hp={myHp}
                side="you"
                testId="hp-me"
                maxHp={maxHp}
                spriteKind="player"
                spriteState={youState}
                onCastEnd={() => setYouState("idle")}
                onHitEnd={() => setYouState(myHp <= 0 ? "ko" : "idle")}
              />
              <div className="vs">vs</div>
              <HpBar
                label={foeLabel}
                hp={foeHp}
                side="dummy"
                testId="hp-opponent"
                maxHp={maxHp}
                spriteKind={foeSpriteKind}
                spriteState={foeState}
                onCastEnd={() => setFoeState("idle")}
                onHitEnd={() => setFoeState(foeHp <= 0 ? "ko" : "idle")}
              />
              <ImpactFx
                kind={impactKind}
                playKey={impactKey}
                className={
                  lastCast?.casterPlayerId === myPlayerId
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
            <StatsPanel label={foeLabel} stats={foeStats} side="opponent" />
          ) : null}
        </div>
      </div>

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
              <ElementSigil
                element={castElement}
                medal
                className="inline-sigil"
              />
            ) : null}
            {lastCast.status === "fizzled"
              ? lastCast.narration
              : `${lastCast.casterName} cast “${lastCast.text}” for ${lastCast.damage}${
                  lastCast.repeated ? " · Echo! weaker" : ""
                }`}
          </p>
          {lastCast.status !== "fizzled" ? (
            <AnnouncerReveal
              tier={lastCast.tier as SpellTier | null}
              narration={lastCast.narration}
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
    </>
  );
}
