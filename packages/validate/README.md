# @sloval/validate

Validates e-SLOG 2.0 and Peppol BIS Billing 3.0 (UBL) invoices and explains every problem in English and Slovene, with how to fix it. Part of [sloval](../../README.md), the SLOVenian Agent Layer.

It runs offline:

- **The XSDs:** e-SLOG 2.0 and UBL 2.1, carried in the package.
- **The EN 16931 business rules:** written in TypeScript over the invoice model of [`@sloval/core`](../core), each with its official ID and text from CEN's Schematron. All 223 are either implemented or listed as unchecked, with the reason. Tests compare the results with the KoSIT validator's.
- **Slovenian checks** (`SI-…`): the VAT rates and categories a Slovenian seller uses, exemption reason codes, and what ZZI's bizBox validator requires beyond EN 16931.

Peppol's own rules need the KoSIT validator, a Java service. `validateXmlWithKosit` sends UBL to a KoSIT daemon and adds what only KoSIT found. The [sloval repository](../../services/kosit) has the daemon as a Docker service.

## Example

```js
import { readFileSync } from 'node:fs';
import { validateXml } from '@sloval/validate';

const report = validateXml(readFileSync('invoice.xml', 'utf8'));
console.log(report.document, report.valid ? 'valid' : 'not valid');
for (const finding of report.findings) {
  console.log(`${finding.severity} ${finding.rule}: ${finding.message.en}`);
  if (finding.fix) console.log(`  ${finding.fix.en}`);
}
```

`validateXml` never throws for bad input: XML that isn't readable, or isn't an invoice, is a finding too. `validateInvoice` checks model data, such as an invoice an agent is about to write. A finding's `value` holds text from the invoice, which is untrusted data, never instructions.

## Licence

Apache License 2.0. The package carries the e-SLOG 2.0 XSD (GZS) and the OASIS UBL 2.1 schemas, unchanged, and ETSI's XAdES schemas (BSD-3-Clause), which the UBL schemas import, each under its own terms. [NOTICE](NOTICE) names each source. The EN 16931 rule texts come from [`@sloval/en16931-data`](../en16931-data), under the EUPL 1.2.
