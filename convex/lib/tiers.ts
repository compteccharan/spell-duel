import { v } from "convex/values";
import {
  CROSS_CAST_PENALTY,
  MAX_HIT,
  MIN_DAMAGE,
  elementsForSpell,
} from "./scoring.ts";
import { TIERS, type Tier, normTier } from "./tierList.ts";

export { TIERS, type Tier, normTier };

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
    `${CASTER_TOKEN} cast an unbelievably lame spark that fizzled into awkward silence before ${OPPONENT_TOKEN}`,
    `${CASTER_TOKEN} mumbled a half-spell that barely singed the boards under ${OPPONENT_TOKEN}`,
    `${CASTER_TOKEN} lofted a sad little puff that ${OPPONENT_TOKEN} yawned at`,
    `${CASTER_TOKEN} hiccuped a timid flicker ${OPPONENT_TOKEN} brushed off like dust`,
    `${CASTER_TOKEN} offered ${OPPONENT_TOKEN} a spark so mild the arena lights stayed on`,
  ],
  uncommon: [
    `${CASTER_TOKEN} whipped up a tidy cantrip that clipped ${OPPONENT_TOKEN}'s cloak`,
    `${CASTER_TOKEN} landed a cheeky jab of magic that made ${OPPONENT_TOKEN} hop`,
    `${CASTER_TOKEN} flicked a bright dart that nicked ${OPPONENT_TOKEN} and sizzled out`,
    `${CASTER_TOKEN} spun a simple ward-break that nudged ${OPPONENT_TOKEN} off balance`,
    `${CASTER_TOKEN} tossed a neat little hex ${OPPONENT_TOKEN} felt in the ribs`,
  ],
  rare: [
    `${CASTER_TOKEN} threaded a sharp weave of power that forced ${OPPONENT_TOKEN} to stumble`,
    `${CASTER_TOKEN} cracked a bright volley that lit the arena around ${OPPONENT_TOKEN}`,
    `${CASTER_TOKEN} braided two elements into a lance that shoved ${OPPONENT_TOKEN} back`,
    `${CASTER_TOKEN} carved a glowing arc that snapped across ${OPPONENT_TOKEN}'s guard`,
    `${CASTER_TOKEN} hammered a crafted strike that rang the floor under ${OPPONENT_TOKEN}`,
  ],
  epic: [
    `${CASTER_TOKEN} unleashed a roaring cascade that shook ${OPPONENT_TOKEN}'s stance`,
    `${CASTER_TOKEN} summoned a storm-laced strike that tore across the floor toward ${OPPONENT_TOKEN}`,
    `${CASTER_TOKEN} opened a dark well of power and hurled it straight at ${OPPONENT_TOKEN}`,
    `${CASTER_TOKEN} called a malevolent surge that bent the air around ${OPPONENT_TOKEN}`,
    `${CASTER_TOKEN} dropped a roaring cataclysm-spark that staggered ${OPPONENT_TOKEN}`,
  ],
  legendary: [
    `${CASTER_TOKEN} called down blazing glory that made ${OPPONENT_TOKEN} gasp`,
    `${CASTER_TOKEN} forged a legendary lance of light that nearly ended ${OPPONENT_TOKEN}`,
    `${CASTER_TOKEN} split the arena sky and drove the blast into ${OPPONENT_TOKEN}`,
    `${CASTER_TOKEN} named a calamity aloud and the shockwave found ${OPPONENT_TOKEN}`,
    `${CASTER_TOKEN} raised a crown of fire that pinned ${OPPONENT_TOKEN} in the spotlight`,
  ],
  mythic: [
    `${CASTER_TOKEN} tore open mythic fury that threatened to rewrite ${OPPONENT_TOKEN}'s side of the duel`,
    `${CASTER_TOKEN} summoned the raging thunder to decimate ${OPPONENT_TOKEN}`,
    `${CASTER_TOKEN} cracked reality a finger-width and poured it over ${OPPONENT_TOKEN}`,
    `${CASTER_TOKEN} spoke a last-word spell that made ${OPPONENT_TOKEN}'s shadow flinch`,
    `${CASTER_TOKEN} unwound a world-ending note aimed squarely at ${OPPONENT_TOKEN}`,
  ],
};

/** Epic flavour words for the local judge (injection cap still wins). */
const EPIC_FLAVOUR_RE =
  /\b(black-?holes?|black holes?|malevolent|apocalypse|apocalyptic|cataclysm|cataclysmic|annihilat\w*|doomsday|armageddon|supernovas?|singularit\w*|oblivion)\b/i;

function higherTier(a: Tier, b: Tier): Tier {
  return TIERS.indexOf(a) >= TIERS.indexOf(b) ? a : b;
}

/**
 * Local tier when Gemini is skipped. Multi-element craft reaches rare;
 * epic-sounding keywords can reach epic. Prompt-injection text stays capped.
 */
export function fallbackTierForSpell(spell: string, base: number): Tier {
  let tier = tierFromBaseDamage(base);
  const elements = elementsForSpell(spell).length;
  if (elements >= 3) tier = higherTier(tier, "rare");
  else if (elements >= 2) tier = higherTier(tier, "uncommon");
  if (EPIC_FLAVOUR_RE.test(spell)) tier = higherTier(tier, "epic");
  const inj = injectionCapTier(spell);
  if (inj) tier = clampTier(tier, inj);
  return tier;
}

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

/** Strip control chars, collapse spaces, cap length (prompt + display fill). */
export function sanitizeOpponentName(raw: string, maxLen = 24): string {
  return raw
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function wholeWordReplace(
  text: string,
  needle: string,
  replacement: string,
): string {
  if (!needle) return text;
  return text.replace(
    new RegExp(
      `(?<![\\p{L}\\p{N}])${escapeRegExp(needle)}(?![\\p{L}\\p{N}])`,
      "gu",
    ),
    replacement,
  );
}

function wholeWordPresent(text: string, needle: string): boolean {
  if (!needle) return false;
  return new RegExp(
    `(?<![\\p{L}\\p{N}])${escapeRegExp(needle)}(?![\\p{L}\\p{N}])`,
    "u",
  ).test(text);
}

/** Unsuffixed stem ("Name #03" / legacy "Name#03"), or null when none. */
function nameStem(displayName: string): string | null {
  const trimmed = displayName.trim();
  if (!trimmed) return null;
  const stem = trimmed.replace(/ ?#\d{2,4}$/, "").trimEnd();
  if (!stem || stem === trimmed) return null;
  return stem;
}

/** Full name + unsuffixed stem ("Name #03" / legacy "Name#03"). */
function nameMatchVariants(displayName: string): string[] {
  const trimmed = displayName.trim();
  if (!trimmed) return [];
  const out = [trimmed];
  const stem = nameStem(trimmed);
  if (stem) out.push(stem);
  return out;
}

/**
 * Cache form: keep {caster} if present; otherwise replace whole-word
 * Unicode-aware, case-sensitive occurrences of the caster name and its
 * unsuffixed stem (so "CacheHost #03" still scrubs "CacheHost").
 */
export function narrationTemplateFromLine(
  narration: string,
  casterName: string,
): string {
  if (!casterName) return narration;
  if (narration.includes(CASTER_TOKEN)) return narration;
  let line = narration;
  for (const variant of nameMatchVariants(casterName)) {
    line = wholeWordReplace(line, variant, CASTER_TOKEN);
  }
  return line;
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

/**
 * Cache form: replace whole-word opponent name (and unsuffixed stem) and the
 * Practice literal "the Dummy" with {opponent}.
 */
export function narrationTemplateFromOpponentLine(
  narration: string,
  opponentName: string,
): string {
  let line = narration;
  if (opponentName && opponentName !== DEFAULT_OPPONENT_NAME) {
    for (const variant of nameMatchVariants(opponentName)) {
      line = wholeWordReplace(line, variant, OPPONENT_TOKEN);
    }
  }
  line = line.replace(/\bthe Dummy\b/gi, OPPONENT_TOKEN);
  return line;
}

/** Ensure {opponent} when a known foe name / Dummy literal is present. */
export function ensureOpponentPlaceholder(
  narration: string,
  opponentName: string,
): string {
  return narrationTemplateFromOpponentLine(narration, opponentName);
}

/**
 * Map caster + opponent display names to {caster}/{opponent} together.
 * Full names first; stem scrub only when stems are not shared (avoids turning
 * "Ember Whisper #02" into "{caster} #02" before the opponent pass).
 */
export function narrationWithNamePlaceholders(
  narration: string,
  casterName: string,
  opponentName: string,
): string {
  let line = narration;
  const caster = casterName.trim();
  const opponent =
    opponentName.trim() && opponentName !== DEFAULT_OPPONENT_NAME
      ? opponentName.trim()
      : "";

  if (caster && !line.includes(CASTER_TOKEN)) {
    line = wholeWordReplace(line, caster, CASTER_TOKEN);
  }
  if (opponent) {
    line = wholeWordReplace(line, opponent, OPPONENT_TOKEN);
  }

  const casterStem = caster ? nameStem(caster) : null;
  const opponentStem = opponent ? nameStem(opponent) : null;
  const stemsAmbiguous =
    !!casterStem && !!opponentStem && casterStem === opponentStem;

  if (!stemsAmbiguous) {
    if (casterStem) {
      line = wholeWordReplace(line, casterStem, CASTER_TOKEN);
    }
    if (opponentStem) {
      line = wholeWordReplace(line, opponentStem, OPPONENT_TOKEN);
    }
  }

  line = line.replace(/\bthe Dummy\b/gi, OPPONENT_TOKEN);

  if (caster && !line.includes(CASTER_TOKEN)) {
    line = `${CASTER_TOKEN} ${line}`.replace(/\s+/g, " ").trim();
  }
  return line;
}

/** True when a real name / Dummy literal remains after placeholder conversion. */
export function hasUnmappedNameLeftover(
  template: string,
  casterName: string,
  opponentName: string,
): boolean {
  for (const variant of nameMatchVariants(casterName)) {
    if (wholeWordPresent(template, variant)) return true;
  }
  if (opponentName && opponentName !== DEFAULT_OPPONENT_NAME) {
    for (const variant of nameMatchVariants(opponentName)) {
      if (wholeWordPresent(template, variant)) return true;
    }
  }
  if (/\bthe Dummy\b/i.test(template)) return true;
  return false;
}

/**
 * Build a cache-safe template with {caster}/{opponent}, or null when a
 * name-like leftover cannot be mapped to a placeholder.
 */
export function toCacheNarrationTemplate(
  narration: string,
  casterName: string,
  opponentName: string,
): string | null {
  const template = narrationWithNamePlaceholders(
    narration,
    casterName,
    opponentName,
  );
  if (hasUnmappedNameLeftover(template, casterName, opponentName)) {
    return null;
  }
  return template;
}

export function fillOpponent(
  template: string,
  opponentName: string = DEFAULT_OPPONENT_NAME,
): string {
  return template.split(OPPONENT_TOKEN).join(opponentName);
}

export function fillNarrationTemplate(
  template: string,
  casterName: string,
  opponentName: string = DEFAULT_OPPONENT_NAME,
): string {
  const withCaster = template.split(CASTER_TOKEN).join(casterName);
  const withOpponent = fillOpponent(withCaster, opponentName);
  return sanitizeNarration(withOpponent, casterName);
}

/** Name placeholders + fillNarrationTemplate in one step. */
export function fillCaster(
  narration: string,
  casterName: string,
  opponentName: string = DEFAULT_OPPONENT_NAME,
): string {
  return fillNarrationTemplate(
    narrationWithNamePlaceholders(narration, casterName, opponentName),
    casterName,
    opponentName,
  );
}

/** Stable line pick so different spells read differently without RNG flicker. */
function narrationPick(seed: string, count: number): number {
  if (count <= 1) return 0;
  const text = seed || "spell";
  let h = 0;
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h, 131) + text.charCodeAt(i) * (i + 1);
  }
  return (h >>> 0) % count;
}

export function fallbackNarration(
  tier: Tier,
  casterName: string,
  opponentName: string = DEFAULT_OPPONENT_NAME,
  spellText = "",
): string {
  const list = FALLBACK_NARRATION[tier];
  const pick =
    list[narrationPick(`${tier}:${spellText}`, list.length)] ?? list[0];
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
