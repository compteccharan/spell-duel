import { useEffect, useState } from "react";
import { TURN_MS } from "../lib/game";

type Props = {
  deadline: number | null;
  paused?: boolean;
  /** Server turnMs from getRoom when in a live room; defaults to shared constant. */
  turnMs?: number;
};

/** Countdown ring driven only by server turnDeadline. */
export default function TurnTimer({ deadline, paused, turnMs = TURN_MS }: Props) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (paused || deadline == null) return;
    const id = window.setInterval(() => setNow(Date.now()), 100);
    return () => window.clearInterval(id);
  }, [deadline, paused]);

  if (paused || deadline == null) {
    return (
      <div className="turn-timer is-paused" data-testid="timer" aria-label="Timer paused">
        <div className="turn-timer-track">
          <div className="turn-timer-fill" style={{ width: "100%" }} />
        </div>
        <span className="turn-timer-label">…</span>
      </div>
    );
  }

  const remaining = Math.max(0, deadline - now);
  const pct = Math.max(0, Math.min(100, (remaining / turnMs) * 100));
  const secs = (remaining / 1000).toFixed(1);

  return (
    <div
      className={`turn-timer ${remaining < 5000 ? "is-urgent" : ""}`}
      data-testid="timer"
      aria-label={`${secs} seconds left`}
    >
      <div className="turn-timer-track">
        <div className="turn-timer-fill" style={{ width: `${pct}%` }} />
      </div>
      <span className="turn-timer-label">{secs}s</span>
    </div>
  );
}
