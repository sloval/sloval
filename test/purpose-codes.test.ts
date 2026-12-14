import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { PURPOSE_CODES } from '../packages/core/src/upn/purpose-codes.generated.ts';
import { PURPOSE_CODE_LIST, purposeCodesModule, sha256 } from '../scripts/purpose-codes-lib.ts';

// ZBS's list isn't in the repository (docs/SOURCES.md), so this holds core's copy of its codes to the pin.
it("carries the codes of ZBS's list of purpose codes unchanged", () => {
  const codes = [...PURPOSE_CODES];
  expect(sha256(codes.join(' '))).toBe(PURPOSE_CODE_LIST.codesSha256);
  expect(readFileSync(new URL('../packages/core/src/upn/purpose-codes.generated.ts', import.meta.url), 'utf8')).toBe(purposeCodesModule(codes));
  for (const file of ['packages/core/src/upn/check.ts', 'packages/core/NOTICE', 'NOTICE']) {
    expect(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'), file).toContain(`(${PURPOSE_CODE_LIST.date})`);
  }
});
