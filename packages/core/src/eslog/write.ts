import type { Invoice } from '../model/invoice.ts';
import type { WriteResult, WriteWarning } from '../model/issues.ts';
import { formatCents } from '../model/money.ts';
import { el, element, leaf, serialize, type XmlChild, type XmlElement } from '../xml/writer.ts';
import { CATEGORY_OF_VATEX, EXEMPT_CATEGORIES } from './exemptions.ts';

// Writes an invoice as an e-SLOG 2.0 INVOIC message. Qualifiers and segment placement follow
// docs/sources/eslog-2-0/EN16931_to_eSLOG2.0_v11.xlsx and the official sample; element order
// follows eSLOG20_INVOIC_v200.xsd.

const NAMESPACE = 'urn:eslog:2.00';
/** The specification identifier (BT-24) given in the e-SLOG 2.0 manual, part 2, segment 12. */
const SPECIFICATION_IDENTIFIER = 'urn:cen.eu:en16931:2017';
/** UNH message reference number is an..14. */
const MESSAGE_REFERENCE_MAX = 14;
/** D_4441, which holds the business process type (BT-23), is an..17. */
const PROCESS_TYPE_MAX = 17;
/** Document-level FTX qualifiers the mapping assigns to specific terms, so notes cannot use them. */
export const RESERVED_TEXT_QUALIFIERS: ReadonlySet<string> = new Set(['AAB', 'REG', 'DOC', 'AAT', 'AGM', 'TXD', 'PAI', 'ALQ']);
const TEXT_PART_NAMES = ['D_4440', 'D_4440_2', 'D_4440_3', 'D_4440_4', 'D_4440_5'] as const;

type Line = Invoice['lines'][number];
type Address = Invoice['seller']['address'];
type Contact = NonNullable<Invoice['seller']['contact']>;
type SchemedId = { readonly id: string; readonly schemeId?: string | undefined };

export interface EslogWriteOptions {
  /** UNH message reference, 1 to 14 characters. Defaults to the invoice number when that fits. */
  readonly messageReference?: string;
}

export class EslogWriteError extends Error {
  override name = 'EslogWriteError';
}

function dtm(qualifier: string, date: string | undefined): XmlChild {
  return date !== undefined && el('S_DTM', el('C_C507', leaf('D_2005', qualifier), leaf('D_2380', date)));
}

/**
 * Splits free text into e-SLOG text parts (D_4440 … D_4440_5), one line per part, as in the
 * official guidance. Parts cannot be empty, so blank lines stay inside the previous part, and
 * lines beyond the fifth stay in the last one. Joining the parts with newlines restores the text.
 */
export function textParts(text: string): string[] {
  const parts: string[] = [];
  for (const line of text.split('\n')) {
    const last = parts.length - 1;
    if (last >= 0 && (line === '' || parts[last] === '' || parts.length === TEXT_PART_NAMES.length)) {
      parts[last] = `${parts[last] ?? ''}\n${line}`;
    } else {
      parts.push(line);
    }
  }
  return parts;
}

function textLiteral(text: string): XmlElement {
  return el('C_C108', ...textParts(text).map((part, index) => leaf(TEXT_PART_NAMES[index] ?? 'D_4440_5', part)));
}

function ftx(qualifier: string, text: string | undefined): XmlChild {
  return text !== undefined && el('S_FTX', leaf('D_4451', qualifier), textLiteral(text));
}

function rff(qualifier: string, value: string | undefined): XmlElement | undefined {
  return value === undefined ? undefined : el('S_RFF', el('C_C506', leaf('D_1153', qualifier), leaf('D_1154', value)));
}

function moa(qualifier: string, cents: number | undefined): XmlElement | undefined {
  return cents === undefined
    ? undefined
    : el('S_MOA', el('C_C516', leaf('D_5025', qualifier), leaf('D_5004', formatCents(cents))));
}

function tax(type: 'VAT' | 'OTH', rate: string | undefined, category: string | undefined): XmlElement {
  return el(
    'S_TAX',
    leaf('D_5283', '7'),
    el('C_C241', leaf('D_5153', type)),
    rate !== undefined && el('C_C243', leaf('D_5278', rate)),
    leaf('D_5305', category),
  );
}

function percentage(group: 'G_SG19' | 'G_SG41', qualifier: '1' | '2', value: string | undefined): XmlChild {
  return value !== undefined && el(group, el('S_PCD', el('C_C501', leaf('D_5245', qualifier), leaf('D_5482', value))));
}

function allowanceOrCharge(indicator: 'A' | 'C', reason: string | undefined, reasonCode: string | undefined): XmlElement {
  if (indicator === 'A') {
    const text = (reason !== undefined || reasonCode !== undefined) && el('C_C552', leaf('D_1230', reason), leaf('D_5189', reasonCode));
    return el('S_ALC', leaf('D_5463', 'A'), text);
  }
  return el(
    'S_ALC',
    leaf('D_5463', 'C'),
    reason !== undefined && el('C_C552', leaf('D_1230', reason)),
    reasonCode !== undefined && el('C_C214', leaf('D_7161', reasonCode)),
  );
}

function nad(qualifier: string, id: SchemedId | undefined, name: string | undefined, tradingName: string | undefined, address: Address | undefined): XmlElement {
  const lines = address !== undefined && (address.line1 !== undefined || address.line2 !== undefined || address.line3 !== undefined);
  return el(
    'S_NAD',
    leaf('D_3035', qualifier),
    id !== undefined && el('C_C082', leaf('D_3039', id.id), leaf('D_1131', id.schemeId)),
    name !== undefined && el('C_C080', leaf('D_3036', name), leaf('D_3036_2', tradingName)),
    lines && el('C_C059', leaf('D_3042', address.line1), leaf('D_3042_2', address.line2), leaf('D_3042_3', address.line3)),
    leaf('D_3164', address?.city),
    address?.countrySubdivision !== undefined && el('C_C819', leaf('D_3228', address.countrySubdivision)),
    leaf('D_3251', address?.postCode),
    leaf('D_3207', address?.countryCode),
  );
}

function g3(reference: XmlElement | undefined): XmlChild {
  return reference !== undefined && el('G_SG3', reference);
}

function communication(value: string | undefined, channel: string): XmlChild {
  return value !== undefined && el('S_COM', el('C_C076', leaf('D_3148', value), leaf('D_3155', channel)));
}

function electronicAddress(address: { readonly id: string; readonly schemeId: string } | undefined): XmlChild {
  return address !== undefined && el('G_SG5', el('S_CTA', leaf('D_3139', 'IC')), communication(address.id, address.schemeId));
}

function contactGroup(qualifier: 'SU' | 'PD', contact: Contact | undefined): XmlChild {
  return (
    contact !== undefined &&
    el(
      'G_SG5',
      el('S_CTA', leaf('D_3139', qualifier), contact.point !== undefined && el('C_C056', leaf('D_3412', contact.point))),
      communication(contact.telephone, 'TE'),
      communication(contact.email, 'EM'),
    )
  );
}

function itemId(type: '1' | '5', id: string | undefined, scheme: string): XmlChild {
  return id !== undefined && el('S_PIA', leaf('D_4347', type), el('C_C212', leaf('D_7140', id), leaf('D_7143', scheme)));
}

function priceSegment(qualifier: 'AAA' | 'AAB', value: string, line: Line): XmlElement {
  const { baseQuantity, baseQuantityUnitCode } = line.price;
  return el(
    'S_PRI',
    el('C_C509', leaf('D_5125', qualifier), leaf('D_5118', value), leaf('D_5284', baseQuantity), leaf('D_6411', baseQuantityUnitCode)),
  );
}

class Writer {
  readonly warnings: WriteWarning[] = [];

  warn(warning: WriteWarning): void {
    this.warnings.push(warning);
  }

  /** e-SLOG identifies some terms by a fixed qualifier, so their scheme can only be that qualifier. */
  fixedScheme(term: string, field: string, label: string, expected: string, id: SchemedId | undefined): void {
    if (id === undefined || id.schemeId === expected) return;
    const message = `e-SLOG always writes the ${label} with scheme ${expected}`;
    if (id.schemeId === undefined) this.warn({ term, message: `${message}; no scheme was given.`, field });
    else this.warn({ term, message: `${message}; the given scheme is not carried.`, field, value: id.schemeId });
  }

  /**
   * e-SLOG keeps exemption reasons once per document. A reader ties them back to breakdowns by a
   * VATEX code that names the category, or one each in order when every remaining exempt breakdown
   * has a reason (see exemptions.ts and read.ts). Warn when that can't work.
   */
  checkExemptionPlacement(breakdowns: Invoice['vatBreakdown']): void {
    const exempt = breakdowns.filter((breakdown) => EXEMPT_CATEGORIES.has(breakdown.categoryCode));
    const identified = (breakdown: (typeof exempt)[number]): boolean => {
      const category = breakdown.exemptionReasonCode === undefined ? undefined : CATEGORY_OF_VATEX.get(breakdown.exemptionReasonCode);
      return category === breakdown.categoryCode && exempt.filter((other) => other.categoryCode === category).length === 1;
    };
    const open = exempt.filter((breakdown) => !identified(breakdown));
    const withReason = open.filter((breakdown) => breakdown.exemptionReason !== undefined || breakdown.exemptionReasonCode !== undefined);
    if (exempt.length > 1 && withReason.length > 0 && withReason.length !== open.length) {
      this.warn({
        term: 'BT-120',
        message:
          'e-SLOG keeps VAT exemption reasons once per invoice. With several exempt VAT breakdowns, a reader can tie them back only by a VATEX code that names the category (AE, IC, G, O) or when every exempt breakdown has a reason, so these reasons may not be placed.',
        field: 'vatBreakdown',
      });
    }
  }

  line(line: Line, index: number): XmlElement {
    const { item, price } = line;
    this.fixedScheme('BT-128-1', `lines.${index}.objectIdentifier.schemeId`, 'line object identifier', 'AVE', line.objectIdentifier);
    (item.classifications ?? []).forEach((classification, position) => {
      if (classification.schemeVersion !== undefined) {
        this.warn({
          term: 'BT-158-2',
          message: 'e-SLOG has no place for a classification scheme version, so it is not written.',
          field: `lines.${index}.item.classifications.${position}.schemeVersion`,
          value: classification.schemeVersion,
        });
      }
    });
    return el(
      'G_SG26',
      el(
        'S_LIN',
        leaf('D_1082', line.id),
        item.standardId !== undefined && el('C_C212', leaf('D_7140', item.standardId.id), leaf('D_7143', item.standardId.schemeId)),
      ),
      itemId('5', item.sellerId, 'SA'),
      itemId('5', item.buyerId, 'IN'),
      ...(item.classifications ?? []).map((classification) => itemId('1', classification.id, classification.schemeId)),
      el('S_IMD', leaf('D_7077', 'F'), el('C_C273', leaf('D_7008', item.name))),
      item.description !== undefined && el('S_IMD', leaf('D_7077', 'A'), el('C_C273', leaf('D_7008', item.description))),
      el('S_QTY', el('C_C186', leaf('D_6063', '47'), leaf('D_6060', line.quantity), leaf('D_6411', line.unitCode))),
      item.originCountry !== undefined && el('S_ALI', leaf('D_3239', item.originCountry)),
      dtm('167', line.period?.startDate),
      dtm('168', line.period?.endDate),
      ftx('ACB', line.note),
      ...(item.attributes ?? []).map((attribute) =>
        el('S_FTX', leaf('D_4451', 'ACF'), el('C_C108', leaf('D_4440', attribute.name), leaf('D_4440_2', attribute.value))),
      ),
      el('G_SG27', moa('203', line.netAmount)),
      line.si?.netAmountWithVat !== undefined && el('G_SG27', moa('38', line.si.netAmountWithVat)),
      el('G_SG29', priceSegment('AAA', price.netPrice, line)),
      price.grossPrice !== undefined && el('G_SG29', priceSegment('AAB', price.grossPrice, line)),
      line.objectIdentifier !== undefined && el('G_SG30', rff('AVE', line.objectIdentifier.id)),
      line.purchaseOrderLineReference !== undefined &&
        el('G_SG30', el('S_RFF', el('C_C506', leaf('D_1153', 'ON'), leaf('D_1156', line.purchaseOrderLineReference)))),
      line.buyerAccountingReference !== undefined && el('G_SG30', rff('AWQ', line.buyerAccountingReference)),
      el('G_SG34', tax('VAT', line.vat.rate, line.vat.categoryCode), moa('125', line.si?.vatTaxableAmount), moa('124', line.si?.vatAmount)),
      ...(line.allowances ?? []).map((allowance) =>
        el(
          'G_SG39',
          allowanceOrCharge('A', allowance.reason, allowance.reasonCode),
          percentage('G_SG41', '1', allowance.percentage),
          el('G_SG42', moa('204', allowance.amount)),
          allowance.baseAmount !== undefined && el('G_SG42', moa('25', allowance.baseAmount)),
        ),
      ),
      // The item price discount (BT-147) is a unit price amount, so it keeps its decimal string.
      price.discount !== undefined &&
        el('G_SG39', allowanceOrCharge('A', undefined, undefined), el('G_SG42', el('S_MOA', el('C_C516', leaf('D_5025', '509'), leaf('D_5004', price.discount))))),
      ...(line.charges ?? []).map((charge) =>
        el(
          'G_SG39',
          allowanceOrCharge('C', charge.reason, charge.reasonCode),
          percentage('G_SG41', '2', charge.percentage),
          el('G_SG42', moa('23', charge.amount)),
          charge.baseAmount !== undefined && el('G_SG42', moa('25', charge.baseAmount)),
        ),
      ),
    );
  }

  invoice(invoice: Invoice, messageReference: string): XmlElement {
    const { seller, buyer, payee, delivery, taxRepresentative, si } = invoice;
    const payment = invoice.paymentInstructions;
    const card = payment?.paymentCard;
    const debit = payment?.directDebit;
    const routing = si?.routing;
    const fiscal = si?.fiscalVerification;
    const [sellerId, ...otherSellerIds] = seller.identifiers ?? [];

    if (otherSellerIds.length > 0) {
      this.warn({
        term: 'BT-29',
        message: 'e-SLOG holds one seller identifier, so the others are not written.',
        field: 'seller.identifiers',
        value: otherSellerIds.map((id) => id.id).join('\n'),
      });
    }
    const notes = (invoice.notes ?? []).map((note, index) => {
      if (note.subjectCode !== undefined && RESERVED_TEXT_QUALIFIERS.has(note.subjectCode)) {
        this.warn({
          term: 'BT-21',
          message: 'e-SLOG uses this subject code for another business term, so the note is written with subject code GEN.',
          field: `notes.${index}.subjectCode`,
          value: note.subjectCode,
        });
        return ftx('GEN', note.note);
      }
      return ftx(note.subjectCode ?? 'GEN', note.note);
    });
    if (invoice.supportingDocuments !== undefined && invoice.supportingDocuments.length > 0) {
      this.warn({
        term: 'BG-24',
        message: 'e-SLOG 2.0 has no place for supporting documents, so they are not written.',
        field: 'supportingDocuments',
        value: invoice.supportingDocuments.map((document) => document.reference).join('\n'),
      });
    }
    // e-SLOG's business process type is a short code such as P1.
    const processType = invoice.processControl?.businessProcessType;
    const writtenProcessType = processType !== undefined && processType.length <= PROCESS_TYPE_MAX ? processType : undefined;
    if (processType !== undefined && writtenProcessType === undefined) {
      this.warn({
        term: 'BT-23',
        message: 'e-SLOG holds the business process type in at most 17 characters, so it is not written.',
        field: 'processControl.businessProcessType',
        value: processType,
      });
    }
    this.checkExemptionPlacement(invoice.vatBreakdown);
    this.fixedScheme('BT-18-1', 'invoicedObjectIdentifier.schemeId', 'invoiced object identifier', 'ATS', invoice.invoicedObjectIdentifier);
    this.fixedScheme('BT-30-1', 'seller.legalRegistrationId.schemeId', 'seller legal registration identifier', '0199', seller.legalRegistrationId);
    this.fixedScheme('BT-47-1', 'buyer.legalRegistrationId.schemeId', 'buyer legal registration identifier', '0199', buyer.legalRegistrationId);
    this.fixedScheme('BT-61-1', 'payee.legalRegistrationId.schemeId', 'payee legal registration identifier', '0199', payee?.legalRegistrationId);

    const exemptions = invoice.vatBreakdown.filter(
      (breakdown) => breakdown.exemptionReason !== undefined || breakdown.exemptionReasonCode !== undefined,
    );
    const hasFiscal = fiscal !== undefined && Object.values(fiscal).some((value) => value !== undefined);
    const hasRouting = routing !== undefined && (routing.buyerIban !== undefined || routing.buyerAccountHolder !== undefined || routing.buyerBic !== undefined);
    const hasDeliveryParty =
      delivery !== undefined && (delivery.partyName !== undefined || delivery.locationId !== undefined || delivery.address !== undefined);
    const totals: [string, number | undefined][] = [
      ['79', invoice.totals.lineNetTotal],
      ['389', invoice.totals.totalWithoutVat],
      ['388', invoice.totals.totalWithVat],
      ['9', invoice.totals.amountDue],
      ['260', invoice.totals.allowanceTotal],
      ['259', invoice.totals.chargeTotal],
      ['2', invoice.totals.vatTotalInAccountingCurrency],
      ['113', invoice.totals.paidAmount],
      ['366', invoice.totals.roundingAmount],
      ['176', invoice.totals.vatTotal],
    ];

    return element(
      'M_INVOIC',
      { Id: 'data' },
      el(
        'S_UNH',
        leaf('D_0062', messageReference),
        el('C_S009', leaf('D_0065', 'INVOIC'), leaf('D_0052', 'D'), leaf('D_0054', '01B'), leaf('D_0051', 'UN')),
      ),
      el('S_BGM', el('C_C002', leaf('D_1001', invoice.typeCode)), el('C_C106', leaf('D_1004', invoice.number))),
      dtm('137', invoice.issueDate),
      dtm('131', invoice.vatPointDate),
      invoice.vatPointDateCode !== undefined && el('S_DTM', el('C_C507', leaf('D_2005', invoice.vatPointDateCode))),
      dtm('35', delivery?.actualDeliveryDate),
      dtm('167', invoice.invoicingPeriod?.startDate),
      dtm('168', invoice.invoicingPeriod?.endDate),

      ftx('AAB', invoice.paymentTerms),
      ftx('REG', seller.additionalLegalInfo),
      ...notes,
      el(
        'S_FTX',
        leaf('D_4451', 'DOC'),
        writtenProcessType !== undefined && el('C_C107', leaf('D_4441', writtenProcessType)),
        el('C_C108', leaf('D_4440', invoice.processControl?.specificationIdentifier ?? SPECIFICATION_IDENTIFIER)),
      ),
      ftx('AAT', payment?.meansText),
      ...exemptions.map((breakdown) =>
        el(
          'S_FTX',
          leaf('D_4451', 'AGM'),
          breakdown.exemptionReasonCode !== undefined && el('C_C107', leaf('D_4441', breakdown.exemptionReasonCode)),
          breakdown.exemptionReason !== undefined && textLiteral(breakdown.exemptionReason),
        ),
      ),
      hasFiscal &&
        el(
          'S_FTX',
          leaf('D_4451', 'TXD'),
          el(
            'C_C108',
            leaf('D_4440', fiscal.issuedAt),
            leaf('D_4440_2', fiscal.operatorMark),
            leaf('D_4440_3', fiscal.eor),
            leaf('D_4440_4', fiscal.zoi),
            leaf('D_4440_5', fiscal.codeMark),
          ),
        ),
      ftx('PAI', si?.paymentAutomation?.paymentMethod),
      ftx('ALQ', si?.paymentAutomation?.paymentPurpose),

      ...[
        rff('AEP', invoice.projectReference),
        rff('CT', invoice.contractReference),
        rff('ON', invoice.purchaseOrderReference),
        rff('VN', invoice.salesOrderReference),
        rff('ALO', invoice.receivingAdviceReference),
        rff('AAK', invoice.despatchAdviceReference),
        rff('GC', invoice.tenderOrLotReference),
        rff('ATS', invoice.invoicedObjectIdentifier?.id),
      ].map((reference) => reference !== undefined && el('G_SG1', reference)),
      ...(invoice.precedingInvoices ?? []).map((preceding) => el('G_SG1', rff('OI', preceding.number), dtm('384', preceding.issueDate))),
      payment?.remittanceInformation !== undefined && el('G_SG1', rff('PQ', payment.remittanceInformation)),

      el(
        'G_SG2',
        nad('BY', buyer.identifier, buyer.name, buyer.tradingName, buyer.address),
        card !== undefined && el('S_FII', leaf('D_3035', 'PB'), el('C_C078', leaf('D_3194', card.primaryAccountNumber), leaf('D_3192', card.holderName))),
        debit?.debitedAccountId !== undefined && el('S_FII', leaf('D_3035', 'BI'), el('C_C078', leaf('D_3194', debit.debitedAccountId))),
        hasRouting &&
          el(
            'S_FII',
            leaf('D_3035', 'BB'),
            (routing.buyerIban !== undefined || routing.buyerAccountHolder !== undefined) &&
              el('C_C078', leaf('D_3194', routing.buyerIban), leaf('D_3192', routing.buyerAccountHolder)),
            routing.buyerBic !== undefined && el('C_C088', leaf('D_3433', routing.buyerBic)),
          ),
        g3(rff('CR', invoice.buyerReference)),
        g3(rff('AOU', invoice.buyerAccountingReference)),
        g3(rff('0199', buyer.legalRegistrationId?.id)),
        g3(rff('VA', buyer.vatId)),
        g3(rff('AHP', routing?.buyerTaxNumber)),
        g3(rff('AVS', debit?.mandateReference)),
        g3(rff('AII', debit?.creditorId)),
        electronicAddress(buyer.electronicAddress),
        contactGroup('PD', buyer.contact),
      ),
      el(
        'G_SG2',
        nad('SE', sellerId, seller.name, seller.tradingName, seller.address),
        ...(payment?.creditTransfers ?? []).map((transfer) =>
          el(
            'S_FII',
            leaf('D_3035', 'RB'),
            el('C_C078', leaf('D_3194', transfer.accountId), leaf('D_3192', transfer.accountName)),
            transfer.serviceProviderId !== undefined && el('C_C088', leaf('D_3433', transfer.serviceProviderId)),
          ),
        ),
        g3(rff('0199', seller.legalRegistrationId?.id)),
        g3(rff('VA', seller.vatId)),
        g3(rff('AHP', seller.taxRegistrationId)),
        electronicAddress(seller.electronicAddress),
        contactGroup('SU', seller.contact),
      ),
      payee !== undefined && el('G_SG2', nad('PE', payee.identifier, payee.name, undefined, undefined), g3(rff('0199', payee.legalRegistrationId?.id))),
      hasDeliveryParty && el('G_SG2', nad('DP', delivery.locationId, delivery.partyName, undefined, delivery.address)),
      taxRepresentative !== undefined &&
        el('G_SG2', nad('LC', undefined, taxRepresentative.name, undefined, taxRepresentative.address), g3(rff('VA', taxRepresentative.vatId))),

      el('G_SG7', el('S_CUX', el('C_C504', leaf('D_6347', '2'), leaf('D_6345', invoice.currencyCode)))),
      invoice.vatAccountingCurrencyCode !== undefined &&
        el('G_SG7', el('S_CUX', el('C_C504', leaf('D_6347', '6'), leaf('D_6345', invoice.vatAccountingCurrencyCode)))),
      (invoice.dueDate !== undefined || payment !== undefined) &&
        el(
          'G_SG8',
          el('S_PAT', leaf('D_4279', '1')),
          dtm('13', invoice.dueDate),
          payment !== undefined && el('S_PAI', el('C_C534', leaf('D_4461', payment.meansCode))),
        ),

      ...(invoice.allowances ?? []).map((allowance) =>
        el(
          'G_SG16',
          allowanceOrCharge('A', allowance.reason, allowance.reasonCode),
          percentage('G_SG19', '1', allowance.percentage),
          el('G_SG20', moa('204', allowance.amount)),
          allowance.baseAmount !== undefined && el('G_SG20', moa('25', allowance.baseAmount)),
          el('G_SG22', tax('VAT', allowance.vatRate, allowance.vatCategoryCode)),
        ),
      ),
      ...(invoice.charges ?? []).map((charge) =>
        el(
          'G_SG16',
          allowanceOrCharge('C', charge.reason, charge.reasonCode),
          percentage('G_SG19', '2', charge.percentage),
          el('G_SG20', moa('23', charge.amount)),
          charge.baseAmount !== undefined && el('G_SG20', moa('25', charge.baseAmount)),
          el('G_SG22', tax('VAT', charge.vatRate, charge.vatCategoryCode)),
        ),
      ),

      ...invoice.lines.map((line, index) => this.line(line, index)),

      el('S_UNS', leaf('D_0081', 'D')),
      ...totals.map(([qualifier, cents]) => cents !== undefined && el('G_SG50', moa(qualifier, cents))),
      ...invoice.vatBreakdown.map((breakdown) =>
        el('G_SG52', tax('VAT', breakdown.rate, breakdown.categoryCode), moa('125', breakdown.taxableAmount), moa('124', breakdown.taxAmount)),
      ),
      ...(si?.article76a ?? []).map((entry) =>
        el('G_SG52', tax('OTH', entry.rate, undefined), moa('125', entry.taxableAmount), moa('124', entry.taxAmount)),
      ),
    );
  }
}

/**
 * Writes an invoice as e-SLOG 2.0 XML. Anything e-SLOG cannot carry is left out and reported
 * in `warnings`; nothing is dropped silently.
 */
export function writeEslog(invoice: Invoice, options: EslogWriteOptions = {}): WriteResult {
  const messageReference = options.messageReference ?? invoice.number;
  if (messageReference.length === 0 || messageReference.length > MESSAGE_REFERENCE_MAX) {
    throw new EslogWriteError(
      options.messageReference === undefined
        ? `The invoice number is longer than ${MESSAGE_REFERENCE_MAX} characters, so it cannot be the e-SLOG message reference. Pass messageReference.`
        : `messageReference must be 1 to ${MESSAGE_REFERENCE_MAX} characters.`,
    );
  }
  const writer = new Writer();
  const root = element('Invoice', { xmlns: NAMESPACE }, writer.invoice(invoice, messageReference));
  return { xml: serialize(root), warnings: writer.warnings };
}
