/**
 * Shared arena presentation for RoomScreen and AiDuelScreen:
 * duel-id reset, cast FX sequence, result sounds, ambient.
 */
import { useEffect, useRef, useState } from "react";
import {
  impactFxForElement,
  resolveCastElement,
  type ImpactKind,
  type SpellElementId,
} from "./elements";
import type { FloatNum } from "./ui";
import type { SpellTier, SpriteState } from "../assets-slots";
import {
  playCast,
  playDefeat,
  playFizzle,
  playVictory,
  startAmbient,
  stopAmbient,
} from "../audio/sfx";
import { CAST_SEQ, isEpicPlus, useCastSequence } from "./useCastSequence";

export type DuelLastCast = {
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

export type DuelPresentationRoom = {
  status: string;
  yourPlayerId: string | null;
  lastCast: DuelLastCast;
  duel: {
    duelId: string;
    status: string;
    winnerId?: string | null;
  } | null;
} | null;

export function useDuelPresentation(
  room: DuelPresentationRoom | undefined,
  opts?: { ambientWhileOpen?: boolean },
) {
  const ambientWhileOpen = opts?.ambientWhileOpen ?? false;

  const [casting, setCasting] = useState(false);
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

  function resetPresentation() {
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

  // Ambient: always-on (AI) or while room is open (PvP).
  const roomOpen = Boolean(room && room.status !== "closed");
  useEffect(() => {
    const shouldRun = ambientWhileOpen ? roomOpen : true;
    if (!shouldRun) {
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
  }, [ambientWhileOpen, roomOpen]);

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
    if (ambientWhileOpen && !castBaselineReady.current) return;
    if (resultSoundRef.current) return;
    const me = room.yourPlayerId;
    if (!me) return;
    resultSoundRef.current = true;
    if (room.duel.winnerId === me) {
      playVictory();
      setFoeState("ko");
    } else {
      playDefeat();
      setYouState("ko");
    }
  }, [room, ambientWhileOpen]);

  const me = room?.yourPlayerId ?? null;
  const lastTier = room?.lastCast?.tier as SpellTier | undefined;
  const youRune: "gold" | "violet" | "ember" =
    lastTier && isEpicPlus(lastTier) && room?.lastCast?.casterPlayerId === me
      ? "gold"
      : "violet";
  const foeRune: "gold" | "violet" | "ember" =
    lastTier && isEpicPlus(lastTier) && room?.lastCast?.casterPlayerId !== me
      ? "gold"
      : "ember";

  const shellClass = [
    "duel-shell",
    "has-arena",
    casting ? "is-casting" : "",
    fxElement ? `cast-fx-${fxElement}` : "",
    shake ? "is-shaking" : "",
    room?.lastCast?.tier ? `tier-glow-${room.lastCast.tier}` : "",
  ]
    .filter(Boolean)
    .join(" ");

  const castElement = room?.lastCast
    ? resolveCastElement(room.lastCast.elements, room.lastCast.text)
    : null;

  return {
    casting,
    floats,
    fxElement,
    shake,
    flash,
    youState,
    foeState,
    setYouState,
    setFoeState,
    impactKind,
    impactKey,
    revealKey,
    youRune,
    foeRune,
    shellClass,
    castElement,
    bumpEpoch,
    resetPresentation,
  };
}
