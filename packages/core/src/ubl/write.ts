import type { Invoice } from '../model/invoice.ts';
import type { WriteResult, WriteWarning } from '../model/issues.ts';
import { isLei } from '../model/lei.ts';
import { formatCents, subtractDecimals } from '../model/money.ts';
import { el, element, serialize, type XmlChild, type XmlElement } from '../xml/writer.ts';

// Writes an invoice as a Peppol BIS Billing 3.0 UBL Invoice or CreditNote. Placement follows the
// Peppol syntax binding (structure/syntax/ubl-invoice.xml and ubl-creditnote.xml in the Peppol BIS
// release, github.com/OpenPEPPOL/peppol-bis-invoice-3); element order follows the UBL 2.1 schemas in
// docs/sources/ubl-2.1/. The Peppol code lists cited below are in the same release, under structure/codelist/.

export const UBL_NAMESPACES = {
  Invoice: 'urn:oasis:names:specification:ubl:schema:xsd:Invoice-2',
  CreditNote: 'urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2',
  cac: 'urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2',
  cbc: 'urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2',
} as const;

/** Peppol BIS Billing 3.0's specification identifier (BT-24) and business process 01 (BT-23). */
export const PEPPOL_SPECIFICATION_IDENTIFIER = 'urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0';
export const PEPPOL_BUSINESS_PROCESS = 'urn:fdc:peppol.eu:2017:poacc:billing:01:1.0';

/** Document types written as a CreditNote: Peppol's UNTDID 1001 subset in structure/codelist/UNCL1001-cn.xml. */
export const CREDIT_NOTE_TYPES: ReadonlySet<string> = new Set(['81', '83', '381', '396', '532']);

/**
 * EN 16931's UBL binding writes a note subject code (BT-21) in front of the note as #CODE#, with a
 * code from UNTDID 4451. Peppol doesn't use it, but other senders may, so the reader splits it off.
 */
export const NOTE_SUBJECT = /^#([A-Z]{3})#([\s\S]*)$/;

/** ICD 0199 is the Legal Entity Identifier (structure/codelist/icd.xml). */
const LEI_SCHEME = '0199';
/** UNTDID 1001 codes for an additional document reference: invoiced object (BT-18) and, in a credit note, project (BT-11). */
const INVOICED_OBJECT = '130';
const PROJECT = '50';
/** cac:CardAccount requires a card network that EN 16931 has no term for; NA is the syntax binding's example value. */
const UNKNOWN_CARD_NETWORK = 'NA';
/** cac:OrderReference requires an ID; the binding says to write NA when only a sales order reference (BT-14) is given. */
const NO_PURCHASE_ORDER = 'NA';

export type UblDocumentKind = 'Invoice' | 'CreditNote';

type Line = Invoice['lines'][number];
type Address = Invoice['seller']['address'];
type Contact = NonNullable<Invoice['seller']['contact']>;
type SchemedId = { readonly id: string; readonly schemeId?: string | undefined };

/** A cbc element with its value, or nothing when the value is absent. Absent attributes are left out. */
function cbc(name: string, value: string | undefined, attributes: Readonly<Record<string, string | undefined>> = {}): XmlElement | undefined {
  if (value === undefined) return undefined;
  const present = Object.entries(attributes).filter((entry): entry is [string, string] => entry[1] !== undefined);
  return element(`cbc:${name}`, Object.fromEntries(present), value);
}

function cac(name: string, ...children: XmlChild[]): XmlElement {
  return el(`cac:${name}`, ...children);
}

/** A cac element, or nothing when none of its children is present. */
function optionalCac(name: string, ...children: XmlChild[]): XmlElement | undefined {
  const written = cac(name, ...children);
  return written.children.length === 0 ? undefined : written;
}

function vatScheme(): XmlElement {
  return cac('TaxScheme', cbc('ID', 'VAT'));
}

function taxCategory(name: string, category: string, rate: string | undefined, reasonCode?: string, reason?: string): XmlElement {
  return cac(
    name,
    cbc('ID', category),
    cbc('Percent', rate),
    cbc('TaxExemptionReasonCode', reasonCode),
    cbc('TaxExemptionReason', reason),
    vatScheme(),
  );
}

function address(name: 'PostalAddress' | 'Address', value: Address): XmlElement {
  return cac(
    name,
    cbc('StreetName', value.line1),
    cbc('AdditionalStreetName', value.line2),
    cbc('CityName', value.city),
    cbc('PostalZone', value.postCode),
    cbc('CountrySubentity', value.countrySubdivision),
    value.line3 !== undefined && cac('AddressLine', cbc('Line', value.line3)),
    cac('Country', cbc('IdentificationCode', value.countryCode)),
  );
}

function contact(value: Contact | undefined): XmlChild {
  return value !== undefined && optionalCac('Contact', cbc('Name', value.point), cbc('Telephone', value.telephone), cbc('ElectronicMail', value.email));
}

function schemedId(name: string, id: SchemedId | undefined): XmlElement | undefined {
  return id === undefined ? undefined : cbc(name, id.id, { schemeID: id.schemeId });
}

function hasValues(value: object | undefined): boolean {
  return value !== undefined && Object.values(value).some((item: unknown) => item !== undefined && !(Array.isArray(item) && item.length === 0));
}

class Writer {
  readonly warnings: WriteWarning[] = [];
  private readonly kind: UblDocumentKind;
  private readonly currency: string;

  constructor(kind: UblDocumentKind, currency: string) {
    this.kind = kind;
    this.currency = currency;
  }

  warn(warning: WriteWarning): void {
    this.warnings.push(warning);
  }

  amount(name: string, cents: number | undefined): XmlElement | undefined {
    return cents === undefined ? undefined : cbc(name, formatCents(cents), { currencyID: this.currency });
  }

  /** A legal registration identifier. Slovenian invoices give the registration number scheme 0199, which means an LEI. */
  legalRegistration(term: string, field: string, id: SchemedId | undefined): XmlElement | undefined {
    if (id?.schemeId !== LEI_SCHEME || isLei(id.id)) return schemedId('CompanyID', id);
    this.warn({
      term,
      message:
        'Scheme 0199 means a Legal Entity Identifier (LEI), and this identifier is not one, so it is written without a scheme. Slovenian e-SLOG invoices give the registration number (matična številka) this scheme.',
      field,
      value: id.id,
    });
    return cbc('CompanyID', id.id);
  }

  /** Peppol allows one invoice note (BT-22) and no note subject code (BT-21). */
  notes(notes: Invoice['notes']): XmlChild {
    const all = notes ?? [];
    if (all.length === 0) return undefined;
    // One warning for all codes: Slovenian invoices often carry a dozen notes, each with a code.
    const codes = all.flatMap((note) => (note.subjectCode === undefined ? [] : [note.subjectCode]));
    if (codes.length > 0) {
      this.warn({
        term: 'BT-21',
        message: 'Peppol does not use invoice note subject codes, so they are not written. The value lists them, one per line.',
        field: 'notes',
        value: codes.join('\n'),
      });
    }
    if (all.length > 1) {
      this.warn({ term: 'BT-22', message: 'Peppol allows one invoice note, so the notes are written as one, separated by line breaks.', field: 'notes' });
    }
    const text = all.map((note) => note.note).join('\n');
    const lookalike = NOTE_SUBJECT.exec(text)?.[1];
    if (lookalike !== undefined) {
      this.warn({
        term: 'BT-22',
        message: 'The note starts the way UBL writes a note subject code (#CODE#), so a reader may take that part for one.',
        field: 'notes.0.note',
        value: `#${lookalike}#`,
      });
    }
    return cbc('Note', text);
  }

  slovenianExtensions(invoice: Invoice): void {
    const { si } = invoice;
    const notCarried = (term: string, what: string, field: string): void => {
      this.warn({ term, message: `UBL has no place for ${what}, so it is not written.`, field });
    };
    if (hasValues(si?.routing)) notCarried('NBG-01', 'the Slovenian routing data (receiving bank account and buyer tax number)', 'si.routing');
    if (hasValues(si?.fiscalVerification)) notCarried('NBG-02', 'the Slovenian fiscal verification data', 'si.fiscalVerification');
    if (hasValues(si?.paymentAutomation)) notCarried('NBG-04', 'the Slovenian payment method and purpose', 'si.paymentAutomation');
    if (si?.article76a !== undefined && si.article76a.length > 0) {
      notCarried('NBG-05', 'the Slovenian VAT breakdown under Article 76a', 'si.article76a');
    }
    invoice.lines.forEach((line, index) => {
      if (hasValues(line.si)) notCarried('NBG-03', 'the Slovenian line amounts with VAT and line VAT amounts', `lines.${index}.si`);
    });
  }

  supplier(invoice: Invoice): XmlElement {
    const { seller } = invoice;
    const creditorId = invoice.paymentInstructions?.directDebit?.creditorId;
    return cac(
      'AccountingSupplierParty',
      cac(
        'Party',
        schemedId('EndpointID', seller.electronicAddress),
        ...(seller.identifiers ?? []).map((id) => cac('PartyIdentification', schemedId('ID', id))),
        // The bank assigned creditor identifier (BT-90) is a seller identifier with scheme SEPA.
        creditorId !== undefined && cac('PartyIdentification', cbc('ID', creditorId, { schemeID: 'SEPA' })),
        seller.tradingName !== undefined && cac('PartyName', cbc('Name', seller.tradingName)),
        address('PostalAddress', seller.address),
        seller.vatId !== undefined && cac('PartyTaxScheme', cbc('CompanyID', seller.vatId), vatScheme()),
        // Any tax scheme other than VAT marks the tax registration identifier; Peppol's examples use TAX.
        seller.taxRegistrationId !== undefined && cac('PartyTaxScheme', cbc('CompanyID', seller.taxRegistrationId), cac('TaxScheme', cbc('ID', 'TAX'))),
        cac(
          'PartyLegalEntity',
          cbc('RegistrationName', seller.name),
          this.legalRegistration('BT-30-1', 'seller.legalRegistrationId.schemeId', seller.legalRegistrationId),
          cbc('CompanyLegalForm', seller.additionalLegalInfo),
        ),
        contact(seller.contact),
      ),
    );
  }

  customer(invoice: Invoice): XmlElement {
    const { buyer } = invoice;
    return cac(
      'AccountingCustomerParty',
      cac(
        'Party',
        schemedId('EndpointID', buyer.electronicAddress),
        buyer.identifier !== undefined && cac('PartyIdentification', schemedId('ID', buyer.identifier)),
        buyer.tradingName !== undefined && cac('PartyName', cbc('Name', buyer.tradingName)),
        address('PostalAddress', buyer.address),
        buyer.vatId !== undefined && cac('PartyTaxScheme', cbc('CompanyID', buyer.vatId), vatScheme()),
        cac(
          'PartyLegalEntity',
          cbc('RegistrationName', buyer.name),
          this.legalRegistration('BT-47-1', 'buyer.legalRegistrationId.schemeId', buyer.legalRegistrationId),
        ),
        contact(buyer.contact),
      ),
    );
  }

  otherParties(invoice: Invoice): XmlChild[] {
    const { payee, taxRepresentative, delivery } = invoice;
    return [
      payee !== undefined &&
        cac(
          'PayeeParty',
          payee.identifier !== undefined && cac('PartyIdentification', schemedId('ID', payee.identifier)),
          cac('PartyName', cbc('Name', payee.name)),
          payee.legalRegistrationId !== undefined &&
            cac('PartyLegalEntity', this.legalRegistration('BT-61-1', 'payee.legalRegistrationId.schemeId', payee.legalRegistrationId)),
        ),
      taxRepresentative !== undefined &&
        cac(
          'TaxRepresentativeParty',
          cac('PartyName', cbc('Name', taxRepresentative.name)),
          address('PostalAddress', taxRepresentative.address),
          cac('PartyTaxScheme', cbc('CompanyID', taxRepresentative.vatId), vatScheme()),
        ),
      delivery !== undefined &&
        optionalCac(
          'Delivery',
          cbc('ActualDeliveryDate', delivery.actualDeliveryDate),
          optionalCac('DeliveryLocation', schemedId('ID', delivery.locationId), delivery.address !== undefined && address('Address', delivery.address)),
          delivery.partyName !== undefined && cac('DeliveryParty', cac('PartyName', cbc('Name', delivery.partyName))),
        ),
    ];
  }

  /** One cac:PaymentMeans per payment account (BG-17), each repeating the payment means and reference. */
  paymentMeans(invoice: Invoice): XmlElement[] {
    const payment = invoice.paymentInstructions;
    // A credit note has no cbc:DueDate; its payment due date sits in each cac:PaymentMeans.
    const dueDate = this.kind === 'CreditNote' ? invoice.dueDate : undefined;
    if (payment === undefined) {
      if (dueDate !== undefined) {
        this.warn({
          term: 'BT-9',
          message: 'A UBL credit note keeps the payment due date with the payment instructions, and this one has none, so the date is not written.',
          field: 'dueDate',
          value: dueDate,
        });
      }
      return [];
    }
    const card = payment.paymentCard;
    const debit = payment.directDebit;
    const transfers = payment.creditTransfers ?? [];
    return (transfers.length === 0 ? [undefined] : transfers).map((transfer, index) =>
      cac(
        'PaymentMeans',
        cbc('PaymentMeansCode', payment.meansCode, { name: payment.meansText }),
        cbc('PaymentDueDate', dueDate),
        cbc('PaymentID', payment.remittanceInformation),
        index === 0 &&
          card !== undefined &&
          cac('CardAccount', cbc('PrimaryAccountNumberID', card.primaryAccountNumber), cbc('NetworkID', UNKNOWN_CARD_NETWORK), cbc('HolderName', card.holderName)),
        transfer !== undefined &&
          cac(
            'PayeeFinancialAccount',
            cbc('ID', transfer.accountId),
            cbc('Name', transfer.accountName),
            transfer.serviceProviderId !== undefined && cac('FinancialInstitutionBranch', cbc('ID', transfer.serviceProviderId)),
          ),
        index === 0 &&
          debit !== undefined &&
          optionalCac(
            'PaymentMandate',
            cbc('ID', debit.mandateReference),
            debit.debitedAccountId !== undefined && cac('PayerFinancialAccount', cbc('ID', debit.debitedAccountId)),
          ),
      ),
    );
  }

  allowanceCharge(
    charge: boolean,
    value: { amount: number; baseAmount?: number | undefined; percentage?: string | undefined; reason?: string | undefined; reasonCode?: string | undefined },
    vat?: XmlElement,
  ): XmlElement {
    return cac(
      'AllowanceCharge',
      cbc('ChargeIndicator', String(charge)),
      cbc('AllowanceChargeReasonCode', value.reasonCode),
      cbc('AllowanceChargeReason', value.reason),
      cbc('MultiplierFactorNumeric', value.percentage),
      this.amount('Amount', value.amount),
      this.amount('BaseAmount', value.baseAmount),
      vat,
    );
  }

  taxTotals(invoice: Invoice): XmlElement[] {
    const { totals, vatBreakdown } = invoice;
    let vatTotal = totals.vatTotal;
    if (vatTotal === undefined) {
      vatTotal = vatBreakdown.reduce((sum, breakdown) => sum + breakdown.taxAmount, 0);
      this.warn({
        term: 'BT-110',
        message: 'UBL requires the invoice total VAT amount, so it is written as the sum of the VAT breakdown tax amounts (BR-CO-14).',
        field: 'totals.vatTotal',
      });
    }
    const written = [
      cac(
        'TaxTotal',
        this.amount('TaxAmount', vatTotal),
        ...vatBreakdown.map((breakdown) =>
          cac(
            'TaxSubtotal',
            this.amount('TaxableAmount', breakdown.taxableAmount),
            this.amount('TaxAmount', breakdown.taxAmount),
            taxCategory('TaxCategory', breakdown.categoryCode, breakdown.rate, breakdown.exemptionReasonCode, breakdown.exemptionReason),
          ),
        ),
      ),
    ];
    const accountingTotal = totals.vatTotalInAccountingCurrency;
    if (accountingTotal !== undefined && invoice.vatAccountingCurrencyCode === undefined) {
      this.warn({
        term: 'BT-111',
        message: 'The VAT total in accounting currency needs its currency (BT-6) in UBL, and none is given, so it is not written.',
        field: 'totals.vatTotalInAccountingCurrency',
      });
    } else if (accountingTotal !== undefined && invoice.vatAccountingCurrencyCode !== undefined) {
      written.push(cac('TaxTotal', cbc('TaxAmount', formatCents(accountingTotal), { currencyID: invoice.vatAccountingCurrencyCode })));
    }
    return written;
  }

  price(line: Line, index: number): XmlElement {
    const { price } = line;
    if (price.baseQuantityUnitCode !== undefined && price.baseQuantity === undefined) {
      this.warn({
        term: 'BT-150',
        message: 'UBL writes the price base quantity unit on the base quantity, and no base quantity is given, so the unit is not written.',
        field: `lines.${index}.price.baseQuantityUnitCode`,
        value: price.baseQuantityUnitCode,
      });
    }
    let discount = price.discount;
    if (discount === undefined && price.grossPrice !== undefined) {
      discount = subtractDecimals(price.grossPrice, price.netPrice);
      this.warn({
        term: 'BT-147',
        message: 'UBL writes the gross price with a price discount, and none is given, so the discount is written as the gross price minus the net price.',
        field: `lines.${index}.price.discount`,
        value: discount,
      });
    }
    return cac(
      'Price',
      cbc('PriceAmount', price.netPrice, { currencyID: this.currency }),
      cbc('BaseQuantity', price.baseQuantity, { unitCode: price.baseQuantityUnitCode }),
      discount !== undefined &&
        cac(
          'AllowanceCharge',
          cbc('ChargeIndicator', 'false'),
          cbc('Amount', discount, { currencyID: this.currency }),
          cbc('BaseAmount', price.grossPrice, { currencyID: this.currency }),
        ),
    );
  }

  line(line: Line, index: number): XmlElement {
    const { item } = line;
    const invoice = this.kind === 'Invoice';
    return cac(
      invoice ? 'InvoiceLine' : 'CreditNoteLine',
      cbc('ID', line.id),
      cbc('Note', line.note),
      cbc(invoice ? 'InvoicedQuantity' : 'CreditedQuantity', line.quantity, { unitCode: line.unitCode }),
      this.amount('LineExtensionAmount', line.netAmount),
      cbc('AccountingCost', line.buyerAccountingReference),
      line.period !== undefined && optionalCac('InvoicePeriod', cbc('StartDate', line.period.startDate), cbc('EndDate', line.period.endDate)),
      line.purchaseOrderLineReference !== undefined && cac('OrderLineReference', cbc('LineID', line.purchaseOrderLineReference)),
      line.objectIdentifier !== undefined &&
        cac('DocumentReference', schemedId('ID', line.objectIdentifier), cbc('DocumentTypeCode', INVOICED_OBJECT)),
      ...(line.allowances ?? []).map((allowance) => this.allowanceCharge(false, allowance)),
      ...(line.charges ?? []).map((charge) => this.allowanceCharge(true, charge)),
      cac(
        'Item',
        cbc('Description', item.description),
        cbc('Name', item.name),
        item.buyerId !== undefined && cac('BuyersItemIdentification', cbc('ID', item.buyerId)),
        item.sellerId !== undefined && cac('SellersItemIdentification', cbc('ID', item.sellerId)),
        item.standardId !== undefined && cac('StandardItemIdentification', schemedId('ID', item.standardId)),
        item.originCountry !== undefined && cac('OriginCountry', cbc('IdentificationCode', item.originCountry)),
        ...(item.classifications ?? []).map((classification) =>
          cac(
            'CommodityClassification',
            cbc('ItemClassificationCode', classification.id, { listID: classification.schemeId, listVersionID: classification.schemeVersion }),
          ),
        ),
        taxCategory('ClassifiedTaxCategory', line.vat.categoryCode, line.vat.rate),
        ...(item.attributes ?? []).map((attribute) => cac('AdditionalItemProperty', cbc('Name', attribute.name), cbc('Value', attribute.value))),
      ),
      this.price(line, index),
    );
  }

  references(invoice: Invoice): XmlChild[] {
    const invoiceKind = this.kind === 'Invoice';
    const orderId = invoice.purchaseOrderReference ?? (invoice.salesOrderReference === undefined ? undefined : NO_PURCHASE_ORDER);
    const originator = invoice.tenderOrLotReference !== undefined && cac('OriginatorDocumentReference', cbc('ID', invoice.tenderOrLotReference));
    const contract = invoice.contractReference !== undefined && cac('ContractDocumentReference', cbc('ID', invoice.contractReference));
    const additional = [
      invoice.invoicedObjectIdentifier !== undefined &&
        cac('AdditionalDocumentReference', schemedId('ID', invoice.invoicedObjectIdentifier), cbc('DocumentTypeCode', INVOICED_OBJECT)),
      // A credit note has no cac:ProjectReference, so the project is a document reference with code 50.
      !invoiceKind &&
        invoice.projectReference !== undefined &&
        cac('AdditionalDocumentReference', cbc('ID', invoice.projectReference), cbc('DocumentTypeCode', PROJECT)),
      ...(invoice.supportingDocuments ?? []).map((document) =>
        cac(
          'AdditionalDocumentReference',
          cbc('ID', document.reference),
          cbc('DocumentDescription', document.description),
          optionalCac(
            'Attachment',
            document.attachment !== undefined &&
              cbc('EmbeddedDocumentBinaryObject', document.attachment.content, {
                mimeCode: document.attachment.mimeCode,
                filename: document.attachment.filename,
              }),
            document.externalLocation !== undefined && cac('ExternalReference', cbc('URI', document.externalLocation)),
          ),
        ),
      ),
    ];
    return [
      orderId !== undefined && cac('OrderReference', cbc('ID', orderId), cbc('SalesOrderID', invoice.salesOrderReference)),
      ...(invoice.precedingInvoices ?? []).map((preceding) =>
        cac('BillingReference', cac('InvoiceDocumentReference', cbc('ID', preceding.number), cbc('IssueDate', preceding.issueDate))),
      ),
      invoice.despatchAdviceReference !== undefined && cac('DespatchDocumentReference', cbc('ID', invoice.despatchAdviceReference)),
      invoice.receivingAdviceReference !== undefined && cac('ReceiptDocumentReference', cbc('ID', invoice.receivingAdviceReference)),
      // The two documents order these references differently.
      ...(invoiceKind
        ? [originator, contract, ...additional, invoice.projectReference !== undefined && cac('ProjectReference', cbc('ID', invoice.projectReference))]
        : [contract, ...additional, originator]),
    ];
  }

  document(invoice: Invoice): XmlElement {
    const invoiceKind = this.kind === 'Invoice';
    const control = invoice.processControl;
    const { totals } = invoice;
    this.slovenianExtensions(invoice);
    if (control !== undefined && control.businessProcessType === undefined) {
      this.warn({
        term: 'BT-23',
        message: "Peppol requires a business process type, and none is given, so Peppol's billing process 01 is written.",
        field: 'processControl.businessProcessType',
      });
    }
    return element(
      this.kind,
      { xmlns: UBL_NAMESPACES[this.kind], 'xmlns:cac': UBL_NAMESPACES.cac, 'xmlns:cbc': UBL_NAMESPACES.cbc },
      cbc('CustomizationID', control?.specificationIdentifier ?? PEPPOL_SPECIFICATION_IDENTIFIER),
      cbc('ProfileID', control?.businessProcessType ?? PEPPOL_BUSINESS_PROCESS),
      cbc('ID', invoice.number),
      cbc('IssueDate', invoice.issueDate),
      ...(invoiceKind
        ? [cbc('DueDate', invoice.dueDate), cbc('InvoiceTypeCode', invoice.typeCode), this.notes(invoice.notes), cbc('TaxPointDate', invoice.vatPointDate)]
        : [cbc('TaxPointDate', invoice.vatPointDate), cbc('CreditNoteTypeCode', invoice.typeCode), this.notes(invoice.notes)]),
      cbc('DocumentCurrencyCode', invoice.currencyCode),
      cbc('TaxCurrencyCode', invoice.vatAccountingCurrencyCode),
      cbc('AccountingCost', invoice.buyerAccountingReference),
      cbc('BuyerReference', invoice.buyerReference),
      optionalCac(
        'InvoicePeriod',
        cbc('StartDate', invoice.invoicingPeriod?.startDate),
        cbc('EndDate', invoice.invoicingPeriod?.endDate),
        cbc('DescriptionCode', invoice.vatPointDateCode),
      ),
      ...this.references(invoice),
      this.supplier(invoice),
      this.customer(invoice),
      ...this.otherParties(invoice),
      ...this.paymentMeans(invoice),
      invoice.paymentTerms !== undefined && cac('PaymentTerms', cbc('Note', invoice.paymentTerms)),
      ...(invoice.allowances ?? []).map((allowance) =>
        this.allowanceCharge(false, allowance, taxCategory('TaxCategory', allowance.vatCategoryCode, allowance.vatRate)),
      ),
      ...(invoice.charges ?? []).map((charge) => this.allowanceCharge(true, charge, taxCategory('TaxCategory', charge.vatCategoryCode, charge.vatRate))),
      ...this.taxTotals(invoice),
      cac(
        'LegalMonetaryTotal',
        this.amount('LineExtensionAmount', totals.lineNetTotal),
        this.amount('TaxExclusiveAmount', totals.totalWithoutVat),
        this.amount('TaxInclusiveAmount', totals.totalWithVat),
        this.amount('AllowanceTotalAmount', totals.allowanceTotal),
        this.amount('ChargeTotalAmount', totals.chargeTotal),
        this.amount('PrepaidAmount', totals.paidAmount),
        this.amount('PayableRoundingAmount', totals.roundingAmount),
        this.amount('PayableAmount', totals.amountDue),
      ),
      ...invoice.lines.map((line, index) => this.line(line, index)),
    );
  }
}

/** Whether an invoice is written as a UBL Invoice or CreditNote, by its type code (BT-3). */
export function ublDocumentKind(invoice: Invoice): UblDocumentKind {
  return CREDIT_NOTE_TYPES.has(invoice.typeCode) ? 'CreditNote' : 'Invoice';
}

/**
 * Writes an invoice as Peppol BIS Billing 3.0 UBL. The model's process control (BT-23/24) is
 * written as given, or Peppol's when there is none; a conversion from another syntax drops that
 * syntax's process control first. Anything UBL cannot carry is reported in `warnings`.
 */
export function writeUbl(invoice: Invoice): WriteResult {
  const writer = new Writer(ublDocumentKind(invoice), invoice.currencyCode);
  const root = writer.document(invoice);
  return { xml: serialize(root), warnings: writer.warnings };
}
