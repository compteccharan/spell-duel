import { useEffect, useRef, useState, type ReactNode } from "react";
import { useAuth } from "@workos-inc/authkit-react";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { api } from "../convex/_generated/api";
import AiDuelScreen from "./AiDuelScreen";
import DuelScreen from "./DuelScreen";
import LeaderboardScreen from "./LeaderboardScreen";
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
import { unlockMusicFromGesture, useMusicTrack, type MusicTrack } from "./audio/music";
import { unlockAudio } from "./audio/sfx";

type PlayScreen =
  | { kind: "lobby" }
  | { kind: "practice" }
  | { kind: "ai"; code: string }
  | { kind: "room"; code: string };

type ProfileScreenState = { kind: "profile"; returnTo: PlayScreen };

type Screen =
  | PlayScreen
  | ProfileScreenState
  | {
      kind: "leaderboard";
      returnTo: PlayScreen | ProfileScreenState;
    }
  | { kind: "callback" };

function activeRoom(
  screen: Screen,
): { code: string; mode: "room" | "ai" } | null {
  if (screen.kind === "room") return { code: screen.code, mode: "room" };
  if (screen.kind === "ai") return { code: screen.code, mode: "ai" };
  if (screen.kind === "profile" || screen.kind === "leaderboard") {
    return activeRoom(screen.returnTo);
  }
  return null;
}

function readRoomFromUrl(): { code: string; mode: "room" | "ai" } | null {
  const params = new URLSearchParams(window.location.search);
  const code = params.get("room");
  if (!code) return null;
  return {
    code: code.trim().toUpperCase(),
    mode: params.get("mode") === "ai" ? "ai" : "room",
  };
}

function setRoomInUrl(code: string | null, mode: "room" | "ai" = "room") {
  const url = new URL(window.location.href);
  if (code) {
    url.searchParams.set("room", code);
    if (mode === "ai") url.searchParams.set("mode", "ai");
    else url.searchParams.delete("mode");
  } else {
    url.searchParams.delete("room");
    url.searchParams.delete("mode");
  }
  // Keep path clean after AuthKit /callback.
  if (url.pathname === "/callback") url.pathname = "/";
  window.history.replaceState({}, "", url.toString());
}

function initialScreen(): Screen {
  if (window.location.pathname === "/callback") {
    return { kind: "callback" };
  }
  const pending = readRoomFromUrl();
  if (!pending) return { kind: "lobby" };
  return pending.mode === "ai"
    ? { kind: "ai", code: pending.code }
    : { kind: "room", code: pending.code };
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

  // After AuthKit finishes /callback, restore lobby, PvP room, or AI duel.
  // Play-screen restore still waits for accountReady before mounting.
  useEffect(() => {
    if (screen.kind !== "callback") return;
    if (isLoading) return;
    const pending = takePendingRoom() || readRoomFromUrl();
    if (pending) {
      setScreen(
        pending.mode === "ai"
          ? { kind: "ai", code: pending.code }
          : { kind: "room", code: pending.code },
      );
      setRoomInUrl(pending.code, pending.mode);
    } else {
      setScreen({ kind: "lobby" });
      setRoomInUrl(null);
    }
  }, [screen.kind, isLoading, user]);

  useEffect(() => {
    if (screen.kind === "callback") return;
    const room = activeRoom(screen);
    if (room) setRoomInUrl(room.code, room.mode);
    else setRoomInUrl(null);
  }, [screen]);

  useEffect(() => {
    const events = ["pointerup", "touchend", "click", "keydown"] as const;
    const unlock = () => {
      try {
        unlockAudio();
        if (unlockMusicFromGesture()) {
          for (const ev of events) window.removeEventListener(ev, unlock);
        }
      } catch {
        /* never let audio unlock break the lobby or duel */
      }
    };
    for (const ev of events) {
      window.addEventListener(ev, unlock, { passive: true });
    }
    return () => {
      for (const ev of events) window.removeEventListener(ev, unlock);
    };
  }, []);

  const musicTrack: MusicTrack =
    screen.kind === "practice" ||
    screen.kind === "ai" ||
    screen.kind === "room"
      ? "match"
      : "lobby";
  useMusicTrack(musicTrack);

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
  } else if (screen.kind === "leaderboard") {
    const back = screen.returnTo;
    body = (
      <LeaderboardScreen
        onBack={() => setScreen(back)}
        backLabel={
          back.kind === "profile"
            ? "Back to profile"
            : back.kind === "room"
              ? "Back to room"
              : back.kind === "practice"
                ? "Back to practice"
                : back.kind === "ai"
                  ? "Back to AI duel"
                  : "Back to lobby"
        }
      />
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
        onLeaderboard={() =>
          setScreen({ kind: "leaderboard", returnTo: screen })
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
        onLeaderboard={() =>
          setScreen({
            kind: "leaderboard",
            returnTo: { kind: "practice" },
          })
        }
      />
    );
  } else if (screen.kind === "ai") {
    body = (
      <AiDuelScreen
        code={screen.code}
        onLeave={() => setScreen({ kind: "lobby" })}
        onProfile={() =>
          setScreen({
            kind: "profile",
            returnTo: { kind: "ai", code: screen.code },
          })
        }
        onLeaderboard={() =>
          setScreen({
            kind: "leaderboard",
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
        onLeaderboard={() =>
          setScreen({
            kind: "leaderboard",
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
        onLeaderboard={() =>
          setScreen({ kind: "leaderboard", returnTo: { kind: "lobby" } })
        }
      />
    );
  }

  return body;
}
