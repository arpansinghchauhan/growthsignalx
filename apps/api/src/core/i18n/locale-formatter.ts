import { daysBetween, istDate, parseIsoDate } from '../../shared/utils/dates';
import hi from './hi.json';

const indianNumber = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const indianPaise = new Intl.NumberFormat('en-IN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/**
 * Money, dates and deadlines as Hindi readers see them (Feature006 §5).
 * A date is a `YYYY-MM-DD` calendar date, or an instant that is shown on its date in IST.
 */
export class LocaleFormatter {
  formatRupees(amount: number): string {
    if (!Number.isFinite(amount)) throw new RangeError(`Not an amount: ${amount}`);
    const rounded = Math.round(Math.abs(amount) * 100) / 100;
    const sign = amount < 0 && rounded > 0 ? '-' : '';
    const format = Number.isInteger(rounded) ? indianNumber : indianPaise;
    return `${sign}₹${format.format(rounded)}`;
  }

  formatDate(date: string | Date): string {
    const { year, month, day } = parseIsoDate(this.calendarDate(date));
    return `${day} ${hi.date.months[month - 1]} ${year}`;
  }

  /** Null once the deadline has passed: the caller shows its closed state. */
  countdown(deadline: string | Date, now: Date = new Date()): string | null {
    const days = daysBetween(istDate(now), this.calendarDate(deadline));
    if (days < 0) return null;
    if (days === 0) return hi.countdown.lastDay;
    if (days === 1) return hi.countdown.oneDayLeft;
    return hi.countdown.daysLeft.replace('{days}', String(days));
  }

  private calendarDate(date: string | Date): string {
    return typeof date === 'string' ? date : istDate(date);
  }
}
