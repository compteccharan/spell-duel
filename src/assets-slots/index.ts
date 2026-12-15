/**
 * Drop-in asset slots for a later art/audio pack.
 * Visuals and sounds go through these so SVG/pixel art and Web Audio can be
 * swapped in at /workspace/spell-duel-assets/{art,audio} without rewriting screens.
 * Do not read that folder from this module yet — CSS placeholders only.
 */

export { WizardSprite } from "./WizardSprite";
export { ElementSigil } from "./ElementSigil";
export { TierFrame } from "./TierFrame";
export { playSound } from "./sound";
export type { SpellElement, SpellTier, SoundName } from "./types";
