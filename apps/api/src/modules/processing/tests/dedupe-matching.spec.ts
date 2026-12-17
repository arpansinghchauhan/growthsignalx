import {
  datesOverlap,
  isCorrigendum,
  matchReason,
  titleSimilarity,
  type DedupeFacts,
} from '../dedupe/matching';
import { resolveScope } from '../dedupe/scope';

function facts(overrides: Partial<DedupeFacts> = {}): DedupeFacts {
  return {
    issuingBody: 'नगर निगम कानपुर',
    titleHi: 'मुख्यमंत्री कन्या सुमंगला योजना में आवेदन शुरू',
    officialLink: null,
    lastDate: null,
    opensOn: null,
    eventDate: null,
    ...overrides,
  };
}

describe('titleSimilarity', () => {
  it('is 1 for the same title and 0 for unrelated ones', () => {
    expect(titleSimilarity('कन्या सुमंगला योजना', 'कन्या सुमंगला योजना')).toBe(1);
    expect(titleSimilarity('कन्या सुमंगला योजना', 'water supply cut')).toBe(0);
    expect(titleSimilarity('', 'abc')).toBe(0);
  });

  it('ignores case and punctuation', () => {
    expect(titleSimilarity('Scheme: Apply Now!', 'scheme apply now')).toBe(1);
  });
});

describe('matchReason', () => {
  it('matches the same official link even for a different title and body', () => {
    const a = facts({ officialLink: 'https://up.gov.in/scheme/1/' });
    const b = facts({
      officialLink: 'https://UP.gov.in/scheme/1#top',
      issuingBody: 'other',
      titleHi: 'कुछ और',
    });
    expect(matchReason(a, b)).toBe('official_link');
  });

  it('matches the same body, a close title and overlapping dates', () => {
    const a = facts({ lastDate: '2026-12-31' });
    const b = facts({ titleHi: 'मुख्यमंत्री कन्या सुमंगला योजना में आवेदन शुरू!', lastDate: '2026-12-31' });
    expect(matchReason(a, b)).toBe('title_and_dates');
  });

  it('does not match a different body', () => {
    expect(matchReason(facts(), facts({ issuingBody: 'विकास प्राधिकरण' }))).toBeNull();
  });

  it('does not match a title below 0.6 similarity', () => {
    expect(matchReason(facts(), facts({ titleHi: 'पानी की आपूर्ति बंद रहेगी' }))).toBeNull();
  });

  it('does not match when both carry dates and share none', () => {
    expect(
      matchReason(facts({ lastDate: '2026-12-31' }), facts({ lastDate: '2027-03-31' })),
    ).toBeNull();
  });

  it('does not match without an issuing body or link', () => {
    expect(matchReason(facts({ issuingBody: null }), facts({ issuingBody: null }))).toBeNull();
  });
});

describe('datesOverlap', () => {
  it('overlaps when one side has no dates or they share a date', () => {
    expect(datesOverlap(facts(), facts({ lastDate: '2026-12-31' }))).toBe(true);
    expect(
      datesOverlap(
        facts({ opensOn: '2026-12-01' }),
        facts({ opensOn: '2026-12-01', lastDate: '2027-01-05' }),
      ),
    ).toBe(true);
  });
});

describe('isCorrigendum', () => {
  it.each([
    ['आवेदन की अंतिम तिथि बढ़ाई गई', null, true],
    ['योजना', 'शुद्धिपत्र जारी', true],
    ['Corrigendum to tender', null, true],
    ['नई योजना शुरू', 'आवेदन आमंत्रित', false],
  ])('%s', (title, summary, expected) => {
    expect(isCorrigendum(title, summary)).toBe(expected);
  });
});

describe('resolveScope', () => {
  it.each([
    ['Kanpur source, city', 'city-1', 'city', 'city'],
    ['Kanpur source, no relevance', 'city-1', null, 'city'],
    ['Kanpur source, rescued (none)', 'city-1', 'none', 'city'],
    ['Kanpur source, city_area', 'city-1', 'city_area', 'city_area'],
    ['Kanpur source, state-wide notice', 'city-1', 'up_state', 'up_state'],
    ['Kanpur source, national notice', 'city-1', 'national', 'national'],
    ['UP source, up_state', null, 'up_state', 'up_state'],
    ['UP source judged city-level', null, 'city', 'up_state'],
    ['UP source, national', null, 'national', 'national'],
    ['UP source, no relevance', undefined, undefined, 'up_state'],
  ])('%s', (_name, cityId, relevance, expected) => {
    expect(resolveScope(cityId, relevance)).toBe(expected);
  });
});
