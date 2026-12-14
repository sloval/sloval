import { describe, expect, it } from 'vitest';
import {
  decimalAbs,
  decimalAdd,
  decimalCompare,
  decimalFromCents,
  decimalMultiply,
  decimalRound,
  decimalSubtract,
  formatDecimal,
  parseDecimal,
} from './decimal.ts';

const d = (text: string) => {
  const value = parseDecimal(text);
  if (value === undefined) throw new Error(text);
  return value;
};

describe('decimal', () => {
  it('parses model decimals and refuses anything else', () => {
    expect(parseDecimal('-12.50')).toEqual({ units: -1250n, scale: 2 });
    expect(parseDecimal('7')).toEqual({ units: 7n, scale: 0 });
    for (const text of ['', '+1', '1.', '.5', '1e3', '1,5', ' 1']) expect(parseDecimal(text)).toBeUndefined();
  });

  it('adds, subtracts and multiplies exactly', () => {
    expect(formatDecimal(decimalAdd(d('0.1'), d('0.2')))).toBe('0.3');
    expect(formatDecimal(decimalSubtract(d('1'), d('2.5')))).toBe('-1.5');
    expect(formatDecimal(decimalMultiply(decimalFromCents(1325), d('25.0')))).toBe('331.250');
    expect(formatDecimal(decimalMultiply(d('123456789012345678.9'), d('10')))).toBe('1234567890123456789.0');
  });

  it('compares across scales', () => {
    expect(decimalCompare(d('1.50'), d('1.5'))).toBe(0);
    expect(decimalCompare(d('-1'), d('0.01'))).toBe(-1);
    expect(decimalCompare(d('2'), d('1.999'))).toBe(1);
  });

  it.each([
    ['2.5', 0, '3'],
    ['-2.5', 0, '-2'],
    ['2.449', 2, '2.45'],
    ['2.445', 2, '2.45'],
    ['-2.445', 2, '-2.44'],
    ['-2.446', 2, '-2.45'],
    ['1.2', 3, '1.200'],
    ['0.004', 2, '0.00'],
  ])('rounds %s to %d decimals as XPath does: %s', (text, scale, rounded) => {
    expect(formatDecimal(decimalRound(d(text), scale))).toBe(rounded);
  });

  it('takes absolute values', () => {
    expect(formatDecimal(decimalAbs(d('-0.05')))).toBe('0.05');
  });
});
