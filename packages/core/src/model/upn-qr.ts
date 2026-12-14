import * as z from 'zod';
import { calendarDate } from './primitives.ts';

// The data of a UPN QR code (UPN QR standard v1.1, §5.2), with each field's number. Like the invoice
// model, it checks shape only. The formats, check digits and lengths are checked by checkUpnQr, so that
// a code with a wrong field can still be read and reported on.

const field = (number: number, name: string) => z.string().min(1).describe(`${name} (UPN QR field ${number})`);
const mark = (number: number, name: string) => z.boolean().describe(`${name} (UPN QR field ${number}). Marked with X when true.`);

export const UpnQrParty = z.strictObject({
  iban: z.string().min(1).describe('IBAN, without spaces (UPN QR field 2 for the payer, 15 for the recipient)'),
  reference: z.string().min(1).describe('SI or RF payment reference, without spaces (field 5 for the payer, 16 for the recipient)'),
  name: z.string().min(1).describe('Name (field 6 for the payer, 17 for the recipient)'),
  street: z.string().min(1).describe('Street and number (field 7 for the payer, 18 for the recipient)'),
  city: z.string().min(1).describe('Postcode and city (field 8 for the payer, 19 for the recipient)'),
}).partial();
export type UpnQrParty = z.infer<typeof UpnQrParty>;

export const UpnQr = z
  .strictObject({
    payer: UpnQrParty.optional(),
    deposit: mark(3, 'Deposit').optional(),
    withdrawal: mark(4, 'Withdrawal').optional(),
    amount: z.int().describe('Amount (UPN QR field 9). Integer cents of a euro.').optional(),
    paymentDate: calendarDate('Payment date (UPN QR field 10)').optional(),
    urgent: mark(11, 'Urgent').optional(),
    purposeCode: field(12, 'Purpose code, four capital letters such as OTHR'),
    purpose: field(13, 'Purpose of payment'),
    deadline: calendarDate('Payment deadline (UPN QR field 14)').optional(),
    recipient: UpnQrParty.optional(),
  })
  .describe('The data of a UPN QR payment slip code.');
export type UpnQr = z.infer<typeof UpnQr>;
