import { useAuth } from "@workos-inc/authkit-react";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { useEffect } from "react";
import { api } from "../../convex/_generated/api";
import { ElementSigil } from "../assets-slots";
import {
  getGuestId,
  peekPendingRoom,
  savePendingRoom,
} from "../lib/guest";
import { playUiClick } from "../audio/sfx";

type Props = {
  onProfile?: () => void;
  /** Current room code to restore after AuthKit redirect. */
  pendingRoomCode?: string | null;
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
 * Calls ensureAccount + mergeGuest once Convex auth is ready.
 */
export default function AuthBar({
  onProfile,
  pendingRoomCode,
  showProfileLink = true,
}: Props) {
  const { user, signIn, signOut, isLoading: authKitLoading } = useAuth();
  const { isAuthenticated, isLoading: convexAuthLoading } = useConvexAuth();
  const ensureAccount = useMutation(api.players.ensureAccount);
  const mergeGuest = useMutation(api.players.mergeGuest);
  const profile = useQuery(
    api.players.getProfile,
    isAuthenticated || getGuestId()
      ? { guestId: isAuthenticated ? undefined : getGuestId() }
      : "skip",
  );

  useEffect(() => {
    if (!isAuthenticated || convexAuthLoading) return;
    let cancelled = false;
    (async () => {
      try {
        await ensureAccount({
          displayName: user ? displayFromUser(user) : undefined,
        });
        if (cancelled) return;
        const guestId = getGuestId();
        if (guestId) {
          await mergeGuest({ guestId });
        }
      } catch {
        // Non-fatal: guest play still works; retry on next mount.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, convexAuthLoading, ensureAccount, mergeGuest, user]);

  const name =
    profile?.displayName ??
    (user ? displayFromUser(user) : null);
  const avatar = profile?.avatar ?? "arcane";
  const loading = authKitLoading || convexAuthLoading;

  function onSignIn() {
    playUiClick();
    const room =
      pendingRoomCode ??
      peekPendingRoom() ??
      new URLSearchParams(window.location.search).get("room");
    if (room) savePendingRoom(room);
    void signIn({
      state: room ? { room: String(room).toUpperCase() } : undefined,
    });
  }

  function onSignOut() {
    playUiClick();
    void signOut();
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
