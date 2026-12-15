import {
  CROSS_CAST_PENALTY,
  MAX_HIT,
  MIN_DAMAGE,
  echoKey,
  tokenize,
} from "./scoring";

export const TIERS = [
  "common",
  "uncommon",
  "rare",
  "epic",
  "legendary",
  "mythic",
] as const;

export type Tier = (typeof TIERS)[number];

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

const NAME_TOKEN = "{{name}}";

const FALLBACK_NARRATION: Record<Tier, readonly string[]> = {
  common: [
    `${NAME_TOKEN} cast an unbelievably lame spark that fizzled into awkward silence`,
    `${NAME_TOKEN} mumbled a half-spell that barely singed the floorboards`,
    `${NAME_TOKEN} lofted a sad little puff that the Dummy yawned at`,
  ],
  uncommon: [
    `${NAME_TOKEN} whipped up a tidy cantrip that clipped the rival's cloak`,
    `${NAME_TOKEN} landed a cheeky jab of magic — not fancy, but it stung`,
  ],
  rare: [
    `${NAME_TOKEN} threaded a sharp weave of power that forced a stumble`,
    `${NAME_TOKEN} cracked a bright volley that lit the arena`,
  ],
  epic: [
    `${NAME_TOKEN} unleashed a roaring cascade that shook the rival's stance`,
    `${NAME_TOKEN} summoned a storm-laced strike that tore across the floor`,
  ],
  legendary: [
    `${NAME_TOKEN} called down blazing glory that made the duel gasp`,
    `${NAME_TOKEN} forged a legendary lance of light that nearly ended it`,
  ],
  mythic: [
    `${NAME_TOKEN} tore open mythic fury that threatened to rewrite the duel`,
    `${NAME_TOKEN} summoned the raging thunder to decimate the opponent`,
  ],
};

export function isTier(value: unknown): value is Tier {
  return typeof value === "string" && (TIERS as readonly string[]).includes(value);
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
  if (!text.toLowerCase().includes(casterName.toLowerCase())) {
    text = `${casterName} ${text}`;
  }
  if (text.length > maxLen) {
    text = text.slice(0, maxLen - 1).trimEnd() + "…";
  }
  return text || `${casterName} cast a spell that fizzled into sparks`;
}

export function narrationTemplateFromLine(
  narration: string,
  casterName: string,
): string {
  if (!casterName) return narration;
  const escaped = casterName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return narration.replace(new RegExp(escaped, "gi"), NAME_TOKEN);
}

export function fillNarrationTemplate(
  template: string,
  casterName: string,
): string {
  return sanitizeNarration(
    template.split(NAME_TOKEN).join(casterName),
    casterName,
  );
}

export function fallbackNarration(tier: Tier, casterName: string): string {
  const list = FALLBACK_NARRATION[tier];
  const pick = list[Math.floor(Math.random() * list.length)] ?? list[0];
  return fillNarrationTemplate(pick, casterName);
}

export type AntiFarmInput = {
  tier: Tier;
  multiplier: number;
  baseDamage: number;
  repeated: boolean;
  /** Prior applied casts by this player in this duel with the same echo key. */
  priorSameKeyCount: number;
  /** Prior applied epic+ casts by this player with the same echo key. */
  priorEpicPlusSameKey: number;
  /** Prior applied mythic casts by this player with the same echo key. */
  priorMythicSameKey: number;
};

/**
 * Final damage: tier band (scaled by multiplier), floored by baseDamage,
 * echo penalty, epic+ repeat decay, mythic farm cap, hard max 60.
 */
export function finalJudgedDamage(input: AntiFarmInput): number {
  let tier = input.tier;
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

export function hashPick(seed: string, modulo: number): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) {
    h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return modulo <= 0 ? 0 : h % modulo;
}

export { echoKey, tokenize, NAME_TOKEN, EPIC_PLUS };
