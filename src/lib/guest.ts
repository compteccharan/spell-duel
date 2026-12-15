const GUEST_ID_KEY = "spellDuel.guestId";
const DISPLAY_NAME_KEY = "spellDuel.displayName";

export const DEFAULT_DISPLAY_NAME = "Wizard";

/** Stable browser guest id for this device (localStorage). */
export function getGuestId(): string {
  const existing = localStorage.getItem(GUEST_ID_KEY);
  if (existing) return existing;
  const id = crypto.randomUUID();
  localStorage.setItem(GUEST_ID_KEY, id);
  return id;
}

/** Load the saved display name, or the default Wizard. */
export function getDisplayName(): string {
  const existing = localStorage.getItem(DISPLAY_NAME_KEY);
  if (existing && existing.trim()) return existing.trim().slice(0, 40);
  return DEFAULT_DISPLAY_NAME;
}

/** Persist the chosen display name for auto-rejoin. */
export function saveDisplayName(name: string): void {
  const trimmed = name.trim().slice(0, 40) || DEFAULT_DISPLAY_NAME;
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
