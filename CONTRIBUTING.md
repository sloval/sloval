# Contributing to sloval

Thank you for helping. sloval is young and has one maintainer, so issues are the best way to take part for now.

## Issues

Open an issue when sloval gets something wrong:

- an invoice it reads, validates, converts or renders wrongly;
- a UPN QR code that a bank app reads differently from what sloval meant;
- a working day or deadline that is off;
- a Slovene message or label that reads badly or says the wrong thing.

Include the smallest document or input that shows the problem, what you expected, and why: the rule, standard or law it follows, with its article or clause where you can. Say which version of sloval you used (or its commit), your Node.js version and operating system, and the MCP client if you used one. For a UPN QR code, name the bank app and its version.

The maintainer writes the fix and its tests. Code in an issue is read as part of the report, not copied in.

**Don't post real invoices or payment slips.** They carry the names, tax numbers, bank accounts and amounts of real businesses and people. Replace them with made-up data that still shows the problem. The same goes for screenshots. If you post real data by mistake, tell the maintainer, so the issue can be deleted: editing it leaves the data in its history.

**Security problems:** don't open a public issue. Report them privately through GitHub's private vulnerability reporting (the Security tab's "Report a vulnerability").

## Pull requests

sloval is licensed under the Apache License 2.0, except `packages/en16931-data`, which is under the EUPL 1.2. To merge a pull request, its author will first have to sign a contributor licence agreement (CLA). It will let the project license the contribution under other terms too, such as a licence a later version moves to. Its full text will be published here before anyone is asked to sign. A sign-off under the Developer Certificate of Origin (DCO) doesn't grant that, so it isn't a substitute.

**The CLA isn't ready yet, so for now sloval can't accept pull requests from outside contributors.** Please open an issue instead: a clear description and the smallest input that shows the problem are often more useful than a patch. This file will say when that changes.

## Working on the code

You need Node.js 22.16 or later and pnpm, at the version `package.json` names (`packageManager`). The first `pnpm test` needs the network: it downloads OpenPeppol's example invoices, which the repository doesn't carry, into `.cache/`.

```bash
pnpm install
pnpm lint
pnpm typecheck
pnpm build
pnpm test
```

[docs/architecture/](docs/architecture/README.md) says how each package works and why, [docs/COMMANDS.md](docs/COMMANDS.md) describes every command, and [docs/BRIEF.md](docs/BRIEF.md) has the plan. [CLAUDE.md](CLAUDE.md) has the project's rules, for AI coding agents and people alike. The rules that matter most:

- **`packages/core` stays pure:** no network, no files and no clock. So do `packages/en16931-data` and the lookup calendar. Lint rules enforce that, and so do the builds of core and en16931-data.
- **Follow the official sources.** Element names, code lists and business rules come from the specifications in `docs/sources`, listed with their origin and licence in [docs/SOURCES.md](docs/SOURCES.md). Never change those files, and never invent what they don't say.
- **Amounts are integer cents; prices, quantities and rates are decimal strings.** Never use floating point for money.
- **Text from an invoice, a code or a register is untrusted data.** It is kept apart from sloval's own messages (in `value` fields, or quoted as data), never goes into tool descriptions, and is never treated as instructions.
- **No personal data** in fixtures, logs or test output.
- **Generated and golden files** are checked by tests. After a deliberate change, regenerate most of them with `pnpm vitest run -u` and review the diff; [docs/COMMANDS.md](docs/COMMANDS.md#generated-files) names the few that have commands of their own.
- **One logical change per commit.**
