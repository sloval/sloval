# `packages/core`

The invoice model, e-SLOG 2.0 and UBL in and out, payment references and UPN QR codes, the renderer, and ZIERDED as topics. It is pure: no network, no files and no clock ([how that is enforced](README.md#core-stays-pure)).

## The invoice model

The invoice model (`packages/core/src/model/invoice.ts`) checks shape only:

- EN 16931 cardinality;
- integer cents, decimal strings and real dates;
- no unknown keys.

Code-list membership and the other EN 16931 business rules (BR-n, BR-CL-n) belong to [validation](validate.md), so `invoice_parse` can read an invoice with a wrong code and report it. The Slovenian e-SLOG extensions (NBG-01…05) sit under `si`.

`packages/core/src/model/terms.ts` maps the model to business terms: `termAt(path)` gives the term at a model path, and `termName(id)` gives its name. The English name comes from the model's field descriptions. The Slovene name comes from `terms-sl.ts`, transcribed from Annex A of the e-SLOG manual part 2 (pages 195–214), with the manual's slips corrected in comments. BG-24 and BT-122…125 have no Slovene name, because e-SLOG has no supporting documents.

`packages/core/src/model/summary.ts` (`summarizeInvoice`) gives the readable summary that `invoice_parse` returns. `money.ts` formats cents for it and for the writer.

`fixtures/model/` holds the invoices the writers, the renderer and the validation corpus start from: the official e-SLOG sample, transcribed as the e-SLOG reader's expected output, and four UBL invoices of sloval's own with made-up content (`ubl-*.json`), which keep the structure, codes, amounts and dates of Peppol's examples, and the identifiers Peppol's rules check, but not their names or texts, as OpenPeppol states no licence for them. `fixtures/README.md` describes each and the golden files.

## Writing e-SLOG

`packages/core/src/eslog/write.ts` writes e-SLOG 2.0 using the qualifiers from the mapping spreadsheet and the segment order of the official sample.

- It returns the XML plus `warnings`, one for anything e-SLOG can't carry: supporting documents (BG-24), extra seller identifiers, other schemes, note subject codes that e-SLOG reserves for other terms, and classification scheme versions. Nothing is dropped silently.
- It writes the model's process control (BT-23/24), or `urn:cen.eu:en16931:2017` when there is none. A conversion from another syntax must drop that syntax's process control first, because e-SLOG's BT-23 is a short code (`P1`–`P12`, at most 17 characters). A longer BT-23 is left out with a warning.
- Free text is split one line per part over `D_4440` … `D_4440_5` (`textParts`). Notes keep their subject code (BT-21) unless e-SLOG reserves it for another term (`RESERVED_TEXT_QUALIFIERS`).
- XML is built by the small writer in `packages/core/src/xml/writer.ts`. Tests validate output against the XSD, compare it with golden files in `fixtures/eslog/`, and compare it with the official sample.

## Reading e-SLOG

`packages/core/src/eslog/read.ts` reads e-SLOG 2.0 into the model, the inverse of the writer.

- It is lenient. It returns `{ invoice, data, issues }`: `invoice` only when the data passes the model check, `data` always.
- Each issue has a severity:
  - `error`: the data doesn't fit the model;
  - `warning`: something read couldn't be kept, such as a repeated segment or an exemption reason that can't be placed;
  - `info`: content outside the official mapping.

  Errors name the business term and model field. Text from the invoice goes in the issue's `value`, never in its `message`.
- It only throws (`EslogReadError`) for input that isn't readable XML or isn't an e-SLOG invoice.
- Every value is either carried into the model or reported, so nothing is lost silently.
  - Each party reads only the NAD fields it has in EN 16931.
  - Only the first of a repeated segment is used; repeats get a warning.
  - A qualifier counts as read only when its branch is used.
  - Elements in other namespaces, text between elements and attributes are reported.
  - A test repeats every top-level segment of the official sample and requires each repeat to be kept or reported.
- Slovenian invoices commonly carry extras outside the mapping: free-text function codes (`D_4453`), and the buyer's IDs and bank account repeated on the delivery party.
- Exemption reasons (`AGM`) are matched to the exempt VAT breakdowns (E, AE, K, G, O) in this order (`exemptions.ts`):
  1. by a VATEX code that names a category (`VATEX-EU-AE`, `-IC`, `-G`, `-O`);
  2. then all to the only exempt breakdown;
  3. then one each in order, when the counts match.

  Otherwise the reason is a `warning` with its text, and the writer warns in advance when its output would be ambiguous.
- Free-text parts are joined with newlines. This assumes senders split text at line breaks, as the official guidance does; a sender that splits at the 512-character limit gets an extra newline. XML text is kept exactly. Amounts become cents. An amount written with more than two decimals stays text with an explained error, even when the extra digits are zeros, because EN 16931 counts decimals as written (BR-DEC). Other `xs:decimal` values are written the plain way (`normalizeDecimal`: no plus sign or leading zeros), because real invoices write rates like `00`.

## What the readers share

The readers share `packages/core/src/xml/lenient.ts`:

- `TreeReader` tracks which element text and attributes were read and reports the rest.
- `parseAmount` turns amounts into cents, or keeps their text with an explanation. `normalizeDecimal` writes prices, quantities and rates in the model's form.
- `checkModel` runs the model check and names the business term for each error.
- `packages/validate/src/explain/reader.ts` translates the readers' messages by their exact text, so a new or reworded one needs its Slovene there. Without it, the English is shown in both languages, and no test fails.

Issue and warning types (`ReadIssue`, `ReadResult`, `WriteWarning`) live in `packages/core/src/model/issues.ts`. Writer warnings, like reader issues, keep invoice text in `value` and out of `message`, because a converted invoice's text is untrusted.

## Writing UBL

`packages/core/src/ubl/write.ts` writes Peppol BIS Billing 3.0 UBL, an Invoice or, for the type codes in Peppol's credit note list, a CreditNote.

- Placement follows the Peppol syntax binding (`structure/syntax/` in the Peppol release on OpenPeppol's GitHub), and element order follows the UBL 2.1 XSD. A credit note keeps the due date in `cac:PaymentMeans` and a project reference as an `AdditionalDocumentReference` with code `50`.
- It writes the model's process control, or Peppol's (`PEPPOL_SPECIFICATION_IDENTIFIER`, `PEPPOL_BUSINESS_PROCESS`) when there is none. As with e-SLOG, a conversion drops the source syntax's process control first.
- e-SLOG gives every legal registration identifier scheme `0199`, which means an LEI. In Slovenian invoices it holds the registration number (matična številka), so the writer drops the scheme and warns unless the value is a real LEI (`model/lei.ts`).
- Warnings cover what Peppol UBL can't carry or has to fill in:
  - the Slovenian extensions (NBG-01…05);
  - note subject codes (BT-21), which Peppol doesn't use;
  - several notes, which the writer joins into one because Peppol allows only one;
  - a missing business process type (BT-23), which Peppol requires, so Peppol's process 01 is written;
  - a missing VAT total (BT-110), written as the sum of the breakdowns;
  - a gross price without a discount, whose discount is written as gross minus net (`subtractDecimals`, exact).
- The binding prescribes `NA` as the order reference when only a sales order reference is given. `cbc:NetworkID` is required but has no business term, so the writer uses the binding's example value `NA`.

## Reading UBL

`packages/core/src/ubl/read.ts` reads UBL Invoices and CreditNotes into the model, on the same lenient terms as the e-SLOG reader (`UblReadError` only for input that isn't readable UBL).

- UBL repeats `cac:PaymentMeans` per payment account. The reader merges them into one set of payment instructions and reports a later one that differs.
- An amount or price whose `currencyID` isn't the invoice currency is an error, explained with its value. The exception is BT-111, which is in the VAT accounting currency.
- Tax scheme IDs (`VAT`, `SEPA`) are compared ignoring case, as the EN 16931 Schematron does. A tax category outside the VAT scheme gets a warning.
- A signature is recognised only where UBL puts one: a `ds:Signature` or a UBL 2.1 `sig:UBLDocumentSignatures` in `ext:UBLExtensions/ext:UBLExtension/ext:ExtensionContent`. It is reported once and not checked. Anything signature-like elsewhere is reported like other content. A line's `cac:DocumentReference` is read only when its code is `130` (BT-128).
- Every official Peppol example reads with no issues. What the reader makes of four of them was checked against hand transcriptions and is pinned by SHA-256 (`packages/core/test/ubl-support.ts`); on a mismatch the test keeps the new reading in `.cache/peppol-pins/`, to check against the example by hand before changing the pin. A test repeats every top-level element and requires each repeat to be kept or reported.
- A `cac:InvoicePeriod` with nothing in it is read as an empty period (`{}`), so validation can report it (BR-CO-19, BR-CO-20).

## Converting

`packages/core/src/convert.ts` reads an invoice in either syntax and converts it to the other.

- `readInvoiceXml` tells e-SLOG from UBL by the root element's namespace and reads it, parsing once (the readers' `readEslogTree` and `readUblTree` take the parsed tree). It throws `InvoiceReadError` only for input that isn't readable XML or is neither.
- `convertInvoiceXml(xml, { to, messageReference })` reads into the model and writes the other syntax, or `to`. When the syntax changes, it drops the source's process control (BT-23, BT-24), so the target writes its own. It returns `{ from, to, xml, issues, warnings }`. There is no `xml` when the source holds no valid invoice, or when e-SLOG can't take the invoice number as its message reference (over 14 characters) and no `messageReference` is given.
- Converting to UBL also warns about what Peppol requires and EN 16931 doesn't: the electronic addresses (BT-34, BT-49) and a buyer or purchase order reference (BT-10, BT-13).
- Tests require the conversion of the official e-SLOG sample and of the Slovenian VAT-code examples to equal their golden files, and the conversion of four Peppol examples to e-SLOG to match its pinned SHA-256, checked like the readings.

## Parsing XML

`packages/core/src/xml/reader.ts` parses with `libxml2-wasm`, a runtime dependency of core.

- Input is limited to 10 million characters and always decoded as UTF-8.
- There is no network access and there are no external entities, and any document with a DTD is refused.
- The same library validates against the XSDs in tests (`packages/core/test/eslog-support.ts`, `ubl-support.ts`).
- Core's root export loads it, so code that only needs the model also loads the WASM. The MCP server starts in about 0.8 seconds, mostly the SDK and zod, so it needs no subpath export.

## Payment references and IBANs

`packages/core/src/payment/` checks and creates payment references and checks IBANs.

- `checkReference`, `createSiReference` and `createRfReference` follow the ZBS reference rules v1.4: every SI model in §2.2 with its MOD 11 check digits (Annex 3), and RF references (ISO 11649) with MOD 97-10 check digits (Annexes 4 and 5). Each problem has a stable code and a severity, and the input goes only in `value`.
- For models 21 and 31, the table shows P2 without a check digit, but the text gives it one; the text is followed.
- Annex 3's weights stop at 13, so a check digit over more than 12 digits can't be verified, which is a warning. A check digit from a remainder of 0 is valid with a warning, because the rules advise against it. The UPN standard's own SI12 1234567890120 has one.
- RF references and IBANs with check digits 00, 01 or 99 are refused. They would pass the remainder test, but the check digits are 98 minus a remainder, so they never occur.
- `checkIban` checks the format and the MOD 97-10 check digits. Only the Slovenian length (19) is checked: the other countries' lengths are in the SWIFT IBAN registry, which isn't in docs/sources. `mod97.ts` is shared with the LEI check.

## UPN QR codes

`packages/core/src/upn/` writes and reads the text of a UPN QR code, following the UPN QR standard v1.1.

- `UpnQr` (`model/upn-qr.ts`) is the code's data by field. Like the invoice model it checks shape only, and `checkUpnQr` checks the content: ISO 8859-2 characters, no spaces around text, the IBANs and references with their check digits (`payment/`), the purpose code and amount formats. A purpose code that isn't on ZBS's list (`purpose-codes.generated.ts`, the codes only, as ZBS didn't say its translation may be republished) is a warning, as the list may lag behind ISO 20022.
- `createUpnQr` is for the slip an issuer prints for its payer, Annex L's column for registered issuers. It refuses the fields that column leaves to the payer (payer IBAN and reference, deposit, withdrawal, payment date, urgent). It requires the recipient's fields, and warns without the payer or amount, which only humanitarian issuers may leave out. It writes the 20 fields, each ending with LF, with field 20 as the length of fields 1 to 19, and gives the ISO 8859-2 bytes. The whole is at most 411 characters.
- The standard gives no length for the text fields, only the total. ZBS's instructions for programmers do, for an issuer's slip: at most 33 characters for a name, street or place and 42 for the purpose. Longer text is an error in `createUpnQr` and a warning in `readUpnQr`, since bank apps read longer text whole ([tested](../TESTED.md#bank-apps)). Our writer reproduces the instructions' example code exactly.
- `readUpnQr` reads the text or the bytes of any use of the form, leniently. It reports each problem and keeps what it can read, with the check results of the IBANs and references.
  - A field it can't read, such as an impossible date, is reported and left out, and the other fields are still checked.
  - `upnQr` is undefined only when the purpose code or purpose is missing.
  - Text from the code goes only in `value`, and input over 10,000 characters is refused.
- The English standard's examples translate the texts but keep the Slovene lengths in field 20. Annex H's 188 fits the purpose printed on its form, »Plačilo najemnine 10/2016«, so the golden test uses that. §5.2's 252 fits neither; a test documents it.

### The code that pays an invoice

`invoiceUpnQr(invoice, options)` (`invoice.ts`) makes the code with which the buyer pays an invoice: Annex L's issuer slip, with the seller (BT-27, BG-5) as recipient and the buyer (BT-44, BG-8) as payer. Not the payment account name (BT-85): Peppol's example puts a label there (»Payment Account«), so it can't be relied on. A payee (BG-10) that repeats the seller's name or registration identifier counts as the seller.

- It pays the amount due (BT-115) into the first payment account (BT-84), with a warning when there are several, by the due date (BT-9) as the deadline.
- The remittance information (BT-83), without spaces and in capitals, is the reference when it is a valid SI or RF reference. Otherwise the code carries SI99, which means none, with a warning.
- The purpose code is GDSV (»Kupoprodaja blaga in storitev«) and the purpose »Račun« (or, with `language: 'en'`, »Invoice«) and the invoice number, unless given.
- Text goes on one line, and typographic quotes, dashes and ellipses that ISO 8859-2 lacks become plain ones. The street is the first address line there is.
- A name, street or place over 33 characters (many a company's full name) is shortened at a word where it can be, with a `shortened` warning that keeps the whole text in `value`. When »Račun« and the number are over 42, the purpose is the number alone, or its last 42 characters, where the serial usually is. A purpose the caller gives isn't shortened. The IBAN and reference decide where the money goes. Text is composed first (NFC), so a decomposed »č« counts as one character and the code can carry it.
- The payer's fields are only expected on an issuer's slip, so when the code can't carry the buyer's characters, the buyer is left out with a warning rather than losing the code.
- Only a credit transfer in euros gets a code. These get none, and the problems say why:
  - a credit note (EN 16931's list, from BR-CL-01, in `model/document-types.ts`; Peppol's shorter list stays in the UBL writer);
  - a currency other than euros, or nothing due;
  - payment means (BT-81) other than 30, 42 or 58, or a direct debit (BG-19) or card (BG-18), which a transfer would pay twice;
  - a payee (BG-10), which EN 16931 gives no address, though the code needs the recipient's;
  - no payment account.
- No model fixture or official example gets a code: their accounts are made up or not IBANs, or they are in another currency or a credit note. `fixtures/upn-qr/invoice-standard-rate.txt` is the code of the Slovenian standard-rate example with the account of the standard's Annex H.

### Drawing the code

- `iso8859-2.ts` holds the character table, which a test compares with the platform's decoder.
- `qr-code.ts` (`upnQrSymbol`) is our own QR encoder, for exactly what §5.1 asks: version 15 (77×77), error correction level M, an ECI 000004 header for ISO 8859-2, then the bytes in byte mode. That holds 411 bytes, the standard's limit. It follows ISO/IEC 18004 for the Reed–Solomon codewords, the function patterns, the placement and the mask with the lowest penalty. Tests decode every symbol with jsQR, an independent decoder that is a dev dependency only, and require the same bytes and ECI 4 back. A test also requires it to reproduce the Annex H code printed in the standard, module for module (`fixtures/upn-qr/annex-h-official.grid`).
- `svg.ts` (`upnQrSvg`) draws the symbol at the standard's print size: modules of 25.4/60 mm (10 dots at 600 DPI) and a four-module border, 35.98333 mm in all. The golden files in `fixtures/upn-qr/` hold the text and SVG of the Annex H example and of an SI model 12 slip.

## Rendering

`packages/core/src/render/` renders an invoice for people to read.

- `invoiceView` builds the display model that both renderers draw:
  - the document's title by its type code, dates, references, parties, lines, VAT breakdown and totals, with each document allowance and charge after the lines total in place of their sums (BT-107, BT-108);
  - the payment details, notes, and the UPN QR code when `invoiceUpnQr` makes one. The result's `problems` say why there is none;
  - the Slovenian extensions a reader needs: the VAT the buyer accounts for under Art. 76a ZDDV-1 (NBG-05) as rows under the VAT breakdown, the buyer's tax number (NBT-013), and a fiscally verified invoice's EOR and ZOI.

  A credit note's amount due is »Za vračilo« (to refund). The card number (BT-87) shows only its last four digits. Codes from the invoice are looked up only among a table's own keys, so a code like `constructor` is shown as it is.
- The labels are short words in Slovene and English (`labels.ts`), each tied to its business term in a comment, not the terms' formal names. The maintainer reviews new Slovene ones.
- `format.ts` writes numbers and dates by language, exactly, from cents and decimal strings. Slovene: »1.234,56«, »22 %«, »7. 2. 2022«. English: »1,234.56«, »22%«, »7 Feb 2022«. Prices show at least two decimals, and other decimals as written. The spaces inside an amount with its currency, a percentage or a date are non-breaking.
- `renderInvoiceHtml(invoice, options)` writes one self-contained page for printing on A4 (CSS `@page`), with the UPN QR code as inline SVG at the standard's print size. Every value is escaped; a character XML doesn't allow becomes U+FFFD and bidirectional controls are dropped, so the page is always well-formed XML, which tests check. Long words wrap. The golden files are in `fixtures/render/`.

### The PDF

`renderInvoicePdf(invoice, options)` (the `@sloval/core/pdf` export, so other code never loads pdf-lib or the fonts) draws the same display model on A4 with pdf-lib.

- It embeds Noto Sans Regular and Bold, a subset of the characters used, named with a subset tag (`SLOVAA+`), so every letter looks the same in every viewer. A character the font lacks is drawn as »?« and reported by its code point (`missing-characters`); tabs become spaces and bidirectional controls are dropped, as in the HTML.
- The fonts are the hinted TrueType ones of the Noto Sans v2.015 release, unchanged, in `fonts.generated.ts`, and their licence, the SIL OFL 1.1, is in `packages/core/fonts/OFL.txt`. Not the unhinted ones: pdf-lib's subsetting (fontkit 1.1.1) drops most of their glyphs.
- Everything is laid out as rows, each a line high. A block that fits on a page moves to the next page whole; a taller one, such as a huge description or legal note, flows on row by row, so nothing is drawn off a page (a test checks every text position). Side-by-side blocks that don't fit on a page go one after the other. A table row taller than a page continues on the next, with the table's header repeated.
- Text is measured as the sum of its characters' widths, measured once each, so wrapping takes time in proportion to the text, however long its words (a test times a 20,000-character word). Text from the invoice is untrusted, and a slow layout would be a way to tie up the hosted side.
- Number columns are as wide as their contents, within limits, and an amount is never cut or split: it wraps only between the number and its currency, and a number still too wide for its column is set smaller. The totals' column widens for large amounts. Each page has the document and its page number at the foot, cut short when too long. `viewPdf` takes an optional trace of the lines it draws, for tests, as the PDF stores text as glyph numbers.
- The UPN QR code is one vector path of modules of 25.4/60 mm, with a border of four, 35.98 mm in all. It scans from a 300 dpi render of the PDF.
- The same invoice gives the same bytes: no creation date. `fixtures/render/pdf.json` records each rendered invoice's page count and SHA-256, and `pnpm render:samples` writes the PDFs to look at.
- pdf-lib's last release is 1.17.1 (November 2021) and its fontkit's 1.1.1 (November 2020). They are pure JavaScript, so core stays free of Node APIs, and their output is the same on every Node version CI runs.

### The UPN QR form

Only print shops registered with ZBS may print the UPN QR form itself, on OCR paper (the standard's general description; ZBS's answer of December 2026 doesn't mention print shops), so the page shows the code with the payment details, not the form.

## ZIERDED

`packages/core/src/compliance/` holds ZIERDED, the e-invoicing act, as topics for agents:

- `zierded.generated.ts` is every article word for word, with its title and chapter, generated by `test/zierded.test.ts` from PISRS's text in `docs/sources/zierded/`.
- `ZIERDED_TOPICS` (`zierded.ts`) are eight topics: dates, scope, formats, channels, consumers, providers, records, fines. Each has an English summary in our words, citing its articles as »Art. n«, and quotes exactly those articles in Slovene; a test holds the two to each other. Where a summary goes beyond what an article says, it is marked as sloval's reading. Only the Act is a source, not FAQs from official pages.
- `zierdedIndexMarkdown`, `zierdedTopicMarkdown` and `zierdedTextMarkdown` render the overview, a topic and the whole Act as Markdown, with the source and a note that the summaries aren't legal advice. The overview says what PISRS listed when it was last checked (`ZIERDED_CHECKED`). The golden files are `fixtures/compliance/`.
- The summaries are in English; Slovene ones may follow.
