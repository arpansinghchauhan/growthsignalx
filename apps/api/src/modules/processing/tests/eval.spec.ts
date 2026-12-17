import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MockAiClient } from '../ai/mock-ai-client';
import { renderEvalReport } from '../eval/eval-report';
import { loadExpectedCases, runEval } from '../eval/eval-runner';
import { judgeTargets, sameValue, scoreEval } from '../eval/eval-score';
import type { CaseResult, ExpectedCase } from '../eval/eval-types';

const expected = (id: string, extra: Partial<ExpectedCase> = {}): ExpectedCase => ({
  id,
  contentType: 'benefit',
  fields: { lastDate: '2026-12-31', benefitAmount: 5000 },
  ...extra,
});
const result = (id: string, extra: Partial<CaseResult> = {}): CaseResult => ({
  id,
  triagedOut: false,
  fields: { lastDate: '2026-12-31', benefitAmount: 5000 },
  fieldsWithoutQuote: 0,
  piiFlagged: null,
  tokensIn: 1000,
  tokensOut: 200,
  ...extra,
});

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
        fieldsWithoutQuote: 2,
      }),
      result('c', { triagedOut: true, fields: {} }),
    ];
    const s = scoreEval(cases, results, { inPerMTok: 3, outPerMTok: 15 });
    expect(s.lastDate).toEqual({ correct: 1, total: 3, rate: 1 / 3 });
    // key fields: a 2/2, b 1/2, c 0/1
    expect(s.keyFields).toEqual({ correct: 3, total: 5, rate: 0.6 });
    expect(s.perField.benefitAmount).toEqual({ correct: 2, total: 3, rate: 2 / 3 });
    expect(s.fieldsWithoutQuote).toBe(2);
    expect(s.piiRecall).toEqual({ correct: 1, total: 1, rate: 1 });
    expect(s.tokensIn).toBe(3000);
    expect(s.costUsd).toBeCloseTo((3000 * 3 + 600 * 15) / 1e6);
    expect(s.projectedMonthlyUsd).toBeCloseTo((s.costUsd! / 3) * 3000);
    expect(s.setProblems).toHaveLength(3);
  });

  it('reports an unreadable PII flag as not measured, never as met', () => {
    const s = scoreEval([expected('a', { namedList: true })], [result('a')]);
    const pii = judgeTargets(s).find((v) => v.name === 'PII flagged');
    expect(s.piiUnmeasured).toBe(1);
    expect(pii?.met).toBeNull();
  });

  it('leaves cost empty without prices and counts a missing result as wrong', () => {
    const s = scoreEval([expected('a')], []);
    expect(s.costUsd).toBeNull();
    expect(s.lastDate.rate).toBe(0);
  });
});

describe('renderEvalReport', () => {
  it('says first that a mock run proves nothing and marks missed targets', () => {
    const s = scoreEval([expected('a')], [result('a', { fieldsWithoutQuote: 1 })]);
    const text = renderEvalReport(s, {
      date: '2026-12-17',
      mode: 'mock',
      models: { triage: 't', extract: 'e' },
    });
    expect(text).toContain('Mock run');
    expect(text).toContain('| Fields without a quote | 0 | 1 | MISSED |');
    expect(text).toContain('Projected monthly cost at 100 documents/day: not computed');
  });
});

describe('runEval', () => {
  it('runs triage and extract from the files and drops fields without a quote', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'eval-'));
    mkdirSync(join(dir, 'expected'));
    mkdirSync(join(dir, 'documents', 'a'), { recursive: true });
    writeFileSync(join(dir, 'documents', 'a', '001.png'), Buffer.from('png'));
    writeFileSync(join(dir, 'expected', 'a.json'), JSON.stringify(expected('a')));
    const client = new MockAiClient((request) =>
      request.task === 'triage'
        ? JSON.stringify({ label: 'benefit', localRelevance: 'city', reason: 'r' })
        : JSON.stringify({
            titleHi: 'शीर्षक',
            fields: {
              lastDate: { value: '2026-12-31', pageNumber: 1, quote: '31 दिसंबर' },
              benefitAmount: { value: 5000 },
            },
          }),
    );
    const cases = loadExpectedCases(dir);
    const [r] = await runEval(cases, {
      evalDir: dir,
      client,
      models: { triage: 't', extract: 'e' },
    });
    expect(r?.fields).toEqual({ lastDate: '2026-12-31' });
    expect(r?.fieldsWithoutQuote).toBe(1);
    expect(client.requests[1]?.images).toHaveLength(1);
    expect(r?.tokensIn).toBeGreaterThan(0);
  });

  it('marks a triaged-out document and extracts nothing', async () => {
    const client = new MockAiClient(() =>
      JSON.stringify({ label: 'irrelevant', localRelevance: 'none', reason: 'r' }),
    );
    const [r] = await runEval([expected('x')], {
      evalDir: tmpdir(),
      client,
      models: { triage: 't', extract: 'e' },
    });
    expect(r?.triagedOut).toBe(true);
    expect(client.requests).toHaveLength(1);
  });
});
