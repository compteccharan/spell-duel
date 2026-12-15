/** Shared element ids for avatars / sigils (holy → light on the client). */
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

export function isSpellElement(value: string): value is SpellElementId {
  return (SPELL_ELEMENTS as readonly string[]).includes(value);
}
