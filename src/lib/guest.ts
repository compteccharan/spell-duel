import {
  randomGuestWizardName,
  sanitizeDisplayName,
} from "../../convex/lib/names";

const GUEST_ID_KEY = "spellDuel.guestId";
const DISPLAY_NAME_KEY = "spellDuel.displayName";
const PENDING_ROOM_KEY = "spellDuel.pendingRoom";
const PENDING_MODE_KEY = "spellDuel.pendingMode";

export const DEFAULT_DISPLAY_NAME = "Wizard";

/** Play mode restored after AuthKit redirect. */
export type PendingPlayMode = "room" | "ai";

export type PendingPlay = {
  code: string;
  mode: PendingPlayMode;
};

/** Client-side sanitize (mirrors server rules; server re-validates). */
export function sanitizeClientName(raw: string): string {
  return sanitizeDisplayName(raw) ?? raw.replace(/\s+/g, " ").trim().slice(0, 24);
}

/** Stable browser guest id for this device (localStorage). */
export function getGuestId(): string {
  const existing = localStorage.getItem(GUEST_ID_KEY);
  if (existing) return existing;
  const id = crypto.randomUUID();
  localStorage.setItem(GUEST_ID_KEY, id);
  return id;
}

/**
 * After a guest is merged into an account, mint a fresh browser guest id +
 * fun name so a later guest session cannot recreate the merged guest row.
 */
export function rotateGuestIdentity(): { guestId: string; displayName: string } {
  const guestId = crypto.randomUUID();
  localStorage.setItem(GUEST_ID_KEY, guestId);
  const displayName = randomGuestWizardName();
  localStorage.setItem(DISPLAY_NAME_KEY, displayName);
  return { guestId, displayName };
}

/**
 * Load the saved display name, or generate a fun guest wizard name
 * like "Ember Whisper #42" (persisted so it stays stable).
 */
export function getDisplayName(): string {
  const existing = localStorage.getItem(DISPLAY_NAME_KEY);
  if (existing && existing.trim()) return existing.trim().slice(0, 24);
  const generated = randomGuestWizardName();
  localStorage.setItem(DISPLAY_NAME_KEY, generated);
  return generated;
}

/** Persist the chosen display name for auto-rejoin. */
export function saveDisplayName(name: string): void {
  const trimmed = name.trim().slice(0, 24) || getDisplayName();
  localStorage.setItem(DISPLAY_NAME_KEY, trimmed);
}

/** Fresh id for one duel match; regenerate on Rematch. */
export function newMatchId(): string {
  return crypto.randomUUID();
}

/** Player key scoped per guest and match for by_player history. */
export function playerKey(guestId: string, matchId: string): string {
  return `${guestId}:${matchId}`;
}

/** Remember a room/AI duel code (+ mode) across the AuthKit redirect. */
export function savePendingRoom(
  code: string | null,
  mode: PendingPlayMode = "room",
): void {
  if (!code) {
    sessionStorage.removeItem(PENDING_ROOM_KEY);
    sessionStorage.removeItem(PENDING_MODE_KEY);
    return;
  }
  sessionStorage.setItem(PENDING_ROOM_KEY, code.trim().toUpperCase());
  sessionStorage.setItem(PENDING_MODE_KEY, mode);
}

export function takePendingRoom(): PendingPlay | null {
  const code = sessionStorage.getItem(PENDING_ROOM_KEY);
  const mode = sessionStorage.getItem(PENDING_MODE_KEY);
  sessionStorage.removeItem(PENDING_ROOM_KEY);
  sessionStorage.removeItem(PENDING_MODE_KEY);
  if (!code) return null;
  return {
    code: code.trim().toUpperCase(),
    mode: mode === "ai" ? "ai" : "room",
  };
}

export function peekPendingRoom(): PendingPlay | null {
  const code = sessionStorage.getItem(PENDING_ROOM_KEY);
  if (!code) return null;
  const mode = sessionStorage.getItem(PENDING_MODE_KEY);
  return {
    code: code.trim().toUpperCase(),
    mode: mode === "ai" ? "ai" : "room",
  };
}
