/**
 * Timer / failure paths against a live Convex deployment (internal fns via CLI).
 * Requires CONVEX_URL (never reads .env files).
 * Run: CONVEX_URL=https://….convex.cloud node scripts/check-timer.mts
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { ConvexHttpClient } from "convex/browser";
import { ConvexError } from "convex/values";
import { api } from "../convex/_generated/api.js";
import { cacheKey } from "../convex/lib/scoring.ts";

const url = process.env.CONVEX_URL?.trim();
if (!url) {
  console.log("check-timer: skipped (CONVEX_URL unset)");
  process.exit(0);
}

const client = new ConvexHttpClient(url);
const cwd = new URL("..", import.meta.url).pathname;

function guest(label: string): string {
  return `timer-${label}-${crypto.randomUUID()}`;
}

function errData(error: unknown): string {
  if (error instanceof ConvexError && typeof error.data === "string") {
    return error.data;
  }
  if (error instanceof Error) return error.message;
  return String(error);
}

function parseJsonObject(out: string): unknown {
  const start = out.indexOf("{");
  if (start < 0) return null;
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
    else if (c === "{") depth += 1;
    else if (c === "}") {
      depth -= 1;
      if (depth === 0) {
        return JSON.parse(out.slice(start, i + 1));
      }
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
  const parsed = parseJsonObject(out);
  if (parsed != null) return parsed;
  // Some mutations return nothing useful — allow empty / non-JSON.
  if (!out) return null;
  const asBool = out === "true" || out === "false" ? out === "true" : null;
  if (asBool != null) return asBool;
  return out;
}

async function expectReject(
  label: string,
  fn: () => Promise<unknown>,
  includes: string,
) {
  try {
    await fn();
    assert.fail(`${label}: expected rejection`);
  } catch (error) {
    const msg = errData(error);
    assert.ok(
      msg.toLowerCase().includes(includes.toLowerCase()),
      `${label}: expected "${includes}" in "${msg}"`,
    );
  }
}

async function openDuel() {
  const tag = crypto.randomUUID().slice(0, 8);
  const hostId = guest("host");
  const foeId = guest("foe");
  const created = await client.mutation(api.rooms.createRoom, {
    guestId: hostId,
    displayName: `TimerHost-${tag}`,
  });
  const code = created.code;
  await client.mutation(api.rooms.joinRoom, {
    code,
    guestId: foeId,
    displayName: `TimerFoe-${tag}`,
    explicit: true,
  });
  const snap = await client.query(api.rooms.getRoom, { code, guestId: hostId });
  assert.ok(snap?.duel?.status === "active", "duel active");
  return { hostId, foeId, code, duelId: snap!.duel!.duelId, snap: snap! };
}

// --- fizzleTurn passes the turn and records a fizzled row ---
{
  const { hostId, foeId, code, duelId, snap } = await openDuel();
  const counter = snap.duel!.turnCounter ?? 0;
  const turnBefore = snap.duel!.turnPlayerId;

  const fizzle = convexRun("judgement:fizzleTurn", {
    duelId,
    turnCounter: counter,
  }) as { ok?: boolean; abandoned?: boolean };
  assert.equal(fizzle.ok, true, "fizzleTurn ok");
  assert.notEqual(fizzle.abandoned, true, "single fizzle does not abandon");

  const after = await client.query(api.rooms.getRoom, { code, guestId: hostId });
  assert.ok(after?.duel, "duel still present");
  assert.equal(after!.duel!.status, "active");
  assert.notEqual(
    after!.duel!.turnPlayerId,
    turnBefore,
    "fizzle passes the turn",
  );
  assert.equal(
    after!.lastCast?.status,
    "fizzled",
    "fizzle records a fizzled spell row",
  );
  assert.equal(after!.duel!.turnCounter, counter + 1);
  // Keep room open for next checks — leave so we don't leak; fresh rooms below.
  await client.mutation(api.rooms.leaveRoom, { roomCode: code, guestId: hostId });
  void foeId;
}

// --- 6 consecutive fizzles abandon the duel and close the room ---
{
  const { hostId, code, duelId, snap } = await openDuel();
  let counter = snap.duel!.turnCounter ?? 0;
  let abandoned = false;
  for (let i = 0; i < 6; i++) {
    const result = convexRun("judgement:fizzleTurn", {
      duelId,
      turnCounter: counter,
    }) as { ok?: boolean; abandoned?: boolean };
    assert.equal(result.ok, true, `fizzle ${i + 1} ok`);
    if (result.abandoned) {
      abandoned = true;
      assert.equal(i, 5, "abandon on 6th consecutive fizzle");
      break;
    }
    counter += 1;
  }
  assert.ok(abandoned, "6 fizzles abandon");

  const after = await client.query(api.rooms.getRoom, { code, guestId: hostId });
  assert.equal(after!.status, "closed", "abandoned room stays closed");
  assert.equal(after!.duel!.status, "finished");
  assert.equal(after!.duel!.endReason, "abandoned");
  assert.equal(after!.duel!.winnerId, null);
}

// --- watchdogPendingCast applies fallback; later applyJudgement is idempotent ---
{
  const { hostId, code, duelId } = await openDuel();
  const created = convexRun("testHelpers:createStuckPendingCast", {
    duelId,
    text: "fire ice bolt",
  }) as { ok?: boolean; spellId?: string };
  assert.equal(created.ok, true, "stuck pending created");
  assert.ok(created.spellId, "spellId returned");

  const pendingSnap = await client.query(api.rooms.getRoom, {
    code,
    guestId: hostId,
  });
  assert.ok(pendingSnap!.duel!.pendingCastId, "pending lock set");

  const watched = convexRun("judgement:watchdogPendingCast", {
    spellId: created.spellId,
  }) as { ok?: boolean; damage?: number; idempotent?: boolean };
  assert.equal(watched.ok, true, "watchdog applied");
  assert.ok(
    typeof watched.damage === "number" && watched.damage > 0,
    "watchdog applied damage",
  );

  const appliedSnap = await client.query(api.rooms.getRoom, {
    code,
    guestId: hostId,
  });
  assert.equal(appliedSnap!.duel!.pendingCastId, null, "pending cleared");
  assert.ok(appliedSnap!.lastCast, "last cast present");
  assert.notEqual(appliedSnap!.lastCast!.status, "pending");

  const second = convexRun("judgement:applyJudgement", {
    spellId: created.spellId,
    tier: "epic",
    multiplier: 1,
    narration: "should not overwrite",
    fromCache: false,
  }) as { ok?: boolean; idempotent?: boolean };
  assert.equal(second.ok, true, "second apply ok");
  assert.equal(second.idempotent, true, "second apply is idempotent no-op");

  await client.mutation(api.rooms.leaveRoom, {
    roomCode: code,
    guestId: hostId,
  });
}

// --- castInRoom after turnDeadline rejected with "Too slow" ---
{
  const { hostId, code, duelId } = await openDuel();
  const forced = convexRun("testHelpers:setTurnDeadlinePast", { duelId }) as {
    ok?: boolean;
  };
  assert.equal(forced.ok, true, "deadline forced into past");

  await expectReject(
    "cast after deadline",
    () =>
      client.mutation(api.rooms.castInRoom, {
        roomCode: code,
        guestId: hostId,
        text: "fire ice bolt",
      }),
    "Too slow",
  );

  await client.mutation(api.rooms.leaveRoom, {
    roomCode: code,
    guestId: hostId,
  });
}

// --- judgements cache must store {opponent}, never a prior foe display name ---
{
  const tag = crypto.randomUUID().slice(0, 8);
  const hostWanted = `CacheHost-${tag}`;
  const attackerWanted = `Attacker-${tag}`;
  const spellText = `cacheleak spark ${crypto.randomUUID().slice(0, 8)}`;
  const key = cacheKey(spellText);
  assert.ok(key, "cache key non-empty");
  convexRun("testHelpers:deleteJudgementByKey", { normalizedKey: key });

  const hostId = guest("cache-host");
  const foeId = guest("cache-foe");
  const created = await client.mutation(api.rooms.createRoom, {
    guestId: hostId,
    displayName: hostWanted,
  });
  const code = created.code;
  await client.mutation(api.rooms.joinRoom, {
    code,
    guestId: foeId,
    displayName: attackerWanted,
    explicit: true,
  });
  const snap = await client.query(api.rooms.getRoom, { code, guestId: hostId });
  assert.ok(snap?.duel?.status === "active", "cache-leak duel active");
  const duelId = snap!.duel!.duelId;
  const hostName = snap!.host!.displayName;
  const attacker = snap!.challenger!.displayName;

  const stuck = convexRun("testHelpers:createStuckPendingCast", {
    duelId,
    text: spellText,
  }) as { ok?: boolean; spellId?: string };
  assert.equal(stuck.ok, true, "cache-leak pending created");
  assert.ok(stuck.spellId);

  // Narration uses the bare requested names; stored names may carry " #NN".
  // Server must still scrub stems into {opponent}/{caster} before caching.
  const applied = convexRun("judgement:applyJudgement", {
    spellId: stuck.spellId,
    tier: "rare",
    multiplier: 0.5,
    narration: `${hostWanted} blasted ${attackerWanted} with a cacheleak spark`,
    fromCache: false,
    cacheResult: true,
  }) as { ok?: boolean; narration?: string };
  assert.equal(applied.ok, true, "cache-leak apply ok");
  assert.ok(applied.narration, "first apply narration present");
  // This duel may show the foe name in the live line; the cache must not.

  const cached = convexRun("testHelpers:getJudgementByKey", {
    normalizedKey: key,
  }) as { narrationTemplate?: string } | null;
  assert.ok(cached, "judgement cache row present");
  assert.ok(
    cached!.narrationTemplate?.includes("{opponent}"),
    `cache template must contain {opponent}: ${cached!.narrationTemplate}`,
  );
  assert.ok(
    !cached!.narrationTemplate?.includes(attackerWanted),
    `cache template must not contain ${attackerWanted}: ${cached!.narrationTemplate}`,
  );
  assert.ok(
    !cached!.narrationTemplate?.includes(attacker),
    `cache template must not contain stored foe ${attacker}: ${cached!.narrationTemplate}`,
  );
  assert.ok(
    !cached!.narrationTemplate?.includes(hostWanted) ||
      cached!.narrationTemplate?.includes("{caster}"),
    `cache template should map caster: ${cached!.narrationTemplate}`,
  );
  void hostName;

  // Practice cast of the same spell must not surface AttackerName.
  const practice = await client.mutation(api.spells.castSpell, {
    text: spellText,
    player: `practice-${crypto.randomUUID()}`,
    guestId: guest("practice"),
    displayName: `PracticeCaster-${tag}`,
  });
  let practiceNarration: string | null = null;
  for (let i = 0; i < 40; i++) {
    const row = await client.query(api.judgement.getSpell, {
      spellId: practice.spellId,
    });
    if (row && row.status === "applied") {
      practiceNarration = row.narration;
      break;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  assert.ok(practiceNarration, "practice cast applied");
  assert.ok(
    !practiceNarration!.includes(attackerWanted),
    `practice narration must not leak ${attackerWanted}: ${practiceNarration}`,
  );
  assert.ok(
    !practiceNarration!.includes(attacker),
    `practice narration must not leak ${attacker}: ${practiceNarration}`,
  );

  // Second room opponent must not see AttackerName from cache.
  const host2 = guest("cache-host2");
  const foe2 = guest("cache-foe2");
  const created2 = await client.mutation(api.rooms.createRoom, {
    guestId: host2,
    displayName: `CacheHost2-${tag}`,
  });
  await client.mutation(api.rooms.joinRoom, {
    code: created2.code,
    guestId: foe2,
    displayName: `OtherRival-${tag}`,
    explicit: true,
  });
  const snap2 = await client.query(api.rooms.getRoom, {
    code: created2.code,
    guestId: host2,
  });
  const stuck2 = convexRun("testHelpers:createStuckPendingCast", {
    duelId: snap2!.duel!.duelId,
    text: spellText,
  }) as { ok?: boolean; spellId?: string };
  assert.equal(stuck2.ok, true);
  const applied2 = convexRun("judgement:applyJudgement", {
    spellId: stuck2.spellId,
    tier: "rare",
    multiplier: 0.5,
    narration: cached!.narrationTemplate,
    fromCache: true,
    cacheResult: true,
  }) as { ok?: boolean; narration?: string };
  assert.equal(applied2.ok, true);
  const otherRival = snap2!.challenger!.displayName;
  assert.ok(
    !applied2.narration?.includes(attacker),
    `second room narration must not leak ${attacker}: ${applied2.narration}`,
  );
  assert.ok(
    !applied2.narration?.includes(attackerWanted),
    `second room narration must not leak ${attackerWanted}: ${applied2.narration}`,
  );
  assert.ok(
    applied2.narration?.includes(otherRival),
    `second narration must use ${otherRival}: ${applied2.narration}`,
  );

  await client.mutation(api.rooms.leaveRoom, {
    roomCode: code,
    guestId: hostId,
  });
  await client.mutation(api.rooms.leaveRoom, {
    roomCode: created2.code,
    guestId: host2,
  });
}

console.log("check-timer: ok");
