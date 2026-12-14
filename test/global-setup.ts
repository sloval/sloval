// Runs once before the tests: downloads OpenPeppol's example invoices and Schematron, which the
// repository doesn't carry (scripts/peppol-sources.ts). After the first run they come from the cache.
import { downloadPeppolFiles } from '../scripts/peppol-sources.ts';

export default async function setup(): Promise<void> {
  await downloadPeppolFiles();
}
