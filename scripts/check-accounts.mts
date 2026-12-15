/**
 * Account / identity checks against a live Convex deployment.
 * Uses `npx convex run --identity` for signed-in paths.
 * Requires CONVEX_URL (never reads .env files).
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { ConvexHttpClient } from "convex/browser";
import { ConvexError } from "convex/values";
import { api } from "../convex/_generated/api.js";

const url = process.env.CONVEX_URL?.trim();
if (!url) {
  console.log("check-accounts: skipped (CONVEX_URL unset)");
  process.exit(0);
}

const client = new ConvexHttpClient(url);
const cwd = new URL("..", import.meta.url).pathname;

function guest(label: string): string {
  return `acct-${label}-${crypto.randomUUID()}`;
}

function subject(): string {
  return `test|${crypto.randomUUID()}`;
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
  if (start < 0) {
    const arr = out.indexOf("[");
    if (arr < 0) return null;
    // fall through for objects only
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
    else if (c === "{") depth += 1;
    else if (c === "}") {
      depth -= 1;
      if (depth === 0) return JSON.parse(out.slice(start, i + 1));
    }
  }
  return null;
}

function convexRun(
  fn: string,
  args: Record<string, unknown>,
  identity?: Record<string, unknown>,
): unknown {
  const argsJson = JSON.stringify(args);
  const cmd = ["convex", "run", fn, argsJson];
  if (identity) {
    cmd.push("--identity", JSON.stringify(identity));
  }
  const result = spawnSync("npx", cmd, {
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
  if (!out) return null;
  return out;
}

function convexRunExpectFail(
  fn: string,
  args: Record<string, unknown>,
  identity: Record<string, unknown>,
  includes: string,
) {
  const argsJson = JSON.stringify(args);
  const result = spawnSync(
    "npx",
    ["convex", "run", fn, argsJson, "--identity", JSON.stringify(identity)],
    { encoding: "utf8", env: process.env, cwd },
  );
  const msg = `${result.stderr || ""}\n${result.stdout || ""}`;
  assert.notEqual(result.status, 0, `${fn}: expected failure`);
  assert.ok(
    msg.toLowerCase().includes(includes.toLowerCase()),
    `${fn}: expected "${includes}" in "${msg}"`,
  );
}

// --- ensureAccount creates player from identity; sanitizes / uniquifies name ---
{
  const runTag = crypto.randomUUID().slice(0, 8);
  const baseName = `Ember ${runTag}`;
  const sub = subject();
  const id = { subject: sub, name: `  Ember\u0000  ${runTag}  ` };
  const created = convexRun("players:ensureAccount", {}, id) as {
    playerId: string;
    created: boolean;
  };
  assert.equal(created.created, true);
  const row = convexRun("testHelpers:getPlayerByWorkos", {
    workosUserId: sub,
  }) as { displayName: string; nameLower: string; wins: number };
  assert.ok(row);
  assert.equal(row.displayName, baseName);
  assert.equal(row.nameLower, baseName.toLowerCase());

  // Second call with the same name must not re-suffix the owner's name.
  const again = convexRun(
    "players:ensureAccount",
    { displayName: baseName },
    id,
  ) as { created: boolean };
  assert.equal(again.created, false);
  const rowAgain = convexRun("testHelpers:getPlayerByWorkos", {
    workosUserId: sub,
  }) as { displayName: string };
  assert.equal(
    rowAgain.displayName,
    baseName,
    "re-saving own name must keep bare name",
  );

  // Collision: another subject wants same name → " #NN" suffix.
  const sub2 = subject();
  const id2 = { subject: sub2, name: baseName };
  convexRun("players:ensureAccount", {}, id2);
  const row2 = convexRun("testHelpers:getPlayerByWorkos", {
    workosUserId: sub2,
  }) as { displayName: string; nameLower: string };
  assert.notEqual(row2.displayName, baseName);
  assert.ok(
    row2.displayName.startsWith(`${baseName} #`),
    `unique suffix: ${row2.displayName}`,
  );
  assert.match(row2.displayName, / #\d{2}$/);

  // First player re-saving again still keeps the bare name (exclude self).
  convexRun("players:ensureAccount", { displayName: baseName }, id);
  const rowStill = convexRun("testHelpers:getPlayerByWorkos", {
    workosUserId: sub,
  }) as { displayName: string };
  assert.equal(rowStill.displayName, baseName);
}

// --- guest merge idempotent; cannot merge into two accounts ---
{
  const runTag = crypto.randomUUID().slice(0, 8);
  const guestId = guest("merge");
  await client.mutation(api.rooms.createRoom, {
    guestId,
    displayName: `MergeMe-${runTag}`,
  });
  const before = convexRun("testHelpers:getPlayerByGuest", { guestId }) as {
    playerId: string;
    displayName: string;
  };
  assert.ok(before);
  assert.equal(before.displayName, `MergeMe-${runTag}`);

  const sub = subject();
  const id = { subject: sub, name: `AccountOne-${runTag}` };
  convexRun("players:ensureAccount", {}, id);
  const m1 = convexRun("players:mergeGuest", { guestId }, id) as {
    ok: boolean;
    merged: boolean;
  };
  assert.equal(m1.ok, true);
  assert.equal(m1.merged, true);

  const m2 = convexRun("players:mergeGuest", { guestId }, id) as {
    ok: boolean;
    merged: boolean;
    reason?: string;
  };
  assert.equal(m2.ok, true);
  assert.equal(m2.merged, false);

  const account = convexRun("testHelpers:getPlayerByWorkos", {
    workosUserId: sub,
  }) as { mergedGuestIds: string[]; displayName: string };
  assert.ok(account.mergedGuestIds.includes(guestId));

  // Guest row removed after merge.
  const gone = convexRun("testHelpers:getPlayerByGuest", { guestId });
  assert.equal(gone, null);

  // Second account cannot claim the same guest.
  const subB = subject();
  const idB = { subject: subB, name: `AccountTwo-${runTag}` };
  convexRun("players:ensureAccount", {}, idB);
  convexRunExpectFail(
    "players:mergeGuest",
    { guestId },
    idB,
    "already merged",
  );
}

// --- signed-in mutations ignore a spoofed guestId ---
{
  const runTag = crypto.randomUUID().slice(0, 8);
  const spoofGuest = guest("spoof");
  await client.mutation(api.rooms.createRoom, {
    guestId: spoofGuest,
    displayName: `SpoofGuest-${runTag}`,
  });
  const spoofRow = convexRun("testHelpers:getPlayerByGuest", {
    guestId: spoofGuest,
  }) as { playerId: string };

  const sub = subject();
  const id = { subject: sub, name: `RealWizard-${runTag}` };
  convexRun("players:ensureAccount", {}, id);

  const created = convexRun(
    "rooms:createRoom",
    { guestId: spoofGuest, displayName: "Ignored" },
    id,
  ) as { code: string };
  const snap = await client.query(api.rooms.getRoom, {
    code: created.code,
    guestId: spoofGuest,
  });
  // Without auth, guest query sees spoof guest — not seated in RealWizard's room.
  assert.equal(snap?.yourPlayerId, null);

  // Auth host is the account, not the spoofed guest player.
  const authSnap = convexRun(
    "rooms:getRoom",
    { code: created.code, guestId: spoofGuest },
    id,
  ) as { yourPlayerId: string | null; host: { playerId: string } };
  assert.ok(authSnap.yourPlayerId);
  assert.notEqual(authSnap.host.playerId, spoofRow.playerId);
  assert.equal(authSnap.yourPlayerId, authSnap.host.playerId);
}

// --- stats apply once per duel (second apply is a no-op) ---
{
  const runTag = crypto.randomUUID().slice(0, 8);
  const hostId = guest("stat-host");
  const foeId = guest("stat-foe");
  const created = await client.mutation(api.rooms.createRoom, {
    guestId: hostId,
    displayName: `StatHost-${runTag}`,
  });
  await client.mutation(api.rooms.joinRoom, {
    code: created.code,
    guestId: foeId,
    displayName: `StatFoe-${runTag}`,
    explicit: true,
  });
  const snap = await client.query(api.rooms.getRoom, {
    code: created.code,
    guestId: hostId,
  });
  assert.ok(snap?.duel?.duelId);
  const duelId = snap!.duel!.duelId;

  const hostBefore = convexRun("testHelpers:getPlayerByGuest", {
    guestId: hostId,
  }) as { wins: number; matchesPlayed: number };

  const finish = convexRun("testHelpers:forceFinishDuelKo", {
    duelId,
    winnerIsPlayer1: true,
  }) as { applied: boolean; secondApplied: boolean };
  assert.equal(finish.applied, true);
  assert.equal(finish.secondApplied, false);

  const hostAfter = convexRun("testHelpers:getPlayerByGuest", {
    guestId: hostId,
  }) as { wins: number; matchesPlayed: number; losses: number };
  assert.equal(hostAfter.wins, (hostBefore.wins ?? 0) + 1);
  assert.equal(hostAfter.matchesPlayed, (hostBefore.matchesPlayed ?? 0) + 1);

  // Explicit second apply via players:applyDuelStats
  const again = convexRun("players:applyDuelStats", { duelId }) as {
    applied: boolean;
  };
  assert.equal(again.applied, false);

  const hostFinal = convexRun("testHelpers:getPlayerByGuest", {
    guestId: hostId,
  }) as { wins: number; matchesPlayed: number };
  assert.equal(hostFinal.wins, hostAfter.wins);
  assert.equal(hostFinal.matchesPlayed, hostAfter.matchesPlayed);

  const profile = await client.query(api.players.getProfile, {
    guestId: hostId,
  });
  assert.ok(profile);
  assert.equal(profile!.wins, hostAfter.wins);
  assert.ok(profile!.matches.length >= 1);
}

// --- display name too short rejected to Wizard on ensure path ---
{
  const sub = subject();
  const id = { subject: sub, name: "x" };
  convexRun("players:ensureAccount", {}, id);
  const row = convexRun("testHelpers:getPlayerByWorkos", {
    workosUserId: sub,
  }) as { displayName: string };
  // Fallback is "Wizard"; may carry " #NN" if that bare name is already taken.
  assert.ok(
    row.displayName === "Wizard" || /^Wizard #\d{2}$/.test(row.displayName),
    `short name should fall back to Wizard(+suffix), got ${row.displayName}`,
  );
  assert.notEqual(row.displayName, "x");
}

console.log("check-accounts: ok");
void errData;
