import { useEffect, useState, type ReactNode } from "react";
import { useAuth } from "@workos-inc/authkit-react";
import { useConvexAuth, useMutation } from "convex/react";
import { api } from "../convex/_generated/api";
import DuelScreen from "./DuelScreen";
import Lobby from "./Lobby";
import ProfileScreen from "./ProfileScreen";
import RoomScreen from "./RoomScreen";
import {
  getDisplayName,
  getGuestId,
  saveDisplayName,
  takePendingRoom,
} from "./lib/guest";
import { unlockAudio } from "./audio/sfx";

/**
 * One ensureAccount + mergeGuest per sign-in (not per AuthBar mount / screen).
 * ensureAccount only seeds displayName on create; never renames existing accounts.
 */
function AccountBootstrap() {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const ensureAccount = useMutation(api.players.ensureAccount);
  const mergeGuest = useMutation(api.players.mergeGuest);

  useEffect(() => {
    if (!isAuthenticated || isLoading) return;
    let cancelled = false;
    (async () => {
      try {
        await ensureAccount({});
        if (cancelled) return;
        const guestId = getGuestId();
        if (guestId) {
          await mergeGuest({ guestId });
        }
      } catch {
        // Non-fatal: guest play still works; retry on next auth readiness.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, isLoading, ensureAccount, mergeGuest]);

  return null;
}

type Screen =
  | { kind: "lobby" }
  | { kind: "practice" }
  | { kind: "room"; code: string }
  | { kind: "profile" }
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

export default function App() {
  const { user, isLoading } = useAuth();
  const [screen, setScreen] = useState<Screen>(() => initialScreen());
  const [displayName, setDisplayName] = useState(() => getDisplayName());

  // After AuthKit finishes /callback, restore lobby or pending room.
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
    else if (screen.kind !== "callback") setRoomInUrl(null);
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

  function onDisplayNameChange(name: string) {
    setDisplayName(name);
    saveDisplayName(name);
  }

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
  } else if (screen.kind === "profile") {
    body = <ProfileScreen onBack={() => setScreen({ kind: "lobby" })} />;
  } else if (screen.kind === "practice") {
    body = (
      <DuelScreen
        displayName={displayName}
        onBack={() => setScreen({ kind: "lobby" })}
        onProfile={() => setScreen({ kind: "profile" })}
      />
    );
  } else if (screen.kind === "room") {
    body = (
      <RoomScreen
        code={screen.code}
        displayName={displayName}
        onLeave={() => setScreen({ kind: "lobby" })}
        onProfile={() => setScreen({ kind: "profile" })}
      />
    );
  } else {
    body = (
      <Lobby
        displayName={displayName}
        onDisplayNameChange={onDisplayNameChange}
        onPractice={() => setScreen({ kind: "practice" })}
        onEnterRoom={(code) => setScreen({ kind: "room", code })}
        onProfile={() => setScreen({ kind: "profile" })}
      />
    );
  }

  return (
    <>
      <AccountBootstrap />
      {body}
    </>
  );
}
