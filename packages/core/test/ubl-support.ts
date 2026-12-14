// Test helpers for the UBL writer and reader.
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { XmlBufferInputProvider, XmlDocument, XmlValidateError, XsdValidator, xmlRegisterInputProvider } from 'libxml2-wasm';
import { peppolFile } from '../../../scripts/peppol-sources.ts';
import { ublSchemaFiles } from '../../../scripts/ubl-schemas.ts';
import { repo } from './eslog-support.ts';

// OpenPeppol's example invoices, downloaded before the tests run (scripts/peppol-sources.ts): the folder
// and the pinned file names.
export const peppolExamples = peppolFile('rules/examples/');
export { PEPPOL_EXAMPLES as peppolExampleNames } from '../../../scripts/peppol-sources.ts';

// What sloval makes of four official examples, pinned by SHA-256: neither the examples nor
// transcriptions of them are in the repository, as OpenPeppol states no licence for them. On
// 2026-12-04 each reading equalled a hand transcription of its example, and each conversion to e-SLOG
// the golden file written from that transcription. `pinned` keeps the latest output in
// .cache/peppol-pins/. When a pin stops matching, run the test at the previous commit too, to get the
// output it pinned, and check the difference against the example by hand before changing the pin.
export const OFFICIAL_READINGS: Readonly<Record<string, string>> = {
  'base-example.xml': 'c2388a41329b84e7dd091051ef7c4d07a0391a27b5db85fc13d45f16a05b9b91',
  'base-creditnote-correction.xml': 'b6c6a0887f63128be3f171c5a85c8a7404da83c2b25fe2dc8ddc69472ffd74f7',
  'vat-category-E.xml': 'c0b5fd22aec2003d0eb2df839aab157025a6c9c3eaa249b1ff9f679d4d1c554d',
  'Allowance-example.xml': 'd091efb836dd80d0e8c1362f49be673ddfee19025f9026ea6c32c0267b2d1f94',
};
export const OFFICIAL_ESLOG: Readonly<Record<string, string>> = {
  'base-example.xml': 'b9e2127afa1f526f5e55721ff506fe5935189d87b114fa6b1f421a2a08ff3d70',
  'base-creditnote-correction.xml': 'b9d3a5bfde12fec80a34aa83647b10517f1319a4a0d0c105c4b3f44c472d24c1',
  'vat-category-E.xml': '54ac47a612cdd026dec94e764fdf2ccacb8f31061e88ec722ee7714422db5fd1',
  'Allowance-example.xml': 'a348a998fac986ab15e7feb5d109e3b982a35d961301f01fd619a4474f345ab0',
};

/** Keys sorted at every level, so a reading's hash doesn't depend on the order fields are set in. */
function sortedKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortedKeys);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, entry]) => [key, sortedKeys(entry)]),
  );
}

/** A reading as the pins hash it: the model's JSON with sorted keys, two spaces, a final newline. */
export const reading = (invoice: unknown): string => `${JSON.stringify(sortedKeys(invoice), null, 2)}\n`;

/** The output's SHA-256, after keeping the output in .cache/peppol-pins/<kind>/<example>. */
export function pinned(kind: 'reading' | 'eslog', example: string, output: string): string {
  const folder = new URL(`.cache/peppol-pins/${kind}/`, repo);
  mkdirSync(folder, { recursive: true });
  writeFileSync(new URL(kind === 'reading' ? `${example}.json` : example, folder), output);
  return createHash('sha256').update(output).digest('hex');
}
const validators = new Map<string, XsdValidator>();
let ublSchemas: Record<string, string> | undefined;

function validator(root: string): XsdValidator {
  if (ublSchemas === undefined) {
    // The UBL 2.1 schemas validate carries: OASIS's, with ETSI's XAdES schemas (scripts/ubl-schemas.ts).
    // The main schemas import ../common/*.xsd, so every file is registered under ubl/ with its folder.
    ublSchemas = ublSchemaFiles();
    const encoder = new TextEncoder();
    xmlRegisterInputProvider(new XmlBufferInputProvider(Object.fromEntries(Object.entries(ublSchemas).map(([path, text]) => [`ubl/${path}`, encoder.encode(text)]))));
  }
  let found = validators.get(root);
  if (found === undefined) {
    const name = `ubl/maindoc/UBL-${root}-2.1.xsd`;
    const text = ublSchemas[`maindoc/UBL-${root}-2.1.xsd`];
    if (text === undefined) throw new Error(`No UBL schema for ${root}.`);
    const xsd = XmlDocument.fromString(text, { url: name });
    found = XsdValidator.fromDoc(xsd);
    validators.set(root, found);
  }
  return found;
}

/** UBL 2.1 XSD errors for an Invoice or CreditNote; empty when it is valid. */
export function ublSchemaErrors(xml: string): string[] {
  const doc = XmlDocument.fromString(xml);
  try {
    validator(doc.root.name).validate(doc);
    return [];
  } catch (error) {
    if (error instanceof XmlValidateError) return error.details.map((detail) => `line ${detail.line}: ${detail.message.trim()}`);
    throw error;
  } finally {
    doc.dispose();
  }
}
