// How the renderer writes numbers and dates. Slovene groups thousands with a dot and writes the
// decimals after a comma (1.234,56), puts a space before a percent sign (22 %) and writes dates as
// »7. 2. 2022«; English uses 1,234.56, 22% and »7 Feb 2022«. Amounts are integer cents, and prices,
// quantities and rates the model's decimal strings, so nothing goes through floating point. The spaces
// within an amount with its currency, a percentage and a date are non-breaking, so a line never breaks
// inside one.

export type Language = 'sl' | 'en';

export const LANGUAGES: readonly Language[] = ['sl', 'en'];

const NBSP = '\u00A0';

const SEPARATORS: Record<Language, { group: string; decimal: string }> = {
  sl: { group: '.', decimal: ',' },
  en: { group: ',', decimal: '.' },
};

const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function group(digits: string, separator: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, separator);
}

/**
 * A decimal string, such as »1234.5« or »-0.25«, with the language's separators, and with at least
 * `minimumDecimals` decimals. Decimals are never dropped: the value is shown as precise as written.
 */
export function formatNumber(value: string, language: Language, minimumDecimals = 0): string {
  const match = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(value.trim());
  if (match === null) return value;
  const [, sign = '', whole = '', written = ''] = match;
  const { group: groupSeparator, decimal } = SEPARATORS[language];
  const integer = group(whole === '' ? '0' : whole, groupSeparator);
  const fraction = written.padEnd(minimumDecimals, '0');
  return `${sign === '-' ? '-' : ''}${integer}${fraction === '' ? '' : `${decimal}${fraction}`}`;
}

/** A price, with at least two decimals: »25,00«. */
export function formatPrice(value: string, language: Language): string {
  return formatNumber(value, language, 2);
}

/** An amount in cents, with two decimals. */
export function formatAmount(cents: number, language: Language): string {
  const sign = cents < 0 ? '-' : '';
  const digits = String(Math.abs(cents)).padStart(3, '0');
  return formatNumber(`${sign}${digits.slice(0, -2)}.${digits.slice(-2)}`, language);
}

/** An amount in cents with its currency: »1.234,56 EUR«. */
export function formatMoney(cents: number, currency: string, language: Language): string {
  return `${formatAmount(cents, language)}${NBSP}${currency}`;
}

/** A percentage from a decimal string: »22 %« or »22%«. */
export function formatPercent(value: string, language: Language): string {
  return `${formatNumber(value, language)}${language === 'sl' ? `${NBSP}%` : '%'}`;
}

/** A date and time written YYYY-MM-DDThh:mm(:ss): the date as formatDate writes it, then the time. Anything else is returned as it is. */
export function formatDateTime(value: string, language: Language): string {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}(?::\d{2})?)/.exec(value);
  return match === null ? value : `${formatDate(match[1] ?? '', language)} ${match[2] ?? ''}`;
}

/** A date written YYYY-MM-DD: »7. 2. 2022« or »7 Feb 2022«. Anything else is returned as it is. */
export function formatDate(value: string, language: Language): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (match === null) return value;
  const [, year = '', month = '', day = ''] = match;
  return language === 'sl'
    ? `${String(Number(day))}.${NBSP}${String(Number(month))}.${NBSP}${year}`
    : `${String(Number(day))}${NBSP}${MONTHS_EN[Number(month) - 1] ?? month}${NBSP}${year}`;
}
