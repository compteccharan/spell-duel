import { mutation, query } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { ConvexError, v } from "convex/values";
import { baseDamage } from "./lib/scoring";
import { isValidRoomCode, makeRoomCode } from "./lib/roomCode";

const START_HP = 100;
const MAX_CODE_ATTEMPTS = 12;
const DEFAULT_DISPLAY_NAME = "Wizard";

/*
 * Turn model: ALTERNATING (host first; rematch loser-first / flip firstPlayer).
 * Why not simultaneous? Two typists racing invites draws and double-casts; Convex
 * mutations are serializable so a turnPlayerId check is trivial and fair.
 */

async function ensurePlayer(
  ctx: MutationCtx,
  guestId: string,
  displayName: string,
): Promise<Id<"players">> {
  const trimmedGuest = guestId.trim();
  if (!trimmedGuest || trimmedGuest.length > 80) {
    throw new ConvexError("Invalid guest id.");
  }
  const name = displayName.trim().slice(0, 40) || DEFAULT_DISPLAY_NAME;
  // Auto-rejoin often passes the default "Wizard"; never wipe a custom name.
  const explicitCustomName = name !== DEFAULT_DISPLAY_NAME;

  const existing = await ctx.db
    .query("players")
    .withIndex("by_guestId", (q) => q.eq("guestId", trimmedGuest))
    .unique();

  if (existing) {
    if (explicitCustomName && existing.displayName !== name) {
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

function hpField(duel: Doc<"duels">, playerId: Id<"players">): "player1Hp" | "player2Hp" {
  return duel.player1Id === playerId ? "player1Hp" : "player2Hp";
}

async function startDuel(
  ctx: MutationCtx,
  room: Doc<"rooms">,
  firstPlayerId: Id<"players">,
): Promise<Id<"duels">> {
  if (!room.challengerPlayerId) {
    throw new ConvexError("Room is not ready.");
  }
  const duelId = await ctx.db.insert("duels", {
    roomId: room._id,
    player1Id: room.hostPlayerId,
    player2Id: room.challengerPlayerId,
    isVsAi: false,
    status: "active",
    player1Hp: START_HP,
    player2Hp: START_HP,
    turnPlayerId: firstPlayerId,
    firstPlayerId,
    startedAt: Date.now(),
  });
  await ctx.db.patch(room._id, {
    status: "ready",
    activeDuelId: duelId,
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

/** Create a waiting room with a short shareable code. */
export const createRoom = mutation({
  args: {
    guestId: v.string(),
    displayName: v.string(),
  },
  handler: async (ctx, args) => {
    const hostPlayerId = await ensurePlayer(ctx, args.guestId, args.displayName);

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

    // Cheap idempotent re-entry when RoomScreen mounts after Lobby already joined.
    const seated = await playerByGuest(ctx, args.guestId);
    if (seated && room.hostPlayerId === seated._id) {
      return { code: room.code, role: "host" as const };
    }
    if (seated && room.challengerPlayerId === seated._id) {
      return { code: room.code, role: "challenger" as const };
    }

    const playerId = await ensurePlayer(ctx, args.guestId, args.displayName);

    if (room.hostPlayerId === playerId) {
      return { code: room.code, role: "host" as const };
    }
    if (room.challengerPlayerId === playerId) {
      return { code: room.code, role: "challenger" as const };
    }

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

/** Reactive room snapshot for both clients (HP, turn, last cast). */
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
    } | null = null;

    if (duel) {
      const recent = await ctx.db
        .query("spells")
        .withIndex("by_duelId", (q) => q.eq("duelId", duel!._id))
        .order("desc")
        .take(1);
      const spell = recent[0];
      if (spell?.playerId) {
        const caster = await ctx.db.get(spell.playerId);
        const prior = await ctx.db
          .query("spells")
          .withIndex("by_duelId_and_playerId", (q) =>
            q.eq("duelId", duel!._id).eq("playerId", spell.playerId!),
          )
          .order("desc")
          .take(6);
        const earlier = prior.slice(1).map((s) => s.text);
        lastCast = {
          text: spell.text,
          damage: spell.damage,
          repeated: baseDamage(spell.text, earlier).repeated,
          casterName: caster?.displayName ?? "Wizard",
          casterPlayerId: spell.playerId,
          createdAt: spell.createdAt,
        };
      }
    }

    return {
      code: room.code,
      status: room.status,
      yourPlayerId,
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
            firstPlayerId: duel.firstPlayerId,
            winnerId: duel.winnerId ?? null,
            startedAt: duel.startedAt,
            endedAt: duel.endedAt ?? null,
          }
        : null,
      lastCast,
    };
  },
});

/** Server-authoritative cast for live rooms. Never trust client damage/HP. */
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
    if (duel.turnPlayerId !== caster._id) {
      throw new ConvexError("It is not your turn.");
    }

    const recent = await ctx.db
      .query("spells")
      .withIndex("by_duelId_and_playerId", (q) =>
        q.eq("duelId", duel._id).eq("playerId", caster._id),
      )
      .order("desc")
      .take(5);
    const recentSpells = recent.map((row) => row.text);

    const { damage, repeated } = baseDamage(text, recentSpells);
    const foeId = opponentId(duel, caster._id);
    const foeHpKey = hpField(duel, foeId);
    const nextFoeHp = Math.max(0, duel[foeHpKey] - damage);

    await ctx.db.insert("spells", {
      text,
      player: caster.guestId ?? String(caster._id),
      damage,
      createdAt: Date.now(),
      roomId: room._id,
      duelId: duel._id,
      playerId: caster._id,
    });

    const patch: {
      player1Hp?: number;
      player2Hp?: number;
      turnPlayerId: Id<"players">;
      status?: "finished";
      winnerId?: Id<"players">;
      endedAt?: number;
    } = {
      turnPlayerId: foeId,
    };
    patch[foeHpKey] = nextFoeHp;

    if (nextFoeHp <= 0) {
      patch.status = "finished";
      patch.winnerId = caster._id;
      patch.endedAt = Date.now();
    }

    await ctx.db.patch(duel._id, patch);
    return { damage, repeated };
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

    let firstPlayerId: Id<"players"> = room.hostPlayerId;
    if (room.activeDuelId) {
      const current = await ctx.db.get(room.activeDuelId);
      if (current?.status === "active") {
        return { duelId: current._id, reused: true as const };
      }
      if (current) {
        firstPlayerId = rematchFirstPlayer(current);
      }
    }

    const duelId = await startDuel(ctx, room, firstPlayerId);
    return { duelId, reused: false as const };
  },
});

/**
 * Leave a room. Closes the room in one patch. Leaving mid-duel forfeits:
 * the active duel finishes with the opponent as winner before the room closes.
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
            endedAt: Date.now(),
          });
        }
      }
    }

    await ctx.db.patch(room._id, { status: "closed" });
    return { ok: true as const };
  },
});
