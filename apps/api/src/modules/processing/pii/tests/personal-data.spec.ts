import {
  REDACTED,
  findPersonalData,
  hasPersonalData,
  jsonHasPersonalData,
  normalizeDigits,
  redactText,
} from '../personal-data';

// Every value below is synthetic: invented numbers and names, no real person.
describe('personal-data detection', () => {
  it.each([
    ['9876543210', 'plain ten digits'],
    ['98765 43210', 'grouped 5-5'],
    ['+91 98765 43210', '+91 prefix'],
    ['+91-9876543210', '+91 with dash'],
    ['919876543210', '91 prefix without plus'],
    ['09876543210', '0 prefix'],
    ['९८७६५४३२१०', 'Devanagari digits'],
    ['९८७६५ ४३२१०', 'Devanagari digits, grouped'],
  ])('finds the mobile number in %s (%s)', (text) => {
    const [match] = findPersonalData(`संपर्क ${text} पर करें`);
    expect(match?.kind === 'mobile' || match?.kind === 'aadhaar').toBe(true);
    expect(redactText(`संपर्क ${text} पर करें`).text).toBe(`संपर्क ${REDACTED} पर करें`);
  });

  it.each([
    ['2345 6789 0123', 'grouped by four'],
    ['234567890123', 'plain twelve digits'],
    ['2345-6789-0123', 'dashes'],
    ['२३४५ ६७८९ ०१२३', 'Devanagari digits'],
  ])('finds the Aadhaar-like number %s (%s)', (text) => {
    const matches = findPersonalData(`आधार संख्या ${text}`);
    expect(matches.some((m) => m.kind === 'aadhaar')).toBe(true);
    expect(redactText(`आधार संख्या ${text}`).text).toBe(`आधार संख्या ${REDACTED}`);
  });

  it.each([
    'House No. 12/3, Block C, Test Nagar',
    'H.No 45, Sector 9',
    'मकान नं. 123, ब्लॉक ए, टेस्ट नगर',
    'प्लॉट संख्या 7B, टेस्ट विहार',
    'Flat no 402',
  ])('finds the house address %s', (address) => {
    const matches = findPersonalData(`पता: ${address}`);
    expect(matches.some((m) => m.kind === 'address')).toBe(true);
    expect(redactText(`पता: ${address}`).text).toBe(`पता: ${REDACTED}`);
  });

  it('strips the listed names the model read, across line breaks and case', () => {
    const text = 'आवंटी: Testnaam   Kumar और टेस्टनाम देवी को प्लॉट';
    const result = redactText(text, ['testnaam kumar', 'टेस्टनाम देवी']);
    expect(result.text).toBe(`आवंटी: ${REDACTED} और ${REDACTED} को प्लॉट`);
    expect(result.kinds).toEqual(['listed_value']);
  });

  it('leaves public notice text alone', () => {
    const notice =
      'अंतिम तिथि 31 दिसंबर 2026 है। शुल्क ₹1,500। हेल्पलाइन 1800-180-5145। प्लॉट आवंटन योजना, वार्ड 12।';
    expect(hasPersonalData(notice)).toBe(false);
    expect(redactText(notice)).toEqual({ text: notice, count: 0, kinds: [] });
  });

  it('does not touch amounts and dates written with commas or slashes', () => {
    expect(hasPersonalData('राशि ₹12,34,56,789 और दिनांक 17/12/2026')).toBe(false);
  });

  it('merges overlapping matches into one replacement and never prints a tail', () => {
    const text = 'फोन +91 98765 43210 अंत';
    const result = redactText(text, ['91 98765']);
    expect(result.text).toBe(`फोन ${REDACTED} अंत`);
    expect(result.count).toBe(1);
  });

  it('is idempotent: stripped text has nothing left to strip', () => {
    const once = redactText('9876543210, Testnaam Kumar, 2345 6789 0123', ['Testnaam Kumar']);
    expect(redactText(once.text, ['Testnaam Kumar'])).toEqual({
      text: once.text,
      count: 0,
      kinds: [],
    });
  });

  it('keeps offsets valid when Devanagari digits are normalised', () => {
    expect(normalizeDigits('१२३')).toBe('123');
    expect(normalizeDigits('abc')).toBe('abc');
  });

  it('ignores one-character listed values so a stray letter cannot erase a notice', () => {
    expect(hasPersonalData('सूचना जारी', ['स'])).toBe(false);
  });

  it('looks inside JSON values and keys', () => {
    expect(jsonHasPersonalData({ a: ['x', { b: '9876543210' }] })).toBe(true);
    expect(jsonHasPersonalData({ phone9876543210: 'x' })).toBe(true);
    expect(jsonHasPersonalData({ lastDate: '2026-12-31', amount: 1500 })).toBe(false);
  });

  it('finds an identifier returned as a number, also nested', () => {
    expect(jsonHasPersonalData(9876543210)).toBe(true);
    expect(jsonHasPersonalData({ contact: { phone: 919876543210 } })).toBe(true);
    expect(jsonHasPersonalData([[{ id: 234567890123 }]])).toBe(true);
    expect(jsonHasPersonalData({ fee: 1500, seats: 40, year: 2026 })).toBe(false);
  });

  it('matches a listed number printed as a number', () => {
    expect(jsonHasPersonalData(4455667, ['4455667'])).toBe(true);
  });

  it('matches canonically equivalent spellings, punctuation, order and partial names', () => {
    const decomposed = 'क़ासिम'.normalize('NFD');
    const composed = 'क़ासिम'.normalize('NFC');
    expect(hasPersonalData(`श्री ${decomposed}`, [composed])).toBe(true);
    expect(hasPersonalData(`श्री ${composed}`, [decomposed])).toBe(true);
    expect(hasPersonalData('KUMAR, Testnaam.', ['Testnaam Kumar'])).toBe(true);
    expect(hasPersonalData('Testnaam-Kumar', ['Testnaam Kumar'])).toBe(true);
    expect(hasPersonalData('Te\u200bstnaam Kumar', ['Testnaam Kumar'])).toBe(true);
    expect(hasPersonalData('आवेदक: Testnaam', ['Testnaam Kumar'])).toBe(true);
    const out = redactText('Testnaam, 31/12/2026, ₹1,500', ['Testnaam Kumar']).text;
    expect(out).toContain('31/12/2026');
    expect(out).toContain('₹1,500');
    expect(out).not.toContain('Testnaam');
  });
});
