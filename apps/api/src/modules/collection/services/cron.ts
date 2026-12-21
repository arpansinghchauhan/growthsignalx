/**
 * A five-field cron expression (minute hour day-of-month month day-of-week) as used in
 * `sources.yaml`, read in IST. Supports `*`, numbers, lists, ranges and `/step`. No names, no `?`.
 * Like classic cron, when both day fields are restricted a day matches if either one does.
 */
export interface CronSchedule {
  minutes: ReadonlySet<number>;
  hours: ReadonlySet<number>;
  daysOfMonth: ReadonlySet<number>;
  months: ReadonlySet<number>;
  daysOfWeek: ReadonlySet<number>;
  dayOfMonthRestricted: boolean;
  dayOfWeekRestricted: boolean;
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const FIELDS = [
  { name: 'minute', min: 0, max: 59 },
  { name: 'hour', min: 0, max: 23 },
  { name: 'day of month', min: 1, max: 31 },
  { name: 'month', min: 1, max: 12 },
  { name: 'day of week', min: 0, max: 7 },
] as const;

function parseField(text: string, { name, min, max }: (typeof FIELDS)[number]): Set<number> {
  const values = new Set<number>();
  for (const part of text.split(',')) {
    const match = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(part);
    if (!match) throw new RangeError(`Bad cron ${name}: "${text}"`);
    const [, range, stepText] = match as unknown as [string, string, string | undefined];
    const step = stepText === undefined ? 1 : Number(stepText);
    if (step < 1) throw new RangeError(`Bad cron ${name} step: "${text}"`);
    let from: number;
    let to: number;
    if (range === '*') {
      from = min;
      to = max;
    } else if (range.includes('-')) {
      [from, to] = range.split('-').map(Number) as [number, number];
    } else {
      from = Number(range);
      // "5/15" means 5 and then every 15 up to the end of the range.
      to = stepText === undefined ? from : max;
    }
    if (from < min || to > max || from > to) throw new RangeError(`Bad cron ${name}: "${text}"`);
    for (let value = from; value <= to; value += step) values.add(value);
  }
  return values;
}

export function parseCron(expression: string): CronSchedule {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5) throw new RangeError(`A cron needs 5 fields: "${expression}"`);
  const [minutes, hours, daysOfMonth, months, daysOfWeek] = parts.map((part, i) =>
    parseField(part, FIELDS[i]!),
  ) as [Set<number>, Set<number>, Set<number>, Set<number>, Set<number>];
  // Sunday is both 0 and 7.
  if (daysOfWeek.has(7)) daysOfWeek.add(0);
  return {
    minutes,
    hours,
    daysOfMonth,
    months,
    daysOfWeek,
    dayOfMonthRestricted: parts[2] !== '*',
    dayOfWeekRestricted: parts[4] !== '*',
  };
}

/** True when the schedule fires in the IST minute that contains `instant`. */
export function cronMatches(schedule: CronSchedule, instant: Date): boolean {
  const ist = new Date(instant.getTime() + IST_OFFSET_MS);
  if (!schedule.minutes.has(ist.getUTCMinutes()) || !schedule.hours.has(ist.getUTCHours())) {
    return false;
  }
  if (!schedule.months.has(ist.getUTCMonth() + 1)) return false;
  const dom = schedule.daysOfMonth.has(ist.getUTCDate());
  const dow = schedule.daysOfWeek.has(ist.getUTCDay());
  if (schedule.dayOfMonthRestricted && schedule.dayOfWeekRestricted) return dom || dow;
  return dom && dow;
}
