# @sloval/en16931-data

The business rules of EN 16931, the European e-invoicing standard, as data: every rule's ID, severity and official text, and the code lists the rules check against. They are extracted from CEN's Schematron for UBL (version 1.3.16), as published in Peppol BIS Billing 3.0.22-hotfix. Part of [sloval](../../README.md), the SLOVenian Agent Layer, whose [`@sloval/validate`](../validate) uses them.

It holds data only and depends on nothing.

```js
import { OFFICIAL_CODE_LISTS, OFFICIAL_RULES } from '@sloval/en16931-data';

console.log(Object.keys(OFFICIAL_RULES).length, Object.keys(OFFICIAL_CODE_LISTS).length);
```

## Licence

The EUPL 1.2, as CEN's Schematron is ([LICENSE](LICENSE), [NOTICE](NOTICE)). The source is in `src/`.
