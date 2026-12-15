# Build Break partner stack

Generated from https://buildbreak.sh/. Reinstall the skill or download this file again to pick up new partners:
https://raw.githubusercontent.com/waynesutton/buildbreak/main/skills/buildbreak/references/partners.md

Use the id in the `Partner stack` field of `hackathon.md` and the name in the
`Partner evidence` section. The ids match the choices on the Build Break submit form.

| id | Partner | Site |
|---|---|---|
| convex | Convex | https://www.convex.dev |
| workos | WorkOS | https://workos.com |
| firecrawl | Firecrawl | https://firecrawl.dev |
| daytona | Daytona | https://daytona.io |
| treg | Treg | https://treg.to |
| photon | Photon | https://photon.codes |
| composio | Composio | https://composio.dev |
| mastra | Mastra | https://mastra.ai |
| assemblyai | AssemblyAI | https://www.assemblyai.com |
| revyl | Revyl | https://revyl.com |
| supermemory | Supermemory | https://supermemory.ai |
| entire | Entire | https://entire.com |
| sentry | Sentry | https://sentry.io |

## Known signals

These are starting points, not the full list. A package or variable name shows
where to look. Source or config that uses it is the proof.

### Convex

- Packages: `convex`, `@convex-dev/*`
- Environment variable names: `CONVEX_DEPLOYMENT`, `VITE_CONVEX_URL`, `NEXT_PUBLIC_CONVEX_URL`
- Files: `convex/`

### WorkOS

- Packages: `@workos-inc/node`, `@workos-inc/authkit-react`, `@workos-inc/authkit-nextjs`, `@convex-dev/workos`, `@convex-dev/workos-authkit`
- Environment variable names: `WORKOS_API_KEY`, `WORKOS_CLIENT_ID`

### Firecrawl

- Packages: `firecrawl`, `@mendable/firecrawl-js`
- Environment variable names: `FIRECRAWL_API_KEY`

### Daytona

- Packages: `@daytona/sdk`, `@daytonaio/sdk`
- Environment variable names: `DAYTONA_API_KEY`

### Photon

- Packages: `spectrum-ts`, `@photon-ai/imessage-kit`, `@photon-ai/advanced-imessage-kit`

### Composio

- Packages: `@composio/core`, `composio-core`
- Environment variable names: `COMPOSIO_API_KEY`

### Mastra

- Packages: `@mastra/core`, `mastra`, `@convex-dev/mastra`

### AssemblyAI

- Packages: `assemblyai`
- Environment variable names: `ASSEMBLYAI_API_KEY`

### Supermemory

- Packages: `supermemory`, `@supermemory/tools`
- Environment variable names: `SUPERMEMORY_API_KEY`

### Sentry

- Packages: `@sentry/*`
- Environment variable names: `SENTRY_DSN`, `SENTRY_AUTH_TOKEN`

## Partners without known signals

A partner with no entry above still counts. Look for its site's domain, or its
name as a whole word, in dependencies, imports, checked-in config files, CI
workflows, MCP server entries, and API hosts called from source. Search source
and config only. Docs and blog posts that mention a partner are not proof.
