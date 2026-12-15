import { ElementSigil, TierFrame, type SpellTier } from "../assets-slots";
import { normalizeElement } from "../lib/elements";

type Props = {
  tier: SpellTier | string | null | undefined;
  narration: string | null | undefined;
  element?: string | null;
  /** Slam-in when this cast appears. */
  revealKey?: string | number;
};

/** Tier badge + banner frame around narration (keeps data-testid="narration"). */
export default function AnnouncerReveal({
  tier,
  narration,
  element,
  revealKey,
}: Props) {
  if (!narration && !tier) return null;
  const tierKey = tier ? String(tier).toLowerCase() : null;
  const el = element ? normalizeElement(element) : null;

  return (
    <div
      key={revealKey}
      className={[
        "announcer-reveal",
        tierKey ? "sd-reveal" : "",
        tierKey ? "sd-glow" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {tierKey ? (
        <div className="announcer-reveal__badge">
          <TierFrame tier={tierKey} />
          {el ? <ElementSigil element={el} medal glow /> : null}
        </div>
      ) : null}
      {narration && tierKey ? (
        <div
          className={`sd-frame sd-frame--banner sd-tier--${tierKey} sd-glow`}
        >
          <div className="sd-frame__body">
            <p className="cast-narration" data-testid="narration">
              {narration}
            </p>
          </div>
        </div>
      ) : narration ? (
        <p className="cast-narration" data-testid="narration">
          {narration}
        </p>
      ) : null}
    </div>
  );
}
