# Hackathon log

- **Project:** Spell Duel
- **Event:** Build Break
- **What it does:** Typed-spell live 1v1 wizard duel. Built for Convex Build Break.
- **Live app:** not deployed
- **Repo:** https://github.com/compteccharan/spell-duel
- **Frontend:** not deployed
- **Convex deployment:** https://stoic-hummingbird-468.convex.cloud
- **Components:** none
- **Partner stack:** convex, sentry
- **Convex features:** schema, indexes, query
- **Auth:** none
- **AI models:** none
- **Started:** 2026-12-15T05:00:47Z
- **Last updated:** 2026-12-15T05:47:12Z

## Partner evidence

- **Convex:** schema with players/rooms/duels/spells indexes plus health query (`convex/schema.ts`, `convex/myFunctions.ts`)
- **Sentry:** client init guarded by VITE_SENTRY_DSN (`src/main.tsx`, `package.json`)

## Log

### 2026-12-15 - working tree
Scaffolded Convex React Vite app, linked a cloud Convex deployment (`spell-duel`), installed partner packages, added duel schema (players, rooms, duels, spells) with indexes, and wired Sentry.init in main.tsx. Convex features: schema, indexes, query (`convex/schema.ts`, `convex/myFunctions.ts`, `src/main.tsx`).
