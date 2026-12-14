# sloval

**SLOV**enian **A**gent **L**ayer. Tools that let any AI agent create, check and convert Slovenian business documents: e-SLOG 2.0 and Peppol UBL e-invoices, UPN QR payment slips, and company and VAT lookups. Sending invoices, through a registered partner, comes in a later phase. It will ship as an open-source TypeScript library with an MCP server and a REST API.

From 1 January 2028, structured e-invoices are the only legal way for businesses in Slovenia to invoice each other within the country ([ZIERDED](https://pisrs.si/pregledPredpisa?id=ZAKO9033), Art. 7).

## Status

The first phase, the toolkit and its MCP server, is built. Nothing is on npm yet, so it runs from this repository. The terms of the official specs it builds on are settled ([docs/SOURCES.md](docs/SOURCES.md)).

What works today, offline unless noted:

- **Invoices:** one model of the EN 16931 business terms. e-SLOG 2.0 and Peppol BIS Billing 3.0 UBL are read, written and converted either way. Validation covers the XSDs, the EN 16931 business rules and Slovenian checks, and explains each finding in English and Slovene. Peppol's own rules need the KoSIT validator, a Java service you run beside sloval.
- **Payments:** UPN QR codes are created, and read from their text or from a PNG or JPEG image of them. SI and RF payment references are created and checked, and so are IBANs.
- **Rendering:** an invoice as an HTML page or an A4 PDF, with its UPN QR code.
- **Lookups:** Slovenian working days and deadlines. Company lookups from the FURS and AJPES open data, which you import first, and the EU's VIES VAT check, which needs the network.

## Packages

| Folder | What it holds |
|---|---|
| `packages/core` | The invoice model, e-SLOG and UBL, UPN QR codes and payment references, rendering. Pure: no network, no files, no clock. |
| `packages/en16931-data` | The EN 16931 rule texts and code lists from CEN's Schematron, under the EUPL 1.2. Data only. |
| `packages/validate` | Checks against the XSDs, the EN 16931 rules and the Slovenian rules, and the client for the KoSIT validator. |
| `packages/lookup` | Working days, company lookups and the VIES check. |
| `packages/mcp` | The MCP server, over stdio for local clients and over Streamable HTTP, the start of a hosted service that doesn't run yet. |
| `services/kosit` | The KoSIT validator with Peppol's rules, as a Docker service. |

## The MCP server

Its tools:
- **Invoices:** `invoice_parse`, `invoice_validate`, `invoice_create` and `invoice_convert`.
- **Payments:** `upn_qr_create`, `upn_qr_parse`, `payment_reference_create`, `payment_reference_check` and `iban_check`.
- **Calendar:** `working_days`.
- **HTTP server only:** `company_lookup` and `vat_number_check`.

To use it in Claude Desktop, Cursor or another MCP client, build a self-contained copy and point the client at it. It needs Node.js 22.16 or later.

```bash
pnpm install
pnpm build
pnpm --filter @sloval/mcp deploy --prod --config.node-linker=hoisted ../sloval-mcp
```

```json
{ "mcpServers": { "sloval": { "command": "node", "args": ["/full/path/to/sloval-mcp/dist/bin/stdio.js"] } } }
```

The copy has no native code, so one built on Linux also runs on Windows or macOS.

On this local server, `upn_qr_parse` can read an image file by its full path, since a model can't write out an image's bytes as an argument. It reads files on the computer's drives, never a network path such as `\\server\share`. Set `SLOVAL_LOCAL_FILES=off` to turn that off.

## Development

Run `pnpm install`, then `pnpm lint`, `pnpm typecheck`, `pnpm build` and `pnpm test`. The first `pnpm test` needs the network, to download OpenPeppol's example invoices into `.cache/`. CI runs these on Node 22, 24 and 26, runs the image tests on Windows, and checks the KoSIT container. [docs/COMMANDS.md](docs/COMMANDS.md) describes every command.

- [docs/architecture/](docs/architecture/README.md) says how each package works, and why.
- [docs/BRIEF.md](docs/BRIEF.md) is the plan: scope, regulation, roadmap and risks.
- [docs/SOURCES.md](docs/SOURCES.md) lists the official specs in `docs/sources/`, with where each came from and its licence.
- [docs/TESTED.md](docs/TESTED.md) lists the bank apps and AI clients sloval was tried with.
- [fixtures/README.md](fixtures/README.md) says where each test fixture comes from.
- [CLAUDE.md](CLAUDE.md) has the rules for AI coding agents working on the code.
- [CONTRIBUTING.md](CONTRIBUTING.md) says how to report a problem, and why pull requests from outside wait for a contributor licence agreement.

## Licence

sloval is licensed under the [Apache License, Version 2.0](LICENSE), except [`packages/en16931-data`](packages/en16931-data), which holds the EN 16931 business rules extracted from CEN's Schematron and is under the [EUPL 1.2](packages/en16931-data/LICENSE), as the Schematron is. Material from other sources keeps its own terms. [NOTICE](NOTICE) names the sources of the material in this repository, each package's NOTICE those of the material it carries, and [docs/SOURCES.md](docs/SOURCES.md) lists every source with its licence.
