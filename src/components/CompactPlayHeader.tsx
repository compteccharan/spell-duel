import type { ReactNode } from "react";
import type { PendingPlayMode } from "../lib/guest";
import AuthBar from "./AuthBar";

type Props = {
  /** Short mode line under the brand, e.g. "Practice" or "Room AB12". */
  subtitle: ReactNode;
  onProfile?: () => void;
  pendingRoomCode?: string | null;
  pendingMode?: PendingPlayMode;
  /** Extra actions (Copy link, Leave, Lobby…) rendered in the compact bar. */
  actions?: ReactNode;
  /** Optional timer / status row below the bar. */
  below?: ReactNode;
  testId?: string;
};

/**
 * Compact header bar: brand + subtitle, then AuthBar (name / Profile / Sign in-out)
 * and screen actions in one wrapping row above the arena.
 */
export default function CompactPlayHeader({
  subtitle,
  onProfile,
  pendingRoomCode,
  pendingMode,
  actions,
  below,
  testId,
}: Props) {
  return (
    <header className="play-header" data-testid={testId}>
      <div className="play-header__brand">
        <p className="brand brand--compact">Spell Duel</p>
        <p className="play-header__sub" data-testid="turn-label">
          {subtitle}
        </p>
      </div>
      <div className="play-header__bar">
        <AuthBar
          onProfile={onProfile}
          pendingRoomCode={pendingRoomCode}
          pendingMode={pendingMode}
        />
        {actions ? (
          <div className="play-header__actions">{actions}</div>
        ) : null}
      </div>
      {below}
    </header>
  );
}
