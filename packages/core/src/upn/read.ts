import { isCalendarDate } from '../model/primitives.ts';
import { UpnQr, type UpnQrParty } from '../model/upn-qr.ts';
import { hasErrors, type PaymentProblem } from '../payment/problems.ts';
import { checkUpnQr, UPN_QR_MAX_LENGTH, type UpnQrChecks } from './check.ts';
import { decodeIso88592 } from './iso8859-2.ts';

// Reads the text of a UPN QR code (standard v1.1, §5.2) leniently: every problem is reported, and the
// fields that could be read are kept. Text from the code goes only in problems' values, never in their
// messages, because a code on a bill is untrusted data.

export interface UpnQrRead {
  /** The code's data, when its fields could be read into the model, check-digit problems or not. */
  readonly upnQr: UpnQr | undefined;
  /** The 20 fields as read, without their LFs. */
  readonly fields: readonly string[];
  /** Whether the code has no errors at all. */
  readonly valid: boolean;
  readonly problems: readonly PaymentProblem[];
  /** The check-digit results of the IBANs and references the code has. */
  readonly checks: UpnQrChecks;
}

const FIELDS = 20;
// Far more than any QR code holds, so a huge input is refused before it is read.
const MAX_INPUT = 10_000;

function error(code: string, message: string, field?: string, value?: string): PaymentProblem {
  return { code, severity: 'error', message, ...(field === undefined ? {} : { field }), ...(value === undefined ? {} : { value }) };
}

/** A DD.MM.YYYY date as YYYY-MM-DD, when it is a calendar date. */
function isoDate(value: string): string | undefined {
  const match = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(value);
  const date = match === null ? undefined : `${match[3] ?? ''}-${match[2] ?? ''}-${match[1] ?? ''}`;
  return date !== undefined && isCalendarDate(date) ? date : undefined;
}

/** Reads a UPN QR code from its text, or from the bytes the QR code holds (ISO 8859-2). */
export function readUpnQr(payload: string | Uint8Array): UpnQrRead {
  const fail = (problem: PaymentProblem): UpnQrRead => ({ upnQr: undefined, fields: [], valid: false, problems: [problem], checks: {} });
  if (payload.length > MAX_INPUT) return fail(error('length', 'The input is far longer than a UPN QR code can be.'));
  const text = typeof payload === 'string' ? payload : decodeIso88592(payload);
  const parts = text.split('\n');
  if (parts[0] !== 'UPNQR') return fail(error('leading-style', 'A UPN QR code starts with UPNQR on its first line.', undefined, parts[0]));

  const problems: PaymentProblem[] = [];
  // Twenty fields, each ending with LF, so the text splits into the fields and the reserve after them.
  if (parts.length === FIELDS) problems.push(error('line-feed', 'Field 20 ends with LF, like the others.'));
  else if (parts.length < FIELDS) problems.push(error('fields', 'A UPN QR code has 20 fields, each ending with LF.', undefined, String(parts.length)));
  const fields = Array.from({ length: FIELDS }, (_, index) => parts[index] ?? '');
  const reserve = parts.slice(FIELDS).join('\n');
  // The reserve holds spaces only, and it too fits in the 411 characters of the code.
  if (!/^ *$/.test(reserve) || (text.length > UPN_QR_MAX_LENGTH && text.length - reserve.length <= UPN_QR_MAX_LENGTH)) {
    problems.push({ code: 'reserve', severity: 'warning', message: 'The reserve after field 20 is blank or spaces, within the 411 characters of the code.', value: reserve });
  }

  const length = fields.slice(0, FIELDS - 1).reduce((total, field) => total + field.length + 1, 0);
  if (fields[FIELDS - 1] !== String(length).padStart(3, '0')) {
    problems.push(error('checksum', 'Field 20 is the length of fields 1 to 19 with their LFs, as three digits.', undefined, fields[FIELDS - 1]));
  }
  if (length + 4 > UPN_QR_MAX_LENGTH) problems.push(error('length', 'The fields hold more than the 411 characters a UPN QR code has.', undefined, String(length + 4)));

  // The fields, by number, into the model's shape. A value that can't be read is reported and left out.
  const at = (number: number): string => fields[number - 1] ?? '';
  const party = (iban: number, reference: number, name: number): UpnQrParty => {
    const entries: [keyof UpnQrParty, string][] = [
      ['iban', at(iban)],
      ['reference', at(reference)],
      ['name', at(name)],
      ['street', at(name + 1)],
      ['city', at(name + 2)],
    ];
    return Object.fromEntries(entries.filter(([, value]) => value !== ''));
  };
  const data: Partial<UpnQr> = {};
  const payer = party(2, 5, 6);
  if (Object.keys(payer).length > 0) data.payer = payer;
  const recipient = party(15, 16, 17);
  if (Object.keys(recipient).length > 0) data.recipient = recipient;
  for (const [number, key, name] of [
    [3, 'deposit', 'The deposit mark'],
    [4, 'withdrawal', 'The withdrawal mark'],
    [11, 'urgent', 'The urgent mark'],
  ] as const) {
    if (at(number) === 'X') data[key] = true;
    else if (at(number) !== '') problems.push(error('mark', `${name} is X or blank.`, key, at(number)));
  }
  if (/^\d{11}$/.test(at(9))) data.amount = Number(at(9));
  else if (at(9) !== '') problems.push(error('amount', 'The amount is 11 digits: the cents with leading zeros.', 'amount', at(9)));
  for (const [number, key, name] of [
    [10, 'paymentDate', 'The payment date'],
    [14, 'deadline', 'The payment deadline'],
  ] as const) {
    const date = isoDate(at(number));
    if (date !== undefined) data[key] = date;
    else if (at(number) !== '') problems.push(error('date', `${name} is a calendar date as DD.MM.YYYY.`, key, at(number)));
  }
  if (at(12) !== '') data.purposeCode = at(12);
  else problems.push(error('required', 'The purpose code is required.', 'purposeCode'));
  if (at(13) !== '') data.purpose = at(13);
  else problems.push(error('required', 'The purpose is required.', 'purpose'));

  // Every field read is checked, even when the code lacks its purpose and so has no model data.
  const checked = checkUpnQr(data, 'any');
  const all = [...problems, ...checked.problems];
  const parsed = UpnQr.safeParse(data);
  return { upnQr: parsed.success ? parsed.data : undefined, fields, valid: !hasErrors(all), problems: all, checks: checked.checks };
}
