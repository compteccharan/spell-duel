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
  const start = out.lastIndexOf("{");
  const end = out.lastIndexOf("}");
  if (start < 0 || end <= start) {
    // Some mutations return nothing useful — allow empty / non-JSON.
    if (!out) return null;
    const asBool = out === "true" || out === "false" ? out === "true" : null;
    if (asBool != null) return asBool;
    return out;
  }
  return JSON.parse(out.slice(start, end + 1));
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
  const hostId = guest("host");
  const foeId = guest("foe");
  const created = await client.mutation(api.rooms.createRoom, {
    guestId: hostId,
    displayName: "TimerHost",
  });
  const code = created.code;
  await client.mutation(api.rooms.joinRoom, {
    code,
    guestId: foeId,
    displayName: "TimerFoe",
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

console.log("check-timer: ok");
