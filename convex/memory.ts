"use node";

/**
 * Supermemory-backed player memory (v5 SDK namespaces = container tags).
 * Failures/timeouts never throw to callers that expect graceful fallback.
 */
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { Supermemory } from "supermemory";
import {
  MEMORY_TEST_TAG_PREFIX,
  RECALL_LIMIT,
  RECALL_TIMEOUT_MS,
  formatPracticeMemory,
  playerContainerTag,
  sanitizeMemoryContent,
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
  ctx: { runMutation: (ref: any, args: any) => Promise<unknown> },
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

    const client = getClient(8);
    if (!client) {
      await record(ctx, {
        kind: "write",
        containerTag,
        ok: false,
        reason: "no-key",
      });
      return { ok: false as const, reason: "no-key" };
    }

    try {
      await client.add(
        containerTag,
        {
          content,
          id: args.documentId,
          dreaming: "instant",
          metadata: { source: "spell-duel" },
        },
        { maxRetries: 0, timeoutInSeconds: 8 },
      );
      await record(ctx, { kind: "write", containerTag, ok: true, reason: "ok" });
      return { ok: true as const, containerTag };
    } catch (err) {
      const reason =
        err instanceof Error && err.name === "SupermemoryTimeoutError"
          ? "timeout"
          : "error";
      console.error("supermemory write failed", reason);
      await record(ctx, { kind: "write", containerTag, ok: false, reason });
      return { ok: false as const, reason };
    }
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
    const client = getClient(8);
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
          id: `practice-${args.spellId}`,
          dreaming: "instant",
          metadata: { source: "spell-duel" },
        },
        { maxRetries: 0, timeoutInSeconds: 8 },
      );
      await record(ctx, { kind: "write", containerTag, ok: true, reason: "ok" });
      return { ok: true, containerTag };
    } catch (err) {
      const reason =
        err instanceof Error && err.name === "SupermemoryTimeoutError"
          ? "timeout"
          : "error";
      console.error("supermemory practice write failed", reason);
      await record(ctx, { kind: "write", containerTag, ok: false, reason });
      return { ok: false, reason };
    }
  },
});

/**
 * Recall top memories for a caster. Always resolves; empty on failure/timeout.
 */
export const recallPlayerMemories = internalAction({
  args: {
    playerId: v.id("players"),
    query: v.optional(v.string()),
    /** Test-only: skip SDK and record a failed read. */
    forceFail: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const containerTag = playerContainerTag(args.playerId);
    if (args.forceFail) {
      await record(ctx, {
        kind: "read",
        containerTag,
        ok: false,
        reason: "forced-fail",
      });
      return { ok: false as const, snippets: [] as string[], reason: "forced-fail" };
    }

    const client = getClient(RECALL_TIMEOUT_MS / 1000);
    if (!client) {
      await record(ctx, {
        kind: "read",
        containerTag,
        ok: false,
        reason: "no-key",
      });
      return { ok: false as const, snippets: [] as string[], reason: "no-key" };
    }

    const query = sanitizeMemoryContent(
      args.query?.trim() || "recent duel results signature spells",
      120,
    );

    try {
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
      const snippets = snippetsFromSearchResults(response.results ?? [], RECALL_LIMIT);
      await record(ctx, {
        kind: "read",
        containerTag,
        ok: true,
        reason: snippets.length ? "ok" : "empty",
      });
      return { ok: true as const, snippets, reason: "ok" };
    } catch (err) {
      const reason =
        err instanceof Error && err.name === "SupermemoryTimeoutError"
          ? "timeout"
          : "error";
      console.error("supermemory recall failed", reason);
      await record(ctx, { kind: "read", containerTag, ok: false, reason });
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
    forceFail: v.optional(v.boolean()),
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

    if (args.forceFail) {
      await record(ctx, {
        kind: "write",
        containerTag,
        ok: false,
        reason: "forced-fail",
      });
      await record(ctx, {
        kind: "read",
        containerTag,
        ok: false,
        reason: "forced-fail",
      });
      return {
        ok: false as const,
        containerTag,
        wrote: false,
        snippets: [] as string[],
        reason: "forced-fail",
      };
    }

    const client = getClient(8);
    if (!client) {
      await record(ctx, {
        kind: "write",
        containerTag,
        ok: false,
        reason: "no-key",
      });
      return {
        ok: false as const,
        containerTag,
        wrote: false,
        snippets: [] as string[],
        reason: "no-key",
      };
    }

    try {
      await client.add(
        containerTag,
        {
          content,
          id: `test-${suffix}`,
          dreaming: "instant",
          metadata: { source: "spell-duel-test" },
        },
        { maxRetries: 0, timeoutInSeconds: 8 },
      );
      await record(ctx, { kind: "write", containerTag, ok: true, reason: "ok" });
    } catch (err) {
      const reason =
        err instanceof Error && err.name === "SupermemoryTimeoutError"
          ? "timeout"
          : "error";
      console.error("supermemory test write failed", reason);
      await record(ctx, { kind: "write", containerTag, ok: false, reason });
      return {
        ok: false as const,
        containerTag,
        wrote: false,
        snippets: [] as string[],
        reason,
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
