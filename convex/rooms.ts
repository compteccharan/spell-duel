import { mutation, query } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { ConvexError, v } from "convex/values";
import {
  START_HP,
  TURN_MS,
  baseDamage,
  echoKey,
  elementsForSpell,
} from "./lib/scoring";
import { isTier, type Tier } from "./lib/tiers";
import { isValidRoomCode, makeRoomCode } from "./lib/roomCode";

const MAX_CODE_ATTEMPTS = 12;
const DEFAULT_DISPLAY_NAME = "Wizard";

/*
 * Turn model: ALTERNATING — host first on the opening duel; rematch goes first
 * to the previous loser. Why not simultaneous? Two typists racing invites draws
 * and double-casts; Convex mutations are serializable so a turnPlayerId check
 * is trivial and fair.
 *
 * Casts are pending → AI judge action → applyJudgement. A 20s turnDeadline
 * fizzles the turn if the counter is unchanged; pending judgement pauses it.
 */

async function ensurePlayer(
  ctx: MutationCtx,
  guestId: string,
  displayName: string,
  opts?: { explicit?: boolean },
): Promise<Id<"players">> {
  const trimmedGuest = guestId.trim();
  if (!trimmedGuest || trimmedGuest.length > 80) {
    throw new ConvexError("Invalid guest id.");
  }
  const name = displayName.trim().slice(0, 40) || DEFAULT_DISPLAY_NAME;
  // Lobby create/join (explicit) may set or clear a custom name, including
  // back to the default. Automatic rejoin must not wipe a saved name.
  const explicit = opts?.explicit === true;

  const existing = await ctx.db
    .query("players")
    .withIndex("by_guestId", (q) => q.eq("guestId", trimmedGuest))
    .unique();

  if (existing) {
    if (explicit && existing.displayName !== name) {
      await ctx.db.patch(existing._id, { displayName: name });
    }
    return existing._id;
  }

  return await ctx.db.insert("players", {
    displayName: name,
    isGuest: true,
    guestId: trimmedGuest,
    createdAt: Date.now(),
  });
}

async function roomByCode(ctx: QueryCtx | MutationCtx, code: string) {
  const normalized = code.trim().toUpperCase();
  return await ctx.db
    .query("rooms")
    .withIndex("by_code", (q) => q.eq("code", normalized))
    .unique();
}

async function playerByGuest(
  ctx: QueryCtx | MutationCtx,
  guestId: string,
): Promise<Doc<"players"> | null> {
  return await ctx.db
    .query("players")
    .withIndex("by_guestId", (q) => q.eq("guestId", guestId.trim()))
    .unique();
}

function opponentId(
  duel: Doc<"duels">,
  casterId: Id<"players">,
): Id<"players"> {
  return duel.player1Id === casterId ? duel.player2Id : duel.player1Id;
}

async function startDuel(
  ctx: MutationCtx,
  room: Doc<"rooms">,
  turnPlayerId: Id<"players">,
): Promise<Id<"duels">> {
  if (!room.challengerPlayerId) {
    throw new ConvexError("Room is not ready.");
  }
  const now = Date.now();
  const turnCounter = 0;
  const turnDeadline = now + TURN_MS;
  const duelId = await ctx.db.insert("duels", {
    roomId: room._id,
    player1Id: room.hostPlayerId,
    player2Id: room.challengerPlayerId,
    isVsAi: false,
    status: "active",
    player1Hp: START_HP,
    player2Hp: START_HP,
    turnPlayerId,
    turnCounter,
    turnDeadline,
    startedAt: now,
  });
  await ctx.db.patch(room._id, {
    status: "ready",
    activeDuelId: duelId,
  });
  await ctx.scheduler.runAfter(TURN_MS, internal.judgement.fizzleTurn, {
    duelId,
    turnCounter,
  });
  return duelId;
}

/** Loser goes first. Finished duels always set winnerId (cast KO or leave forfeit). */
function rematchFirstPlayer(prev: Doc<"duels">): Id<"players"> {
  if (!prev.winnerId) {
    throw new ConvexError("Previous duel has no winner.");
  }
  return opponentId(prev, prev.winnerId);
}

type PlayerStats = {
  hp: number;
  casts: number;
  totalDamage: number;
  echoes: number;
  fizzles: number;
  highestTier: Tier | null;
  avgCastTimeMs: number | null;
  fastestCastTimeMs: number | null;
};

async function statsForPlayer(
  ctx: QueryCtx,
  duel: Doc<"duels">,
  playerId: Id<"players">,
): Promise<PlayerStats> {
  const rows = await ctx.db
    .query("spells")
    .withIndex("by_duelId_and_playerId", (q) =>
      q.eq("duelId", duel._id).eq("playerId", playerId),
    )
    .collect();

  let casts = 0;
  let totalDamage = 0;
  let echoes = 0;
  let fizzles = 0;
  let highest: Tier | null = null;
  const times: number[] = [];
  const order = [
    "common",
    "uncommon",
    "rare",
    "epic",
    "legendary",
    "mythic",
  ] as const;

  for (const s of rows) {
    if (s.status === "fizzled") {
      fizzles += 1;
      continue;
    }
    if (s.status === "pending") continue;
    casts += 1;
    totalDamage += s.damage;
    if (s.repeated) echoes += 1;
    if (s.castTimeMs != null) times.push(s.castTimeMs);
    if (s.tier && isTier(s.tier)) {
      if (!highest || order.indexOf(s.tier) > order.indexOf(highest)) {
        highest = s.tier;
      }
    }
  }

  const hp =
    duel.player1Id === playerId ? duel.player1Hp : duel.player2Hp;

  return {
    hp,
    casts,
    totalDamage,
    echoes,
    fizzles,
    highestTier: highest,
    avgCastTimeMs:
      times.length > 0
        ? Math.round(times.reduce((a, b) => a + b, 0) / times.length)
        : null,
    fastestCastTimeMs: times.length > 0 ? Math.min(...times) : null,
  };
}

/** Create a waiting room with a short shareable code. */
export const createRoom = mutation({
  args: {
    guestId: v.string(),
    displayName: v.string(),
  },
  handler: async (ctx, args) => {
    const hostPlayerId = await ensurePlayer(ctx, args.guestId, args.displayName, {
      explicit: true,
    });

    for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt++) {
      const code = makeRoomCode((max) => Math.floor(Math.random() * max));
      const collision = await ctx.db
        .query("rooms")
        .withIndex("by_code", (q) => q.eq("code", code))
        .unique();
      if (collision) continue;

      await ctx.db.insert("rooms", {
        code,
        hostPlayerId,
        status: "waiting",
        createdAt: Date.now(),
      });
      return { code };
    }

    throw new ConvexError("Could not allocate a room code. Try again.");
  },
});

/** Join an existing room by code; starts the duel when the second player arrives. */
export const joinRoom = mutation({
  args: {
    code: v.string(),
    guestId: v.string(),
    displayName: v.string(),
    // Lobby join sets true so a submitted name (incl. Wizard/empty→default)
    // updates the stored player. RoomScreen auto-rejoin omits / passes false.
    explicit: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const normalized = args.code.trim().toUpperCase();
    if (!isValidRoomCode(normalized)) {
      throw new ConvexError("Enter a valid 5-character room code.");
    }

    const room = await roomByCode(ctx, normalized);
    if (!room) {
      throw new ConvexError("Room not found.");
    }
    if (room.status === "closed") {
      throw new ConvexError("This room is closed.");
    }

    const explicit = args.explicit === true;

    // Cheap idempotent re-entry when RoomScreen mounts after Lobby already joined.
    const seated = await playerByGuest(ctx, args.guestId);
    if (seated && room.hostPlayerId === seated._id) {
      if (explicit) {
        await ensurePlayer(ctx, args.guestId, args.displayName, { explicit: true });
      }
      return { code: room.code, role: "host" as const };
    }
    if (seated && room.challengerPlayerId === seated._id) {
      if (explicit) {
        await ensurePlayer(ctx, args.guestId, args.displayName, { explicit: true });
      }
      return { code: room.code, role: "challenger" as const };
    }

    const playerId = await ensurePlayer(ctx, args.guestId, args.displayName, {
      explicit,
    });

    if (room.challengerPlayerId || room.status === "ready") {
      throw new ConvexError("Room is full.");
    }

    // startDuel patches status:"ready" + activeDuelId; only set challenger here.
    await ctx.db.patch(room._id, { challengerPlayerId: playerId });
    const readyRoom: Doc<"rooms"> = { ...room, challengerPlayerId: playerId };
    // Host goes first on the opening duel.
    await startDuel(ctx, readyRoom, room.hostPlayerId);

    return { code: room.code, role: "challenger" as const };
  },
});

/** Reactive room snapshot for both clients (HP, turn, last cast, timer, stats). */
export const getRoom = query({
  args: {
    code: v.string(),
    guestId: v.string(),
  },
  handler: async (ctx, args) => {
    const room = await roomByCode(ctx, args.code);
    if (!room) return null;

    const host = await ctx.db.get(room.hostPlayerId);
    const challenger = room.challengerPlayerId
      ? await ctx.db.get(room.challengerPlayerId)
      : null;

    const me = await playerByGuest(ctx, args.guestId);
    const yourPlayerId =
      me &&
      (me._id === room.hostPlayerId || me._id === room.challengerPlayerId)
        ? me._id
        : null;

    let duel: Doc<"duels"> | null = null;
    if (room.activeDuelId) {
      duel = await ctx.db.get(room.activeDuelId);
    }

    let lastCast: {
      text: string;
      damage: number;
      repeated: boolean;
      casterName: string;
      casterPlayerId: Id<"players">;
      createdAt: number;
      tier: Tier | null;
      narration: string | null;
      status: string;
      elements: string[];
    } | null = null;

    let pendingCast: {
      spellId: Id<"spells">;
      text: string;
      casterName: string;
      casterPlayerId: Id<"players">;
    } | null = null;

    let stats: {
      player1: PlayerStats;
      player2: PlayerStats;
      startHp: number;
    } | null = null;

    if (duel) {
      if (duel.pendingCastId) {
        const pending = await ctx.db.get(duel.pendingCastId);
        if (pending?.playerId) {
          const caster = await ctx.db.get(pending.playerId);
          pendingCast = {
            spellId: pending._id,
            text: pending.text,
            casterName: caster?.displayName ?? "Wizard",
            casterPlayerId: pending.playerId,
          };
        }
      }

      const recent = await ctx.db
        .query("spells")
        .withIndex("by_duelId", (q) => q.eq("duelId", duel!._id))
        .order("desc")
        .take(8);
      const spell = recent.find(
        (s) => s.status === "applied" || s.status === "fizzled",
      );
      if (spell?.playerId) {
        const caster = await ctx.db.get(spell.playerId);
        lastCast = {
          text: spell.text,
          damage: spell.damage,
          repeated: spell.repeated ?? false,
          casterName: caster?.displayName ?? "Wizard",
          casterPlayerId: spell.playerId,
          createdAt: spell.appliedAt ?? spell.createdAt,
          tier: spell.tier && isTier(spell.tier) ? spell.tier : null,
          narration: spell.narration ?? null,
          status: spell.status ?? "applied",
          elements: spell.elements ?? [],
        };
      }

      const [player1, player2] = await Promise.all([
        statsForPlayer(ctx, duel, duel.player1Id),
        statsForPlayer(ctx, duel, duel.player2Id),
      ]);
      stats = { player1, player2, startHp: START_HP };
    }

    return {
      code: room.code,
      status: room.status,
      yourPlayerId,
      closedByPlayerId: room.closedByPlayerId ?? null,
      host: host
        ? { playerId: host._id, displayName: host.displayName }
        : null,
      challenger: challenger
        ? { playerId: challenger._id, displayName: challenger.displayName }
        : null,
      duel: duel
        ? {
            duelId: duel._id,
            status: duel.status,
            player1Id: duel.player1Id,
            player2Id: duel.player2Id,
            player1Hp: duel.player1Hp,
            player2Hp: duel.player2Hp,
            turnPlayerId: duel.turnPlayerId,
            turnDeadline: duel.pendingCastId
              ? null
              : (duel.turnDeadline ?? null),
            turnCounter: duel.turnCounter ?? 0,
            pendingCastId: duel.pendingCastId ?? null,
            winnerId: duel.winnerId ?? null,
            endReason: duel.endReason ?? null,
            startedAt: duel.startedAt,
            endedAt: duel.endedAt ?? null,
          }
        : null,
      lastCast,
      pendingCast,
      stats,
      startHp: START_HP,
    };
  },
});

/**
 * Server-authoritative cast for live rooms.
 * Inserts a pending spell, locks the turn, schedules the AI judge.
 * Damage / turn switch happen in applyJudgement.
 */
export const castInRoom = mutation({
  args: {
    roomCode: v.string(),
    guestId: v.string(),
    text: v.string(),
  },
  handler: async (ctx, args) => {
    const text = args.text.trim();
    if (!text) {
      throw new ConvexError("Spell text is empty.");
    }
    if (text.length > 200) {
      throw new ConvexError("Spell text must be 200 characters or fewer.");
    }

    const room = await roomByCode(ctx, args.roomCode);
    if (!room) {
      throw new ConvexError("Room not found.");
    }
    if (room.status !== "ready") {
      throw new ConvexError("Room is not ready.");
    }
    if (!room.activeDuelId) {
      throw new ConvexError("No active duel.");
    }

    const caster = await playerByGuest(ctx, args.guestId);
    if (!caster) {
      throw new ConvexError("You are not in this room.");
    }
    if (
      room.hostPlayerId !== caster._id &&
      room.challengerPlayerId !== caster._id
    ) {
      throw new ConvexError("You are not in this room.");
    }

    const duel = await ctx.db.get(room.activeDuelId);
    if (!duel || duel.status !== "active") {
      throw new ConvexError("Duel is not active.");
    }
    if (duel.pendingCastId) {
      throw new ConvexError("A spell is already being judged.");
    }
    if (duel.turnPlayerId !== caster._id) {
      throw new ConvexError("It is not your turn.");
    }

    const recent = await ctx.db
      .query("spells")
      .withIndex("by_duelId_and_playerId", (q) =>
        q.eq("duelId", duel._id).eq("playerId", caster._id),
      )
      .order("desc")
      .take(8);
    const recentSpells = recent
      .filter((row) => row.status !== "fizzled" && row.status !== "pending")
      .map((row) => row.text);

    const { damage: floorDamage, repeated } = baseDamage(text, recentSpells);
    const now = Date.now();
    const turnStartedAt =
      duel.turnDeadline != null
        ? duel.turnDeadline - TURN_MS
        : duel.startedAt;
    const castTimeMs = Math.max(0, now - turnStartedAt);

    const spellId = await ctx.db.insert("spells", {
      text,
      player: caster.guestId ?? String(caster._id),
      damage: 0,
      createdAt: now,
      roomId: room._id,
      duelId: duel._id,
      playerId: caster._id,
      status: "pending",
      baseDamage: floorDamage,
      normalizedKey: echoKey(text),
      elements: elementsForSpell(text),
      castTimeMs,
      repeated,
    });

    // Lock turn + pause timer (deadline cleared until apply).
    await ctx.db.patch(duel._id, {
      pendingCastId: spellId,
      turnDeadline: undefined,
    });

    await ctx.scheduler.runAfter(0, internal.judge.judgeCast, { spellId });

    return { spellId, pending: true as const, repeated };
  },
});

/**
 * Start a fresh duel in the same room. Idempotent: if an active duel already
 * exists, return it so double-clicks do not spawn two duels.
 */
export const rematch = mutation({
  args: {
    roomCode: v.string(),
    guestId: v.string(),
  },
  handler: async (ctx, args) => {
    const room = await roomByCode(ctx, args.roomCode);
    if (!room) {
      throw new ConvexError("Room not found.");
    }
    if (room.status === "closed") {
      throw new ConvexError("This room is closed.");
    }
    if (!room.challengerPlayerId) {
      throw new ConvexError("Waiting for opponent.");
    }

    const player = await playerByGuest(ctx, args.guestId);
    if (
      !player ||
      (room.hostPlayerId !== player._id &&
        room.challengerPlayerId !== player._id)
    ) {
      throw new ConvexError("You are not in this room.");
    }

    // Opening rematch without a prior duel: host first (same as join).
    let turnPlayerId: Id<"players"> = room.hostPlayerId;
    if (room.activeDuelId) {
      const current = await ctx.db.get(room.activeDuelId);
      if (current?.status === "active") {
        return { duelId: current._id, reused: true as const };
      }
      if (current) {
        turnPlayerId = rematchFirstPlayer(current);
      }
    }

    const duelId = await startDuel(ctx, room, turnPlayerId);
    return { duelId, reused: false as const };
  },
});

/**
 * Leave a room. Closes the room in one patch. Leaving mid-duel forfeits:
 * the active duel finishes with the opponent as winner and endReason
 * "forfeit". Leaving after a KO only closes the room (endReason stays "ko").
 */
export const leaveRoom = mutation({
  args: {
    roomCode: v.string(),
    guestId: v.string(),
  },
  handler: async (ctx, args) => {
    const room = await roomByCode(ctx, args.roomCode);
    if (!room) return { ok: true as const };
    if (room.status === "closed") return { ok: true as const };

    const player = await playerByGuest(ctx, args.guestId);
    if (!player) return { ok: true as const };

    const isHost = room.hostPlayerId === player._id;
    const isChallenger = room.challengerPlayerId === player._id;
    if (!isHost && !isChallenger) return { ok: true as const };

    if (room.activeDuelId) {
      const duel = await ctx.db.get(room.activeDuelId);
      if (duel && duel.status === "active") {
        const winnerId = isHost ? room.challengerPlayerId : room.hostPlayerId;
        if (winnerId) {
          await ctx.db.patch(duel._id, {
            status: "finished",
            winnerId,
            endReason: "forfeit",
            endedAt: Date.now(),
            pendingCastId: undefined,
            turnDeadline: undefined,
          });
        }
      }
    }

    await ctx.db.patch(room._id, {
      status: "closed",
      closedByPlayerId: player._id,
    });
    return { ok: true as const };
  },
});
