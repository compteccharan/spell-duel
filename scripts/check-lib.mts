/**
 * Pure lib checks (narration templating + Unicode cache keys / echo).
 * Imports convex/lib/* directly — no CONVEX_URL required.
 * Run: node scripts/check-lib.mts
 */
import assert from "node:assert/strict";
import { baseDamage, cacheKey } from "../convex/lib/scoring.ts";
import {
  CASTER_TOKEN,
  DEFAULT_OPPONENT_NAME,
  TIERS,
  fallbackNarration,
  fallbackNarrationTemplates,
  fillNarrationTemplate,
  narrationTemplateFromLine,
} from "../convex/lib/tiers.ts";

{
  const shortName = "A";
  const line = `${shortName} cast an unbelievably lame spark that fizzled into awkward silence`;
  const templated = narrationTemplateFromLine(line, shortName);
  assert.equal(
    templated,
    `${CASTER_TOKEN} cast an unbelievably lame spark that fizzled into awkward silence`,
    "short name A must not garble narration template",
  );
  assert.ok(
    templated.includes("unbelievably"),
    "substring 'a' inside words must stay intact",
  );
  const filled = fillNarrationTemplate(templated, shortName);
  assert.ok(
    filled.startsWith("A "),
    `filled narration should start with caster: ${filled}`,
  );
}

{
  const regexName = "A.+*?^${}()|[]\\";
  const regexLine = `${regexName} summoned a storm-laced strike that tore across the floor`;
  const regexTemplate = narrationTemplateFromLine(regexLine, regexName);
  assert.equal(
    regexTemplate,
    `${CASTER_TOKEN} summoned a storm-laced strike that tore across the floor`,
    "regex metacharacters in caster name must not break replace",
  );
}

{
  const fireball = "火球";
  const iceWall = "冰墙";
  assert.notEqual(
    cacheKey(fireball),
    cacheKey(iceWall),
    "火球 and 冰墙 must have distinct Unicode cache keys",
  );
  assert.equal(cacheKey(fireball), "火球");
  assert.equal(cacheKey(iceWall), "冰墙");
  assert.equal(
    baseDamage(fireball, [iceWall]).repeated,
    false,
    "different CJK spells must not count as echoes",
  );
  assert.equal(
    baseDamage(fireball, [fireball]).repeated,
    true,
    "same CJK spell should echo via cacheKey",
  );
  assert.equal(cacheKey("!!!"), "", "punctuation-only key must be empty");
}

{
  // Room fallback narration must never hard-code "Dummy" — use {opponent}.
  for (const tier of TIERS) {
    for (const template of fallbackNarrationTemplates(tier)) {
      assert.ok(
        !/\bDummy\b/i.test(template),
        `fallback template for ${tier} must not contain Dummy: ${template}`,
      );
    }
    const roomLine = fallbackNarration(tier, "HostWizard", "RivalMage");
    assert.ok(
      !/\bDummy\b/i.test(roomLine),
      `room fallback for ${tier} must not say Dummy: ${roomLine}`,
    );
  }
  const practiceLine = fallbackNarration("common", "HostWizard", DEFAULT_OPPONENT_NAME);
  assert.ok(
    /\bDummy\b/i.test(practiceLine) || !practiceLine.includes("{opponent}"),
    "practice may still use the Dummy when that is the opponent name",
  );
}

console.log("check-lib: ok");
