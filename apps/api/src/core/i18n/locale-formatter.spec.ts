import { LocaleFormatter } from './locale-formatter';

describe('LocaleFormatter', () => {
  const formatter = new LocaleFormatter();

  describe('rupees', () => {
    it.each([
      [120000, '₹1,20,000'],
      [0, '₹0'],
      [999, '₹999'],
      [1000, '₹1,000'],
      [25000000, '₹2,50,00,000'],
      [12.5, '₹12.50'],
      [-500, '-₹500'],
    ])('formats %p as %s with Indian grouping', (amount, expected) => {
      expect(formatter.formatRupees(amount)).toBe(expected);
    });

    it('rounds to whole paise', () => {
      expect(formatter.formatRupees(99.999)).toBe('₹100');
    });

    it.each([NaN, Infinity])('refuses %p', (amount) => {
      expect(() => formatter.formatRupees(amount)).toThrow(RangeError);
    });
  });

  describe('dates', () => {
    it('writes a calendar date in Hindi', () => {
      expect(formatter.formatDate('2027-01-15')).toBe('15 जनवरी 2027');
    });

    it('has a Hindi name for every month', () => {
      const months = Array.from({ length: 12 }, (_, month) =>
        formatter.formatDate(`2027-${String(month + 1).padStart(2, '0')}-01`),
      );
      expect(months.map((text) => text.split(' ')[1])).toEqual([
        'जनवरी',
        'फ़रवरी',
        'मार्च',
        'अप्रैल',
        'मई',
        'जून',
        'जुलाई',
        'अगस्त',
        'सितंबर',
        'अक्टूबर',
        'नवंबर',
        'दिसंबर',
      ]);
    });

    it('shows an instant on its date in Asia/Kolkata', () => {
      expect(formatter.formatDate(new Date('2027-01-14T20:00:00Z'))).toBe('15 जनवरी 2027');
    });

    it('refuses a date that does not exist', () => {
      expect(() => formatter.formatDate('2027-02-30')).toThrow(RangeError);
    });
  });

  describe('countdown', () => {
    const now = new Date('2027-01-09T06:00:00Z');

    it('says how many days are left', () => {
      expect(formatter.countdown('2027-01-15', now)).toBe('6 दिन बाकी');
    });

    it('says today is the last day', () => {
      expect(formatter.countdown('2027-01-09', now)).toBe('आज आखिरी दिन');
    });

    it('returns nothing once the deadline has passed', () => {
      expect(formatter.countdown('2027-01-08', now)).toBeNull();
    });

    it('changes the day at midnight in India', () => {
      expect(formatter.countdown('2027-01-10', new Date('2027-01-09T18:29:00Z'))).toBe(
        '1 दिन बाकी',
      );
      expect(formatter.countdown('2027-01-10', new Date('2027-01-09T18:30:00Z'))).toBe(
        'आज आखिरी दिन',
      );
    });
  });
});
