import { useCallback, useEffect, useRef } from "react";
import { playFizzle, playImpact, playTierReveal } from "../audio/sfx";

/** Shared staged timings for practice + room cast FX (ms). */
export const CAST_SEQ = {
  tierRevealMs: 300,
  fizzleMs: 180,
  shakeClearMs: 500,
  impactMs: 520,
  cleanupMs: 900,
} as const;

export function isEpicPlus(tier: string | null | undefined): boolean {
  return tier === "epic" || tier === "legendary" || tier === "mythic";
}

export type CastSequenceOpts = {
  tier: string;
  damage: number;
  /** Sprite hit + impact FX state. Hook plays impact SFX. */
  onImpact: () => void;
  onCleanup: () => void;
  /** Called immediately when tier is epic+; cleared at shakeClearMs. */
  onEpicPulse?: () => void;
  onEpicPulseEnd?: () => void;
};

/**
 * Owns cast/combat timeouts with a match epoch so rematch, new duel, or
 * unmount invalidate pending sprite/SFX/FX callbacks.
 */
export function useCastSequence() {
  const matchEpochRef = useRef(0);
  const timersRef = useRef<number[]>([]);

  const clearTimers = useCallback(() => {
    for (const id of timersRef.current) window.clearTimeout(id);
    timersRef.current = [];
  }, []);

  const bumpEpoch = useCallback(() => {
    matchEpochRef.current += 1;
    clearTimers();
    return matchEpochRef.current;
  }, [clearTimers]);

  const schedule = useCallback((ms: number, fn: () => void, epoch?: number) => {
    const e = epoch ?? matchEpochRef.current;
    const id = window.setTimeout(() => {
      timersRef.current = timersRef.current.filter((t) => t !== id);
      if (matchEpochRef.current !== e) return;
      fn();
    }, ms);
    timersRef.current.push(id);
  }, []);

  useEffect(() => {
    return () => {
      matchEpochRef.current += 1;
      clearTimers();
    };
  }, [clearTimers]);

  const runCastSequence = useCallback(
    (opts: CastSequenceOpts) => {
      const epoch = matchEpochRef.current;
      const {
        tier,
        damage,
        onImpact,
        onCleanup,
        onEpicPulse,
        onEpicPulseEnd,
      } = opts;

      schedule(CAST_SEQ.tierRevealMs, () => playTierReveal(tier), epoch);
      if (tier === "common" && damage <= 8) {
        schedule(CAST_SEQ.fizzleMs, () => playFizzle(), epoch);
      }

      if (isEpicPlus(tier) && onEpicPulse && onEpicPulseEnd) {
        onEpicPulse();
        schedule(CAST_SEQ.shakeClearMs, onEpicPulseEnd, epoch);
      }

      schedule(
        CAST_SEQ.impactMs,
        () => {
          onImpact();
          playImpact(tier);
        },
        epoch,
      );
      schedule(CAST_SEQ.cleanupMs, onCleanup, epoch);
      return epoch;
    },
    [schedule],
  );

  return {
    schedule,
    bumpEpoch,
    clearTimers,
    runCastSequence,
    /** Current epoch snapshot (for pairing later schedule calls). */
    epoch: () => matchEpochRef.current,
  };
}
