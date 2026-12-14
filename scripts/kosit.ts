// Validates UBL files with the KoSIT validator and its Peppol BIS Billing 3.0 configuration
// (scripts/kosit-lib.ts). Usage:
//
//   pnpm kosit [file.xml ...]      (default: fixtures/ubl/*.xml and fixtures/ubl-from-eslog/*.xml)
//
// A file passes when KoSIT accepts it with no messages at all, or, for a file in EXPECTED_MESSAGES,
// when KoSIT reports exactly those messages. Exits non-zero when a file fails.
import { readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { root, runKosit } from './kosit-lib.ts';

// Golden files whose content breaks Peppol rules, with every message KoSIT gives for each, as
// "level code", once per occurrence. The writer is not at fault: the e-SLOG samples lack data
// Peppol requires, or break EN 16931 rules themselves (see fixtures/README.md). Any other message,
// or another occurrence of one of these, fails the check.
const NO_BUYER_REFERENCE = 'error PEPPOL-EN16931-R003';
const NO_ELECTRONIC_ADDRESSES = ['error PEPPOL-EN16931-R010', 'error PEPPOL-EN16931-R020'];
const EXPECTED_MESSAGES: Readonly<Record<string, readonly string[]>> = {
  'fixtures/ubl/eslog-sample.xml': [
    'error BR-CO-03',
    'error NL-R-003',
    'error PEPPOL-COMMON-R040',
    'error PEPPOL-COMMON-R040',
    'error PEPPOL-EN16931-CL008',
    'error PEPPOL-EN16931-CL008',
    'warning BR-51',
    'warning PEPPOL-COMMON-R056-2',
  ],
  'fixtures/ubl-from-eslog/primer-koda-ae-stopnja-0.xml': [NO_BUYER_REFERENCE],
  'fixtures/ubl-from-eslog/primer-koda-ae-stopnja-22.xml': [NO_BUYER_REFERENCE, ...NO_ELECTRONIC_ADDRESSES],
  'fixtures/ubl-from-eslog/primer-koda-e-stopnja-0.xml': [NO_BUYER_REFERENCE, ...NO_ELECTRONIC_ADDRESSES],
  'fixtures/ubl-from-eslog/primer-koda-k-stopnja-0.xml': [NO_BUYER_REFERENCE],
  'fixtures/ubl-from-eslog/primer-koda-o-brez-davka.xml': NO_ELECTRONIC_ADDRESSES,
  'fixtures/ubl-from-eslog/primer-koda-o-brez-davka-8-pav-alno-nadomestilo.xml': ['error BR-O-08', ...NO_ELECTRONIC_ADDRESSES],
  'fixtures/ubl-from-eslog/primer-koda-s-stopnja-22-9.5.xml': NO_ELECTRONIC_ADDRESSES,
};

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const goldenFiles = ['ubl', 'ubl-from-eslog'].flatMap((folder) => {
    const directory = join(root, 'fixtures', folder);
    return readdirSync(directory)
      .filter((name) => name.endsWith('.xml'))
      .map((name) => join(directory, name));
  });
  const files = args.length > 0 ? args.map((file) => resolve(file)) : goldenFiles;
  if (files.length === 0) throw new Error('No files to validate.');

  const results = await runKosit(files);
  let failed = 0;
  for (const file of files) {
    const result = results.get(file);
    if (result === undefined) throw new Error(`No result for ${file}.`);
    const actual = result.messages.map((message) => `${message.level} ${message.code}`).sort();
    const expected = [...(EXPECTED_MESSAGES[relative(root, file)] ?? [])].sort();
    const expectsRejection = expected.some((message) => message.startsWith('error '));
    const passed = result.acceptable === !expectsRejection && actual.join('\n') === expected.join('\n');
    if (!passed) failed += 1;
    const verdict = result.acceptable ? 'ACCEPTED' : expectsRejection ? 'REJECTED as expected' : 'REJECTED';
    console.log(`${passed ? 'ok  ' : 'FAIL'}  ${verdict}  ${relative(process.cwd(), file)}`);
    for (const message of result.messages) console.log(`        ${message.level} ${message.code}: ${message.text}`);
    if (!passed && expected.length > 0) console.log(`        expected: ${expected.join(', ')}`);
  }
  if (failed > 0) {
    console.error(`${failed} of ${files.length} files failed the KoSIT check.`);
    process.exit(1);
  }
  console.log(`All ${files.length} files passed the KoSIT check.`);
}

await main();
