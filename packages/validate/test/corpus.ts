// The UBL documents our EN 16931 rules are compared with KoSIT on: the official Peppol examples, the
// UBL golden files, and mutants that each break one rule. scripts/kosit-corpus.ts records what KoSIT
// says about every document in fixtures/kosit-corpus.json, and en16931/kosit.test.ts checks that our
// rules find the same. Mutants must stay valid against the UBL XSD, or KoSIT runs no rules, and must
// keep Peppol's specification identifier (BT-24), or KoSIT's Peppol configuration doesn't apply.
import { readdirSync, readFileSync } from 'node:fs';
import { Invoice, writeEslog, writeUbl } from '@sloval/core';
import { PEPPOL_EXAMPLES, peppolFile } from '../../../scripts/peppol-sources.ts';

export interface CorpusDocument {
  readonly name: string;
  readonly xml: string;
}

const repo = new URL('../../../', import.meta.url);
const read = (path: string): string => readFileSync(new URL(path.split('/').map(encodeURIComponent).join('/'), repo), 'utf8');
const xmlFiles = (folder: string): string[] =>
  readdirSync(new URL(folder, repo))
    .filter((name) => name.endsWith('.xml'))
    .sort();

// OpenPeppol's example invoices, downloaded first (scripts/peppol-sources.ts): by vitest's setup, or by
// the scripts that use the corpus.
const PEPPOL_FOLDER = peppolFile('rules/examples/');

/** Model fixtures to mutate, by a short name. */
function bases(): ReadonlyMap<string, Invoice> {
  const bases = new Map<string, Invoice>();
  const fixtures: [string, string][] = [
    ['base', 'ubl-invoice.json'],
    ['allowance', 'ubl-allowances.json'],
    ['creditnote', 'ubl-credit-note.json'],
    ['exempt', 'ubl-exempt.json'],
    ['eslog', 'eslog-sample.json'],
  ];
  for (const [name, file] of fixtures) {
    const invoice = Invoice.parse(JSON.parse(read(`fixtures/model/${file}`)));
    if (name === 'eslog') delete invoice.processControl;
    bases.set(name, invoice);
  }
  return bases;
}

type Change = (invoice: Invoice) => void;
type Edit = (xml: string) => string;

interface Mutant {
  /** What the mutant breaks, e.g. "BR-06 no seller name". */
  readonly name: string;
  readonly base: string;
  readonly change?: Change;
  readonly edit?: Edit;
}

/** Removes a field that the model requires, which a mutant may do. */
function drop<T extends object>(object: T, key: keyof T): void {
  Reflect.deleteProperty(object, key);
}

function firstLine(invoice: Invoice): Invoice['lines'][number] {
  const [line] = invoice.lines;
  if (line === undefined) throw new Error('The base invoice has no lines.');
  return line;
}

/** Removes the first match of a pattern, failing loudly when there is none. */
function remove(pattern: RegExp): Edit {
  return (xml) => {
    if (!pattern.test(xml)) throw new Error(`Mutant pattern not found: ${pattern.source}`);
    return xml.replace(pattern, '');
  };
}

/** Replaces the first match of a pattern, failing loudly when there is none. */
function replace(pattern: RegExp, replacement: string): Edit {
  return (xml) => {
    if (!pattern.test(xml)) throw new Error(`Mutant pattern not found: ${pattern.source}`);
    return xml.replace(pattern, replacement);
  };
}

/** The part of the document inside the nth `element` (from 1), edited. */
function within(element: string, edit: Edit, nth = 1): Edit {
  return (xml) => {
    let start = -1;
    for (let found = 0; found < nth; found += 1) {
      start = xml.indexOf(`<${element}>`, start + 1);
      if (start === -1) throw new Error(`Mutant element not found: ${element} #${nth}`);
    }
    const end = xml.indexOf(`</${element}>`, start);
    if (end === -1) throw new Error(`Mutant element not closed: ${element}`);
    return xml.slice(0, start) + edit(xml.slice(start, end)) + xml.slice(end);
  };
}

/** Writes the first amount in this element with a third decimal, 0, which leaves its value alone. */
function threeDecimals(element: string): Edit {
  return replace(new RegExp(`(<cbc:${element} currencyID="[^"]*">-?\\d+\\.\\d\\d)(</cbc:${element}>)`), '$10$2');
}

const ADDRESS = /\t*<cac:PostalAddress>[\s\S]*?<\/cac:PostalAddress>\n/;
const COUNTRY = /\t*<cac:Country>[\s\S]*?<\/cac:Country>\n/;

const MUTANTS: readonly Mutant[] = [
  { name: 'BR-04 no type code', base: 'base', edit: remove(/\t<cbc:InvoiceTypeCode>[^<]*<\/cbc:InvoiceTypeCode>\n/) },
  { name: 'BR-06 no seller name', base: 'base', change: (invoice) => { drop(invoice.seller, 'name'); } },
  { name: 'BR-07 no buyer name', base: 'base', change: (invoice) => { drop(invoice.buyer, 'name'); } },
  { name: 'BR-08 no seller address', base: 'base', edit: within('cac:AccountingSupplierParty', remove(ADDRESS)) },
  { name: 'BR-09 no seller country', base: 'base', edit: within('cac:AccountingSupplierParty', remove(COUNTRY)) },
  { name: 'BR-10 no buyer address', base: 'base', edit: within('cac:AccountingCustomerParty', remove(ADDRESS)) },
  { name: 'BR-11 no buyer country', base: 'base', edit: within('cac:AccountingCustomerParty', remove(COUNTRY)) },
  { name: 'BR-12 no line net total', base: 'base', change: (invoice) => { drop(invoice.totals, 'lineNetTotal'); } },
  { name: 'BR-13 no total without VAT', base: 'base', change: (invoice) => { drop(invoice.totals, 'totalWithoutVat'); } },
  { name: 'BR-14 no total with VAT', base: 'base', change: (invoice) => { drop(invoice.totals, 'totalWithVat'); } },
  {
    name: 'BR-17 payee named like the seller',
    base: 'base',
    change: (invoice) => {
      invoice.payee = { name: invoice.seller.tradingName ?? invoice.seller.name };
    },
  },
  { name: 'BR-18 tax representative without a name', base: 'eslog', edit: within('cac:TaxRepresentativeParty', remove(/\t*<cac:PartyName>[\s\S]*?<\/cac:PartyName>\n/)) },
  { name: 'BR-19 tax representative without an address', base: 'eslog', edit: within('cac:TaxRepresentativeParty', remove(ADDRESS)) },
  { name: 'BR-20 tax representative without a country', base: 'eslog', edit: within('cac:TaxRepresentativeParty', remove(COUNTRY)) },
  { name: 'BR-22 line without a quantity', base: 'base', change: (invoice) => { drop(firstLine(invoice), 'quantity'); } },
  { name: 'BR-23 quantity without a unit', base: 'base', edit: (xml) => xml.replace(/<cbc:InvoicedQuantity unitCode="[^"]*">/, '<cbc:InvoicedQuantity>') },
  { name: 'BR-25 item without a name', base: 'base', change: (invoice) => { drop(firstLine(invoice).item, 'name'); } },
  { name: 'BR-26 line without a price', base: 'base', edit: within('cac:InvoiceLine', remove(/\t*<cac:Price>[\s\S]*?<\/cac:Price>\n/)) },
  {
    name: 'BR-27 negative net price',
    base: 'base',
    change: (invoice) => {
      firstLine(invoice).price.netPrice = '-400';
    },
  },
  {
    name: 'BR-28 negative gross price',
    base: 'base',
    change: (invoice) => {
      const { price } = firstLine(invoice);
      price.grossPrice = '-1';
      price.discount = '0';
    },
  },
  {
    name: 'BR-29 invoicing period ends before it starts',
    base: 'allowance',
    change: (invoice) => {
      invoice.invoicingPeriod = { startDate: '2017-12-31', endDate: '2017-12-01' };
    },
  },
  {
    name: 'BR-30 line period ends before it starts',
    base: 'allowance',
    change: (invoice) => {
      firstLine(invoice).period = { startDate: '2017-12-05', endDate: '2017-12-01' };
    },
  },
  {
    name: 'BR-32 allowance without a VAT category',
    base: 'allowance',
    change: (invoice) => {
      const [allowance] = invoice.allowances ?? [];
      if (allowance !== undefined) drop(allowance, 'vatCategoryCode');
    },
  },
  {
    name: 'BR-33 allowance without a reason',
    base: 'allowance',
    change: (invoice) => {
      for (const allowance of invoice.allowances ?? []) {
        delete allowance.reason;
        delete allowance.reasonCode;
      }
    },
  },
  {
    name: 'BR-37 charge without a VAT category',
    base: 'allowance',
    change: (invoice) => {
      const [charge] = invoice.charges ?? [];
      if (charge !== undefined) drop(charge, 'vatCategoryCode');
    },
  },
  {
    name: 'BR-38 charge without a reason',
    base: 'base',
    change: (invoice) => {
      for (const charge of invoice.charges ?? []) {
        delete charge.reason;
        delete charge.reasonCode;
      }
    },
  },
  {
    name: 'BR-42 line allowance without a reason',
    base: 'eslog',
    change: (invoice) => {
      for (const allowance of firstLine(invoice).allowances ?? []) {
        delete allowance.reason;
        delete allowance.reasonCode;
      }
    },
  },
  {
    name: 'BR-44 line charge without a reason',
    base: 'allowance',
    change: (invoice) => {
      for (const charge of firstLine(invoice).charges ?? []) {
        delete charge.reason;
        delete charge.reasonCode;
      }
    },
  },
  {
    name: 'BR-45 VAT breakdown without a taxable amount',
    base: 'base',
    edit: within('cac:TaxSubtotal', remove(/\t*<cbc:TaxableAmount[^>]*>[^<]*<\/cbc:TaxableAmount>\n/)),
  },
  { name: 'BR-47 VAT breakdown without a category', base: 'base', edit: within('cac:TaxSubtotal', remove(/\t*<cbc:ID>[^<]*<\/cbc:ID>\n/)) },
  {
    name: 'BR-48 VAT breakdown without a rate',
    base: 'base',
    change: (invoice) => {
      for (const breakdown of invoice.vatBreakdown) delete breakdown.rate;
    },
  },
  {
    name: 'BR-50 credit transfer without an account',
    base: 'base',
    edit: within('cac:PayeeFinancialAccount', remove(/\t*<cbc:ID>[^<]*<\/cbc:ID>\n/)),
  },
  {
    name: 'BR-51 full card number',
    base: 'base',
    change: (invoice) => {
      if (invoice.paymentInstructions !== undefined) invoice.paymentInstructions.paymentCard = { primaryAccountNumber: '4111111111111111' };
    },
  },
  { name: 'BR-53 accounting currency without its VAT total', base: 'allowance', change: (invoice) => delete invoice.totals.vatTotalInAccountingCurrency },
  {
    name: 'BR-54 item attribute without a value',
    base: 'allowance',
    edit: within('cac:AdditionalItemProperty', remove(/\t*<cbc:Value>[^<]*<\/cbc:Value>\n/)),
  },
  {
    name: 'BR-57 delivery address without a country',
    base: 'base',
    edit: within('cac:Delivery', remove(COUNTRY)),
  },
  {
    name: 'BR-61 SEPA credit transfer without an account',
    base: 'base',
    change: (invoice) => {
      if (invoice.paymentInstructions === undefined) return;
      invoice.paymentInstructions.meansCode = '58';
      delete invoice.paymentInstructions.creditTransfers;
    },
  },
  { name: 'BR-62 seller electronic address without a scheme', base: 'base', edit: (xml) => xml.replace(/<cbc:EndpointID schemeID="[^"]*">/, '<cbc:EndpointID>') },
  {
    name: 'BR-63 buyer electronic address without a scheme',
    base: 'base',
    edit: within('cac:AccountingCustomerParty', (xml) => xml.replace(/<cbc:EndpointID schemeID="[^"]*">/, '<cbc:EndpointID>')),
  },
  { name: 'BR-64 standard item ID without a scheme', base: 'base', edit: (xml) => xml.replace(/(<cac:StandardItemIdentification>\s*<cbc:ID) schemeID="[^"]*"/, '$1') },
  { name: 'BR-65 item classification without a scheme', base: 'base', edit: (xml) => xml.replace(/<cbc:ItemClassificationCode listID="[^"]*">/, '<cbc:ItemClassificationCode>') },
  { name: 'BR-02 blank invoice number', base: 'base', edit: replace(/\t<cbc:ID>HB-0101<\/cbc:ID>/, '\t<cbc:ID> </cbc:ID>') },
  { name: 'BR-21 blank line identifier', base: 'base', edit: within('cac:InvoiceLine', replace(/<cbc:ID>1<\/cbc:ID>/, '<cbc:ID> </cbc:ID>')) },
  { name: 'BR-52 blank supporting document reference', base: 'allowance', edit: replace(/<cbc:ID>SPEC-88<\/cbc:ID>/, '<cbc:ID> </cbc:ID>') },
  { name: 'BR-56 tax representative without a VAT identifier', base: 'eslog', edit: within('cac:TaxRepresentativeParty', remove(/\t*<cac:PartyTaxScheme>[\s\S]*?<\/cac:PartyTaxScheme>\n/)) },
  {
    name: 'BR-CO-04 line without a VAT category',
    base: 'base',
    edit: within('cac:ClassifiedTaxCategory', remove(/\t*<cbc:ID>S<\/cbc:ID>\n/)),
  },
  { name: 'BR-CO-09 VAT identifier without a country prefix', base: 'base', change: (invoice) => { invoice.buyer.vatId = '4598375937'; } },
  { name: 'BR-CO-11 wrong allowance total', base: 'allowance', change: (invoice) => { invoice.totals.allowanceTotal = 19_999; } },
  { name: 'BR-CO-12 wrong charge total', base: 'base', change: (invoice) => { invoice.totals.chargeTotal = 2_501; } },
  { name: 'BR-CO-14 wrong VAT total', base: 'base', change: (invoice) => { invoice.totals.vatTotal = 33_124; } },
  { name: 'BR-CO-18 no VAT breakdown', base: 'base', edit: within('cac:TaxTotal', remove(/\t*<cac:TaxSubtotal>[\s\S]*<\/cac:TaxSubtotal>\n/)) },
  {
    name: 'BR-CO-26 seller with no identifier at all',
    base: 'base',
    change: (invoice) => {
      delete invoice.seller.vatId;
      delete invoice.seller.identifiers;
      delete invoice.seller.legalRegistrationId;
    },
  },
  { name: 'BR-CL-01 unknown invoice type', base: 'base', change: (invoice) => { invoice.typeCode = '999'; } },
  { name: 'BR-CL-01 invoice type in a credit note', base: 'creditnote', edit: replace(/<cbc:CreditNoteTypeCode>381</, '<cbc:CreditNoteTypeCode>380<') },
  { name: 'BR-CL-04 unknown currency', base: 'base', edit: (xml) => xml.replaceAll('EUR<', 'QQQ<').replaceAll('"EUR"', '"QQQ"') },
  { name: 'BR-CL-05 unknown accounting currency', base: 'allowance', edit: (xml) => xml.replaceAll('SEK<', 'QQQ<').replaceAll('"SEK"', '"QQQ"') },
  { name: 'BR-CL-06 unknown VAT point date code', base: 'base', change: (invoice) => { invoice.vatPointDateCode = '99'; } },
  {
    name: 'BR-CL-07 unknown invoiced object scheme',
    base: 'allowance',
    change: (invoice) => {
      if (invoice.invoicedObjectIdentifier !== undefined) invoice.invoicedObjectIdentifier.schemeId = 'QQQ';
    },
  },
  { name: 'BR-CL-08 unknown note subject code', base: 'base', change: (invoice) => { invoice.notes = [{ note: '#QQQ#Hello' }]; } },
  {
    name: 'BR-CL-10 unknown buyer identifier scheme',
    base: 'base',
    change: (invoice) => {
      if (invoice.buyer.identifier !== undefined) invoice.buyer.identifier.schemeId = '9999';
    },
  },
  {
    name: 'BR-CL-11 unknown registration scheme',
    base: 'base',
    change: (invoice) => {
      if (invoice.buyer.legalRegistrationId !== undefined) invoice.buyer.legalRegistrationId.schemeId = '9999';
    },
  },
  {
    name: 'BR-CL-13 unknown classification scheme',
    base: 'base',
    change: (invoice) => {
      const [classification] = firstLine(invoice).item.classifications ?? [];
      if (classification !== undefined) classification.schemeId = 'QQ';
    },
  },
  { name: 'BR-CL-14 unknown country', base: 'base', change: (invoice) => { invoice.buyer.address.countryCode = 'QQ'; } },
  { name: 'BR-CL-15 unknown origin country', base: 'base', change: (invoice) => { firstLine(invoice).item.originCountry = 'QQ'; } },
  {
    name: 'BR-CL-16 unknown payment means',
    base: 'base',
    change: (invoice) => {
      if (invoice.paymentInstructions !== undefined) invoice.paymentInstructions.meansCode = '999';
    },
  },
  {
    name: 'BR-CL-17 unknown VAT category in the breakdown',
    base: 'base',
    edit: within('cac:TaxSubtotal', replace(/<cbc:ID>S<\/cbc:ID>/, '<cbc:ID>Q</cbc:ID>')),
  },
  { name: 'BR-CL-18 unknown VAT category on a line', base: 'base', change: (invoice) => { firstLine(invoice).vat.categoryCode = 'Q'; } },
  {
    name: 'BR-CL-19 unknown allowance reason code',
    base: 'allowance',
    change: (invoice) => {
      const [allowance] = invoice.allowances ?? [];
      if (allowance !== undefined) allowance.reasonCode = '999';
    },
  },
  {
    name: 'BR-CL-20 unknown charge reason code',
    base: 'allowance',
    change: (invoice) => {
      const [charge] = invoice.charges ?? [];
      if (charge !== undefined) charge.reasonCode = 'QQQ';
    },
  },
  {
    name: 'BR-CL-21 unknown standard item scheme',
    base: 'base',
    change: (invoice) => {
      const { standardId } = firstLine(invoice).item;
      if (standardId !== undefined) standardId.schemeId = '9999';
    },
  },
  {
    name: 'BR-CL-22 unknown VATEX code',
    base: 'exempt',
    change: (invoice) => {
      for (const breakdown of invoice.vatBreakdown) breakdown.exemptionReasonCode = 'VATEX-QQ';
    },
  },
  {
    name: 'BR-CL-22 lower-case VATEX code is accepted',
    base: 'exempt',
    change: (invoice) => {
      for (const breakdown of invoice.vatBreakdown) breakdown.exemptionReasonCode = 'vatex-eu-f';
    },
  },
  { name: 'BR-CL-23 unknown unit', base: 'base', change: (invoice) => { firstLine(invoice).unitCode = 'QQQ'; } },
  {
    name: 'BR-CL-24 attachment of a type not allowed',
    base: 'base',
    change: (invoice) => {
      invoice.supportingDocuments = [{ reference: 'D-1', attachment: { content: 'SGVsbG8=', mimeCode: 'text/plain', filename: 'hello.txt' } }];
    },
  },
  {
    name: 'BR-CL-25 unknown electronic address scheme',
    base: 'base',
    change: (invoice) => {
      if (invoice.seller.electronicAddress !== undefined) invoice.seller.electronicAddress.schemeId = '9999';
    },
  },
  {
    name: 'BR-CL-26 unknown delivery location scheme',
    base: 'base',
    change: (invoice) => {
      const location = invoice.delivery?.locationId;
      if (location !== undefined) location.schemeId = '9999';
    },
  },
  { name: 'BR-DEC-01 allowance amount', base: 'allowance', edit: within('cac:AllowanceCharge', threeDecimals('Amount')) },
  { name: 'BR-DEC-02 allowance base amount', base: 'eslog', edit: within('cac:AllowanceCharge', threeDecimals('BaseAmount')) },
  { name: 'BR-DEC-05 charge amount', base: 'base', edit: within('cac:AllowanceCharge', threeDecimals('Amount')) },
  {
    name: 'BR-DEC-06 charge base amount',
    base: 'allowance',
    change: (invoice) => {
      delete invoice.allowances;
      delete invoice.totals.allowanceTotal;
    },
    edit: within('cac:AllowanceCharge', threeDecimals('BaseAmount')),
  },
  { name: 'BR-DEC-09 line net total', base: 'base', edit: within('cac:LegalMonetaryTotal', threeDecimals('LineExtensionAmount')) },
  { name: 'BR-DEC-10 allowance total', base: 'allowance', edit: within('cac:LegalMonetaryTotal', threeDecimals('AllowanceTotalAmount')) },
  { name: 'BR-DEC-11 charge total', base: 'base', edit: within('cac:LegalMonetaryTotal', threeDecimals('ChargeTotalAmount')) },
  { name: 'BR-DEC-12 total without VAT', base: 'base', edit: within('cac:LegalMonetaryTotal', threeDecimals('TaxExclusiveAmount')) },
  { name: 'BR-DEC-13 VAT total', base: 'base', edit: within('cac:TaxTotal', threeDecimals('TaxAmount')) },
  { name: 'BR-DEC-14 total with VAT', base: 'base', edit: within('cac:LegalMonetaryTotal', threeDecimals('TaxInclusiveAmount')) },
  { name: 'BR-DEC-15 VAT total in accounting currency', base: 'allowance', edit: within('cac:TaxTotal', threeDecimals('TaxAmount'), 2) },
  { name: 'BR-DEC-16 paid amount', base: 'allowance', edit: within('cac:LegalMonetaryTotal', threeDecimals('PrepaidAmount')) },
  { name: 'BR-DEC-17 rounding amount', base: 'eslog', edit: within('cac:LegalMonetaryTotal', threeDecimals('PayableRoundingAmount')) },
  { name: 'BR-DEC-18 amount due', base: 'base', edit: within('cac:LegalMonetaryTotal', threeDecimals('PayableAmount')) },
  { name: 'BR-DEC-19 VAT taxable amount', base: 'base', edit: within('cac:TaxSubtotal', threeDecimals('TaxableAmount')) },
  { name: 'BR-DEC-20 VAT tax amount', base: 'base', edit: within('cac:TaxSubtotal', threeDecimals('TaxAmount')) },
  { name: 'BR-DEC-23 line net amount', base: 'base', edit: within('cac:InvoiceLine', threeDecimals('LineExtensionAmount')) },
  { name: 'BR-DEC-24 line allowance amount', base: 'eslog', edit: within('cac:InvoiceLine', within('cac:AllowanceCharge', threeDecimals('Amount'))) },
  { name: 'BR-DEC-25 line allowance base amount', base: 'eslog', edit: within('cac:InvoiceLine', within('cac:AllowanceCharge', threeDecimals('BaseAmount'))) },
  { name: 'BR-DEC-27 line charge amount', base: 'allowance', edit: within('cac:InvoiceLine', within('cac:AllowanceCharge', threeDecimals('Amount'), 2)) },
  { name: 'BR-DEC-28 line charge base amount', base: 'allowance', edit: within('cac:InvoiceLine', within('cac:AllowanceCharge', threeDecimals('BaseAmount'), 2)) },
  { name: 'BR-05 no currency code', base: 'base', edit: remove(/\t<cbc:DocumentCurrencyCode>[^<]*<\/cbc:DocumentCurrencyCode>\n/) },
  {
    name: 'BR-CO-19 empty invoicing period',
    base: 'base',
    edit: replace(/(\t<cbc:BuyerReference>[^<]*<\/cbc:BuyerReference>\n)/, '$1\t<cac:InvoicePeriod/>\n'),
  },
  {
    name: 'BR-CO-20 empty line period',
    base: 'base',
    edit: within('cac:InvoiceLine', replace(/(\t*<cbc:AccountingCost>[^<]*<\/cbc:AccountingCost>\n)/, '$1\t\t<cac:InvoicePeriod/>\n')),
  },
];

/** A VAT category, as the category mutants use it. */
interface CategorySetup {
  readonly prefix: string;
  readonly code: string;
  /** The rate on the line, allowance, charge and breakdown; none for O. */
  readonly rate?: string;
  /** The tax on the taxable amount of 95.00. */
  readonly tax: number;
  /** Whether the category needs a VAT exemption reason (BT-120). */
  readonly exempt: boolean;
  /** Whether the invoice must have no VAT identifiers (O). */
  readonly withoutVatIds?: boolean;
  /** The rate the -05 to -07 mutants write, which the category doesn't allow. */
  readonly wrongRate: string;
  /** -01 requires one breakdown ("one") or some breakdown ("some") when the category is used. */
  readonly breakdown: 'one' | 'some';
}

const CATEGORY_SETUPS: readonly CategorySetup[] = [
  { prefix: 'BR-S', code: 'S', rate: '25', tax: 2375, exempt: false, wrongRate: '0', breakdown: 'some' },
  { prefix: 'BR-Z', code: 'Z', rate: '0', tax: 0, exempt: false, wrongRate: '5', breakdown: 'one' },
  { prefix: 'BR-E', code: 'E', rate: '0', tax: 0, exempt: true, wrongRate: '5', breakdown: 'one' },
  { prefix: 'BR-AE', code: 'AE', rate: '0', tax: 0, exempt: true, wrongRate: '5', breakdown: 'one' },
  { prefix: 'BR-IC', code: 'K', rate: '0', tax: 0, exempt: true, wrongRate: '5', breakdown: 'one' },
  { prefix: 'BR-G', code: 'G', rate: '0', tax: 0, exempt: true, wrongRate: '5', breakdown: 'one' },
  { prefix: 'BR-O', code: 'O', tax: 0, exempt: true, withoutVatIds: true, wrongRate: '5', breakdown: 'one' },
  { prefix: 'BR-AF', code: 'L', rate: '7', tax: 665, exempt: false, wrongRate: '-1', breakdown: 'some' },
  { prefix: 'BR-AG', code: 'M', rate: '7', tax: 665, exempt: false, wrongRate: '-1', breakdown: 'some' },
];

/** An invoice that uses one VAT category throughout: a line of 100.00, an allowance of 10.00 and a charge of 5.00. */
function categoryInvoice(base: Invoice, setup: CategorySetup, code = setup.code): Invoice {
  const invoice = structuredClone(base);
  const rate = setup.rate === undefined ? {} : { rate: setup.rate };
  const vatRate = setup.rate === undefined ? {} : { vatRate: setup.rate };
  invoice.lines = [{ id: '1', quantity: '1', unitCode: 'C62', netAmount: 10_000, price: { netPrice: '100' }, vat: { categoryCode: code, ...rate }, item: { name: 'Item' } }];
  invoice.allowances = [{ amount: 1_000, vatCategoryCode: code, ...vatRate, reason: 'Discount' }];
  invoice.charges = [{ amount: 500, vatCategoryCode: code, ...vatRate, reason: 'Freight' }];
  invoice.vatBreakdown = [{ taxableAmount: 9_500, taxAmount: setup.tax, categoryCode: code, ...rate, ...(setup.exempt ? { exemptionReason: 'Exempt' } : {}) }];
  invoice.totals = { lineNetTotal: 10_000, allowanceTotal: 1_000, chargeTotal: 500, totalWithoutVat: 9_500, vatTotal: setup.tax, totalWithVat: 9_500 + setup.tax, amountDue: 9_500 + setup.tax };
  if (setup.withoutVatIds === true) {
    delete invoice.seller.vatId;
    delete invoice.buyer.vatId;
  }
  return invoice;
}

function firstBreakdown(invoice: Invoice): Invoice['vatBreakdown'][number] {
  const [breakdown] = invoice.vatBreakdown;
  if (breakdown === undefined) throw new Error('No VAT breakdown.');
  return breakdown;
}

/** Mutants breaking each VAT category's rules, from a clean invoice in that category. */
function categoryDocuments(base: Invoice): CorpusDocument[] {
  const documents: CorpusDocument[] = [];
  const add = (name: string, invoice: Invoice): void => {
    documents.push({ name: `category-${name.replace(/[^A-Za-z0-9]+/g, '-')}`, xml: writeUbl(invoice).xml });
  };
  for (const setup of CATEGORY_SETUPS) {
    const clean = categoryInvoice(base, setup);
    add(`${setup.prefix} clean`, clean);

    const breakdown = structuredClone(clean);
    if (setup.breakdown === 'one') breakdown.vatBreakdown.push(structuredClone(firstBreakdown(breakdown)));
    else breakdown.vatBreakdown = [{ taxableAmount: 9_500, taxAmount: 0, categoryCode: 'Z', rate: '0' }];
    add(`${setup.prefix}-01 breakdown`, breakdown);

    const identifiers = structuredClone(clean);
    if (setup.withoutVatIds === true) identifiers.seller.vatId = 'SE123456789001';
    else {
      delete identifiers.seller.vatId;
      delete identifiers.seller.taxRegistrationId;
    }
    add(`${setup.prefix}-02 to 04 identifiers`, identifiers);

    const rates = structuredClone(clean);
    firstLine(rates).vat.rate = setup.wrongRate;
    for (const item of [...(rates.allowances ?? []), ...(rates.charges ?? [])]) item.vatRate = setup.wrongRate;
    add(`${setup.prefix}-05 to 07 rates`, rates);

    const taxable = structuredClone(clean);
    firstBreakdown(taxable).taxableAmount += 500;
    add(`${setup.prefix}-08 taxable amount`, taxable);

    const tax = structuredClone(clean);
    firstBreakdown(tax).taxAmount += 500;
    add(`${setup.prefix}-09 tax amount`, tax);

    const exemption = structuredClone(clean);
    if (setup.exempt) delete firstBreakdown(exemption).exemptionReason;
    else firstBreakdown(exemption).exemptionReason = 'Exempt';
    add(`${setup.prefix}-10 exemption reason`, exemption);
  }

  const standard = CATEGORY_SETUPS[0];
  const notSubject = CATEGORY_SETUPS.find((setup) => setup.code === 'O');
  const intraCommunity = CATEGORY_SETUPS.find((setup) => setup.code === 'K');
  if (standard === undefined || notSubject === undefined || intraCommunity === undefined) throw new Error('Missing category setups.');

  // Not subject to VAT, with standard rated lines, allowances, charges and breakdown besides.
  const mixed = categoryInvoice(base, notSubject);
  const standardPart = categoryInvoice(base, standard);
  mixed.lines.push({ ...firstLine(standardPart), id: '2' });
  mixed.allowances = [...(mixed.allowances ?? []), ...(standardPart.allowances ?? [])];
  mixed.charges = [...(mixed.charges ?? []), ...(standardPart.charges ?? [])];
  mixed.vatBreakdown.push(firstBreakdown(standardPart));
  add('BR-O-11 to 14 other categories', mixed);

  const undated = categoryInvoice(base, intraCommunity);
  if (undated.delivery !== undefined) delete undated.delivery.actualDeliveryDate;
  add('BR-IC-11 no delivery date', undated);

  const nowhere = categoryInvoice(base, intraCommunity);
  if (nowhere.delivery !== undefined) delete nowhere.delivery.address;
  add('BR-IC-12 no delivery country', nowhere);

  // Split payment (B) outside Italy, and next to standard rated lines.
  add('BR-B-01 split payment outside Italy', categoryInvoice(base, { ...standard, prefix: 'BR-B', tax: 2_375 }, 'B'));
  const splitAndStandard = categoryInvoice(base, { ...standard, prefix: 'BR-B' }, 'B');
  splitAndStandard.lines.push({ ...firstLine(categoryInvoice(base, standard)), id: '2' });
  add('BR-B-02 split payment with standard rate', splitAndStandard);
  return documents;
}

/** Every corpus document, in a stable order. */
export function corpus(): CorpusDocument[] {
  const documents: CorpusDocument[] = [];
  for (const file of PEPPOL_EXAMPLES) documents.push({ name: `peppol-${file.replace(/\.xml$/, '')}`, xml: readFileSync(new URL(file, PEPPOL_FOLDER), 'utf8') });
  for (const folder of ['fixtures/ubl/', 'fixtures/ubl-from-eslog/']) {
    for (const file of xmlFiles(folder)) documents.push({ name: `golden-${file.replace(/\.xml$/, '')}`, xml: read(folder + file) });
  }
  const invoices = bases();
  for (const mutant of MUTANTS) {
    const base = invoices.get(mutant.base);
    if (base === undefined) throw new Error(`Unknown base ${mutant.base}.`);
    const invoice = structuredClone(base);
    mutant.change?.(invoice);
    const { xml } = writeUbl(invoice);
    documents.push({ name: `mutant-${mutant.name.replace(/[^A-Za-z0-9]+/g, '-')}`, xml: mutant.edit === undefined ? xml : mutant.edit(xml) });
  }
  const base = invoices.get('base');
  if (base === undefined) throw new Error('No base invoice.');
  documents.push(...categoryDocuments(base));
  return documents;
}

/** Model-level mutants whose fault e-SLOG can't carry, so their e-SLOG version isn't broken. */
const NOT_IN_ESLOG: Readonly<Record<string, string>> = {
  'BR-CL-06 unknown VAT point date code': 'e-SLOG writes BT-8 as a date qualifier, so an unknown code reads back as a date outside the mapping (info).',
  'BR-CL-07 unknown invoiced object scheme': 'e-SLOG always writes the invoiced object identifier with scheme ATS; the writer warns.',
  'BR-CL-08 unknown note subject code': "The #code# prefix is UBL's way of writing a note's subject code; in e-SLOG it is plain note text.",
  'BR-CL-11 unknown registration scheme': 'e-SLOG always writes legal registration identifiers with scheme 0199; the writer warns.',
  'BR-CL-24 attachment of a type not allowed': 'e-SLOG has no supporting documents; the writer warns.',
};

/**
 * The model-level mutants written as e-SLOG instead of UBL, for validating broken e-SLOG. Mutants
 * that edit the UBL XML have no e-SLOG version, and neither do those in NOT_IN_ESLOG.
 */
export function eslogCorpus(): CorpusDocument[] {
  const invoices = bases();
  const unknown = Object.keys(NOT_IN_ESLOG).filter((name) => !MUTANTS.some((mutant) => mutant.name === name));
  if (unknown.length > 0) throw new Error(`NOT_IN_ESLOG names unknown mutants: ${unknown.join(', ')}.`);
  const representable = MUTANTS.filter((mutant) => mutant.change !== undefined && mutant.edit === undefined && !Object.hasOwn(NOT_IN_ESLOG, mutant.name));
  return representable.map((mutant) => {
    const base = invoices.get(mutant.base);
    if (base === undefined) throw new Error(`Unknown base ${mutant.base}.`);
    const invoice = structuredClone(base);
    // As a conversion does: Peppol's process control doesn't fit e-SLOG (BT-23 is a short code there).
    delete invoice.processControl;
    mutant.change?.(invoice);
    return { name: `eslog-${mutant.name.replace(/[^A-Za-z0-9]+/g, '-')}`, xml: writeEslog(invoice, { messageReference: 'M-1' }).xml };
  });
}
