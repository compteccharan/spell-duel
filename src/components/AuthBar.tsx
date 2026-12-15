import { useAuth } from "@workos-inc/authkit-react";
import { useConvexAuth, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { ElementSigil } from "../assets-slots";
import {
  getGuestId,
  peekPendingRoom,
  savePendingRoom,
  type PendingPlayMode,
} from "../lib/guest";
import { playUiClick } from "../audio/sfx";

type Props = {
  onProfile?: () => void;
  /** Current room code to restore after AuthKit redirect. */
  pendingRoomCode?: string | null;
  /** Play mode for the pending code (AI duel vs PvP room). */
  pendingMode?: PendingPlayMode;
  showProfileLink?: boolean;
};

function displayFromUser(user: {
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
}): string {
  const name = [user.firstName, user.lastName].filter(Boolean).join(" ").trim();
  if (name) return name.slice(0, 24);
  const local = user.email?.split("@")[0];
  return (local || "Wizard").slice(0, 24);
}

/**
 * Header auth controls: sign in/out, display name + avatar sigil, profile link.
 * Account bootstrap (ensureAccount + mergeGuest) lives once in App.
 */
export default function AuthBar({
  onProfile,
  pendingRoomCode,
  pendingMode = "room",
  showProfileLink = true,
}: Props) {
  const { user, signIn, signOut, isLoading: authKitLoading } = useAuth();
  const { isAuthenticated, isLoading: convexAuthLoading } = useConvexAuth();
  const profile = useQuery(
    api.players.getProfile,
    isAuthenticated || getGuestId()
      ? { guestId: isAuthenticated ? undefined : getGuestId() }
      : "skip",
  );

  const name =
    profile?.displayName ??
    (user ? displayFromUser(user) : null);
  const avatar = profile?.avatar ?? "arcane";
  const loading = authKitLoading || convexAuthLoading;

  function onSignIn() {
    playUiClick();
    const peeked = peekPendingRoom();
    const roomFromUrl = new URLSearchParams(window.location.search).get("room");
    const room = pendingRoomCode ?? peeked?.code ?? roomFromUrl;
    const mode: PendingPlayMode =
      pendingRoomCode != null
        ? pendingMode
        : (peeked?.mode ?? "room");
    if (room) savePendingRoom(room, mode);
    void signIn({
      state: room
        ? { room: String(room).toUpperCase(), mode }
        : undefined,
    });
  }

  function onSignOut() {
    playUiClick();
    void signOut({ returnTo: window.location.origin });
  }

  return (
    <div className="auth-bar" role="group" aria-label="Account">
      {loading ? (
        <span className="auth-bar__status">…</span>
      ) : user && isAuthenticated ? (
        <>
          <span className="auth-bar__identity" data-testid="display-name">
            <ElementSigil element={avatar} medal className="auth-bar__sigil" />
            <span className="auth-bar__name">{name}</span>
          </span>
          {showProfileLink && onProfile ? (
            <button
              type="button"
              className="ghost-btn auth-bar__btn"
              data-testid="profile-link"
              onClick={() => {
                playUiClick();
                onProfile();
              }}
            >
              Profile
            </button>
          ) : null}
          <button
            type="button"
            className="ghost-btn auth-bar__btn"
            data-testid="sign-out-button"
            onClick={onSignOut}
          >
            Sign out
          </button>
        </>
      ) : (
        <>
          {name ? (
            <span className="auth-bar__identity" data-testid="display-name">
              <ElementSigil element={avatar} medal className="auth-bar__sigil" />
              <span className="auth-bar__name">{name}</span>
            </span>
          ) : null}
          {showProfileLink && onProfile ? (
            <button
              type="button"
              className="ghost-btn auth-bar__btn"
              data-testid="profile-link"
              onClick={() => {
                playUiClick();
                onProfile();
              }}
            >
              Profile
            </button>
          ) : null}
          <button
            type="button"
            className="ghost-btn auth-bar__btn"
            data-testid="sign-in-button"
            onClick={onSignIn}
          >
            Sign in
          </button>
        </>
      )}
    </div>
  );
}
