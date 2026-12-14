import { formatDate, fromCivil, toCivil } from './dates.ts';

// Slovenia's work-free days (dela prosti dnevi), from the holiday act ZPDPD in docs/sources/working-days.
// Art. 1 lists the holidays and names those that aren't work-free. Art. 2 adds Easter Sunday and Monday,
// Whit Sunday, 15 August, 31 October and 25 December. A work-free day on a Sunday isn't moved to the
// Monday (Art. 3). Holidays that aren't work-free, such as 8 June or 7 August, don't change working
// days, so they aren't listed.
//
// The work-free days have been the same since the act's official consolidated text of 2005
// (ZPDPD-UPB1), with two exceptions:
// - 2 January wasn't work-free from 31 May 2012 (ZUJF Art. 82) to 24 December 2016 (ZPDPD-D), so in
//   the years 2013 to 2016;
// - 14 August 2023 was work-free in that year only (ZOPNN-F Art. 15).
// Years before 2006 aren't covered, and later years follow the act as it stands. One-off days set by
// other acts, like ZOPNN-F's, aren't in the holiday act, and this is the only one sloval knows of.
//
// The Slovene names are the act's: for Easter and Whitsun, the days it lists (velikonočna nedelja in
// ponedeljek, binkoštna nedelja). The English names are the government's (gov.si).

export const FIRST_YEAR = 2006;
export const LAST_YEAR = 9999;

export interface WorkFreeDay {
  /** The date, YYYY-MM-DD. */
  readonly date: string;
  readonly name: { readonly sl: string; readonly en: string };
}

type Name = WorkFreeDay['name'];

const NEW_YEAR: Name = { sl: 'novo leto', en: 'New Year Holiday' };
const LABOUR_DAY: Name = { sl: 'praznik dela', en: 'Labour Day' };

const FIXED: [month: number, day: number, name: Name][] = [
  [1, 1, NEW_YEAR],
  [1, 2, NEW_YEAR],
  [2, 8, { sl: 'Prešernov dan, slovenski kulturni praznik', en: 'Prešeren Day, the Slovenian Cultural Holiday' }],
  [4, 27, { sl: 'dan upora proti okupatorju', en: 'Day of Uprising Against the Occupation' }],
  [5, 1, LABOUR_DAY],
  [5, 2, LABOUR_DAY],
  [6, 25, { sl: 'dan državnosti', en: 'Statehood Day' }],
  [8, 15, { sl: 'Marijino vnebovzetje', en: 'Feast of the Assumption' }],
  [10, 31, { sl: 'dan reformacije', en: 'Reformation Day' }],
  [11, 1, { sl: 'dan spomina na mrtve', en: 'Day of Remembrance for the Dead' }],
  [12, 25, { sl: 'božič', en: 'Christmas Day' }],
  [12, 26, { sl: 'dan samostojnosti in enotnosti', en: 'Independence and Unity Day' }],
];

/** Days counted from Easter Sunday. Whit Sunday is the seventh Sunday after Easter. */
const FROM_EASTER: [offset: number, name: Name][] = [
  [0, { sl: 'velikonočna nedelja', en: 'Easter Sunday' }],
  [1, { sl: 'velikonočni ponedeljek', en: 'Easter Monday' }],
  [49, { sl: 'binkoštna nedelja', en: 'Whit Sunday' }],
];

const ONE_OFF: Record<number, [month: number, day: number, name: Name][]> = {
  2023: [[8, 14, { sl: 'dela prost dan v letu 2023 (ZOPNN-F, 15. člen)', en: 'Work-free day in 2023 only (ZOPNN-F, Art. 15)' }]],
};

/** Easter Sunday's day number, by the anonymous Gregorian algorithm (Meeus, Astronomical Algorithms). */
export function easterSunday(year: number): number {
  const a = year % 19;
  const [b, c] = [Math.floor(year / 100), year % 100];
  const [d, e] = [Math.floor(b / 4), b % 4];
  const g = Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const l = (32 + 2 * e + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const monthDay = h + l - 7 * m + 114;
  return fromCivil(year, Math.floor(monthDay / 31), (monthDay % 31) + 1);
}

/** Throws a RangeError for a year the calendar doesn't cover. */
export function checkYear(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_YEAR || year > LAST_YEAR) {
    throw new RangeError(`Slovenian work-free days are covered for the years ${String(FIRST_YEAR)} to ${String(LAST_YEAR)}.`);
  }
}

const cache = new Map<number, ReadonlyMap<number, WorkFreeDay>>();

/** The year's work-free days by day number, in date order. */
function yearDays(year: number): ReadonlyMap<number, WorkFreeDay> {
  const cached = cache.get(year);
  if (cached !== undefined) return cached;
  checkYear(year);
  const days: [number, Name][] = [
    ...FIXED.filter(([month, day]) => !(month === 1 && day === 2 && year >= 2013 && year <= 2016)).map(
      ([month, day, name]): [number, Name] => [fromCivil(year, month, day), name],
    ),
    ...FROM_EASTER.map(([offset, name]): [number, Name] => [easterSunday(year) + offset, name]),
    ...(ONE_OFF[year] ?? []).map(([month, day, name]): [number, Name] => [fromCivil(year, month, day), name]),
  ];
  days.sort(([a], [b]) => a - b);
  const result = new Map(days.map(([day, name]) => [day, Object.freeze({ date: formatDate(day), name: Object.freeze({ ...name }) })]));
  cache.set(year, result);
  return result;
}

/** Slovenia's work-free days in a year, in date order. Throws a RangeError for a year not covered. */
export function workFreeDays(year: number): WorkFreeDay[] {
  return [...yearDays(year).values()];
}

/** The work-free day on a day number, if it is one. Throws a RangeError for a year not covered. */
export function workFreeDayOn(dayNumber: number): WorkFreeDay | undefined {
  return yearDays(toCivil(dayNumber).year).get(dayNumber);
}
