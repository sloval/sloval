import { CREDIT_NOTE_TYPE_CODES } from '../model/document-types.ts';
import { decimalCompare, parseDecimal } from '../model/decimal.ts';
import type { Invoice } from '../model/invoice.ts';
import { checkIban, formatIban } from '../payment/iban.ts';
import type { PaymentProblem } from '../payment/problems.ts';
import { checkReference, formatReference } from '../payment/reference.ts';
import { invoiceUpnQr, type InvoiceUpnQrOptions } from '../upn/invoice.ts';
import { upnQrSymbol, type QrSymbol } from '../upn/qr-code.ts';
import { formatDate, formatDateTime, formatMoney, formatNumber, formatPercent, formatPrice, LANGUAGES, type Language } from './format.ts';
import { codeText, label, PAYMENT_MEANS, UNITS, VAT_CATEGORIES, type LabelKey } from './labels.ts';

// What a rendered invoice shows, in its language and formatted, before any layout: the HTML and PDF
// renderers both draw this. Every value is text from the invoice or formatted from it, so it is data:
// the renderers escape it and never read it as markup.

export interface Field {
  readonly label: string;
  readonly value: string;
}

export interface PartyView {
  readonly role: string;
  readonly name: string;
  /** The postal address, one line each. */
  readonly address: readonly string[];
  readonly fields: readonly Field[];
}

export interface LineView {
  readonly id: string;
  readonly name: string;
  /** The description, note, identifiers, period, allowances and charges, one per line. */
  readonly details: readonly string[];
  readonly quantity: string;
  readonly unit: string;
  readonly price: string;
  readonly vat: string;
  readonly amount: string;
}

export interface VatView {
  readonly category: string;
  readonly rate: string;
  readonly taxable: string;
  readonly tax: string;
  readonly exemption?: string;
}

export interface TotalView {
  readonly label: string;
  readonly value: string;
  /** The amount due, which the page sets apart. */
  readonly strong?: true;
}

export interface InvoiceView {
  readonly language: Language;
  /** The kind of document, by its type code: »Račun«, »Dobropis«… */
  readonly title: string;
  readonly number: string;
  /** Issue date, due date, delivery date and the like. */
  readonly dates: readonly Field[];
  readonly references: readonly Field[];
  /** The seller and buyer, then the payee, tax representative and delivery place when there are any. */
  readonly parties: readonly PartyView[];
  readonly lines: readonly LineView[];
  readonly vat: readonly VatView[];
  /** The totals, with each document level allowance and charge after the lines total. */
  readonly totals: readonly TotalView[];
  readonly payment: readonly Field[];
  /** The UPN QR code with which the buyer pays, with its caption, when the invoice can have one. */
  readonly upnQr?: { readonly symbol: QrSymbol; readonly caption: string };
  readonly notes: readonly string[];
  /** The headings and column names the layout needs. */
  readonly text: Readonly<Record<'lines' | 'vatBreakdown' | 'payment' | 'notes' | 'page' | 'of', string>>;
  readonly columns: Readonly<Record<'lineId' | 'item' | 'quantity' | 'unit' | 'price' | 'vat' | 'amount', string>>;
  readonly vatColumns: Readonly<Record<'category' | 'rate' | 'taxable' | 'tax', string>>;
}

export interface ViewOptions {
  /** Slovene unless given. */
  language?: Language;
  /** The UPN QR code's purpose code and purpose, or false for no code. */
  upnQr?: Omit<InvoiceUpnQrOptions, 'language'> | false;
}

export interface InvoiceViewResult {
  readonly view: InvoiceView;
  /** Why the invoice has no UPN QR code, or what to know about it. Text from the invoice goes only in `value`. */
  readonly problems: readonly PaymentProblem[];
}

const TITLES: Record<string, LabelKey> = { '383': 'debitNote', '384': 'correctedInvoice', '386': 'prepaymentInvoice', '389': 'selfBilledInvoice' };
const VAT_POINT: Record<string, LabelKey> = { '3': 'vatPointOnIssue', '35': 'vatPointOnDelivery', '432': 'vatPointOnPayment' };

type Address = Invoice['seller']['address'];

/** Builds a list of fields, leaving out those without a value. */
function fields(language: Language, entries: [LabelKey, string | undefined][]): Field[] {
  return entries.flatMap(([key, value]) => (value === undefined || value.trim() === '' ? [] : [{ label: label(key, language), value }]));
}

/** The address lines, then the post code and city, then the region and country code. */
function addressLines(address: Address | undefined): string[] {
  if (address === undefined) return [];
  const city = [address.postCode, address.city].filter((part) => part !== undefined).join(' ');
  const region = [address.countrySubdivision, address.countryCode].filter((part) => part !== undefined).join(', ');
  return [address.line1, address.line2, address.line3, city, region].filter((line): line is string => line !== undefined && line !== '');
}

function period(range: { startDate?: string | undefined; endDate?: string | undefined } | undefined, language: Language): string | undefined {
  if (range === undefined || (range.startDate === undefined && range.endDate === undefined)) return undefined;
  return `${range.startDate === undefined ? '' : formatDate(range.startDate, language)} – ${range.endDate === undefined ? '' : formatDate(range.endDate, language)}`.trim();
}

function identifier(id: { id: string; schemeId?: string | undefined } | undefined): string | undefined {
  return id === undefined ? undefined : id.schemeId === undefined ? id.id : `${id.id} (${id.schemeId})`;
}

function unit(code: string, language: Language): string {
  return codeText(UNITS, code, language) ?? code;
}

/** Whether two decimal strings are the same number, compared exactly. */
function sameNumber(a: string, b: string): boolean {
  const [left, right] = [parseDecimal(a), parseDecimal(b)];
  return left !== undefined && right !== undefined && decimalCompare(left, right) === 0;
}

/** The last four digits of a card number, the rest masked: EN 16931 asks for no complete number (BT-87). */
function maskCard(number: string): string {
  const digits = number.replace(/\D/g, '');
  return digits.length > 4 ? `**** ${digits.slice(-4)}` : number;
}

function vatOf(categoryCode: string, rate: string | undefined, language: Language): string {
  const percent = rate === undefined ? '' : formatPercent(rate, language);
  return categoryCode === 'S' ? percent : `${categoryCode} ${percent}`.trim();
}

function title(typeCode: string, language: Language): string {
  if (CREDIT_NOTE_TYPE_CODES.has(typeCode)) return label('creditNote', language);
  return label((Object.hasOwn(TITLES, typeCode) ? TITLES[typeCode] : undefined) ?? 'invoice', language);
}

/** The text for a VAT point date code (BT-8, UNTDID 2005), or the code itself when it isn't one of EN 16931's three. */
function vatPoint(code: string, language: Language): string {
  const key = Object.hasOwn(VAT_POINT, code) ? VAT_POINT[code] : undefined;
  return key === undefined ? code : label(key, language);
}

function parties(invoice: Invoice, language: Language): PartyView[] {
  const { seller, buyer, payee, taxRepresentative, delivery } = invoice;
  const result: PartyView[] = [
    {
      role: label('seller', language),
      name: seller.name,
      address: addressLines(seller.address),
      fields: fields(language, [
        ['tradingName', seller.tradingName],
        ['vatId', seller.vatId],
        ['taxRegistrationId', seller.taxRegistrationId],
        // The scheme isn't shown: e-SLOG writes 0199 (LEI) for every registration number.
        ['legalRegistrationId', seller.legalRegistrationId?.id],
        ...(seller.identifiers ?? []).map((id): [LabelKey, string | undefined] => ['identifier', identifier(id)]),
        ['electronicAddress', seller.electronicAddress === undefined ? undefined : `${seller.electronicAddress.schemeId}:${seller.electronicAddress.id}`],
        ['contactPoint', seller.contact?.point],
        ['telephone', seller.contact?.telephone],
        ['email', seller.contact?.email],
        ['legalInformation', seller.additionalLegalInfo],
      ]),
    },
    {
      role: label('buyer', language),
      name: buyer.name,
      address: addressLines(buyer.address),
      fields: fields(language, [
        ['tradingName', buyer.tradingName],
        ['vatId', buyer.vatId],
        ['taxRegistrationId', invoice.si?.routing?.buyerTaxNumber],
        ['legalRegistrationId', buyer.legalRegistrationId?.id],
        ['identifier', identifier(buyer.identifier)],
        ['electronicAddress', buyer.electronicAddress === undefined ? undefined : `${buyer.electronicAddress.schemeId}:${buyer.electronicAddress.id}`],
        ['contactPoint', buyer.contact?.point],
        ['telephone', buyer.contact?.telephone],
        ['email', buyer.contact?.email],
      ]),
    },
  ];
  if (payee !== undefined) {
    result.push({
      role: label('payee', language),
      name: payee.name,
      address: [],
      fields: fields(language, [
        ['identifier', identifier(payee.identifier)],
        ['legalRegistrationId', payee.legalRegistrationId?.id],
      ]),
    });
  }
  if (taxRepresentative !== undefined) {
    result.push({
      role: label('taxRepresentative', language),
      name: taxRepresentative.name,
      address: addressLines(taxRepresentative.address),
      fields: fields(language, [['vatId', taxRepresentative.vatId]]),
    });
  }
  if (delivery !== undefined && (delivery.partyName !== undefined || delivery.address !== undefined || delivery.locationId !== undefined)) {
    result.push({
      role: label('deliverTo', language),
      name: delivery.partyName ?? '',
      address: addressLines(delivery.address),
      fields: fields(language, [['identifier', identifier(delivery.locationId)]]),
    });
  }
  return result;
}

interface Adjustment {
  amount: number;
  reason?: string | undefined;
  reasonCode?: string | undefined;
}

/** An allowance or charge on a line, as a detail, unless it is nothing: no amount and no reason. */
function adjustmentText(key: 'allowance' | 'charge', item: Adjustment, money: (cents: number) => string, language: Language): string[] {
  const reason = item.reason ?? item.reasonCode;
  if (item.amount === 0 && reason === undefined) return [];
  return [`${label(key, language)}${reason === undefined ? '' : ` (${reason})`}: ${money(key === 'allowance' ? -item.amount : item.amount)}`];
}

function lines(invoice: Invoice, language: Language): LineView[] {
  const money = (cents: number) => formatMoney(cents, invoice.currencyCode, language);
  return invoice.lines.map((line) => {
    const { item, price } = line;
    const details = [
      item.description,
      line.note,
      ...fields(language, [
        ['sellerItemId', item.sellerId],
        ['buyerItemId', item.buyerId],
        ['standardItemId', identifier(item.standardId)],
        ['originCountry', item.originCountry],
        ...(item.classifications ?? []).map(({ id, schemeId, schemeVersion }): [LabelKey, string] => [
          'classification',
          `${id} (${[schemeId, schemeVersion].filter((part) => part !== undefined).join(' ')})`,
        ]),
        ['orderLine', line.purchaseOrderLineReference],
        ['buyerAccountingReference', line.buyerAccountingReference],
        ['invoicedObject', identifier(line.objectIdentifier)],
        ['period', period(line.period, language)],
        // The gross price and discount only say something when they differ from the net price.
        ['grossPrice', price.grossPrice === undefined || sameNumber(price.grossPrice, price.netPrice) ? undefined : formatPrice(price.grossPrice, language)],
        ['priceDiscount', price.discount === undefined || sameNumber(price.discount, '0') ? undefined : formatPrice(price.discount, language)],
      ]).map(({ label: name, value }) => `${name}: ${value}`),
      ...(item.attributes ?? []).map(({ name, value }) => `${name}: ${value}`),
      ...(line.allowances ?? []).flatMap((allowance) => adjustmentText('allowance', allowance, money, language)),
      ...(line.charges ?? []).flatMap((charge) => adjustmentText('charge', charge, money, language)),
    ].filter((detail): detail is string => detail !== undefined && detail.trim() !== '');
    const base = price.baseQuantity !== undefined && !sameNumber(price.baseQuantity, '1');
    const basePer = base ? ` ${label('per', language)} ${formatNumber(price.baseQuantity ?? '', language)} ${unit(price.baseQuantityUnitCode ?? line.unitCode, language)}` : '';
    return {
      id: line.id,
      name: item.name,
      details,
      quantity: formatNumber(line.quantity, language),
      unit: unit(line.unitCode, language),
      price: `${formatPrice(price.netPrice, language)}${basePer}`,
      vat: vatOf(line.vat.categoryCode, line.vat.rate, language),
      amount: formatMoney(line.netAmount, invoice.currencyCode, language),
    };
  });
}

/** The display model of an invoice, with its UPN QR code when it can have one. */
export function invoiceView(invoice: Invoice, options: ViewOptions = {}): InvoiceViewResult {
  const language = options.language ?? 'sl';
  if (!LANGUAGES.includes(language)) throw new RangeError(`Expected a language of ${LANGUAGES.join(', ')}.`);
  const money = (cents: number | undefined) => (cents === undefined ? undefined : formatMoney(cents, invoice.currencyCode, language));
  const date = (value: string | undefined) => (value === undefined ? undefined : formatDate(value, language));
  const { totals } = invoice;
  const payment = invoice.paymentInstructions;

  const upn = options.upnQr === false ? undefined : invoiceUpnQr(invoice, { ...options.upnQr, language });
  // Each document level allowance and charge, with its reason and VAT. Their sums (BT-107, BT-108)
  // would repeat them, so they aren't shown.
  const adjustment = (key: 'allowance' | 'charge', item: Adjustment & { vatCategoryCode: string; vatRate?: string | undefined }): TotalView[] => {
    const reason = item.reason ?? item.reasonCode;
    if (item.amount === 0 && reason === undefined) return [];
    const vat = `${label('vat', language)} ${vatOf(item.vatCategoryCode, item.vatRate, language)}`;
    return [{ label: `${label(key, language)} (${[reason, vat].filter((part) => part !== undefined).join('; ')})`, value: money(key === 'allowance' ? -item.amount : item.amount) ?? '' }];
  };
  const credit = CREDIT_NOTE_TYPE_CODES.has(invoice.typeCode);
  const totalRows: [LabelKey, string | undefined, boolean?][] = [
    ['totalWithoutVat', money(totals.totalWithoutVat)],
    ['vatTotal', money(totals.vatTotal)],
    ['totalWithVat', money(totals.totalWithVat)],
    ['paidAmount', money(totals.paidAmount)],
    ['roundingAmount', money(totals.roundingAmount)],
    [credit ? 'amountToRefund' : 'amountDue', money(totals.amountDue), true],
    // The VAT in the accounting currency is no part of the sum, so it comes after it.
    [
      'vatInAccountingCurrency',
      totals.vatTotalInAccountingCurrency === undefined || invoice.vatAccountingCurrencyCode === undefined
        ? undefined
        : formatMoney(totals.vatTotalInAccountingCurrency, invoice.vatAccountingCurrencyCode, language),
    ],
  ];
  const meansName = payment === undefined ? undefined : (payment.meansText ?? codeText(PAYMENT_MEANS, payment.meansCode, language) ?? payment.meansCode);
  const reference = payment?.remittanceInformation;
  const referenceCheck = reference === undefined ? undefined : checkReference(reference.replace(/\s/g, '').toUpperCase());

  const view: InvoiceView = {
    language,
    title: title(invoice.typeCode, language),
    number: invoice.number,
    dates: fields(language, [
      ['issueDate', date(invoice.issueDate)],
      ['dueDate', date(invoice.dueDate)],
      ['deliveryDate', date(invoice.delivery?.actualDeliveryDate)],
      ['period', period(invoice.invoicingPeriod, language)],
      ['vatPointDate', date(invoice.vatPointDate)],
      ['vatPoint', invoice.vatPointDateCode === undefined ? undefined : vatPoint(invoice.vatPointDateCode, language)],
    ]),
    references: fields(language, [
      ['buyerReference', invoice.buyerReference],
      ['purchaseOrderReference', invoice.purchaseOrderReference],
      ['salesOrderReference', invoice.salesOrderReference],
      ['contractReference', invoice.contractReference],
      ['projectReference', invoice.projectReference],
      ['despatchAdviceReference', invoice.despatchAdviceReference],
      ['receivingAdviceReference', invoice.receivingAdviceReference],
      ['tenderOrLotReference', invoice.tenderOrLotReference],
      ['invoicedObject', identifier(invoice.invoicedObjectIdentifier)],
      ['buyerAccountingReference', invoice.buyerAccountingReference],
      ...(invoice.precedingInvoices ?? []).map(({ number, issueDate }): [LabelKey, string] => [
        'precedingInvoice',
        issueDate === undefined ? number : `${number} (${formatDate(issueDate, language)})`,
      ]),
      ...(invoice.supportingDocuments ?? []).map(({ reference, description }): [LabelKey, string] => [
        'supportingDocument',
        description === undefined ? reference : `${reference} (${description})`,
      ]),
      // A fiscally verified invoice prints its EOR and ZOI (ZDavPR).
      ['eor', invoice.si?.fiscalVerification?.eor],
      ['zoi', invoice.si?.fiscalVerification?.zoi],
      ['issuedAt', invoice.si?.fiscalVerification?.issuedAt === undefined ? undefined : formatDateTime(invoice.si.fiscalVerification.issuedAt, language)],
      ['operatorMark', invoice.si?.fiscalVerification?.operatorMark],
    ]),
    parties: parties(invoice, language),
    lines: lines(invoice, language),
    vat: [
      ...invoice.vatBreakdown.map((breakdown) => {
        const exemption = [breakdown.exemptionReasonCode, breakdown.exemptionReason].filter((part) => part !== undefined).join(' ');
        return {
          category: `${breakdown.categoryCode} – ${codeText(VAT_CATEGORIES, breakdown.categoryCode, language) ?? breakdown.categoryCode}`,
          rate: breakdown.rate === undefined ? '' : formatPercent(breakdown.rate, language),
          taxable: money(breakdown.taxableAmount) ?? '',
          tax: money(breakdown.taxAmount) ?? '',
          ...(exemption === '' ? {} : { exemption }),
        };
      }),
      // The VAT the buyer accounts for under Article 76a ZDDV-1 (e-SLOG NBG-05), which the invoice
      // doesn't charge.
      ...(invoice.si?.article76a ?? []).map((row) => ({
        category: label('article76a', language),
        rate: row.rate === undefined ? '' : formatPercent(row.rate, language),
        taxable: money(row.taxableAmount) ?? '',
        tax: money(row.taxAmount) ?? '',
      })),
    ],
    totals: [
      { label: label('lineNetTotal', language), value: money(totals.lineNetTotal) ?? '' },
      ...(invoice.allowances ?? []).flatMap((allowance) => adjustment('allowance', allowance)),
      ...(invoice.charges ?? []).flatMap((charge) => adjustment('charge', charge)),
      ...totalRows.flatMap(([key, value, strong]) =>
        value === undefined ? [] : [{ label: label(key, language), value, ...(strong === true ? { strong: true as const } : {}) }],
      ),
    ],
    payment: fields(language, [
      ['paymentMeans', meansName],
      ...(payment?.creditTransfers ?? []).flatMap((account): [LabelKey, string | undefined][] => [
        checkIban(account.accountId).valid ? ['iban', formatIban(account.accountId)] : ['accountId', account.accountId],
        ['accountName', account.accountName],
        ['bic', account.serviceProviderId],
      ]),
      ['reference', referenceCheck?.valid === true ? formatReference(referenceCheck.reference) : reference],
      ['dueDate', date(invoice.dueDate)],
      [credit ? 'amountToRefund' : 'amountDue', money(totals.amountDue)],
      ['paymentTerms', invoice.paymentTerms],
      ['mandateReference', payment?.directDebit?.mandateReference],
      ['creditorId', payment?.directDebit?.creditorId],
      ['debitedAccount', payment?.directDebit?.debitedAccountId],
      ['card', payment?.paymentCard === undefined ? undefined : [maskCard(payment.paymentCard.primaryAccountNumber), payment.paymentCard.holderName].filter((part) => part !== undefined).join(', ')],
    ]),
    notes: (invoice.notes ?? []).map(({ note }) => note),
    text: {
      lines: label('lines', language),
      vatBreakdown: label('vatBreakdown', language),
      payment: label('payment', language),
      notes: label('notes', language),
      page: label('page', language),
      of: label('of', language),
    },
    columns: {
      lineId: label('lineId', language),
      item: label('item', language),
      quantity: label('quantity', language),
      unit: label('unit', language),
      price: label('price', language),
      vat: label('vat', language),
      amount: label('lineAmount', language),
    },
    vatColumns: {
      category: label('vatCategory', language),
      rate: label('vatRate', language),
      taxable: label('taxableAmount', language),
      tax: label('taxAmount', language),
    },
    ...(upn?.bytes === undefined ? {} : { upnQr: { symbol: upnQrSymbol(upn.bytes), caption: label('upnQr', language) } }),
  };
  return { view, problems: upn?.problems ?? [] };
}
