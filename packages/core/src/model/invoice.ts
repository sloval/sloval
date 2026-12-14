import * as z from 'zod';
import { amount, code, date, decimal, text } from './primitives.ts';

// The EN 16931 semantic model, plus the Slovenian national extensions from e-SLOG 2.0.
// Field descriptions use the business term names and ids (BT-n, BG-n, NBT-n) from
// docs/sources/eslog-2-0/EN16931_to_eSLOG2.0_v11.xlsx (source: e-SLOG 2.0, Gospodarska zbornica
// Slovenije (GZS), https://www.epos.si/eslog; see NOTICE). Cardinalities follow EN 16931.
// Code-list membership and the other business rules are checked by validation.

const ICD = 'ISO/IEC 6523 ICD';
const UNTDID_1153 = 'UNTDID 1153';
const COUNTRY = 'ISO 3166-1 alpha-2';
const CURRENCY = 'ISO 4217';
const UNIT = 'UN/ECE Recommendation 20';
const VAT_CATEGORY = 'UNTDID 5305: S standard rate, Z zero rated, E exempt, AE reverse charge, K intra-community supply, G export outside the EU, O outside the scope of VAT, L Canary Islands, M Ceuta and Melilla';

function postalAddress(group: string, label: string, bt: [string, string, string, string, string, string, string]) {
  const [line1, line2, line3, city, postCode, subdivision, country] = bt;
  return z
    .strictObject({
      line1: text(line1, `${label} address line 1`).optional(),
      line2: text(line2, `${label} address line 2`).optional(),
      line3: text(line3, `${label} address line 3`).optional(),
      city: text(city, `${label} city`).optional(),
      postCode: text(postCode, `${label} post code`).optional(),
      countrySubdivision: text(subdivision, `${label} country subdivision`).optional(),
      countryCode: code(country, `${label} country code`, COUNTRY),
    })
    .describe(group);
}

function contact(group: string, label: string, bt: [string, string, string]) {
  const [point, telephone, email] = bt;
  return z
    .strictObject({
      point: text(point, `${label} contact point`).optional(),
      telephone: text(telephone, `${label} contact telephone number`).optional(),
      email: text(email, `${label} contact email address`).optional(),
    })
    .describe(group);
}

function identifier(bt: string, name: string, schemeBt: string, schemeName: string, list: string) {
  return z.strictObject({
    id: text(bt, name),
    schemeId: code(schemeBt, schemeName, list).optional(),
  });
}

const Seller = z
  .strictObject({
    name: text('BT-27', 'Seller name'),
    tradingName: text('BT-28', 'Seller trading name').optional(),
    identifiers: z
      .array(identifier('BT-29', 'Seller identifier', 'BT-29-1', 'Seller identifier identification scheme identifier', ICD))
      .optional(),
    legalRegistrationId: identifier(
      'BT-30',
      'Seller legal registration identifier',
      'BT-30-1',
      'Seller legal registration identifier identification scheme identifier',
      ICD,
    ).optional(),
    vatId: text('BT-31', 'Seller VAT identifier').optional(),
    taxRegistrationId: text('BT-32', 'Seller tax registration identifier').optional(),
    additionalLegalInfo: text('BT-33', 'Seller additional legal information').optional(),
    electronicAddress: z
      .strictObject({
        id: text('BT-34', 'Seller electronic address'),
        schemeId: code('BT-34-1', 'Seller electronic address identification scheme identifier', 'CEF EAS'),
      })
      .optional(),
    address: postalAddress('Seller postal address (BG-5)', 'Seller', [
      'BT-35',
      'BT-36',
      'BT-162',
      'BT-37',
      'BT-38',
      'BT-39',
      'BT-40',
    ]),
    contact: contact('Seller contact (BG-6)', 'Seller', ['BT-41', 'BT-42', 'BT-43']).optional(),
  })
  .describe('Seller (BG-4)');

const Buyer = z
  .strictObject({
    name: text('BT-44', 'Buyer name'),
    tradingName: text('BT-45', 'Buyer trading name').optional(),
    identifier: identifier(
      'BT-46',
      'Buyer identifier',
      'BT-46-1',
      'Buyer identifier identification scheme identifier',
      ICD,
    ).optional(),
    legalRegistrationId: identifier(
      'BT-47',
      'Buyer legal registration identifier',
      'BT-47-1',
      'Buyer legal registration identifier identification scheme identifier',
      ICD,
    ).optional(),
    vatId: text('BT-48', 'Buyer VAT identifier').optional(),
    electronicAddress: z
      .strictObject({
        id: text('BT-49', 'Buyer electronic address'),
        schemeId: code('BT-49-1', 'Buyer electronic address identification scheme identifier', 'CEF EAS'),
      })
      .optional(),
    address: postalAddress('Buyer postal address (BG-8)', 'Buyer', [
      'BT-50',
      'BT-51',
      'BT-163',
      'BT-52',
      'BT-53',
      'BT-54',
      'BT-55',
    ]),
    contact: contact('Buyer contact (BG-9)', 'Buyer', ['BT-56', 'BT-57', 'BT-58']).optional(),
  })
  .describe('Buyer (BG-7)');

const Payee = z
  .strictObject({
    name: text('BT-59', 'Payee name'),
    identifier: identifier(
      'BT-60',
      'Payee identifier',
      'BT-60-1',
      'Payee identifier identification scheme identifier',
      ICD,
    ).optional(),
    legalRegistrationId: identifier(
      'BT-61',
      'Payee legal registration identifier',
      'BT-61-1',
      'Payee legal registration identifier identification scheme identifier',
      ICD,
    ).optional(),
  })
  .describe('Payee (BG-10), when different from the seller');

const TaxRepresentative = z
  .strictObject({
    name: text('BT-62', 'Seller tax representative name'),
    vatId: text('BT-63', 'Seller tax representative VAT identifier'),
    address: postalAddress('Seller tax representative postal address (BG-12)', 'Tax representative', [
      'BT-64',
      'BT-65',
      'BT-164',
      'BT-66',
      'BT-67',
      'BT-68',
      'BT-69',
    ]),
  })
  .describe('Seller tax representative party (BG-11)');

const Delivery = z
  .strictObject({
    partyName: text('BT-70', 'Deliver to party name').optional(),
    locationId: identifier(
      'BT-71',
      'Deliver to location identifier',
      'BT-71-1',
      'Deliver to location identifier identification scheme identifier',
      ICD,
    ).optional(),
    actualDeliveryDate: date('BT-72', 'Actual delivery date').optional(),
    address: postalAddress('Deliver to address (BG-15)', 'Deliver to', [
      'BT-75',
      'BT-76',
      'BT-165',
      'BT-77',
      'BT-78',
      'BT-79',
      'BT-80',
    ]).optional(),
  })
  .describe('Delivery information (BG-13)');

const PaymentInstructions = z
  .strictObject({
    meansCode: code('BT-81', 'Payment means type code', 'UNTDID 4461, e.g. 30 credit transfer, 58 SEPA credit transfer'),
    meansText: text('BT-82', 'Payment means text').optional(),
    remittanceInformation: z
      .string()
      .min(1)
      .describe('Remittance information (BT-83). For Slovenian payments, the SI or RF payment reference.')
      .optional(),
    creditTransfers: z
      .array(
        z
          .strictObject({
            accountId: text('BT-84', 'Payment account identifier'),
            accountName: text('BT-85', 'Payment account name').optional(),
            serviceProviderId: text('BT-86', 'Payment service provider identifier').optional(),
          })
          .describe('Credit transfer (BG-17)'),
      )
      .optional(),
    paymentCard: z
      .strictObject({
        primaryAccountNumber: text('BT-87', 'Payment card primary account number'),
        holderName: text('BT-88', 'Payment card holder name').optional(),
      })
      .describe('Payment card information (BG-18)')
      .optional(),
    directDebit: z
      .strictObject({
        mandateReference: text('BT-89', 'Mandate reference identifier').optional(),
        creditorId: text('BT-90', 'Bank assigned creditor identifier').optional(),
        debitedAccountId: text('BT-91', 'Debited account identifier').optional(),
      })
      .describe('Direct debit (BG-19)')
      .optional(),
  })
  .describe('Payment instructions (BG-16)');

const DocumentAllowance = z
  .strictObject({
    amount: amount('BT-92', 'Document level allowance amount'),
    baseAmount: amount('BT-93', 'Document level allowance base amount').optional(),
    percentage: decimal('BT-94', 'Document level allowance percentage').optional(),
    vatCategoryCode: code('BT-95', 'Document level allowance VAT category code', VAT_CATEGORY),
    vatRate: decimal('BT-96', 'Document level allowance VAT rate').optional(),
    reason: text('BT-97', 'Document level allowance reason').optional(),
    reasonCode: code('BT-98', 'Document level allowance reason code', 'UNTDID 5189').optional(),
  })
  .describe('Document level allowance (BG-20)');

const DocumentCharge = z
  .strictObject({
    amount: amount('BT-99', 'Document level charge amount'),
    baseAmount: amount('BT-100', 'Document level charge base amount').optional(),
    percentage: decimal('BT-101', 'Document level charge percentage').optional(),
    vatCategoryCode: code('BT-102', 'Document level charge VAT category code', VAT_CATEGORY),
    vatRate: decimal('BT-103', 'Document level charge VAT rate').optional(),
    reason: text('BT-104', 'Document level charge reason').optional(),
    reasonCode: code('BT-105', 'Document level charge reason code', 'UNTDID 7161').optional(),
  })
  .describe('Document level charge (BG-21)');

const Totals = z
  .strictObject({
    lineNetTotal: amount('BT-106', 'Sum of Invoice line net amount'),
    allowanceTotal: amount('BT-107', 'Sum of allowances on document level').optional(),
    chargeTotal: amount('BT-108', 'Sum of charges on document level').optional(),
    totalWithoutVat: amount('BT-109', 'Invoice total amount without VAT'),
    vatTotal: amount('BT-110', 'Invoice total VAT amount').optional(),
    vatTotalInAccountingCurrency: amount('BT-111', 'Invoice total VAT amount in accounting currency').optional(),
    totalWithVat: amount('BT-112', 'Invoice total amount with VAT'),
    paidAmount: amount('BT-113', 'Paid amount').optional(),
    roundingAmount: amount('BT-114', 'Rounding amount').optional(),
    amountDue: amount('BT-115', 'Amount due for payment'),
  })
  .describe('Document totals (BG-22)');

const VatBreakdown = z
  .strictObject({
    taxableAmount: amount('BT-116', 'VAT category taxable amount'),
    taxAmount: amount('BT-117', 'VAT category tax amount'),
    categoryCode: code('BT-118', 'VAT category code', VAT_CATEGORY),
    rate: decimal('BT-119', 'VAT category rate').optional(),
    exemptionReason: text('BT-120', 'VAT exemption reason text').optional(),
    exemptionReasonCode: code('BT-121', 'VAT exemption reason code', 'CEF VATEX').optional(),
  })
  .describe('VAT breakdown (BG-23)');

const SupportingDocument = z
  .strictObject({
    reference: text('BT-122', 'Supporting document reference'),
    description: text('BT-123', 'Supporting document description').optional(),
    externalLocation: text('BT-124', 'External document location').optional(),
    attachment: z
      .strictObject({
        content: z.base64().describe('Attached document (BT-125), base64 encoded'),
        mimeCode: code('BT-125-1', 'Attached document mime code', 'IANA media types allowed by EN 16931'),
        filename: text('BT-125-2', 'Attached document filename'),
      })
      .optional(),
  })
  .describe('Additional supporting document (BG-24)');

const LineAllowance = z
  .strictObject({
    amount: amount('BT-136', 'Invoice line allowance amount'),
    baseAmount: amount('BT-137', 'Invoice line allowance base amount').optional(),
    percentage: decimal('BT-138', 'Invoice line allowance percentage').optional(),
    reason: text('BT-139', 'Invoice line allowance reason').optional(),
    reasonCode: code('BT-140', 'Invoice line allowance reason code', 'UNTDID 5189').optional(),
  })
  .describe('Invoice line allowance (BG-27)');

const LineCharge = z
  .strictObject({
    amount: amount('BT-141', 'Invoice line charge amount'),
    baseAmount: amount('BT-142', 'Invoice line charge base amount').optional(),
    percentage: decimal('BT-143', 'Invoice line charge percentage').optional(),
    reason: text('BT-144', 'Invoice line charge reason').optional(),
    reasonCode: code('BT-145', 'Invoice line charge reason code', 'UNTDID 7161').optional(),
  })
  .describe('Invoice line charge (BG-28)');

const Item = z
  .strictObject({
    name: text('BT-153', 'Item name'),
    description: text('BT-154', 'Item description').optional(),
    sellerId: text('BT-155', "Item Seller's identifier").optional(),
    buyerId: text('BT-156', "Item Buyer's identifier").optional(),
    standardId: z
      .strictObject({
        id: text('BT-157', 'Item standard identifier'),
        schemeId: code('BT-157-1', 'Item standard identifier identification scheme identifier', ICD),
      })
      .optional(),
    classifications: z
      .array(
        z.strictObject({
          id: text('BT-158', 'Item classification identifier'),
          schemeId: code('BT-158-1', 'Item classification identifier identification scheme identifier', 'UNTDID 7143'),
          schemeVersion: text('BT-158-2', 'Scheme version identifier').optional(),
        }),
      )
      .optional(),
    originCountry: code('BT-159', 'Item country of origin', COUNTRY).optional(),
    attributes: z
      .array(
        z
          .strictObject({
            name: text('BT-160', 'Item attribute name'),
            value: text('BT-161', 'Item attribute value'),
          })
          .describe('Item attribute (BG-32)'),
      )
      .optional(),
  })
  .describe('Item information (BG-31)');

const InvoiceLine = z
  .strictObject({
    id: text('BT-126', 'Invoice line identifier'),
    note: text('BT-127', 'Invoice line note').optional(),
    objectIdentifier: identifier(
      'BT-128',
      'Invoice line object identifier',
      'BT-128-1',
      'Invoice line object identifier identification scheme identifier',
      UNTDID_1153,
    ).optional(),
    quantity: decimal('BT-129', 'Invoiced quantity'),
    unitCode: code('BT-130', 'Invoiced quantity unit of measure', UNIT),
    netAmount: amount('BT-131', 'Invoice line net amount'),
    purchaseOrderLineReference: text('BT-132', 'Referenced purchase order line reference').optional(),
    buyerAccountingReference: text('BT-133', 'Invoice line Buyer accounting reference').optional(),
    period: z
      .strictObject({
        startDate: date('BT-134', 'Invoice line period start date').optional(),
        endDate: date('BT-135', 'Invoice line period end date').optional(),
      })
      .describe('Invoice line period (BG-26)')
      .optional(),
    allowances: z.array(LineAllowance).optional(),
    charges: z.array(LineCharge).optional(),
    price: z
      .strictObject({
        netPrice: decimal('BT-146', 'Item net price'),
        discount: decimal('BT-147', 'Item price discount').optional(),
        grossPrice: decimal('BT-148', 'Item gross price').optional(),
        baseQuantity: decimal('BT-149', 'Item price base quantity').optional(),
        baseQuantityUnitCode: code('BT-150', 'Item price base quantity unit of measure code', UNIT).optional(),
      })
      .describe('Price details (BG-29)'),
    vat: z
      .strictObject({
        categoryCode: code('BT-151', 'Invoiced item VAT category code', VAT_CATEGORY),
        rate: decimal('BT-152', 'Invoiced item VAT rate').optional(),
      })
      .describe('Line VAT information (BG-30)'),
    item: Item,
    si: z
      .strictObject({
        netAmountWithVat: amount('NBT-031', 'Invoice line net amount including VAT').optional(),
        vatTaxableAmount: amount('NBT-032', 'Invoice line VAT category taxable amount').optional(),
        vatAmount: amount('NBT-033', 'Invoice line VAT category tax amount').optional(),
      })
      .describe('Invoice line national extension (NBG-03, e-SLOG)')
      .optional(),
  })
  .describe('Invoice line (BG-25)');

const SlovenianExtensions = z
  .strictObject({
    routing: z
      .strictObject({
        buyerIban: text('NBT-010', 'Receiving bank account identifier, IBAN').optional(),
        buyerAccountHolder: text('NBT-011', 'Receiving bank account holder name').optional(),
        buyerBic: text('NBT-012', 'Receiving bank identifier, BIC').optional(),
        buyerTaxNumber: text('NBT-013', 'Buyer tax registration number').optional(),
      })
      .describe('Business terms for routing purposes, additional buyer identification (NBG-01)')
      .optional(),
    fiscalVerification: z
      .strictObject({
        issuedAt: text('NBT-020', 'Date and time of issuing the invoice').optional(),
        operatorMark: text('NBT-021', 'Mark of an individual (operator)').optional(),
        eor: text('NBT-022', 'EOR, unique identification invoice mark').optional(),
        zoi: text('NBT-023', 'ZOI, protective mark of the invoice issue').optional(),
        codeMark: text('NBT-024', 'Mark for printing QR code, PDF417 code and code 128').optional(),
      })
      .describe('Fiscal verification (NBG-02). Read from received invoices; never generated here.')
      .optional(),
    paymentAutomation: z
      .strictObject({
        paymentMethod: text('NBT-041', 'Payment method').optional(),
        paymentPurpose: text('NBT-042', 'Payment purpose').optional(),
      })
      .describe('Business terms for paying process automation (NBG-04)')
      .optional(),
    article76a: z
      .array(
        z.strictObject({
          taxableAmount: amount(
            'NBT-051',
            'VAT category taxable amount for the supply of goods and services according to Article 76a',
          ),
          taxAmount: amount(
            'NBT-052',
            'VAT category tax amount for the supply of goods and services according to Article 76a',
          ),
          rate: decimal(
            'NBT-053',
            'VAT category rate for the supply of goods and services according to Article 76a',
          ).optional(),
        }),
      )
      .describe('Business terms to comply with Slovenian legislation: VAT under Article 76a (NBG-05)')
      .optional(),
  })
  .describe('Slovenian national extensions from e-SLOG 2.0');

export const Invoice = z
  .strictObject({
    number: text('BT-1', 'Invoice number'),
    issueDate: date('BT-2', 'Invoice issue date'),
    typeCode: code('BT-3', 'Invoice type code', 'UNTDID 1001, e.g. 380 commercial invoice, 381 credit note'),
    currencyCode: code('BT-5', 'Invoice currency code', CURRENCY),
    vatAccountingCurrencyCode: code('BT-6', 'VAT accounting currency code', CURRENCY).optional(),
    vatPointDate: date('BT-7', 'Value added tax point date').optional(),
    vatPointDateCode: code('BT-8', 'Value added tax point date code', 'UNTDID 2005: 3, 35 or 432').optional(),
    dueDate: date('BT-9', 'Payment due date').optional(),
    buyerReference: text('BT-10', 'Buyer reference').optional(),
    projectReference: text('BT-11', 'Project reference').optional(),
    contractReference: text('BT-12', 'Contract reference').optional(),
    purchaseOrderReference: text('BT-13', 'Purchase order reference').optional(),
    salesOrderReference: text('BT-14', 'Sales order reference').optional(),
    receivingAdviceReference: text('BT-15', 'Receiving advice reference').optional(),
    despatchAdviceReference: text('BT-16', 'Despatch advice reference').optional(),
    tenderOrLotReference: text('BT-17', 'Tender or lot reference').optional(),
    invoicedObjectIdentifier: identifier(
      'BT-18',
      'Invoiced object identifier',
      'BT-18-1',
      'Scheme identifier',
      UNTDID_1153,
    ).optional(),
    buyerAccountingReference: text('BT-19', 'Buyer accounting reference').optional(),
    paymentTerms: text('BT-20', 'Payment terms').optional(),
    notes: z
      .array(
        z
          .strictObject({
            subjectCode: code('BT-21', 'Invoice note subject code', 'UNTDID 4451').optional(),
            note: text('BT-22', 'Invoice note'),
          })
          .describe('Invoice note (BG-1)'),
      )
      .optional(),
    processControl: z
      .strictObject({
        businessProcessType: text('BT-23', 'Business process type').optional(),
        specificationIdentifier: text('BT-24', 'Specification identifier'),
      })
      .describe(
        'Process control (BG-2). EN 16931 requires the specification identifier in the document; when this is omitted, the writer for the target syntax supplies it.',
      )
      .optional(),
    precedingInvoices: z
      .array(
        z
          .strictObject({
            number: text('BT-25', 'Preceding Invoice number'),
            issueDate: date('BT-26', 'Preceding Invoice issue date').optional(),
          })
          .describe('Preceding invoice reference (BG-3)'),
      )
      .optional(),
    seller: Seller,
    buyer: Buyer,
    payee: Payee.optional(),
    taxRepresentative: TaxRepresentative.optional(),
    delivery: Delivery.optional(),
    invoicingPeriod: z
      .strictObject({
        startDate: date('BT-73', 'Invoicing period start date').optional(),
        endDate: date('BT-74', 'Invoicing period end date').optional(),
      })
      .describe('Delivery or invoice period (BG-14)')
      .optional(),
    paymentInstructions: PaymentInstructions.optional(),
    allowances: z.array(DocumentAllowance).optional(),
    charges: z.array(DocumentCharge).optional(),
    totals: Totals,
    vatBreakdown: z.array(VatBreakdown).min(1),
    supportingDocuments: z.array(SupportingDocument).optional(),
    lines: z.array(InvoiceLine).min(1),
    si: SlovenianExtensions.optional(),
  })
  .meta({
    title: 'Invoice',
    description:
      'An invoice or credit note in EN 16931 terms, with the Slovenian e-SLOG 2.0 extensions under "si". Amounts are integer cents; prices, quantities and rates are decimal strings.',
  });

export type Invoice = z.infer<typeof Invoice>;
