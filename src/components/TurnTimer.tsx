import { useEffect, useRef, useState } from "react";
import { TURN_MS } from "../lib/game";
import { playFinalTick, playTick } from "../audio/sfx";

type Props = {
  deadline: number | null;
  paused?: boolean;
  /** Server turnMs from getRoom when in a live room; defaults to shared constant. */
  turnMs?: number;
  /** When false, skip countdown ticks (e.g. muted UX still drains visually). */
  enableTicks?: boolean;
};

/** Countdown ring driven by server turnDeadline; keeps draining under reduced motion. */
export default function TurnTimer({
  deadline,
  paused,
  turnMs = TURN_MS,
  enableTicks = true,
}: Props) {
  const [now, setNow] = useState(() => Date.now());
  const lastTickSec = useRef<number | null>(null);
  const prevDeadline = useRef<number | null>(null);
  const wasPaused = useRef(Boolean(paused));

  // Fresh Date.now() when deadline changes or pause ends (avoids stale 26.6s clock).
  useEffect(() => {
    const pauseEnded = wasPaused.current && !paused;
    const deadlineChanged = deadline !== prevDeadline.current;
    if (deadlineChanged || pauseEnded) {
      setNow(Date.now());
      lastTickSec.current = null;
    }
    prevDeadline.current = deadline;
    wasPaused.current = Boolean(paused);
  }, [deadline, paused]);

  useEffect(() => {
    if (paused || deadline == null) return;
    const id = window.setInterval(() => setNow(Date.now()), 100);
    return () => window.clearInterval(id);
  }, [deadline, paused]);

  const rawRemaining =
    paused || deadline == null ? turnMs : deadline - now;
  const remaining = Math.max(0, Math.min(turnMs, rawRemaining));
  const pct = Math.max(0, Math.min(100, (remaining / turnMs) * 100));
  const secs = (remaining / 1000).toFixed(1);
  const wholeSec = Math.ceil(remaining / 1000);
  const urgent = remaining < 5000 && !paused && deadline != null;

  useEffect(() => {
    if (!enableTicks || paused || deadline == null) return;
    if (remaining <= 0) {
      if (lastTickSec.current !== 0) {
        lastTickSec.current = 0;
        playFinalTick();
      }
      return;
    }
    if (wholeSec <= 5 && wholeSec !== lastTickSec.current) {
      lastTickSec.current = wholeSec;
      playTick(wholeSec);
    }
  }, [enableTicks, paused, deadline, remaining, wholeSec]);

  // stroke-dashoffset: 0 full → 100 empty (pathLength=100)
  const dashOffset = 100 - pct;

  if (paused || deadline == null) {
    return (
      <div
        className="turn-timer sd-ring-wrap is-paused"
        data-testid="timer"
        aria-label="Timer paused"
      >
        <RingSvg dashOffset={0} />
        <span className="sd-ring__num turn-timer-label">…</span>
      </div>
    );
  }

  return (
    <div
      className={`turn-timer sd-ring-wrap ${urgent ? "is-urgent" : ""}`}
      data-testid="timer"
      aria-label={`${secs} seconds left`}
    >
      <RingSvg dashOffset={dashOffset} />
      <span className="sd-ring__num turn-timer-label">{secs}s</span>
    </div>
  );
}

function RingSvg({ dashOffset }: { dashOffset: number }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 120 120"
      width="120"
      height="120"
      role="img"
      className="sd-ring"
      aria-hidden
    >
      <defs>
        <filter
          id="sd-ring-glow"
          x="-20%"
          y="-20%"
          width="140%"
          height="140%"
        >
          <feGaussianBlur stdDeviation="1.6" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      <circle cx="60" cy="60" r="59" fill="#05030f" />
      <circle
        cx="60"
        cy="60"
        r="57"
        fill="#0d0832"
        stroke="#2b1f86"
        strokeWidth="1.4"
      />
      <circle
        cx="60"
        cy="60"
        r="41"
        fill="none"
        stroke="#1a1060"
        strokeWidth="9"
      />
      <g className="sd-ring__runes" fill="none" stroke="#5a49c8" strokeWidth="1">
        <circle cx="60" cy="60" r="41" strokeDasharray="2 10" />
      </g>
      <g transform="rotate(-90 60 60)">
        <circle
          className="sd-ring__prog"
          cx="60"
          cy="60"
          r="36"
          fill="none"
          stroke={
            dashOffset > 88
              ? "#ff3b5c"
              : dashOffset > 72
                ? "#ff7a3d"
                : dashOffset > 55
                  ? "#ffd75e"
                  : "#7df9ff"
          }
          strokeWidth="7"
          strokeLinecap="butt"
          pathLength={100}
          strokeDasharray="100"
          strokeDashoffset={dashOffset}
          style={{ animation: "none" }}
          filter="url(#sd-ring-glow)"
        />
      </g>
      <circle
        cx="60"
        cy="60"
        r="29"
        fill="#0b0724"
        stroke="#3a2aa8"
        strokeWidth="1.2"
      />
    </svg>
  );
}
