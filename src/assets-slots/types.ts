import type { Tier } from "../../convex/lib/tiers";

export type SpellTier = Tier;

export type SpellElement =
  | "fire"
  | "ice"
  | "lightning"
  | "shadow"
  | "arcane"
  | "nature"
  | "water"
  | "earth"
  | "wind"
  | "holy"
  | "light";

export type SoundName =
  | "cast"
  | "hit"
  | "fizzle"
  | "epic"
  | "timer"
  | "ko"
  | "defeat";
