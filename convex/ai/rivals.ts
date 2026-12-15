/** Named AI rivals, difficulties, counter hints, and canned taunts. */

export const AI_DIFFICULTIES = ["apprentice", "adept", "archmage"] as const;
export type AiDifficulty = (typeof AI_DIFFICULTIES)[number];

export function isAiDifficulty(value: string): value is AiDifficulty {
  return (AI_DIFFICULTIES as readonly string[]).includes(value);
}

export type AiRival = {
  key: string;
  name: string;
  /** Flavor element for avatar/sigil. */
  favoriteElement: string;
  /** Short voice for system instructions. */
  voice: string;
  /** Preferred difficulty when picking one rival per tier. */
  difficulty: AiDifficulty;
};

export const AI_RIVALS: readonly AiRival[] = [
  {
    key: "morgrath",
    name: "Morgrath the Ember Lich",
    favoriteElement: "fire",
    voice:
      "Ancient undead fire mage. Speaks in dry, theatrical boasts about embers and ash. Playful, never cruel.",
    difficulty: "archmage",
  },
  {
    key: "sylvara",
    name: "Sylvara Tidewhisper",
    favoriteElement: "water",
    voice:
      "Graceful tide mage. Soft aquatic metaphors and witty ripples. Playful, never cruel.",
    difficulty: "adept",
  },
  {
    key: "bramble",
    name: "Bramble the Moss Adept",
    favoriteElement: "nature",
    voice:
      "Cheerful nature apprentice. Root-and-bloom metaphors, slightly clumsy bravado. Playful, never cruel.",
    difficulty: "apprentice",
  },
] as const;

export function rivalForDifficulty(difficulty: AiDifficulty): AiRival {
  const preferred = AI_RIVALS.find((r) => r.difficulty === difficulty);
  if (preferred) return preferred;
  return AI_RIVALS[Math.floor(Math.random() * AI_RIVALS.length)]!;
}

export function rivalByKey(key: string): AiRival | null {
  return AI_RIVALS.find((r) => r.key === key) ?? null;
}

/** Opposing element hint for Archmage (code-side, not model-invented). */
const COUNTER_ELEMENT: Record<string, string> = {
  fire: "water",
  ice: "fire",
  lightning: "earth",
  earth: "nature",
  wind: "earth",
  water: "lightning",
  shadow: "holy",
  arcane: "shadow",
  nature: "fire",
  holy: "shadow",
  light: "shadow",
};

export function counterElement(element: string | null | undefined): string | null {
  if (!element) return null;
  return COUNTER_ELEMENT[element.toLowerCase()] ?? null;
}

export const CANNED_TAUNTS: Record<AiDifficulty, readonly string[]> = {
  apprentice: [
    "Watch this spark… I practiced!",
    "My vines are warming up!",
    "Hope you packed a shield!",
  ],
  adept: [
    "Tide rises — your turn to swim.",
    "A proper cantrip, not a sneeze.",
    "Feel that pressure building?",
  ],
  archmage: [
    "Ash remembers every rival.",
    "Your last element whispered its weakness.",
    "The arena leans toward my flame.",
  ],
};

export function cannedTaunt(
  difficulty: AiDifficulty,
  rng: () => number = Math.random,
): string {
  const list = CANNED_TAUNTS[difficulty];
  return list[Math.floor(rng() * list.length)]!;
}

/**
 * Stable spell `player` key for an AI seat (echo history / ownership).
 * Not a client-resolvable guest credential — AI rows have no guestId.
 */
export function aiSpellPlayerKey(rivalKey: string): string {
  return `ai-rival:${rivalKey}`;
}

/** True when a client-supplied guestId matches the reserved AI prefix. */
export function isReservedAiGuestId(guestId: string): boolean {
  return guestId.trim().toLowerCase().startsWith("ai-rival:");
}

/** @deprecated Use aiSpellPlayerKey — kept for older call sites during migration. */
export function aiGuestId(rivalKey: string): string {
  return aiSpellPlayerKey(rivalKey);
}

export const AI_THINK_MIN_MS = 1_500;
export const AI_THINK_MAX_MS = 3_000;
/** Server watchdog so an AI turn can never stall the duel. */
export const AI_TURN_WATCHDOG_MS = 20_000;
/** Apprentice deliberate fizzle rate (server-side, not the model). */
export const APPRENTICE_FIZZLE_CHANCE = 0.15;

export function randomThinkDelayMs(rng: () => number = Math.random): number {
  return (
    AI_THINK_MIN_MS +
    Math.floor(rng() * (AI_THINK_MAX_MS - AI_THINK_MIN_MS + 1))
  );
}
