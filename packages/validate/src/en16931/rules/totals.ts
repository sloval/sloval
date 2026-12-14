import {
  decimalAbs,
  decimalAdd,
  decimalCompare,
  decimalMultiply,
  decimalRound,
  decimalSubtract,
  type Decimal,
} from '@sloval/core';
import { OFFICIAL_CODE_LISTS } from '@sloval/en16931-data';
import { rule, type Rule } from '../engine.ts';
import type { View } from '../view.ts';
import { at, reasonMissing } from './support.ts';

// EN 16931 rules BR-CO-n: totals, calculations and conditions between terms. Each follows its test
// in the CEN Schematron for UBL. Amounts are read as exact decimals, as XPath reads them, so an
// amount with more than two decimals still counts in a sum, and each rule rounds where its test does.

const ZERO: Decimal = { units: 0n, scale: 0 };
const ONE: Decimal = { units: 1n, scale: 0 };

/** The sum of the amounts present, as XPath's sum() of xs:decimal values. */
function sum(values: readonly (Decimal | undefined)[]): Decimal {
  return values.reduce<Decimal>((total, value) => (value === undefined ? total : decimalAdd(total, value)), ZERO);
}

/** XPath's "round(x * 10 * 10) div 100". */
function round2(value: Decimal): Decimal {
  return decimalRound(value, 2);
}

function equal(a: Decimal | undefined, b: Decimal | undefined): boolean {
  return a !== undefined && b !== undefined && decimalCompare(a, b) === 0;
}

/** XPath's round() of an amount to whole units is 0. */
function roundsToZero(value: Decimal): boolean {
  return decimalRound(value, 0).units === 0n;
}

/**
 * BR-CO-17's check of one VAT breakdown: the tax amount is within one currency unit of the taxable
 * amount times the rate, rounded to two decimals; with a rate that rounds to 0, or no rate, the
 * tax amount must round to 0.
 */
function taxMatchesRate(taxable: Decimal | undefined, tax: Decimal | undefined, rate: Decimal | undefined): boolean {
  if (tax === undefined) return false;
  if (rate === undefined || decimalRound(rate, 0).units === 0n) return roundsToZero(tax);
  if (taxable === undefined) return false;
  const product = decimalMultiply(decimalAbs(taxable), rate);
  const expected = round2({ units: product.units, scale: product.scale + 2 });
  const actual = decimalAbs(tax);
  return decimalCompare(decimalSubtract(actual, ONE), expected) < 0 && decimalCompare(expected, decimalAdd(actual, ONE)) < 0;
}

/** Whether an amount is in the invoice currency: a reader appends another currency to its text. */
function inInvoiceCurrency<T>(view: View<T>, key: keyof T & string): boolean {
  return view.amount(key) !== undefined && view.shown(key)?.trim().includes(' ') !== true;
}

const COUNTRY_PREFIXES = ` ${(OFFICIAL_CODE_LISTS['BR-CO-09']?.[0] ?? []).join(' ')} `;

export const TOTALS_RULES: readonly Rule[] = [
  rule('BR-CO-03', function* (invoice) {
    if (invoice.has('vatPointDate') && invoice.has('vatPointDateCode')) yield at(invoice, 'vatPointDateCode');
  }),
  rule('BR-CO-04', function* (invoice) {
    for (const line of invoice.items('lines')) {
      const vat = line.get('vat');
      if (!vat.has('categoryCode')) yield { field: vat.field('categoryCode') };
    }
  }),
  // The prefix is the identifier's first two characters, which must occur in the list of ISO 3166-1
  // codes and EL, as the official test checks it: as text within the space-separated list.
  rule('BR-CO-09', function* (invoice) {
    for (const party of [invoice.get('seller'), invoice.get('buyer'), invoice.get('taxRepresentative')]) {
      const vatId = party.text('vatId');
      if (vatId !== undefined && !COUNTRY_PREFIXES.includes(vatId.slice(0, 2))) yield at(party, 'vatId');
    }
  }),
  rule('BR-CO-10', function* (invoice) {
    const totals = invoice.get('totals');
    if (!equal(totals.amount('lineNetTotal'), round2(sum(invoice.items('lines').map((line) => line.amount('netAmount')))))) {
      yield at(totals, 'lineNetTotal');
    }
  }),
  rule('BR-CO-11', function* (invoice) {
    const totals = invoice.get('totals');
    const allowances = invoice.items('allowances');
    const expected = round2(sum(allowances.map((allowance) => allowance.amount('amount'))));
    const ok = totals.has('allowanceTotal') ? equal(totals.amount('allowanceTotal'), expected) : allowances.length === 0;
    if (!ok) yield at(totals, 'allowanceTotal');
  }),
  rule('BR-CO-12', function* (invoice) {
    const totals = invoice.get('totals');
    const charges = invoice.items('charges');
    const expected = round2(sum(charges.map((charge) => charge.amount('amount'))));
    const ok = totals.has('chargeTotal') ? equal(totals.amount('chargeTotal'), expected) : charges.length === 0;
    if (!ok) yield at(totals, 'chargeTotal');
  }),
  // As the official test: rounded when there are allowances or charges, compared directly when not.
  rule('BR-CO-13', function* (invoice) {
    const totals = invoice.get('totals');
    const total = totals.amount('totalWithoutVat');
    const lines = totals.amount('lineNetTotal');
    const charges = totals.has('chargeTotal') ? totals.amount('chargeTotal') : undefined;
    const allowances = totals.has('allowanceTotal') ? totals.amount('allowanceTotal') : undefined;
    let ok: boolean;
    if (!totals.has('chargeTotal') && !totals.has('allowanceTotal')) ok = equal(total, lines);
    else if (lines === undefined || (totals.has('chargeTotal') && charges === undefined) || (totals.has('allowanceTotal') && allowances === undefined)) ok = false;
    else ok = equal(total, round2(decimalSubtract(decimalAdd(lines, charges ?? ZERO), allowances ?? ZERO)));
    if (!ok) yield at(totals, 'totalWithoutVat');
  }),
  // BT-110 is the tax total with VAT breakdowns; a document without a VAT total has nothing to check.
  rule('BR-CO-14', function* (invoice) {
    const totals = invoice.get('totals');
    const breakdowns = invoice.items('vatBreakdown');
    if (!totals.has('vatTotal') || breakdowns.length === 0) return;
    if (!equal(totals.amount('vatTotal'), round2(sum(breakdowns.map((breakdown) => breakdown.amount('taxAmount')))))) yield at(totals, 'vatTotal');
  }),
  // In UBL, the invoice currency must have exactly one tax total (BT-110, or BT-111 too when the
  // accounting currency is the invoice currency), and BT-112 = BT-109 + BT-110.
  rule('BR-CO-15', function* (invoice) {
    const currency = invoice.text('currencyCode');
    if (currency === undefined) return;
    const totals = invoice.get('totals');
    const vatTotal = inInvoiceCurrency(totals, 'vatTotal') ? totals.amount('vatTotal') : undefined;
    const accountingInSameCurrency =
      invoice.text('vatAccountingCurrencyCode')?.trim() === currency.trim() && inInvoiceCurrency(totals, 'vatTotalInAccountingCurrency');
    const count = (vatTotal === undefined ? 0 : 1) + (accountingInSameCurrency ? 1 : 0);
    const withoutVat = totals.amount('totalWithoutVat');
    const ok = count === 1 && vatTotal !== undefined && withoutVat !== undefined && equal(totals.amount('totalWithVat'), round2(decimalAdd(withoutVat, vatTotal)));
    if (!ok) yield at(totals, 'totalWithVat');
  }),
  // As the official test, case by case: with a paid amount the difference is rounded, and with a
  // rounding amount so is the amount due less it.
  rule('BR-CO-16', function* (invoice) {
    const totals = invoice.get('totals');
    const due = totals.amount('amountDue');
    const withVat = totals.amount('totalWithVat');
    const paid = totals.has('paidAmount') ? totals.amount('paidAmount') : undefined;
    const rounding = totals.has('roundingAmount') ? totals.amount('roundingAmount') : undefined;
    let ok = false;
    if (due !== undefined && withVat !== undefined) {
      const payable = rounding === undefined ? (totals.has('roundingAmount') ? undefined : due) : round2(decimalSubtract(due, rounding));
      const owed = paid === undefined ? (totals.has('paidAmount') ? undefined : withVat) : round2(decimalSubtract(withVat, paid));
      ok = equal(payable, owed);
    }
    if (!ok) yield at(totals, 'amountDue');
  }),
  rule('BR-CO-17', function* (invoice) {
    for (const breakdown of invoice.items('vatBreakdown')) {
      if (!taxMatchesRate(breakdown.amount('taxableAmount'), breakdown.amount('taxAmount'), breakdown.decimal('rate'))) yield at(breakdown, 'taxAmount');
    }
  }),
  rule('BR-CO-18', function* (invoice) {
    if (invoice.items('vatBreakdown').length === 0) yield { field: invoice.field('vatBreakdown') };
  }),
  // In UBL the invoicing period also carries the VAT point date code (BT-8), which alone is enough.
  rule('BR-CO-19', function* (invoice) {
    const period = invoice.get('invoicingPeriod');
    if (period.exists() && !period.has('startDate') && !period.has('endDate') && !invoice.has('vatPointDateCode')) {
      yield { field: invoice.field('invoicingPeriod') };
    }
  }),
  rule('BR-CO-20', function* (invoice) {
    for (const line of invoice.items('lines')) {
      const period = line.get('period');
      if (period.exists() && !period.has('startDate') && !period.has('endDate')) yield { field: line.field('period') };
    }
  }),
  rule('BR-CO-21', (invoice) => invoice.items('allowances').flatMap(reasonMissing)),
  rule('BR-CO-22', (invoice) => invoice.items('charges').flatMap(reasonMissing)),
  rule('BR-CO-23', (invoice) => invoice.items('lines').flatMap((line) => line.items('allowances').flatMap(reasonMissing))),
  rule('BR-CO-24', (invoice) => invoice.items('lines').flatMap((line) => line.items('charges').flatMap(reasonMissing))),
  // The SEPA creditor identifier is not a seller identifier here; the model keeps it apart.
  rule('BR-CO-26', function* (invoice) {
    const seller = invoice.get('seller');
    const identified = seller.has('vatId') || seller.items('identifiers').some((id) => id.has('id')) || seller.get('legalRegistrationId').has('id');
    if (!identified) yield { field: invoice.field('seller') };
  }),
];

/** Rules whose official test always passes (true()), so there is nothing to check. */
export const UNCHECKED_TOTALS_RULES: Readonly<Record<string, string>> = {
  'BR-CO-05': 'The official Schematron does not check it: its test is true().',
  'BR-CO-06': 'The official Schematron does not check it: its test is true().',
  'BR-CO-07': 'The official Schematron does not check it: its test is true().',
  'BR-CO-08': 'The official Schematron does not check it: its test is true().',
};
