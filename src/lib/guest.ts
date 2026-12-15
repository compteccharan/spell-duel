const GUEST_ID_KEY = "spellDuel.guestId";

/** Stable browser guest id for this device (localStorage). */
export function getGuestId(): string {
  const existing = localStorage.getItem(GUEST_ID_KEY);
  if (existing) return existing;
  const id = crypto.randomUUID();
  localStorage.setItem(GUEST_ID_KEY, id);
  return id;
}

/** Fresh id for one duel match; regenerate on Rematch. */
export function newMatchId(): string {
  return crypto.randomUUID();
}

/** Player key scoped per guest and match for by_player history. */
export function playerKey(guestId: string, matchId: string): string {
  return `${guestId}:${matchId}`;
}
