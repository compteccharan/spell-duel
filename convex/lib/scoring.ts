/**
 * Instant spell damage — no AI, no network.
 *
 * Clamp order: score → max 30 → min 5.
 * Cross-cast echo is flagged here but deducted once in finalJudgedDamage.
 *
 * Examples (optional recentSpells = prior casts by the same player):
 *   baseDamage("fire")                    → { damage: 6, repeated: false }
 *   baseDamage("fire ice bolt")           → { damage: 25, repeated: false }  // 3 elements + combo
 *   baseDamage("aaaaaaaaaaaaaaaaaaaa")    → { damage: 5, repeated: false }  // length only → min
 *   baseDamage("fire fire fire fire")     → { damage: 5, repeated: false }  // word-repeat penalty
 *   baseDamage("arcane shadow lightning fire ice") → { damage: 30, repeated: false } // max clamp
 *   baseDamage("fire ice bolt shadow arcane", ["fire ice bolt shadow arcane"])
 *                                         → { damage: 30, repeated: true }  // floor unpenalized
 *   baseDamage("fire", ["fire"])          → { damage: 6, repeated: true }   // echo flagged only
 *   baseDamage("fire!", ["fire"])         → { damage: 6, repeated: true }  // punctuation ignored
 */

/** Keyword → element table (holy = light flavour on the server). */
export const ELEMENT_KEYWORDS: Record<string, readonly string[]> = {
  fire: ["fire", "flame", "ember", "blaze", "inferno"],
  ice: ["ice", "frost", "freeze", "glacier", "chill"],
  lightning: ["lightning", "thunder", "spark", "bolt", "shock"],
  shadow: ["shadow", "dark", "void", "night", "gloom"],
  arcane: ["arcane", "mystic", "rune", "mana", "ward"],
  nature: ["nature", "vine", "root", "bloom", "thorn"],
  water: ["water", "wave", "tide", "ocean", "flood"],
  earth: ["earth", "stone", "quake", "boulder", "crush"],
  wind: ["wind", "gale", "breeze", "storm", "gust"],
  holy: ["holy", "light", "divine", "radiant", "bless"],
};

const DAMAGE_PER_ELEMENT = 5;
const COMBO_BONUS = 4;
const LENGTH_CAP_CHARS = 40;
const LENGTH_DAMAGE_PER_CHAR = 0.15;
const REPEAT_PENALTY = 2;
/** Flat penalty when echo key matches a recent cast (applied in finalJudgedDamage). */
const CROSS_CAST_PENALTY = 10;
const MIN_DAMAGE = 5;
const MAX_DAMAGE = 30;

export { START_HP, TURN_MS } from "./constants.ts";
/** Hard cap on a single judged hit. */
export const MAX_HIT = 60;

export function tokenize(spell: string): string[] {
  return spell
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Unicode-preserving cache / echo identity key.
 * NFKC → lowercase → keep letter/number runs → collapse whitespace.
 * Empty when the spell has no letter/number content (skip cache for those).
 */
export function cacheKey(spell: string): string {
  return spell
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function matchedElements(words: string[]): Set<string> {
  const found = new Set<string>();
  for (const [element, keywords] of Object.entries(ELEMENT_KEYWORDS)) {
    if (words.some((w) => keywords.includes(w))) {
      found.add(element);
    }
  }
  return found;
}

export function elementsForSpell(spell: string): string[] {
  return [...matchedElements(tokenize(spell))];
}

function repeatPenalty(words: string[]): number {
  const counts = new Map<string, number>();
  for (const w of words) {
    counts.set(w, (counts.get(w) ?? 0) + 1);
  }
  let extras = 0;
  for (const n of counts.values()) {
    if (n > 1) extras += n - 1;
  }
  return extras * REPEAT_PENALTY;
}

/**
 * Pure, sync damage for a typed spell. Clamped to 5–30 (unpenalized floor).
 * Pass recentSpells (same player) to compute the repeated/echo flag only —
 * the −10 echo deduction is applied once in finalJudgedDamage.
 */
export function baseDamage(
  spell: string,
  recentSpells: string[] = [],
): { damage: number; repeated: boolean } {
  const words = tokenize(spell);
  const key = cacheKey(spell);
  const repeated =
    key !== "" &&
    recentSpells.some((prior) => cacheKey(prior) === key);

  if (words.length === 0) {
    return { damage: MIN_DAMAGE, repeated };
  }

  const elements = matchedElements(words);
  const elementDamage = elements.size * DAMAGE_PER_ELEMENT;
  const combo =
    elements.size >= 2 ? (elements.size - 1) * COMBO_BONUS : 0;
  const lengthChars = Math.min(spell.trim().length, LENGTH_CAP_CHARS);
  const lengthDamage = lengthChars * LENGTH_DAMAGE_PER_CHAR;
  const wordPenalty = repeatPenalty(words);

  const capped = Math.min(
    MAX_DAMAGE,
    Math.round(elementDamage + combo + lengthDamage - wordPenalty),
  );
  const damage = Math.max(MIN_DAMAGE, capped);
  return { damage, repeated };
}

export { CROSS_CAST_PENALTY, MIN_DAMAGE, MAX_DAMAGE };

/** Local fallback spells when the AI rival model fails (by difficulty). */
export const FALLBACK_SPELLS_BY_DIFFICULTY = {
  apprentice: [
    "ember spark",
    "moss thorn",
    "chill breeze",
    "tiny flame",
    "root poke",
  ],
  adept: [
    "fire ice bolt",
    "tide ward shock",
    "shadow vine lash",
    "arcane frost dart",
    "storm pebble crush",
  ],
  archmage: [
    "water flood quench inferno",
    "earth quake ground lightning",
    "holy radiant shadow purge",
    "arcane void frost nova",
    "nature bloom fire counter",
  ],
} as const;

export type FallbackDifficulty = keyof typeof FALLBACK_SPELLS_BY_DIFFICULTY;

export function pickFallbackSpell(
  difficulty: FallbackDifficulty,
  rng: () => number = Math.random,
): string {
  const list = FALLBACK_SPELLS_BY_DIFFICULTY[difficulty];
  return list[Math.floor(rng() * list.length)]!;
}
