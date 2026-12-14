# `packages/validate`, `packages/en16931-data` and `services/kosit`

Validation has three parts: the official EN 16931 rule texts, the checks that run offline in `packages/validate`, and the KoSIT validator, a service for what only it checks. `packages/validate` depends on core and on the rule texts.

## The rule texts

`packages/en16931-data` (`@sloval/en16931-data`) holds every EN 16931 business rule's ID, severity and official text, plus the code lists from the CEN Schematron (`src/official.generated.ts`, written by `src/official.test.ts`). The Schematron is under the EUPL 1.2, which is share-alike, so this copy is a package of its own under the EUPL 1.2, with its `LICENSE` and `NOTICE`. It ships its source (`src/`, tests left out), as the EUPL requires with executable code. It has no code beyond the data and depends on nothing; core is only a dev dependency, for the generator's XML parser.

## Schema checks

- `checkSchema` validates e-SLOG 2.0 and UBL 2.1 against their XSDs offline. The XSDs travel in `schemas.generated.ts` and are loaded from memory. Core's `withXmlDocument` gives it the same safe parsing as the readers.
- The UBL set is OASIS's except its two XAdES schemas. The release's copies of ETSI TS 101 903's can't be passed on without ETSI's permission, so `docs/sources` doesn't hold them, and in their place, under the names the UBL schemas import, are ETSI's own schemas of EN 319 132-1 (BSD-3-Clause, `docs/sources/etsi-xades/`), with only their imports pointed at the copies beside them. `scripts/ubl-schemas.ts` assembles the set for the generator and for core's UBL test validator. On every UBL document the tests use, Peppol's examples and the fixtures, the results were the same as with OASIS's copies, though none of those is signed with XAdES. Signed invoices get the other answer from KoSIT, which uses OASIS's copies, where they use XAdES 1.4.1 (OASIS's copy follows a draft) or EN 319 132's additions: the V2 elements, an Id on a countersignature, other namespaces' elements in the signed properties (`schema.test.ts`). On the hosted side, an invoice KoSIT rejects for that gets only the generic `KOSIT` error.

## The EN 16931 rules

The EN 16931 business rules are written in TypeScript over the model, so they run offline and for both syntaxes. Each rule keeps its official ID and text from the CEN Schematron in docs/sources (EUPL 1.2). Tests compare our findings with KoSIT's on the same UBL files, so a rule we get wrong shows up. KoSIT stays the second opinion on the hosted side.

- The TypeScript rules build on the official rules and code lists in `@sloval/en16931-data`.
- The rules (`en16931/rules/`) run on whatever a reader read, even when the model check fails, so all problems show at once, as KoSIT reports them.
  - They read through `View` (`en16931/view.ts`). Field names are checked against the model's types, but no value is trusted, and a malformed value counts as absent.
  - Each rule mirrors its Schematron test, quirks included. For example, BR-27 also fires when the price is missing, and BR-CO-09 matches a VAT prefix as text within the country list.
  - Amounts are compared as exact decimals read from the text, as XPath reads them (core's `decimal.ts`), with rounding exactly where the official test rounds.
  - Rules we don't implement are listed with the reason (`UNCHECKED_RULES`). The official Schematron never actually checks BR-CO-05 to 08, whose test is `true()`, or BR-DEC-13 and 15, whose test can never match. BR-CL-03 checks the `currencyID` attributes, which the model doesn't have; the UBL reader reports an amount in another currency, and on the hosted side KoSIT reports the rule.
- All 223 official rules are implemented or listed as unchecked. The VAT category families (`rules/categories.ts`) share one shape, with each family's differences as settings.
- `en16931/kosit.test.ts` compares our rules with KoSIT on a corpus (`packages/validate/test/corpus.ts`): the official Peppol examples, the UBL golden files, and mutants that each break one rule. The VAT category mutants are generated from a clean invoice per category.
  - KoSIT's results are recorded in `fixtures/kosit-corpus.json` (`pnpm kosit:corpus`), so the test runs without Java. CI re-records and fails on any difference.
  - For every implemented rule, we must report what KoSIT reports, as many times.
  - `en16931/rules.test.ts` requires two things:
    - every official rule is implemented or unchecked;
    - every implemented rule is broken by at least one corpus document, unless KoSIT can't reach it because the UBL XSD requires the term, in which case it is tested on model data.
  - Mutants must stay valid against the UBL XSD and keep Peppol's BT-24, or KoSIT runs no rules.

## Slovenian checks

`slovenia/rules.ts` holds the Slovenian checks (`SI-…`). The VAT checks are sourced from the December 2024 VAT-code guide:

- SI-VAT-01: a Slovenian seller (VAT ID with the `SI` prefix) uses the rates 22, 9.5 and 5;
- SI-VAT-02: a Slovenian seller doesn't use category Z;
- SI-VAT-03 (information): an exempt category should have a VATEX code.

SI-BIZBOX-01 (warning) is sourced from what ZZI bizBox's e-SLOG validator rejected (fixtures/README.md). For category S, bizBox requires both the seller VAT identifier (BT-31) and tax registration identifier (BT-32), where EN 16931 accepts either. It isn't checked for UBL, which bizBox's e-SLOG validator doesn't check, but it is for model data, which may be written as e-SLOG. It isn't checked with a tax representative (BT-63) either, which wasn't tried on bizBox. The rules know the syntax from `RuleContext.syntax`.

## The API

`validateXml(xml)` and `validateInvoice(data)` (`validate.ts`) are the API. They run the schema, the reader, the EN 16931 rules and the Slovenian checks, and return `{ document, valid, invoice, findings }`.

- They never throw for bad input. XML that isn't readable, or isn't an invoice, becomes a finding too.
- Each finding has a rule (BR-n, SI-n, `XSD`, `MODEL`, `READ` or `XML`), a severity, its source, a `message` and a `fix` in English and Slovene, and where it is (term, field, XML path or line). Text from the invoice goes only in `value`. An XML path can hold element names the sender chose, so it is shown as data too.
- A model error at a field that a rule also reports is left to the rule, so the problem appears once.

## Explanations

`explain/` writes the messages, in plain English and Slovene. The maintainer reviews new Slovene ones. `rules.ts` has an explanation for every rule, `reader.ts` translates the readers' fixed messages and explains model errors, and `language.ts` holds the shared phrasing.

- A term is named by its official name and ID. In Slovene the name is quoted as a label, »Naziv kupca« (BT-44), so the sentence never has to decline it.
- `validate.test.ts` requires an explanation for every rule and for every error and warning on the broken corpus documents. It also requires that every broken document gets an error or warning, and that the VAT-code examples give only BR-O-08.

Peppol's own rules (`PEPPOL-EN16931-n`, `PEPPOL-COMMON-n`) have our explanations in `explain/peppol.ts`, and a test requires one for every Peppol rule in the Schematron. The CEN UBL syntax rules (about 750) share one explanation per family around their official text (`explain/ubl.ts`). The national rules for other countries keep KoSIT's English text, with a generic Slovene explanation around it.

## Examples that break rules

Some official examples break EN 16931 rules on purpose or by accident, so validation must explain these rather than hide them:

- the e-SLOG sample has both BT-7 and BT-8 (BR-CO-03);
- the VAT-code example with an 8% flat-rate compensation (*pavšalno nadomestilo*) leaves that charge out of the O taxable base (BR-O-08).

BR-O-08 on the flat-rate compensation example is reported as an error with an explanation. Revisit that if an authority confirms the practice.

Peppol requires electronic addresses (BT-34, BT-49) and a buyer reference or purchase order reference (BT-10 or BT-13). Five of the seven Slovenian VAT-code examples have no electronic addresses, and four have neither reference. An e-SLOG invoice converted to Peppol needs them added, and `convertInvoiceXml` warns about each one missing.

## The KoSIT service

`services/kosit` is the KoSIT validator, a Java daemon in Docker that runs the EN 16931 and Peppol BIS 3.0 Schematron. It is the only part not written in TypeScript, and it runs on the hosted side only.

- Its Dockerfile pins the base images by digest, and the validator and configuration by SHA-256: the same files as `scripts/kosit-lib.ts`, which `test/kosit-pins.test.ts` checks.
- `docker compose up kosit` (`compose.yaml`) serves it on http://127.0.0.1:8081. It has no access control, so it stays on an internal network.
- POST a UBL invoice to `/` and the answer is KoSIT's report: 200 when acceptable, 406 when not (also when no scenario applies, as for e-SLOG or UBL without Peppol's BT-24), and 422 for input that isn't well-formed XML. `GET /server/health` checks it.

## The KoSIT client

`kosit/client.ts` (`kositClient`) talks to the KoSIT daemon and reads its reports. It throws `KositError` when the daemon can't be reached, fails, or times out, including while the report is still arriving. A string is sent as UTF-8, so the client changes an XML declaration that names another encoding to say UTF-8, as sloval reads it.

`validateXmlWithKosit(xml, client)` is validation for the hosted side. It runs `validateXml`, then sends UBL (never e-SLOG) to KoSIT and adds what only KoSIT found:

- the rules we don't implement: the CEN syntax rules for UBL (`UBL-CR`, `UBL-SR`, `UBL-DT`) and Peppol's, the national ones (such as `NL-R`) included;
- any EN 16931 finding beyond ours for the same rule, so a gap in our rules can't hide a problem;
- a `KOSIT` error when KoSIT rejects the document, or can't read it, and none of our findings is an error;
- a `KOSIT` info finding when the Peppol rules didn't run because BT-24 isn't Peppol's.

Its report also says what KoSIT did (`kosit`): `checked` (the Peppol rules ran), `no-scenario`, `unreadable` or `not-sent` (e-SLOG, or no UBL).

KoSIT's output can carry text from the document, so the merge keeps it out.

- Only KoSIT's Schematron messages are used, because those are the rules' fixed text. Its XML and XSD messages can quote the document, and our checks report those problems anyway.
- Its locations are rewritten in the readers' form (`kositLocation`). The path ends at the first step outside UBL's own namespaces, and at `ext:ExtensionContent`, where UBL allows any element.

Tests replay the daemon's recorded responses (`fixtures/kosit-daemon/`), so they need neither Java nor Docker. The recordings leave out the texts of Peppol's and national rules, as OpenPeppol states no licence for them; CEN's texts stay.
