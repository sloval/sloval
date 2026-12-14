// OpenPeppol's files that the tests use: the example invoices of Peppol BIS Billing 3.0 and Peppol's own
// Schematron. OpenPeppol states no licence for them, and the BIS forbids passing it on without OpenPeppol's
// consent (docs/SOURCES.md), so the repository doesn't carry them (decided 2026-12-04). Each is downloaded
// from OpenPeppol's repository at the commit of the release whose CEN Schematron is in
// docs/sources/peppol-bis-3/, checked against the SHA-256 below, and kept in .cache/peppol-bis-3/. Vitest
// downloads them before the tests run (test/global-setup.ts), and so do the scripts that read the
// comparison corpus. CI keeps the cache between runs.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

/** The release, as in docs/sources/peppol-bis-3/peppol-bis-invoice-3-<version>/, and its commit. */
export const PEPPOL_RELEASE = { version: '3.0.22-hotfix', commit: '38d693d71d28d813781323a6ca97324edcc4d239' } as const;

/** Each file the tests read, by its path in OpenPeppol's repository, with its SHA-256. */
export const PEPPOL_FILES: Readonly<Record<string, string>> = {
  'rules/examples/Allowance-example.xml': 'aa3df18eb8c634624637eb229891d989c5cfb7cd0d08894ff8e58c58f247ea5b',
  'rules/examples/base-creditnote-correction.xml': '08e0ad82e0dbe7e16d7533c01761843343a56954ea24881d0f7f1cce06f8879e',
  'rules/examples/base-example_profile02.xml': '97e9dd5fc1747a9a2447b38bae8d1de3317d2636714369bdd99ba7dd1fb0ee1a',
  'rules/examples/base-example.xml': '1b7cc3ff1834c8963f2c93f30f171b58002cbf0b2c52dc8765e7e83aebb9f7c9',
  'rules/examples/base-negative-inv-correction.xml': '000781ee8cb7794a140bb1308f7f7a2c9ded3623571b4297aef38423971ab5a4',
  'rules/examples/sales-order-example.xml': 'cdb84e4ce1a770f6e4a8949dcbe37493bc37aeded5232b592a1a48feb221a504',
  'rules/examples/vat-category-E.xml': '4f2f20de65a8c088bba6c43177c75b5066bf30f54b996bc1729a82097a6591db',
  'rules/examples/vat-category-O.xml': '212c4eede960a775f8e79dca6cd6430e6f8c105560fbfdeaa03d5e6587eaa1ec',
  'rules/examples/Vat-category-S.xml': '59f96ae9a77ed3eda4ac17f499994fbd1b050432edf3bb8c117d7f3bca8d5f95',
  'rules/examples/vat-category-Z.xml': 'fed3f3f393591e1c628f2da4a3aa77e8c66e4ed8ed4368e18837782beab60daa',
  'rules/sch/PEPPOL-EN16931-UBL.sch': 'f637444fab75a6da7e5004f94a6de8e71383ef5658dafe6c68925103b17ea148',
};

/** The example invoices' file names, sorted: the tests use these, never whatever else the cache holds. */
export const PEPPOL_EXAMPLES: readonly string[] = Object.keys(PEPPOL_FILES)
  .filter((path) => path.startsWith('rules/examples/'))
  .map((path) => path.slice('rules/examples/'.length))
  .sort();

const cache = new URL(`../.cache/peppol-bis-3/${PEPPOL_RELEASE.commit}/`, import.meta.url);
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** Where a downloaded file is, as a URL; a folder's path ends with a slash, such as "rules/examples/". */
export function peppolFile(path: string): URL {
  if (!path.endsWith('/') && PEPPOL_FILES[path] === undefined) throw new Error(`${path} isn't one of the Peppol files scripts/peppol-sources.ts downloads.`);
  return new URL(path, cache);
}

/** One of the release's CEN Schematrons, which docs/sources carries (EUPL 1.2), such as "CEN-EN16931-UBL.sch". */
export function cenSchematron(name: string): URL {
  return new URL(`../docs/sources/peppol-bis-3/peppol-bis-invoice-3-${PEPPOL_RELEASE.version}/rules/sch/${name}`, import.meta.url);
}

/** Whether a file is in the folder with the pinned content. */
function cached(folder: URL, path: string, hash: string): boolean {
  const file = new URL(path, folder);
  return existsSync(file) && sha256(readFileSync(file)) === hash;
}

const ATTEMPTS = 3;
// Worth trying again: GitHub's raw files are rate-limited, and servers fail now and then.
const RETRY_STATUS = (status: number): boolean => status === 429 || status >= 500;

/** The file's bytes, trying up to three times when the network or the server fails. */
async function download(get: typeof fetch, url: string, pause: number): Promise<Uint8Array> {
  for (let attempt = 1; ; attempt++) {
    let status: number | undefined;
    let failure: unknown;
    try {
      // The timeout covers the body too, so a stalled download fails here, with its URL.
      const response = await get(url, { signal: AbortSignal.timeout(60_000) });
      if (response.ok) return new Uint8Array(await response.arrayBuffer());
      status = response.status;
    } catch (error) {
      failure = error;
    }
    if (status !== undefined && (!RETRY_STATUS(status) || attempt === ATTEMPTS)) throw new Error(`Downloading ${url} gave HTTP ${String(status)}.`);
    if (attempt === ATTEMPTS) throw new Error(`Couldn't download ${url}, which the tests need once (it is then kept in .cache/peppol-bis-3/).`, { cause: failure });
    await sleep(pause * attempt);
  }
}

/**
 * Downloads the files that aren't in the cache yet, or whose cached copy has changed, checking each.
 * Throws when one can't be had. Tests pass their own fetch, folder and pause between attempts.
 */
export async function downloadPeppolFiles(options: { fetch?: typeof fetch; folder?: URL; pause?: number } = {}): Promise<void> {
  const get = options.fetch ?? fetch;
  const folder = options.folder ?? cache;
  for (const [path, hash] of Object.entries(PEPPOL_FILES)) {
    if (cached(folder, path, hash)) continue;
    const url = `https://raw.githubusercontent.com/OpenPEPPOL/peppol-bis-invoice-3/${PEPPOL_RELEASE.commit}/${path}`;
    const bytes = await download(get, url, options.pause ?? 2_000);
    const found = sha256(bytes);
    if (found !== hash) throw new Error(`${url} has SHA-256 ${found}, not the pinned ${hash}.`);
    const file = new URL(path, folder);
    mkdirSync(new URL('.', file), { recursive: true });
    // Written beside it and renamed, so a test never reads half a file.
    const partial = new URL(`${file.pathname.split('/').at(-1) ?? 'file'}.${String(process.pid)}.partial`, file);
    try {
      writeFileSync(partial, bytes);
      renameSync(partial, file);
    } finally {
      rmSync(partial, { force: true });
    }
  }
}
