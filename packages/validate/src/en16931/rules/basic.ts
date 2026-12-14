import { decimalCompare, parseDecimal } from '@sloval/core';
import { rule, type Rule } from '../engine.ts';
import type { View } from '../view.ts';
import { missing, reasonMissing } from './support.ts';

// EN 16931 rules BR-01 to BR-65: required terms and simple conditions. Each follows its test in the
// CEN Schematron for UBL (docs/sources/peppol-bis-3/…/rules/sch/CEN-EN16931-UBL.sch), read over the
// model: an element that exists in UBL is a field that is present in the model.

const ZERO = parseDecimal('0');

/** A decimal field that is missing or below zero; XPath's "x >= 0" is false for a missing x too. */
function negative<T>(view: View<T>, key: keyof T & string): boolean {
  const value = view.decimal(key);
  return value === undefined || ZERO === undefined || decimalCompare(value, ZERO) < 0;
}

/** For a period, whether the end date is before the start date (ISO dates compare as text). */
function endsBeforeStart(period: View<{ startDate?: string | undefined; endDate?: string | undefined }>): boolean {
  const start = period.text('startDate');
  const end = period.text('endDate');
  return start !== undefined && end !== undefined && end < start;
}

export const BASIC_RULES: readonly Rule[] = [
  rule('BR-01', (invoice) => missing(invoice.get('processControl'), 'specificationIdentifier')),
  rule('BR-02', (invoice) => missing(invoice, 'number')),
  rule('BR-03', (invoice) => missing(invoice, 'issueDate')),
  rule('BR-04', (invoice) => missing(invoice, 'typeCode')),
  rule('BR-05', (invoice) => missing(invoice, 'currencyCode')),
  rule('BR-06', (invoice) => missing(invoice.get('seller'), 'name')),
  rule('BR-07', (invoice) => missing(invoice.get('buyer'), 'name')),
  rule('BR-08', (invoice) => missing(invoice.get('seller'), 'address')),
  rule('BR-09', function* (invoice) {
    const address = invoice.get('seller').get('address');
    if (address.exists()) yield* missing(address, 'countryCode');
  }),
  rule('BR-10', (invoice) => missing(invoice.get('buyer'), 'address')),
  rule('BR-11', function* (invoice) {
    const address = invoice.get('buyer').get('address');
    if (address.exists()) yield* missing(address, 'countryCode');
  }),
  rule('BR-12', (invoice) => missing(invoice.get('totals'), 'lineNetTotal')),
  rule('BR-13', (invoice) => missing(invoice.get('totals'), 'totalWithoutVat')),
  rule('BR-14', (invoice) => missing(invoice.get('totals'), 'totalWithVat')),
  rule('BR-15', (invoice) => missing(invoice.get('totals'), 'amountDue')),
  rule('BR-16', (invoice) => missing(invoice, 'lines')),
  // The payee needs a name, and must differ from the seller by trading name (BT-28) and identifiers
  // (BT-29, with the SEPA creditor identifier, which UBL writes among them).
  rule('BR-17', function* (invoice) {
    const payee = invoice.get('payee');
    if (!payee.exists()) return;
    const seller = invoice.get('seller');
    const name = payee.text('name');
    const sellerIds = new Set([
      ...seller.items('identifiers').map((id) => id.text('id')),
      invoice.get('paymentInstructions').get('directDebit').text('creditorId'),
    ]);
    const payeeId = payee.get('identifier').text('id');
    const sameName = name !== undefined && name === seller.text('tradingName');
    const sameId = payeeId !== undefined && sellerIds.has(payeeId);
    if (name === undefined || sameName || sameId) yield { field: payee.field('name'), ...(name === undefined ? {} : { value: name }) };
  }),
  rule('BR-18', function* (invoice) {
    const representative = invoice.get('taxRepresentative');
    if (representative.exists()) yield* missing(representative, 'name');
  }),
  rule('BR-19', function* (invoice) {
    const representative = invoice.get('taxRepresentative');
    if (representative.exists()) yield* missing(representative, 'address');
  }),
  rule('BR-20', function* (invoice) {
    const address = invoice.get('taxRepresentative').get('address');
    if (address.exists()) yield* missing(address, 'countryCode');
  }),
  rule('BR-21', (invoice) => invoice.items('lines').flatMap((line) => missing(line, 'id'))),
  rule('BR-22', (invoice) => invoice.items('lines').flatMap((line) => missing(line, 'quantity'))),
  rule('BR-23', (invoice) => invoice.items('lines').flatMap((line) => missing(line, 'unitCode'))),
  rule('BR-24', (invoice) => invoice.items('lines').flatMap((line) => missing(line, 'netAmount'))),
  rule('BR-25', (invoice) => invoice.items('lines').flatMap((line) => missing(line.get('item'), 'name'))),
  rule('BR-26', (invoice) => invoice.items('lines').flatMap((line) => missing(line.get('price'), 'netPrice'))),
  rule('BR-27', function* (invoice) {
    for (const line of invoice.items('lines')) {
      const price = line.get('price');
      if (negative(price, 'netPrice')) yield { field: price.field('netPrice'), ...valueOf(price.shown('netPrice')) };
    }
  }),
  rule('BR-28', function* (invoice) {
    for (const line of invoice.items('lines')) {
      const price = line.get('price');
      if (price.has('grossPrice') && negative(price, 'grossPrice')) yield { field: price.field('grossPrice'), ...valueOf(price.shown('grossPrice')) };
    }
  }),
  rule('BR-29', function* (invoice) {
    const period = invoice.get('invoicingPeriod');
    if (endsBeforeStart(period)) yield { field: period.field('endDate'), ...valueOf(period.shown('endDate')) };
  }),
  rule('BR-30', function* (invoice) {
    for (const line of invoice.items('lines')) {
      const period = line.get('period');
      if (endsBeforeStart(period)) yield { field: period.field('endDate'), ...valueOf(period.shown('endDate')) };
    }
  }),
  rule('BR-31', (invoice) => invoice.items('allowances').flatMap((allowance) => missing(allowance, 'amount'))),
  rule('BR-32', (invoice) => invoice.items('allowances').flatMap((allowance) => missing(allowance, 'vatCategoryCode'))),
  rule('BR-33', (invoice) => invoice.items('allowances').flatMap((allowance) => reasonMissing(allowance))),
  rule('BR-36', (invoice) => invoice.items('charges').flatMap((charge) => missing(charge, 'amount'))),
  rule('BR-37', (invoice) => invoice.items('charges').flatMap((charge) => missing(charge, 'vatCategoryCode'))),
  rule('BR-38', (invoice) => invoice.items('charges').flatMap((charge) => reasonMissing(charge))),
  rule('BR-41', (invoice) => invoice.items('lines').flatMap((line) => line.items('allowances').flatMap((allowance) => missing(allowance, 'amount')))),
  rule('BR-42', (invoice) => invoice.items('lines').flatMap((line) => line.items('allowances').flatMap((allowance) => reasonMissing(allowance)))),
  rule('BR-43', (invoice) => invoice.items('lines').flatMap((line) => line.items('charges').flatMap((charge) => missing(charge, 'amount')))),
  rule('BR-44', (invoice) => invoice.items('lines').flatMap((line) => line.items('charges').flatMap((charge) => reasonMissing(charge)))),
  rule('BR-45', (invoice) => invoice.items('vatBreakdown').flatMap((breakdown) => missing(breakdown, 'taxableAmount'))),
  rule('BR-46', (invoice) => invoice.items('vatBreakdown').flatMap((breakdown) => missing(breakdown, 'taxAmount'))),
  rule('BR-47', (invoice) => invoice.items('vatBreakdown').flatMap((breakdown) => missing(breakdown, 'categoryCode'))),
  rule('BR-48', (invoice) =>
    invoice.items('vatBreakdown').flatMap((breakdown) => (breakdown.text('categoryCode')?.trim() === 'O' ? [] : missing(breakdown, 'rate'))),
  ),
  rule('BR-49', function* (invoice) {
    const payment = invoice.get('paymentInstructions');
    if (payment.exists()) yield* missing(payment, 'meansCode');
  }),
  // For credit transfer (30) and SEPA credit transfer (58), each payment account needs its identifier.
  rule('BR-50', function* (invoice) {
    const payment = invoice.get('paymentInstructions');
    const code = payment.text('meansCode');
    if (code !== '30' && code !== '58') return;
    for (const transfer of payment.items('creditTransfers')) yield* missing(transfer, 'accountId');
  }),
  rule('BR-51', function* (invoice) {
    const card = invoice.get('paymentInstructions').get('paymentCard');
    const number = card.text('primaryAccountNumber');
    if (number !== undefined && normalizeSpace(number).length > 10) yield { field: card.field('primaryAccountNumber') };
  }),
  rule('BR-52', (invoice) => invoice.items('supportingDocuments').flatMap((document) => missing(document, 'reference'))),
  // The VAT total in accounting currency is needed when there is an accounting currency; when that
  // currency is the invoice currency, UBL's one tax total serves both.
  rule('BR-53', function* (invoice) {
    const currency = invoice.text('vatAccountingCurrencyCode');
    if (currency === undefined) return;
    const totals = invoice.get('totals');
    const sameCurrency = currency.trim() === invoice.text('currencyCode')?.trim() && totals.has('vatTotal');
    if (!totals.has('vatTotalInAccountingCurrency') && !sameCurrency) yield { field: totals.field('vatTotalInAccountingCurrency') };
  }),
  rule('BR-54', (invoice) =>
    invoice
      .items('lines')
      .flatMap((line) => line.get('item').items('attributes'))
      .flatMap((attribute) => [...missing(attribute, 'name'), ...missing(attribute, 'value')]),
  ),
  rule('BR-55', (invoice) => invoice.items('precedingInvoices').flatMap((preceding) => missing(preceding, 'number'))),
  rule('BR-56', function* (invoice) {
    const representative = invoice.get('taxRepresentative');
    if (representative.exists()) yield* missing(representative, 'vatId');
  }),
  rule('BR-57', function* (invoice) {
    const address = invoice.get('delivery').get('address');
    if (address.exists()) yield* missing(address, 'countryCode');
  }),
  // BR-61: SEPA credit transfer (58) and credit transfer (30) need at least one payment account identifier.
  rule('BR-61', function* (invoice) {
    const payment = invoice.get('paymentInstructions');
    const code = payment.text('meansCode')?.trim();
    if (code !== '30' && code !== '58') return;
    if (!payment.items('creditTransfers').some((transfer) => transfer.has('accountId'))) {
      yield { field: payment.field('creditTransfers') };
    }
  }),
  rule('BR-62', function* (invoice) {
    const address = invoice.get('seller').get('electronicAddress');
    if (address.exists()) yield* missing(address, 'schemeId');
  }),
  rule('BR-63', function* (invoice) {
    const address = invoice.get('buyer').get('electronicAddress');
    if (address.exists()) yield* missing(address, 'schemeId');
  }),
  rule('BR-64', function* (invoice) {
    for (const line of invoice.items('lines')) {
      const id = line.get('item').get('standardId');
      if (id.exists()) yield* missing(id, 'schemeId');
    }
  }),
  rule('BR-65', (invoice) =>
    invoice
      .items('lines')
      .flatMap((line) => line.get('item').items('classifications'))
      .flatMap((classification) => missing(classification, 'schemeId')),
  ),
];

function normalizeSpace(text: string): string {
  return text.trim().replace(/\s+/g, ' ');
}

function valueOf(value: string | undefined): { value?: string } {
  return value === undefined ? {} : { value };
}
