# Architecture

How sloval is built, and why. Read a package's page before changing the package: many choices that look odd are deliberate, and the page gives the reason. When a change makes a page wrong, correct the page with it.

| Page | What it covers |
| --- | --- |
| [core.md](core.md) | The invoice model, e-SLOG and UBL, payment references, UPN QR codes, rendering, ZIERDED |
| [validate.md](validate.md) | The EN 16931 rule texts, schema checks, business rules, Slovenian checks, explanations, KoSIT |
| [lookup.md](lookup.md) | Working days and deadlines, company lookups, the VIES check |
| [mcp.md](mcp.md) | The MCP tools and resources, the stdio and HTTP servers, reading images |

[docs/BRIEF.md](../BRIEF.md) has the plan this came from. Where the two differ, these pages are right.

## Layout

- `packages/core` holds the invoice model, e-SLOG and UBL in/out, UPN QR and payment references, and the renderer. It is pure, so the same code runs in the free offline MCP server and on the hosted side.
- `packages/validate` (XSD checks, EN 16931 and Slovenian rules, KoSIT client) builds on core and on `packages/en16931-data`, which is data only (the EN 16931 rules, under the EUPL 1.2).
- `packages/lookup` (working days, FURS/PRS imports, VIES) stands on its own.
- `packages/mcp` (stdio and Streamable HTTP) is a thin wrapper around the other packages. The REST API will be another, `packages/api`, which doesn't exist yet.
- Core never depends on another package.
- The model uses EN 16931 semantics (BT-n/BG-n business terms). e-SLOG 2.0 and UBL are two syntaxes over that one model, so `invoice_convert` parses into the model and writes the other syntax.
- The plan has a hosted side, which doesn't run yet. KoSIT, the company lookups (a database of about 140 MB) and the VIES check belong there. Every other tool must work offline.

## Core stays pure

Core purity is enforced twice:

- The `sloval/pure-core` block in `eslint.config.js` bans Node built-ins, network globals, `process`, dynamic `import()` and reading the clock in `packages/core/src`, `packages/en16931-data/src` and `packages/lookup/src/calendar` (test files are exempt). `test/pure-core.test.ts` checks that those rules still fire.
- Each package builds with its own `tsconfig.build.json`. Core's build, and the EN 16931 data's, has `types: []` and only the ES2023 lib, so a Node or DOM API there fails to compile. The lookup calendar has only the lint check, because the rest of `packages/lookup` builds with Node's types.

## Builds and exports

- The root `tsconfig.json` (with Node types, no emit) type-checks everything. The editor and ESLint use it too.
- Workspace packages export their TypeScript source under the `@sloval/source` condition, next to `dist`. The root tsconfig (`customConditions`) and `vitest.config.ts` resolve that condition, so type checks and tests use source without a build. Each package's `tsconfig.build.json` doesn't, so builds use the dependencies' `dist`, and `pnpm -r build` builds core first. The published packages leave the condition out (`publishConfig.exports`), as all but the EN 16931 data ship without their source, and publish publicly (`publishConfig.access`). Each build empties `dist` first, since tsc never removes what an earlier build wrote, and packing builds first (`prepack`). No build writes source maps: the JavaScript is the source without its types. Each package has a README for npm and a `repository` of `github.com/sloval/sloval`, this repository's address; npm's trusted publishing needs that address exactly. `test/packages.test.ts` holds each package to this.

## Releases

The five packages are released together, under one version. A version tag makes the release workflow stage them on npm, with provenance, and they go live when the maintainer approves them with two-factor authentication. npm trusts the workflow, through GitHub's OIDC token, to stage but not to publish, so CI holds no npm token that could leak. No npm token can publish the packages without a two-factor code either, so neither a stray tag nor a hijacked workflow can put a release live. npm sets up trusted publishing only for a package that exists, so a new package's first version is published by hand (docs/COMMANDS.md, »Releasing«).

- A release bumps the five packages, `packages/mcp/server.json` and `SERVER_VERSION` together, which `test/packages.test.ts` checks. The release workflow checks that the tag names that version.
- Version tags (`v*`) can't be moved or deleted (a ruleset), so each one points at what was released.
- `server.json` lists the server in the MCP Registry as `io.github.sloval/sloval`, a name GitHub Actions proves from the `sloval` org and that can never change. The package claims it (`mcpName`), and the MCP Registry workflow publishes it.
- `@sloval/mcp` has one command, `sloval-mcp`, so `npx -y @sloval/mcp` runs it. The HTTP server is `dist/bin/http.js`, not a command.
- No published package has `"private": true`: npm refuses a private package, which a dry run doesn't show.
