import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { ConvexError } from "convex/values";
import type { SpellElementId } from "./elements";
import { isReservedAiGuestId } from "../ai/rivals";
import {
  nameKey,
  randomAvatarElement,
  randomGuestWizardName,
  sanitizeDisplayName,
  stripUniqueNameSuffix,
} from "./names";

type DbCtx = QueryCtx | MutationCtx;

/** Shared defaults for a brand-new players row (guest or account). */
export function newPlayerDefaults() {
  const now = Date.now();
  return {
    avatar: randomAvatarElement(),
    createdAt: now,
    updatedAt: now,
    wins: 0,
    losses: 0,
    aiWins: 0,
    aiLosses: 0,
    matchesPlayed: 0,
    totalDamage: 0,
    practiceCasts: 0,
    currentWinStreak: 0,
    bestWinStreak: 0,
    elementCounts: {} as Record<string, number>,
  };
}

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
  if (isReservedAiGuestId(trimmed)) return null;
  const row = await ctx.db
    .query("players")
    .withIndex("by_guestId", (q) => q.eq("guestId", trimmed))
    .unique();
  // AI seats must never resolve as acting identities.
  if (row?.isAi) return null;
  return row;
}

/**
 * Acting player for room/practice: auth subject wins; guestId only when
 * signed out. Never trusts a client-sent id when authenticated.
 * AI seats are never client-resolvable.
 */
export async function resolveActor(
  ctx: DbCtx,
  guestId: string | undefined,
): Promise<Doc<"players"> | null> {
  const authed = await playerByAuth(ctx);
  if (authed) {
    if (authed.isAi) return null;
    return authed;
  }
  if (!guestId?.trim()) return null;
  return await playerByGuest(ctx, guestId);
}

export function rateLimitKeyForPlayer(player: Doc<"players">): string {
  return player.workosUserId ?? player.guestId ?? String(player._id);
}

/**
 * Ensure a unique display name among players (case-insensitive).
 * Compares only against OTHER players' nameLower. Re-sending your own
 * current name never adds a suffix. Collisions try " #01"–"#99", then
 * random 3–4 digit suffixes (bounded), then a short id fragment.
 * Guest auto-names already end in a suffix — bump that, don't stack.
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

  // .first() tolerates duplicate legacy nameLower rows (.unique() would throw).
  // AI seats do not occupy the human name pool.
  const taken = async (candidateLower: string) => {
    const row = await ctx.db
      .query("players")
      .withIndex("by_nameLower", (q) => q.eq("nameLower", candidateLower))
      .first();
    if (!row) return false;
    if (row.isAi) return false;
    if (excludePlayerId && row._id === excludePlayerId) return false;
    return true;
  };

  const tryCandidate = async (candidate: string) => {
    const lower = nameKey(candidate);
    if (await taken(lower)) return null;
    return { displayName: candidate, nameLower: lower };
  };

  const withSuffix = (stem: string, suffix: string) => {
    const room = 24 - (suffix.length + 2);
    const trimmedStem = stem.slice(0, Math.max(2, room));
    return `${trimmedStem} #${suffix}`;
  };

  const free = await tryCandidate(base);
  if (free) return free;

  // Strip existing uniqueness marker so "Ember Whisper #42" → stem, not #42 #01.
  const stem = stripUniqueNameSuffix(base) || base;

  for (let i = 1; i <= 99; i++) {
    const suffix = i < 10 ? `0${i}` : String(i);
    const hit = await tryCandidate(withSuffix(stem, suffix));
    if (hit) return hit;
  }

  // Expanded space: random 3–4 digit suffixes, collision-checked.
  for (let attempt = 0; attempt < 32; attempt++) {
    const digits = attempt < 16 ? 3 : 4;
    const max = 10 ** digits;
    const n = Math.floor(Math.random() * max);
    const suffix = String(n).padStart(digits, "0");
    const hit = await tryCandidate(withSuffix(stem, suffix));
    if (hit) return hit;
  }

  // Guaranteed-unique fallback: short id fragment (still ≤ 24 chars).
  const frag = crypto.randomUUID().replace(/-/g, "").slice(0, 6);
  const last = await tryCandidate(withSuffix(stem, frag));
  if (last) return last;
  // Extremely unlikely collision on a fresh uuid fragment — try one more.
  const frag2 = crypto.randomUUID().replace(/-/g, "").slice(0, 8);
  const lastResort = withSuffix(stem, frag2);
  const lower = nameKey(lastResort);
  if (await taken(lower)) {
    throw new ConvexError("Could not allocate a unique display name.");
  }
  return { displayName: lastResort, nameLower: lower };
}

export function identityDisplaySeed(identity: {
  name?: string | null;
  givenName?: string | null;
  familyName?: string | null;
  nickname?: string | null;
  email?: string | null;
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

/** Insert a signed-in players row from auth identity (seed name only). */
export async function insertAuthPlayer(
  ctx: MutationCtx,
  identity: {
    subject: string;
    name?: string | null;
    givenName?: string | null;
    familyName?: string | null;
    nickname?: string | null;
    email?: string | null;
  },
  opts?: { displayNameSeed?: string; avatar?: SpellElementId },
): Promise<Id<"players">> {
  const seed = opts?.displayNameSeed ?? identityDisplaySeed(identity);
  const { displayName, nameLower } = await allocateUniqueName(ctx, seed);
  const defaults = newPlayerDefaults();
  if (opts?.avatar) defaults.avatar = opts.avatar;
  return await ctx.db.insert("players", {
    displayName,
    nameLower,
    isGuest: false,
    workosUserId: identity.subject,
    ...defaults,
  });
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
  if (isReservedAiGuestId(trimmedGuest)) {
    throw new ConvexError("Invalid guest id.");
  }

  const explicit = opts?.explicit === true;
  const sanitized = sanitizeDisplayName(displayName);
  const name =
    sanitized ?? (explicit ? "Wizard" : randomGuestWizardName());

  // Look up raw row (playerByGuest already rejects AI / reserved ids).
  const existingRaw = await ctx.db
    .query("players")
    .withIndex("by_guestId", (q) => q.eq("guestId", trimmedGuest))
    .unique();
  if (existingRaw?.isAi) {
    throw new ConvexError("Invalid guest id.");
  }
  const existing = existingRaw;
  const now = Date.now();

  if (existing) {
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
    ...newPlayerDefaults(),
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
          if (
            existing.displayName !== unique ||
            existing.nameLower !== nameLower
          ) {
            await ctx.db.patch(existing._id, {
              displayName: unique,
              nameLower,
              updatedAt: Date.now(),
            });
          }
        }
      }
      return existing._id;
    }
    // Signed in but ensureAccount not yet called — create from identity.
    return await insertAuthPlayer(ctx, identity);
  }

  if (!guestId?.trim()) {
    throw new ConvexError("Sign in or provide a guest id.");
  }
  return await ensureGuestPlayer(ctx, guestId, displayName, opts);
}
