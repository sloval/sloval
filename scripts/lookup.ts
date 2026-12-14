// Looks a company up in the database that `pnpm lookup:import` builds, by tax number, VAT number,
// registration number or part of its name, and prints the result as JSON. Usage:
//
//   pnpm lookup <query> [database]
import { join, resolve } from 'node:path';
import { CompanyDirectory } from '../packages/lookup/src/companies/index.ts';

const [query, database] = process.argv.slice(2);
if (query === undefined) {
  console.error('Usage: pnpm lookup <query> [database]');
  process.exit(2);
}
const directory = CompanyDirectory.open(resolve(database ?? join(import.meta.dirname, '..', '.cache', 'lookup', 'companies.sqlite')));
console.log(JSON.stringify(directory.lookup(query), null, 2));
directory.close();
