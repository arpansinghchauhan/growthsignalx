/** India has one time zone and no daylight saving, so IST is a fixed offset from UTC. */
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The calendar date (`YYYY-MM-DD`) in Asia/Kolkata at this instant. */
export function istDate(instant: Date): string {
  return new Date(instant.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** Reads a `YYYY-MM-DD` calendar date; throws RangeError for anything else, including 30 February. */
export function parseIsoDate(value: string): { year: number; month: number; day: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const time = match ? Date.parse(`${value}T00:00:00Z`) : NaN;
  if (!match || Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== value) {
    throw new RangeError(`Not a calendar date (YYYY-MM-DD): "${value}"`);
  }
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

/** Whole calendar days from `from` to `to`; negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  const utc = (value: string) => {
    const { year, month, day } = parseIsoDate(value);
    return Date.UTC(year, month - 1, day);
  };
  return (utc(to) - utc(from)) / DAY_MS;
}

/** The hour of the day (0-23) in Asia/Kolkata at this instant. */
export function istHour(instant: Date): number {
  return new Date(instant.getTime() + IST_OFFSET_MS).getUTCHours();
}
