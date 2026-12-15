import { daysBetween, istDate, istHour } from './dates';

describe('IST dates', () => {
  it('takes the calendar date in Asia/Kolkata, not in UTC', () => {
    expect(istDate(new Date('2027-01-14T18:29:59Z'))).toBe('2027-01-14');
    expect(istDate(new Date('2027-01-14T18:30:00Z'))).toBe('2027-01-15');
  });

  it('takes the hour in Asia/Kolkata', () => {
    expect(istHour(new Date('2027-01-14T18:29:59Z'))).toBe(23);
    expect(istHour(new Date('2027-01-14T18:30:00Z'))).toBe(0);
    expect(istHour(new Date('2027-01-14T06:00:00Z'))).toBe(11);
  });

  it('counts whole calendar days, forward and backward', () => {
    expect(daysBetween('2027-01-09', '2027-01-15')).toBe(6);
    expect(daysBetween('2027-02-28', '2027-03-01')).toBe(1);
    expect(daysBetween('2027-01-15', '2027-01-09')).toBe(-6);
  });

  it.each(['2027-02-30', '2027-13-01', '15-01-2027', '2027-01-15T00:00:00Z', ''])(
    'refuses %p, which is not a calendar date',
    (value) => {
      expect(() => daysBetween(value, '2027-01-15')).toThrow(RangeError);
    },
  );
});
