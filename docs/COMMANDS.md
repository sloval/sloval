# Commands

What each command does, and how the generated files are kept up to date. Scripts in `scripts/` are TypeScript run by Node's type stripping (`node --experimental-strip-types`). They are type-checked with the rest, but they aren't part of core and may use Node APIs.

## Tests

`pnpm install`, then `pnpm lint`, `pnpm typecheck`, `pnpm build` and `pnpm test`. CI (`.github/workflows/ci.yml`) runs all four on Node 22, 24 and 26, and the image tests (`packages/mcp/src/image.test.ts`) on Windows.

Vitest runs from the root config. To narrow it:

- one file: `pnpm vitest run packages/core/src/x.test.ts`
- one package: `pnpm vitest run packages/core`
- by test name: `pnpm vitest run -t "name"`
- watch mode: `pnpm test:watch`

OpenPeppol's example invoices and Peppol's Schematron aren't in the repository, as OpenPeppol states no licence for them. Vitest's global setup (`test/global-setup.ts`) downloads them from OpenPeppol's repository at the pinned commit, checks each against its SHA-256 (`scripts/peppol-sources.ts`), and keeps them in `.cache/peppol-bis-3/`, so the first test run needs the network. `pnpm kosit:corpus` and `pnpm kosit:daemon-check` download them too. A new Peppol release needs new pins there.

## Generated files

Generated files are checked by file-snapshot tests, and CI fails if they are out of date. After a deliberate change, regenerate them with `pnpm vitest run -u`, review the diff and commit. They are:

- `packages/core/schema/invoice.schema.json` and `upn-qr.schema.json`, from the models;
- `fixtures/eslog/*.xml` and `fixtures/ubl/*.xml`, the writers' output for each model fixture;
- `fixtures/eslog-read/*.json`, the e-SLOG reader's output for the official VAT-code examples;
- `fixtures/ubl-from-eslog/*.xml`, the same examples converted to UBL;
- `fixtures/upn-qr/*.txt` and `*.svg`, the UPN QR text and symbol of each example in `packages/core/src/upn/svg.test.ts`, and the code `invoice.test.ts` makes for an invoice;
- `fixtures/render/*.html`, the HTML page of each model fixture and official VAT-code example in Slovene, of one in English, and of the payable standard-rate example with its UPN QR code;
- `fixtures/kosit-corpus.json`, KoSIT's results for the rule comparison corpus (regenerate with `pnpm kosit:corpus`, not `-u`);
- `packages/validate/src/schemas.generated.ts` (the XSDs) and `packages/en16931-data/src/official.generated.ts` (the rules and code lists), both from docs/sources;
- `packages/core/src/compliance/zierded.generated.ts`, ZIERDED's articles from docs/sources, by `test/zierded.test.ts`, and `fixtures/compliance/*.md`, the Markdown of its overview, topics and whole text, by `packages/core/src/compliance/zierded.test.ts`;
- `fixtures/render/pdf.json`, the page count and SHA-256 of each example's PDF.

`packages/core/src/upn/purpose-codes.generated.ts` isn't regenerated with `-u`: `pnpm purpose-codes` writes it, and `test/purpose-codes.test.ts` holds it to the pins in `scripts/purpose-codes-lib.ts`.

`packages/core/src/render/fonts.generated.ts` isn't either: `pnpm fonts` writes it from the pinned Noto Sans release, and `test/fonts.test.ts` holds it to the pins in `scripts/fonts-lib.ts`.

## KoSIT

`pnpm kosit [file.xml …]` validates UBL with the KoSIT validator and the Peppol BIS 3.0.21 configuration. Both are pinned and cached in `.cache/kosit/`, and their SHA-256 is checked on every run. It needs Java 11 or later (the container has Temurin 21).

- Without arguments it checks every UBL golden file.
- Official Peppol content must come through with no messages at all.
- Golden files whose data breaks Peppol rules are listed in `EXPECTED_MESSAGES` in `scripts/kosit.ts`. KoSIT must give exactly those messages, warnings included and counted, so a writer regression still shows.
- CI runs it in a job of its own.

`pnpm kosit:corpus` runs KoSIT over the rule comparison corpus and records the results in `fixtures/kosit-corpus.json`. Run it after adding mutants, and commit the recording.

`docker compose up kosit` runs KoSIT as a daemon in Docker, on http://127.0.0.1:8081. `pnpm kosit:daemon` runs it there without Docker.

`pnpm kosit:daemon-check [url]` sends the corpus to a KoSIT daemon through our client. It requires the same results as the command line (`fixtures/kosit-corpus.json`). Without a URL it starts the daemon itself. CI builds the container and checks it this way. Add `--record` to re-record `fixtures/kosit-daemon/` for the client's tests.

## The weekly check

`pnpm peppol-watch` checks whether Peppol has published a newer BIS Billing release than the one in docs/sources, KoSIT a newer configuration than the one `scripts/kosit-lib.ts` pins, or Docker Hub a newer build of the KoSIT container's Java image, whether PISRS lists anything new for ZIERDED, and whether ZBS's site has new or changed documents. A scheduled workflow (`.github/workflows/peppol-watch.yml`) runs it every Monday and fails, so GitHub sends a notification, when any is out. In a public repository, GitHub turns scheduled workflows off after 60 days without activity, so after a quiet spell check that it still runs.

- Peppol releases new rules about every six months (May and November), and each becomes mandatory a few months later. Nothing else notices: our tests keep passing against the old rules.
- When it fails, update before the mandatory date it prints (a hotfix may have none): the sources and docs/SOURCES.md, the KoSIT pin (in `scripts/kosit-lib.ts` and `services/kosit/Dockerfile`), the generated files, and anything the release notes change.
- ZIERDED: it asks PISRS's API for the Act's record and its links, and fails on a version of its text other than the original, an end of validity or a new date it applies from, an implementing regulation, a planned change, or an act that amends, interprets or consolidates it. Update the topics (`packages/core/src/compliance/zierded.ts`, `ZIERDED_CHECKED`), and the sources for a new text, then record what they reflect in `ZIERDED_VERSIONS` or `ZIERDED_REGULATIONS` in the script. Art. 27 called for the minister of finance's regulations by 6 December 2026; none was listed on 4 December.
- ZBS (`scripts/zbs-watch-lib.ts`): it compares the files linked on five of ZBS's pages (`ZBS_PAGES`: standards in Slovene and English, payment tools, SEPA and B2B) with the ones known, and the size of the documents sloval follows with `ZBS_FOLLOWED`. A new document on any other page isn't seen. ZBS gave no date, page or name for the new ones, so any change to these pages counts, also one that has nothing to do with sloval, such as a new ISO 20022 manual; then only the lists need updating. ZBS's is an ordinary website, so what can't be read there is reported beside the other results rather than stopping the check.
- The container's Temurin image is pinned by digest, so it gets Java and Ubuntu security fixes only when the pin moves. The watch compares it with the tag that follows the newest build (such as `21-jre-noble`) and names the version tag to pin. It compares the amd64 and arm64 images, not the pinned digest itself: that is an image index, which changes whenever Docker Hub adds or rebuilds any platform's image. The Alpine stage and the syntax line are used only while building, so they aren't watched.

## Samples and test data

- `pnpm upn-qr:sample <recipient IBAN> [output.html]` writes a page of UPN QR test slips (`.cache/upn-qr-sample.html`) to scan with bank apps ([tested so far](TESTED.md#bank-apps)). Each slip shows its code and the fields an app should fill in: Slovene letters, SI and RF references, and text at ZBS's limits of 33 and 42 characters. Use an account of your own as the recipient, but not the one the app pays from, which mBank@Net refuses. The amounts are 1,23 to 4,56 EUR.
- `pnpm render:samples [directory]` writes the HTML page and PDF of every model fixture and official VAT-code example to `.cache/render/`, to look at.
- `pnpm vies:check` asks VIES each check in `fixtures/vies/` again, through the client, and compares the answer with the hand-written one: the client's verdict on each, the request, the status, the fields, and whether each field is shared, marked as not shared, or true, false or a code. It prints only the verdicts and what differs, by field name, never VIES's values, and saves nothing. Run it when VIES or the client changes.
- `xmllint --noout --schema docs/sources/eslog-2-0/eSLOG20_INVOIC_v200.xsd <file.xml>` checks a file against the e-SLOG XSD. Both official samples pass.

## Codes and fonts

- `pnpm purpose-codes <list.xlsx>` writes `packages/core/src/upn/purpose-codes.generated.ts` from a copy of ZBS's list of purpose codes, whose link and SHA-256 are in `scripts/purpose-codes-lib.ts`. ZBS is preparing a new list: when it is out, update the pins there, and the date in `packages/core/src/upn/check.ts`, both `NOTICE` files and docs/SOURCES.md. It stops when the list's layout isn't the one it expects.
- `pnpm fonts` downloads the pinned Noto Sans release (about 120 MB, once, into `.cache/fonts/`), checks it, and writes `packages/core/src/render/fonts.generated.ts` and `packages/core/fonts/OFL.txt`.

## Company data

`pnpm lookup:import [database]` downloads the company data into `.cache/lookup/download/` and builds `.cache/lookup/companies.sqlite`. `pnpm lookup <query> [database]` looks a company up in it and prints the result as JSON.

## Running the MCP server

`pnpm dev:mcp` runs the MCP server over stdio from source, and `pnpm dev:http` over Streamable HTTP on http://127.0.0.1:8082/mcp. The HTTP server reads `SLOVAL_COMPANIES_DB` (such as `.cache/lookup/companies.sqlite`, for `company_lookup`), `SLOVAL_KOSIT_URL` (a KoSIT daemon, for the Peppol rules), `SLOVAL_HTTP_PORT`, and `SLOVAL_VIES=off`. The stdio server reads image files for `upn_qr_parse` unless `SLOVAL_LOCAL_FILES=off`.

`pnpm --filter @sloval/mcp deploy --prod --config.node-linker=hoisted <folder>`, after `pnpm build`, writes a self-contained copy of the server, without symlinks, to run on another machine with `node <folder>/dist/bin/stdio.js`. Claude Desktop's `claude_desktop_config.json` and Cursor's `mcp.json` take it as `{ "mcpServers": { "sloval": { "command": "node", "args": ["<folder>/dist/bin/stdio.js"] } } }`. The copy has no native code, so one built on Linux also runs on Windows or macOS.

## Releasing

docs/architecture/README.md (»Releases«) says what a release changes, and why it goes this way. To release:

1. Bump the version in the five `package.json` files, both places in `packages/mcp/server.json` and `SERVER_VERSION`, commit it as »Release x.y.z«, push it to `main` and wait for CI.
2. Tag that commit and push the tag: `git tag -a vx.y.z -m "sloval x.y.z"`, then `git push origin vx.y.z`. The release workflow (`.github/workflows/release.yml`) checks that the tag is on `main` and names the packages' version, and runs the lint, type check, build and tests from a clean install. Then a second job, the only one that can get GitHub's OIDC token, stages the five packages with `pnpm stage publish -r`.
3. `pnpm stage approve` lists the staged versions. Check that the list holds the five packages at the tagged version and nothing else (`pnpm stage view <stage-id>` shows one in detail): this is the only step that puts a release live. Approving all five takes one two-factor code, and pnpm promotes them in dependency order. `pnpm stage reject <stage-id>` drops one.
4. Start the MCP Registry workflow (below), and write the GitHub release.

If the workflow fails, the tag stays where it is, since it can't be moved or deleted: reject anything it staged, fix the cause and release the next patch version.

Each package trusts `release.yml` in `sloval/sloval` to stage only (`npm trust github <package> --file release.yml --repository sloval/sloval --allow-stage-publish`; `npm trust list <package>` shows it), and its publishing access requires two-factor authentication, which no token can bypass (`npm access set mfa=publish <package>`, »Require two-factor authentication and disallow bypass 2fa tokens« on npmjs.com). Both commands need a recent npm (11.21.3 has them); staging and approving go through pnpm. npm doesn't check a trust entry when it is saved, so a wrong file or repository name shows up only when the workflow fails to log in. A new entry expires unless a publish uses it within two days, so the five are set up together just before the release that first needs them; an expired one is removed (`npm trust revoke <package> --id=<trust-id>`) and set up again. npm sets up trust only for a package that exists, so a new package's first version is published by hand from its folder, after which it gets the same trust and access.

Publishing by hand uses `pnpm publish` or `pnpm -r publish`, never `npm publish`: only pnpm turns the `workspace:*` ranges into the release's version and applies `publishConfig`. A recursive publish goes in dependency order and skips a version that is already on npm, so it can be run again after a failure. npm holds the first version of a new package for a few minutes of review, showing a `0.0.0-stage` placeholder meanwhile, which stays in the package's version list. Until the version is out, nothing that depends on it can be installed.

The MCP Registry workflow (`.github/workflows/mcp-registry.yml`) lists the server once the release is on npm: start it from the Actions tab, on `main`, the only branch it runs from. It waits for the npm release that `packages/mcp/server.json` names, then publishes that file with `mcp-publisher`, pinned to one release and checked against its Sigstore bundle. It logs in with GitHub's OIDC token, which proves the `io.github.sloval` namespace; `mcp-publisher`'s own GitHub login can't prove an organization's.
