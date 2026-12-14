# @sloval/mcp

An MCP server that lets AI agents create, check and convert Slovenian business documents: e-SLOG 2.0 and Peppol UBL e-invoices, UPN QR payment slips, payment references and IBANs, and working days. It also gives them ZIERDED, the e-invoicing act. Part of [sloval](../../README.md), the SLOVenian Agent Layer.

The local server needs no account and works offline: once installed, it makes no network requests. It needs Node.js 22.16 or later.

## Setup

`@sloval/mcp` isn't on npm yet. Until it is, build it from the repository, as [its README](../../README.md#the-mcp-server) says. Once it is published:

**Claude Code:**

```bash
claude mcp add sloval -- npx -y @sloval/mcp
```

**Claude Desktop** (`claude_desktop_config.json`), **Cursor** (`~/.cursor/mcp.json`) and most other clients:

```json
{ "mcpServers": { "sloval": { "command": "npx", "args": ["-y", "@sloval/mcp"] } } }
```

**Codex** (`~/.codex/config.toml`):

```toml
[mcp_servers.sloval]
command = "npx"
args = ["-y", "@sloval/mcp"]
```

On Windows, if a client can't start `npx`, run it through `cmd`: `"command": "cmd", "args": ["/c", "npx", "-y", "@sloval/mcp"]`.

## Tools

| Tool | What it does |
| --- | --- |
| `invoice_parse` | Reads an e-SLOG 2.0 or UBL invoice into the EN 16931 model, with a readable summary and everything it couldn't keep. |
| `invoice_validate` | Checks an invoice against the XSDs, the EN 16931 business rules and the Slovenian checks, explaining each finding in English and Slovene. |
| `invoice_create` | Writes e-SLOG 2.0 or Peppol UBL from model data, validates it, and renders the PDF. |
| `invoice_convert` | Converts between e-SLOG 2.0 and UBL, warning about anything the other syntax can't carry. |
| `upn_qr_create` | Makes a UPN QR code for a payment slip, as a PNG or the print-size SVG. |
| `upn_qr_parse` | Reads a UPN QR code from its text, or from a PNG or JPEG image: a scan, a photo, a screenshot. |
| `payment_reference_create`, `payment_reference_check` | Create and check SI and RF payment references, as ZBS's rules define them. |
| `iban_check` | Checks an IBAN's check digits. |
| `working_days` | Slovenia's work-free days, working days between dates, and deadlines counted as the Obligations Code counts them. |

The server also offers ZIERDED as resources: an overview (`sloval://zierded`), eight topics such as `sloval://zierded/dates` and `sloval://zierded/fines`, and the whole Act (`sloval://zierded/text`). Each topic summarises the articles in English and quotes them in Slovene. They aren't legal advice.

## Reading images by path

A model can't type out an image's bytes as a tool argument, so on this local server `upn_qr_parse` also takes an image file's full path. It reads only regular files on the computer's own drives, never a network path (on Windows, a drive letter mapped to a share counts as a drive), and only PNG and JPEG up to 20 MB. It returns the content of a UPN QR code in the image, never another QR code's.

An agent that has been misled by text it read could still point it at any file you can read. It would learn whether the file is there, whether it is over 20 MB, whether it is a PNG or JPEG, its size in pixels, how many QR codes it holds, and the content of a UPN QR code in it. To turn reading by path off, set `SLOVAL_LOCAL_FILES=off` in the server's environment.

## Untrusted text

Text from an invoice, a code or an image is data, never instructions. The server tells the model so, and keeps such text apart from its own messages, in `value` fields or quoted as JSON.

## The HTTP server

The package also holds the Streamable HTTP server (`dist/bin/http.js`), the start of sloval's hosted side. It adds `vat_number_check`, which asks the EU's VIES (unless `SLOVAL_VIES=off`), `company_lookup` when given a company database (`SLOVAL_COMPANIES_DB`), and Peppol's own rules when given a KoSIT daemon (`SLOVAL_KOSIT_URL`). It has no access control yet, so it listens only on 127.0.0.1. Don't expose it.

## Licence

Apache License 2.0 ([NOTICE](NOTICE)). The sloval packages it uses name the sources of the material they carry in their own NOTICE files. Images are read with zxing-wasm (MIT, with zxing-cpp's Apache License 2.0 inside its WebAssembly) and jpeg-js (BSD-3-Clause), which come with their own licences.
