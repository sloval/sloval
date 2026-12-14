# Fixtures

## `eslog/`

Golden files: the e-SLOG writer's output for each fixture in `model/`. They are checked by file-snapshot tests and must pass the e-SLOG XSD. Regenerate them with `pnpm vitest run -u` after a deliberate writer change, and review the diff. The `ubl-*` fixtures are written without their process control (BT-23/24), as a conversion would.

ZZI bizBox's e-SLOG validator (https://bizbox.zzi.si/bizBoxUtils/views/eslog20/validate.xhtml, which needs a bizBox login) was run on these files on 2026-10-18, when the four `ubl-*` fixtures were still transcriptions of Peppol's examples. Today's have the same structure with other text, so the results should hold, but they haven't been run on bizBox:
- `eslog-sample.xml` and the one now `ubl-exempt.xml` were valid. bizBox doesn't report the sample's BR-CO-03 and BR-51, which our validator does.
- The ones now `ubl-invoice.xml`, `ubl-credit-note.xml` and `ubl-allowances.xml` were rejected under BR-S-2 and BR-S-4 (the allowances under BR-S-3 too). Their seller gives a VAT identifier (BT-31) but no tax registration identifier (BT-32). EN 16931 accepts either one, but bizBox requires both for category S.
  - Variants of the invoice showed it: only BT-31 was rejected, as was only BT-32, and both passed. A 9-digit VAT identifier and removing the seller's registration number made no difference.
  - `SI-BIZBOX-01` warns about this. A test requires the warning on exactly these three files.

## `eslog-read/`

Golden files: what the e-SLOG reader makes of the seven official VAT-code examples in `docs/sources/eslog-2-0-guidance/primeri-davcne-kode/`, the invoice and its issues. Tests also check that each reads with nothing but `info` issues, and survives being written and read again. Review the diff before accepting a change with `pnpm vitest run -u`.

## `ubl/`

Golden files: the UBL writer's output (Peppol BIS Billing 3.0) for each fixture in `model/`. They are checked by file-snapshot tests, must pass the UBL 2.1 XSD, and are validated by KoSIT with the Peppol rules (`pnpm kosit`, and the `kosit` job in CI). The e-SLOG sample is written without its process control (BT-23/24), as a conversion would.

The four `ubl-*` fixtures are accepted. KoSIT rejects the e-SLOG sample, because of its content rather than the writer:
- it has both a VAT point date (BT-7) and a VAT point date code (BT-8), which EN 16931 forbids (BR-CO-03);
- its GLNs have invalid check digits (PEPPOL-COMMON-R040);
- its electronic addresses use scheme `EM`, which Peppol 3.0.21 no longer allows (PEPPOL-EN16931-CL008);
- its Dutch seller's registration number has none of the schemes the Dutch rules require (NL-R-003).

`scripts/kosit.ts` lists the messages expected for each such file, and any other message fails the check.

## `ubl-from-eslog/`

Golden files: the seven official Slovenian VAT-code examples (`docs/sources/eslog-2-0-guidance/primeri-davcne-kode/`), read by the e-SLOG reader and written by the UBL writer without their process control. A test reads each back and requires the same invoice, apart from what UBL can't carry, such as the Slovenian extensions. They pass the UBL XSD.

KoSIT rejects all seven, because e-SLOG doesn't require data that Peppol does:
- electronic addresses (BT-34, BT-49; PEPPOL-EN16931-R010/R020) are missing from five;
- a buyer reference or purchase order reference (BT-10 or BT-13; PEPPOL-EN16931-R003) is missing from four;
- the example with an 8% flat-rate compensation (*pavšalno nadomestilo*) leaves the charge out of the O taxable base (BR-O-08).

`scripts/kosit.ts` lists these, so the files still guard the writer against regressions on Slovenian content.

## `kosit-daemon/`

The KoSIT daemon's responses to the samples in `packages/validate/test/kosit-daemon.ts`, one for each kind of answer, named `<sample>.<HTTP status>.xml`. The client's tests replay them, so they run without Java or Docker. They were recorded with `pnpm kosit:daemon-check --record`, which first checks the daemon against `kosit-corpus.json`. Each report carries its own timestamp, so re-recording always changes them; do it only when KoSIT or the samples change. The recorder writes, in place of the text of each of Peppol's and the national rules, that it is left out, as OpenPeppol states no licence for them; CEN's rule texts (EUPL 1.2) stay, and so does the layout of KoSIT's report (Apache License 2.0; the root `NOTICE` names it), and a test checks that none of the texts left out is there. The samples are golden files (sloval's own `ubl-invoice.xml`, and the e-SLOG sample converted), corpus mutants and small edits of them: a non-Peppol BT-24, an unknown element, an empty element in extension content, and a text that isn't XML.

## `model/`

Invoices in the invoice model (`packages/core/src/model`), from which the writers, the renderer and the validation corpus start.

| Fixture | What it is |
| --- | --- |
| `eslog-sample.json` | The official e-SLOG sample, `docs/sources/eslog-2-0/sample_eSLOG20_INVOIC_v200_with_BT.xml`, transcribed: the e-SLOG reader's expected output |
| `ubl-invoice.json` | An invoice with most business terms: references, delivery, a charge, a negative line, item identifiers |
| `ubl-credit-note.json` | A credit note correcting an invoice |
| `ubl-exempt.json` | An invoice exempt from VAT (category E), in pounds |
| `ubl-allowances.json` | Document and line allowances and charges, VAT in another accounting currency, supporting documents, two VAT categories |

The four `ubl-*` invoices are sloval's own, with made-up names, addresses, numbers, references and texts (2026-12-04). They replace transcriptions of four Peppol BIS examples, whose structure, codes, amounts and dates they keep, and the identifiers Peppol's rules check (VAT numbers, GLNs, electronic addresses), because OpenPeppol states no licence for its examples. The examples themselves are downloaded for the tests (`scripts/peppol-sources.ts`). What the UBL reader and the converter make of four of them was checked against those transcriptions on 2026-12-04 and is pinned by SHA-256 in `packages/core/test/ubl-support.ts`.

### Notes on the e-SLOG sample

- The `_with_BT` sample is used because the plain sample has a stray `'` in a VAT number (`DK16356608'`).
- Only invoice line 1 carries `<!-- BT-n -->` comments. Lines 2 and 3 were mapped by the same element paths.
- BT-8 (`35`) comes from a date segment that has a code and no date, and no BT comment.
- **Not transcribed: the VAT exemption reason** (BT-120 "Exempt New Means of Transport", BT-121 `E`). e-SLOG carries it once at document level, while EN 16931 attaches it to a VAT breakdown. This sample has no exempt breakdown to attach it to, and `E` is not a VATEX code, which the e-SLOG manual requires. The e-SLOG reader reports it as a warning, with its text.
- The payment terms (BT-20) continue in `D_4440_2` to `D_4440_5`. e-SLOG free text spreads over up to five parts, as the official VAT-group guide shows, so the parts are joined with newlines.
- `S_FTX` `PMD` ("TOSL110") is an invoice note with subject code `PMD`. UNTDID 4451 allows any subject code for notes, and the mapping assigns `PMD` to no other term.

## `upn-qr/`

Golden files: the text (`.txt`) and QR code (`.svg`) of UPN QR slips, written by `createUpnQr` and `upnQrSvg`. `annex-h-rf` is Annex H of the UPN QR standard v1.1, a slip with an RF reference, with the purpose printed on its form. `model-12-si` is the same slip with the SI reference by model 12 of Annex 1 of the ZBS reference rules v1.4. The parties are the standard's made-up ones. Tests read each back to the same fields and require the SVG to draw exactly the symbol's modules. `invoice-standard-rate.txt` is the code `invoiceUpnQr` makes for the official Slovenian standard-rate example (`eslog-read/primer-koda-s-stopnja-22-9.5.json`), with the account of Annex H instead of its made-up one, which fails the IBAN check digits.

`annex-h-official.grid` is not generated: it is the Annex H code printed in the standard (page 16), sampled module by module, 1 for dark. Its 400 bytes are the text of `annex-h-rf.txt` followed by 208 spaces of reserve, and a test requires our encoder to reproduce it exactly, mask included. Regenerate them with `pnpm vitest run -u` after a deliberate change, and review the diff.

## `upn-qr-images/`

Images of our own UPN QR codes, which `upn_qr_parse` reads (`packages/mcp/src/image.test.ts`). They are inputs, not golden files: ImageMagick 7 made them on 2026-11-18, so the PNG decoder is tested against an encoder other than ours. Each `annex-h-*.png` is `upn-qr/annex-h-rf.svg` drawn at 3 pixels a module (`rsvg-convert -d 180 -p 180 -b white`), 255 × 255, in a different PNG form, forced with `-define png:color-type=N -define png:bit-depth=N`:
- `gray2`, `gray8`, `gray16`: greyscale at 2, 8 and 16 bits; `interlaced`: greyscale with Adam7 (`-interlace PNG`).
- `rgb8`, `rgb16`, `rgb8-interlaced`, `palette4`: dark blue modules (`#1a237e`) on pale yellow (`#fff3b0`), as truecolour, interlaced truecolour and a 4-bit palette.
- `gray-alpha`, `rgba8-transparent`, `rgba16-transparent`, `palette-transparent`: the light modules transparent black (`-alpha set -fill none -opaque white`), so they read as white only when transparency is laid over white.
- `gray-key`, `rgb-key`: a black background made transparent by a colour key (a `tRNS` chunk), with modules of 16 % grey or dark blue.

`two-codes.png` is `annex-h-rf` and `model-12-si` side by side, `upn-and-other.png` is `annex-h-rf` beside a QR code of `https://example.com/` (written by `upnQrSymbol` and `qrPng` at 3 pixels a module), and `blank.png` a white image with no code. The JPEGs are the first page of the payable standard-rate example's PDF (`pnpm render:samples`, `primer-koda-s-stopnja-22-9.5-upn-qr.sl.pdf`), whose code is `upn-qr/invoice-standard-rate.txt`, rendered with `pdftoppm`:
- `page-150dpi.jpg`: at 150 dpi, quality 80, colour, baseline.
- `page-200dpi-progressive.jpg`: at 200 dpi, quality 75, greyscale, progressive.
- `page-photo.jpg`: at 200 dpi, then made to look like a phone photo: a slight perspective and a 3° turn, blur (`-blur 0x0.8`), a shadow (a turned `gradient:white-gray45` multiplied in), noise (`-attenuate 0.25 +noise Gaussian`), scaled to 75 % and saved at quality 70.

## `lookup/`

Small copies of the open data that the company database is built from, in the published formats: the FURS taxpayer lists as ZIP files of a `;`-separated UTF-8 CSV with a byte order mark (`DURS_zavezanci_PO_csv.zip`, `_DEJ_`, `_FO_`), and the business register (PRS) as a `,`-separated UTF-16 CSV (`opsiprs.csv`). The CSV in each ZIP is beside it, and was zipped with Python's `zipfile`, a writer independent of our reader. They aren't generated by sloval; edit the CSV, then zip it again.
- The large legal entities are real rows copied from the lists of 18 October 2026, FURS's and AJPES's, which are under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/): NLB, its VAT group, Krka and two of their business units, a public agency with the mark P and a German company without VAT. Legal entities' register data isn't personal data.
- The natural persons, the cooperative, the society, the nameless taxpayer, the Polish carrier with the mark O, and the companies »KOVAČ«, »PREIZKUSNICA SONČNIC« and »VRT SONČNIC PREIZKUS« are made up. Their tax numbers start with 0, which none in the lists of that date does, and their registration numbers match none there either.

## `vies/`

Answers to seven checks, written by hand in the form VIES answers them, not recorded: VIES's terms forbid copying its contents (docs/SOURCES.md). They replaced answers recorded on 18 October 2026, and `pnpm vies:check` compares them with what VIES answers now. The checks are Krka's valid number, NLB's own number, which is invalid because NLB is in a VAT group, the group's valid number, a number made of letters (`SIABC`), an unknown country, and the two numbers of VIES's test service. Each holds the check (`vatNumber`, `testService`), the URL and body the client sends, and the HTTP status and body of the answer. The VIES client's tests replay them and require the same requests.

The answers keep what VIES does, as recorded: which fields it sends, whether each number is valid, how it marks what a member state doesn't share (»---«, an empty string, or a single space, as in the group's address), and that it refuses an unknown country with HTTP 200, a refusal that holds nothing but VIES's code and reads the same either way. The text is ours. Krka's name and address are as FURS's taxpayer list has them (CC BY 4.0, see `lookup/`), where VIES gives a shorter name. The group's name is shortened to the label VIES's begins with, where VIES goes on to point to FURS's list of VAT groups. The times and the test service's holder are made up.

## `render/`

Golden files: the HTML page `renderInvoiceHtml` writes for each invoice in `model/` and each official example in `eslog-read/`, in Slovene, named after it, plus `ubl-allowances` in English and the Slovenian standard-rate example with the account of the UPN QR standard's Annex H, the one page with a UPN QR code (`-upn-qr`). None of the others gets a code: their accounts are made up or not IBANs, or they are in another currency or a credit note. `pdf.json` records the page count and SHA-256 of each one's PDF, which is the same for the same invoice; `pnpm render:samples` writes the PDFs to `.cache/render/` to look at. Regenerate them with `pnpm vitest run -u` after a deliberate change, and look at the diff and the PDFs.
