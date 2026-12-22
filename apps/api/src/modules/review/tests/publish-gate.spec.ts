import { resolve } from 'node:path';
import {
  bannedWordsIn,
  evaluateGate,
  figuresIn,
  unsupportedFigures,
  type GateEvidence,
  type GateInput,
} from '../gate/publish-gate';
import { loadRequiredFields } from '../gate/required-fields';

const requiredFields = loadRequiredFields(resolve(__dirname, '../../../../../../config'));

const row = (fieldName: string, value: unknown = 'x', quote = 'उद्धरण'): GateEvidence => ({
  fieldName,
  value,
  quote,
  verified: true,
});

/** A record that passes every rule for a live edition, which each case then breaks in one place. */
function ready(): GateInput {
  return {
    record: {
      contentType: 'deadline',
      tags: [],
      version: 3,
      hasPersonalDataRisk: false,
      piiCheckedAt: new Date(),
      piiCheckedVersion: 3,
      titleHi: 'पंजीकरण',
      summaryHi: null,
      whatToDoHi: 'आवेदन करें',
    },
    evidence: [
      row('titleHi', 'पंजीकरण'),
      row('lastDate', '2027-01-15', 'अंतिम तिथि 15 जनवरी 2027'),
      row('whatToDoHi', 'आवेदन करें'),
      row('officialLink', 'https://up.gov.in/x'),
    ],
    sourceTiers: ['A'],
    copy: {
      status: 'approved',
      fits: true,
      title: 'Registration closes',
      summary: 'Check the last date and apply.',
      whyItMatters: null,
      whatToDo: 'Apply before the date.',
    },
    edition: { status: 'live', bannedWords: ['guaranteed', 'मुनाफा'] },
    electionSilence: false,
    requiredFields,
  };
}

const failing = (input: GateInput, options = {}) =>
  evaluateGate(input, options)
    .rules.filter((rule) => !rule.passed)
    .map((rule) => rule.rule);

describe('PublishGate rules (Feature005 §6)', () => {
  it('passes a complete record for a live edition and lists all 8 rules', () => {
    const result = evaluateGate(ready());
    expect(result.passed).toBe(true);
    expect(result.rules.map((rule) => rule.rule)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  describe('rule 1: every required field has verified evidence', () => {
    it('fails for a field with no evidence row and names it', () => {
      const input = ready();
      input.evidence = input.evidence.filter((entry) => entry.fieldName !== 'lastDate');
      const result = evaluateGate(input);
      expect(failing(input)).toEqual([1]);
      expect(result.rules[0]!.details).toEqual({ missing: ['lastDate'] });
    });

    it('fails for evidence that is not verified', () => {
      const input = ready();
      input.evidence.find((entry) => entry.fieldName === 'officialLink')!.verified = false;
      expect(failing(input)).toEqual([1]);
    });

    it('accepts any one of an "either" entry and fails when none is verified', () => {
      const input = ready();
      input.record.contentType = 'benefit';
      input.evidence = [
        'titleHi',
        'summaryHi',
        'benefitWhat',
        'eligibility',
        'officialLink',
        'applyOfflineWhere',
      ].map((name) => row(name));
      expect(failing(input)).toEqual([]);
      input.evidence = input.evidence.filter((entry) => entry.fieldName !== 'applyOfflineWhere');
      const result = evaluateGate(input);
      expect(result.rules[0]!.details.missing).toEqual(['applyOnlineUrl|applyOfflineWhere']);
    });

    it('uses the default list for a content type the file does not name', () => {
      const input = ready();
      input.record.contentType = 'civic_notice';
      expect(evaluateGate(input).rules[0]!.details.missing).toEqual(['summaryHi']);
    });
  });

  describe('rule 2: at least one source of tier A or B', () => {
    it.each([[['C']], [['D']], [['C', 'D']], [[]]])('fails for tiers %j', (tiers) => {
      const input = ready();
      input.sourceTiers = tiers;
      expect(failing(input)).toEqual([2]);
    });

    it('passes when one source is B beside a tier D confirmation', () => {
      const input = ready();
      input.sourceTiers = ['D', 'B'];
      expect(failing(input)).toEqual([]);
    });
  });

  describe('rule 3: the personal-data check finished for this version', () => {
    it('fails while the check is pending (never ran)', () => {
      const input = ready();
      input.record.piiCheckedAt = null;
      input.record.piiCheckedVersion = null;
      const result = evaluateGate(input);
      expect(failing(input)).toEqual([3]);
      expect(result.rules[2]!.details.reason).toBe('check_not_completed');
    });

    it('fails when the record changed after the check (stale certificate)', () => {
      const input = ready();
      input.record.version = 4;
      expect(failing(input)).toEqual([3]);
    });

    it('fails while the check found something, until an editor clears it', () => {
      const input = ready();
      input.record.hasPersonalDataRisk = true;
      const result = evaluateGate(input);
      expect(failing(input)).toEqual([3]);
      expect(result.rules[2]!.details.reason).toBe('personal_data_found');
    });
  });

  describe('rule 4: election silence', () => {
    it('fails an election-tagged record while ELECTION_SILENCE is on', () => {
      const input = ready();
      input.record.tags = ['election'];
      input.electionSilence = true;
      expect(failing(input)).toEqual([4]);
    });

    it('passes when silence is off, or when the record is not tagged', () => {
      const input = ready();
      input.record.tags = ['election'];
      expect(failing(input)).toEqual([]);
      input.electionSilence = true;
      input.record.tags = ['scheme'];
      expect(failing(input)).toEqual([]);
    });
  });

  describe('rule 5: no phone or Aadhaar pattern in the public text', () => {
    it.each([
      ['title', (i: GateInput) => (i.record.titleHi = 'संपर्क 9876543210')],
      ['an evidence quote', (i: GateInput) => (i.evidence[1]!.quote = 'कॉल 9876543210')],
      ['an evidence value', (i: GateInput) => (i.evidence[3]!.value = 'Aadhaar 2345 6789 0123')],
      ['the copy', (i: GateInput) => (i.copy!.summary = 'Call 9876543210 now')],
    ])('fails for a phone or Aadhaar number in %s', (_name, mutate) => {
      const input = ready();
      mutate(input);
      expect(failing(input)).toContain(5);
    });
  });

  describe('rule 6: the edition copy is approved and states only evidenced facts', () => {
    it('fails with no copy', () => {
      const input = ready();
      input.copy = null;
      const result = evaluateGate(input);
      expect(failing(input)).toEqual([6]);
      expect(result.rules[5]!.details.reason).toBe('no_copy');
    });

    it.each(['draft', 'withdrawn'])('fails for a %s copy', (status) => {
      const input = ready();
      input.copy!.status = status;
      expect(failing(input)).toEqual([6]);
    });

    it('fails for a copy that says the record does not fit the edition', () => {
      const input = ready();
      input.copy!.fits = false;
      expect(failing(input)).toEqual([6]);
    });

    it('passes a copy whose figures the verified evidence states', () => {
      const input = ready();
      input.copy!.summary = 'Last date is 15 January 2027.';
      expect(failing(input)).toEqual([]);
    });

    it('fails when the copy has a figure no verified evidence states', () => {
      const input = ready();
      input.copy!.summary = 'Last date is 20 January 2027 for 5000 seats.';
      const result = evaluateGate(input);
      expect(failing(input)).toEqual([6]);
      expect(result.rules[5]!.details.unsupportedFigures).toEqual(['20', '5000']);
    });

    it('does not count unverified evidence as support', () => {
      const input = ready();
      input.copy!.summary = 'Seats: 50.';
      input.evidence.push({ ...row('seats', '50', '50 सीटें'), verified: false });
      expect(failing(input)).toEqual([6]);
    });

    it('asks only for a draft or approved fitting copy when approving a copy', () => {
      const input = ready();
      input.copy!.status = 'draft';
      expect(failing(input, { copyApproval: true })).toEqual([]);
      input.copy!.status = 'withdrawn';
      expect(failing(input, { copyApproval: true })).toEqual([6]);
    });
  });

  describe('rule 7: none of the edition banned words', () => {
    it('fails for a banned Latin word as a whole word, in any case', () => {
      const input = ready();
      input.copy!.whyItMatters = 'Returns are Guaranteed.';
      const result = evaluateGate(input);
      expect(failing(input)).toEqual([7]);
      expect(result.rules[6]!.details.words).toEqual(['guaranteed']);
    });

    it('fails for a banned Hindi word even with an ending after it', () => {
      const input = ready();
      input.copy!.summary = 'यह योजना मुनाफे का वादा नहीं, मुनाफा नहीं';
      expect(failing(input)).toEqual([7]);
    });

    it('does not trip on a longer word that contains a banned one', () => {
      expect(bannedWordsIn(['unguaranteed cells'], ['guaranteed', 'sell'])).toEqual([]);
      expect(bannedWordsIn(['We sell nothing'], ['sell'])).toEqual(['sell']);
    });
  });

  describe('rule 8: the edition is live', () => {
    it('fails for a planned edition even when everything else passes', () => {
      const input = ready();
      input.edition.status = 'planned';
      expect(failing(input)).toEqual([8]);
    });

    it('is not asked when approving a copy for a planned edition', () => {
      const input = ready();
      input.edition.status = 'planned';
      input.copy!.status = 'draft';
      expect(failing(input, { copyApproval: true })).toEqual([]);
    });
  });

  it('lists every failing rule together, not just the first', () => {
    const input = ready();
    input.sourceTiers = ['C'];
    input.edition.status = 'planned';
    input.record.tags = ['election'];
    input.electionSilence = true;
    expect(failing(input)).toEqual([2, 4, 8]);
  });
});

describe('figures a copy states', () => {
  it('reads Devanagari digits, thousands separators and leading zeros', () => {
    expect(figuresIn('₹१,२५,००० और 05 सीटें, 2.50')).toEqual(['125000', '5', '2.5']);
  });

  it('finds only the figures the evidence does not state', () => {
    const evidence = [row('lastDate', '2027-01-15', 'अंतिम तिथि १५/०१/२०२७')];
    const copy = {
      status: 'draft',
      fits: true,
      title: '15 January 2027',
      summary: null,
      whyItMatters: null,
      whatToDo: 'Pay 200',
    };
    expect(unsupportedFigures(copy, evidence)).toEqual(['200']);
  });
});

describe('required-fields config', () => {
  it('loads the shipped file with a default entry', () => {
    expect(requiredFields.default).toBeDefined();
    expect(requiredFields.benefit).toContainEqual(['applyOnlineUrl', 'applyOfflineWhere']);
  });
});
