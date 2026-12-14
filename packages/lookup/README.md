# @sloval/lookup

Slovenian working days and deadlines, company lookups from the official registers, and the EU's VIES VAT check. Part of [sloval](../../README.md), the SLOVenian Agent Layer. It needs Node.js 22.16 or later, whose built-in SQLite has full-text search.

Each part has an export of its own, so code that needs only the calendar doesn't load SQLite.

## `@sloval/lookup/calendar`

Slovenia's work-free days for 2006 to 9999, as the holiday act lists them, working days, and deadlines counted the way Art. 62 of the Obligations Code (OZ) counts them. It is pure and works offline. Dates are `YYYY-MM-DD` strings.

```js
import { addWorkingDays, deadline, isWorkingDay, workFreeDays } from '@sloval/lookup/calendar';

console.log(workFreeDays(2027).map(({ date, name }) => `${date} ${name.sl}`));
console.log(isWorkingDay('2026-12-25'), addWorkingDays('2026-12-24', 3));
console.log(deadline('2026-12-17', { days: 8 })); // { date: '2026-12-28', movedFrom: { date: '2026-12-25', because: … } }
```

A deadline that ends on a Sunday or a work-free day moves to the next day that isn't one. sloval reads the »naslednji delavnik« of Art. 62(3) that way, so a Saturday doesn't move it unless you pass `{ moveFromSaturday: true }`.

## `@sloval/lookup/companies`

It builds an SQLite database from FURS's taxpayer lists and AJPES's business register (PRS), open data under CC BY 4.0, and looks companies up by tax number, registration number or part of the name. Every result names its sources, as the licence asks. Building takes about 20 seconds, and the database is about 140 MB. FURS refreshes its lists every morning, so rebuild it daily.

```js
import { buildCompanyDatabase, CompanyDirectory, downloadCompanySources } from '@sloval/lookup/companies';

const files = await downloadCompanySources('downloads', { today: '2026-12-04' });
await buildCompanyDatabase(files, 'companies.sqlite');

const directory = CompanyDirectory.open('companies.sqlite');
console.log(directory.lookup('82646716').companies[0]?.name); // by tax number
console.log(directory.lookup('krka tovarna').companies.length); // by name
```

The registers include sole proprietors (s.p.) and other natural persons with a registered activity. Their names and addresses are personal data: don't log results. If you offer lookups to others, data protection law applies to you.

## `@sloval/lookup/vies`

Checks an EU VAT number with the European Commission's VIES service, which asks the member state that issued it.

```js
import { checkVatNumber } from '@sloval/lookup/vies';

const check = await checkVatNumber('SI82646716');
console.log(check.valid, check.name);
```

A member state's service is sometimes down. That gives a `ViesError` whose `retry` says whether trying again later may help.

## Licence

Apache License 2.0. [NOTICE](NOTICE) names the sources of the data the package carries.
