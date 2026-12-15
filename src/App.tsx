import { useEffect, useState } from "react";
import DuelScreen from "./DuelScreen";
import Lobby from "./Lobby";
import RoomScreen from "./RoomScreen";
import { getDisplayName, saveDisplayName } from "./lib/guest";
import { unlockAudio } from "./audio/sfx";

type Screen =
  | { kind: "lobby" }
  | { kind: "practice" }
  | { kind: "room"; code: string };

function readRoomFromUrl(): string | null {
  const code = new URLSearchParams(window.location.search).get("room");
  if (!code) return null;
  return code.trim().toUpperCase();
}

function setRoomInUrl(code: string | null) {
  const url = new URL(window.location.href);
  if (code) url.searchParams.set("room", code);
  else url.searchParams.delete("room");
  window.history.replaceState({}, "", url.toString());
}

export default function App() {
  const [screen, setScreen] = useState<Screen>(() => {
    const code = readRoomFromUrl();
    return code ? { kind: "room", code } : { kind: "lobby" };
  });
  const [displayName, setDisplayName] = useState(() => getDisplayName());

  useEffect(() => {
    if (screen.kind === "room") setRoomInUrl(screen.code);
    else setRoomInUrl(null);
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

  if (screen.kind === "practice") {
    return (
      <DuelScreen
        displayName={displayName}
        onBack={() => setScreen({ kind: "lobby" })}
      />
    );
  }

  if (screen.kind === "room") {
    return (
      <RoomScreen
        code={screen.code}
        displayName={displayName}
        onLeave={() => setScreen({ kind: "lobby" })}
      />
    );
  }

  return (
    <Lobby
      displayName={displayName}
      onDisplayNameChange={onDisplayNameChange}
      onPractice={() => setScreen({ kind: "practice" })}
      onEnterRoom={(code) => setScreen({ kind: "room", code })}
    />
  );
}
