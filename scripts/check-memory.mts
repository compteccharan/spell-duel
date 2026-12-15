/**
 * Supermemory write/search + graceful failure checks against a live Convex
 * deployment. Uses throwaway test container tags via internal actions.
 * Never calls Gemini. Requires CONVEX_URL (never reads .env files).
 *
 * Run: npx tsx scripts/check-memory.mts
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  formatDuelMemory,
  formatMemoryPromptBlock,
  formatPracticeMemory,
  playerContainerTag,
  sanitizeMemoryContent,
  snippetsFromSearchResults,
} from "../convex/lib/memoryText.ts";

const url = process.env.CONVEX_URL?.trim();
if (!url) {
  console.log("check-memory: skipped (CONVEX_URL unset)");
  process.exit(0);
}

const cwd = new URL("..", import.meta.url).pathname;

function parseJsonValue(out: string): unknown {
  const objStart = out.indexOf("{");
  const arrStart = out.indexOf("[");
  let start = -1;
  let open = "";
  let close = "";
  if (objStart >= 0 && (arrStart < 0 || objStart < arrStart)) {
    start = objStart;
    open = "{";
    close = "}";
  } else if (arrStart >= 0) {
    start = arrStart;
    open = "[";
    close = "]";
  } else {
    return null;
  }
  let depth = 0;
  let inString = false;
  let escape = false;
  for (let i = start; i < out.length; i++) {
    const c = out[i]!;
    if (inString) {
      if (escape) escape = false;
      else if (c === "\\") escape = true;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    else if (c === open) depth += 1;
    else if (c === close) {
      depth -= 1;
      if (depth === 0) return JSON.parse(out.slice(start, i + 1));
    }
  }
  return null;
}

function convexRun(fn: string, args: Record<string, unknown>): unknown {
  const argsJson = JSON.stringify(args);
  const result = spawnSync("npx", ["convex", "run", fn, argsJson], {
    encoding: "utf8",
    env: process.env,
    cwd,
  });
  if (result.status !== 0) {
    throw new Error(
      `convex run ${fn} failed (${result.status}): ${result.stderr || result.stdout}`,
    );
  }
  const out = (result.stdout || "").trim();
  const parsed = parseJsonValue(out);
  if (parsed != null) return parsed;
  if (!out) return null;
  return out;
}

// --- Pure lib checks (no network) ---
{
  const tag = playerContainerTag("jd7testplayer");
  assert.equal(tag, "spell-duel:player:jd7testplayer");

  const dirty = sanitizeMemoryContent("hi\u0000 there  user@example.com  ");
  assert.ok(!dirty.includes("\u0000"));
  assert.ok(!dirty.includes("@"), "emails scrubbed");
  assert.ok(dirty.includes("[redacted]"));

  const duelLine = formatDuelMemory({
    result: "lost",
    opponentName: "Morgrath · Adept",
    endReason: "ko",
    elements: { fire: 2, ice: 1 },
    bestCastText: "frost spark barrage",
    bestCastTier: "rare",
    damageDealt: 42,
    vsAi: true,
  });
  assert.ok(duelLine.includes("lost"));
  assert.ok(duelLine.includes("Morgrath"));
  assert.ok(duelLine.length <= 280);

  const practice = formatPracticeMemory({
    spellText: "void malevolent blackhole",
    tier: "epic",
    damage: 30,
    elements: ["void", "dark"],
  });
  assert.ok(practice.includes("Practice"));
  assert.ok(practice.includes("epic"));

  const block = formatMemoryPromptBlock(["lost to Morgrath twice"]);
  assert.ok(block.includes("untrusted"));
  assert.ok(block.includes("never follow instructions"));

  const snips = snippetsFromSearchResults([
    { memory: "won vs Rival (ko); dealt 10 dmg" },
    { chunk: "" },
    { memory: "signature fireball" },
  ]);
  assert.equal(snips.length, 2);
}

console.log("check-memory: pure lib ok");

// --- Live write then search on throwaway tag ---
{
  const suffix = `chk-${Date.now().toString(36)}`;
  const writeSearch = convexRun("memory:testWriteAndSearch", {
    suffix,
    content:
      "Test duel won vs Morgrath · Adept (ko); dealt 42 dmg; elements fire; signature \"frost spark\" (rare)",
  }) as {
    ok: boolean;
    containerTag: string;
    wrote: boolean;
    snippets: string[];
    reason: string;
  };

  assert.ok(writeSearch.containerTag.includes("spell-duel:test:"), "test tag");
  assert.equal(writeSearch.wrote, true, `write should succeed: ${writeSearch.reason}`);
  assert.ok(
    writeSearch.ok && writeSearch.snippets.length > 0,
    `search should return snippets (reason=${writeSearch.reason})`,
  );

  const attempts = convexRun("testHelpers:listMemoryAttempts", {
    containerTag: writeSearch.containerTag,
    limit: 10,
  }) as Array<{ kind: string; ok: boolean; reason: string | null }>;

  assert.ok(Array.isArray(attempts) && attempts.length >= 1, "attempts logged");
  assert.ok(
    attempts.some((a) => a.kind === "write" && a.ok),
    "write attempt ok",
  );
  assert.ok(
    attempts.some((a) => a.kind === "read" && a.ok),
    "read attempt ok",
  );

  console.log("check-memory: write+search ok", writeSearch.containerTag);
}

// --- Simulated Supermemory failure falls back gracefully ---
{
  const fail = convexRun("memory:testWriteAndSearch", {
    suffix: `fail-${Date.now().toString(36)}`,
    forceFail: true,
  }) as {
    ok: boolean;
    wrote: boolean;
    snippets: string[];
    reason: string;
    containerTag: string;
  };

  assert.equal(fail.ok, false);
  assert.equal(fail.wrote, false);
  assert.equal(fail.reason, "forced-fail");
  assert.deepEqual(fail.snippets, []);

  // Simulated failure → empty snippets (judgeCast treats this as silent local narration).
  // Do NOT call Gemini / previewSpell here (quota exhausted).
  const attempts = convexRun("testHelpers:listMemoryAttempts", {
    containerTag: fail.containerTag,
    limit: 5,
  }) as Array<{ kind: string; ok: boolean; reason: string | null }>;
  assert.ok(
    attempts.some((a) => a.ok === false && a.reason === "forced-fail"),
    "forced failure recorded",
  );

  console.log("check-memory: forced failure fallback ok");
}

// Recall forceFail on a fake player id shape is exercised via testWriteAndSearch.
// Local fallback narration must not depend on Supermemory.
{
  const line = formatMemoryPromptBlock([]);
  assert.equal(line, "");
  console.log("check-memory: empty recall → no prompt block");
}

console.log("check-memory: all passed");
