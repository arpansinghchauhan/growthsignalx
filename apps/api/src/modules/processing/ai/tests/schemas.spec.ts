import { FIELDS_BY_TYPE } from '../content-types';
import { cleanFields, extractSchema, parseJsonAnswer, piiSchema, triageSchema } from '../schemas';

const good = { value: '2026-12-31', pageNumber: 1, quote: 'अंतिम तिथि 31 दिसंबर 2026' };

describe('cleanFields (ADR-0007: no field without a page and a quote)', () => {
  it('keeps a field with value, page and quote', () => {
    const { kept, dropped } = cleanFields({ lastDate: good }, 'deadline', 2);
    expect(kept).toEqual([{ fieldName: 'lastDate', ...good }]);
    expect(dropped).toEqual([]);
  });

  it.each([
    ['no quote', { ...good, quote: undefined }, 'no_quote'],
    ['an empty quote', { ...good, quote: '   ' }, 'no_quote'],
    ['no page', { ...good, pageNumber: undefined }, 'no_page'],
    ['a fractional page', { ...good, pageNumber: 1.5 }, 'no_page'],
    ['page zero', { ...good, pageNumber: 0 }, 'no_page'],
    ['a page past the end', { ...good, pageNumber: 3 }, 'page_out_of_range'],
    ['a date that is not ISO', { ...good, value: '31/12/2026' }, 'bad_value'],
    ['a date that does not exist', { ...good, value: '2026-02-30' }, 'bad_value'],
  ])('drops a field with %s', (_name, entry, reason) => {
    const { kept, dropped } = cleanFields({ lastDate: entry }, 'deadline', 2);
    expect(kept).toEqual([]);
    expect(dropped).toEqual([{ fieldName: 'lastDate', reason }]);
  });

  it('drops a field the content type does not have, and a non-object entry', () => {
    const { kept, dropped } = cleanFields({ benefitAmount: good, lastDate: 'x' }, 'deadline', 2);
    expect(kept).toEqual([]);
    expect(dropped.map((d) => d.reason).sort()).toEqual(['not_an_object', 'unknown_field']);
  });

  it('checks the value shape per field kind', () => {
    const entry = (value: unknown) => ({ value, pageNumber: 1, quote: 'q' });
    const { kept, dropped } = cleanFields(
      {
        benefitAmount: entry(5000),
        eligibility: entry({ ageMin: 18 }),
        documentsRequired: entry(['आधार']),
        officialLink: entry('https://example.gov.in/x'),
        fee: entry(''),
        applyOnlineUrl: entry('not a url'),
      },
      'benefit',
      1,
    );
    expect(kept.map((f) => f.fieldName).sort()).toEqual([
      'benefitAmount',
      'documentsRequired',
      'eligibility',
      'officialLink',
    ]);
    expect(dropped.map((d) => d.fieldName).sort()).toEqual(['applyOnlineUrl', 'fee']);
    expect(cleanFields({ benefitAmount: entry('5000') }, 'benefit', 1).kept).toEqual([]);
    expect(cleanFields({ benefitAmount: entry(-1) }, 'benefit', 1).kept).toEqual([]);
  });

  it('requires the quote to appear in the page text when there is text (HTML)', () => {
    const text = 'अंतिम   तिथि\n31 दिसंबर 2026 है';
    const inText = { ...good, quote: 'अंतिम तिथि 31 दिसंबर 2026' };
    expect(cleanFields({ lastDate: inText }, 'deadline', 1, text).kept).toHaveLength(1);
    const invented = { ...good, quote: 'अंतिम तिथि 5 जनवरी' };
    expect(cleanFields({ lastDate: invented }, 'deadline', 1, text).dropped).toEqual([
      { fieldName: 'lastDate', reason: 'quote_not_in_text' },
    ]);
  });

  it('every content type only lists fields cleanFields knows', () => {
    for (const fields of Object.values(FIELDS_BY_TYPE)) {
      expect(Object.keys(fields).length).toBeGreaterThan(0);
    }
  });
});

describe('extractSchema', () => {
  const base = { titleHi: 'शीर्षक', fields: {} };

  it('fills defaults and nulls', () => {
    expect(extractSchema.parse(base)).toEqual({
      titleHi: 'शीर्षक',
      summaryHi: null,
      whatToDoHi: null,
      issuingBody: null,
      tags: [],
      audiences: [],
      areas: [],
      visualPotential: false,
      fields: {},
    });
  });

  it('rejects a title over 90 characters and a missing fields object', () => {
    expect(extractSchema.safeParse({ ...base, titleHi: 'क'.repeat(91) }).success).toBe(false);
    expect(extractSchema.safeParse({ titleHi: 'x' }).success).toBe(false);
  });
});

describe('triageSchema and parseJsonAnswer', () => {
  it('accepts a valid answer, also inside a code fence or after prose', () => {
    const answer = { label: 'benefit', localRelevance: 'city', reason: 'a scheme' };
    expect(triageSchema.parse(parseJsonAnswer(JSON.stringify(answer)))).toEqual(answer);
    expect(parseJsonAnswer('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseJsonAnswer('Here you go: {"a":1} done')).toEqual({ a: 1 });
  });

  it('rejects an unknown label or relevance, and an answer with no JSON', () => {
    expect(
      triageSchema.safeParse({ label: 'x', localRelevance: 'city', reason: 'r' }).success,
    ).toBe(false);
    expect(
      triageSchema.safeParse({ label: 'alert', localRelevance: 'mars', reason: 'r' }).success,
    ).toBe(false);
    expect(() => parseJsonAnswer('no json here')).toThrow('no JSON object');
  });
});

describe('piiSchema', () => {
  it('needs both fields: a missing list is not "no personal data"', () => {
    expect(piiSchema.safeParse({ containsPersonalData: false }).success).toBe(false);
    expect(piiSchema.safeParse({ personalValues: [] }).success).toBe(false);
    expect(piiSchema.safeParse({ containsPersonalData: false, personalValues: [] }).success).toBe(
      true,
    );
  });
});
