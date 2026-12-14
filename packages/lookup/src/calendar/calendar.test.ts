import { describe, expect, it } from 'vitest';
import { formatDate, fromCivil, parseDate, weekday } from './dates.ts';
import { easterSunday, workFreeDays } from './work-free-days.ts';
import { addWorkingDays, deadline, isWorkingDay, workFreeDay, workingDaysBetween, type DeadlineLength, type DeadlineOptions } from './working-days.ts';

const DAY_MS = 86_400_000;

describe('dates', () => {
  it('converts every day from 2006 to 2040 as the platform does, weekday included', () => {
    for (let day = fromCivil(2006, 1, 1); day <= fromCivil(2040, 12, 31); day++) {
      const platform = new Date(day * DAY_MS);
      expect(formatDate(day)).toBe(platform.toISOString().slice(0, 10));
      expect(weekday(day) % 7).toBe(platform.getUTCDay());
      expect(parseDate(formatDate(day))).toBe(day);
    }
  });

  it('accepts only real dates written YYYY-MM-DD', () => {
    expect(parseDate('2028-02-29')).toBe(fromCivil(2028, 2, 29));
    for (const text of ['2026-02-29', '2026-13-01', '2026-00-10', '2026-04-31', '2026-1-01', '20261018', ' 2026-10-18', '']) {
      expect(parseDate(text)).toBeUndefined();
    }
  });
});

describe('work-free days', () => {
  it.each([
    [2006, '2006-04-16'],
    [2008, '2008-03-23'],
    [2011, '2011-04-24'],
    [2013, '2013-03-31'],
    [2016, '2016-03-27'],
    [2019, '2019-04-21'],
    [2024, '2024-03-31'],
    [2025, '2025-04-20'],
    [2026, '2026-04-05'],
    [2027, '2027-03-28'],
    [2028, '2028-04-16'],
    [2038, '2038-04-25'],
    [2285, '2285-03-22'],
  ])('puts Easter Sunday %i on %s', (year, date) => {
    expect(formatDate(easterSunday(year))).toBe(date);
  });

  it('puts Easter where a second algorithm (Oudin, 1940) does, in every year covered', () => {
    for (let year = 2006; year <= 9999; year++) {
      const [g, c] = [year % 19, Math.floor(year / 100)];
      const h = (c - Math.floor(c / 4) - Math.floor((8 * c + 13) / 25) + 19 * g + 15) % 30;
      const i = h - Math.floor(h / 28) * (1 - Math.floor(29 / (h + 1)) * Math.floor((21 - g) / 11));
      const l = i - ((year + Math.floor(year / 4) + i + 2 - c + Math.floor(c / 4)) % 7);
      const month = 3 + Math.floor((l + 40) / 44);
      expect(easterSunday(year)).toBe(fromCivil(year, month, l + 28 - 31 * Math.floor(month / 4)));
    }
  });

  it('lists the work-free days of 2026 under the holiday act', () => {
    expect(workFreeDays(2026)).toEqual([
      { date: '2026-01-01', name: { sl: 'novo leto', en: 'New Year Holiday' } },
      { date: '2026-01-02', name: { sl: 'novo leto', en: 'New Year Holiday' } },
      { date: '2026-02-08', name: { sl: 'Prešernov dan, slovenski kulturni praznik', en: 'Prešeren Day, the Slovenian Cultural Holiday' } },
      { date: '2026-04-05', name: { sl: 'velikonočna nedelja', en: 'Easter Sunday' } },
      { date: '2026-04-06', name: { sl: 'velikonočni ponedeljek', en: 'Easter Monday' } },
      { date: '2026-04-27', name: { sl: 'dan upora proti okupatorju', en: 'Day of Uprising Against the Occupation' } },
      { date: '2026-05-01', name: { sl: 'praznik dela', en: 'Labour Day' } },
      { date: '2026-05-02', name: { sl: 'praznik dela', en: 'Labour Day' } },
      { date: '2026-05-24', name: { sl: 'binkoštna nedelja', en: 'Whit Sunday' } },
      { date: '2026-06-25', name: { sl: 'dan državnosti', en: 'Statehood Day' } },
      { date: '2026-08-15', name: { sl: 'Marijino vnebovzetje', en: 'Feast of the Assumption' } },
      { date: '2026-10-31', name: { sl: 'dan reformacije', en: 'Reformation Day' } },
      { date: '2026-11-01', name: { sl: 'dan spomina na mrtve', en: 'Day of Remembrance for the Dead' } },
      { date: '2026-12-25', name: { sl: 'božič', en: 'Christmas Day' } },
      { date: '2026-12-26', name: { sl: 'dan samostojnosti in enotnosti', en: 'Independence and Unity Day' } },
    ]);
  });

  it('leaves out 2 January in 2013 to 2016, when it was a working day', () => {
    const hasSecondJanuary = (year: number) => workFreeDays(year).some((day) => day.date === `${String(year)}-01-02`);
    expect([2006, 2012, 2013, 2014, 2015, 2016, 2017, 2026].map(hasSecondJanuary)).toEqual([true, true, false, false, false, false, true, true]);
    expect(isWorkingDay('2015-01-02')).toBe(true);
    expect(isWorkingDay('2018-01-02')).toBe(false);
  });

  it('adds 14 August in 2023 only', () => {
    expect(workFreeDay('2023-08-14')?.name.en).toBe('Work-free day in 2023 only (ZOPNN-F, Art. 15)');
    expect(workFreeDay('2022-08-14')).toBeUndefined();
    expect(workFreeDay('2024-08-14')).toBeUndefined();
    expect(isWorkingDay('2023-08-14')).toBe(false);
  });

  it("doesn't count the holidays that aren't work-free", () => {
    for (const date of ['2026-06-08', '2026-08-07', '2026-08-17', '2026-09-15', '2026-09-23', '2027-10-25', '2026-11-10', '2026-11-23']) {
      expect(workFreeDay(date)).toBeUndefined();
      expect(isWorkingDay(date)).toBe(true);
    }
  });

  it("doesn't move a work-free day that falls on a Sunday (Art. 3)", () => {
    expect(workFreeDay('2026-11-01')?.name.sl).toBe('dan spomina na mrtve');
    expect(isWorkingDay('2026-11-02')).toBe(true);
  });

  it('covers 2006 to 9999 only', () => {
    expect(() => workFreeDays(2005)).toThrow(RangeError);
    expect(() => workFreeDays(10_000)).toThrow(RangeError);
    expect(() => workFreeDays(2026.5)).toThrow(RangeError);
    expect(() => isWorkingDay('2005-12-30')).toThrow(RangeError);
    expect(workFreeDays(9999)).toHaveLength(15);
  });
});

describe('working days', () => {
  it('are Monday to Friday, except work-free days', () => {
    expect(['2026-10-16', '2026-10-17', '2026-10-18', '2026-10-19', '2026-04-03', '2026-04-06', '2026-12-25'].map(isWorkingDay)).toEqual([
      true,
      false,
      false,
      true,
      true,
      false,
      false,
    ]);
    expect(() => isWorkingDay('2026-02-29')).toThrow(RangeError);
  });

  it('are added over weekends and work-free days', () => {
    expect(addWorkingDays('2026-12-24', 1)).toBe('2026-12-28');
    expect(addWorkingDays('2026-12-31', 1)).toBe('2027-01-04');
    expect(addWorkingDays('2026-04-02', 2)).toBe('2026-04-07');
    expect(addWorkingDays('2027-01-04', -1)).toBe('2026-12-31');
    expect(addWorkingDays('2026-10-18', 0)).toBe('2026-10-18');
    expect(() => addWorkingDays('2026-10-18', 1.5)).toThrow(RangeError);
    expect(() => addWorkingDays('2026-10-18', 1e9)).toThrow(RangeError);
  });

  it('are counted between two dates', () => {
    expect(workingDaysBetween('2026-10-01', '2026-10-31')).toBe(21);
    // Backwards, 1 October counts and 31 October doesn't: 1 to 30 October has 22 working days.
    expect(workingDaysBetween('2026-10-31', '2026-10-01')).toBe(-22);
    expect(workingDaysBetween('2026-10-18', '2026-10-18')).toBe(0);
  });

  it('are counted and added consistently', () => {
    for (let start = fromCivil(2026, 12, 20); start <= fromCivil(2027, 1, 10); start++) {
      for (let count = -15; count <= 15; count++) {
        const from = formatDate(start);
        const to = addWorkingDays(from, count);
        expect(isWorkingDay(to) || count === 0).toBe(true);
        expect(workingDaysBetween(from, to)).toBe(count);
      }
    }
  });
});

describe('deadline', () => {
  const holiday = (date: string) => ({ date, name: workFreeDay(date)?.name });

  it.each<[string, DeadlineLength, string]>([
    ['2026-10-19', { days: 30 }, '2026-11-18'],
    ['2026-10-19', { weeks: 2 }, '2026-11-02'],
    ['2026-03-31', { months: 1 }, '2026-04-30'],
    ['2028-01-31', { months: 1 }, '2028-02-29'],
    ['2028-02-29', { years: 1 }, '2029-02-28'],
  ])('ends %s plus %o on %s (Art. 62(1) and (2))', (event, length, date) => {
    expect(deadline(event, length)).toEqual({ date });
  });

  it('moves a deadline from a work-free day to the next working day (Art. 62(3))', () => {
    expect(deadline('2026-10-02', { days: 30 })).toEqual({ date: '2026-11-02', movedFrom: { date: '2026-11-01', because: holiday('2026-11-01') } });
    expect(deadline('2026-10-01', { days: 30 })).toEqual({ date: '2026-11-02', movedFrom: { date: '2026-10-31', because: holiday('2026-10-31') } });
    expect(deadline('2026-03-06', { days: 30 })).toEqual({ date: '2026-04-07', movedFrom: { date: '2026-04-05', because: holiday('2026-04-05') } });
    expect(deadline('2025-12-25', { years: 1 })).toEqual({ date: '2026-12-28', movedFrom: { date: '2026-12-25', because: holiday('2026-12-25') } });
  });

  it('moves a deadline from a Sunday', () => {
    expect(deadline('2026-09-18', { days: 30 })).toEqual({ date: '2026-10-19', movedFrom: { date: '2026-10-18', because: 'Sunday' } });
    expect(deadline('2026-11-30', { months: 3 })).toEqual({ date: '2027-03-01', movedFrom: { date: '2027-02-28', because: 'Sunday' } });
    expect(deadline('2026-10-18', { days: 0 })).toEqual({ date: '2026-10-19', movedFrom: { date: '2026-10-18', because: 'Sunday' } });
  });

  it('moves a deadline off a work-free Friday onto the Saturday, unless asked to move it from Saturdays', () => {
    expect(deadline('2025-12-02', { days: 30 })).toEqual({ date: '2026-01-03', movedFrom: { date: '2026-01-01', because: holiday('2026-01-01') } });
    expect(deadline('2025-12-02', { days: 30 }, { moveFromSaturday: true })).toEqual({
      date: '2026-01-05',
      movedFrom: { date: '2026-01-01', because: holiday('2026-01-01') },
    });
  });

  it('leaves a deadline on a Saturday, unless asked to move it', () => {
    expect(deadline('2026-09-17', { days: 30 })).toEqual({ date: '2026-10-17' });
    expect(deadline('2026-09-17', { days: 30 }, { moveFromSaturday: true })).toEqual({ date: '2026-10-19', movedFrom: { date: '2026-10-17', because: 'Saturday' } });
    expect(deadline('2026-01-31', { months: 1 })).toEqual({ date: '2026-02-28' });
    expect(deadline('2026-01-31', { months: 1 }, { moveFromSaturday: true })).toEqual({ date: '2026-03-02', movedFrom: { date: '2026-02-28', because: 'Saturday' } });
  });

  it('refuses a length that is not one whole number of days, weeks, months or years', () => {
    for (const length of [{ days: -1 }, { days: 1.5 }, {}, { days: 1, weeks: 1 }, { hours: 2 }, { days: '30' }, null, 30]) {
      expect(() => deadline('2026-10-19', length as DeadlineLength)).toThrow(RangeError);
    }
    expect(() => deadline('19.10.2026', { days: 30 })).toThrow(RangeError);
    expect(deadline('2026-10-19', { days: 30 }, null as unknown as DeadlineOptions)).toEqual({ date: '2026-11-18' });
  });
});
