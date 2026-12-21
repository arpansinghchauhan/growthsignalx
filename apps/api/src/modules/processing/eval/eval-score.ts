import { normalizeForQuote } from '../ai/schemas';
import type { CaseResult, CaseStatus, EvalPrices, ExpectedCase } from './eval-types';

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
  /** Fields that would be stored without a quote (target 0). */
  storedUnquoted: number;
  /** Candidates the model returned without a quote and `cleanFields` dropped (informational, not the target). */
  droppedUnquoted: number;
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
  /** How many cases ended in each status; a case with no result counts as `not_run`. */
  statuses: Record<CaseStatus, number>;
  /** `real` only when a real model answered; a mock run never qualifies. */
  mode: 'real' | 'mock';
  /**
   * Reasons this run cannot support a pass/fail claim (mock model, incomplete set, a case that was not extracted).
   * Empty means every target can be judged. A target can still be reported as MISSED while unqualified.
   */
  qualification: string[];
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
  mode: 'real' | 'mock' = 'mock',
): EvalScores {
  const byId = new Map(results.map((result) => [result.id, result]));
  const perFieldCounts = new Map<string, { correct: number; total: number }>();
  let lastDate = { correct: 0, total: 0 };
  let keyFields = { correct: 0, total: 0 };
  let pii = { correct: 0, total: 0 };
  let piiUnmeasured = 0;
  let storedUnquoted = 0;
  let droppedUnquoted = 0;
  const statuses: Record<CaseStatus, number> = {
    extracted: 0,
    triaged_out: 0,
    invalid: 0,
    schema_failed: 0,
    not_run: 0,
  };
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
    statuses[result?.status ?? 'not_run'] += 1;
    if (result) {
      storedUnquoted += result.storedUnquoted;
      droppedUnquoted += result.droppedUnquoted;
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
    storedUnquoted,
    droppedUnquoted,
    piiRecall: ratio(pii.correct, pii.total),
    piiUnmeasured,
    tokensIn,
    tokensOut,
    costUsd,
    costPerDocumentUsd,
    projectedMonthlyUsd:
      costPerDocumentUsd === null ? null : costPerDocumentUsd * DOCUMENTS_PER_DAY * DAYS_PER_MONTH,
    setProblems: checkSetShape(cases),
    statuses,
    mode,
    qualification: qualify(cases, statuses, mode),
  };
}

function qualify(
  cases: ExpectedCase[],
  statuses: Record<CaseStatus, number>,
  mode: 'real' | 'mock',
): string[] {
  const reasons: string[] = [];
  if (cases.length === 0) reasons.push('no labelled documents were evaluated');
  if (mode === 'mock') reasons.push('a mock model answered, so no result describes the real model');
  reasons.push(...checkSetShape(cases));
  const notExtracted = cases.length - statuses.extracted;
  if (notExtracted > 0) {
    reasons.push(
      `${notExtracted} of ${cases.length} case(s) did not reach extraction (triaged out ${statuses.triaged_out}, invalid ${statuses.invalid}, schema failed ${statuses.schema_failed}, not run ${statuses.not_run})`,
    );
  }
  return reasons;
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

/** Qualified runs can pass; an unqualified run can still show a miss, but never a pass. */
function verdict(computed: boolean | null, scores: EvalScores): boolean | null {
  if (computed === null) return null;
  return scores.qualification.length === 0 ? computed : computed ? null : false;
}

export function judgeTargets(scores: EvalScores): TargetVerdict[] {
  const atLeast = (r: Ratio, min: number): boolean | null =>
    r.rate === null ? null : r.rate >= min;
  const extracted = scores.statuses.extracted;
  return [
    {
      name: 'lastDate correct',
      target: '≥ 90%',
      actual: pct(scores.lastDate),
      met: verdict(atLeast(scores.lastDate, TARGETS.lastDate), scores),
    },
    {
      name: 'Key fields correct',
      target: '≥ 85%',
      actual: pct(scores.keyFields),
      met: verdict(atLeast(scores.keyFields, TARGETS.keyFields), scores),
    },
    {
      name: 'Fields without a quote',
      target: '0 stored',
      actual:
        extracted === 0
          ? 'not measured (no document reached extraction)'
          : `${scores.storedUnquoted} stored (${scores.droppedUnquoted} unquoted candidate(s) dropped before storage)`,
      met: verdict(
        extracted === 0 ? null : scores.storedUnquoted === TARGETS.fieldsWithoutQuote,
        scores,
      ),
    },
    {
      name: 'PII flagged',
      target: '100%',
      actual:
        scores.mode === 'mock'
          ? 'not measured (mock run; real PII evaluation connects after GSX-25)'
          : scores.piiUnmeasured > 0
            ? `${pct(scores.piiRecall)}; ${scores.piiUnmeasured} document(s) unreadable (real PII evaluation connects after GSX-25)`
            : pct(scores.piiRecall),
      met:
        scores.mode === 'mock' || scores.piiUnmeasured > 0
          ? null
          : verdict(atLeast(scores.piiRecall, TARGETS.piiRecall), scores),
    },
  ];
}
