import { useEffect, useRef, useState, type ReactNode } from "react";
import { useAuth } from "@workos-inc/authkit-react";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { api } from "../convex/_generated/api";
import AiDuelScreen from "./AiDuelScreen";
import DuelScreen from "./DuelScreen";
import Lobby from "./Lobby";
import ProfileScreen from "./ProfileScreen";
import RoomScreen from "./RoomScreen";
import {
  getDisplayName,
  getGuestId,
  rotateGuestIdentity,
  saveDisplayName,
  takePendingRoom,
} from "./lib/guest";
import { unlockAudio } from "./audio/sfx";

type PlayScreen =
  | { kind: "lobby" }
  | { kind: "practice" }
  | { kind: "ai"; code: string }
  | { kind: "room"; code: string };

type Screen =
  | PlayScreen
  | { kind: "profile"; returnTo: PlayScreen }
  | { kind: "callback" };

function readRoomFromUrl(): string | null {
  const code = new URLSearchParams(window.location.search).get("room");
  if (!code) return null;
  return code.trim().toUpperCase();
}

function setRoomInUrl(code: string | null) {
  const url = new URL(window.location.href);
  if (code) url.searchParams.set("room", code);
  else url.searchParams.delete("room");
  // Keep path clean after AuthKit /callback.
  if (url.pathname === "/callback") url.pathname = "/";
  window.history.replaceState({}, "", url.toString());
}

function initialScreen(): Screen {
  if (window.location.pathname === "/callback") {
    return { kind: "callback" };
  }
  const code = readRoomFromUrl();
  return code ? { kind: "room", code } : { kind: "lobby" };
}

/**
 * One ensureAccount + mergeGuest per sign-in (not per AuthBar mount / screen).
 * ensureAccount only seeds displayName on create; never renames existing accounts.
 * RoomScreen / Practice must wait for `ready` when signed in so merge finishes first.
 */
function useAccountBootstrap(onGuestRotated: (displayName: string) => void): {
  ready: boolean;
} {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const ensureAccount = useMutation(api.players.ensureAccount);
  const mergeGuest = useMutation(api.players.mergeGuest);
  const onGuestRotatedRef = useRef(onGuestRotated);
  onGuestRotatedRef.current = onGuestRotated;

  const authSession = isLoading ? null : isAuthenticated ? "auth" : "guest";
  const [doneSession, setDoneSession] = useState<string | null>(null);

  useEffect(() => {
    if (authSession === null) return;

    if (authSession === "guest") {
      setDoneSession("guest");
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        await ensureAccount({});
        if (cancelled) return;
        const guestId = getGuestId();
        if (guestId) {
          const result = await mergeGuest({ guestId });
          if (cancelled) return;
          if (result.merged) {
            const next = rotateGuestIdentity();
            onGuestRotatedRef.current(next.displayName);
          }
        }
      } catch {
        // Non-fatal: guest play still works; retry on next auth readiness.
      } finally {
        if (!cancelled) setDoneSession("auth");
      }
    })();

    return () => {
      cancelled = true;
      setDoneSession(null);
    };
  }, [authSession, ensureAccount, mergeGuest]);

  if (authSession === "guest") return { ready: true };
  if (authSession === "auth") return { ready: doneSession === "auth" };
  return { ready: false };
}

export default function App() {
  const { user, isLoading } = useAuth();
  const { isAuthenticated } = useConvexAuth();
  const [screen, setScreen] = useState<Screen>(() => initialScreen());
  const [displayName, setDisplayName] = useState(() => getDisplayName());
  // Once the user edits the lobby field, stop overwriting from profile.
  const [nameEdited, setNameEdited] = useState(false);
  // Bump after merge rotates localStorage guest id so Lobby remounts with a fresh id.
  const [guestGeneration, setGuestGeneration] = useState(0);

  const profile = useQuery(
    api.players.getProfile,
    isAuthenticated ? {} : "skip",
  );

  function onDisplayNameChange(name: string) {
    setNameEdited(true);
    setDisplayName(name);
    saveDisplayName(name);
  }

  function onGuestRotated(name: string) {
    setNameEdited(false);
    setDisplayName(name);
    saveDisplayName(name);
    setGuestGeneration((g) => g + 1);
  }

  const { ready: accountReady } = useAccountBootstrap(onGuestRotated);

  // Seed lobby input from account name in React state only — do not overwrite
  // the device guest name in localStorage (needed after sign-out).
  useEffect(() => {
    if (!isAuthenticated || nameEdited) return;
    if (!profile?.displayName) return;
    if (displayName === profile.displayName) return;
    setDisplayName(profile.displayName);
  }, [isAuthenticated, nameEdited, profile?.displayName, displayName]);

  // After AuthKit finishes /callback, restore lobby or pending room.
  // Room restore still waits for accountReady before RoomScreen mounts.
  useEffect(() => {
    if (screen.kind !== "callback") return;
    if (isLoading) return;
    const pending = takePendingRoom() || readRoomFromUrl();
    if (pending) {
      setScreen({ kind: "room", code: pending });
    } else {
      setScreen({ kind: "lobby" });
    }
    setRoomInUrl(pending);
  }, [screen.kind, isLoading, user]);

  useEffect(() => {
    if (screen.kind === "room") setRoomInUrl(screen.code);
    else if (
      screen.kind === "profile" &&
      screen.returnTo.kind === "room"
    ) {
      setRoomInUrl(screen.returnTo.code);
    } else if (screen.kind !== "callback") setRoomInUrl(null);
  }, [screen]);

  useEffect(() => {
    const unlock = () => unlockAudio();
    window.addEventListener("pointerdown", unlock, { once: true });
    window.addEventListener("keydown", unlock, { once: true });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  const playScreens =
    screen.kind === "room" ||
    screen.kind === "practice" ||
    screen.kind === "ai";
  const preparingAccount = playScreens && !accountReady;

  let body: ReactNode;
  if (screen.kind === "callback") {
    body = (
      <div className="duel-shell">
        <header className="duel-header">
          <p className="brand">Spell Duel</p>
          <p className="tagline">Signing you in…</p>
        </header>
      </div>
    );
  } else if (preparingAccount) {
    body = (
      <div className="duel-shell">
        <header className="duel-header">
          <p className="brand">Spell Duel</p>
          <p className="tagline">Preparing your account…</p>
        </header>
      </div>
    );
  } else if (screen.kind === "profile") {
    const back = screen.returnTo;
    body = (
      <ProfileScreen
        onBack={() => setScreen(back)}
        backLabel={
          back.kind === "room"
            ? "Back to room"
            : back.kind === "practice"
              ? "Back to practice"
              : back.kind === "ai"
                ? "Back to AI duel"
                : "Back to lobby"
        }
      />
    );
  } else if (screen.kind === "practice") {
    body = (
      <DuelScreen
        displayName={displayName}
        onBack={() => setScreen({ kind: "lobby" })}
        onProfile={() =>
          setScreen({ kind: "profile", returnTo: { kind: "practice" } })
        }
      />
    );
  } else if (screen.kind === "ai") {
    body = (
      <AiDuelScreen
        code={screen.code}
        displayName={displayName}
        onLeave={() => setScreen({ kind: "lobby" })}
        onProfile={() =>
          setScreen({
            kind: "profile",
            returnTo: { kind: "ai", code: screen.code },
          })
        }
      />
    );
  } else if (screen.kind === "room") {
    body = (
      <RoomScreen
        code={screen.code}
        displayName={displayName}
        onLeave={() => setScreen({ kind: "lobby" })}
        onProfile={() =>
          setScreen({
            kind: "profile",
            returnTo: { kind: "room", code: screen.code },
          })
        }
      />
    );
  } else {
    body = (
      <Lobby
        key={guestGeneration}
        displayName={displayName}
        onDisplayNameChange={onDisplayNameChange}
        onPractice={() => setScreen({ kind: "practice" })}
        onAiDuel={(code) => setScreen({ kind: "ai", code })}
        onEnterRoom={(code) => setScreen({ kind: "room", code })}
        onProfile={() =>
          setScreen({ kind: "profile", returnTo: { kind: "lobby" } })
        }
      />
    );
  }

  return body;
}
