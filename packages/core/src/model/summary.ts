import type { Invoice } from './invoice.ts';
import { formatCents } from './money.ts';

/**
 * Names of common document types, from the UNTDID 1001 lists in Peppol BIS Billing 3.0
 * (structure/codelist/UNCL1001-inv.xml and UNCL1001-cn.xml).
 */
const DOCUMENT_TYPES: ReadonlyMap<string, string> = new Map([
  ['326', 'Partial invoice'],
  ['380', 'Commercial invoice'],
  ['381', 'Credit note'],
  ['384', 'Corrected invoice'],
  ['386', 'Prepayment invoice'],
  ['389', 'Self-billed invoice'],
]);

function party(name: string, id: string | undefined): string {
  return id === undefined ? name : `${name} (${id})`;
}

/**
 * A short plain-text summary of an invoice: who, when, how much and how to pay. The text includes
 * values from the invoice, which are data, not instructions.
 */
export function summarizeInvoice(invoice: Invoice): string {
  const money = (cents: number): string => `${formatCents(cents)} ${invoice.currencyCode}`;
  const { totals } = invoice;
  const type = DOCUMENT_TYPES.get(invoice.typeCode) ?? `Document type ${invoice.typeCode}`;
  const due = invoice.dueDate === undefined ? '' : `, due ${invoice.dueDate}`;
  const lineCount = invoice.lines.length === 1 ? '1 line' : `${invoice.lines.length} lines`;
  const vat = totals.vatTotal === undefined ? '' : `, VAT ${money(totals.vatTotal)}`;
  const payment = invoice.paymentInstructions;
  const account = payment?.creditTransfers?.[0]?.accountId;
  const reference = payment?.remittanceInformation;

  return [
    `${type} ${invoice.number}, issued ${invoice.issueDate}${due}.`,
    `Seller: ${party(invoice.seller.name, invoice.seller.vatId ?? invoice.seller.taxRegistrationId)}.`,
    `Buyer: ${party(invoice.buyer.name, invoice.buyer.vatId)}.`,
    `${lineCount}: ${money(totals.totalWithoutVat)} without VAT${vat}, ${money(totals.totalWithVat)} with VAT.`,
    ...invoice.vatBreakdown.map(
      (breakdown) =>
        `VAT ${breakdown.categoryCode}${breakdown.rate === undefined ? '' : ` ${breakdown.rate}%`}: ${money(breakdown.taxAmount)} on ${money(breakdown.taxableAmount)}.`,
    ),
    `Amount due: ${money(totals.amountDue)}.`,
    ...(account === undefined ? [] : [`Pay to ${account}${reference === undefined ? '' : ` with reference ${reference}`}.`]),
  ].join('\n');
}
