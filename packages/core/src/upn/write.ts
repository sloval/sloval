import { UpnQr } from '../model/upn-qr.ts';
import { checkIban } from '../payment/iban.ts';
import { hasErrors, type PaymentProblem } from '../payment/problems.ts';
import { checkReference } from '../payment/reference.ts';
import { checkUpnQr, UPN_QR_MAX_LENGTH, type UpnQrChecks } from './check.ts';
import { encodeIso88592 } from './iso8859-2.ts';

// Writes the text of a UPN QR code (standard v1.1, §5.2): 20 fields, each ending with LF, the last
// being the length of fields 1 to 19 with their LFs. Every character is one byte in ISO 8859-2.

export interface UpnQrCreation {
  /** The code's text, when the data has no errors. */
  readonly text: string | undefined;
  /** The same text in ISO 8859-2, the bytes the QR code holds. */
  readonly bytes: Uint8Array | undefined;
  readonly problems: readonly PaymentProblem[];
  readonly checks: UpnQrChecks;
}

const DAY_FIRST = (date: string | undefined): string => (date === undefined ? '' : date.split('-').reverse().join('.'));
const MARK = (marked: boolean | undefined): string => (marked === true ? 'X' : '');

/** The 20 fields of the code, without their LFs, unchecked. IBANs and references are written in electronic form. */
function upnQrFields(upn: UpnQr): string[] {
  const iban = (value: string | undefined): string => (value === undefined ? '' : checkIban(value).iban);
  const reference = (value: string | undefined): string => (value === undefined ? '' : checkReference(value).reference);
  const fields = [
    'UPNQR',
    iban(upn.payer?.iban),
    MARK(upn.deposit),
    MARK(upn.withdrawal),
    reference(upn.payer?.reference),
    upn.payer?.name ?? '',
    upn.payer?.street ?? '',
    upn.payer?.city ?? '',
    upn.amount === undefined ? '' : String(upn.amount).padStart(11, '0'),
    DAY_FIRST(upn.paymentDate),
    MARK(upn.urgent),
    upn.purposeCode,
    upn.purpose,
    DAY_FIRST(upn.deadline),
    iban(upn.recipient?.iban),
    reference(upn.recipient?.reference),
    upn.recipient?.name ?? '',
    upn.recipient?.street ?? '',
    upn.recipient?.city ?? '',
  ];
  // Field 20: the length of fields 1 to 19, each with its LF.
  const length = fields.reduce((total, field) => total + field.length + 1, 0);
  return [...fields, String(length).padStart(3, '0')];
}

function modelProblems(input: unknown): PaymentProblem[] {
  const parsed = UpnQr.safeParse(input);
  if (parsed.success) return [];
  return parsed.error.issues.map((issue) => {
    const field = issue.path.map(String).join('.');
    // Unknown keys are named by the data, so they go in the value, never in the message.
    if (issue.code === 'unrecognized_keys') {
      return { code: 'model', severity: 'error', message: "The data has fields a UPN QR code doesn't have; the value lists them.", ...(field === '' ? {} : { field }), value: issue.keys.join(', ') };
    }
    return { code: 'model', severity: 'error', message: issue.message, ...(field === '' ? {} : { field }) };
  });
}

/**
 * Creates the text of a UPN QR code for a slip that an issuer prints for its payer: checks the data
 * and writes the code's fields. The text is undefined when there are errors.
 */
export function createUpnQr(input: unknown): UpnQrCreation {
  const parsed = UpnQr.safeParse(input);
  if (!parsed.success) return { text: undefined, bytes: undefined, problems: modelProblems(input), checks: {} };
  const { problems, checks } = checkUpnQr(parsed.data, 'issuer');
  const text = upnQrFields(parsed.data)
    .map((field) => `${field}\n`)
    .join('');
  const all = [...problems];
  if (text.length > UPN_QR_MAX_LENGTH) {
    all.push({ code: 'length', severity: 'error', message: 'The code has more than the 411 characters a UPN QR code holds. Shorten the text fields.', value: String(text.length) });
  }
  const bytes = encodeIso88592(text);
  if (hasErrors(all) || bytes === undefined) return { text: undefined, bytes: undefined, problems: all, checks };
  return { text, bytes, problems: all, checks };
}
