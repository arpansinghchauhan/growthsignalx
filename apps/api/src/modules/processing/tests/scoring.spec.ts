import { join } from 'node:path';
import { attentionScore, availabilityOf, urgencyLane, type ScoringInput } from '../scoring/score';
import { loadScoringConfig } from '../scoring/scoring-config';

const config = loadScoringConfig(join(__dirname, '../../../../../../config'));
const TODAY = '2026-12-17';

function input(overrides: Partial<ScoringInput> = {}): ScoringInput {
  return {
    contentType: 'benefit',
    scope: 'city',
    hasBenefitAmount: false,
    visualPotential: false,
    lastDate: null,
    eventDate: null,
    opensOn: null,
    ...overrides,
  };
}

describe('attentionScore', () => {
  // 100 × (0.35·M + 0.25·U + 0.20·R + 0.10·K + 0.10·V), values from config/shared/scoring.yaml
  const cases: [string, Partial<ScoringInput>, number][] = [
    [
      'benefit with amount, 2 days left, city, visual',
      { hasBenefitAmount: true, lastDate: '2026-12-19', visualPotential: true },
      91,
    ],
    ['benefit without amount, no date, city', {}, 55],
    ['price change, no date, national', { contentType: 'price_change', scope: 'national' }, 57],
    ['civic notice, no date, up_state', { contentType: 'civic_notice', scope: 'up_state' }, 23],
    [
      'opportunity, 7 days left, city_area',
      { contentType: 'opportunity', scope: 'city_area', lastDate: '2026-12-24' },
      68,
    ],
    ['opportunity, 30 days left, city', { contentType: 'opportunity', lastDate: '2027-01-16' }, 60],
    ['opportunity, 31 days left, city', { contentType: 'opportunity', lastDate: '2027-01-17' }, 52],
    [
      'event date counts when there is no last date',
      { contentType: 'deadline', eventDate: '2026-12-18' },
      71,
    ],
    ['a passed date counts as no date', { contentType: 'deadline', lastDate: '2026-12-01' }, 48],
    [
      'unknown content type scores only scope and urgency',
      { contentType: 'mystery', scope: 'national' },
      6,
    ],
  ];
  it.each(cases)('%s', (_name, overrides, expected) => {
    expect(attentionScore(input(overrides), TODAY, config)).toBe(expected);
  });

  it('stays between 0 and 100', () => {
    const top = input({
      hasBenefitAmount: true,
      visualPotential: true,
      scope: 'city_area',
      lastDate: TODAY,
    });
    expect(attentionScore(top, TODAY, config)).toBeLessThanOrEqual(100);
    expect(
      attentionScore(input({ contentType: 'x', scope: 'x' }), TODAY, config),
    ).toBeGreaterThanOrEqual(0);
  });
});

describe('urgencyLane', () => {
  const cases: [string, Partial<ScoringInput>, string][] = [
    ['alert is fast', { contentType: 'alert' }, 'fast'],
    ['price_change is fast', { contentType: 'price_change' }, 'fast'],
    ['deadline is normal', { contentType: 'deadline' }, 'normal'],
    [
      'opportunity with 7 days left is normal',
      { contentType: 'opportunity', lastDate: '2026-12-24' },
      'normal',
    ],
    [
      'opportunity with 8 days left is deep',
      { contentType: 'opportunity', lastDate: '2026-12-25' },
      'deep',
    ],
    ['opportunity with no date is deep', { contentType: 'opportunity' }, 'deep'],
    [
      'opportunity that has closed is deep',
      { contentType: 'opportunity', lastDate: '2026-12-01' },
      'deep',
    ],
    ['benefit is deep', { contentType: 'benefit', lastDate: '2026-12-18' }, 'deep'],
    ['civic notice is deep', { contentType: 'civic_notice' }, 'deep'],
  ];
  it.each(cases)('%s', (_name, overrides, lane) => {
    expect(urgencyLane(input(overrides), TODAY)).toBe(lane);
  });
});

describe('availabilityOf', () => {
  const cases: [string, Partial<ScoringInput>, boolean, string][] = [
    ['last date yesterday is closed', { lastDate: '2026-12-16' }, true, 'closed'],
    ['last date today is closing soon', { lastDate: TODAY }, true, 'closing_soon'],
    ['7 days left is closing soon', { lastDate: '2026-12-24' }, true, 'closing_soon'],
    ['8 days left is open', { lastDate: '2026-12-25' }, true, 'open'],
    ['opens today with no last date is open', { opensOn: TODAY }, true, 'open'],
    ['opens tomorrow with no last date is unknown', { opensOn: '2026-12-18' }, true, 'unknown'],
    ['a dated type with no dates is unknown', {}, true, 'unknown'],
    ['a type without dates is evergreen', {}, false, 'evergreen'],
    [
      'last date wins over opensOn',
      { opensOn: '2026-12-01', lastDate: '2026-12-10' },
      true,
      'closed',
    ],
  ];
  it.each(cases)('%s', (_name, overrides, dated, state) => {
    expect(availabilityOf(input(overrides), TODAY, config, dated)).toBe(state);
  });
});

describe('loadScoringConfig', () => {
  it('reads the shared file with sorted urgency bands', () => {
    expect(config.weights.money).toBe(0.35);
    expect(config.urgencyDays.map((band) => band.max)).toEqual([3, 7, 30, 100000]);
    expect(config.closingSoonDays).toBe(7);
  });

  it('names the file when it is missing', () => {
    expect(() => loadScoringConfig('/no/such/dir')).toThrow(/scoring\.yaml/);
  });
});
