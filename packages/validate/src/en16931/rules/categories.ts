import { decimalAbs, decimalAdd, decimalCompare, decimalMultiply, decimalRound, decimalSubtract, type Decimal, type Invoice } from '@sloval/core';
import { rule, type Rule, type Violation } from '../engine.ts';
import type { View } from '../view.ts';
import { at } from './support.ts';

// EN 16931 rules for each VAT category: BR-S (standard rate), BR-Z (zero rated), BR-E (exempt),
// BR-AE (reverse charge), BR-IC (intra-community supply, K), BR-G (export outside the EU), BR-O (not
// subject to VAT), BR-AF (IGIC, L), BR-AG (IPSI, M) and BR-B (split payment). The families share one
// shape; each family's settings below follow its tests in the CEN Schematron for UBL, which differ in
// detail from family to family.

type InvoiceView = View<Invoice>;

const ZERO: Decimal = { units: 0n, scale: 0 };
const ONE: Decimal = { units: 1n, scale: 0 };

function normalizeSpace(text: string | undefined): string | undefined {
  return text?.trim().replace(/\s+/g, ' ');
}

function sum(values: readonly (Decimal | undefined)[]): Decimal {
  return values.reduce<Decimal>((total, value) => (value === undefined ? total : decimalAdd(total, value)), ZERO);
}

function equal(a: Decimal | undefined, b: Decimal | undefined): boolean {
  return a !== undefined && b !== undefined && decimalCompare(a, b) === 0;
}

/** a - 1 < b < a + 1, the official tests' tolerance of one currency unit. */
function within(a: Decimal, b: Decimal): boolean {
  return decimalCompare(decimalSubtract(a, ONE), b) < 0 && decimalCompare(b, decimalAdd(a, ONE)) < 0;
}

/** The tax a rate gives on a taxable amount, rounded to two decimals as the official tests do. */
function taxAt(taxable: Decimal, rate: Decimal): Decimal {
  const product = decimalMultiply(decimalAbs(taxable), rate);
  return decimalRound({ units: product.units, scale: product.scale + 2 }, 2);
}

interface Family {
  /** Rule ID prefix, e.g. "BR-S". */
  readonly prefix: string;
  /** VAT category code (UNTDID 5305). */
  readonly code: string;
  /** -01: "some" needs a VAT breakdown when the category is used; "one" needs exactly one wherever it appears. */
  readonly breakdown: 'some' | 'one';
  /** -02 to -04: which tax identifiers an invoice using the category needs, or must not have. */
  readonly identifiers: 'seller tax id' | 'seller VAT id' | 'seller and buyer for reverse charge' | 'seller and buyer VAT ids' | 'none';
  /** -05 to -07: what the rate of a line, allowance or charge must be. */
  readonly rate: 'above zero' | 'zero' | 'zero or above' | 'absent';
  /** -08: how the taxable amount must match the lines, allowances and charges. */
  readonly taxable: 'by rate, lines at that rate' | 'by rate' | 'exactly';
  /** -09: what the tax amount must be. */
  readonly tax: 'rate applied' | 'zero';
  /** -10: whether a VAT exemption reason is required or not allowed. */
  readonly exemption: 'required' | 'not allowed';
}

const FAMILIES: readonly Family[] = [
  { prefix: 'BR-S', code: 'S', breakdown: 'some', identifiers: 'seller tax id', rate: 'above zero', taxable: 'by rate, lines at that rate', tax: 'rate applied', exemption: 'not allowed' },
  { prefix: 'BR-Z', code: 'Z', breakdown: 'one', identifiers: 'seller tax id', rate: 'zero', taxable: 'exactly', tax: 'zero', exemption: 'not allowed' },
  { prefix: 'BR-E', code: 'E', breakdown: 'one', identifiers: 'seller tax id', rate: 'zero', taxable: 'exactly', tax: 'zero', exemption: 'required' },
  { prefix: 'BR-AE', code: 'AE', breakdown: 'one', identifiers: 'seller and buyer for reverse charge', rate: 'zero', taxable: 'exactly', tax: 'zero', exemption: 'required' },
  { prefix: 'BR-IC', code: 'K', breakdown: 'one', identifiers: 'seller and buyer VAT ids', rate: 'zero', taxable: 'exactly', tax: 'zero', exemption: 'required' },
  { prefix: 'BR-G', code: 'G', breakdown: 'one', identifiers: 'seller VAT id', rate: 'zero', taxable: 'exactly', tax: 'zero', exemption: 'required' },
  { prefix: 'BR-O', code: 'O', breakdown: 'one', identifiers: 'none', rate: 'absent', taxable: 'exactly', tax: 'zero', exemption: 'required' },
  { prefix: 'BR-AF', code: 'L', breakdown: 'some', identifiers: 'seller tax id', rate: 'zero or above', taxable: 'by rate', tax: 'rate applied', exemption: 'not allowed' },
  { prefix: 'BR-AG', code: 'M', breakdown: 'some', identifiers: 'seller tax id', rate: 'zero or above', taxable: 'by rate', tax: 'rate applied', exemption: 'not allowed' },
];

const category = (code: string) => (view: View<{ categoryCode?: string | undefined }>) => normalizeSpace(view.text('categoryCode')) === code;
const chargeCategory = (code: string) => (view: View<{ vatCategoryCode?: string | undefined }>) => normalizeSpace(view.text('vatCategoryCode')) === code;

function familyRules(family: Family): Rule[] {
  const { prefix, code } = family;
  const id = (number: number): string => `${prefix}-${String(number).padStart(2, '0')}`;
  const isCode = category(code);
  const chargeIsCode = chargeCategory(code);
  const lines = (invoice: InvoiceView) => invoice.items('lines').filter((line) => isCode(line.get('vat')));
  const allowances = (invoice: InvoiceView) => invoice.items('allowances').filter(chargeIsCode);
  const charges = (invoice: InvoiceView) => invoice.items('charges').filter(chargeIsCode);
  const breakdowns = (invoice: InvoiceView) => invoice.items('vatBreakdown').filter(isCode);

  /** Whether the invoice has the identifiers this category needs, or, for O, none it must not have. */
  function identified(invoice: InvoiceView): boolean {
    const seller = invoice.get('seller');
    const buyer = invoice.get('buyer');
    const representativeVat = invoice.get('taxRepresentative').has('vatId');
    switch (family.identifiers) {
      case 'seller tax id':
        return seller.has('vatId') || seller.has('taxRegistrationId') || representativeVat;
      case 'seller VAT id':
        return seller.has('vatId') || representativeVat;
      case 'seller and buyer for reverse charge':
        return (seller.has('vatId') || seller.has('taxRegistrationId') || representativeVat) && (buyer.has('vatId') || buyer.get('legalRegistrationId').has('id'));
      case 'seller and buyer VAT ids':
        return (seller.has('vatId') || representativeVat) && buyer.has('vatId');
      case 'none':
        return !seller.has('vatId') && !representativeVat && !buyer.has('vatId');
    }
  }

  function* identifierViolation(invoice: InvoiceView, used: boolean): Generator<Violation> {
    if (used && !identified(invoice)) {
      yield family.identifiers === 'none' ? { field: invoice.get('seller').field('vatId') } : { field: invoice.get('seller').field('vatId') };
    }
  }

  function rateWrong(rate: Decimal | undefined, present: boolean): boolean {
    switch (family.rate) {
      case 'above zero':
        return rate === undefined || decimalCompare(rate, ZERO) <= 0;
      case 'zero':
        return rate === undefined || decimalCompare(rate, ZERO) !== 0;
      case 'zero or above':
        return rate === undefined || decimalCompare(rate, ZERO) < 0;
      case 'absent':
        return present;
    }
  }

  const rules: Rule[] = [
    rule(id(1), function* (invoice) {
      const count = breakdowns(invoice).length;
      const used = lines(invoice).length + allowances(invoice).length + charges(invoice).length > 0;
      // "one": the category anywhere, a VAT breakdown included, needs exactly one VAT breakdown.
      const ok = family.breakdown === 'some' ? (used ? count > 0 : count === 0) : !(used || count > 0) || count === 1;
      if (!ok) yield { field: invoice.field('vatBreakdown') };
    }),
    rule(id(2), (invoice) => [...identifierViolation(invoice, lines(invoice).length > 0)]),
    rule(id(3), (invoice) => [...identifierViolation(invoice, allowances(invoice).length > 0)]),
    rule(id(4), (invoice) => [...identifierViolation(invoice, charges(invoice).length > 0)]),
    rule(id(5), (invoice) =>
      lines(invoice)
        .map((line) => line.get('vat'))
        .filter((vat) => rateWrong(vat.decimal('rate'), vat.has('rate')))
        .map((vat) => at(vat, 'rate')),
    ),
    rule(id(6), (invoice) => allowances(invoice).filter((allowance) => rateWrong(allowance.decimal('vatRate'), allowance.has('vatRate'))).map((allowance) => at(allowance, 'vatRate'))),
    rule(id(7), (invoice) => charges(invoice).filter((charge) => rateWrong(charge.decimal('vatRate'), charge.has('vatRate'))).map((charge) => at(charge, 'vatRate'))),
    rule(id(8), function* (invoice) {
      for (const breakdown of breakdowns(invoice)) {
        const taxable = breakdown.amount('taxableAmount');
        let ok: boolean;
        if (family.taxable === 'exactly') {
          const expected = decimalSubtract(
            decimalAdd(sum(lines(invoice).map((line) => line.amount('netAmount'))), sum(charges(invoice).map((charge) => charge.amount('amount')))),
            sum(allowances(invoice).map((allowance) => allowance.amount('amount'))),
          );
          ok = invoice.items('lines').length > 0 && equal(taxable, expected);
        } else {
          // Every rate the breakdown has (none, when it has no rate) must match the lines,
          // allowances and charges at that rate, within one currency unit.
          const rate = breakdown.decimal('rate');
          if (rate === undefined) continue;
          const atRate = (value: Decimal | undefined) => value !== undefined && decimalCompare(value, rate) === 0;
          const linesAtRate = lines(invoice).filter((line) => atRate(line.get('vat').decimal('rate')));
          const chargesAtRate = charges(invoice).filter((charge) => atRate(charge.decimal('vatRate')));
          const allowancesAtRate = allowances(invoice).filter((allowance) => atRate(allowance.decimal('vatRate')));
          const expected = decimalSubtract(
            decimalAdd(sum(linesAtRate.map((line) => line.amount('netAmount'))), sum(chargesAtRate.map((charge) => charge.amount('amount')))),
            sum(allowancesAtRate.map((allowance) => allowance.amount('amount'))),
          );
          const sourced =
            family.taxable === 'by rate, lines at that rate' ? linesAtRate.length + chargesAtRate.length + allowancesAtRate.length > 0 : invoice.items('lines').length > 0;
          ok = sourced && taxable !== undefined && within(taxable, expected);
        }
        if (!ok) yield at(breakdown, 'taxableAmount');
      }
    }),
    rule(id(9), function* (invoice) {
      for (const breakdown of breakdowns(invoice)) {
        const tax = breakdown.amount('taxAmount');
        let ok: boolean;
        if (family.tax === 'zero') {
          ok = equal(tax, ZERO);
        } else {
          const taxable = breakdown.amount('taxableAmount');
          const rate = breakdown.decimal('rate');
          ok = tax !== undefined && taxable !== undefined && rate !== undefined && within(decimalAbs(tax), taxAt(taxable, rate));
        }
        if (!ok) yield at(breakdown, 'taxAmount');
      }
    }),
    rule(id(10), (invoice) =>
      breakdowns(invoice)
        .filter((breakdown) => {
          const hasReason = breakdown.has('exemptionReason') || breakdown.has('exemptionReasonCode');
          return family.exemption === 'required' ? !hasReason : hasReason;
        })
        .map((breakdown) => at(breakdown, family.exemption === 'required' ? 'exemptionReasonCode' : 'exemptionReason')),
    ),
  ];
  return rules;
}

const notO = (code: string | undefined): boolean => normalizeSpace(code) !== 'O';
const hasNotSubjectToVat = (invoice: InvoiceView): boolean => invoice.items('vatBreakdown').some(category('O'));

/** Rules only some families have. */
const EXTRA_RULES: readonly Rule[] = [
  // An invoice with a "not subject to VAT" breakdown has no other VAT category anywhere.
  rule('BR-O-11', function* (invoice) {
    if (hasNotSubjectToVat(invoice) && invoice.items('vatBreakdown').some((breakdown) => notO(breakdown.text('categoryCode')))) {
      yield { field: invoice.field('vatBreakdown') };
    }
  }),
  rule('BR-O-12', function* (invoice) {
    if (hasNotSubjectToVat(invoice) && invoice.items('lines').some((line) => line.get('vat').has('categoryCode') && notO(line.get('vat').text('categoryCode')))) {
      yield { field: invoice.field('lines') };
    }
  }),
  rule('BR-O-13', function* (invoice) {
    if (hasNotSubjectToVat(invoice) && invoice.items('allowances').some((allowance) => allowance.has('vatCategoryCode') && notO(allowance.text('vatCategoryCode')))) {
      yield { field: invoice.field('allowances') };
    }
  }),
  rule('BR-O-14', function* (invoice) {
    if (hasNotSubjectToVat(invoice) && invoice.items('charges').some((charge) => charge.has('vatCategoryCode') && notO(charge.text('vatCategoryCode')))) {
      yield { field: invoice.field('charges') };
    }
  }),
  // An intra-community supply needs a delivery date or an invoicing period. In UBL, any content of
  // cac:InvoicePeriod counts, the VAT point date code (BT-8) included.
  rule('BR-IC-11', function* (invoice) {
    if (!invoice.items('vatBreakdown').some(category('K'))) return;
    const date = invoice.get('delivery').text('actualDeliveryDate');
    const period = invoice.get('invoicingPeriod');
    const dated = (date !== undefined && date.length > 1) || period.has('startDate') || period.has('endDate') || invoice.has('vatPointDateCode');
    if (!dated) yield { field: invoice.get('delivery').field('actualDeliveryDate') };
  }),
  rule('BR-IC-12', function* (invoice) {
    if (!invoice.items('vatBreakdown').some(category('K'))) return;
    const address = invoice.get('delivery').get('address');
    const country = address.text('countryCode');
    if (country === undefined || country.length <= 1) yield { field: address.field('countryCode') };
  }),
  // Split payment (B) is Italian: every country code in the invoice must be IT.
  rule('BR-B-01', function* (invoice) {
    if (!usesSplitPayment(invoice)) return;
    const countries = [
      invoice.get('seller').get('address').text('countryCode'),
      invoice.get('buyer').get('address').text('countryCode'),
      invoice.get('taxRepresentative').get('address').text('countryCode'),
      invoice.get('delivery').get('address').text('countryCode'),
      ...invoice.items('lines').map((line) => line.get('item').text('originCountry')),
    ].filter((country) => country !== undefined);
    if (countries.some((country) => country !== 'IT')) yield { field: invoice.field('vatBreakdown') };
  }),
  // Split payment and standard rate are never in the same invoice.
  rule('BR-B-02', function* (invoice) {
    if (usesSplitPayment(invoice) && usesCategory(invoice, 'S')) yield { field: invoice.field('vatBreakdown') };
  }),
];

/** Whether a VAT category appears in a breakdown, a document level allowance or charge, or a line, as written. */
function usesCategory(invoice: InvoiceView, code: string): boolean {
  return (
    invoice.items('vatBreakdown').some((breakdown) => breakdown.text('categoryCode') === code) ||
    [...invoice.items('allowances'), ...invoice.items('charges')].some((item) => item.text('vatCategoryCode') === code) ||
    invoice.items('lines').some((line) => line.get('vat').text('categoryCode') === code)
  );
}

function usesSplitPayment(invoice: InvoiceView): boolean {
  return usesCategory(invoice, 'B');
}

export const CATEGORY_RULES: readonly Rule[] = [...FAMILIES.flatMap(familyRules), ...EXTRA_RULES];
