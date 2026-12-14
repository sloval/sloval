import * as z from 'zod';

const DECIMAL = /^-?(0|[1-9]\d*)(\.\d+)?$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

const term = (bt: string, name: string): string => `${name} (${bt})`;

/** Whether a YYYY-MM-DD date exists in the calendar. */
export function isCalendarDate(value: string): boolean {
  const match = DATE.exec(value);
  if (match === null) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  return daysInMonth !== undefined && day >= 1 && day <= daysInMonth;
}

/** Free text or an identifier. Present values must not be empty. */
export const text = (bt: string, name: string) => z.string().min(1).describe(term(bt, name));

/**
 * A monetary amount in integer cents (hundredths of the invoice currency).
 * EN 16931 allows at most two decimals for amounts, so cents are exact.
 */
export const amount = (bt: string, name: string) => z.int().describe(`${term(bt, name)}. Integer cents.`);

/** Unit prices, quantities and percentages, kept as decimal strings so no precision is lost. */
export const decimal = (bt: string, name: string) =>
  z
    .string()
    .regex(DECIMAL, 'Expected a decimal string such as "12.5"')
    .describe(`${term(bt, name)}. Decimal string, e.g. "12.5".`);

/** A date as YYYY-MM-DD, described by any text. */
export const calendarDate = (description: string) =>
  z
    .string()
    .regex(DATE, 'Expected a date as YYYY-MM-DD')
    .refine(isCalendarDate, 'Not a calendar date')
    .meta({ format: 'date', description: `${description}. YYYY-MM-DD.` });

export const date = (bt: string, name: string) => calendarDate(term(bt, name));

/**
 * A code from an EN 16931 code list. Membership is checked by validation (the BR-CL rules),
 * not here, so that received invoices with a wrong code can still be read and reported on.
 */
export const code = (bt: string, name: string, list: string) =>
  z.string().min(1).describe(`${term(bt, name)}. Code from ${list}.`);
