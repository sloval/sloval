import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodeBase64 } from '../packages/core/src/render/base64.ts';
import * as fonts from '../packages/core/src/render/fonts.generated.ts';
import { FONT_FILES, LICENCE } from '../scripts/fonts-lib.ts';

// The PDF renderer must embed exactly the pinned Noto Sans fonts, with their licence beside them, so
// the generated module can't drift from the release `pnpm fonts` checks.
const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');

describe('the embedded fonts', () => {
  it.each(FONT_FILES)('$constant is the pinned $entry', ({ constant, sha256: pinned }) => {
    expect(sha256(decodeBase64(fonts[constant]))).toBe(pinned);
  });

  it('travel with their licence, the SIL Open Font License', () => {
    const licence = readFileSync(new URL('../packages/core/fonts/OFL.txt', import.meta.url));
    expect(sha256(licence)).toBe(LICENCE.sha256);
    expect(licence.toString('utf8')).toContain('SIL Open Font License, Version 1.1');
  });
});
