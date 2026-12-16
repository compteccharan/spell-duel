import { mutation, query } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { ConvexError, v } from "convex/values";
import {
  ensureGuestPlayer,
  identityDisplaySeed,
  insertAuthPlayer,
  playerByAuth,
  playerByGuest,
  resolveActor,
} from "./lib/identity";
import { isReservedAiGuestId } from "./ai/rivals";
import { isSpellElement } from "./lib/elements";
import { sanitizeDisplayName } from "./lib/names";
import { isBetterSpell } from "./lib/stats";
import { aiBoardPatch, pvpBoardPatch, winRatePercent } from "./lib/leaderboard";
import { isTier } from "./lib/tiers";

function favoriteElement(
  counts: Record<string, number> | undefined,
): string | null {
  if (!counts) return null;
  let best: string | null = null;
  let n = 0;
  for (const [el, c] of Object.entries(counts)) {
    if (c > n) {
      n = c;
      best = el;
    }
  }
  return best;
}

/**
 * Create the signed-in player from ctx.auth identity.
 * Display-name seed is used only on create — never overwrites an existing name.
 */
export const ensureAccount = mutation({
  args: {
    /** Optional preferred display name; sanitized server-side. Seed on create only. */
    displayName: v.optional(v.string()),
    avatar: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) {
      throw new ConvexError("Sign in required.");
    }

    const existing = await playerByAuth(ctx);
    const now = Date.now();

    let avatar =
      args.avatar && isSpellElement(args.avatar)
        ? args.avatar
        : undefined;

    if (existing) {
      // Never overwrite displayName from WorkOS / client seed.
      const patch: Partial<Doc<"players">> = {
        updatedAt: now,
        isGuest: false,
        workosUserId: identity.subject,
      };
      if (avatar) patch.avatar = avatar;
      await ctx.db.patch(existing._id, patch);
      return { playerId: existing._id, created: false as const };
    }

    const seed =
      (args.displayName
        ? sanitizeDisplayName(args.displayName)
        : null) ?? identityDisplaySeed(identity);

    const playerId = await insertAuthPlayer(ctx, identity, {
      displayNameSeed: seed,
      avatar,
    });
    return { playerId, created: true as const };
  },
});

/**
 * Merge a browser guest's history into the signed-in account once.
 * Idempotent via guestMerges; rejects guests claimed elsewhere.
 */
export const mergeGuest = mutation({
  args: { guestId: v.string() },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) {
      throw new ConvexError("Sign in required.");
    }

    const guestId = args.guestId.trim();
    if (!guestId || guestId.length > 80) {
      throw new ConvexError("Invalid guest id.");
    }
    if (isReservedAiGuestId(guestId)) {
      throw new ConvexError("Cannot merge an AI rival seat.");
    }

    let account = await playerByAuth(ctx);
    if (!account) {
      const playerId = await insertAuthPlayer(ctx, identity);
      account = (await ctx.db.get(playerId))!;
    }

    // Another account already claimed this guest?
    const claimedElsewhere = await guestClaimedByOther(
      ctx,
      guestId,
      account._id,
    );
    if (claimedElsewhere) {
      throw new ConvexError("That guest was already merged into another account.");
    }

    const priorClaim = await guestMergeClaim(ctx, guestId);
    const alreadyClaimedByUs = priorClaim?.accountId === account._id;

    // Raw lookup so isAi seats are rejected even if playerByGuest filters them.
    const guestRow = await ctx.db
      .query("players")
      .withIndex("by_guestId", (q) => q.eq("guestId", guestId))
      .unique();
    if (guestRow?.isAi) {
      throw new ConvexError("Cannot merge an AI rival seat.");
    }
    // playerByGuest already returns null for AI / reserved ids.
    const guest = await playerByGuest(ctx, guestId);

    // Same guestId was merged into this account earlier, but a guest row was
    // recreated (e.g. sign-out → play as guest → sign-in again). Fold the new
    // history in; still reject when claimed by a different account above.
    if (alreadyClaimedByUs) {
      if (!guest || guest._id === account._id) {
        return { ok: true as const, merged: false as const, reason: "already" };
      }
      if (guest.workosUserId && guest.workosUserId !== identity.subject) {
        throw new ConvexError("That guest belongs to another account.");
      }
      await reassignGuestHistory(ctx, guest, account);
      await recordGuestMergeClaim(ctx, guestId, account._id, guest._id);
      await ctx.db.delete(guest._id);
      return { ok: true as const, merged: true as const, reason: "remerged" };
    }

    if (!guest) {
      // Nothing to merge — still record so retries are no-ops.
      await recordGuestMergeClaim(ctx, guestId, account._id);
      return { ok: true as const, merged: false as const, reason: "missing" };
    }

    if (guest._id === account._id) {
      await recordGuestMergeClaim(ctx, guestId, account._id, guest._id);
      return { ok: true as const, merged: false as const, reason: "self" };
    }

    if (guest.workosUserId && guest.workosUserId !== identity.subject) {
      throw new ConvexError("That guest belongs to another account.");
    }

    await reassignGuestHistory(ctx, guest, account);

    await recordGuestMergeClaim(ctx, guestId, account._id, guest._id);

    // Remove guest row so its guestId index frees up.
    await ctx.db.delete(guest._id);

    return { ok: true as const, merged: true as const };
  },
});

/** Bounded list of deleted guest player ids whose memory namespaces still apply. */
const MAX_GUEST_PLAYER_IDS = 8;

async function guestMergeClaim(
  ctx: MutationCtx,
  guestId: string,
): Promise<Doc<"guestMerges"> | null> {
  return await ctx.db
    .query("guestMerges")
    .withIndex("by_guestId", (q) => q.eq("guestId", guestId))
    .unique();
}

async function recordGuestMergeClaim(
  ctx: MutationCtx,
  guestId: string,
  accountId: Id<"players">,
  guestPlayerId?: Id<"players">,
) {
  const existing = await guestMergeClaim(ctx, guestId);
  if (existing) {
    if (existing.accountId !== accountId) {
      throw new ConvexError("That guest was already merged into another account.");
    }
    if (guestPlayerId) {
      const ids = existing.guestPlayerIds ?? [];
      if (!ids.includes(guestPlayerId) && ids.length < MAX_GUEST_PLAYER_IDS) {
        await ctx.db.patch(existing._id, {
          guestPlayerIds: [...ids, guestPlayerId],
        });
      }
    }
    return;
  }
  await ctx.db.insert("guestMerges", {
    guestId,
    accountId,
    guestPlayerIds: guestPlayerId ? [guestPlayerId] : [],
    mergedAt: Date.now(),
  });
}

async function guestClaimedByOther(
  ctx: MutationCtx,
  guestId: string,
  excludePlayerId: Id<"players">,
): Promise<boolean> {
  const claim = await guestMergeClaim(ctx, guestId);
  if (claim && claim.accountId !== excludePlayerId) {
    return true;
  }

  const guest = await playerByGuest(ctx, guestId);
  if (guest?.workosUserId && guest._id !== excludePlayerId) {
    return true;
  }
  return false;
}

/** Close an active guest↔account duel without awarding a winner or stats. */
async function finishMergedOverlapDuel(
  ctx: MutationCtx,
  duelId: Id<"duels">,
  now: number,
) {
  await ctx.db.patch(duelId, {
    status: "finished",
    endReason: "merged",
    winnerId: undefined,
    endedAt: now,
    statsAppliedAt: now,
    pendingCastId: undefined,
    turnDeadline: undefined,
  });
}

/**
 * Guest and account share a room: vacate the guest seat, keep a valid host,
 * and close the room so seats never collapse onto one player id.
 */
async function vacateOverlappingRoom(
  ctx: MutationCtx,
  room: Doc<"rooms">,
  guestId: Id<"players">,
  accountId: Id<"players">,
) {
  const patch: Partial<Doc<"rooms">> = {
    status: "closed",
    activeDuelId: undefined,
  };
  // Prefer account as host; clear challenger so both seats are not the account.
  if (room.hostPlayerId === guestId || room.hostPlayerId === accountId) {
    patch.hostPlayerId = accountId;
  }
  if (
    room.challengerPlayerId === guestId ||
    room.challengerPlayerId === accountId
  ) {
    patch.challengerPlayerId = undefined;
  }
  if (room.closedByPlayerId === guestId || room.closedByPlayerId == null) {
    patch.closedByPlayerId = accountId;
  }
  await ctx.db.patch(room._id, patch);
}

async function reassignGuestHistory(
  ctx: MutationCtx,
  guest: Doc<"players">,
  account: Doc<"players">,
) {
  const guestId = guest._id;
  const accountId = account._id;

  // Spells (already indexed)
  const spells = await ctx.db
    .query("spells")
    .withIndex("by_playerId", (q) => q.eq("playerId", guestId))
    .collect();
  for (const s of spells) {
    await ctx.db.patch(s._id, {
      playerId: accountId,
      player: account.workosUserId ?? account.guestId ?? String(accountId),
      casterName: account.displayName,
    });
  }

  // Match history (already indexed)
  const history = await ctx.db
    .query("matchHistory")
    .withIndex("by_playerId_and_endedAt", (q) => q.eq("playerId", guestId))
    .collect();
  for (const h of history) {
    await ctx.db.patch(h._id, { playerId: accountId });
  }

  // Duels first: overlapping seats (guest vs account) must not collapse into one id.
  const duelIds = new Set<string>();
  const skipRoomIds = new Set<string>();
  const now = Date.now();
  const duelBatches = await Promise.all([
    ctx.db
      .query("duels")
      .withIndex("by_player1Id", (q) => q.eq("player1Id", guestId))
      .collect(),
    ctx.db
      .query("duels")
      .withIndex("by_player2Id", (q) => q.eq("player2Id", guestId))
      .collect(),
  ]);
  for (const rows of duelBatches) {
    for (const duel of rows) {
      if (duelIds.has(duel._id)) continue;
      duelIds.add(duel._id);

      const otherIsAccount =
        (duel.player1Id === guestId && duel.player2Id === accountId) ||
        (duel.player2Id === guestId && duel.player1Id === accountId);
      if (otherIsAccount) {
        skipRoomIds.add(duel.roomId);
        if (duel.status === "active") {
          await finishMergedOverlapDuel(ctx, duel._id, now);
          const room = await ctx.db.get(duel.roomId);
          if (room && room.status !== "closed") {
            await vacateOverlappingRoom(ctx, room, guestId, accountId);
          }
        }
        continue;
      }

      const patch: Partial<Doc<"duels">> = {};
      if (duel.player1Id === guestId) patch.player1Id = accountId;
      if (duel.player2Id === guestId) patch.player2Id = accountId;
      if (duel.turnPlayerId === guestId) patch.turnPlayerId = accountId;
      if (duel.winnerId === guestId) patch.winnerId = accountId;
      if (duel.firstPlayerId === guestId) patch.firstPlayerId = accountId;
      if (Object.keys(patch).length > 0) {
        await ctx.db.patch(duel._id, patch);
      }
    }
  }

  // Rooms via player-role indexes (not table-order take(500)).
  const roomIds = new Set<string>();
  const roomBatches = await Promise.all([
    ctx.db
      .query("rooms")
      .withIndex("by_hostPlayerId", (q) => q.eq("hostPlayerId", guestId))
      .collect(),
    ctx.db
      .query("rooms")
      .withIndex("by_challengerPlayerId", (q) =>
        q.eq("challengerPlayerId", guestId),
      )
      .collect(),
    ctx.db
      .query("rooms")
      .withIndex("by_closedByPlayerId", (q) =>
        q.eq("closedByPlayerId", guestId),
      )
      .collect(),
  ]);
  for (const rows of roomBatches) {
    for (const room of rows) {
      if (roomIds.has(room._id)) continue;
      roomIds.add(room._id);

      const bothSeated =
        (room.hostPlayerId === guestId &&
          room.challengerPlayerId === accountId) ||
        (room.hostPlayerId === accountId &&
          room.challengerPlayerId === guestId);
      if (bothSeated || skipRoomIds.has(room._id)) {
        skipRoomIds.add(room._id);
        // Always reconcile seats when both were participants (even if already closed).
        if (
          bothSeated ||
          room.challengerPlayerId === guestId ||
          room.hostPlayerId === guestId
        ) {
          await vacateOverlappingRoom(ctx, room, guestId, accountId);
        } else if (room.closedByPlayerId === guestId) {
          await ctx.db.patch(room._id, { closedByPlayerId: accountId });
        }
        // Overlapping active duels were already closed in the duel index loop
        // above (same mutation transaction — no index race).
        continue;
      }

      const patch: Partial<Doc<"rooms">> = {};
      if (room.hostPlayerId === guestId) patch.hostPlayerId = accountId;
      if (room.challengerPlayerId === guestId) {
        patch.challengerPlayerId = accountId;
      }
      if (room.closedByPlayerId === guestId) {
        patch.closedByPlayerId = accountId;
      }
      if (Object.keys(patch).length > 0) {
        await ctx.db.patch(room._id, patch);
      }
    }
  }

  // Fold stats into account
  const elementCounts: Record<string, number> = {
    ...(account.elementCounts ?? {}),
  };
  for (const [el, n] of Object.entries(guest.elementCounts ?? {})) {
    elementCounts[el] = (elementCounts[el] ?? 0) + n;
  }

  let bestSpellText = account.bestSpellText;
  let bestSpellTier = account.bestSpellTier;
  let bestSpellDamage = account.bestSpellDamage ?? 0;
  if (guest.bestSpellText) {
    const guestTier =
      guest.bestSpellTier && isTier(guest.bestSpellTier)
        ? guest.bestSpellTier
        : null;
    const accountTier =
      account.bestSpellTier && isTier(account.bestSpellTier)
        ? account.bestSpellTier
        : null;
    const guestBetter = isBetterSpell(
      { tier: guestTier, damage: guest.bestSpellDamage ?? 0 },
      { tier: accountTier, damage: bestSpellDamage },
    );
    if (guestBetter || !bestSpellText) {
      bestSpellText = guest.bestSpellText;
      bestSpellTier = guest.bestSpellTier;
      bestSpellDamage = guest.bestSpellDamage ?? 0;
    }
  }

  const wins = (account.wins ?? 0) + (guest.wins ?? 0);
  const losses = (account.losses ?? 0) + (guest.losses ?? 0);
  const aiWins = (account.aiWins ?? 0) + (guest.aiWins ?? 0);
  const aiLosses = (account.aiLosses ?? 0) + (guest.aiLosses ?? 0);

  await ctx.db.patch(accountId, {
    wins,
    losses,
    aiWins,
    aiLosses,
    ...pvpBoardPatch(account.isAi === true, wins, losses),
    ...aiBoardPatch(account.isAi === true, aiWins, aiLosses),
    matchesPlayed:
      (account.matchesPlayed ?? 0) + (guest.matchesPlayed ?? 0),
    totalDamage: (account.totalDamage ?? 0) + (guest.totalDamage ?? 0),
    practiceCasts:
      (account.practiceCasts ?? 0) + (guest.practiceCasts ?? 0),
    currentWinStreak: Math.max(
      account.currentWinStreak ?? 0,
      guest.currentWinStreak ?? 0,
    ),
    bestWinStreak: Math.max(
      account.bestWinStreak ?? 0,
      guest.bestWinStreak ?? 0,
    ),
    elementCounts,
    bestSpellText,
    bestSpellTier,
    bestSpellDamage: bestSpellText ? bestSpellDamage : undefined,
    updatedAt: Date.now(),
  });
}

/** Profile for self (auth/guest) or another player by id. */
export const getProfile = query({
  args: {
    playerId: v.optional(v.id("players")),
    guestId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    let player: Doc<"players"> | null = null;
    if (args.playerId) {
      player = await ctx.db.get(args.playerId);
    } else {
      player = await resolveActor(ctx, args.guestId);
    }
    if (!player) return null;

    const wins = player.wins ?? 0;
    const losses = player.losses ?? 0;
    const matches = await ctx.db
      .query("matchHistory")
      .withIndex("by_playerId_and_endedAt", (q) =>
        q.eq("playerId", player!._id),
      )
      .order("desc")
      .take(10);

    const aiWins = player.aiWins ?? 0;
    const aiLosses = player.aiLosses ?? 0;

    return {
      playerId: player._id,
      displayName: player.displayName,
      avatar: player.avatar ?? "arcane",
      isGuest: player.isGuest,
      wins,
      losses,
      winRate: winRatePercent(wins, losses),
      aiWins,
      aiLosses,
      matchesPlayed: player.matchesPlayed ?? 0,
      totalDamage: player.totalDamage ?? 0,
      practiceCasts: player.practiceCasts ?? 0,
      bestSpell: player.bestSpellText
        ? {
            text: player.bestSpellText,
            tier: player.bestSpellTier ?? null,
            damage: player.bestSpellDamage ?? 0,
          }
        : null,
      currentWinStreak: player.currentWinStreak ?? 0,
      bestWinStreak: player.bestWinStreak ?? 0,
      favoriteElement: favoriteElement(player.elementCounts),
      elementCounts: player.elementCounts ?? {},
      matches: matches.map((m) => ({
        duelId: m.duelId,
        opponentName: m.opponentName,
        result: m.result,
        endReason: m.endReason,
        endedAt: m.endedAt,
        bestCast: m.bestCastText
          ? {
              text: m.bestCastText,
              tier: m.bestCastTier ?? null,
              damage: m.bestCastDamage ?? 0,
            }
          : null,
      })),
    };
  },
});

/** Ensure a guest player row exists (profile before first cast/room). */
export const ensureGuest = mutation({
  args: {
    guestId: v.string(),
    displayName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // Signed-in callers should use ensureAccount; ignore guest create then.
    const authed = await playerByAuth(ctx);
    if (authed) {
      return { playerId: authed._id, created: false as const };
    }
    const playerId = await ensureGuestPlayer(
      ctx,
      args.guestId,
      args.displayName ?? "",
      { explicit: Boolean(args.displayName?.trim()) },
    );
    return { playerId, created: true as const };
  },
});
