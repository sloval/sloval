import { daysInMonth, formatDate, fromCivil, parseDate, toCivil, weekday } from './dates.ts';
import { FIRST_YEAR, LAST_YEAR, checkYear, workFreeDayOn, type WorkFreeDay } from './work-free-days.ts';

// Working days and deadlines in Slovenia. A working day is Monday to Friday and not a work-free day
// (work-free-days.ts), as banks work. Deadlines follow the Obligations Code (OZ) Art. 62 in
// docs/sources/working-days.

const SATURDAY = 6;
const SUNDAY = 7;

/** More working days than the covered years hold, so a larger count fails at once. */
const MAX_COUNT = (LAST_YEAR - FIRST_YEAR + 1) * 366;

/** The day number of a date written YYYY-MM-DD in a year the calendar covers, or a RangeError. */
function calendarDay(date: string): number {
  const day = parseDate(date);
  if (day === undefined) throw new RangeError('Expected a calendar date written YYYY-MM-DD.');
  checkYear(toCivil(day).year);
  return day;
}

function isWorking(day: number): boolean {
  return weekday(day) < SATURDAY && workFreeDayOn(day) === undefined;
}

/** Whether a date is a working day: Monday to Friday and not a work-free day. */
export function isWorkingDay(date: string): boolean {
  return isWorking(calendarDay(date));
}

/** The work-free day on a date, if it is one. */
export function workFreeDay(date: string): WorkFreeDay | undefined {
  return workFreeDayOn(calendarDay(date));
}

/**
 * The working day `count` working days after a date, or before it when `count` is negative. The date
 * itself isn't counted, so 0 gives the date back, even when it isn't a working day.
 */
export function addWorkingDays(date: string, count: number): string {
  if (!Number.isSafeInteger(count)) throw new RangeError('Expected a whole number of working days.');
  if (Math.abs(count) > MAX_COUNT) throw new RangeError('The count reaches beyond the years the calendar covers.');
  let day = calendarDay(date);
  const step = Math.sign(count);
  for (let left = Math.abs(count); left > 0; ) {
    day += step;
    if (isWorking(day)) left--;
  }
  return formatDate(day);
}

/**
 * The number of working days from `start` to `end`: those passed on the way, `end` included and
 * `start` not, negative when `end` is earlier. It is the count that addWorkingDays takes from `start`
 * to `end`, when `end` is a working day.
 */
export function workingDaysBetween(start: string, end: string): number {
  let day = calendarDay(start);
  const last = calendarDay(end);
  const step = last >= day ? 1 : -1;
  let count = 0;
  while (day !== last) {
    day += step;
    if (isWorking(day)) count++;
  }
  return step * count;
}

/** A deadline's length in one unit, a whole number of days, weeks, months or years. */
export type DeadlineLength = { days: number } | { weeks: number } | { months: number } | { years: number };

export interface DeadlineOptions {
  /**
   * Also move a deadline off a Saturday. Art. 62(3) moves a deadline that ends on a day when by law no
   * work is done, which sloval reads as Sundays and work-free days only.
   */
  moveFromSaturday?: boolean;
}

/** Why a deadline moved: the work-free day it fell on, or the day of the week. */
export type NoWorkDay = WorkFreeDay | 'Sunday' | 'Saturday';

export interface Deadline {
  /** The deadline's last day, YYYY-MM-DD. */
  date: string;
  /** When Art. 62(3) moved the last day: the day it fell on, and why it moved. */
  movedFrom?: { date: string; because: NoWorkDay };
}

/** The length's unit and its number, or a RangeError. */
function unitOf(length: DeadlineLength): ['days' | 'weeks' | 'months' | 'years', number] {
  if (typeof length !== 'object' || (length as DeadlineLength | null) === null) throw new RangeError('Expected one of days, weeks, months or years.');
  const entries = Object.entries(length);
  const [entry] = entries;
  if (entries.length !== 1 || entry === undefined) throw new RangeError('Expected one of days, weeks, months or years.');
  const [unit, value] = entry;
  if (unit !== 'days' && unit !== 'weeks' && unit !== 'months' && unit !== 'years') {
    throw new RangeError('Expected one of days, weeks, months or years.');
  }
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`Expected a whole number of ${unit}, 0 or more.`);
  return [unit, value];
}

/** The same day of the month `months` later, or that month's last day when it is shorter (Art. 62(2)). */
function addMonths(day: number, months: number): number {
  const date = toCivil(day);
  const total = date.year * 12 + date.month - 1 + months;
  const [year, month] = [Math.floor(total / 12), (total % 12) + 1];
  return fromCivil(year, month, Math.min(date.day, daysInMonth(year, month)));
}

/**
 * The last day of a deadline counted from an event, as the Obligations Code (OZ) Art. 62 counts it, for
 * example a payment due 30 days after the invoice date:
 * (1) a deadline in days starts the day after the event and ends at the end of its last day;
 * (2) one in weeks, months or years ends on the day with the event's weekday or day of the month, or on
 *     the month's last day when that month has no such day;
 * (3) one that would end on a day when by law no work is done ends on the next day that isn't one
 *     (naslednji delavnik). sloval takes those days to be Sundays and work-free days, and Saturdays too
 *     when `moveFromSaturday` is set. Otherwise a Saturday counts as a day worked, so a deadline that
 *     falls on a work-free Friday ends on the Saturday.
 */
export function deadline(event: string, length: DeadlineLength, options?: DeadlineOptions): Deadline {
  const start = calendarDay(event);
  const [unit, value] = unitOf(length);
  const end =
    unit === 'days' ? start + value : unit === 'weeks' ? start + 7 * value : addMonths(start, unit === 'months' ? value : 12 * value);
  const moveFromSaturday = options?.moveFromSaturday === true;
  const noWork = (day: number): NoWorkDay | undefined =>
    workFreeDayOn(day) ?? (weekday(day) === SUNDAY ? 'Sunday' : moveFromSaturday && weekday(day) === SATURDAY ? 'Saturday' : undefined);
  const because = noWork(end);
  if (because === undefined) return { date: formatDate(end) };
  let day = end + 1;
  while (noWork(day) !== undefined) day++;
  return { date: formatDate(day), movedFrom: { date: formatDate(end), because } };
}
