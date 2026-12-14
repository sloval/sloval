import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));
// The probe files don't exist on disk, so the type-aware project service can't load them.
// The purity rules are syntactic, so linting without type information is enough.
const eslint = new ESLint({ cwd: root, overrideConfig: tseslint.configs.disableTypeChecked });
const PURITY_RULES = new Set(['no-restricted-imports', 'no-restricted-globals', 'no-restricted-syntax']);

const CORE_FILE = 'packages/core/src/probe.ts';

async function purityViolations(code: string, file: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: `${root}${file}` });
  if (!result) throw new Error('ESLint returned no result');
  const fatal = result.messages.filter((m) => m.fatal);
  if (fatal.length > 0) throw new Error(fatal.map((m) => m.message).join('\n'));
  return result.messages.flatMap((m) => (m.ruleId !== null && PURITY_RULES.has(m.ruleId) ? [m.ruleId] : []));
}

describe('pure-core lint rules', { timeout: 30_000 }, () => {
  it.each([
    ['a node: import', "import { readFileSync } from 'node:fs';\nexport const read = readFileSync;"],
    ['a bare built-in import', "import { request } from 'https';\nexport const send = request;"],
    ['a dynamic import', "export const load = () => import('./other.js');"],
    ['fetch', 'export const get = (url: string) => fetch(url);'],
    ['process.env', 'export const env = () => process.env;'],
    ['Date.now()', 'export const now = () => Date.now();'],
    ['new Date()', 'export const now = () => new Date();'],
  ])('rejects %s in core', async (_, code) => {
    expect(await purityViolations(code, CORE_FILE)).not.toEqual([]);
  });

  it('applies to the lookup calendar too', async () => {
    expect(await purityViolations('export const now = () => new Date();', 'packages/lookup/src/calendar/probe.ts')).not.toEqual([]);
  });

  it('applies to the EN 16931 data too', async () => {
    expect(await purityViolations("import { readFileSync } from 'node:fs';", 'packages/en16931-data/src/probe.ts')).not.toEqual([]);
  });

  it('allows dates passed in as arguments', async () => {
    expect(await purityViolations('export const parse = (iso: string) => new Date(iso);', CORE_FILE)).toEqual([]);
  });

  it('does not apply to core tests or other packages', async () => {
    const code = "import { readFileSync } from 'node:fs';\nexport const read = readFileSync;";
    expect(await purityViolations(code, 'packages/core/src/probe.test.ts')).toEqual([]);
    expect(await purityViolations(code, 'packages/lookup/src/probe.ts')).toEqual([]);
  });
});
