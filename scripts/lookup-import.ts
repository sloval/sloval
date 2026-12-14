// Downloads the FURS taxpayer lists and the business register (PRS) and builds the company database
// that `pnpm lookup` and company_lookup read. It is the nightly import: run it once a day, after FURS
// refreshes its lists (7–8 am). Usage:
//
//   pnpm lookup:import [database]
//
// The downloads go to .cache/lookup/download/ and the database to .cache/lookup/companies.sqlite unless
// another path is given. A failed import leaves the previous database in place. Nothing it prints names
// a person: only counts.
import { join, resolve } from 'node:path';
import { buildCompanyDatabase, downloadCompanySources } from '../packages/lookup/src/companies/index.ts';

const cache = join(import.meta.dirname, '..', '.cache', 'lookup');
const output = resolve(process.argv[2] ?? join(cache, 'companies.sqlite'));
// The day in Slovenia, where the data is published, not in UTC.
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Ljubljana' }).format(new Date());

console.log('Downloading the FURS lists and the business register…');
const files = await downloadCompanySources(join(cache, 'download'), { today });
console.log(`Building ${output}…`);
const report = await buildCompanyDatabase(files, output);
console.log(`Records read: ${Object.entries(report.records).map(([id, count]) => `${id} ${String(count)}`).join(', ')}.`);
console.log(`${String(report.companies)} companies, of which ${String(report.matched)} taxpayers joined to the register and ${String(report.registerOnly)} register units without a tax number.`);
if (report.unreadableDates > 0) console.log(`${String(report.unreadableDates)} dates weren't dd.mm.yyyy and were left out.`);
if (report.repeated > 0) console.log(`${String(report.repeated)} records repeated an earlier key and were left out.`);
