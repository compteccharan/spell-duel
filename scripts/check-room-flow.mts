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

async function waitApplied(
  code: string,
  guestId: string,
  previousCastAt: number | null,
  timeoutMs = 20_000,
) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const snap = await client.query(api.rooms.getRoom, { code, guestId });
    assert.ok(snap?.duel, "duel present while waiting");
    if (!snap!.duel!.pendingCastId) {
      const castAt = snap!.lastCast?.createdAt ?? null;
      if (castAt != null && castAt !== previousCastAt) {
        return snap!;
      }
      // Fizzle or apply with no lastCast yet — still cleared pending.
      if (snap!.duel!.status === "finished") return snap!;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  assert.fail("timed out waiting for judgement apply");
}

const hostId = guest("host");
const foeId = guest("foe");
const thirdId = guest("third");
const renameId = guest("rename");
const runTag = crypto.randomUUID().slice(0, 8);
const hostName = `HostFlow-${runTag}`;
const foeName = `FoeFlow-${runTag}`;
const thirdName = `Third-${runTag}`;
const strong = "fire ice bolt shadow arcane";

// Uniqueness: two players claiming the same name in one run → " #NN" on the second.
{
  const shared = `Shared-${runTag}`;
  const uniq1 = guest("uniq1");
  const uniq2 = guest("uniq2");
  const room1 = await client.mutation(api.rooms.createRoom, {
    guestId: uniq1,
    displayName: shared,
  });
  const snap1 = await client.query(api.rooms.getRoom, {
    code: room1.code,
    guestId: uniq1,
  });
  assert.equal(snap1!.host!.displayName, shared, "first claimant keeps bare name");
  const room2 = await client.mutation(api.rooms.createRoom, {
    guestId: uniq2,
    displayName: shared,
  });
  const snap2 = await client.query(api.rooms.getRoom, {
    code: room2.code,
    guestId: uniq2,
  });
  assert.notEqual(
    snap2!.host!.displayName,
    shared,
    "second claimant must be uniquified",
  );
  assert.ok(
    snap2!.host!.displayName.startsWith(`${shared} #`),
    `expected "${shared} #NN", got ${snap2!.host!.displayName}`,
  );
  // Re-saving the assigned unique name must not stack another suffix.
  await client.mutation(api.rooms.createRoom, {
    guestId: uniq2,
    displayName: snap2!.host!.displayName,
  });
  const snap2b = await client.query(api.rooms.getRoom, {
    code: room2.code,
    guestId: uniq2,
  });
  assert.equal(
    snap2b!.host!.displayName,
    snap2!.host!.displayName,
    "re-saving own unique name must not re-suffix",
  );
}

// Explicit lobby create can rename (including back to a chosen default).
const renameA = `RenameA-${runTag}`;
const renameB = `RenameB-${runTag}`;
await client.mutation(api.rooms.createRoom, {
  guestId: renameId,
  displayName: renameA,
});
const renamed = await client.mutation(api.rooms.createRoom, {
  guestId: renameId,
  displayName: renameB,
});
const renameSnap = await client.query(api.rooms.getRoom, {
  code: renamed.code,
  guestId: renameId,
});
assert.equal(
  renameSnap!.host!.displayName,
  renameB,
  "explicit create can change display name",
);

const created = await client.mutation(api.rooms.createRoom, {
  guestId: hostId,
  displayName: hostName,
});
assert.ok(created.code?.length === 5, "createRoom returns a 5-char code");
const code = created.code;

const joined = await client.mutation(api.rooms.joinRoom, {
  code,
  guestId: foeId,
  displayName: foeName,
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
      displayName: thirdName,
      explicit: true,
    }),
  "full",
);

let snap = await client.query(api.rooms.getRoom, { code, guestId: hostId });
assert.ok(snap?.duel?.status === "active", "duel starts on join");
assert.equal(snap!.duel!.player1Hp, 180, "start HP is 180");
assert.equal(snap!.duel!.player2Hp, 180);
assert.equal(snap!.duel!.turnPlayerId, snap!.host!.playerId);
assert.ok(snap!.duel!.turnDeadline, "turn deadline armed");
assert.equal(
  snap!.challenger!.displayName,
  foeName,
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

// Host casts → pending → apply (poll getRoom).
let previousCastAt: number | null = snap!.lastCast?.createdAt ?? null;
const pendingResult = await client.mutation(api.rooms.castInRoom, {
  roomCode: code,
  guestId: hostId,
  text: `${strong} opener`,
});
assert.equal(pendingResult.pending, true);
assert.ok(pendingResult.spellId, "spellId returned");

snap = await client.query(api.rooms.getRoom, { code, guestId: hostId });
assert.ok(snap!.duel!.pendingCastId, "pending cast locks duel");

// Wrong-turn / double-cast while pending rejected.
await expectReject(
  "cast while pending",
  () =>
    client.mutation(api.rooms.castInRoom, {
      roomCode: code,
      guestId: hostId,
      text: "another",
    }),
  "judged",
);
await expectReject(
  "opponent during pending",
  () =>
    client.mutation(api.rooms.castInRoom, {
      roomCode: code,
      guestId: foeId,
      text: strong,
    }),
  "judged",
);

snap = await waitApplied(code, hostId, previousCastAt);
assert.equal(snap.duel!.pendingCastId, null);
assert.ok(snap.lastCast, "last cast after apply");
assert.ok(snap.lastCast!.tier, "tier recorded");
assert.ok(snap.lastCast!.narration, "narration recorded");
assert.ok(snap.lastCast!.damage > 0, "damage applied");
assert.ok(
  snap.duel!.player1Hp < 180 || snap.duel!.player2Hp < 180,
  "HP reduced after apply",
);
assert.equal(
  snap.duel!.turnPlayerId,
  snap.challenger!.playerId,
  "turn switches after apply",
);

// Alternate casts until someone reaches 0 HP; HP never below 0.
let guard = 0;
while (snap!.duel!.status === "active") {
  assert.ok(guard++ < 80, "duel should finish within 80 casts");
  const turnId = snap!.duel!.turnPlayerId;
  const casterGuest =
    turnId === snap!.host!.playerId
      ? hostId
      : turnId === snap!.challenger!.playerId
        ? foeId
        : null;
  assert.ok(casterGuest, "turn player is in the room");

  previousCastAt = snap!.lastCast?.createdAt ?? null;
  await client.mutation(api.rooms.castInRoom, {
    roomCode: code,
    guestId: casterGuest!,
    text: `${strong} ${guard}`,
  });

  snap = await waitApplied(code, hostId, previousCastAt);
  assert.ok(snap?.duel, "duel still present");
  assert.ok(snap!.duel!.player1Hp >= 0, "player1Hp never below 0");
  assert.ok(snap!.duel!.player2Hp >= 0, "player2Hp never below 0");
  assert.equal(snap!.duel!.pendingCastId, null, "pending cleared");
}

assert.equal(snap!.duel!.status, "finished");
assert.ok(snap!.duel!.winnerId, "winner set");
assert.equal(snap!.duel!.endReason, "ko", "KO sets endReason ko");
assert.ok(
  snap!.duel!.player1Hp === 0 || snap!.duel!.player2Hp === 0,
  "someone at 0 HP",
);

const koWinnerId = snap!.duel!.winnerId!;
const koWinnerIsHost = koWinnerId === snap!.host!.playerId;
const koLoserGuest = koWinnerIsHost ? foeId : hostId;
const koWinnerGuest = koWinnerIsHost ? hostId : foeId;

// Loser leaves after KO: room closes, duel stays finished with endReason ko.
await client.mutation(api.rooms.leaveRoom, {
  roomCode: code,
  guestId: koLoserGuest,
});
const afterKoLeave = await client.query(api.rooms.getRoom, {
  code,
  guestId: koWinnerGuest,
});
assert.equal(afterKoLeave!.status, "closed");
assert.equal(afterKoLeave!.duel!.status, "finished");
assert.equal(afterKoLeave!.duel!.winnerId, koWinnerId, "KO winner unchanged");
assert.equal(
  afterKoLeave!.duel!.endReason,
  "ko",
  "leave after KO does not rewrite endReason",
);

// Fresh room for rematch + mid-duel forfeit checks.
const host2 = guest("host2");
const foe2 = guest("foe2");
const created2 = await client.mutation(api.rooms.createRoom, {
  guestId: host2,
  displayName: `HostFlow2-${runTag}`,
});
const code2 = created2.code;
await client.mutation(api.rooms.joinRoom, {
  code: code2,
  guestId: foe2,
  displayName: `FoeFlow2-${runTag}`,
  explicit: true,
});
snap = await client.query(api.rooms.getRoom, { code: code2, guestId: host2 });
assert.equal(snap!.duel!.status, "active");

// Finish once so rematch has a prior duel, then rematch.
guard = 0;
while (snap!.duel!.status === "active") {
  assert.ok(guard++ < 80, "second duel should finish within 80 casts");
  const turnId = snap!.duel!.turnPlayerId;
  const casterGuest =
    turnId === snap!.host!.playerId
      ? host2
      : turnId === snap!.challenger!.playerId
        ? foe2
        : null;
  assert.ok(casterGuest, "turn player is in the room");
  previousCastAt = snap!.lastCast?.createdAt ?? null;
  await client.mutation(api.rooms.castInRoom, {
    roomCode: code2,
    guestId: casterGuest!,
    text: `${strong} rematch-${guard}`,
  });
  snap = await waitApplied(code2, host2, previousCastAt);
}
assert.equal(snap!.duel!.endReason, "ko");
const finishedDuelId2 = snap!.duel!.duelId;

const rematchA = await client.mutation(api.rooms.rematch, {
  roomCode: code2,
  guestId: host2,
});
const rematchB = await client.mutation(api.rooms.rematch, {
  roomCode: code2,
  guestId: foe2,
});
assert.notEqual(rematchA.duelId, finishedDuelId2, "rematch starts a new duel");
assert.equal(
  rematchA.duelId,
  rematchB.duelId,
  "two quick rematch calls share one duel",
);
assert.equal(rematchB.reused, true);

snap = await client.query(api.rooms.getRoom, { code: code2, guestId: host2 });
assert.equal(snap!.duel!.status, "active");
assert.equal(snap!.duel!.duelId, rematchA.duelId);
assert.equal(snap!.duel!.player1Hp, 180);

// Mid-duel leave forfeits: opponent wins, room closes, endReason forfeit.
await client.mutation(api.rooms.leaveRoom, {
  roomCode: code2,
  guestId: host2,
});
const afterLeave = await client.query(api.rooms.getRoom, {
  code: code2,
  guestId: foe2,
});
assert.equal(afterLeave!.status, "closed");
assert.equal(afterLeave!.duel!.status, "finished");
assert.equal(
  afterLeave!.duel!.winnerId,
  afterLeave!.challenger!.playerId,
  "remaining player wins on forfeit",
);
assert.equal(
  afterLeave!.duel!.endReason,
  "forfeit",
  "mid-duel leave sets endReason forfeit",
);
assert.equal(
  afterLeave!.closedByPlayerId,
  afterLeave!.host!.playerId,
  "leaveRoom records closedByPlayerId",
);

console.log("check-room-flow: ok");
