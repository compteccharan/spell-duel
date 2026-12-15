# Hackathon log format

Use this reference whenever creating or updating `hackathon.md`.

## Contents

- Header format
- Partner evidence
- Field rules
- Entry format
- Convex detection guide
- Backfill and update rules

## Header format

Keep these labels and this order. Use `none` or `not deployed` where the field
rules allow it. The labels match the Convex hackathon skill, with `Partner
stack` added after `Components` and a `Partner evidence` section before the log.

```markdown
# Hackathon log

- **Project:** StandupSync
- **Event:** Build Break
- **What it does:** Realtime async standups with AI summaries of team blockers.
- **Live app:** https://standupsync.convex.site
- **Repo:** https://github.com/team/standupsync
- **Frontend:** Convex static hosting
- **Convex deployment:** https://standupsync-prod.convex.cloud
- **Components:** @convex-dev/agent, @convex-dev/rate-limiter
- **Partner stack:** convex, workos, firecrawl
- **Convex features:** queries, mutations, actions, crons, full-text search
- **Auth:** WorkOS
- **AI models:** gpt-5.6
- **Started:** 2026-12-14T17:02:11Z
- **Last updated:** 2026-12-21T09:41:55Z

## Partner evidence

- **Convex:** schema, queries, mutations, actions (`convex/schema.ts`, `convex/standups.ts`)
- **WorkOS:** AuthKit sign-in (`convex/auth.config.ts`, `src/main.tsx`)
- **Firecrawl:** scrapes linked pages for summaries (`convex/scrape.ts`)

## Log
```

## Field rules

- **Project:** Use the product name from a manifest or visible app copy. Fall
  back to the folder name.
- **Event:** Write `Build Break`.
- **What it does:** Write one factual sentence grounded in the app or its docs.
  Use `Not documented yet` if the purpose cannot be inferred.
- **Live app:** Use one public app URL. Accept `*.convex.site`, `*.chatgpt.site`,
  custom domains, or another public frontend. Use `not deployed` when absent.
- **Repo:** Use a normalized public remote URL, `private`, or `none`.
- **Frontend:** Use `Codex Sites`, `Convex static hosting`, `Vercel`, `Netlify`,
  `Other`, or `not deployed`. When config for two hosts is checked in, name
  the one the project's own settings mark as active. Detect it from checked-in deployment config or the
  live host.
- **Convex deployment:** Use a public `*.convex.cloud` URL. A checked-in
  `*.convex.site` URL for the same deployment is fine when no `.cloud` URL is
  visible. Use `unknown` when the app is clearly live and no URL is checked in,
  and `not deployed` only when nothing shows a deployment.
- **Components:** List every component registered in `convex/convex.config.ts`
  by package name, once each, from any package scope. Use `none` when no
  component is registered.
- **Partner stack:** List partner ids from `references/partners.md`, lowercase,
  comma separated, in that file's order. Include only partners with an entry in
  the partner evidence section. These ids match the choices on the Build Break
  submit form. Use `none yet` when nothing is proven.
- **Convex features:** Use short feature names backed by code, or `none yet`.
- **Auth:** Use `Convex Auth`, `WorkOS`, `Clerk`, `Better Auth`, `Other`, or
  `none`. Name the one that is on by default. Write `Other` with the package
  name in parentheses for a library not on this list. The `@convex-dev/auth` package plus `convex/auth.ts` or
  `convex/auth.config.ts` proves Convex Auth; v1 and the current v2 release
  both use that package, and v2 also registers its auth component in
  `convex/convex.config.ts`. A `convex/auth.config.ts` that points at an
  external provider domain proves the named third party provider, and
  `@convex-dev/better-auth` registered in `convex/convex.config.ts` proves
  Better Auth.
- **AI models:** Record model identifiers backed by evidence, or `none`. A
  `convexGateway("provider/model")` call names the model directly; log that id
  and note it runs through the Convex AI Gateway.
- **Started:** Use the first meaningful commit time. Without Git, use the
  earliest trustworthy source-file modification time. Write UTC ISO 8601.
- **Last updated:** Use the time of the latest logged evidence. Write UTC ISO
  8601. Do not change it on a no-op run.

## Partner evidence

Keep this section between the header and `## Log`. Write one line per partner in
the `Partner stack` field, in the same order.

- Start with the partner name in bold, as written in `references/partners.md`.
- Say in a few words what the app does with it.
- End with the files that prove it, in backticks inside parentheses.
- Say `build tooling` when the proof is agent, CI, or developer config instead
  of app code.
- Remove a line when its evidence is gone from the repository, and remove the
  id from `Partner stack` in the same edit.
- Never list a partner on the builder's word alone.

```markdown
## Partner evidence

- **Convex:** schema, queries, mutations, crons (`convex/schema.ts`, `convex/crons.ts`)
- **Sentry:** error capture in the client (`src/main.tsx`, `package.json`)
- **Firecrawl:** build tooling, MCP server for the coding agent (`.mcp.json`)
```

## Entry format

Append entries oldest to newest. Use a short commit SHA when Git exists. Use the
date alone without Git.

```markdown
### 2026-12-14 - 3f2a91c
Set up teams, members, and standups with indexes on teamId and postedAt. Added
the first query and mutation for posting a standup. Convex features: schema,
indexes, query, mutation (`convex/schema.ts`, `convex/standups.ts`).
```

For a working tree update without a new commit, label the entry `working tree`:

```markdown
### 2026-12-17 - working tree
Added the submission screen and wired it to the existing create mutation
(`src/components/SubmissionForm.tsx`).
```

Do not add another `working tree` entry for the same unchanged diff. Update the
existing entry only when the uncommitted work itself changed and remains part of
the same work session.

## Write mail behavior without addresses

A log entry about email is about what the code did, not who it wrote to. Never
paste a real address, a `From` display name, or a person's name pulled from a
message. Replace any address-shaped text with `[redacted inbox]` before saving.

Do not write this:

```markdown
### 2026-12-19 - 4c1d90a
Round trip proven. A claim went out from claims-1949@example.com, a human
replied from Gmail, and the webhook routed the reply back onto the case.
```

Write this:

```markdown
### 2026-12-19 - 4c1d90a
Round trip proven on the dev deployment. A claim sent from the case inbox, the
reply arrived through the signed AgentMail webhook, and thread routing moved the
case to negotiating (`convex/http.ts`, `convex/letters.ts`).
```

The rewrite keeps every fact a judge or reader needs: the provider, the signed
webhook, the routing rule, and the files that prove it. Provider names, webhook
paths, and env var names such as `AGENTMAIL_INBOX_ID` stay. Values do not.

## Convex detection guide

Use code and configuration as proof. Match equivalent imports and names when a
project wraps the Convex APIs.

| Evidence | Log as |
|---|---|
| `defineSchema`, `defineTable` | schema, tables |
| `.index(` | indexes |
| `.searchIndex(` | full-text search |
| `.vectorIndex(` or vector search calls | vector search |
| `query`, `internalQuery` | queries |
| `mutation`, `internalMutation` | mutations |
| `action`, `internalAction` | actions |
| `httpAction`, `httpRouter` | HTTP actions |
| `crons` | crons |
| `ctx.scheduler` | scheduled functions |
| `storage.` | file storage |
| `useQuery` | realtime queries |
| `usePaginatedQuery` | paginated queries |
| `app.use(` in `convex.config.ts` | registered component |
| `@convex-dev/auth` plus `convex/auth.ts` or `auth.config.ts` | Convex Auth |
| `@convex-dev/auth/convex.config` used in `convex/convex.config.ts` | Convex Auth v2 |
| `@convex-dev/better-auth` registered in `convex/convex.config.ts` | Better Auth |
| `convex/auth.config.ts` naming an external provider domain | that provider in Auth |
| `convexGateway(` in an action | AI Gateway; its argument is the model id |

Check all manifest dependency sections when identifying auth and component
packages. Search nested manifests in monorepos. A package name proves only that
the package is present; require configuration or source use before claiming the
feature is active.

## Backfill and update rules

- Use chronological Git history for a start backfill.
- Put all work from before 2026-12-14, the first day of Build Break, in one
  first entry headed `### before Build Break`. Two to six lines, no SHA.
- Aim for one entry per work session, and no more than about three a day.
- Date a grouped entry by its newest commit, in UTC.
- Skip commits that only change docs, blog content, or a changelog.
- Skip mechanical commits that only change generated output, lockfiles without
  a dependency change, or formatting without behavior changes.
- Skip commits that only install or update agent tooling: `.agents/skills/`,
  `.claude/skills/`, `convex/_generated/` (including `ai/guidelines.md`), and
  the CLI-managed sections of `AGENTS.md`, `CLAUDE.md`, or `convex.json` that
  `npx convex ai-files install` writes. Setting up an agent is not product
  progress.
- Group commits only when they form one clear unit and retain the newest SHA in
  the heading so the next update has a stable boundary.
- Inspect both committed and uncommitted work on an update.
- Summarize behavior first, then name the main files and Convex features.
- Do not claim a deployment, integration, model, component, or feature without
  local evidence or an explicit user statement.
- Preserve user-written corrections unless newer evidence disproves them.
