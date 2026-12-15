/**
 * Instant spell damage — no AI, no network.
 *
 * Examples:
 *   baseDamage("fire")                    → 6   (one element, short)
 *   baseDamage("fire ice bolt")           → 25  (two elements + lightning keyword + combo)
 *   baseDamage("aaaaaaaaaaaaaaaaaaaa")    → 5   (length only, clamped min)
 *   baseDamage("fire fire fire fire")     → 5   (repeat penalty)
 *   baseDamage("arcane shadow lightning fire ice") → 30 (clamped max)
 */

const ELEMENT_KEYWORDS: Record<string, readonly string[]> = {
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
const MIN_DAMAGE = 5;
const MAX_DAMAGE = 30;

function tokenize(spell: string): string[] {
  return spell
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

function matchedElements(words: string[]): Set<string> {
  const found = new Set<string>();
  for (const [element, keywords] of Object.entries(ELEMENT_KEYWORDS)) {
    if (words.some((w) => keywords.includes(w))) {
      found.add(element);
    }
  }
  return found;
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

/** Pure, sync damage for a typed spell. Clamped to 5–30. */
export function baseDamage(spell: string): number {
  const words = tokenize(spell);
  if (words.length === 0) return MIN_DAMAGE;

  const elements = matchedElements(words);
  const elementDamage = elements.size * DAMAGE_PER_ELEMENT;
  const combo =
    elements.size >= 2 ? (elements.size - 1) * COMBO_BONUS : 0;
  const lengthChars = Math.min(spell.trim().length, LENGTH_CAP_CHARS);
  const lengthDamage = lengthChars * LENGTH_DAMAGE_PER_CHAR;
  const penalty = repeatPenalty(words);

  const raw = elementDamage + combo + lengthDamage - penalty;
  return Math.max(MIN_DAMAGE, Math.min(MAX_DAMAGE, Math.round(raw)));
}
