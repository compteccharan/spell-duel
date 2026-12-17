/**
 * Leaderboard checks against the dev deployment.
 * AI rows stay off both boards, vs-AI does not change PvP order, and
 * wins-then-win-rate matches the index. No live Gemini calls.
 * Requires CONVEX_URL (never reads .env files).
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { ConvexHttpClient } from "convex/browser";
import { api } from "../convex/_generated/api.js";

const url = process.env.CONVEX_URL?.trim();
if (!url) {
  console.log("check-leaderboard: skipped (CONVEX_URL unset)");
  process.exit(0);
}

const client = new ConvexHttpClient(url);
const cwd = new URL("..", import.meta.url).pathname;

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
      if (depth === 0) return JSON.parse(out.slice(start, i + 1));
    }
  }
  return null;
}

function convexRun(fn: string, args: Record<string, unknown>): unknown {
  const result = spawnSync(
    "npx",
    ["convex", "run", fn, JSON.stringify(args)],
    { encoding: "utf8", env: process.env, cwd },
  );
  if (result.status !== 0) {
    throw new Error(
      `convex run ${fn} failed (${result.status}): ${result.stderr || result.stdout}`,
    );
  }
  const out = (result.stdout || "").trim();
  const parsed = parseJsonObject(out);
  if (parsed != null) return parsed;
  throw new Error(`convex run ${fn} returned no JSON: ${out}`);
}

type BoardRow = {
  rank: number;
  displayName: string;
  wins: number;
  losses: number;
  winRate: number;
  bestStreak: number;
};

type Board = { board: "pvp" | "ai"; rows: BoardRow[] };

type Seeded = {
  displayName: string;
};

type Fixture = {
  bravo: Seeded;
  alpha: Seeded;
  gamma: Seeded;
  aiOnly: Seeded;
  zero: Seeded;
  rival: Seeded;
};

function indexOfName(rows: BoardRow[], name: string): number {
  return rows.findIndex((row) => row.displayName === name);
}

const tag = crypto.randomUUID().slice(0, 8);
const base = Date.now() * 1000;

const fixture = convexRun("testHelpers:seedLeaderboardFixture", {
  tag,
  baseWins: base,
}) as Fixture;

const pvp = (await client.query(api.leaderboard.getLeaderboard, {
  board: "pvp",
})) as Board;
const ai = (await client.query(api.leaderboard.getLeaderboard, {
  board: "ai",
})) as Board;

assert.equal(pvp.board, "pvp");
assert.equal(ai.board, "ai");
assert.ok(pvp.rows.length <= 20, "pvp board is capped at 20");
assert.ok(ai.rows.length <= 20, "ai board is capped at 20");

const hidden = [fixture.rival.displayName, fixture.zero.displayName];
for (const name of hidden) {
  assert.equal(
    indexOfName(pvp.rows, name),
    -1,
    `${name} must not appear on the PvP board`,
  );
  assert.equal(
    indexOfName(ai.rows, name),
    -1,
    `${name} must not appear on the vs-AI board`,
  );
}

assert.equal(
  indexOfName(pvp.rows, fixture.aiOnly.displayName),
  -1,
  "vs-AI-only record must not enter the PvP ranking",
);
assert.equal(
  indexOfName(ai.rows, fixture.bravo.displayName),
  -1,
  "PvP-only record must not enter the vs-AI ranking",
);
assert.equal(
  indexOfName(ai.rows, fixture.gamma.displayName),
  -1,
  "PvP-only gamma must not enter the vs-AI ranking",
);

const bravoAt = indexOfName(pvp.rows, fixture.bravo.displayName);
const alphaAt = indexOfName(pvp.rows, fixture.alpha.displayName);
const gammaAt = indexOfName(pvp.rows, fixture.gamma.displayName);
assert.ok(bravoAt >= 0 && alphaAt >= 0 && gammaAt >= 0, "seeded PvP rows missing");
assert.ok(
  bravoAt < alphaAt,
  "more PvP wins rank above a shorter record even when that record has a huge AI win total",
);
assert.ok(
  alphaAt < gammaAt,
  "equal PvP wins: higher win rate ranks first",
);

const alphaRow = pvp.rows[alphaAt]!;
const gammaRow = pvp.rows[gammaAt]!;
const bravoRow = pvp.rows[bravoAt]!;
assert.equal(alphaRow.wins, base + 20);
assert.equal(alphaRow.losses, 0);
assert.equal(alphaRow.winRate, 100);
assert.equal(gammaRow.wins, base + 20);
assert.equal(gammaRow.winRate, 50);
assert.equal(bravoRow.bestStreak, 7);
assert.equal(bravoRow.wins, base + 40);

const alphaAi = indexOfName(ai.rows, fixture.alpha.displayName);
const aiOnlyAt = indexOfName(ai.rows, fixture.aiOnly.displayName);
assert.ok(alphaAi >= 0 && aiOnlyAt >= 0, "seeded vs-AI rows missing");
assert.ok(alphaAi < aiOnlyAt, "vs-AI board orders by aiWins, separate from PvP");
const alphaAiRow = ai.rows[alphaAi]!;
assert.equal(alphaAiRow.wins, base + 80);
assert.equal(alphaAiRow.losses, 1);
assert.notEqual(
  alphaAiRow.wins,
  alphaRow.wins,
  "vs-AI wins must not be the PvP win count",
);

// Real PvP KO writes the PvP index only. Real AI forfeit writes vs-AI only.
// Neither path calls Gemini (local applyJudgement / leave forfeit).
{
  const runTag = crypto.randomUUID().slice(0, 8);
  const hostId = `lb-host-${runTag}`;
  const foeId = `lb-foe-${runTag}`;
  const created = await client.mutation(api.rooms.createRoom, {
    guestId: hostId,
    displayName: `Host ${runTag}`,
  });
  await client.mutation(api.rooms.joinRoom, {
    code: created.code,
    guestId: foeId,
    displayName: `Foe ${runTag}`,
    explicit: true,
  });
  const snap = await client.query(api.rooms.getRoom, {
    code: created.code,
    guestId: hostId,
  });
  assert.ok(snap?.duel?.duelId);
  convexRun("testHelpers:setDuelHp", {
    duelId: snap!.duel!.duelId,
    player2Hp: 1,
  });
  const stuck = convexRun("testHelpers:createStuckPendingCast", {
    duelId: snap!.duel!.duelId,
    text: `board ko ${runTag}`,
  }) as { ok: boolean; spellId: string };
  assert.equal(stuck.ok, true);
  const judged = convexRun("judgement:applyJudgement", {
    spellId: stuck.spellId,
    tier: "common",
    multiplier: 1,
    narration: "{caster} ends the duel",
    fromCache: false,
    cacheResult: false,
  }) as { ok: boolean };
  assert.equal(judged.ok, true);

  const host = convexRun("testHelpers:getPlayerByGuest", {
    guestId: hostId,
  }) as {
    wins: number;
    losses: number;
    aiWins: number;
    aiLosses: number;
    pvpListed: boolean;
    aiListed: boolean;
  };
  assert.equal(host.wins, 1);
  assert.equal(host.losses, 0);
  assert.equal(host.aiWins, 0);
  assert.equal(host.aiLosses, 0);
  assert.equal(host.pvpListed, true);
  assert.equal(host.aiListed, false);

  const aiGuest = `lb-ai-${runTag}`;
  const started = await client.mutation(api.aiDuel.startAiDuel, {
    difficulty: "apprentice",
    guestId: aiGuest,
    displayName: `Sprout ${runTag}`,
  });
  assert.equal(started.aiRivalKey, "bramble");
  assert.equal(started.aiName, "Bramble the Moss Sprout");
  const aiSnap = await client.query(api.rooms.getRoom, {
    code: started.code,
    guestId: aiGuest,
  });
  assert.equal(aiSnap?.challenger?.displayName, "Bramble the Moss Sprout");
  await client.mutation(api.aiDuel.leaveAiDuel, {
    roomCode: started.code,
    guestId: aiGuest,
  });
  const after = convexRun("testHelpers:getPlayerByGuest", {
    guestId: aiGuest,
  }) as {
    wins: number;
    losses: number;
    aiWins: number;
    aiLosses: number;
    pvpListed: boolean;
    aiListed: boolean;
  };
  assert.equal(after.wins, 0);
  assert.equal(after.losses, 0);
  assert.equal(after.pvpListed, false);
  assert.equal(after.aiWins, 0);
  assert.equal(after.aiLosses, 1);
  assert.equal(after.aiListed, true);
}

console.log("check-leaderboard: ok");
