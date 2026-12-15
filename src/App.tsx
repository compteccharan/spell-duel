import { useEffect, useState } from "react";
import DuelScreen from "./DuelScreen";
import Lobby from "./Lobby";
import RoomScreen from "./RoomScreen";

type Screen =
  | { kind: "lobby"; error?: string | null }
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
  const [displayName, setDisplayName] = useState("Wizard");

  useEffect(() => {
    if (screen.kind === "room") setRoomInUrl(screen.code);
    else setRoomInUrl(null);
  }, [screen]);

  if (screen.kind === "practice") {
    return <DuelScreen onBack={() => setScreen({ kind: "lobby" })} />;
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
      initialError={screen.error}
      displayName={displayName}
      onDisplayNameChange={setDisplayName}
      onPractice={() => setScreen({ kind: "practice" })}
      onEnterRoom={(code) => setScreen({ kind: "room", code })}
    />
  );
}
