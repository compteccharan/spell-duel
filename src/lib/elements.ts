/**
 * Client-side element helpers. Keywords / derive come from convex/lib/scoring
 * (holy → light for art/sfx which use "light"). Prefer server-sent elements
 * on each cast via resolveCastElement.
 */

import { elementsForSpell } from "../../convex/lib/scoring";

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

/** Derive elements from spell text keywords; default [arcane] when none match. */
export function elementsFromSpellText(spell: string): SpellElementId[] {
  const derived = elementsForSpell(spell).map(normalizeElement);
  return derived.length > 0 ? derived : ["arcane"];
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
    .filter((e) => (SPELL_ELEMENTS as readonly string[]).includes(e));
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
