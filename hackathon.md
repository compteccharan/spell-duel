# Hackathon log

- **Project:** Spell Duel
- **Event:** Build Break
- **What it does:** Typed-spell wizard duels — Practice vs Dummy, plus live 1v1 rooms with shareable codes and alternating turns.
- **Live app:** https://spellduel.charancodes.com
- **Repo:** https://github.com/compteccharan/spell-duel
- **Frontend:** Vercel (project spell-duel, auto-deploys from master)
- **Convex deployment:** prod https://curious-sardine-228.convex.cloud (dev: stoic-hummingbird-468)
- **Components:** none
- **Partner stack:** convex, sentry
- **Convex features:** schema, indexes, query, mutation, realtime queries
- **Auth:** none
- **AI models:** none
- **Started:** 2026-12-15T05:00:17Z
- **Last updated:** 2026-12-15T08:20:00Z

## Partner evidence

- **Convex:** schema with players/rooms/duels/spells indexes, health query, castSpell + live room mutations/queries, pure scoring helper (`convex/schema.ts`, `convex/health.ts`, `convex/spells.ts`, `convex/rooms.ts`, `convex/lib/scoring.ts`)
- **Sentry:** browser tracing, session replay, and React 19 error handlers via Sentry.init (`src/main.tsx`, `package.json`)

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
