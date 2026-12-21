import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MockAiClient } from '../ai/mock-ai-client';
import { renderEvalReport } from '../eval/eval-report';
import { resolveEvalMode } from '../eval/eval-mode';
import { loadExpectedCases, runEval } from '../eval/eval-runner';
import { judgeTargets, sameValue, scoreEval } from '../eval/eval-score';
import { TRIAGE_PAGES } from '../services/triage.service';
import type { CaseResult, ExpectedCase } from '../eval/eval-types';

const expected = (id: string, extra: Partial<ExpectedCase> = {}): ExpectedCase => ({
  id,
  contentType: 'benefit',
  fields: { lastDate: '2026-12-31', benefitAmount: 5000 },
  ...extra,
});
const result = (id: string, extra: Partial<CaseResult> = {}): CaseResult => ({
  id,
  status: 'extracted',
  fields: { lastDate: '2026-12-31', benefitAmount: 5000 },
  droppedUnquoted: 0,
  storedUnquoted: 0,
  piiFlagged: null,
  tokensIn: 1000,
  tokensOut: 200,
  ...extra,
});
/** A complete, real, fully extracted set: the only kind of run that can claim a target is met. */
const completeSet = (): { cases: ExpectedCase[]; results: CaseResult[] } => {
  const cases = Array.from({ length: 20 }, (_, i) =>
    expected(`d${i}`, { devlys: i < 5, namedList: i >= 5 && i < 8 }),
  );
  return {
    cases,
    results: cases.map((c) => result(c.id, { piiFlagged: c.namedList ? true : null })),
  };
};
const verdictOf = (scores: ReturnType<typeof scoreEval>, name: string) =>
  judgeTargets(scores).find((v) => v.name === name);
const RUN_OPTIONS = { models: { triage: 't', extract: 'e' }, renderMaxPages: 30 };

describe('sameValue', () => {
  it('ignores whitespace, list order and key order', () => {
    expect(sameValue('a  b', ' a b ')).toBe(true);
    expect(sameValue(['x', 'y'], ['y', 'x'])).toBe(true);
    expect(sameValue({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(true);
    expect(sameValue(5000, '5000')).toBe(false);
  });
});

describe('scoreEval', () => {
  it('scores fields, lastDate, quotes, PII and cost', () => {
    const cases = [
      expected('a', { namedList: true }),
      expected('b'),
      expected('c', { keyFields: ['lastDate'] }),
    ];
    const results = [
      result('a', { piiFlagged: true }),
      result('b', {
        fields: { lastDate: '2026-11-30', benefitAmount: 5000 },
        droppedUnquoted: 2,
      }),
      result('c', { status: 'triaged_out', fields: {} }),
    ];
    const s = scoreEval(cases, results, { inPerMTok: 3, outPerMTok: 15 });
    expect(s.lastDate).toEqual({ correct: 1, total: 3, rate: 1 / 3 });
    // key fields: a 2/2, b 1/2, c 0/1
    expect(s.keyFields).toEqual({ correct: 3, total: 5, rate: 0.6 });
    expect(s.perField.benefitAmount).toEqual({ correct: 2, total: 3, rate: 2 / 3 });
    expect(s.droppedUnquoted).toBe(2);
    expect(s.storedUnquoted).toBe(0);
    expect(s.piiRecall).toEqual({ correct: 1, total: 1, rate: 1 });
    expect(s.tokensIn).toBe(3000);
    expect(s.costUsd).toBeCloseTo((3000 * 3 + 600 * 15) / 1e6);
    expect(s.projectedMonthlyUsd).toBeCloseTo((s.costUsd! / 3) * 3000);
    expect(s.setProblems).toHaveLength(3);
    expect(s.statuses).toMatchObject({ extracted: 2, triaged_out: 1 });
  });

  it('reports an unreadable PII flag as not measured, never as met', () => {
    const s = scoreEval([expected('a', { namedList: true })], [result('a')], undefined, 'real');
    const pii = verdictOf(s, 'PII flagged');
    expect(s.piiUnmeasured).toBe(1);
    expect(pii?.met).toBeNull();
    expect(pii?.actual).toContain('GSX-25');
  });

  it('leaves cost empty without prices and counts a missing result as wrong', () => {
    const s = scoreEval([expected('a')], []);
    expect(s.costUsd).toBeNull();
    expect(s.lastDate.rate).toBe(0);
    expect(s.statuses.not_run).toBe(1);
  });
});

describe('qualification: an empty, mock, partial or failed run can never pass', () => {
  it('an empty evaluation measures nothing and passes nothing', () => {
    const s = scoreEval([], [], undefined, 'real');
    expect(s.qualification).toEqual(
      expect.arrayContaining(['no labelled documents were evaluated']),
    );
    for (const v of judgeTargets(s)) expect(v.met).not.toBe(true);
    expect(verdictOf(s, 'Fields without a quote')?.met).toBeNull();
  });

  it('a mock run never passes, whatever it scores', () => {
    const { cases, results } = completeSet();
    const s = scoreEval(cases, results, undefined, 'mock');
    expect(s.qualification.join()).toContain('mock model');
    for (const v of judgeTargets(s)) expect(v.met).not.toBe(true);
    expect(verdictOf(s, 'PII flagged')?.actual).toContain('mock run');
  });

  it('a complete real run can pass, which is the only way a target is met', () => {
    const { cases, results } = completeSet();
    const s = scoreEval(cases, results, undefined, 'real');
    expect(s.qualification).toEqual([]);
    expect(verdictOf(s, 'lastDate correct')?.met).toBe(true);
    expect(verdictOf(s, 'Key fields correct')?.met).toBe(true);
    expect(verdictOf(s, 'Fields without a quote')?.met).toBe(true);
    expect(verdictOf(s, 'PII flagged')?.met).toBe(true);
  });

  it.each(['triaged_out', 'invalid', 'schema_failed'] as const)(
    'a %s case disqualifies the run even when everything else is perfect',
    (status) => {
      const { cases, results } = completeSet();
      results[3] = result(cases[3]!.id, { status, fields: {} });
      const s = scoreEval(cases, results, undefined, 'real');
      expect(s.qualification.join()).toContain('did not reach extraction');
      expect(verdictOf(s, 'Fields without a quote')?.met).toBeNull(); // 0 stored is not a pass here
      expect(verdictOf(s, 'lastDate correct')?.met).not.toBe(true);
    },
  );

  it('a missing result disqualifies the run', () => {
    const { cases, results } = completeSet();
    const s = scoreEval(cases, results.slice(1), undefined, 'real');
    expect(s.statuses.not_run).toBe(1);
    expect(s.qualification.join()).toContain('not run 1');
  });

  it('an incomplete set disqualifies the run (20 documents, 5 DevLys, 3 named lists)', () => {
    const cases = [expected('a'), expected('b')];
    const s = scoreEval(
      cases,
      cases.map((c) => result(c.id)),
      undefined,
      'real',
    );
    expect(s.qualification.join()).toContain('the spec needs 20');
    expect(verdictOf(s, 'lastDate correct')?.met).not.toBe(true);
  });

  it('a miss is still reported as a miss while the run is unqualified', () => {
    const cases = [expected('a')];
    const wrong = result('a', { fields: { lastDate: '2000-01-01', benefitAmount: 1 } });
    const s = scoreEval(cases, [wrong], undefined, 'mock');
    expect(verdictOf(s, 'lastDate correct')?.met).toBe(false);
  });

  it('distinguishes dropped unquoted candidates from fields stored without a quote', () => {
    const { cases, results } = completeSet();
    results[0] = result(cases[0]!.id, { droppedUnquoted: 4 });
    const dropped = scoreEval(cases, results, undefined, 'real');
    expect(dropped.droppedUnquoted).toBe(4);
    expect(dropped.storedUnquoted).toBe(0);
    expect(verdictOf(dropped, 'Fields without a quote')?.met).toBe(true); // dropped before storage is not a violation
    results[1] = result(cases[1]!.id, { storedUnquoted: 1 });
    const stored = scoreEval(cases, results, undefined, 'real');
    expect(verdictOf(stored, 'Fields without a quote')?.met).toBe(false);
  });
});

describe('renderEvalReport', () => {
  it('says first that a mock run proves nothing, lists why it is not qualified and marks missed targets', () => {
    const s = scoreEval([expected('a')], [result('a', { storedUnquoted: 1 })], undefined, 'mock');
    const text = renderEvalReport(s, {
      date: '2026-12-17',
      mode: 'mock',
      models: { triage: 't', extract: 'e' },
    });
    expect(text).toContain('Mock run');
    expect(text).toContain('## Not qualified');
    expect(text).toContain('Case outcomes');
    expect(text).toMatch(/\| Fields without a quote \| 0 stored \| 1 stored .* \| MISSED \|/);
    expect(text).toContain('Projected monthly cost at 100 documents/day: not computed');
    expect(text).not.toMatch(/\| met \|/);
  });
});

describe('runEval', () => {
  const setup = (images = 1) => {
    const dir = mkdtempSync(join(tmpdir(), 'eval-'));
    mkdirSync(join(dir, 'expected'));
    if (images > 0) mkdirSync(join(dir, 'documents', 'a'), { recursive: true });
    for (let i = 0; i < images; i++)
      writeFileSync(
        join(dir, 'documents', 'a', `${String(i + 1).padStart(3, '0')}.png`),
        Buffer.from('png'),
      );
    writeFileSync(join(dir, 'expected', 'a.json'), JSON.stringify(expected('a')));
    return dir;
  };
  const triageAnswer = (localRelevance: string | null = 'city', label = 'benefit') =>
    JSON.stringify({ label, localRelevance, reason: 'r' });
  const extractAnswer = JSON.stringify({
    titleHi: 'शीर्षक',
    fields: {
      lastDate: { value: '2026-12-31', pageNumber: 1, quote: '31 दिसंबर' },
      benefitAmount: { value: 5000 },
    },
  });

  it('runs triage and extract from the files and drops fields without a quote', async () => {
    const dir = setup();
    const client = new MockAiClient((request) =>
      request.task === 'triage' ? triageAnswer() : extractAnswer,
    );
    const [r] = await runEval(loadExpectedCases(dir), { evalDir: dir, client, ...RUN_OPTIONS });
    expect(r?.status).toBe('extracted');
    expect(r?.fields).toEqual({ lastDate: '2026-12-31' });
    expect(r?.droppedUnquoted).toBe(1);
    expect(r?.storedUnquoted).toBe(0);
    expect(client.requests[1]?.images).toHaveLength(1);
    expect(r?.tokensIn).toBeGreaterThan(0);
  });

  it('a case without page images is invalid and never reaches the model', async () => {
    const dir = setup(0);
    const client = new MockAiClient(() => triageAnswer());
    const [r] = await runEval(loadExpectedCases(dir), { evalDir: dir, client, ...RUN_OPTIONS });
    expect(r).toMatchObject({ status: 'invalid', reason: 'no_pages', tokensIn: 0 });
    expect(client.requests).toHaveLength(0);
  });

  it.each([
    ['a non-content label', triageAnswer('city', 'irrelevant')],
    ['localRelevance none', triageAnswer('none')],
  ])(
    'triage out on %s, exactly as the pipeline does, and extracts nothing',
    async (_name, answer) => {
      const dir = setup();
      const client = new MockAiClient(() => answer);
      const [r] = await runEval(loadExpectedCases(dir), { evalDir: dir, client, ...RUN_OPTIONS });
      expect(r?.status).toBe('triaged_out');
      expect(client.requests).toHaveLength(1);
    },
  );

  it('a schema failure is its own status, not a triage decision', async () => {
    const dir = setup();
    const client = new MockAiClient(() => 'this is not json');
    const [r] = await runEval(loadExpectedCases(dir), { evalDir: dir, client, ...RUN_OPTIONS });
    expect(r?.status).toBe('schema_failed');
    expect(r?.reason).toBeDefined();
  });

  it('uses the pipeline page limits: triage sees TRIAGE_PAGES, extraction sees at most renderMaxPages', async () => {
    const dir = setup(6);
    const client = new MockAiClient((request) =>
      request.task === 'triage' ? triageAnswer() : extractAnswer,
    );
    await runEval(loadExpectedCases(dir), {
      evalDir: dir,
      client,
      models: { triage: 't', extract: 'e' },
      renderMaxPages: 4,
    });
    expect(client.requests[0]?.images).toHaveLength(TRIAGE_PAGES);
    expect(client.requests[1]?.images).toHaveLength(4);
  });
});

describe('set and result validation: nothing is counted twice or unchecked', () => {
  const realScores = (cases: ExpectedCase[], results: CaseResult[]) =>
    scoreEval(cases, results, undefined, 'real');

  it('one document repeated 20 times does not make a 20-document set', () => {
    const one = expected('same', { devlys: true, namedList: true });
    const cases = Array.from({ length: 20 }, () => one);
    const s = realScores(cases, [result('same', { piiFlagged: true })]);
    expect(s.documents).toBe(1);
    expect(s.setProblems.join()).toContain('duplicate case id "same"');
    expect(s.setProblems.join()).toContain('set has 1 documents');
    for (const v of judgeTargets(s)) expect(v.met).not.toBe(true);
  });

  it('a result id that appears twice is unusable, and an unknown result id is reported', () => {
    const { cases, results } = completeSet();
    const s = realScores(cases, [...results, result('d0'), result('ghost')]);
    expect(s.statuses.not_run).toBe(1);
    expect(s.setProblems.join()).toContain('result id "d0" appears 2 times');
    expect(s.setProblems.join()).toContain('result "ghost" matches no labelled case');
    expect(s.qualification.length).toBeGreaterThan(0);
  });

  it.each([
    ['an empty id', { id: '' }],
    ['an unknown content type', { contentType: 'gossip' as never }],
    ['no expected fields', { fields: {} }],
  ])('a case with %s is reported and not scored', (_name, bad) => {
    const { cases, results } = completeSet();
    cases[19] = { ...cases[19]!, ...bad };
    const s = realScores(cases, results);
    expect(s.documents).toBe(19);
    expect(s.qualification.length).toBeGreaterThan(0);
    expect(verdictOf(s, 'lastDate correct')?.met).not.toBe(true);
  });

  it('extraction under a different content type than the label is a wrong_type case, never a hit', () => {
    const { cases, results } = completeSet();
    results[2] = result(cases[2]!.id, { triageLabel: 'deadline' });
    const s = realScores(cases, results);
    expect(s.statuses.wrong_type).toBe(1);
    expect(s.statuses.extracted).toBe(19);
    expect(s.qualification.join()).toContain('wrong type 1');
    expect(verdictOf(s, 'lastDate correct')?.met).not.toBe(true);
    expect(s.lastDate.correct).toBe(19);
  });
});

describe('runEval compares triage with the labelled content type', () => {
  it('stops at wrong_type without extracting', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'eval-'));
    mkdirSync(join(dir, 'expected'));
    mkdirSync(join(dir, 'documents', 'a'), { recursive: true });
    writeFileSync(join(dir, 'documents', 'a', '001.png'), Buffer.from('png'));
    writeFileSync(join(dir, 'expected', 'a.json'), JSON.stringify(expected('a')));
    const client = new MockAiClient(() =>
      JSON.stringify({ label: 'deadline', localRelevance: 'city', reason: 'r' }),
    );
    const [r] = await runEval(loadExpectedCases(dir), { evalDir: dir, client, ...RUN_OPTIONS });
    expect(r).toMatchObject({ status: 'wrong_type', triageLabel: 'deadline' });
    expect(r?.reason).toContain('expected benefit, triage said deadline');
    expect(client.requests).toHaveLength(1);
  });
});

describe('resolveEvalMode: the mock is the default, a real run needs explicit authorization', () => {
  it('stays mock even when an API key is configured', () => {
    const d = resolveEvalMode([], { EVAL_REAL_AUTHORIZATION: 'ref-1' }, 'sk-test-synthetic');
    expect(d.mode).toBe('mock');
    expect(JSON.stringify(d)).not.toContain('sk-test-synthetic');
  });

  it('--real without the authorization reference or without a key throws before anything is built', () => {
    expect(() => resolveEvalMode(['--real'], {}, 'k')).toThrow('EVAL_REAL_AUTHORIZATION');
    expect(() => resolveEvalMode(['--real'], { EVAL_REAL_AUTHORIZATION: '  ' }, 'k')).toThrow();
    expect(() =>
      resolveEvalMode(['--real'], { EVAL_REAL_AUTHORIZATION: 'ref' }, undefined),
    ).toThrow('ANTHROPIC_API_KEY');
  });

  it('--real with both is the only way to get a real run', () => {
    expect(resolveEvalMode(['--real'], { EVAL_REAL_AUTHORIZATION: 'ref' }, 'k')).toMatchObject({
      mode: 'real',
    });
  });
});
