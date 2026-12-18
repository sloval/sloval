# Security policy

## Reporting a vulnerability

Report it privately, through GitHub's private vulnerability reporting: [Report a vulnerability](https://github.com/sloval/sloval/security/advisories/new), also on the Security tab. Please don't open a public issue.

Say which package and version you used, how to reproduce the problem, and what an attacker could do with it. Don't include real invoices or payment slips: made-up data that shows the problem is enough. sloval has one maintainer, who will answer in the report, keep you posted on the fix, and credit you in the advisory unless you'd rather not be named.

## Supported versions

sloval is before 1.0, and only the latest release gets security fixes. The five packages are released together under one version, so update them together.

## What counts as a vulnerability

These matter most in sloval's design:

- **Untrusted text.** Text from an invoice, a code, an image or a register is data. A way to make it reach sloval's own messages or tool descriptions, or to make the server act on it, is a vulnerability.
- **Payments.** An invoice or payment slip whose UPN QR code carries a different account, amount or reference from the one it shows is a vulnerability.
- **Reading images by path.** The local MCP server's `upn_qr_parse` reads image files within the limits in [packages/mcp/README.md](packages/mcp/README.md#reading-images-by-path). Reading a network path, or revealing more about a file than that README lists, is a vulnerability. What it lists is known.
- **The HTTP server.** It has no access control yet, so it listens only on 127.0.0.1 and accepts only local hosts and origins. Reaching it from anywhere else is a vulnerability. The missing access control itself is known.

An invoice that sloval reads, validates or converts wrongly is an ordinary bug: [CONTRIBUTING.md](CONTRIBUTING.md) says how to report it.
