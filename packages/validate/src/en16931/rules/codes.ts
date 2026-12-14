import { OFFICIAL_CODE_LISTS } from '@sloval/en16931-data';
import { rule, type Rule, type Violation } from '../engine.ts';
import type { View } from '../view.ts';
import { at } from './support.ts';

// EN 16931 rules BR-CL-n: codes must come from their code lists. The lists are the ones in the CEN
// Schematron (@sloval/en16931-data), and a code matches the way its test matches it: with
// whitespace normalised, and no space inside.

function list(id: string, index = 0): ReadonlySet<string> {
  const codes = OFFICIAL_CODE_LISTS[id]?.[index];
  if (codes === undefined) throw new Error(`No official code list for ${id}.`);
  return new Set(codes);
}

function normalizeSpace(text: string): string {
  return text.trim().replace(/\s+/g, ' ');
}

/** Whether a code is in a list, as the official tests compare it. */
function listed(codes: ReadonlySet<string>, code: string, upperCase = false): boolean {
  const normalized = normalizeSpace(code);
  return !normalized.includes(' ') && codes.has(upperCase ? normalized.toUpperCase() : normalized);
}

/** A violation for each view whose code field is present and not in the list. */
function unlisted<T>(codes: ReadonlySet<string>, views: readonly View<T>[], key: keyof T & string, upperCase = false): Violation[] {
  return views.filter((view) => {
    const code = view.shown(key);
    return code !== undefined && !listed(codes, code, upperCase);
  }).map((view) => at(view, key));
}

type InvoiceView = Parameters<Rule['check']>[0];

const addresses = (invoice: InvoiceView) => [
  invoice.get('seller').get('address'),
  invoice.get('buyer').get('address'),
  invoice.get('taxRepresentative').get('address'),
  invoice.get('delivery').get('address'),
];
const lineAllowances = (invoice: InvoiceView) => invoice.items('lines').flatMap((line) => line.items('allowances'));
const lineCharges = (invoice: InvoiceView) => invoice.items('lines').flatMap((line) => line.items('charges'));

const NOTE_SUBJECTS = list('BR-CL-08');
const ICD = list('BR-CL-10');

/**
 * BR-CL-08 as the official test reads a UBL note: when the three characters between its first two
 * '#' signs could be a subject code, they must be one. A note read from e-SLOG keeps its code apart.
 */
function noteSubjectWrong(note: View<{ subjectCode?: string | undefined; note: string }>): boolean {
  const code = note.text('subjectCode');
  if (code !== undefined) return !NOTE_SUBJECTS.has(normalizeSpace(code));
  const text = note.text('note');
  if (text?.includes('#') !== true) return false;
  const afterFirst = text.slice(text.indexOf('#') + 1);
  const candidate = afterFirst.includes('#') ? afterFirst.slice(0, afterFirst.indexOf('#')) : '';
  return candidate.length === 3 && !NOTE_SUBJECTS.has(candidate);
}

export const CODE_RULES: readonly Rule[] = [
  // An invoice and a credit note have different lists; without a UBL document, either list will do.
  rule('BR-CL-01', function* (invoice, context) {
    const invoiceTypes = list('BR-CL-01', 0);
    const creditNoteTypes = list('BR-CL-01', 1);
    const code = invoice.shown('typeCode');
    if (code === undefined) return;
    const ok =
      context.document === 'invoice'
        ? listed(invoiceTypes, code)
        : context.document === 'creditnote'
          ? listed(creditNoteTypes, code)
          : listed(invoiceTypes, code) || listed(creditNoteTypes, code);
    if (!ok) yield at(invoice, 'typeCode');
  }),
  rule('BR-CL-04', (invoice) => unlisted(list('BR-CL-04'), [invoice], 'currencyCode')),
  rule('BR-CL-05', (invoice) => unlisted(list('BR-CL-05'), [invoice], 'vatAccountingCurrencyCode')),
  rule('BR-CL-06', (invoice) => unlisted(list('BR-CL-06'), [invoice], 'vatPointDateCode')),
  rule('BR-CL-07', (invoice) =>
    unlisted(list('BR-CL-07'), [invoice.get('invoicedObjectIdentifier'), ...invoice.items('lines').map((line) => line.get('objectIdentifier'))], 'schemeId'),
  ),
  rule('BR-CL-08', (invoice) =>
    invoice
      .items('notes')
      .filter(noteSubjectWrong)
      .map((note) => (note.has('subjectCode') ? at(note, 'subjectCode') : at(note, 'note'))),
  ),
  // Party identifiers; the seller's and payee's may also be a SEPA creditor identifier, which the
  // model keeps as BT-90 instead.
  rule('BR-CL-10', (invoice) =>
    unlisted(ICD, [...invoice.get('seller').items('identifiers'), invoice.get('buyer').get('identifier'), invoice.get('payee').get('identifier')], 'schemeId'),
  ),
  rule('BR-CL-11', (invoice) =>
    unlisted(
      list('BR-CL-11'),
      [invoice.get('seller').get('legalRegistrationId'), invoice.get('buyer').get('legalRegistrationId'), invoice.get('payee').get('legalRegistrationId')],
      'schemeId',
    ),
  ),
  rule('BR-CL-13', (invoice) =>
    unlisted(list('BR-CL-13'), invoice.items('lines').flatMap((line) => line.get('item').items('classifications')), 'schemeId'),
  ),
  rule('BR-CL-14', (invoice) => unlisted(list('BR-CL-14'), addresses(invoice), 'countryCode')),
  rule('BR-CL-15', (invoice) => unlisted(list('BR-CL-15'), invoice.items('lines').map((line) => line.get('item')), 'originCountry')),
  rule('BR-CL-16', (invoice) => unlisted(list('BR-CL-16'), [invoice.get('paymentInstructions')], 'meansCode')),
  // VAT categories of the VAT breakdowns and of document level allowances and charges.
  rule('BR-CL-17', (invoice) => [
    ...unlisted(list('BR-CL-17'), invoice.items('vatBreakdown'), 'categoryCode'),
    ...unlisted(list('BR-CL-17'), [...invoice.items('allowances'), ...invoice.items('charges')], 'vatCategoryCode'),
  ]),
  rule('BR-CL-18', (invoice) => unlisted(list('BR-CL-18'), invoice.items('lines').map((line) => line.get('vat')), 'categoryCode')),
  rule('BR-CL-19', (invoice) => unlisted(list('BR-CL-19'), [...invoice.items('allowances'), ...lineAllowances(invoice)], 'reasonCode')),
  rule('BR-CL-20', (invoice) => unlisted(list('BR-CL-20'), [...invoice.items('charges'), ...lineCharges(invoice)], 'reasonCode')),
  rule('BR-CL-21', (invoice) => unlisted(list('BR-CL-21'), invoice.items('lines').map((line) => line.get('item').get('standardId')), 'schemeId')),
  rule('BR-CL-22', (invoice) => unlisted(list('BR-CL-22'), invoice.items('vatBreakdown'), 'exemptionReasonCode', true)),
  rule('BR-CL-23', (invoice) => [
    ...unlisted(list('BR-CL-23'), invoice.items('lines'), 'unitCode'),
    ...unlisted(list('BR-CL-23'), invoice.items('lines').map((line) => line.get('price')), 'baseQuantityUnitCode'),
  ]),
  // The official test compares MIME codes exactly, without normalising whitespace.
  rule('BR-CL-24', function* (invoice) {
    const codes = list('BR-CL-24');
    for (const document of invoice.items('supportingDocuments')) {
      const attachment = document.get('attachment');
      const code = attachment.shown('mimeCode');
      if (code !== undefined && !codes.has(code)) yield at(attachment, 'mimeCode');
    }
  }),
  rule('BR-CL-25', (invoice) =>
    unlisted(list('BR-CL-25'), [invoice.get('seller').get('electronicAddress'), invoice.get('buyer').get('electronicAddress')], 'schemeId'),
  ),
  rule('BR-CL-26', (invoice) => unlisted(list('BR-CL-26'), [invoice.get('delivery').get('locationId')], 'schemeId')),
];

/** Code-list rules about what only the UBL syntax holds. */
export const UNCHECKED_CODE_RULES: Readonly<Record<string, string>> = {
  'BR-CL-03': "It checks each amount's currencyID attribute, which the model doesn't have; the UBL reader reports an amount in another currency.",
};
