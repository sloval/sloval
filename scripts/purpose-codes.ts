// Writes packages/core/src/upn/purpose-codes.generated.ts from a copy of ZBS's list of purpose codes:
//   pnpm purpose-codes <list.xlsx>
// The list is in the ZIP that scripts/purpose-codes-lib.ts links to, on ZBS's site.
import { readFileSync, writeFileSync } from 'node:fs';
import { PURPOSE_CODE_LIST, purposeCodes, purposeCodesModule, sha256 } from './purpose-codes-lib.ts';

const path = process.argv[2];
if (path?.endsWith('.xlsx') !== true) {
  console.error(`Usage: pnpm purpose-codes <list.xlsx>\nThe list is »${PURPOSE_CODE_LIST.file}«, inside ${PURPOSE_CODE_LIST.zip} (unpack it first).`);
  process.exit(1);
}
const xlsx = readFileSync(path);
const codes = purposeCodes(xlsx);
const found = { sha256: sha256(xlsx), codesSha256: sha256(codes.join(' ')) };
if (found.sha256 !== PURPOSE_CODE_LIST.sha256 || found.codesSha256 !== PURPOSE_CODE_LIST.codesSha256) {
  console.error(`This isn't the list of ${PURPOSE_CODE_LIST.date} that scripts/purpose-codes-lib.ts pins. It has ${codes.length} codes. For a new list, update the pins there:`, found);
  process.exit(1);
}
writeFileSync(new URL('../packages/core/src/upn/purpose-codes.generated.ts', import.meta.url), purposeCodesModule(codes));
console.log(`Wrote ${codes.length} purpose codes.`);
