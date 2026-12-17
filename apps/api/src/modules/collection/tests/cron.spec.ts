import { cronMatches, parseCron } from '../services/cron';

/** An IST wall-clock time as an instant (IST = UTC+5:30). */
const ist = (iso: string) => new Date(new Date(`${iso}Z`).getTime() - 5.5 * 3_600_000);

describe('cron (IST)', () => {
  it('matches a list of hours at one minute', () => {
    const s = parseCron('0 9,15,21 * * *');
    expect(cronMatches(s, ist('2026-12-17T09:00:00'))).toBe(true);
    expect(cronMatches(s, ist('2026-12-17T15:00:59'))).toBe(true);
    expect(cronMatches(s, ist('2026-12-17T10:00:00'))).toBe(false);
    expect(cronMatches(s, ist('2026-12-17T09:01:00'))).toBe(false);
  });

  it('reads the expression in IST, not UTC', () => {
    const s = parseCron('30 8 * * *');
    expect(cronMatches(s, new Date('2026-12-17T03:00:00Z'))).toBe(true); // 08:30 IST
    expect(cronMatches(s, new Date('2026-12-17T08:30:00Z'))).toBe(false);
  });

  it('supports steps, ranges and every hour', () => {
    expect(cronMatches(parseCron('0 */2 * * *'), ist('2026-12-17T04:00:00'))).toBe(true);
    expect(cronMatches(parseCron('0 */2 * * *'), ist('2026-12-17T05:00:00'))).toBe(false);
    expect(cronMatches(parseCron('0 * * * *'), ist('2026-12-17T05:00:00'))).toBe(true);
    expect(cronMatches(parseCron('15 9-11 * * *'), ist('2026-12-17T10:15:00'))).toBe(true);
    expect(cronMatches(parseCron('5/20 * * * *'), ist('2026-12-17T10:45:00'))).toBe(true);
  });

  it('applies day of week and month, with Sunday as 0 or 7', () => {
    const monday = ist('2026-12-14T09:00:00');
    expect(cronMatches(parseCron('0 9 * * 1'), monday)).toBe(true);
    expect(cronMatches(parseCron('0 9 * * 2'), monday)).toBe(false);
    expect(cronMatches(parseCron('0 9 * 12 *'), monday)).toBe(true);
    expect(cronMatches(parseCron('0 9 * 11 *'), monday)).toBe(false);
    const sunday = ist('2026-12-13T09:00:00');
    expect(cronMatches(parseCron('0 9 * * 7'), sunday)).toBe(true);
    expect(cronMatches(parseCron('0 9 * * 0'), sunday)).toBe(true);
  });

  it('matches either day field when both are restricted (classic cron)', () => {
    const s = parseCron('0 9 13 * 1'); // the 13th, or any Monday
    expect(cronMatches(s, ist('2026-12-13T09:00:00'))).toBe(true); // Sunday the 13th
    expect(cronMatches(s, ist('2026-12-14T09:00:00'))).toBe(true); // Monday the 14th
    expect(cronMatches(s, ist('2026-12-15T09:00:00'))).toBe(false);
  });

  it.each(['', '* * * *', '60 * * * *', '* 24 * * *', '*/0 * * * *', 'a * * * *', '5-2 * * * *'])(
    'rejects "%s"',
    (expression) => {
      expect(() => parseCron(expression)).toThrow(RangeError);
    },
  );
});
