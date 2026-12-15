/**
 * Client-side element helpers. Mirrors convex/lib/scoring ELEMENT_KEYWORDS
 * (holy → light for art/sfx which use "light").
 */

export const SPELL_ELEMENTS = [
  "fire",
  "ice",
  "lightning",
  "earth",
  "wind",
  "water",
  "shadow",
  "light",
  "arcane",
  "nature",
] as const;

export type SpellElementId = (typeof SPELL_ELEMENTS)[number];

const ELEMENT_KEYWORDS: Record<SpellElementId, readonly string[]> = {
  fire: ["fire", "flame", "ember", "blaze", "inferno"],
  ice: ["ice", "frost", "freeze", "glacier", "chill"],
  lightning: ["lightning", "thunder", "spark", "bolt", "shock"],
  earth: ["earth", "stone", "quake", "boulder", "crush"],
  wind: ["wind", "gale", "breeze", "storm", "gust"],
  water: ["water", "wave", "tide", "ocean", "flood"],
  shadow: ["shadow", "dark", "void", "night", "gloom"],
  light: ["holy", "light", "divine", "radiant", "bless"],
  arcane: ["arcane", "mystic", "rune", "mana", "ward"],
  nature: ["nature", "vine", "root", "bloom", "thorn"],
};

/** Map judge/scoring element ids onto art + sfx ids. */
export function normalizeElement(raw: string | null | undefined): SpellElementId {
  const key = String(raw ?? "")
    .toLowerCase()
    .trim();
  if (key === "holy") return "light";
  if ((SPELL_ELEMENTS as readonly string[]).includes(key)) {
    return key as SpellElementId;
  }
  return "arcane";
}

function tokenize(spell: string): string[] {
  return spell
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/** Derive elements from spell text keywords; default [arcane] when none match. */
export function elementsFromSpellText(spell: string): SpellElementId[] {
  const words = tokenize(spell);
  const found: SpellElementId[] = [];
  for (const [element, keywords] of Object.entries(ELEMENT_KEYWORDS) as [
    SpellElementId,
    readonly string[],
  ][]) {
    if (words.some((w) => keywords.includes(w))) found.push(element);
  }
  return found.length > 0 ? found : ["arcane"];
}

/**
 * Prefer judge-provided elements; otherwise keyword-derive from text.
 * Always returns at least one (arcane).
 */
export function resolveCastElement(
  judgeElements: readonly string[] | null | undefined,
  spellText: string | null | undefined,
): SpellElementId {
  const fromJudge = (judgeElements ?? [])
    .map((e) => normalizeElement(e))
    .filter(Boolean);
  if (fromJudge.length > 0) return fromJudge[0]!;
  return elementsFromSpellText(spellText ?? "")[0] ?? "arcane";
}

export type ImpactKind = "burst" | "shards" | "bolt" | "void";

export function impactFxForElement(
  element: SpellElementId,
  tier?: string | null,
): ImpactKind {
  const t = String(tier ?? "").toLowerCase();
  if (t === "epic" || t === "legendary" || t === "mythic") {
    if (element === "lightning") return "bolt";
    if (element === "ice" || element === "water" || element === "wind") {
      return "shards";
    }
    if (element === "shadow" || element === "arcane") return "void";
    return "void";
  }
  switch (element) {
    case "ice":
    case "water":
    case "wind":
      return "shards";
    case "lightning":
      return "bolt";
    case "shadow":
    case "arcane":
      return "void";
    default:
      return "burst";
  }
}
