import { mutation, query, internalMutation } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { ConvexError, v } from "convex/values";
import {
  allocateUniqueName,
  ensureGuestPlayer,
  identityDisplaySeed,
  playerByAuth,
  playerByGuest,
  resolveActor,
} from "./lib/identity";
import { isSpellElement } from "./lib/elements";
import {
  randomAvatarElement,
  sanitizeDisplayName,
} from "./lib/names";
import { applyDuelStatsOnce } from "./lib/stats";
import { TIERS, type Tier, isTier } from "./lib/tiers";

function emptyStats() {
  const now = Date.now();
  return {
    avatar: randomAvatarElement(),
    createdAt: now,
    updatedAt: now,
    mergedGuestIds: [] as string[],
    wins: 0,
    losses: 0,
    matchesPlayed: 0,
    totalDamage: 0,
    practiceCasts: 0,
    currentWinStreak: 0,
    bestWinStreak: 0,
    elementCounts: {} as Record<string, number>,
  };
}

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

function winRate(wins: number, losses: number): number {
  const total = wins + losses;
  if (total === 0) return 0;
  return Math.round((wins / total) * 1000) / 10;
}

/**
 * Create or update the signed-in player from ctx.auth identity.
 * Never trusts client-sent WorkOS ids.
 */
export const ensureAccount = mutation({
  args: {
    /** Optional preferred display name; sanitized server-side. */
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
    const seed =
      (args.displayName
        ? sanitizeDisplayName(args.displayName)
        : null) ?? identityDisplaySeed(identity);

    let avatar =
      args.avatar && isSpellElement(args.avatar)
        ? args.avatar
        : undefined;

    if (existing) {
      const { displayName, nameLower } = await allocateUniqueName(
        ctx,
        seed,
        existing._id,
      );
      const patch: Partial<Doc<"players">> = {
        displayName,
        nameLower,
        updatedAt: now,
        isGuest: false,
        workosUserId: identity.subject,
      };
      if (avatar) patch.avatar = avatar;
      await ctx.db.patch(existing._id, patch);
      return { playerId: existing._id, created: false as const };
    }

    const { displayName, nameLower } = await allocateUniqueName(ctx, seed);
    const stats = emptyStats();
    if (avatar) stats.avatar = avatar;
    const playerId = await ctx.db.insert("players", {
      displayName,
      nameLower,
      isGuest: false,
      workosUserId: identity.subject,
      ...stats,
    });
    return { playerId, created: true as const };
  },
});

/**
 * Merge a browser guest's history into the signed-in account once.
 * Idempotent via mergedGuestIds; rejects guests already claimed elsewhere.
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

    let account = await playerByAuth(ctx);
    if (!account) {
      // Ensure account exists first.
      const seed = identityDisplaySeed(identity);
      const { displayName, nameLower } = await allocateUniqueName(ctx, seed);
      const playerId = await ctx.db.insert("players", {
        displayName,
        nameLower,
        isGuest: false,
        workosUserId: identity.subject,
        ...emptyStats(),
      });
      account = (await ctx.db.get(playerId))!;
    }

    const merged = account.mergedGuestIds ?? [];
    if (merged.includes(guestId)) {
      return { ok: true as const, merged: false as const, reason: "already" };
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

    const guest = await playerByGuest(ctx, guestId);
    if (!guest) {
      // Nothing to merge — still record so retries are no-ops.
      await ctx.db.patch(account._id, {
        mergedGuestIds: [...merged, guestId],
        updatedAt: Date.now(),
      });
      return { ok: true as const, merged: false as const, reason: "missing" };
    }

    if (guest._id === account._id) {
      await ctx.db.patch(account._id, {
        mergedGuestIds: [...merged, guestId],
        updatedAt: Date.now(),
      });
      return { ok: true as const, merged: false as const, reason: "self" };
    }

    if (guest.workosUserId && guest.workosUserId !== identity.subject) {
      throw new ConvexError("That guest belongs to another account.");
    }

    await reassignGuestHistory(ctx, guest, account);

    const refreshed = (await ctx.db.get(account._id))!;
    await ctx.db.patch(account._id, {
      mergedGuestIds: [...(refreshed.mergedGuestIds ?? []), guestId],
      updatedAt: Date.now(),
    });

    // Remove guest row so its guestId index frees up.
    await ctx.db.delete(guest._id);

    return { ok: true as const, merged: true as const };
  },
});

async function guestClaimedByOther(
  ctx: MutationCtx,
  guestId: string,
  excludePlayerId: Id<"players">,
): Promise<boolean> {
  // Scan accounts that might hold this guest in mergedGuestIds.
  // Bounded by recent players is insufficient; use guest player pointer first.
  const guest = await playerByGuest(ctx, guestId);
  if (guest?.workosUserId && guest._id !== excludePlayerId) {
    return true;
  }

  // Check if any other player lists this guestId in mergedGuestIds.
  // Full table scan is avoided by also indexing via a synthetic check:
  // we store merged guests without keeping the guest row, so we scan players
  // that have the id in their array (small hackathon scale).
  const sample = await ctx.db.query("players").take(500);
  for (const p of sample) {
    if (p._id === excludePlayerId) continue;
    if ((p.mergedGuestIds ?? []).includes(guestId)) return true;
  }
  return false;
}

async function reassignGuestHistory(
  ctx: MutationCtx,
  guest: Doc<"players">,
  account: Doc<"players">,
) {
  const guestId = guest._id;
  const accountId = account._id;

  // Spells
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

  // Match history
  const history = await ctx.db
    .query("matchHistory")
    .withIndex("by_playerId_and_endedAt", (q) => q.eq("playerId", guestId))
    .collect();
  for (const h of history) {
    await ctx.db.patch(h._id, { playerId: accountId });
  }

  // Rooms (host / challenger / closedBy)
  const rooms = await ctx.db.query("rooms").take(500);
  for (const room of rooms) {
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

  // Duels
  const duels = await ctx.db.query("duels").take(500);
  for (const duel of duels) {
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
    const guestTier = guest.bestSpellTier && isTier(guest.bestSpellTier)
      ? guest.bestSpellTier
      : null;
    const accountTier =
      account.bestSpellTier && isTier(account.bestSpellTier)
        ? account.bestSpellTier
        : null;
    const guestRank = guestTier ? TIERS.indexOf(guestTier as Tier) : -1;
    const accountRank = accountTier ? TIERS.indexOf(accountTier as Tier) : -1;
    const guestBetter =
      guestRank > accountRank ||
      (guestRank === accountRank &&
        (guest.bestSpellDamage ?? 0) > bestSpellDamage);
    if (guestBetter || !bestSpellText) {
      bestSpellText = guest.bestSpellText;
      bestSpellTier = guest.bestSpellTier;
      bestSpellDamage = guest.bestSpellDamage ?? 0;
    }
  }

  await ctx.db.patch(accountId, {
    wins: (account.wins ?? 0) + (guest.wins ?? 0),
    losses: (account.losses ?? 0) + (guest.losses ?? 0),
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

    return {
      playerId: player._id,
      displayName: player.displayName,
      avatar: player.avatar ?? "arcane",
      isGuest: player.isGuest,
      wins,
      losses,
      winRate: winRate(wins, losses),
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

/** Internal: re-apply duel stats (tests assert idempotency). */
export const applyDuelStats = internalMutation({
  args: { duelId: v.id("duels") },
  handler: async (ctx, args) => {
    return await applyDuelStatsOnce(ctx, args.duelId);
  },
});
