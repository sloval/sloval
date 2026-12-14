import { mod97 } from './mod97.ts';
import { hasErrors, type PaymentProblem } from './problems.ts';

// IBANs (ISO 13616): a country code, two check digits valid under ISO 7064 MOD 97-10, and the national
// account number. The length of each country's IBAN comes from the SWIFT IBAN registry, which isn't in
// docs/sources; only the Slovenian one is checked, from the UPN QR standard (SI56 9999 9999 9999 999).

export interface IbanCheck {
  /** The IBAN in its electronic form: upper case, without spaces. */
  readonly iban: string;
  /** The country code, when the IBAN starts with one. */
  readonly country: string | undefined;
  readonly valid: boolean;
  readonly problems: readonly PaymentProblem[];
}

export function checkIban(input: string): IbanCheck {
  const iban = input.replaceAll(' ', '').toUpperCase();
  const country = /^[A-Z]{2}/.exec(iban)?.[0];
  const problems: PaymentProblem[] = [];
  if (!/^[A-Z]{2}[0-9]{2}[A-Z0-9]{1,30}$/.test(iban)) {
    problems.push({ code: 'format', severity: 'error', message: 'An IBAN has a country code, two check digits and up to 30 letters or digits.', value: input });
  } else if (country === 'SI' && !/^SI[0-9]{17}$/.test(iban)) {
    problems.push({ code: 'length', severity: 'error', message: 'A Slovenian IBAN has SI and 17 digits.', value: input });
  } else if (mod97(iban.slice(4) + iban.slice(0, 4)) !== 1 || ['00', '01', '99'].includes(iban.slice(2, 4))) {
    // The check digits are 98 minus a remainder by 97, so 00, 01 and 99, which would also pass, never occur.
    problems.push({ code: 'check-digits', severity: 'error', message: "The IBAN's check digits don't match the rest of it.", value: input });
  }
  return { iban, country, valid: !hasErrors(problems), problems };
}

/** The visual form of an IBAN, in groups of four: "SI56 0510 0801 0486 080". */
export function formatIban(iban: string): string {
  return iban.replaceAll(' ', '').toUpperCase().replace(/(.{4})(?=.)/g, '$1 ');
}
