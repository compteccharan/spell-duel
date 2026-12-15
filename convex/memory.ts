"use node";

/**
 * Supermemory-backed player memory (v5 SDK namespaces = container tags).
 * Failures/timeouts never throw to callers that expect graceful fallback.
 */
import { internalAction } from "./_generated/server";
import type { ActionCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { Supermemory } from "supermemory";
import {
  MEMORY_TEST_TAG_PREFIX,
  MERGED_GUEST_NAMESPACE_LIMIT,
  RECALL_LIMIT,
  RECALL_TIMEOUT_MS,
  formatPracticeMemory,
  playerContainerTag,
  sanitizeMemoryContent,
  sanitizeRecalledSnippets,
  snippetsFromSearchResults,
} from "./lib/memoryText";

function getClient(timeoutInSeconds = 5): Supermemory | null {
  const apiKey = process.env.SUPERMEMORY_API_KEY;
  if (!apiKey) return null;
  return new Supermemory({
    apiKey,
    maxRetries: 0,
    timeoutInSeconds,
  });
}

async function record(
  ctx: Pick<ActionCtx, "runMutation">,
  args: {
    kind: "write" | "read";
    containerTag: string;
    ok: boolean;
    reason?: string;
  },
) {
  try {
    await ctx.runMutation(internal.memoryLog.recordAttempt, args);
  } catch {
    // Observability must never break the duel path.
  }
}

/** Shared write path: get client, add, map timeouts, record attempt. */
async function addMemory(
  ctx: Pick<ActionCtx, "runMutation">,
  containerTag: string,
  content: string,
  documentId: string | undefined,
  opts?: { timeoutInSeconds?: number; metadataSource?: string },
): Promise<{ ok: true; containerTag: string } | { ok: false; reason: string }> {
  const timeoutInSeconds = opts?.timeoutInSeconds ?? 8;
  const client = getClient(timeoutInSeconds);
  if (!client) {
    await record(ctx, {
      kind: "write",
      containerTag,
      ok: false,
      reason: "no-key",
    });
    return { ok: false, reason: "no-key" };
  }

  try {
    await client.add(
      containerTag,
      {
        content,
        id: documentId,
        dreaming: "instant",
        metadata: { source: opts?.metadataSource ?? "spell-duel" },
      },
      { maxRetries: 0, timeoutInSeconds },
    );
    await record(ctx, { kind: "write", containerTag, ok: true, reason: "ok" });
    return { ok: true, containerTag };
  } catch (err) {
    const reason =
      err instanceof Error && err.name === "SupermemoryTimeoutError"
        ? "timeout"
        : "error";
    console.error("supermemory write failed", reason);
    await record(ctx, { kind: "write", containerTag, ok: false, reason });
    return { ok: false, reason };
  }
}

/**
 * Store one short memory for a human player after a duel finishes.
 * Document id is stable per duel+player for idempotent retries.
 */
export const storePlayerMemory = internalAction({
  args: {
    playerId: v.id("players"),
    content: v.string(),
    documentId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const containerTag = playerContainerTag(args.playerId);
    const content = sanitizeMemoryContent(args.content);
    if (!content) {
      await record(ctx, {
        kind: "write",
        containerTag,
        ok: false,
        reason: "empty",
      });
      return { ok: false as const, reason: "empty" };
    }
    return await addMemory(ctx, containerTag, content, args.documentId);
  },
});

/** Notable practice cast (epic+) — bounded, one document per spell. */
export const storePracticeMemory = internalAction({
  args: {
    playerId: v.id("players"),
    spellId: v.id("spells"),
    spellText: v.string(),
    tier: v.string(),
    damage: v.number(),
    elements: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args): Promise<{
    ok: boolean;
    reason?: string;
    containerTag?: string;
  }> => {
    const content = formatPracticeMemory({
      spellText: args.spellText,
      tier: args.tier,
      damage: args.damage,
      elements: args.elements,
    });
    const containerTag = playerContainerTag(args.playerId);
    if (!content) {
      await record(ctx, {
        kind: "write",
        containerTag,
        ok: false,
        reason: "empty",
      });
      return { ok: false, reason: "empty" };
    }
    return await addMemory(
      ctx,
      containerTag,
      content,
      `practice-${args.spellId}`,
    );
  },
});

async function searchOneNamespace(
  client: Supermemory,
  containerTag: string,
  query: string,
): Promise<string[]> {
  const response = await client.search(
    containerTag,
    {
      query,
      limit: RECALL_LIMIT,
      searchMode: "hybrid",
      rewriteQuery: false,
    },
    { maxRetries: 0, timeoutInSeconds: RECALL_TIMEOUT_MS / 1000 },
  );
  return snippetsFromSearchResults(response.results ?? [], RECALL_LIMIT);
}

/** Bound the whole multi-namespace recall — never stack per-namespace waits. */
async function withRecallTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => {
          const err = new Error("supermemory-recall-timeout");
          err.name = "SupermemoryTimeoutError";
          reject(err);
        }, ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Recall top memories for a caster (account + bounded merged guest namespaces).
 * Always resolves; empty on failure/timeout.
 */
export const recallPlayerMemories = internalAction({
  args: {
    playerId: v.id("players"),
    query: v.optional(v.string()),
    /** Test-only: skip SDK and record a failed read (exercised by check-memory). */
    forceFail: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const primaryTag = playerContainerTag(args.playerId);
    if (args.forceFail) {
      await record(ctx, {
        kind: "read",
        containerTag: primaryTag,
        ok: false,
        reason: "forced-fail",
      });
      return {
        ok: false as const,
        snippets: [] as string[],
        reason: "forced-fail",
      };
    }

    const client = getClient(RECALL_TIMEOUT_MS / 1000);
    if (!client) {
      await record(ctx, {
        kind: "read",
        containerTag: primaryTag,
        ok: false,
        reason: "no-key",
      });
      return { ok: false as const, snippets: [] as string[], reason: "no-key" };
    }

    const query = sanitizeMemoryContent(
      args.query?.trim() || "recent duel results signature spells",
      120,
    );

    let mergedGuestIds: Array<typeof args.playerId> = [];
    try {
      mergedGuestIds = await ctx.runQuery(
        internal.memoryLog.listMergedGuestPlayerIds,
        { accountId: args.playerId },
      );
    } catch {
      mergedGuestIds = [];
    }

    const tags = [
      primaryTag,
      ...mergedGuestIds
        .slice(0, MERGED_GUEST_NAMESPACE_LIMIT)
        .map((id) => playerContainerTag(id)),
    ];

    try {
      // Search primary + merged guest namespaces in parallel under ONE wall-clock budget.
      const settled = await withRecallTimeout(
        Promise.all(
          tags.map(async (tag) => {
            try {
              const found = await searchOneNamespace(client, tag, query);
              return { found, reason: found.length ? ("ok" as const) : ("empty" as const) };
            } catch (err) {
              const reason =
                err instanceof Error && err.name === "SupermemoryTimeoutError"
                  ? ("timeout" as const)
                  : ("error" as const);
              return { found: [] as string[], reason };
            }
          }),
        ),
        RECALL_TIMEOUT_MS,
      );

      const collected: string[] = [];
      let lastReason = "empty";
      for (const row of settled) {
        for (const s of row.found) {
          if (!collected.includes(s)) collected.push(s);
        }
        if (row.reason === "ok") lastReason = "ok";
        else if (lastReason !== "ok") lastReason = row.reason;
        if (collected.length >= RECALL_LIMIT) break;
      }

      const snippets = sanitizeRecalledSnippets(
        collected.slice(0, RECALL_LIMIT),
      );
      const ok = snippets.length > 0;
      await record(ctx, {
        kind: "read",
        containerTag: primaryTag,
        ok,
        reason: ok ? "ok" : lastReason,
      });
      return {
        ok,
        snippets,
        reason: ok ? "ok" : lastReason,
      };
    } catch (err) {
      const reason =
        err instanceof Error && err.name === "SupermemoryTimeoutError"
          ? "timeout"
          : "error";
      console.error("supermemory recall failed", reason);
      await record(ctx, { kind: "read", containerTag: primaryTag, ok: false, reason });
      return { ok: false as const, snippets: [] as string[], reason };
    }
  },
});

/**
 * Test helper: write then search a throwaway namespace (not a real player).
 * Exercises SDK path on the linked Convex deployment.
 */
export const testWriteAndSearch = internalAction({
  args: {
    suffix: v.optional(v.string()),
    content: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const suffix =
      sanitizeMemoryContent(args.suffix ?? crypto.randomUUID(), 40).replace(
        /[^a-zA-Z0-9_-]/g,
        "",
      ) || "x";
    const containerTag = `${MEMORY_TEST_TAG_PREFIX}${suffix}`;
    const content = sanitizeMemoryContent(
      args.content ??
        `Test duel won vs Morgrath · Adept (ko); dealt 42 dmg; elements fire/ice; signature "frost spark barrage" (rare)`,
    );

    const written = await addMemory(
      ctx,
      containerTag,
      content,
      `test-${suffix}`,
      { metadataSource: "spell-duel-test" },
    );
    if (!written.ok) {
      return {
        ok: false as const,
        containerTag,
        wrote: false,
        snippets: [] as string[],
        reason: written.reason,
      };
    }

    const client = getClient(RECALL_TIMEOUT_MS / 1000);
    if (!client) {
      await record(ctx, {
        kind: "read",
        containerTag,
        ok: false,
        reason: "no-key",
      });
      return {
        ok: false as const,
        containerTag,
        wrote: true,
        snippets: [] as string[],
        reason: "no-key",
      };
    }

    // Instant dreaming still needs a moment to index; retry search briefly.
    let snippets: string[] = [];
    let lastReason = "empty-search";
    for (let attempt = 0; attempt < 5; attempt++) {
      await new Promise((r) => setTimeout(r, attempt === 0 ? 1200 : 900));
      try {
        const response = await client.search(
          containerTag,
          {
            query: "duel won Morgrath frost spark",
            limit: RECALL_LIMIT,
            searchMode: "hybrid",
            rewriteQuery: false,
          },
          { maxRetries: 0, timeoutInSeconds: RECALL_TIMEOUT_MS / 1000 },
        );
        snippets = snippetsFromSearchResults(
          response.results ?? [],
          RECALL_LIMIT,
        );
        if (snippets.length > 0) {
          lastReason = "ok";
          break;
        }
        // Fallback: list documents to confirm the write is visible.
        try {
          const listed = await client.list(
            containerTag,
            "documents",
            { limit: 5, include: { content: true } },
            { maxRetries: 0, timeoutInSeconds: RECALL_TIMEOUT_MS / 1000 },
          );
          const docs = listed.documents ?? [];
          if (docs.length > 0) {
            const fromDocs = docs
              .map((d) =>
                sanitizeMemoryContent(
                  (d.content ?? d.summary ?? d.title ?? "") as string,
                  160,
                ),
              )
              .filter(Boolean);
            if (fromDocs.length) {
              snippets = fromDocs.slice(0, RECALL_LIMIT);
              lastReason = "ok-list";
              break;
            }
          }
        } catch {
          // list is only a test fallback
        }
        lastReason = "empty-search";
      } catch (err) {
        lastReason =
          err instanceof Error && err.name === "SupermemoryTimeoutError"
            ? "timeout"
            : "error";
        console.error("supermemory test search failed", lastReason);
      }
    }

    const ok = snippets.length > 0;
    await record(ctx, {
      kind: "read",
      containerTag,
      ok,
      reason: lastReason,
    });
    return {
      ok,
      containerTag,
      wrote: true,
      snippets,
      reason: lastReason,
    };
  },
});
