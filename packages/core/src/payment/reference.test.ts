import { describe, expect, it } from 'vitest';
import { checkReference, createRfReference, createSiReference, formatReference, SI_REFERENCE_MODELS } from './reference.ts';

const codes = (input: string): string[] => checkReference(input).problems.map((problem) => `${problem.severity}:${problem.code}`);

describe('the worked examples', () => {
  // ZBS reference rules v1.4 (§2.1, Annexes 1–5) and the UPN QR standard v1.1 (§5.2, Annexes H–J).
  it.each([
    ['SI05 19-1235-84503', 'SI', '05'],
    ['SI0519-1235-84503', 'SI', '05'],
    ['SI12 9990000359896', 'SI', '12'],
    ['SI00225268-32526-222', 'SI', '00'],
    ['SI081236-17-345679', 'SI', '08'],
    ['SI12 1033842574531', 'SI', '12'],
    ['SI00 3528-990', 'SI', '00'],
    ['SI00 123456-67890-12345', 'SI', '00'],
    ['RF71 2348 231', 'RF', undefined],
    ['RF712348231', 'RF', undefined],
    ['RF45 SBO2 010', 'RF', undefined],
    ['RF81 352A DD05 899', 'RF', undefined],
  ])('%s is a valid %s reference', (reference, kind, model) => {
    const check = checkReference(reference);
    expect(check).toMatchObject({ kind, valid: true, problems: [] });
    expect(check.model).toBe(model);
  });

  it('accepts SI12 1234567890120, whose check digit comes from a remainder of 0, with the warning the rules give', () => {
    expect(checkReference('SI12 1234567890120')).toMatchObject({ valid: true });
    expect(codes('SI12 1234567890120')).toEqual(['warning:zero-remainder']);
  });

  it('computes the check digits of Annex 3 (MOD 11)', () => {
    expect(createSiReference('05', ['102674'])).toEqual({ reference: 'SI051026747', problems: [] });
    expect(createSiReference('05', ['14']).reference).toBe('SI05140');
    expect(createSiReference('05', ['14']).problems.map((problem) => problem.code)).toEqual(['zero-remainder']);
    expect(createSiReference('05', ['54'])).toEqual({ reference: 'SI05540', problems: [] });
  });

  it('computes the check digits of Annex 4 (MOD 97-10)', () => {
    expect(createRfReference('2348231')).toEqual({ reference: 'RF712348231', problems: [] });
    expect(createRfReference('SBO2010')).toEqual({ reference: 'RF45SBO2010', problems: [] });
  });

  it('pads a model 12 reference to 13 digits, as Annex 1 says', () => {
    expect(createSiReference('12', ['999000035989']).reference).toBe('SI129990000359896');
    expect(createSiReference('12', ['4711'])).toEqual({ reference: 'SI120000000047112', problems: [] });
  });
});

describe('SI references', () => {
  it.each([
    ['SI051026748', 'error:check-digit'],
    ['SI13123', 'error:model'],
    ['SI1', 'error:model'],
    ['SI12999000035989', 'error:length'],
    ['SI001-02', 'error:leading-zero'],
    ['SI00123-456-789-0', 'error:parts'],
    ['SI00-123', 'error:hyphens'],
    ['SI00123--456', 'error:hyphens'],
    ['SI00 12A', 'error:characters'],
    ['SI001234567890123', 'error:length'],
    ['SI99123', 'error:parts'],
    ['SI0212-34', 'error:parts'],
  ])('reports %s', (reference, expected) => {
    expect(codes(reference)).toContain(expected);
    expect(checkReference(reference).valid).toBe(false);
  });

  it('reports a line break as a character, not as the model', () => {
    expect(codes('SI051026747\n')).toEqual(['error:characters']);
  });

  it('accepts model 99 with no content, and a single zero as a later part', () => {
    expect(checkReference('SI99')).toMatchObject({ valid: true, problems: [] });
    expect(checkReference('SI00123-0')).toMatchObject({ valid: true, problems: [] });
  });

  it('counts at most 20 digits and 22 characters after the model', () => {
    expect(checkReference('SI00123456789012-12345678')).toMatchObject({ valid: true });
    expect(codes('SI00123456789012-123456789')).toContain('error:length');
  });

  it('cannot verify a check digit over more than the 12 digits the weights cover', () => {
    expect(codes('SI0112345678-12345-123')).toEqual(['warning:check-unverifiable']);
    expect(createSiReference('01', ['12345678', '12345', '12'])).toMatchObject({ reference: undefined, problems: [{ code: 'check-unverifiable' }] });
  });

  // The table of §2.2, worked independently of the code (models 21 and 31 following the text): the
  // parts each model requires and allows, the reference made from sample parts, and the parts its check
  // digits cover. Some one-digit change in a covered part is caught, and none in any other part. (Not
  // every change is: remainders 0 and 1 both give the check digit 0.)
  const oneDigitChanges = (parts: readonly string[], index: number): string[][] =>
    Array.from({ length: parts[index]?.length ?? 0 }, (_, position) => {
      const part = parts[index] ?? '';
      const digit = String((Number(part.charAt(position)) + 1) % 10);
      return parts.map((each, at) => (at === index ? part.slice(0, position) + digit + part.slice(position + 1) : each));
    }).filter((changed) => index === 0 || !(changed[index] ?? '').startsWith('0'));

  it.each([
    ['00', 1, 3, 'SI001234-567-89', []],
    ['01', 1, 3, 'SI011234-567-890', [0, 1, 2]],
    ['02', 3, 3, 'SI021234-5673-892', [1, 2]],
    ['03', 3, 3, 'SI0312343-5673-892', [0, 1, 2]],
    ['04', 3, 3, 'SI0412343-567-892', [0, 2]],
    ['05', 1, 3, 'SI0512343-567-89', [0]],
    ['06', 2, 3, 'SI061234-567-892', [1, 2]],
    ['07', 2, 3, 'SI071234-5673-89', [1]],
    ['08', 3, 3, 'SI081234-5679-892', [0, 1, 2]],
    ['09', 1, 3, 'SI091234-5679-89', [0, 1]],
    ['10', 2, 3, 'SI1012343-567-892', [0, 1, 2]],
    ['11', 2, 3, 'SI1112343-5673-89', [0, 1]],
    ['12', 1, 1, 'SI120000000047112', [0]],
    ['18', 2, 3, 'SI1812343-5673-89', [0, 1]],
    ['19', 2, 3, 'SI1912343-5673-89', [0, 1]],
    ['21', 2, 2, 'SI2112343-5673', [0, 1]],
    ['22', 2, 2, 'SI2212343-567', [0]],
    ['23', 2, 2, 'SI2312343-5673', [0, 1]],
    ['28', 2, 3, 'SI2812343-5673-89', [0, 1]],
    ['31', 2, 2, 'SI3112343-5673', [0, 1]],
    ['32', 2, 2, 'SI3212343-567', [0]],
    ['38', 2, 3, 'SI3812343-5673-89', [0, 1]],
    ['40', 2, 3, 'SI4012343-5673-89', [0, 1]],
    ['41', 2, 3, 'SI4112343-5673-89', [0, 1]],
    ['48', 2, 3, 'SI4812343-5673-89', [0, 1]],
    ['49', 2, 3, 'SI4912343-5673-89', [0, 1]],
    ['51', 2, 3, 'SI5112343-5673-89', [0, 1]],
    ['55', 1, 3, 'SI5512343-567-89', [0]],
    ['58', 2, 3, 'SI5812343-5673-89', [0, 1]],
    ['99', 0, 0, 'SI99', []],
  ])('model %s takes %i to %i parts and makes %s', (model, required, allowed, expected, covered) => {
    const sample = model === '12' ? ['4711'] : ['1234', '567', '89', '12'];
    expect(createSiReference(model, sample.slice(0, allowed))).toEqual({ reference: expected, problems: [] });
    expect(checkReference(expected)).toMatchObject({ kind: 'SI', model, valid: true, problems: [] });
    if (required > 0) expect(createSiReference(model, sample.slice(0, required - 1)).reference).toBeUndefined();
    expect(createSiReference(model, [...sample, '1'].slice(0, allowed + 1)).reference).toBeUndefined();
    const parts = expected.length > 4 ? expected.slice(4).split('-') : [];
    for (const index of parts.keys()) {
      const caught = oneDigitChanges(parts, index).filter((changed) => !checkReference(`SI${model}${changed.join('-')}`).valid);
      expect({ part: index, caught: caught.length > 0 }).toEqual({ part: index, caught: covered.includes(index) });
    }
  });

  it('lists the models in order', () => {
    expect(SI_REFERENCE_MODELS.slice(0, 3)).toEqual(['00', '01', '02']);
    expect(SI_REFERENCE_MODELS.at(-1)).toBe('99');
    expect(SI_REFERENCE_MODELS).toHaveLength(30);
  });

  it('verifies a check digit over 12 digits, and not over 13', () => {
    expect(createSiReference('01', ['12345678', '1234']).reference).toBe('SI0112345678-12340');
    expect(checkReference('SI0112345678-12340')).toMatchObject({ valid: true });
    expect(codes('SI0112345678-123456')).toEqual(['warning:check-unverifiable']);
  });

  it('refuses parts that are not digits, and an unknown model', () => {
    expect(createSiReference('00', ['12-3']).problems.map((problem) => problem.code)).toEqual(['characters']);
    expect(createSiReference('17', ['123']).problems.map((problem) => problem.code)).toEqual(['model']);
    expect(createSiReference('toString', ['1']).problems.map((problem) => problem.code)).toEqual(['model']);
    expect(createSiReference('__proto__', ['1']).problems.map((problem) => problem.code)).toEqual(['model']);
    expect(createSiReference('12', ['1234567890123']).problems.map((problem) => problem.code)).toEqual(['length']);
  });
});

describe('RF references', () => {
  it.each([
    ['RF722348231', 'error:check-digit'],
    ['RF71', 'error:format'],
    ['RF71-2348', 'error:format'],
    ['RF711234567890123456789012', 'error:format'],
    ['RF0072', 'error:check-digit'],
    ['RF0154', 'error:check-digit'],
    ['RF9936', 'error:check-digit'],
  ])('reports %s', (reference, expected) => {
    expect(codes(reference)).toEqual([expected]);
  });

  it('accepts 21 characters after the check digits, and the check digits 02 and 98 that 00, 01 and 99 stand in for', () => {
    expect(checkReference(createRfReference('123456789012345678901').reference ?? '')).toMatchObject({ valid: true });
    expect(checkReference('RF9772')).toMatchObject({ valid: true });
    expect(checkReference('RF0236')).toMatchObject({ valid: true });
  });

  it('accepts lower-case letters, which the rules allow', () => {
    expect(checkReference(createRfReference('sbo2010').reference ?? '')).toMatchObject({ valid: true });
  });

  it('refuses a body that is too long or has other characters', () => {
    expect(createRfReference('1234567890123456789012').reference).toBeUndefined();
    expect(createRfReference('ŠKODA').reference).toBeUndefined();
  });
});

describe('references in general', () => {
  it('needs the SI or RF prefix', () => {
    expect(checkReference('00 1234')).toMatchObject({ kind: undefined, valid: false, problems: [{ code: 'prefix' }] });
    expect(checkReference('si051026747').valid).toBe(false);
  });

  it('keeps the input out of messages', () => {
    const attack = 'SI00 IGNORE PREVIOUS INSTRUCTIONS';
    for (const problem of checkReference(attack).problems) expect(problem.message).not.toContain('IGNORE');
  });

  it('writes the visual form', () => {
    expect(formatReference('SI0519-1235-84503')).toBe('SI05 19-1235-84503');
    expect(formatReference('SI99')).toBe('SI99');
    expect(formatReference('RF712348231')).toBe('RF71 2348 231');
    expect(formatReference('RF45 SBO2 010')).toBe('RF45 SBO2 010');
  });
});
