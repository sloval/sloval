import { describe, expect, it } from 'vitest';
import { formatAmount, formatDate, formatMoney, formatNumber, formatPercent, formatPrice } from './format.ts';

// Amounts with their currency, percentages and dates keep together with non-breaking spaces.
const nb = (text: string) => text.replaceAll(' ', String.fromCharCode(0xa0));

describe('formatting', () => {
  it('writes amounts in cents with Slovene and English separators', () => {
    expect([0, 5, 50, 12345, -123456, 100_000_000].map((cents) => formatAmount(cents, 'sl'))).toEqual(['0,00', '0,05', '0,50', '123,45', '-1.234,56', '1.000.000,00']);
    expect(formatAmount(-123456, 'en')).toBe('-1,234.56');
    expect(formatMoney(23150, 'EUR', 'sl')).toBe(nb('231,50 EUR'));
  });

  it('writes decimal strings as precise as given, prices with at least two decimals', () => {
    expect(formatNumber('1234.5', 'sl')).toBe('1.234,5');
    expect(formatNumber('0.125', 'en')).toBe('0.125');
    expect(formatNumber('-.5', 'sl')).toBe('-0,5');
    expect(formatNumber('1234567', 'en')).toBe('1,234,567');
    expect(formatPrice('25', 'sl')).toBe('25,00');
    expect(formatPrice('1234.567', 'sl')).toBe('1.234,567');
    expect(formatNumber('not a number', 'sl')).toBe('not a number');
  });

  it('writes percentages and dates in each language', () => {
    expect(formatPercent('9.5', 'sl')).toBe(nb('9,5 %'));
    expect(formatPercent('22', 'en')).toBe('22%');
    expect(formatDate('2022-02-07', 'sl')).toBe(nb('7. 2. 2022'));
    expect(formatDate('2022-12-31', 'en')).toBe(nb('31 Dec 2022'));
    expect(formatDate('07.02.2022', 'sl')).toBe('07.02.2022');
  });
});
