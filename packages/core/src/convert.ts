import { EslogReadError, readEslogTree } from './eslog/read.ts';
import { EslogWriteError, writeEslog } from './eslog/write.ts';
import type { Invoice } from './model/invoice.ts';
import type { ReadIssue, ReadResult, WriteWarning } from './model/issues.ts';
import { readUblTree, UblReadError } from './ubl/read.ts';
import { UBL_NAMESPACES, writeUbl } from './ubl/write.ts';
import { parseXml, XmlReadError, type XmlTreeNode } from './xml/reader.ts';

// Reads an invoice in either syntax, telling them apart by the root element, and converts it to the
// other. Both syntaxes write the same model, so a conversion reads into the model and writes it again.

export type InvoiceSyntax = 'eslog' | 'ubl';

export interface InvoiceRead extends ReadResult {
  readonly syntax: InvoiceSyntax;
}

export class InvoiceReadError extends Error {
  override name = 'InvoiceReadError';
}

const ESLOG_NAMESPACE = 'urn:eslog:2.00';

function syntaxOf(root: XmlTreeNode): InvoiceSyntax | undefined {
  if (root.namespace === ESLOG_NAMESPACE) return 'eslog';
  if (root.namespace === UBL_NAMESPACES.Invoice || root.namespace === UBL_NAMESPACES.CreditNote) return 'ubl';
  return undefined;
}

/**
 * Reads e-SLOG 2.0 or UBL 2.1 XML, whichever it is. Throws InvoiceReadError only when the input
 * isn't readable XML or is neither; everything else is reported in `issues`.
 */
export function readInvoiceXml(xml: string): InvoiceRead {
  let root: XmlTreeNode;
  try {
    root = parseXml(xml);
  } catch (error) {
    if (error instanceof XmlReadError) throw new InvoiceReadError(error.message);
    throw error;
  }
  const syntax = syntaxOf(root);
  try {
    if (syntax === 'eslog') return { syntax, ...readEslogTree(root) };
    if (syntax === 'ubl') return { syntax, ...readUblTree(root) };
  } catch (error) {
    if (error instanceof EslogReadError || error instanceof UblReadError) throw new InvoiceReadError(error.message);
    throw error;
  }
  throw new InvoiceReadError('This is neither an e-SLOG 2.0 invoice nor a UBL 2.1 Invoice or CreditNote.');
}

export interface InvoiceConversion {
  readonly from: InvoiceSyntax;
  readonly to: InvoiceSyntax;
  /** The converted document; undefined when the source holds no valid invoice or the target can't be written. */
  readonly xml: string | undefined;
  /** What reading the source reported. */
  readonly issues: readonly ReadIssue[];
  /** What the target syntax can't carry, or still needs before the invoice is sent. */
  readonly warnings: readonly WriteWarning[];
}

// Peppol BIS Billing 3.0 requires these, though EN 16931 doesn't (PEPPOL-EN16931-R020, R010, R003).
function peppolWarnings(invoice: Invoice): WriteWarning[] {
  const warnings: WriteWarning[] = [];
  if (invoice.seller.electronicAddress === undefined) {
    warnings.push({ term: 'BT-34', field: 'seller.electronicAddress', message: 'Peppol requires the seller electronic address (PEPPOL-EN16931-R020); add it before sending.' });
  }
  if (invoice.buyer.electronicAddress === undefined) {
    warnings.push({ term: 'BT-49', field: 'buyer.electronicAddress', message: 'Peppol requires the buyer electronic address (PEPPOL-EN16931-R010); add it before sending.' });
  }
  if (invoice.buyerReference === undefined && invoice.purchaseOrderReference === undefined) {
    warnings.push({
      term: 'BT-10',
      field: 'buyerReference',
      message: 'Peppol requires a buyer reference (BT-10) or a purchase order reference (BT-13) (PEPPOL-EN16931-R003); add one before sending.',
    });
  }
  return warnings;
}

export interface ConvertOptions {
  /** The syntax to write; the other one unless given. */
  readonly to?: InvoiceSyntax;
  /** For e-SLOG, the message reference (UNH), 1 to 14 characters; the invoice number unless given. */
  readonly messageReference?: string;
}

/**
 * Converts an invoice from one syntax to the other (by default), reading it into the model and
 * writing it again. When the syntax changes, the source's process control (BT-23, BT-24) is dropped,
 * so the target writes its own. Throws InvoiceReadError only when the input isn't an invoice in
 * either syntax.
 */
export function convertInvoiceXml(xml: string, options: ConvertOptions = {}): InvoiceConversion {
  const read = readInvoiceXml(xml);
  const from = read.syntax;
  const to = options.to ?? (from === 'eslog' ? 'ubl' : 'eslog');
  if (read.invoice === undefined) return { from, to, xml: undefined, issues: read.issues, warnings: [] };
  const invoice: Invoice = { ...read.invoice };
  if (to !== from) delete invoice.processControl;
  if (to === 'ubl') {
    const written = writeUbl(invoice);
    return { from, to, xml: written.xml, issues: read.issues, warnings: [...written.warnings, ...peppolWarnings(invoice)] };
  }
  try {
    const written = writeEslog(invoice, options.messageReference === undefined ? {} : { messageReference: options.messageReference });
    return { from, to, xml: written.xml, issues: read.issues, warnings: written.warnings };
  } catch (error) {
    if (!(error instanceof EslogWriteError)) throw error;
    return { from, to, xml: undefined, issues: read.issues, warnings: [{ term: 'BT-1', field: 'number', message: error.message }] };
  }
}
