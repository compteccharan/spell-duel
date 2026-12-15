/**
 * Account / identity checks against a live Convex deployment.
 * Uses `npx convex run --identity` for signed-in paths.
 * Requires CONVEX_URL (never reads .env files).
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { ConvexHttpClient } from "convex/browser";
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

function parseJsonObject(out: string): unknown {
  const start = out.indexOf("{");
  if (start < 0) {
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
  // Bare numbers / booleans from internal queries.
  if (/^-?\d+(\.\d+)?$/.test(out)) return Number(out);
  if (out === "true") return true;
  if (out === "false") return false;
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

async function openDuel(label: string) {
  const runTag = crypto.randomUUID().slice(0, 8);
  const hostId = guest(`${label}-host`);
  const foeId = guest(`${label}-foe`);
  const created = await client.mutation(api.rooms.createRoom, {
    guestId: hostId,
    displayName: `H-${label}-${runTag}`,
  });
  await client.mutation(api.rooms.joinRoom, {
    code: created.code,
    guestId: foeId,
    displayName: `F-${label}-${runTag}`,
    explicit: true,
  });
  const snap = await client.query(api.rooms.getRoom, {
    code: created.code,
    guestId: hostId,
  });
  assert.ok(snap?.duel?.duelId, `${label}: duel started`);
  return {
    runTag,
    hostId,
    foeId,
    code: created.code,
    duelId: snap!.duel!.duelId,
    snap,
  };
}

// --- ensureAccount creates player from identity; does not rename existing ---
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

  // Explicit lobby rename via createRoom (ensureActorPlayer explicit).
  const lobbyName = `Lobby ${runTag}`;
  convexRun(
    "rooms:createRoom",
    { displayName: lobbyName, guestId: guest("ignored") },
    id,
  );
  const renamed = convexRun("testHelpers:getPlayerByWorkos", {
    workosUserId: sub,
  }) as { displayName: string };
  assert.equal(renamed.displayName, lobbyName);

  // ensureAccount again with WorkOS seed must NOT revert the lobby name.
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
    lobbyName,
    "ensureAccount must not overwrite an existing displayName",
  );

  // Collision: another subject wants same lobby name → " #NN" suffix on create.
  const sub2 = subject();
  const id2 = { subject: sub2, name: lobbyName };
  convexRun("players:ensureAccount", {}, id2);
  const row2 = convexRun("testHelpers:getPlayerByWorkos", {
    workosUserId: sub2,
  }) as { displayName: string; nameLower: string };
  assert.notEqual(row2.displayName, lobbyName);
  assert.ok(
    row2.displayName.startsWith(`${lobbyName} #`),
    `unique suffix: ${row2.displayName}`,
  );
  assert.match(row2.displayName, / #\d{2}$/);
}

// --- guest merge moves wins/damage/spells/history; claim is indexed ---
{
  const { runTag, hostId, foeId, code, duelId } = await openDuel("merge");
  const guestRow = convexRun("testHelpers:getPlayerByGuest", {
    guestId: hostId,
  }) as { playerId: string };

  // Seed an extra spell on the guest, then finish via real KO path.
  convexRun("testHelpers:seedAppliedSpell", {
    playerId: guestRow.playerId,
    text: `merge spark ${runTag}`,
    damage: 12,
    tier: "rare",
  });
  const spellsBefore = convexRun("testHelpers:countSpellsByPlayer", {
    playerId: guestRow.playerId,
  }) as number;
  assert.ok(spellsBefore >= 1);

  convexRun("testHelpers:setDuelHp", { duelId, player2Hp: 1 });
  const stuck = convexRun("testHelpers:createStuckPendingCast", {
    duelId,
    text: `ko merge ${runTag}`,
  }) as { ok: boolean; spellId: string };
  assert.equal(stuck.ok, true);
  const judged = convexRun("judgement:applyJudgement", {
    spellId: stuck.spellId,
    tier: "mythic",
    multiplier: 1,
    narration: "{caster} finished {opponent}",
    fromCache: false,
    cacheResult: false,
  }) as { ok: boolean };
  assert.equal(judged.ok, true);

  const guestAfterKo = convexRun("testHelpers:getPlayerByGuest", {
    guestId: hostId,
  }) as {
    wins: number;
    matchesPlayed: number;
    totalDamage: number;
    playerId: string;
  };
  assert.equal(guestAfterKo.wins, 1);
  assert.equal(guestAfterKo.matchesPlayed, 1);
  assert.ok(guestAfterKo.totalDamage > 0);
  const historyBefore = convexRun("testHelpers:countMatchHistoryByPlayer", {
    playerId: guestAfterKo.playerId,
  }) as number;
  assert.ok(historyBefore >= 1);

  const sub = subject();
  const id = { subject: sub, name: `AccountOne-${runTag}` };
  convexRun("players:ensureAccount", {}, id);
  const accountBefore = convexRun("testHelpers:getPlayerByWorkos", {
    workosUserId: sub,
  }) as { playerId: string; wins: number; totalDamage: number };

  const m1 = convexRun("players:mergeGuest", { guestId: hostId }, id) as {
    ok: boolean;
    merged: boolean;
  };
  assert.equal(m1.ok, true);
  assert.equal(m1.merged, true);

  const m2 = convexRun("players:mergeGuest", { guestId: hostId }, id) as {
    ok: boolean;
    merged: boolean;
    reason?: string;
  };
  assert.equal(m2.ok, true);
  assert.equal(m2.merged, false);

  const account = convexRun("testHelpers:getPlayerByWorkos", {
    workosUserId: sub,
  }) as {
    playerId: string;
    wins: number;
    matchesPlayed: number;
    totalDamage: number;
  };
  const claim = convexRun("testHelpers:getGuestMergeClaim", {
    guestId: hostId,
  }) as { accountId: string } | null;
  assert.ok(claim, "guestMerges claim should exist");
  assert.equal(claim!.accountId, account.playerId);
  assert.equal(account.wins, (accountBefore.wins ?? 0) + guestAfterKo.wins);
  assert.equal(account.matchesPlayed, guestAfterKo.matchesPlayed);
  assert.ok(
    account.totalDamage >= guestAfterKo.totalDamage,
    "merged account should carry guest damage",
  );

  const spellsOnAccount = convexRun("testHelpers:countSpellsByPlayer", {
    playerId: account.playerId,
  }) as number;
  assert.ok(
    spellsOnAccount >= spellsBefore,
    "guest spells should move to account",
  );
  const historyOnAccount = convexRun("testHelpers:countMatchHistoryByPlayer", {
    playerId: account.playerId,
  }) as number;
  assert.ok(
    historyOnAccount >= historyBefore,
    "match history should move to account",
  );

  // Guest row removed after merge.
  const gone = convexRun("testHelpers:getPlayerByGuest", { guestId: hostId });
  assert.equal(gone, null);

  // Room host ownership moved to account (indexed reassignment).
  const authSnap = convexRun(
    "rooms:getRoom",
    { code, guestId: foeId },
    id,
  ) as { host: { playerId: string }; yourPlayerId: string | null };
  assert.equal(authSnap.host.playerId, account.playerId);

  // Second account cannot claim the same guest (guestMerges index).
  const subB = subject();
  const idB = { subject: subB, name: `AccountTwo-${runTag}` };
  convexRun("players:ensureAccount", {}, idB);
  convexRunExpectFail(
    "players:mergeGuest",
    { guestId: hostId },
    idB,
    "already merged",
  );
}

// --- recreated guest after merge: same account remerges; other account rejected ---
{
  const runTag = crypto.randomUUID().slice(0, 8);
  const guestId = guest("remerge");
  await client.mutation(api.rooms.createRoom, {
    guestId,
    displayName: `Remerge-${runTag}`,
  });
  const guestRow = convexRun("testHelpers:getPlayerByGuest", {
    guestId,
  }) as { playerId: string };

  convexRun("testHelpers:seedAppliedSpell", {
    playerId: guestRow.playerId,
    text: `remerge first ${runTag}`,
    damage: 9,
    tier: "uncommon",
  });

  const sub = subject();
  const id = { subject: sub, name: `RemergeAcct-${runTag}` };
  convexRun("players:ensureAccount", {}, id);
  const first = convexRun("players:mergeGuest", { guestId }, id) as {
    ok: boolean;
    merged: boolean;
  };
  assert.equal(first.ok, true);
  assert.equal(first.merged, true);

  const accountAfterFirst = convexRun("testHelpers:getPlayerByWorkos", {
    workosUserId: sub,
  }) as {
    playerId: string;
    wins: number;
    totalDamage: number;
    matchesPlayed: number;
  };

  // Guest row gone; recreate with the same browser guest id (sign-out → guest play).
  assert.equal(
    convexRun("testHelpers:getPlayerByGuest", { guestId }),
    null,
  );
  const foeId = guest("remerge-foe");
  const created = await client.mutation(api.rooms.createRoom, {
    guestId,
    displayName: `Remerge2-${runTag}`,
  });
  await client.mutation(api.rooms.joinRoom, {
    code: created.code,
    guestId: foeId,
    displayName: `RemergeFoe-${runTag}`,
    explicit: true,
  });
  const snap = await client.query(api.rooms.getRoom, {
    code: created.code,
    guestId,
  });
  assert.ok(snap?.duel?.duelId, "remerge: duel started");
  const rematchDuelId = snap!.duel!.duelId;

  convexRun("testHelpers:seedAppliedSpell", {
    playerId: snap!.yourPlayerId!,
    text: `remerge second ${runTag}`,
    damage: 15,
    tier: "rare",
  });

  convexRun("testHelpers:setDuelHp", { duelId: rematchDuelId, player2Hp: 1 });
  const stuck = convexRun("testHelpers:createStuckPendingCast", {
    duelId: rematchDuelId,
    text: `ko remerge ${runTag}`,
  }) as { ok: boolean; spellId: string };
  assert.equal(stuck.ok, true);
  const judged = convexRun("judgement:applyJudgement", {
    spellId: stuck.spellId,
    tier: "mythic",
    multiplier: 1,
    narration: "{caster} finished {opponent}",
    fromCache: false,
    cacheResult: false,
  }) as { ok: boolean };
  assert.equal(judged.ok, true);

  const guestAfter = convexRun("testHelpers:getPlayerByGuest", {
    guestId,
  }) as {
    playerId: string;
    wins: number;
    matchesPlayed: number;
    totalDamage: number;
  };
  assert.equal(guestAfter.wins, 1);
  assert.ok(guestAfter.totalDamage > 0);

  const rematch = convexRun("players:mergeGuest", { guestId }, id) as {
    ok: boolean;
    merged: boolean;
    reason?: string;
  };
  assert.equal(rematch.ok, true);
  assert.equal(rematch.merged, true);
  assert.equal(rematch.reason, "remerged");

  const accountAfter = convexRun("testHelpers:getPlayerByWorkos", {
    workosUserId: sub,
  }) as {
    playerId: string;
    wins: number;
    matchesPlayed: number;
    totalDamage: number;
  };
  const rematchClaim = convexRun("testHelpers:getGuestMergeClaim", {
    guestId,
  }) as { accountId: string } | null;
  assert.ok(rematchClaim, "guestMerges claim should persist after remerge");
  assert.equal(rematchClaim!.accountId, accountAfter.playerId);
  assert.equal(
    accountAfter.wins,
    (accountAfterFirst.wins ?? 0) + guestAfter.wins,
  );
  assert.equal(
    accountAfter.matchesPlayed,
    (accountAfterFirst.matchesPlayed ?? 0) + guestAfter.matchesPlayed,
  );
  assert.ok(
    accountAfter.totalDamage > (accountAfterFirst.totalDamage ?? 0),
    "remerge should fold new guest damage into the same account",
  );
  assert.equal(
    convexRun("testHelpers:getPlayerByGuest", { guestId }),
    null,
  );

  // Recreate again; a different account still cannot claim this guestId.
  await client.mutation(api.rooms.createRoom, {
    guestId,
    displayName: `RemergeOther-${runTag}`,
  });
  const subOther = subject();
  const idOther = { subject: subOther, name: `RemergeOtherAcct-${runTag}` };
  convexRun("players:ensureAccount", {}, idOther);
  convexRunExpectFail(
    "players:mergeGuest",
    { guestId },
    idOther,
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

// --- self-duel merge: overlapping seats close duel as merged (no stats) ---
{
  const runTag = crypto.randomUUID().slice(0, 8);
  const sub = subject();
  const id = { subject: sub, name: `SelfMerge-${runTag}` };
  convexRun("players:ensureAccount", {}, id);
  const account = convexRun("testHelpers:getPlayerByWorkos", {
    workosUserId: sub,
  }) as {
    playerId: string;
    wins: number;
    matchesPlayed: number;
  };
  const winsBefore = account.wins ?? 0;
  const matchesBefore = account.matchesPlayed ?? 0;

  const created = convexRun(
    "rooms:createRoom",
    { guestId: guest("ignored"), displayName: `SelfMerge-${runTag}` },
    id,
  ) as { code: string };

  const guestId = guest("self-merge");
  await client.mutation(api.rooms.joinRoom, {
    code: created.code,
    guestId,
    displayName: `SelfGuest-${runTag}`,
    explicit: true,
  });
  const snap = await client.query(api.rooms.getRoom, {
    code: created.code,
    guestId,
  });
  assert.ok(snap?.duel?.duelId, "self-merge: duel started");
  const duelId = snap!.duel!.duelId;
  assert.equal(snap!.duel!.status, "active");

  const merged = convexRun("players:mergeGuest", { guestId }, id) as {
    ok: boolean;
    merged: boolean;
  };
  assert.equal(merged.ok, true);
  assert.equal(merged.merged, true);

  const duel = convexRun("testHelpers:getDuel", { duelId }) as {
    status: string;
    endReason: string | null;
    statsAppliedAt: number | null;
    player1Id: string;
    player2Id: string;
  };
  assert.equal(duel.status, "finished");
  assert.equal(duel.endReason, "merged");
  assert.ok(duel.statsAppliedAt != null, "merged duel marks stats applied");
  assert.notEqual(
    duel.player1Id,
    duel.player2Id,
    "merge must not collapse both seats onto one player id",
  );

  const room = convexRun("testHelpers:getRoomByCode", {
    code: created.code,
  }) as {
    status: string;
    hostPlayerId: string;
    challengerPlayerId: string | null;
  };
  assert.equal(room.status, "closed");
  assert.equal(room.hostPlayerId, account.playerId);
  assert.equal(room.challengerPlayerId, null);

  const accountAfter = convexRun("testHelpers:getPlayerByWorkos", {
    workosUserId: sub,
  }) as { wins: number; matchesPlayed: number };
  // Guest had no finished-match stats yet; merged duel must not add any.
  assert.equal(accountAfter.wins, winsBefore);
  assert.equal(accountAfter.matchesPlayed, matchesBefore);

  const statsAgain = convexRun("testHelpers:applyDuelStats", { duelId }) as {
    applied: boolean;
  };
  assert.equal(statsAgain.applied, false);

  assert.equal(
    convexRun("testHelpers:getPlayerByGuest", { guestId }),
    null,
  );
}

// --- KO via applyJudgementCore: stats once even if finish path re-run ---
{
  const { hostId, duelId } = await openDuel("ko");
  const hostBefore = convexRun("testHelpers:getPlayerByGuest", {
    guestId: hostId,
  }) as { wins: number; matchesPlayed: number };

  convexRun("testHelpers:setDuelHp", { duelId, player2Hp: 1 });
  const stuck = convexRun("testHelpers:createStuckPendingCast", {
    duelId,
    text: "ko path spark",
  }) as { ok: boolean; spellId: string };
  assert.equal(stuck.ok, true);

  const judged = convexRun("judgement:applyJudgement", {
    spellId: stuck.spellId,
    tier: "mythic",
    multiplier: 1,
    narration: "{caster} KO {opponent}",
    fromCache: false,
    cacheResult: false,
  }) as { ok: boolean };
  assert.equal(judged.ok, true);

  const hostAfter = convexRun("testHelpers:getPlayerByGuest", {
    guestId: hostId,
  }) as { wins: number; matchesPlayed: number };
  assert.equal(hostAfter.wins, (hostBefore.wins ?? 0) + 1);
  assert.equal(hostAfter.matchesPlayed, (hostBefore.matchesPlayed ?? 0) + 1);

  const again = convexRun("testHelpers:applyDuelStats", { duelId }) as {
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

// --- forfeit via leaveRoom: stats once ---
{
  const { hostId, foeId, code, duelId } = await openDuel("forfeit");
  const foeBefore = convexRun("testHelpers:getPlayerByGuest", {
    guestId: foeId,
  }) as { wins: number; matchesPlayed: number };

  await client.mutation(api.rooms.leaveRoom, {
    roomCode: code,
    guestId: hostId,
  });

  const foeAfter = convexRun("testHelpers:getPlayerByGuest", {
    guestId: foeId,
  }) as { wins: number; matchesPlayed: number };
  assert.equal(foeAfter.wins, (foeBefore.wins ?? 0) + 1);
  assert.equal(foeAfter.matchesPlayed, (foeBefore.matchesPlayed ?? 0) + 1);

  // Second leave / stats apply must not double-count.
  await client.mutation(api.rooms.leaveRoom, {
    roomCode: code,
    guestId: hostId,
  });
  const again = convexRun("testHelpers:applyDuelStats", { duelId }) as {
    applied: boolean;
  };
  assert.equal(again.applied, false);
  const foeFinal = convexRun("testHelpers:getPlayerByGuest", {
    guestId: foeId,
  }) as { wins: number; matchesPlayed: number };
  assert.equal(foeFinal.wins, foeAfter.wins);
  assert.equal(foeFinal.matchesPlayed, foeAfter.matchesPlayed);
}

// --- abandon via fizzleTurn: stats once (draw) ---
{
  const { hostId, foeId, duelId, snap } = await openDuel("abandon");
  const hostBefore = convexRun("testHelpers:getPlayerByGuest", {
    guestId: hostId,
  }) as { wins: number; losses: number; matchesPlayed: number };
  const foeBefore = convexRun("testHelpers:getPlayerByGuest", {
    guestId: foeId,
  }) as { wins: number; losses: number; matchesPlayed: number };

  let counter = snap.duel!.turnCounter ?? 0;
  let abandoned = false;
  for (let i = 0; i < 6; i++) {
    const result = convexRun("judgement:fizzleTurn", {
      duelId,
      turnCounter: counter,
    }) as { ok?: boolean; abandoned?: boolean };
    assert.equal(result.ok, true, `fizzle ${i + 1}`);
    if (result.abandoned) {
      abandoned = true;
      break;
    }
    counter += 1;
  }
  assert.ok(abandoned, "6 fizzles abandon");

  const hostAfter = convexRun("testHelpers:getPlayerByGuest", {
    guestId: hostId,
  }) as { wins: number; losses: number; matchesPlayed: number };
  const foeAfter = convexRun("testHelpers:getPlayerByGuest", {
    guestId: foeId,
  }) as { wins: number; losses: number; matchesPlayed: number };
  // Abandoned → draw: no win/loss bump, but matchesPlayed +1 each.
  assert.equal(hostAfter.wins, hostBefore.wins ?? 0);
  assert.equal(hostAfter.losses, hostBefore.losses ?? 0);
  assert.equal(hostAfter.matchesPlayed, (hostBefore.matchesPlayed ?? 0) + 1);
  assert.equal(foeAfter.matchesPlayed, (foeBefore.matchesPlayed ?? 0) + 1);

  const again = convexRun("testHelpers:applyDuelStats", { duelId }) as {
    applied: boolean;
  };
  assert.equal(again.applied, false);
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

// --- AI rival names are reserved; humans stay unique under that name ---
{
  const runTag = crypto.randomUUID().slice(0, 8);
  const rivalName = "Sylvara Tidewhisper";
  // Adept duel creates Sylvara's AI row first.
  await client.mutation(api.aiDuel.startAiDuel, {
    difficulty: "adept",
    guestId: guest("ai-reserve"),
    displayName: `VsAi-${runTag}`,
  });

  const g1 = guest("sylvara-1");
  const g2 = guest("sylvara-2");
  await client.mutation(api.players.ensureGuest, {
    guestId: g1,
    displayName: rivalName,
  });
  await client.mutation(api.players.ensureGuest, {
    guestId: g2,
    displayName: rivalName,
  });

  const row1 = convexRun("testHelpers:getPlayerByGuest", {
    guestId: g1,
  }) as { displayName: string };
  const row2 = convexRun("testHelpers:getPlayerByGuest", {
    guestId: g2,
  }) as { displayName: string };
  assert.notEqual(
    row1.displayName,
    rivalName,
    "AI rival name must be reserved for humans",
  );
  assert.notEqual(
    row2.displayName,
    rivalName,
    "AI rival name must be reserved for humans",
  );
  assert.notEqual(
    row1.displayName,
    row2.displayName,
    "two guests claiming an AI name must not collide",
  );
  assert.ok(
    row1.displayName.startsWith(`${rivalName} #`),
    `expected unique suffix, got ${row1.displayName}`,
  );
  assert.ok(
    row2.displayName.startsWith(`${rivalName} #`),
    `expected unique suffix, got ${row2.displayName}`,
  );
}

console.log("check-accounts: ok");
