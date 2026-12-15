import { useEffect, useState } from "react";
import { useAuth } from "@workos-inc/authkit-react";
import DuelScreen from "./DuelScreen";
import Lobby from "./Lobby";
import ProfileScreen from "./ProfileScreen";
import RoomScreen from "./RoomScreen";
import {
  getDisplayName,
  saveDisplayName,
  takePendingRoom,
} from "./lib/guest";
import { unlockAudio } from "./audio/sfx";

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

  if (screen.kind === "callback") {
    return (
      <div className="duel-shell">
        <header className="duel-header">
          <p className="brand">Spell Duel</p>
          <p className="tagline">Signing you in…</p>
        </header>
      </div>
    );
  }

  if (screen.kind === "profile") {
    return <ProfileScreen onBack={() => setScreen({ kind: "lobby" })} />;
  }

  if (screen.kind === "practice") {
    return (
      <DuelScreen
        displayName={displayName}
        onBack={() => setScreen({ kind: "lobby" })}
        onProfile={() => setScreen({ kind: "profile" })}
      />
    );
  }

  if (screen.kind === "room") {
    return (
      <RoomScreen
        code={screen.code}
        displayName={displayName}
        onLeave={() => setScreen({ kind: "lobby" })}
        onProfile={() => setScreen({ kind: "profile" })}
      />
    );
  }

  return (
    <Lobby
      displayName={displayName}
      onDisplayNameChange={onDisplayNameChange}
      onPractice={() => setScreen({ kind: "practice" })}
      onEnterRoom={(code) => setScreen({ kind: "room", code })}
      onProfile={() => setScreen({ kind: "profile" })}
    />
  );
}
