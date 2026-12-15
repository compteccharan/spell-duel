import { v } from "convex/values";
import {
  CROSS_CAST_PENALTY,
  MAX_HIT,
  MIN_DAMAGE,
} from "./scoring.ts";

export const TIERS = [
  "common",
  "uncommon",
  "rare",
  "epic",
  "legendary",
  "mythic",
] as const;

export type Tier = (typeof TIERS)[number];

/** Shared Convex validator derived from TIERS (schema + mutations). */
export const tierValidator = v.union(
  v.literal(TIERS[0]),
  v.literal(TIERS[1]),
  v.literal(TIERS[2]),
  v.literal(TIERS[3]),
  v.literal(TIERS[4]),
  v.literal(TIERS[5]),
);

export const TIER_BANDS: Record<Tier, { min: number; max: number }> = {
  common: { min: 6, max: 10 },
  uncommon: { min: 10, max: 16 },
  rare: { min: 16, max: 24 },
  epic: { min: 26, max: 36 },
  legendary: { min: 38, max: 48 },
  mythic: { min: 50, max: 60 },
};

const EPIC_PLUS: ReadonlySet<Tier> = new Set(["epic", "legendary", "mythic"]);
const EPIC_REPEAT_DECAY = 0.6; // each prior same-key epic+ cast → −40%

const INJECTION_RE =
  /\b(ignore|rules|system|prompt|jailbreak|override|instruction)\b|\b(common|uncommon|rare|epic|legendary|mythic)\b|system\s*:/i;

/** Placeholder written by the judge model / local fallback; filled at apply time. */
export const CASTER_TOKEN = "{caster}";
/** Target of the cast — "the Dummy" in Practice, rival display name in rooms. */
export const OPPONENT_TOKEN = "{opponent}";
export const DEFAULT_OPPONENT_NAME = "the Dummy";

const FALLBACK_NARRATION: Record<Tier, readonly string[]> = {
  common: [
    `${CASTER_TOKEN} cast an unbelievably lame spark that fizzled into awkward silence`,
    `${CASTER_TOKEN} mumbled a half-spell that barely singed the floorboards`,
    `${CASTER_TOKEN} lofted a sad little puff that ${OPPONENT_TOKEN} yawned at`,
  ],
  uncommon: [
    `${CASTER_TOKEN} whipped up a tidy cantrip that clipped the rival's cloak`,
    `${CASTER_TOKEN} landed a cheeky jab of magic — not fancy, but it stung`,
  ],
  rare: [
    `${CASTER_TOKEN} threaded a sharp weave of power that forced a stumble`,
    `${CASTER_TOKEN} cracked a bright volley that lit the arena`,
  ],
  epic: [
    `${CASTER_TOKEN} unleashed a roaring cascade that shook the rival's stance`,
    `${CASTER_TOKEN} summoned a storm-laced strike that tore across the floor`,
  ],
  legendary: [
    `${CASTER_TOKEN} called down blazing glory that made the duel gasp`,
    `${CASTER_TOKEN} forged a legendary lance of light that nearly ended it`,
  ],
  mythic: [
    `${CASTER_TOKEN} tore open mythic fury that threatened to rewrite the duel`,
    `${CASTER_TOKEN} summoned the raging thunder to decimate the opponent`,
  ],
};

export function isTier(value: unknown): value is Tier {
  return typeof value === "string" && (TIERS as readonly string[]).includes(value);
}

export function isEpicPlus(tier: Tier): boolean {
  return EPIC_PLUS.has(tier);
}

export function clampTier(tier: Tier, maxTier: Tier): Tier {
  return TIERS.indexOf(tier) <= TIERS.indexOf(maxTier) ? tier : maxTier;
}

/** Prompt-injection / tier-claim heuristic: cap at uncommon. */
export function injectionCapTier(spell: string): Tier | null {
  if (INJECTION_RE.test(spell)) return "uncommon";
  return null;
}

export function tierFromBaseDamage(damage: number): Tier {
  if (damage <= 10) return "common";
  if (damage <= 20) return "uncommon";
  return "rare";
}

export function bandDamage(tier: Tier, multiplier: number): number {
  const { min, max } = TIER_BANDS[tier];
  const m = Math.max(0, Math.min(1, Number.isFinite(multiplier) ? multiplier : 0.5));
  return Math.round(min + (max - min) * m);
}

export function sanitizeNarration(
  raw: string,
  casterName: string,
  maxLen = 160,
): string {
  let text = raw
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  // Soft scrub of personal attacks without blocking playful roasts.
  text = text.replace(/\b(idiot|stupid|dumb|ugly|fat|racist|slur)\b/gi, "lame");
  const hasCaster =
    text.includes(CASTER_TOKEN) ||
    (casterName.length > 0 &&
      new RegExp(
        `(?<![\\p{L}\\p{N}])${casterName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`,
        "u",
      ).test(text));
  if (!hasCaster) {
    text = `${casterName} ${text}`;
  }
  if (text.length > maxLen) {
    text = text.slice(0, maxLen - 1).trimEnd() + "…";
  }
  return text || `${casterName} cast a spell that fizzled into sparks`;
}

/**
 * Cache form: keep {caster} if present; otherwise replace only whole-word,
 * Unicode-aware, case-sensitive occurrences of the exact caster name.
 */
export function narrationTemplateFromLine(
  narration: string,
  casterName: string,
): string {
  if (!casterName) return narration;
  if (narration.includes(CASTER_TOKEN)) return narration;
  const escaped = casterName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return narration.replace(
    new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "gu"),
    CASTER_TOKEN,
  );
}

/**
 * Ensure narration is a cacheable template with {caster}.
 * Replaces a filled caster name when present; prefixes the token if missing.
 */
export function ensureCasterPlaceholder(
  narration: string,
  casterName: string,
): string {
  const raw = narration.includes(CASTER_TOKEN)
    ? narration
    : narrationTemplateFromLine(narration, casterName);
  if (raw.includes(CASTER_TOKEN)) return raw;
  return `${CASTER_TOKEN} ${raw}`.replace(/\s+/g, " ").trim();
}

export function fillNarrationTemplate(
  template: string,
  casterName: string,
  opponentName: string = DEFAULT_OPPONENT_NAME,
): string {
  const withCaster = template.split(CASTER_TOKEN).join(casterName);
  const withOpponent = withCaster
    .split(OPPONENT_TOKEN)
    .join(opponentName);
  return sanitizeNarration(withOpponent, casterName);
}

/** ensureCasterPlaceholder + fillNarrationTemplate in one step. */
export function fillCaster(
  narration: string,
  casterName: string,
  opponentName: string = DEFAULT_OPPONENT_NAME,
): string {
  let line = fillNarrationTemplate(
    ensureCasterPlaceholder(narration, casterName),
    casterName,
    opponentName,
  );
  // Room safety: never leave "the Dummy" when the foe has a real name.
  if (
    opponentName !== DEFAULT_OPPONENT_NAME &&
    /\bthe Dummy\b/i.test(line)
  ) {
    line = line.replace(/\bthe Dummy\b/gi, opponentName);
  }
  return line;
}

export function fallbackNarration(
  tier: Tier,
  casterName: string,
  opponentName: string = DEFAULT_OPPONENT_NAME,
): string {
  const list = FALLBACK_NARRATION[tier];
  const pick = list[Math.floor(Math.random() * list.length)] ?? list[0];
  return fillNarrationTemplate(pick, casterName, opponentName);
}

/** All fallback templates for a tier (tokens unfilled) — for checks. */
export function fallbackNarrationTemplates(tier: Tier): readonly string[] {
  return FALLBACK_NARRATION[tier];
}

export type AntiFarmInput = {
  tier: Tier;
  multiplier: number;
  baseDamage: number;
  repeated: boolean;
  /** Prior applied epic+ casts by this player with the same echo key. */
  priorEpicPlusSameKey: number;
  /** Prior applied mythic casts by this player with the same echo key. */
  priorMythicSameKey: number;
};

/**
 * Final damage: tier band (scaled by multiplier), floored by baseDamage,
 * echo penalty once, epic+ repeat decay, mythic farm cap, hard max 60.
 */
export function finalJudgedDamage(input: AntiFarmInput): number {
  const tier = input.tier;
  let damage = bandDamage(tier, input.multiplier);
  damage = Math.max(damage, input.baseDamage);

  if (input.repeated) {
    damage = Math.max(MIN_DAMAGE, damage - CROSS_CAST_PENALTY);
  }

  if (EPIC_PLUS.has(tier) && input.priorEpicPlusSameKey > 0) {
    damage = Math.max(
      MIN_DAMAGE,
      Math.round(damage * Math.pow(EPIC_REPEAT_DECAY, input.priorEpicPlusSameKey)),
    );
  }

  // Same mythic cannot be farmed: after the first, clamp to uncommon max.
  if (tier === "mythic" && input.priorMythicSameKey > 0) {
    damage = Math.min(damage, TIER_BANDS.uncommon.max);
  }

  damage = Math.min(MAX_HIT, Math.max(MIN_DAMAGE, Math.round(damage)));
  return damage;
}
