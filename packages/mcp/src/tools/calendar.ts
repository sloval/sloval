import type { McpServer } from '@modelcontextprotocol/server';
import { addWorkingDays, deadline, FIRST_YEAR, isWorkingDay, LAST_YEAR, workFreeDay, workFreeDays, workingDaysBetween } from '@sloval/lookup/calendar';
import * as z from 'zod';
import { failure, guarded, output } from '../result.ts';
import { WorkFreeDay } from '../schemas.ts';
import { READ_ONLY } from './annotations.ts';

// Slovenian working days and deadlines (T8), offline: the calendar is pure, like core.

const Operation = z.enum(['work_free_days', 'is_working_day', 'add_working_days', 'working_days_between', 'deadline']);

const WorkingDaysOutput = z.strictObject({
  operation: Operation,
  workFreeDays: z.array(WorkFreeDay).optional().describe("work_free_days: the year's work-free days."),
  workingDay: z.boolean().optional().describe('is_working_day: whether the date is one.'),
  workFreeDay: WorkFreeDay.optional().describe('is_working_day: the work-free day on the date, if it is one.'),
  date: z.string().optional().describe("add_working_days: the working day reached. deadline: the deadline's last day. YYYY-MM-DD."),
  workingDays: z.int().optional().describe('working_days_between: the count, end included and start not; negative when end is earlier.'),
  movedFrom: z
    .strictObject({ date: z.string(), because: z.union([WorkFreeDay, z.enum(['Sunday', 'Saturday'])]) })
    .optional()
    .describe('deadline: the day the deadline fell on before it moved, and the day off that moved it.'),
});

export function registerCalendarTools(server: McpServer): void {
  server.registerTool(
    'working_days',
    {
      title: 'Slovenian working days and deadlines',
      description: `Slovenian work-free days (from the holiday act ZPDPD), working days (Monday to Friday, not work-free), and deadlines counted as the Obligations Code (OZ) Art. 62 counts them, for the years ${String(FIRST_YEAR)} to ${String(LAST_YEAR)}. Dates are YYYY-MM-DD.`,
      inputSchema: z.object({
        operation: Operation.describe(
          'work_free_days (year); is_working_day (date); add_working_days (date, count); working_days_between (date, end); deadline (date of the event, amount, unit).',
        ),
        year: z.int().optional(),
        date: z.string().optional().describe('The date, or for deadline the event it counts from, such as the invoice date.'),
        end: z.string().optional().describe('working_days_between: the last date.'),
        count: z.int().optional().describe('add_working_days: working days to add; negative goes back.'),
        amount: z.int().min(0).optional().describe('deadline: its length, e.g. 30.'),
        unit: z.enum(['days', 'weeks', 'months', 'years']).optional().describe('deadline: the unit of amount.'),
        moveFromSaturday: z
          .boolean()
          .optional()
          .describe('deadline: also move a deadline that ends on a Saturday. By default only Sundays and work-free days move one (Art. 62(3)).'),
      }),
      outputSchema: WorkingDaysOutput,
      annotations: READ_ONLY,
    },
    ({ operation, year, date, end, count, amount, unit, moveFromSaturday }) =>
      guarded(() => {
        switch (operation) {
          case 'work_free_days':
            if (year === undefined) return failure('work_free_days needs year.');
            return output(WorkingDaysOutput, { operation, workFreeDays: workFreeDays(year) });
          case 'is_working_day': {
            if (date === undefined) return failure('is_working_day needs date.');
            const holiday = workFreeDay(date);
            return output(WorkingDaysOutput, { operation, workingDay: isWorkingDay(date), ...(holiday === undefined ? {} : { workFreeDay: holiday }) });
          }
          case 'add_working_days':
            if (date === undefined || count === undefined) return failure('add_working_days needs date and count.');
            return output(WorkingDaysOutput, { operation, date: addWorkingDays(date, count) });
          case 'working_days_between':
            if (date === undefined || end === undefined) return failure('working_days_between needs date and end.');
            return output(WorkingDaysOutput, { operation, workingDays: workingDaysBetween(date, end) });
          case 'deadline': {
            if (date === undefined || amount === undefined || unit === undefined) return failure('deadline needs date, amount and unit.');
            const length = unit === 'days' ? { days: amount } : unit === 'weeks' ? { weeks: amount } : unit === 'months' ? { months: amount } : { years: amount };
            const result = deadline(date, length, { moveFromSaturday: moveFromSaturday === true });
            return output(WorkingDaysOutput, { operation, date: result.date, ...(result.movedFrom === undefined ? {} : { movedFrom: result.movedFrom }) });
          }
        }
      }),
  );
}
