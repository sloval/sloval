import { describe, expect, it } from 'vitest';
import { normalizeDecimal } from './lenient.ts';

describe('normalizeDecimal', () => {
  it.each([
    ['00', '0'],
    ['025', '25'],
    ['+5', '5'],
    ['.5', '0.5'],
    ['5.', '5'],
    ['-007.50', '-7.50'],
    [' 22.00 ', '22.00'],
    ['0.000001', '0.000001'],
    ['-0', '-0'],
  ])('writes %j as %j', (text, expected) => {
    expect(normalizeDecimal(text)).toBe(expected);
  });

  it.each(['', '.', '+', '1,5', '1e3', 'abc'])('leaves %j, which is not a decimal, for the model check', (text) => {
    expect(normalizeDecimal(text)).toBe(text.trim());
  });
});
