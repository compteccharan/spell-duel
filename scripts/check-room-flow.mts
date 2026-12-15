/**
 * End-to-end room flow against a live Convex deployment.
 * Requires CONVEX_URL (never reads .env files).
 * Run: CONVEX_URL=https://….convex.cloud node scripts/check-room-flow.mts
 */
import assert from "node:assert/strict";
import { ConvexHttpClient } from "convex/browser";
import { ConvexError } from "convex/values";
import { api } from "../convex/_generated/api.js";

const url = process.env.CONVEX_URL?.trim();
if (!url) {
  console.log("check-room-flow: skipped (CONVEX_URL unset)");
  process.exit(0);
}

const client = new ConvexHttpClient(url);

function guest(label: string): string {
  return `flow-${label}-${crypto.randomUUID()}`;
}

function errData(error: unknown): string {
  if (error instanceof ConvexError && typeof error.data === "string") {
    return error.data;
  }
  if (error instanceof Error) return error.message;
  return String(error);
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

const hostId = guest("host");
const foeId = guest("foe");
const thirdId = guest("third");
const renameId = guest("rename");
const strong = "fire ice bolt shadow arcane";

// Explicit lobby create can rename, including back to the default "Wizard".
await client.mutation(api.rooms.createRoom, {
  guestId: renameId,
  displayName: "CustomRename",
});
const renamed = await client.mutation(api.rooms.createRoom, {
  guestId: renameId,
  displayName: "Wizard",
});
const renameSnap = await client.query(api.rooms.getRoom, {
  code: renamed.code,
  guestId: renameId,
});
assert.equal(
  renameSnap!.host!.displayName,
  "Wizard",
  "explicit create can change name back to Wizard",
);

const created = await client.mutation(api.rooms.createRoom, {
  guestId: hostId,
  displayName: "HostFlow",
});
assert.ok(created.code?.length === 5, "createRoom returns a 5-char code");
const code = created.code;

const joined = await client.mutation(api.rooms.joinRoom, {
  code,
  guestId: foeId,
  displayName: "FoeFlow",
  explicit: true,
});
assert.equal(joined.role, "challenger");

// Automatic rejoin must not wipe a custom name when "Wizard" is passed.
const rejoined = await client.mutation(api.rooms.joinRoom, {
  code,
  guestId: foeId,
  displayName: "Wizard",
});
assert.equal(rejoined.role, "challenger");

await expectReject(
  "third guest",
  () =>
    client.mutation(api.rooms.joinRoom, {
      code,
      guestId: thirdId,
      displayName: "Third",
      explicit: true,
    }),
  "full",
);

let snap = await client.query(api.rooms.getRoom, { code, guestId: hostId });
assert.ok(snap?.duel?.status === "active", "duel starts on join");
assert.equal(snap!.duel!.player1Hp, 100);
assert.equal(snap!.duel!.player2Hp, 100);
assert.equal(snap!.duel!.turnPlayerId, snap!.host!.playerId);
assert.equal(
  snap!.challenger!.displayName,
  "FoeFlow",
  "auto-rejoin with Wizard preserves custom name",
);

// Non-turn cast rejected (challenger before host opens).
await expectReject(
  "non-turn cast",
  () =>
    client.mutation(api.rooms.castInRoom, {
      roomCode: code,
      guestId: foeId,
      text: strong,
    }),
  "not your turn",
);

// Alternate casts until someone reaches 0 HP; HP never below 0.
let guard = 0;
while (snap!.duel!.status === "active") {
  assert.ok(guard++ < 40, "duel should finish within 40 casts");
  const turnId = snap!.duel!.turnPlayerId;
  const casterGuest =
    turnId === snap!.host!.playerId
      ? hostId
      : turnId === snap!.challenger!.playerId
        ? foeId
        : null;
  assert.ok(casterGuest, "turn player is in the room");

  await client.mutation(api.rooms.castInRoom, {
    roomCode: code,
    guestId: casterGuest!,
    text: `${strong} ${guard}`,
  });

  snap = await client.query(api.rooms.getRoom, { code, guestId: hostId });
  assert.ok(snap?.duel, "duel still present");
  assert.ok(snap!.duel!.player1Hp >= 0, "player1Hp never below 0");
  assert.ok(snap!.duel!.player2Hp >= 0, "player2Hp never below 0");
}

assert.equal(snap!.duel!.status, "finished");
assert.ok(snap!.duel!.winnerId, "winner set");
assert.ok(
  snap!.duel!.player1Hp === 0 || snap!.duel!.player2Hp === 0,
  "someone at 0 HP",
);

const finishedDuelId = snap!.duel!.duelId;
const rematchA = await client.mutation(api.rooms.rematch, {
  roomCode: code,
  guestId: hostId,
});
const rematchB = await client.mutation(api.rooms.rematch, {
  roomCode: code,
  guestId: foeId,
});
assert.notEqual(rematchA.duelId, finishedDuelId, "rematch starts a new duel");
assert.equal(
  rematchA.duelId,
  rematchB.duelId,
  "two quick rematch calls share one duel",
);
assert.equal(rematchB.reused, true);

snap = await client.query(api.rooms.getRoom, { code, guestId: hostId });
assert.equal(snap!.duel!.status, "active");
assert.equal(snap!.duel!.duelId, rematchA.duelId);

// Mid-duel leave forfeits: opponent wins, room closes, closedByPlayerId set.
await client.mutation(api.rooms.leaveRoom, {
  roomCode: code,
  guestId: hostId,
});
const afterLeave = await client.query(api.rooms.getRoom, {
  code,
  guestId: foeId,
});
assert.equal(afterLeave!.status, "closed");
assert.equal(afterLeave!.duel!.status, "finished");
assert.equal(
  afterLeave!.duel!.winnerId,
  afterLeave!.challenger!.playerId,
  "remaining player wins on forfeit",
);
assert.equal(
  afterLeave!.closedByPlayerId,
  afterLeave!.host!.playerId,
  "leaveRoom records closedByPlayerId",
);

console.log("check-room-flow: ok");
