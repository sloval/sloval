import type { UpnQr, UpnQrParty } from '../model/upn-qr.ts';
import { checkIban, type IbanCheck } from '../payment/iban.ts';
import type { PaymentProblem } from '../payment/problems.ts';
import { checkReference, type ReferenceCheck } from '../payment/reference.ts';
import { firstUnencodable } from './iso8859-2.ts';
import { PURPOSE_CODES } from './purpose-codes.generated.ts';

// The rules of the UPN QR standard v1.1 (§5.2 and Annex L) for each field's content, with the field
// lengths of ZBS's instructions for programmers of registered issuers' slips (December 2022, §2.1 and
// §4). The purpose code comes from »the current purpose code list«, ZBS's list
// (purpose-codes.generated.ts). A code that isn't on it is a warning, not an error, as the list (of
// 2019) may lag behind ISO 20022.

/**
 * issuer: a slip that a registered issuer prints for its payer (Annex L, "order for payment of
 * obligations of registered issuers"), which is what sloval creates. any: any use of the form.
 */
export type UpnQrUse = 'issuer' | 'any';

/** The data of fields 1 to 20 with their LFs is at most 411 characters (§5.2). */
export const UPN_QR_MAX_LENGTH = 411;
// Version 15 at level M holds up to 999,999,999.99 EUR in field 9 (§5.2).
const AMOUNT_MAX = 99_999_999_999;
// The standard gives only the total, but ZBS's instructions for programmers set the most each text
// field may hold on an issuer's slip: 33 characters for a name, street or place, and 42 for the
// purpose. Longer text is an error on the slip sloval creates. In a code read from elsewhere it is a
// warning, as bank apps read longer text whole (docs/TESTED.md).
export const UPN_QR_PARTY_TEXT_MAX = 33;
export const UPN_QR_PURPOSE_MAX = 42;

export interface UpnQrChecks {
  readonly payerIban?: IbanCheck;
  readonly payerReference?: ReferenceCheck;
  readonly recipientIban?: IbanCheck;
  readonly recipientReference?: ReferenceCheck;
}

const LABELS: Readonly<Record<string, string>> = {
  'payer.iban': "The payer's IBAN",
  'payer.reference': "The payer's reference",
  'payer.name': "The payer's name",
  'payer.street': "The payer's street",
  'payer.city': "The payer's city",
  deposit: 'The deposit mark',
  withdrawal: 'The withdrawal mark',
  amount: 'The amount',
  paymentDate: 'The payment date',
  urgent: 'The urgent mark',
  purposeCode: 'The purpose code',
  purpose: 'The purpose',
  deadline: 'The payment deadline',
  'recipient.iban': "The recipient's IBAN",
  'recipient.reference': "The recipient's reference",
  'recipient.name': "The recipient's name",
  'recipient.street': "The recipient's street",
  'recipient.city': "The recipient's city",
};

const label = (field: string): string => LABELS[field] ?? field;

function problem(severity: PaymentProblem['severity'], code: string, field: string, message: string, value?: string): PaymentProblem {
  return { code, severity, message, field, ...(value === undefined ? {} : { value }) };
}

/** Text fields: characters from ISO 8859-2, and no leading or following spaces (§5.2). */
function checkText(problems: PaymentProblem[], field: string, value: string | undefined, max: number, use: UpnQrUse): void {
  if (value === undefined) return;
  if (firstUnencodable(value) !== undefined) {
    problems.push(problem('error', 'characters', field, `${label(field)} has a character that ISO 8859-2, the code's character set, doesn't have.`, value));
  }
  if (value !== value.trim()) problems.push(problem('error', 'spaces', field, `${label(field)} starts or ends with a space.`, value));
  if (value.length > max) {
    const severity = use === 'issuer' ? 'error' : 'warning';
    problems.push(problem(severity, 'length', field, `${label(field)} is longer than ${max} characters, the most ZBS allows on a slip an issuer prints.`, value));
  }
}

/** The check results of a party's IBAN and reference, with their problems moved onto the field. */
function checkParty(problems: PaymentProblem[], role: 'payer' | 'recipient', party: UpnQrParty | undefined, use: UpnQrUse): { iban?: IbanCheck; reference?: ReferenceCheck } {
  const results: { iban?: IbanCheck; reference?: ReferenceCheck } = {};
  if (party?.iban !== undefined) {
    const iban = checkIban(party.iban);
    results.iban = iban;
    for (const each of iban.problems) problems.push({ ...each, field: `${role}.iban` });
    // Field 2 follows the rules for a Slovenian IBAN, field 15 those of any SEPA IBAN.
    if (role === 'payer' && iban.valid && iban.country !== 'SI') problems.push(problem('error', 'country', 'payer.iban', "The payer's IBAN is a Slovenian one.", party.iban));
  }
  if (party?.reference !== undefined) {
    const reference = checkReference(party.reference);
    results.reference = reference;
    for (const each of reference.problems) problems.push({ ...each, field: `${role}.reference` });
  }
  for (const key of ['name', 'street', 'city'] as const) checkText(problems, `${role}.${key}`, party?.[key], UPN_QR_PARTY_TEXT_MAX, use);
  return results;
}

function present(upn: Partial<UpnQr>, field: string): boolean {
  const [first, second] = field.split('.');
  const value: unknown = second === undefined ? upn[first as keyof UpnQr] : (upn[first as 'payer' | 'recipient'] as Record<string, unknown> | undefined)?.[second];
  return value !== undefined && value !== false;
}

// Annex L, for a registered issuer's slip: which fields it must leave to the payer, which it must fill
// in, and which it should fill in unless it is a humanitarian issuer (footnotes 1 and 2).
const ISSUER_NOT_ALLOWED = ['payer.iban', 'deposit', 'withdrawal', 'payer.reference', 'paymentDate', 'urgent'];
const ISSUER_REQUIRED = ['recipient.iban', 'recipient.reference', 'recipient.name', 'recipient.street', 'recipient.city'];
const ISSUER_EXPECTED = ['payer.name', 'payer.street', 'payer.city', 'amount'];

/**
 * Checks the content of each field, and for an issuer's slip which fields it fills in. It takes data
 * without the purpose code or purpose too, so a reader can check the rest of a code that lacks them.
 */
export function checkUpnQr(upn: Partial<UpnQr>, use: UpnQrUse): { readonly problems: readonly PaymentProblem[]; readonly checks: UpnQrChecks } {
  const problems: PaymentProblem[] = [];
  const payer = checkParty(problems, 'payer', upn.payer, use);
  const recipient = checkParty(problems, 'recipient', upn.recipient, use);
  if (upn.amount !== undefined && (upn.amount < 0 || upn.amount > AMOUNT_MAX)) {
    problems.push(problem('error', 'amount', 'amount', `${label('amount')} is between 0 and 999,999,999.99 EUR.`, String(upn.amount)));
  }
  if (upn.purposeCode !== undefined && !/^[A-Z]{4}$/.test(upn.purposeCode)) problems.push(problem('error', 'format', 'purposeCode', `${label('purposeCode')} is four capital letters (A–Z).`, upn.purposeCode));
  else if (upn.purposeCode !== undefined && !PURPOSE_CODES.has(upn.purposeCode)) {
    problems.push(problem('warning', 'unknown-code', 'purposeCode', `${label('purposeCode')} isn't on ZBS's list of purpose codes (7 August 2019).`, upn.purposeCode));
  }
  checkText(problems, 'purpose', upn.purpose, UPN_QR_PURPOSE_MAX, use);

  if (use === 'issuer') {
    for (const field of ISSUER_NOT_ALLOWED) {
      if (present(upn, field)) problems.push(problem('error', 'not-allowed', field, `${label(field)} is left to the payer on a slip an issuer prints.`));
    }
    for (const field of ISSUER_REQUIRED) {
      if (!present(upn, field)) problems.push(problem('error', 'required', field, `${label(field)} is required on a slip an issuer prints.`));
    }
    for (const field of ISSUER_EXPECTED) {
      if (!present(upn, field)) problems.push(problem('warning', 'expected', field, `${label(field)} is required on a slip an issuer prints, unless the issuer is a humanitarian one.`));
    }
  }

  const checks: UpnQrChecks = {
    ...(payer.iban === undefined ? {} : { payerIban: payer.iban }),
    ...(payer.reference === undefined ? {} : { payerReference: payer.reference }),
    ...(recipient.iban === undefined ? {} : { recipientIban: recipient.iban }),
    ...(recipient.reference === undefined ? {} : { recipientReference: recipient.reference }),
  };
  return { problems, checks };
}
