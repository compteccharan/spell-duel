import { SPELL_ELEMENTS, type SpellElementId } from "./elements";

/** Fun guest wizard names: "Ember Whisper #42". */
const ADJECTIVES = [
  "Ember",
  "Frost",
  "Shadow",
  "Arcane",
  "Storm",
  "Verdant",
  "Crystal",
  "Midnight",
  "Solar",
  "Runic",
  "Ashen",
  "Gilded",
] as const;

const NOUNS = [
  "Whisper",
  "Warden",
  "Oracle",
  "Flame",
  "Hex",
  "Sigil",
  "Spark",
  "Tide",
  "Thorn",
  "Echo",
  "Bolt",
  "Veil",
] as const;

export { SPELL_ELEMENTS, type SpellElementId };

export function randomAvatarElement(
  rand: () => number = Math.random,
): SpellElementId {
  const i = Math.floor(rand() * SPELL_ELEMENTS.length);
  return SPELL_ELEMENTS[i] ?? "arcane";
}

export function randomGuestWizardName(
  rand: () => number = Math.random,
): string {
  const adj = ADJECTIVES[Math.floor(rand() * ADJECTIVES.length)] ?? "Ember";
  const noun = NOUNS[Math.floor(rand() * NOUNS.length)] ?? "Whisper";
  const n = Math.floor(rand() * 100);
  const num = n < 10 ? `0${n}` : String(n);
  return `${adj} ${noun} #${num}`;
}

/**
 * Strip control chars, collapse spaces, clamp to 2–24 chars.
 * Returns null when the result is too short.
 */
export function sanitizeDisplayName(raw: string): string | null {
  const stripped = raw
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (stripped.length < 2) return null;
  return stripped.slice(0, 24);
}

export function nameKey(displayName: string): string {
  return displayName.trim().toLowerCase();
}

/** Trailing uniqueness marker: " #03" (preferred) or legacy "#03". */
const UNIQUE_SUFFIX_RE = / ?#\d{2}$/;

/** Strip a trailing uniqueness suffix so guest auto-names are not double-suffixed. */
export function stripUniqueNameSuffix(displayName: string): string {
  return displayName.replace(UNIQUE_SUFFIX_RE, "").trimEnd();
}
