import { CREDIT_NOTE_TYPE_CODES } from '../model/document-types.ts';
import type { Invoice } from '../model/invoice.ts';
import type { UpnQr, UpnQrParty } from '../model/upn-qr.ts';
import { hasErrors, type PaymentProblem } from '../payment/problems.ts';
import { checkReference } from '../payment/reference.ts';
import { UPN_QR_PARTY_TEXT_MAX, UPN_QR_PURPOSE_MAX, type UpnQrChecks } from './check.ts';
import { createUpnQr, type UpnQrCreation } from './write.ts';

// The UPN QR code for paying an invoice: the slip a registered issuer prints for its payer (Annex L),
// with the seller as recipient and the buyer as payer. It pays the amount due (BT-115) into the first
// payment account (BG-17), with the remittance information (BT-83) as the reference when it is an SI
// or RF reference, and the due date (BT-9) as the payment deadline.
//
// Only an invoice that asks for a credit transfer in euros gets one: UPN QR amounts are in euros
// (§5.2, field 9); a credit note or a paid invoice leaves the buyer nothing to pay; and an invoice paid
// by direct debit or card, or with no payment account, isn't paid by transfer. Nor does an invoice
// with a payee (BG-10) other than the seller: the code needs the recipient's address, and EN 16931
// gives a payee none.
//
// ZBS allows at most 33 characters for a name, street or place on the slip and 42 for the purpose
// (check.ts), and many a company's full name is longer, so text from the invoice is shortened to fit,
// with a warning. The IBAN and reference, not the names, decide where the money goes.

/** The purpose code when none is given: »Kupoprodaja blaga in storitev«, purchase and sale of goods and services. */
export const DEFAULT_PURPOSE_CODE = 'GDSV';

/** The payment means (BT-81, UNTDID 4461) that are a transfer into a bank account: credit transfer, payment to bank account, SEPA credit transfer. */
const CREDIT_TRANSFER_MEANS: ReadonlySet<string> = new Set(['30', '42', '58']);

export interface InvoiceUpnQrOptions {
  /** The purpose code, from ZBS's list; GDSV unless given. */
  purposeCode?: string;
  /** The purpose of payment; »Račun« or »Invoice« and the invoice number unless given. */
  purpose?: string;
  /** The language of the default purpose: Slovene unless given. */
  language?: 'sl' | 'en';
}

export interface InvoiceUpnQr {
  /** The code's data, when the invoice can be paid with one. */
  readonly upnQr: UpnQr | undefined;
  /** The code's text and bytes, when its data has no errors. */
  readonly text: string | undefined;
  readonly bytes: Uint8Array | undefined;
  /** Why there is no code, or what to know about it. Text from the invoice goes only in `value`. */
  readonly problems: readonly PaymentProblem[];
  readonly checks: UpnQrChecks;
}

const PURPOSE: Record<'sl' | 'en', string> = { sl: 'Račun', en: 'Invoice' };

// Typographic characters that ISO 8859-2 lacks, written as the plain ones it has.
const PLAIN: [RegExp, string][] = [
  [/[\u201C\u201D\u201E\u201F\u00AB\u00BB]/g, '"'],
  [/[\u2018\u2019\u201A\u201B\u2039\u203A]/g, "'"],
  [/[\u2010\u2011\u2012\u2013\u2014\u2015\u2212]/g, '-'],
  [/\u2026/g, '...'],
];

function problem(severity: PaymentProblem['severity'], code: string, message: string, value?: string): PaymentProblem {
  return { code, severity, message, ...(value === undefined ? {} : { value }) };
}

/** Text for a UPN QR field: composed (NFC, so »č« is one character), on one line, with typographic quotes, dashes and ellipses made plain. */
function plain(value: string | undefined): string | undefined {
  let text = value?.normalize('NFC').replace(/\s+/g, ' ').trim();
  for (const [pattern, replacement] of PLAIN) text = text?.replace(pattern, replacement);
  return text === undefined || text === '' ? undefined : text;
}

/**
 * Text cut to at most `max` characters: at the last space that keeps at least half, else at `max`
 * (never inside a surrogate pair), without the punctuation it would end on.
 */
function shorten(text: string, max: number): string {
  if (text.length <= max) return text;
  const space = text.lastIndexOf(' ', max);
  const end = /[\uD800-\uDBFF]/.test(text.charAt(max - 1)) ? max - 1 : max;
  const cut = space >= max / 2 ? text.slice(0, space) : text.slice(0, end);
  return cut.replace(/[\s,;:&/+(-]+$/, '') || cut;
}

/**
 * The default purpose, »Račun« and the invoice number. When that is over the limit, the number alone,
 * and when even the number is, its end: the serial that tells invoices apart is usually last.
 */
function defaultPurpose(problems: PaymentProblem[], word: string, number: string): string {
  const purpose = plain(`${word} ${number}`) ?? '';
  if (purpose.length <= UPN_QR_PURPOSE_MAX) return purpose;
  const plainNumber = plain(number) ?? '';
  let short = plainNumber.length <= UPN_QR_PURPOSE_MAX ? plainNumber : plainNumber.slice(-UPN_QR_PURPOSE_MAX).trimStart();
  if (/^[\uDC00-\uDFFF]/.test(short)) short = short.slice(1);
  problems.push({ code: 'shortened', severity: 'warning', message: `${SOURCES.purpose} has more than ${UPN_QR_PURPOSE_MAX} characters, the most ZBS allows, so the code carries as much of the number as fits.`, field: 'purpose', value: purpose });
  return short;
}

// The business terms each field of the code comes from, for the warnings.
const SOURCES: Readonly<Record<string, string>> = {
  'payer.name': "The buyer's name (BT-44)",
  'payer.street': "The buyer's street (BG-8)",
  'payer.city': "The buyer's post code and city (BG-8)",
  'recipient.name': "The seller's name (BT-27)",
  'recipient.street': "The seller's street (BG-5)",
  'recipient.city': "The seller's post code and city (BG-5)",
  purpose: 'The purpose made from the invoice number (BT-1)',
};

/** Shortens text over `max` characters, with a warning that keeps the whole text in its `value`. */
function fit(problems: PaymentProblem[], field: string, text: string, max: number): string {
  const short = shorten(text, max);
  if (short !== text) {
    problems.push({ code: 'shortened', severity: 'warning', message: `${SOURCES[field] ?? field} has more than ${max} characters, the most ZBS allows, so the code carries it shortened.`, field, value: text });
  }
  return short;
}

/** A party's name, street and city (»1000 Ljubljana«), from an EN 16931 postal address. */
function party(problems: PaymentProblem[], role: 'payer' | 'recipient', name: string, address: Invoice['seller']['address']): UpnQrParty {
  const result: UpnQrParty = {};
  const cleanName = plain(name);
  const street = plain(address.line1) ?? plain(address.line2) ?? plain(address.line3);
  const city = plain([address.postCode, address.city].filter((part) => part !== undefined).join(' '));
  if (cleanName !== undefined) result.name = fit(problems, `${role}.name`, cleanName, UPN_QR_PARTY_TEXT_MAX);
  if (street !== undefined) result.street = fit(problems, `${role}.street`, street, UPN_QR_PARTY_TEXT_MAX);
  if (city !== undefined) result.city = fit(problems, `${role}.city`, city, UPN_QR_PARTY_TEXT_MAX);
  return result;
}

function none(problems: PaymentProblem[]): InvoiceUpnQr {
  return { upnQr: undefined, text: undefined, bytes: undefined, problems, checks: {} };
}

/** Whether a payee (BG-10) is the seller again, as some senders repeat it: the same name or registration identifier. */
function isSeller(payee: NonNullable<Invoice['payee']>, seller: Invoice['seller']): boolean {
  const sameName = plain(payee.name)?.toLowerCase() === plain(seller.name)?.toLowerCase();
  const registration = payee.legalRegistrationId?.id;
  return sameName || (registration !== undefined && registration === seller.legalRegistrationId?.id);
}

/** Why an invoice can't be paid with a UPN QR code, if it can't. */
function obstacle(invoice: Invoice): PaymentProblem | undefined {
  const payment = invoice.paymentInstructions;
  if (CREDIT_NOTE_TYPE_CODES.has(invoice.typeCode)) {
    return problem('error', 'credit-note', 'A credit note (BT-3) gets no UPN QR code: the seller owes the amount, not the buyer.', invoice.typeCode);
  }
  if (invoice.currencyCode !== 'EUR') return problem('error', 'currency', 'A UPN QR code pays euros, and the invoice currency (BT-5) is another.', invoice.currencyCode);
  if (invoice.totals.amountDue <= 0) {
    return problem('error', 'nothing-due', 'The amount due for payment (BT-115) is zero or less, so the buyer has nothing to pay.', String(invoice.totals.amountDue));
  }
  if (payment !== undefined && !CREDIT_TRANSFER_MEANS.has(payment.meansCode)) {
    return problem('error', 'payment-means', 'The payment means (BT-81) is not a credit transfer (30, 42 or 58), which a UPN QR code makes.', payment.meansCode);
  }
  if (payment?.directDebit !== undefined || payment?.paymentCard !== undefined) {
    return problem('error', 'payment-means', 'The invoice is paid by direct debit (BG-19) or card (BG-18), so a transfer would pay it twice.');
  }
  if (invoice.payee !== undefined && !isSeller(invoice.payee, invoice.seller)) {
    return problem('error', 'payee', 'The payment goes to a payee (BG-10) other than the seller, and EN 16931 gives a payee no address, which the code needs.');
  }
  if (payment?.creditTransfers?.[0] === undefined) return problem('error', 'no-account', 'The invoice has no payment account (BT-84) to pay into.');
  return undefined;
}

/** The UPN QR code with which the buyer can pay an invoice, or the reasons it can't have one. */
export function invoiceUpnQr(invoice: Invoice, options: InvoiceUpnQrOptions = {}): InvoiceUpnQr {
  const blocked = obstacle(invoice);
  const [account, ...otherAccounts] = invoice.paymentInstructions?.creditTransfers ?? [];
  if (blocked !== undefined || account === undefined) return none(blocked === undefined ? [] : [blocked]);
  const problems: PaymentProblem[] = [];
  if (otherAccounts.length > 0) problems.push(problem('warning', 'several-accounts', 'The invoice has several payment accounts (BT-84); the code pays into the first.'));

  const remittance = invoice.paymentInstructions?.remittanceInformation;
  const check = remittance === undefined ? undefined : checkReference(remittance.replace(/\s/g, '').toUpperCase());
  let reference = 'SI99';
  if (check?.valid === true) reference = check.reference;
  else if (remittance === undefined) problems.push(problem('warning', 'no-reference', 'The invoice has no payment reference (BT-83), so the code carries SI99, which means none.'));
  else problems.push(problem('warning', 'not-a-reference', "The remittance information (BT-83) isn't a valid SI or RF reference, so the code carries SI99, which means none.", remittance));

  // A purpose the caller gives is theirs to fit; the one made from the invoice number is shortened.
  const purpose = plain(options.purpose) ?? defaultPurpose(problems, PURPOSE[options.language ?? 'sl'], invoice.number);
  const recipient = party(problems, 'recipient', invoice.seller.name, invoice.seller.address);
  const payerProblems: PaymentProblem[] = [];
  const upnQr: UpnQr = {
    payer: party(payerProblems, 'payer', invoice.buyer.name, invoice.buyer.address),
    amount: invoice.totals.amountDue,
    purposeCode: options.purposeCode ?? DEFAULT_PURPOSE_CODE,
    purpose,
    recipient: { ...recipient, iban: account.accountId.replace(/\s/g, ''), reference },
  };
  if (invoice.dueDate !== undefined) upnQr.deadline = invoice.dueDate;
  let created: UpnQrCreation = createUpnQr(upnQr);

  // The payer's fields are only expected on an issuer's slip (Annex L), so a payer whose characters the
  // code can't carry is left out rather than losing the code. (Its length can't be the problem: the
  // fields were shortened above.)
  let payerLeftOut = false;
  const errors = created.problems.filter((found) => found.severity === 'error');
  if (errors.length > 0 && errors.every((found) => found.field?.startsWith('payer.') === true)) {
    delete upnQr.payer;
    const withoutPayer = createUpnQr(upnQr);
    if (!hasErrors(withoutPayer.problems)) {
      payerLeftOut = true;
      problems.push(problem('warning', 'payer-left-out', "The buyer's name or address has characters the code can't carry, so it is left out and the payer fills it in."));
      created = { ...withoutPayer, problems: withoutPayer.problems.filter((found) => !(found.code === 'expected' && found.field?.startsWith('payer.') === true)) };
    }
  }
  const all = [...problems, ...(payerLeftOut ? [] : payerProblems), ...created.problems];
  return { upnQr: hasErrors(all) ? undefined : upnQr, text: created.text, bytes: created.bytes, problems: all, checks: created.checks };
}
