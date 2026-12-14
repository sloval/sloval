import { rule, type Rule } from '../engine.ts';
import type { View } from '../view.ts';
import { at } from './support.ts';

// EN 16931 rules BR-DEC-n: an amount has at most two decimals, counted as written. A reader keeps an
// amount with more as text (it can't be cents), so the rules look at that text. An amount in another
// currency is kept as its text and currency; only the amount itself counts.

/** Whether an amount field holds text written with more than two decimals. */
function tooManyDecimals<T>(view: View<T>, key: keyof T & string): boolean {
  const value = view.shown(key);
  if (value === undefined || view.cents(key) !== undefined) return false;
  const [written = ''] = value.trim().split(' ');
  const point = written.indexOf('.');
  return point !== -1 && written.length - point - 1 > 2;
}

function check<T>(id: string, views: (invoice: Parameters<Rule['check']>[0]) => readonly View<T>[], key: keyof T & string): Rule {
  return rule(id, function* (invoice) {
    for (const view of views(invoice)) {
      if (tooManyDecimals(view, key)) yield at(view, key);
    }
  });
}

const totals = (invoice: Parameters<Rule['check']>[0]) => [invoice.get('totals')];
const lines = (invoice: Parameters<Rule['check']>[0]) => invoice.items('lines');

export const DECIMAL_RULES: readonly Rule[] = [
  check('BR-DEC-01', (invoice) => invoice.items('allowances'), 'amount'),
  check('BR-DEC-02', (invoice) => invoice.items('allowances'), 'baseAmount'),
  check('BR-DEC-05', (invoice) => invoice.items('charges'), 'amount'),
  check('BR-DEC-06', (invoice) => invoice.items('charges'), 'baseAmount'),
  check('BR-DEC-09', totals, 'lineNetTotal'),
  check('BR-DEC-10', totals, 'allowanceTotal'),
  check('BR-DEC-11', totals, 'chargeTotal'),
  check('BR-DEC-12', totals, 'totalWithoutVat'),
  check('BR-DEC-14', totals, 'totalWithVat'),
  check('BR-DEC-16', totals, 'paidAmount'),
  check('BR-DEC-17', totals, 'roundingAmount'),
  check('BR-DEC-18', totals, 'amountDue'),
  check('BR-DEC-19', (invoice) => invoice.items('vatBreakdown'), 'taxableAmount'),
  check('BR-DEC-20', (invoice) => invoice.items('vatBreakdown'), 'taxAmount'),
  check('BR-DEC-23', lines, 'netAmount'),
  check('BR-DEC-24', (invoice) => lines(invoice).flatMap((line) => line.items('allowances')), 'amount'),
  check('BR-DEC-25', (invoice) => lines(invoice).flatMap((line) => line.items('allowances')), 'baseAmount'),
  check('BR-DEC-27', (invoice) => lines(invoice).flatMap((line) => line.items('charges')), 'amount'),
  check('BR-DEC-28', (invoice) => lines(invoice).flatMap((line) => line.items('charges')), 'baseAmount'),
];

/**
 * The official tests for the VAT totals never match: inside the predicate
 * [@currencyID = cbc:DocumentCurrencyCode], cbc:DocumentCurrencyCode is looked for under the
 * TaxAmount itself, where it never is. In UBL, UBL-DT-01 checks every amount instead, and the
 * readers report an amount with more than two decimals as an error.
 */
export const UNCHECKED_DECIMAL_RULES: Readonly<Record<string, string>> = {
  'BR-DEC-13': 'The official test never matches (it looks for the currency code under the TaxAmount); the readers report an amount with more than two decimals.',
  'BR-DEC-15': 'The official test never matches (it looks for the currency code under the TaxAmount); the readers report an amount with more than two decimals.',
};
