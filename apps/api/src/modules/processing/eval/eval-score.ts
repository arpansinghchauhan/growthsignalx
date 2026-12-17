import { normalizeForQuote } from '../ai/schemas';
import type { CaseResult, EvalPrices, ExpectedCase } from './eval-types';

export const TARGETS = {
  lastDate: 0.9,
  keyFields: 0.85,
  fieldsWithoutQuote: 0,
  piiRecall: 1,
} as const;

export const DOCUMENTS_PER_DAY = 100;
export const DAYS_PER_MONTH = 30;

function canonical(value: unknown): string {
  if (typeof value === 'string') return `s:${normalizeForQuote(value)}`;
  if (typeof value === 'number' || typeof value === 'boolean') return `${typeof value}:${value}`;
  if (Array.isArray(value)) {
    return `a:[${value.map(canonical).sort().join('|')}]`;
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .map(([key, entry]) => `${key}=${canonical(entry)}`)
      .sort();
    return `o:{${entries.join(',')}}`;
  }
  return 'null';
}

/** Same value, ignoring whitespace, list order and key order. */
export function sameValue(expected: unknown, actual: unknown): boolean {
  return canonical(expected) === canonical(actual);
}

export interface Ratio {
  correct: number;
  total: number;
  /** `null` when nothing was measured, so a report never shows a fake 100%. */
  rate: number | null;
}

const ratio = (correct: number, total: number): Ratio => ({
  correct,
  total,
  rate: total === 0 ? null : correct / total,
});

export interface EvalScores {
  documents: number;
  perField: Record<string, Ratio>;
  lastDate: Ratio;
  keyFields: Ratio;
  fieldsWithoutQuote: number;
  piiRecall: Ratio;
  /** Documents with a named list whose flag could not be read. */
  piiUnmeasured: number;
  tokensIn: number;
  tokensOut: number;
  /** `null` when no prices were given. */
  costUsd: number | null;
  costPerDocumentUsd: number | null;
  projectedMonthlyUsd: number | null;
  setProblems: string[];
}

/** The set must have ≥5 DevLys PDFs and ≥3 documents with named lists, 20 in all (§8). */
export function checkSetShape(cases: ExpectedCase[]): string[] {
  const problems: string[] = [];
  if (cases.length < 20) problems.push(`set has ${cases.length} documents, the spec needs 20`);
  const devlys = cases.filter((c) => c.devlys).length;
  if (devlys < 5) problems.push(`set has ${devlys} DevLys PDFs, the spec needs at least 5`);
  const lists = cases.filter((c) => c.namedList).length;
  if (lists < 3) problems.push(`set has ${lists} documents with named lists, the spec needs 3`);
  return problems;
}

export function scoreEval(
  cases: ExpectedCase[],
  results: CaseResult[],
  prices?: EvalPrices,
): EvalScores {
  const byId = new Map(results.map((result) => [result.id, result]));
  const perFieldCounts = new Map<string, { correct: number; total: number }>();
  let lastDate = { correct: 0, total: 0 };
  let keyFields = { correct: 0, total: 0 };
  let pii = { correct: 0, total: 0 };
  let piiUnmeasured = 0;
  let fieldsWithoutQuote = 0;
  let tokensIn = 0;
  let tokensOut = 0;

  for (const expected of cases) {
    const result = byId.get(expected.id);
    const key = new Set(expected.keyFields ?? Object.keys(expected.fields));
    for (const [name, value] of Object.entries(expected.fields)) {
      const hit =
        result !== undefined && name in result.fields && sameValue(value, result.fields[name]);
      const counts = perFieldCounts.get(name) ?? { correct: 0, total: 0 };
      counts.total += 1;
      if (hit) counts.correct += 1;
      perFieldCounts.set(name, counts);
      if (key.has(name)) {
        keyFields = { correct: keyFields.correct + (hit ? 1 : 0), total: keyFields.total + 1 };
      }
      if (name === 'lastDate') {
        lastDate = { correct: lastDate.correct + (hit ? 1 : 0), total: lastDate.total + 1 };
      }
    }
    if (expected.namedList) {
      if (result?.piiFlagged === null || result === undefined) piiUnmeasured += 1;
      else pii = { correct: pii.correct + (result.piiFlagged ? 1 : 0), total: pii.total + 1 };
    }
    if (result) {
      fieldsWithoutQuote += result.fieldsWithoutQuote;
      tokensIn += result.tokensIn;
      tokensOut += result.tokensOut;
    }
  }

  const perField: Record<string, Ratio> = {};
  for (const [name, counts] of [...perFieldCounts].sort(([a], [b]) => a.localeCompare(b))) {
    perField[name] = ratio(counts.correct, counts.total);
  }
  const costUsd = prices
    ? (tokensIn * prices.inPerMTok + tokensOut * prices.outPerMTok) / 1_000_000
    : null;
  const costPerDocumentUsd = costUsd !== null && cases.length > 0 ? costUsd / cases.length : null;
  return {
    documents: cases.length,
    perField,
    lastDate: ratio(lastDate.correct, lastDate.total),
    keyFields: ratio(keyFields.correct, keyFields.total),
    fieldsWithoutQuote,
    piiRecall: ratio(pii.correct, pii.total),
    piiUnmeasured,
    tokensIn,
    tokensOut,
    costUsd,
    costPerDocumentUsd,
    projectedMonthlyUsd:
      costPerDocumentUsd === null ? null : costPerDocumentUsd * DOCUMENTS_PER_DAY * DAYS_PER_MONTH,
    setProblems: checkSetShape(cases),
  };
}

export interface TargetVerdict {
  name: string;
  target: string;
  actual: string;
  /** `null` = could not be measured; this is never reported as a pass. */
  met: boolean | null;
}

const pct = (r: Ratio): string =>
  r.rate === null ? 'not measured' : `${(r.rate * 100).toFixed(1)}% (${r.correct}/${r.total})`;

export function judgeTargets(scores: EvalScores): TargetVerdict[] {
  const atLeast = (r: Ratio, min: number): boolean | null =>
    r.rate === null ? null : r.rate >= min;
  return [
    {
      name: 'lastDate correct',
      target: '≥ 90%',
      actual: pct(scores.lastDate),
      met: atLeast(scores.lastDate, TARGETS.lastDate),
    },
    {
      name: 'Key fields correct',
      target: '≥ 85%',
      actual: pct(scores.keyFields),
      met: atLeast(scores.keyFields, TARGETS.keyFields),
    },
    {
      name: 'Fields without a quote',
      target: '0',
      actual: String(scores.fieldsWithoutQuote),
      met: scores.fieldsWithoutQuote === TARGETS.fieldsWithoutQuote,
    },
    {
      name: 'PII flagged',
      target: '100%',
      actual:
        scores.piiUnmeasured > 0
          ? `${pct(scores.piiRecall)}; ${scores.piiUnmeasured} document(s) unreadable`
          : pct(scores.piiRecall),
      met: scores.piiUnmeasured > 0 ? null : atLeast(scores.piiRecall, TARGETS.piiRecall),
    },
  ];
}
