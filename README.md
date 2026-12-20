# Spell Duel

**Play:** https://spellduel.charancodes.com  
**Build sessions & Trail reviews (Entire):** https://entire.com/gh/compteccharan/spell-duel

Spell Duel is a live 1v1 wizard duel where you type your spells in plain words. There is no fixed spell list: an AI arena judge reads what you wrote and decides its tier (common up to mythic), how much damage it deals, and narrates the hit like a dramatic announcer. Repeat a spell and it gets weaker, and gets roasted. Built solo for the [Convex Build Break](https://buildbreak.sh/) hackathon.

## Features

- **Practice vs the Dummy** to learn casting, tiers and the echo penalty.
- **Duel the AI**: a Mastra rival agent that picks its own spells, taunts you, and comes in several difficulties (the apprentice is Bramble the Moss Sprout).
- **Live 1v1 rooms**: create a room, share a 5-character code or a `?room=CODE` link, and take alternating turns in real time. Leaving mid-duel forfeits; rematch is built in.
- **AI judge**: tiers, damage multipliers and narration from Gemini Flash-Lite through Mastra, with a `@google/genai` fallback, a local fallback scorer, and a judgement cache so identical spells resolve instantly.
- **Announcer memory**: Supermemory stores short summaries of past duels, and the announcer uses them to roast or compliment players across matches.
- **Accounts**: sign in with WorkOS AuthKit for a profile, stats, best spell and match history. Guest play still works, and guest progress merges into your account when you sign in.
- **Leaderboards**: separate top-20 PvP and vs-AI boards, ranked by wins, then win rate.
- **Polish**: hand-made pixel art, synthesized sound effects, CC0 music, a turn timer, mobile layout with a sticky cast bar, loading skeletons, friendly error banners, and a Sentry error boundary.

## Stack and Build Break partners

| Piece | Used for |
|---|---|
| **Convex** | Database, realtime queries, mutations, actions, scheduled functions (AI turns, watchdogs), auth checks |
| **WorkOS AuthKit** | Sign-in and server-verified identity |
| **Mastra** + Gemini Flash-Lite | Spell judge agent and AI rival agent |
| **Supermemory** | Per-player memory for announcer roasts and compliments |
| **Sentry** | Browser tracing, session replay, React error handling and error boundary |
| **Entire** | [Public agent sessions and Trail reviews](https://entire.com/gh/compteccharan/spell-duel) on every pull request |

Frontend: React 19, TypeScript and Vite, hosted on Vercel.

## Setup and run

Requirements: Node.js 22.18+ (the check scripts run TypeScript files directly with `node`), a Convex account, and (optionally) keys for the partners below.

```bash
git clone https://github.com/compteccharan/spell-duel.git
cd spell-duel
npm install
cp .env.example .env.local
npm run dev
```

`npm run dev` starts Convex and Vite together. On first run, `npx convex dev` links a Convex deployment.

**Client variables** (in `.env.local`, names only):

- `VITE_CONVEX_URL`
- `VITE_SENTRY_DSN` (optional)
- `VITE_WORKOS_CLIENT_ID`
- `VITE_WORKOS_REDIRECT_URI` (for local dev: `http://localhost:5173/callback`)

**Convex environment variables** (set with `npx convex env set NAME value`):

- `WORKOS_CLIENT_ID`
- `WORKOS_API_KEY`
- `GOOGLE_GENERATIVE_AI_API_KEY` (without it, the local fallback judge and rival are used)
- `SUPERMEMORY_API_KEY` (optional; without it, memory lines are skipped)

Build for production with `npm run build` (output in `dist/`).

### Checks

Scripts in `scripts/` exercise the game against a dev deployment. Checks that talk to Convex read `CONVEX_URL` from the environment:

```bash
node scripts/check-lib.mts
node scripts/check-music.mts
CONVEX_URL=https://<your-dev-deployment>.convex.cloud node scripts/check-room-flow.mts
CONVEX_URL=https://<your-dev-deployment>.convex.cloud node scripts/check-leaderboard.mts
CONVEX_URL=https://<your-dev-deployment>.convex.cloud node scripts/check-judge.mts --offline
```

## Build log

See [hackathon.md](hackathon.md) for the session-by-session build log and partner evidence.

## Art and audio credits

- **Art:** hand-drawn by code. Regenerate with `python3 art/gen_art.py` (writes SVGs into `public/art/`; preview under `art/preview.html`). See `art/README.md`.
- **SFX:** Web Audio synth in `src/audio/sfx.ts`; offline renderer `python3 audio/gen_audio.py`. See `audio/README.md`.
- **Music:** CC0 loops in `public/music/` via `src/audio/music.ts`: [Vampire's Piano](https://opengameart.org/content/vampires-piano) by TAD (match) and [Catmint](https://opengameart.org/content/catmint) by Kistol (lobby). Not AI-generated.
- No AI image or audio models were used.

## License

Apache-2.0. See [LICENSE.txt](LICENSE.txt).
