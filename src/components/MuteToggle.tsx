import { useEffect, useState } from "react";
import { unlockMusicFromGesture } from "../audio/music";
import { isMuted, toggleMuted, unlockAudio } from "../audio/sfx";

type Props = {
  className?: string;
};

/** Top-right speaker mute control (persists via sfx localStorage). */
export default function MuteToggle({ className = "" }: Props) {
  const [muted, setMutedState] = useState(() =>
    typeof window !== "undefined" ? isMuted() : false,
  );

  useEffect(() => {
    setMutedState(isMuted());
  }, []);

  function onToggle() {
    try {
      unlockAudio();
      unlockMusicFromGesture();
    } catch {
      /* mute still toggles even if audio unlock fails */
    }
    setMutedState(toggleMuted());
  }

  return (
    <button
      type="button"
      className={`mute-toggle ${className}`.trim()}
      data-testid="mute-toggle"
      aria-pressed={muted}
      aria-label={muted ? "Unmute sound" : "Mute sound"}
      title={muted ? "Unmute" : "Mute"}
      onClick={onToggle}
    >
      <svg
        width="22"
        height="22"
        viewBox="0 0 22 22"
        aria-hidden
        className="mute-toggle-icon"
      >
        <path
          fill="currentColor"
          d="M3 8h3l4-4v14l-4-4H3V8zm10 1.5a3.5 3.5 0 010 5v-5z"
        />
        {!muted ? (
          <path
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            d="M14.5 6.5c1.6 1.2 2.5 2.6 2.5 4.5s-.9 3.3-2.5 4.5M16.8 4.2c2.4 1.8 3.7 4 3.7 6.8s-1.3 5-3.7 6.8"
          />
        ) : (
          <path
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="square"
            d="M15 7l5 8M20 7l-5 8"
          />
        )}
      </svg>
    </button>
  );
}
