import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { cenSchematron, downloadPeppolFiles, PEPPOL_EXAMPLES, PEPPOL_FILES, PEPPOL_RELEASE, peppolFile } from '../scripts/peppol-sources.ts';

// OpenPeppol's files are downloaded, not carried (scripts/peppol-sources.ts). The pins must follow the
// release whose CEN Schematron is in docs/sources, which the weekly check compares with Peppol's newest.
describe("OpenPeppol's files for the tests", () => {
  const prefix = `https://raw.githubusercontent.com/OpenPEPPOL/peppol-bis-invoice-3/${PEPPOL_RELEASE.commit}/`;
  const urlOf = (input: Parameters<typeof fetch>[0]): string => (input instanceof Request ? input.url : input.toString());
  /** Answers with the real file, from the cache the global setup filled. */
  const real = (input: Parameters<typeof fetch>[0]): Response => new Response(readFileSync(peppolFile(urlOf(input).slice(prefix.length))));
  const folders: string[] = [];
  const folder = (): URL => {
    const path = mkdtempSync(join(tmpdir(), 'sloval-peppol-'));
    folders.push(path);
    return pathToFileURL(`${path}/`);
  };
  afterEach(() => {
    for (const path of folders.splice(0)) rmSync(path, { recursive: true, force: true });
  });

  it('are pinned to the release in docs/sources', () => {
    expect(existsSync(cenSchematron('CEN-EN16931-UBL.sch'))).toBe(true);
    expect(PEPPOL_RELEASE.commit).toMatch(/^[0-9a-f]{40}$/);
    for (const hash of Object.values(PEPPOL_FILES)) expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(PEPPOL_EXAMPLES).toHaveLength(10);
  });

  it('are downloaded from OpenPeppol at the pinned commit, once', async () => {
    const asked: string[] = [];
    const fake: typeof fetch = (input) => {
      asked.push(urlOf(input));
      return Promise.resolve(real(input));
    };
    const target = folder();
    await downloadPeppolFiles({ fetch: fake, folder: target });
    expect(asked.sort()).toEqual(Object.keys(PEPPOL_FILES).map((path) => prefix + path).sort());
    expect(readFileSync(new URL('rules/examples/base-example.xml', target))).toEqual(readFileSync(peppolFile('rules/examples/base-example.xml')));
    expect(readdirSync(new URL('rules/examples/', target)).sort()).toEqual([...PEPPOL_EXAMPLES]);
    await downloadPeppolFiles({ fetch: fake, folder: target });
    expect(asked).toHaveLength(Object.keys(PEPPOL_FILES).length);
  });

  it('downloads a cached file again when its content has changed', async () => {
    const target = folder();
    await downloadPeppolFiles({ fetch: (input) => Promise.resolve(real(input)), folder: target });
    writeFileSync(new URL('rules/examples/base-example.xml', target), 'changed');
    const asked: string[] = [];
    await downloadPeppolFiles({
      fetch: (input) => {
        asked.push(urlOf(input));
        return Promise.resolve(real(input));
      },
      folder: target,
    });
    expect(asked).toEqual([`${prefix}rules/examples/base-example.xml`]);
    expect(readFileSync(new URL('rules/examples/base-example.xml', target))).toEqual(readFileSync(peppolFile('rules/examples/base-example.xml')));
  });

  it('tries again when the server is busy or the connection fails', async () => {
    let calls = 0;
    const flaky: typeof fetch = (input) => {
      calls += 1;
      if (calls === 1) return Promise.resolve(new Response('busy', { status: 429 }));
      if (calls === 2) return Promise.reject(new TypeError('fetch failed'));
      return Promise.resolve(real(input));
    };
    await downloadPeppolFiles({ fetch: flaky, folder: folder(), pause: 0 });
    expect(calls).toBe(Object.keys(PEPPOL_FILES).length + 2);
  });

  it('gives up with the URL when the download keeps failing', async () => {
    await expect(downloadPeppolFiles({ fetch: () => Promise.reject(new TypeError('fetch failed')), folder: folder(), pause: 0 })).rejects.toThrow(
      `Couldn't download ${prefix}rules/examples/Allowance-example.xml`,
    );
    let calls = 0;
    const missing: typeof fetch = () => {
      calls += 1;
      return Promise.resolve(new Response('gone', { status: 404 }));
    };
    await expect(downloadPeppolFiles({ fetch: missing, folder: folder(), pause: 0 })).rejects.toThrow(/gave HTTP 404/);
    expect(calls).toBe(1);
  });

  it('refuses a file whose content differs from the pin, and keeps nothing of it', async () => {
    const target = folder();
    await expect(downloadPeppolFiles({ fetch: () => Promise.resolve(new Response('not the file')), folder: target })).rejects.toThrow(/not the pinned/);
    expect(existsSync(new URL('rules/examples/', target))).toBe(false);
  });

  it('names only the files it downloads', () => {
    expect(() => peppolFile('rules/sch/PEPPOL-EN16931-CII.sch')).toThrow(/isn't one of the Peppol files/);
  });
});

describe('docs/sources/peppol-bis-3', () => {
  // Only CEN's Schematron (EUPL 1.2) of the release is carried; OpenPeppol states no licence for the rest.
  it("carries nothing of the Peppol release but CEN's Schematron", () => {
    const repo = new URL('..', import.meta.url);
    const tracked = execFileSync('git', ['ls-files', '-z', 'docs/sources/peppol-bis-3'], { cwd: repo, encoding: 'utf8' }).split('\0').filter((path) => path !== '');
    const folder = `docs/sources/peppol-bis-3/peppol-bis-invoice-3-${PEPPOL_RELEASE.version}/rules/sch`;
    expect(tracked.sort()).toEqual([`${folder}/CEN-EN16931-CII.sch`, `${folder}/CEN-EN16931-UBL.sch`]);
  });
});
