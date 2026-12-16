# Hackathon log

- **Project:** Spell Duel
- **Event:** Build Break
- **What it does:** Typed-spell wizard duels with an AI arena judge (tier, damage, narration), Practice vs Dummy, Duel the AI rivals, live 1v1 rooms, WorkOS AuthKit accounts with guest play + merge, and Supermemory-backed announcer memory across duels.
- **Live app:** https://spellduel.charancodes.com
- **Repo:** https://github.com/compteccharan/spell-duel
- **Frontend:** Vercel (project spell-duel, auto-deploys from master)
- **Convex deployment:** prod https://curious-sardine-228.convex.cloud (dev: stoic-hummingbird-468)
- **Components:** none
- **Partner stack:** convex, workos, mastra, supermemory, sentry
- **Convex features:** schema, indexes, query, mutation, actions, internal functions, scheduled functions, realtime queries, auth
- **Auth:** WorkOS
- **AI models:** google/gemini-3.5-flash-lite (via Mastra Agent; @google/genai fallback). Note: google/gemini-2.5-flash-lite rejected for new API keys.
- **Started:** 2026-12-15T05:00:17Z
- **Last updated:** 2026-12-16T08:34:46Z

## Partner evidence

- **Convex:** schema with players/rooms/duels/spells/judgements/rateLimits/llmBreaker/matchHistory/memoryAttempts, health query, cast + live room mutations/queries, AI judge action + apply/fizzle/watchdog internals, Gemini cooldown row, AI duel start/turn scheduler, AuthKit JWT validation, Supermemory schedule-from-finish (`convex/schema.ts`, `convex/auth.config.ts`, `convex/health.ts`, `convex/spells.ts`, `convex/rooms.ts`, `convex/aiDuel.ts`, `convex/players.ts`, `convex/judge.ts`, `convex/judgement.ts`, `convex/llmBreaker.ts`, `convex/memory.ts`, `convex/lib/stats.ts`, `convex/lib/scoring.ts`, `convex/lib/duel.ts`)
- **WorkOS:** AuthKit sign-in via `@workos-inc/authkit-react` + `ConvexProviderWithAuthKit`, server-verified identity with `ctx.auth` / `convex/auth.config.ts` customJwt providers; staging environment id `environment_01M9VSP7ZMSEZ1G7XT0CE96HBA` (`src/main.tsx`, `convex/auth.config.ts`, `convex/players.ts`, `package.json`)
- **Mastra:** Spell Duel Judge Agent + AI rival Agent with structured zod JSON (`{tier,multiplier,narration}` / `{taunt,spell}`), shared Gemini Flash-Lite model id `google/gemini-3.5-flash-lite`. A server cooldown skips the agents while Gemini returns 429/quota or other errors (`convex/judge.ts`, `convex/ai/rivalAgent.ts`, `convex/ai/model.ts`, `convex/ai/runAiTurn.ts`, `convex/llmBreaker.ts`, `package.json`)
- **Supermemory:** `supermemory` ^5.1.3 SDK in Node actions; per-player namespace/container tag `spell-duel:player:<playerId>`; writes short duel/practice summaries after finish; recall top ~4 before judging and again on a human cache hit (~1.5s timeout) for narration only; personal lines are not stored in the shared judgements cache; silent fallback on failure (`convex/memory.ts`, `convex/lib/memoryText.ts`, `convex/lib/stats.ts`, `convex/judge.ts`, `package.json`)
- **Sentry:** browser tracing, session replay, and React 19 error handlers via Sentry.init (`src/main.tsx`, `package.json`)

## Art and audio

All arena art is hand-made by code (pixel/SVG scanlines and geometry in `art/gen_art.py`, served from `public/art/` with `art.css`). SFX are synthesized with the Web Audio API (`src/audio/sfx.ts`) and the matching offline renderer (`audio/gen_audio.py`). Background music uses two CC0 OpenGameArt loops in `public/music/` (Vampire's Piano by TAD; Catmint by Kistol) via `src/audio/music.ts` — not AI-generated. No AI image or audio models were used for these packs.

## Log

### 2026-12-15 - working tree
Scaffolded Convex React Vite app, linked a cloud Convex deployment (`spell-duel`), installed partner packages, added duel schema (players, rooms, duels, spells) with indexes, and wired Sentry.init in main.tsx. Convex features: schema, indexes, query (`convex/schema.ts`, `convex/health.ts`, `src/main.tsx`).

### 2026-12-15 - local duel loop
Shipped a one-screen You vs Dummy duel: HP bars, spell input + Cast/Enter, floating damage and CSS cast flash, Dummy 5–15 retaliation, win/lose + Rematch. Added pure `baseDamage` scoring (elements, combos, length cap, repeat penalty, clamp 5–30) and `castSpell` mutation that writes text/player/damage/createdAt to `spells`. Convex features: schema, indexes, query, mutation (`convex/lib/scoring.ts`, `convex/spells.ts`, `convex/schema.ts`, `src/DuelScreen.tsx`, `src/App.tsx`, `src/index.css`).

### 2026-12-15 - working tree
Cross-cast echo penalty: `baseDamage` accepts optional recent spells, `castSpell` loads the player's last 5 via `by_player`, returns `{ damage, repeated }`, and the duel UI shows "Echo! weaker". Cleanup: renamed health query module, fixed Sentry evidence and Started date from git, collapsed `.gitignore` env rules, dropped Vite-useless `"use client"`. Convex features: indexes, mutation, query (`convex/lib/scoring.ts`, `convex/spells.ts`, `convex/health.ts`, `src/DuelScreen.tsx`).

### 2026-12-15 - working tree
Trail #14 fix pass: stable `spellDuel.guestId` + per-match id so echo history is per visitor/match; echo key uses `tokenize()` so punctuation matches; cast fizzle UI + catch; `castSpell` trims text and rejects oversize text/player via ConvexError; dropped unused `by_createdAt`. Review follow-up: max-clamp before echo penalty (then min 5), `maxLength={200}` on spell input, ConvexError `data` shown in cast errors. Convex features: mutation, indexes (`src/lib/guest.ts`, `src/DuelScreen.tsx`, `convex/lib/scoring.ts`, `convex/spells.ts`, `convex/schema.ts`).

### 2026-12-15 - go live
Deployed Convex functions to the prod deployment (curious-sardine-228) and hosted the Vite frontend on Vercel at https://spellduel.charancodes.com. The app does not call WorkOS yet; only the live-domain redirect, CORS and logout URLs were pre-registered in the WorkOS dashboard for the upcoming auth session.

### 2026-12-15 - session 3 live rooms
Lobby with Practice, Create Room, and Join by code (5-char codes, `?room=CODE` links). Server `createRoom` / `joinRoom` / `getRoom` / `castInRoom` / `rematch` / `leaveRoom` on guest identity; reactive HP/turn/last cast; input only on your turn; idempotent rematch. Alternating turns (host first; rematch loser-first) — see the header comment in `convex/rooms.ts`. Trail review: preserve custom display names on rejoin, mid-duel leave forfeits, shared UI helpers, and `scripts/check-room-flow.mts`. Follow-up: explicit lobby name updates (incl. back to Wizard), `closedByPlayerId` forfeit UI, drop unused `firstPlayerId`. Trail fix: optional duel `endReason` (`ko` | `forfeit`) so leave-after-KO does not show a forfeit victory. Convex features: schema, indexes, query, mutation, realtime queries (`convex/rooms.ts`, `convex/schema.ts`, `convex/lib/roomCode.ts`, `src/Lobby.tsx`, `src/RoomScreen.tsx`, `src/App.tsx`).

### 2026-12-15 - working tree
Session 4 — AI spell judge + game feel. Mastra Agent on Gemini Flash-Lite judges each cast to `{tier, multiplier, narration}` with zod validation, injection caps, 8s Mastra→GenAI budget→local fallback, and a `judgements` cache keyed by normalized spell text. `castInRoom` / Practice `castSpell` insert pending casts, schedule `internal.judge.judgeCast`, then `applyJudgement` applies HP (start 180, max hit 60) with echo + epic+ anti-farm. Server 20s `turnDeadline` with fizzle mutation; UI shows tier badge, narration, timer, stats, CSS tier/element FX, and `src/assets-slots/` for later art/audio. Checks: `scripts/check-judge.mts`, extended `scripts/check-room-flow.mts`. Trail #18: abandon after 6 consecutive fizzles, deadline-reject casts, single echo penalty, practice `useQuery` + watchdog, internal preview + insert-only cache + guest/global LLM rate limits, shared `TIERS`/duel helpers, `casterName` field. Convex features: actions, internal functions, scheduled functions, schema, mutations, queries (`convex/judge.ts`, `convex/judgement.ts`, `convex/lib/tiers.ts`, `convex/lib/duel.ts`, `convex/rooms.ts`, `convex/spells.ts`, `convex/schema.ts`, `src/RoomScreen.tsx`, `src/DuelScreen.tsx`, `src/assets-slots/`).

### 2026-12-15 - working tree
Session 5 — art + audio pack wired into Practice and rooms. Parallax `public/art` arena scene, pixel wizard/dummy/rival sprites (idle/cast/hit/KO), rune circles, tier banner announcer + sigil medallions, element impact FX, HP frames, countdown ring timer, mute toggle, and live Web Audio via `src/audio/sfx.ts` (cast/reveal/impact/ticks/ambient/victory). Room narration uses the rival’s display name instead of “the Dummy”; TurnTimer clamps remaining after the judging pause. Generators: `art/gen_art.py`, `audio/gen_audio.py`. Convex features: internal query context for opponent name (`convex/judgement.ts`, `convex/lib/tiers.ts`, `convex/judge.ts`, `src/assets-slots/`, `src/DuelScreen.tsx`, `src/RoomScreen.tsx`, `src/components/`).

### 2026-12-15 - working tree
Session 6 — real accounts with WorkOS AuthKit while guest play keeps working. `AuthKitProvider` + `ConvexProviderWithAuthKit` (devMode for localStorage refresh tokens without a custom auth domain), `/callback` + Vercel SPA rewrites, header sign-in/out + profile. `ensureAccount` / `mergeGuest` / `getProfile` with server identity from `ctx.auth`; rate limits key on WorkOS subject when signed in; duel-finish stats once via `statsAppliedAt`. UI: compact last-cast gem, arena-aligned stats, brighter Cast button. Checks: `scripts/check-accounts.mts`. Convex features: auth, schema, mutations, queries (`convex/auth.config.ts`, `convex/players.ts`, `convex/rooms.ts`, `convex/spells.ts`, `convex/lib/identity.ts`, `convex/lib/stats.ts`, `src/main.tsx`, `src/ProfileScreen.tsx`, `vercel.json`).

### 2026-12-15 - working tree
Session 7 — Duel the AI. Mastra rival Agent (`convex/ai/rivalAgent.ts`) on the same Gemini Flash-Lite path as the judge (`convex/ai/model.ts`) returns zod `{taunt,spell}`; spells go through `judgeCast` / `applyJudgement`. Difficulties Apprentice/Adept/Archmage with named rivals, server-side apprentice fizzle, Archmage counter-element hint, 1.5–3s thinking delay + AI watchdog, fallback spell lists in `scoring.ts`, vs-AI `aiWins`/`aiLosses` (not PvP streaks). Lobby illustrated mode tiles + compact play header; `scripts/check-ai.mts`. Convex features: schema, mutations, actions, scheduled functions (`convex/aiDuel.ts`, `convex/ai/runAiTurn.ts`, `convex/ai/rivals.ts`, `convex/judgement.ts`, `convex/lib/stats.ts`, `src/Lobby.tsx`, `src/AiDuelScreen.tsx`).

### 2026-12-15 - working tree
Session 8 — real CC0 bed music. Replaced the synthesized ambient drone (pink-noise wind bed) with Vampire's Piano (TAD) for match screens and Catmint (Kistol) for lobby/profile/callback; OGG loops + MP3 fallback in `public/music/`, driven by `src/audio/music.ts` / `useMusicTrack` from App, mute-aware crossfade under SFX. Removed `startAmbient`/`stopAmbient` from the SFX bundle and offline `ambient_loop` render. Credits in README + this log. No Convex backend changes.

### 2026-12-15 - working tree
Session 9 — Supermemory-powered announcer memory. After each finished PvP/AI duel (and notable epic+ practice casts), a `"use node"` internal action stores a short sanitized summary under namespace/container tag `spell-duel:player:<playerId>` (guest or WorkOS account id). Before LLM judging, recall top ~3–5 memories (~1.5s overall timeout across primary + merged-guest namespaces) into a delimited untrusted PLAYER HISTORY block used only for a narration rewrite after scoring; playful references by `{caster}` name only. Memory-aware casts skip the shared judgements cache write entirely (`shouldCache` / `memoryAware`) so one player's history never leaks to another. Supermemory failures fall back silently to existing narration. Evidence: SDK `supermemory@^5.1.3`, `SUPERMEMORY_API_KEY` via `process.env`, `scripts/check-memory.mts`. Convex features: actions, scheduled functions, schema (`convex/memory.ts`, `convex/memoryLog.ts`, `convex/lib/memoryText.ts`, `convex/lib/stats.ts`, `convex/judge.ts`, `convex/judgement.ts`, `convex/schema.ts`, `convex/testHelpers.ts`).

### 2026-12-16 - working tree
Session 10 — remembered lines on cached spells, and a quiet fallback when Gemini is out. A human cache hit keeps the shared tier and multiplier (no scoring call) but still recalls that caster. If snippets come back and the player’s LLM budget allows, only the narration is personalized, and that line is never written onto the shared judgements row (`timesCast` still increments). AI casters stay on the generic template. Quota/429 opens a 10-minute server cooldown and other model errors open a 1-minute one, so the judge, rivals, and memory narration skip Gemini and use a varied local judge — epic-sounding spells can still reach epic from keywords. `check-judge` and `check-ai` accept `--offline` and, when the breaker is open, print `skipped: breaker open/quota` instead of failing. Convex features: schema, queries, mutations, actions (`convex/judge.ts`, `convex/judgement.ts`, `convex/llmBreaker.ts`, `convex/lib/tiers.ts`, `convex/lib/llmErrors.ts`, `convex/ai/runAiTurn.ts`, `convex/schema.ts`, `scripts/check-memory.mts`, `scripts/check-judge.mts`, `scripts/check-ai.mts`).
