import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { ConvexError } from "convex/values";
import {
  nameKey,
  randomAvatarElement,
  randomGuestWizardName,
  sanitizeDisplayName,
  stripUniqueNameSuffix,
} from "./names";

type DbCtx = QueryCtx | MutationCtx;

/** Look up the signed-in player by WorkOS subject, if any. */
export async function playerByAuth(
  ctx: DbCtx,
): Promise<Doc<"players"> | null> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) return null;
  return await ctx.db
    .query("players")
    .withIndex("by_workosUserId", (q) => q.eq("workosUserId", identity.subject))
    .unique();
}

export async function playerByGuest(
  ctx: DbCtx,
  guestId: string,
): Promise<Doc<"players"> | null> {
  const trimmed = guestId.trim();
  if (!trimmed) return null;
  return await ctx.db
    .query("players")
    .withIndex("by_guestId", (q) => q.eq("guestId", trimmed))
    .unique();
}

/**
 * Acting player for room/practice: auth subject wins; guestId only when
 * signed out. Never trusts a client-sent id when authenticated.
 */
export async function resolveActor(
  ctx: DbCtx,
  guestId: string | undefined,
): Promise<Doc<"players"> | null> {
  const authed = await playerByAuth(ctx);
  if (authed) return authed;
  if (!guestId?.trim()) return null;
  return await playerByGuest(ctx, guestId);
}

export async function requireActor(
  ctx: DbCtx,
  guestId: string | undefined,
): Promise<Doc<"players">> {
  const actor = await resolveActor(ctx, guestId);
  if (!actor) {
    throw new ConvexError("Sign in or provide a guest id.");
  }
  return actor;
}

/** Rate-limit bucket: WorkOS subject when signed in, else guestId. */
export async function rateLimitKeyForActor(
  ctx: DbCtx,
  guestId: string | undefined,
): Promise<string | null> {
  const identity = await ctx.auth.getUserIdentity();
  if (identity?.subject) return identity.subject;
  const trimmed = guestId?.trim();
  return trimmed || null;
}

export function rateLimitKeyForPlayer(player: Doc<"players">): string {
  return player.workosUserId ?? player.guestId ?? String(player._id);
}

/**
 * Ensure a unique display name among players (case-insensitive).
 * Compares only against OTHER players' nameLower. Re-sending your own
 * current name never adds a suffix. Collisions append " #NN" (01–99).
 * Guest auto-names already end in " #NN" — bump that number, don't stack.
 */
export async function allocateUniqueName(
  ctx: MutationCtx,
  desired: string,
  excludePlayerId?: Id<"players">,
): Promise<{ displayName: string; nameLower: string }> {
  const base = sanitizeDisplayName(desired) ?? "Wizard";
  const baseLower = nameKey(base);

  // Keeping / re-sending the exact current name must never re-suffix.
  if (excludePlayerId) {
    const self = await ctx.db.get(excludePlayerId);
    if (self && nameKey(self.displayName) === baseLower) {
      return {
        displayName: self.displayName,
        nameLower: self.nameLower ?? baseLower,
      };
    }
  }

  const taken = async (candidateLower: string) => {
    const row = await ctx.db
      .query("players")
      .withIndex("by_nameLower", (q) => q.eq("nameLower", candidateLower))
      .unique();
    if (!row) return false;
    if (excludePlayerId && row._id === excludePlayerId) return false;
    return true;
  };

  if (!(await taken(baseLower))) {
    return { displayName: base, nameLower: baseLower };
  }

  // Strip existing uniqueness marker so "Ember Whisper #42" → stem, not #42 #01.
  const stem = stripUniqueNameSuffix(base) || base;

  for (let i = 1; i <= 99; i++) {
    const suffix = i < 10 ? `0${i}` : String(i);
    // Keep total ≤ 24: trim stem if needed for " #NN" (space + # + digits).
    const room = 24 - (suffix.length + 2);
    const trimmedStem = stem.slice(0, Math.max(2, room));
    const candidate = `${trimmedStem} #${suffix}`;
    const lower = nameKey(candidate);
    if (!(await taken(lower))) {
      return { displayName: candidate, nameLower: lower };
    }
  }

  const fallback = `${stem.slice(0, 17)} #${Math.floor(Math.random() * 90 + 10)}`;
  return { displayName: fallback, nameLower: nameKey(fallback) };
}

/** Create or refresh a guest player row. */
export async function ensureGuestPlayer(
  ctx: MutationCtx,
  guestId: string,
  displayName: string,
  opts?: { explicit?: boolean },
): Promise<Id<"players">> {
  const trimmedGuest = guestId.trim();
  if (!trimmedGuest || trimmedGuest.length > 80) {
    throw new ConvexError("Invalid guest id.");
  }

  const explicit = opts?.explicit === true;
  const sanitized =
    sanitizeDisplayName(displayName) ??
    (explicit ? null : null);
  const name =
    sanitized ??
    (explicit ? "Wizard" : randomGuestWizardName());

  const existing = await playerByGuest(ctx, trimmedGuest);
  const now = Date.now();

  if (existing) {
    // Do not rename an account that absorbed this guest.
    if (!existing.isGuest && existing.workosUserId) {
      return existing._id;
    }
    if (explicit) {
      const { displayName: unique, nameLower } = await allocateUniqueName(
        ctx,
        name,
        existing._id,
      );
      if (
        existing.displayName !== unique ||
        existing.nameLower !== nameLower
      ) {
        await ctx.db.patch(existing._id, {
          displayName: unique,
          nameLower,
          updatedAt: now,
        });
      }
    }
    return existing._id;
  }

  const { displayName: unique, nameLower } = await allocateUniqueName(
    ctx,
    name,
  );
  return await ctx.db.insert("players", {
    displayName: unique,
    nameLower,
    isGuest: true,
    guestId: trimmedGuest,
    avatar: randomAvatarElement(),
    createdAt: now,
    updatedAt: now,
    mergedGuestIds: [],
    wins: 0,
    losses: 0,
    matchesPlayed: 0,
    totalDamage: 0,
    practiceCasts: 0,
    currentWinStreak: 0,
    bestWinStreak: 0,
    elementCounts: {},
  });
}

/** Prefer auth player; otherwise ensure/update guest. */
export async function ensureActorPlayer(
  ctx: MutationCtx,
  guestId: string | undefined,
  displayName: string,
  opts?: { explicit?: boolean },
): Promise<Id<"players">> {
  const identity = await ctx.auth.getUserIdentity();
  if (identity) {
    const existing = await playerByAuth(ctx);
    if (existing) {
      if (opts?.explicit === true) {
        const sanitized = sanitizeDisplayName(displayName);
        if (sanitized) {
          const { displayName: unique, nameLower } = await allocateUniqueName(
            ctx,
            sanitized,
            existing._id,
          );
          await ctx.db.patch(existing._id, {
            displayName: unique,
            nameLower,
            updatedAt: Date.now(),
          });
        }
      }
      return existing._id;
    }
    // Signed in but ensureAccount not yet called — create from identity.
    const fromIdentity =
      sanitizeDisplayName(identity.name ?? "") ??
      sanitizeDisplayName(
        [identity.givenName, identity.familyName].filter(Boolean).join(" "),
      ) ??
      sanitizeDisplayName(identity.nickname ?? "") ??
      sanitizeDisplayName((identity.email ?? "").split("@")[0] ?? "") ??
      "Wizard";
    const { displayName: unique, nameLower } = await allocateUniqueName(
      ctx,
      fromIdentity,
    );
    const now = Date.now();
    return await ctx.db.insert("players", {
      displayName: unique,
      nameLower,
      isGuest: false,
      workosUserId: identity.subject,
      avatar: randomAvatarElement(),
      createdAt: now,
      updatedAt: now,
      mergedGuestIds: [],
      wins: 0,
      losses: 0,
      matchesPlayed: 0,
      totalDamage: 0,
      practiceCasts: 0,
      currentWinStreak: 0,
      bestWinStreak: 0,
      elementCounts: {},
    });
  }

  if (!guestId?.trim()) {
    throw new ConvexError("Sign in or provide a guest id.");
  }
  return await ensureGuestPlayer(ctx, guestId, displayName, opts);
}

export function identityDisplaySeed(identity: {
  name?: string;
  givenName?: string;
  familyName?: string;
  nickname?: string;
  email?: string;
}): string {
  return (
    sanitizeDisplayName(identity.name ?? "") ??
    sanitizeDisplayName(
      [identity.givenName, identity.familyName].filter(Boolean).join(" "),
    ) ??
    sanitizeDisplayName(identity.nickname ?? "") ??
    sanitizeDisplayName((identity.email ?? "").split("@")[0] ?? "") ??
    "Wizard"
  );
}
