import { decimalSubtract, formatDecimal, parseDecimal } from './decimal.ts';

/** Integer cents as a decimal amount with two places, e.g. 233750 → "2337.50", without floating point. */
export function formatCents(cents: number): string {
  const digits = String(Math.abs(cents)).padStart(3, '0');
  return `${cents < 0 ? '-' : ''}${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

/** a − b for model decimal strings such as "12.50" and "2.5", exactly; the result keeps the longer scale. */
export function subtractDecimals(a: string, b: string): string {
  const x = parseDecimal(a);
  const y = parseDecimal(b);
  if (x === undefined || y === undefined) throw new Error('subtractDecimals takes model decimal strings.');
  return formatDecimal(decimalSubtract(x, y));
}
