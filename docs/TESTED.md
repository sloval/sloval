# Tested with

What was tried by hand with real apps and clients, beyond the automated tests.

## Bank apps

Three Slovenian bank apps read five test slips made with `pnpm upn-qr:sample`. Slip 1 has Slovene letters and an SI12 reference, slip 2 an RF reference, slip 3 an SI00 reference with hyphens, and slip 4 text at ZBS's limits of 33 and 42 characters. Slip 5 had a 45-character name and a 60-character purpose, over those limits. sloval refuses to write such a code now, so the command makes only the first four.

- **mBank@Net** (18 October 2026) filled in every field it shows correctly from all five slips: č, š, ž, đ and ć, all three kinds of reference, and the long text uncut. It shows the text in capitals and adds the country.
- **Delavska hranilnica** (19 October 2026) read all five, with the purposes of 42 and 60 characters in full. It keeps the text as written. Photos of slips 2 to 5 show the recipient's Š and č, all three kinds of reference and the end of the 60-character purpose. Slip 1, with đ and ć in its purpose, wasn't photographed.
- **NLB** (21 October 2026) read all five, by the tester's report: the recipient, the references and the purposes in full.

What differs between apps:

- mBank@Net and Delavska hranilnica take the deadline as the payment date, or today when there is none.
- Delavska hranilnica and NLB show the account holder as the payer, not the code's payer fields, so those fields weren't checked there.
- Delavska hranilnica and NLB show an RF reference in two fields: »RF«, then the rest with its check digits (»70SLOVAL2026«). The code carries it whole (»RF70SLOVAL2026«), the electronic form in the ZBS rules (§3).
- Flik Pay's scanner takes only the codes at Flik points of sale, so it doesn't read UPN QR codes.

## AI clients

The test has six steps: make a UPN QR code and save it as SVG; read, validate and convert to UBL the official VAT example S 22/9.5; make its PDF; and count a 30-day deadline.

- **Codex CLI 0.163** and **Grok Build 1.0.41** (Linux, headless, 21 October 2026) each ran all six. Every answer was right, and every file they saved (SVG, UBL, PDF) was byte-identical to the tools' output. Both saved the PDF by decoding its base64 with Python.
  - Grok puts a tool result in the conversation only up to 20,000 bytes and saves a larger one, such as `invoice_create` with its PDF, to a file.
  - Grok doesn't start a server from a folder's `.grok/config.toml` until the folder is trusted, so a headless run needs the server in the user config.
  - Grok speaks MCP protocol 2025-11-25.
- **Claude Desktop** (Windows, 21 October 2026) ran all six, with a copy made by `pnpm --filter @sloval/mcp deploy`. Every answer was right. It showed the UPN QR code in the conversation, and the slip's text read back from a screenshot of it. The PDF it saved was unchanged, and the UBL it showed was byte-identical to the conversion. It also noted that `invoice_validate` doesn't flag the example's invalid IBANs.
- **Claude Desktop** (Windows, 28 November 2026) read images by their full paths, also written as `\\?\I:\…`: a simulated phone photo, and an image with two codes, from which it picked the UPN QR code. It refused a network path, and a file that isn't an image, without quoting the file.
  - An image pasted into the chat stays in Desktop's own workspace, which the server can't open. Desktop decoded such a code itself and passed on the text.
- **Claude Desktop** (Windows, Node 24.22.1, 18 December 2026) started the server from npm with the `npx` entry in [packages/mcp/README.md](../packages/mcp/README.md); 0.1.0 was the only release then. Desktop ran `npx.cmd` itself, so the `cmd` form wasn't needed. The first start took about 17 seconds, presumably `npx` fetching the package: a local copy answers in under a second. It listed the ten tools and counted a 30-day deadline from 18 December 2026 correctly.
  - Asked to list the sloval tools, it first read the name as »global«, and listed them once told that sloval was meant.
- **Cursor** (Linux, 21 October 2026) called the tools and saved the SVG correctly, then its free plan ran out. No result is recorded for the other steps.

## Invoices, lookups and rendering

- [fixtures/README.md](../fixtures/README.md) says what KoSIT and ZZI's bizBox validator make of the invoices sloval writes.
- On the real FURS and AJPES lists of 18 October 2026, lookups by tax number (82646716), registration number (5043611) and part of the name (»krka tovarna«, »telekom slov«) each gave the right company first.
- The official example invoices, as HTML and PDF, read well on A4.

## Not tried yet

- All six steps in Cursor.
- A real phone photo of a UPN QR code. The test images include only a simulated one.
