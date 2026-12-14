import type { Language } from './format.ts';

// The words on a rendered invoice, in Slovene and English. They are short labels for a reader, not the
// formal names of the business terms (terms-sl.ts); the comments name the terms. The Slovene text is
// reviewed by the maintainer.

type Text = Readonly<Record<Language, string>>;

export const LABELS = {
  // The document, by its type code (BT-3, UNTDID 1001).
  invoice: { sl: 'Račun', en: 'Invoice' },
  creditNote: { sl: 'Dobropis', en: 'Credit note' },
  debitNote: { sl: 'Bremepis', en: 'Debit note' },
  correctedInvoice: { sl: 'Popravljeni račun', en: 'Corrected invoice' },
  prepaymentInvoice: { sl: 'Avansni račun', en: 'Prepayment invoice' },
  selfBilledInvoice: { sl: 'Samofakturirani račun', en: 'Self-billed invoice' },

  // Dates and references.
  issueDate: { sl: 'Datum izdaje', en: 'Issue date' }, // BT-2
  dueDate: { sl: 'Rok plačila', en: 'Due date' }, // BT-9
  vatPointDate: { sl: 'Datum nastanka obveznosti za DDV', en: 'VAT point date' }, // BT-7
  vatPoint: { sl: 'Obveznost za DDV', en: 'VAT point' }, // BT-8
  vatPointOnIssue: { sl: 'ob izdaji računa', en: 'on the invoice date' }, // BT-8 = 3
  vatPointOnDelivery: { sl: 'ob dobavi', en: 'on delivery' }, // BT-8 = 35
  vatPointOnPayment: { sl: 'ob plačilu', en: 'on payment' }, // BT-8 = 432
  deliveryDate: { sl: 'Datum dobave', en: 'Delivery date' }, // BT-72
  period: { sl: 'Obdobje', en: 'Period' }, // BG-14, BG-26
  buyerReference: { sl: 'Referenca kupca', en: 'Buyer reference' }, // BT-10
  projectReference: { sl: 'Projekt', en: 'Project' }, // BT-11
  contractReference: { sl: 'Pogodba', en: 'Contract' }, // BT-12
  purchaseOrderReference: { sl: 'Naročilnica', en: 'Purchase order' }, // BT-13
  salesOrderReference: { sl: 'Prodajno naročilo', en: 'Sales order' }, // BT-14
  receivingAdviceReference: { sl: 'Prevzemnica', en: 'Receiving advice' }, // BT-15
  despatchAdviceReference: { sl: 'Dobavnica', en: 'Despatch advice' }, // BT-16
  tenderOrLotReference: { sl: 'Razpis ali sklop', en: 'Tender or lot' }, // BT-17
  invoicedObject: { sl: 'Predmet računa', en: 'Invoiced object' }, // BT-18, BT-128
  buyerAccountingReference: { sl: 'Stroškovno mesto kupca', en: 'Buyer accounting reference' }, // BT-19, BT-133
  supportingDocument: { sl: 'Priloga', en: 'Supporting document' }, // BG-24
  eor: { sl: 'EOR', en: 'EOR' }, // NBT-022
  zoi: { sl: 'ZOI', en: 'ZOI' }, // NBT-023
  issuedAt: { sl: 'Čas izdaje', en: 'Issued at' }, // NBT-020
  operatorMark: { sl: 'Oznaka operaterja', en: 'Operator' }, // NBT-021
  precedingInvoice: { sl: 'Predhodni račun', en: 'Preceding invoice' }, // BG-3

  // Parties.
  seller: { sl: 'Prodajalec', en: 'Seller' }, // BG-4
  buyer: { sl: 'Kupec', en: 'Buyer' }, // BG-7
  payee: { sl: 'Prejemnik plačila', en: 'Payee' }, // BG-10
  taxRepresentative: { sl: 'Davčni zastopnik', en: 'Tax representative' }, // BG-11
  deliverTo: { sl: 'Dostava', en: 'Deliver to' }, // BG-13
  tradingName: { sl: 'Trgovsko ime', en: 'Trading name' }, // BT-28, BT-45
  vatId: { sl: 'ID za DDV', en: 'VAT ID' }, // BT-31, BT-48, BT-63
  taxRegistrationId: { sl: 'Davčna številka', en: 'Tax registration ID' }, // BT-32, NBT-013
  legalRegistrationId: { sl: 'Matična številka', en: 'Registration number' }, // BT-30, BT-47, BT-61
  identifier: { sl: 'Identifikator', en: 'Identifier' }, // BT-29, BT-46, BT-60, BT-71
  electronicAddress: { sl: 'Elektronski naslov', en: 'Electronic address' }, // BT-34, BT-49
  contactPoint: { sl: 'Kontakt', en: 'Contact' }, // BT-41, BT-56
  telephone: { sl: 'Telefon', en: 'Telephone' }, // BT-42, BT-57
  email: { sl: 'E-pošta', en: 'Email' }, // BT-43, BT-58
  legalInformation: { sl: 'Pravni podatki', en: 'Legal information' }, // BT-33

  // Lines.
  lines: { sl: 'Postavke', en: 'Lines' }, // BG-25
  lineId: { sl: 'Št.', en: 'No.' }, // BT-126
  item: { sl: 'Opis', en: 'Description' }, // BT-153, BT-154
  quantity: { sl: 'Količina', en: 'Quantity' }, // BT-129
  unit: { sl: 'Enota', en: 'Unit' }, // BT-130
  price: { sl: 'Cena', en: 'Price' }, // BT-146
  vat: { sl: 'DDV', en: 'VAT' }, // BT-151, BT-152
  lineAmount: { sl: 'Znesek', en: 'Amount' }, // BT-131
  per: { sl: '/', en: 'per' }, // BT-149
  grossPrice: { sl: 'Bruto cena', en: 'Gross price' }, // BT-148
  priceDiscount: { sl: 'Popust na ceno', en: 'Price discount' }, // BT-147
  sellerItemId: { sl: 'Šifra', en: 'Item code' }, // BT-155
  buyerItemId: { sl: 'Šifra kupca', en: "Buyer's item code" }, // BT-156
  standardItemId: { sl: 'Standardna šifra', en: 'Standard item ID' }, // BT-157
  orderLine: { sl: 'Vrstica naročila', en: 'Order line' }, // BT-132
  originCountry: { sl: 'Država porekla', en: 'Country of origin' }, // BT-159
  classification: { sl: 'Klasifikacija', en: 'Classification' }, // BT-158

  // Allowances and charges.
  allowance: { sl: 'Popust', en: 'Allowance' }, // BG-20, BG-27
  charge: { sl: 'Dodatni strošek', en: 'Charge' }, // BG-21, BG-28

  // VAT.
  vatBreakdown: { sl: 'Obračun DDV', en: 'VAT breakdown' }, // BG-23
  vatCategory: { sl: 'Kategorija', en: 'Category' }, // BT-118
  vatRate: { sl: 'Stopnja', en: 'Rate' }, // BT-119
  taxableAmount: { sl: 'Osnova', en: 'Taxable amount' }, // BT-116
  taxAmount: { sl: 'DDV', en: 'VAT' }, // BT-117
  article76a: { sl: 'DDV obračuna kupec po 76.a členu ZDDV-1', en: 'VAT under Article 76a ZDDV-1, accounted for by the buyer' }, // NBG-05
  vatInAccountingCurrency: { sl: 'DDV v valuti obračuna', en: 'VAT in the accounting currency' }, // BT-111

  // Totals.
  lineNetTotal: { sl: 'Skupaj postavke', en: 'Lines total' }, // BT-106
  totalWithoutVat: { sl: 'Skupaj brez DDV', en: 'Total without VAT' }, // BT-109
  vatTotal: { sl: 'DDV', en: 'VAT' }, // BT-110
  totalWithVat: { sl: 'Skupaj z DDV', en: 'Total with VAT' }, // BT-112
  paidAmount: { sl: 'Že plačano', en: 'Paid' }, // BT-113
  roundingAmount: { sl: 'Zaokrožitev', en: 'Rounding' }, // BT-114
  amountDue: { sl: 'Za plačilo', en: 'Amount due' }, // BT-115
  amountToRefund: { sl: 'Za vračilo', en: 'Amount to refund' }, // BT-115 on a credit note

  // Payment.
  payment: { sl: 'Plačilo', en: 'Payment' }, // BG-16
  paymentMeans: { sl: 'Način plačila', en: 'Payment means' }, // BT-81, BT-82
  iban: { sl: 'IBAN', en: 'IBAN' }, // BT-84, an IBAN
  accountId: { sl: 'Številka bančnega računa', en: 'Account number' }, // BT-84, another kind of account
  accountName: { sl: 'Imetnik bančnega računa', en: 'Account name' }, // BT-85
  bic: { sl: 'BIC', en: 'BIC' }, // BT-86
  reference: { sl: 'Sklic', en: 'Reference' }, // BT-83
  paymentTerms: { sl: 'Plačilni pogoji', en: 'Payment terms' }, // BT-20
  mandateReference: { sl: 'Referenca soglasja', en: 'Mandate reference' }, // BT-89
  creditorId: { sl: 'Identifikator upnika', en: 'Creditor ID' }, // BT-90
  debitedAccount: { sl: 'Obremenjeni bančni račun', en: 'Debited account' }, // BT-91
  card: { sl: 'Kartica', en: 'Card' }, // BT-87, BT-88
  upnQr: { sl: 'Plačajte z UPN QR', en: 'Pay with UPN QR' },

  // Notes and pages.
  notes: { sl: 'Opombe', en: 'Notes' }, // BG-1
  page: { sl: 'Stran', en: 'Page' },
  of: { sl: 'od', en: 'of' },
} as const satisfies Record<string, Text>;

export type LabelKey = keyof typeof LABELS;

/** The payment means (BT-81, UNTDID 4461) an invoice commonly names, by code. */
export const PAYMENT_MEANS: Readonly<Record<string, Text>> = {
  '1': { sl: 'Ni določen', en: 'Not defined' },
  '10': { sl: 'Gotovina', en: 'Cash' },
  '20': { sl: 'Ček', en: 'Cheque' },
  '30': { sl: 'Nakazilo', en: 'Credit transfer' },
  '31': { sl: 'Obremenitev', en: 'Debit transfer' },
  '42': { sl: 'Plačilo na bančni račun', en: 'Payment to bank account' },
  '48': { sl: 'Bančna kartica', en: 'Bank card' },
  '49': { sl: 'Direktna obremenitev', en: 'Direct debit' },
  '54': { sl: 'Kreditna kartica', en: 'Credit card' },
  '55': { sl: 'Debetna kartica', en: 'Debit card' },
  '57': { sl: 'Trajni nalog', en: 'Standing agreement' },
  '58': { sl: 'SEPA nakazilo', en: 'SEPA credit transfer' },
  '59': { sl: 'SEPA direktna obremenitev', en: 'SEPA direct debit' },
  '68': { sl: 'Spletno plačilo', en: 'Online payment service' },
  '97': { sl: 'Pobot', en: 'Clearing between partners' },
};

/** The VAT categories (BT-118, UNTDID 5305) of EN 16931. */
export const VAT_CATEGORIES: Readonly<Record<string, Text>> = {
  S: { sl: 'obdavčeno', en: 'standard rate' },
  Z: { sl: 'ničelna stopnja', en: 'zero rated' },
  E: { sl: 'oproščeno', en: 'exempt' },
  AE: { sl: 'obrnjena davčna obveznost', en: 'reverse charge' },
  K: { sl: 'dobava v EU', en: 'intra-community supply' },
  G: { sl: 'izvoz', en: 'export outside the EU' },
  O: { sl: 'ni predmet DDV', en: 'outside the scope of VAT' },
  L: { sl: 'Kanarski otoki', en: 'Canary Islands' },
  M: { sl: 'Ceuta in Melilla', en: 'Ceuta and Melilla' },
};

/** Units of measure (BT-130, UN/ECE Recommendation 20) common on invoices, with a short name; others show their code. */
export const UNITS: Readonly<Record<string, Text>> = {
  C62: { sl: 'kos', en: 'pc' },
  H87: { sl: 'kos', en: 'pc' },
  EA: { sl: 'kos', en: 'ea' },
  SET: { sl: 'komplet', en: 'set' },
  PR: { sl: 'par', en: 'pair' },
  KGM: { sl: 'kg', en: 'kg' },
  GRM: { sl: 'g', en: 'g' },
  TNE: { sl: 't', en: 't' },
  LTR: { sl: 'l', en: 'l' },
  MTR: { sl: 'm', en: 'm' },
  KMT: { sl: 'km', en: 'km' },
  MTK: { sl: 'm²', en: 'm²' },
  MTQ: { sl: 'm³', en: 'm³' },
  HUR: { sl: 'h', en: 'h' },
  MIN: { sl: 'min', en: 'min' },
  DAY: { sl: 'dan', en: 'day' },
  WEE: { sl: 'teden', en: 'week' },
  MON: { sl: 'mesec', en: 'month' },
  ANN: { sl: 'leto', en: 'year' },
  KWH: { sl: 'kWh', en: 'kWh' },
};

export function label(key: LabelKey, language: Language): string {
  return LABELS[key][language];
}

/** A code's text from one of the tables above, when it has one. Codes come from the invoice, so only the table's own keys count. */
export function codeText(table: Readonly<Record<string, Text>>, code: string, language: Language): string | undefined {
  return Object.hasOwn(table, code) ? table[code]?.[language] : undefined;
}
