import { judgeTargets, type EvalScores } from './eval-score';

const usd = (value: number | null): string =>
  value === null ? 'not computed' : `$${value.toFixed(4)}`;

export interface ReportContext {
  date: string;
  /** `mock` results say nothing about the real model, and the report says so first. */
  mode: 'real' | 'mock';
  models: { triage: string; extract: string };
}

/** `EVAL_REPORT.md` (Feature004 §8). A target that could not be measured is shown as such, never as met. */
export function renderEvalReport(scores: EvalScores, context: ReportContext): string {
  const lines: string[] = ['# Extraction eval report', ''];
  lines.push(
    `Date: ${context.date}. Models: triage \`${context.models.triage}\`, extract \`${context.models.extract}\`.`,
    '',
  );
  if (context.mode === 'mock') {
    lines.push(
      '> **Mock run.** No `ANTHROPIC_API_KEY` was set, so the deterministic mock answered. These numbers only prove the harness runs; they say nothing about the real model.',
      '',
    );
  }
  if (scores.qualification.length > 0) {
    lines.push(
      '## Not qualified',
      '',
      'No target below can be reported as met until every item here is resolved:',
      '',
      ...scores.qualification.map((problem) => `- ${problem}`),
      '',
    );
  }
  const st = scores.statuses;
  lines.push(
    '## Case outcomes',
    '',
    `Extracted ${st.extracted}, triaged out ${st.triaged_out}, invalid (no pages) ${st.invalid}, schema failed ${st.schema_failed}, wrong type ${st.wrong_type}, not run ${st.not_run}.`,
    '',
  );
  lines.push('## Targets', '', '| Target | Required | Actual | Result |', '|---|---|---|---|');
  for (const verdict of judgeTargets(scores)) {
    const result = verdict.met === null ? 'not measured' : verdict.met ? 'met' : 'MISSED';
    lines.push(`| ${verdict.name} | ${verdict.target} | ${verdict.actual} | ${result} |`);
  }
  lines.push(
    '',
    '## Per-field accuracy',
    '',
    '| Field | Correct | Total | Accuracy |',
    '|---|---:|---:|---:|',
  );
  for (const [name, r] of Object.entries(scores.perField)) {
    lines.push(
      `| ${name} | ${r.correct} | ${r.total} | ${r.rate === null ? '-' : `${(r.rate * 100).toFixed(1)}%`} |`,
    );
  }
  lines.push(
    '',
    '## Tokens and cost',
    '',
    `- Documents: ${scores.documents}`,
    `- Tokens in / out: ${scores.tokensIn} / ${scores.tokensOut}`,
    `- Total cost: ${usd(scores.costUsd)}`,
    `- Cost per document: ${usd(scores.costPerDocumentUsd)}`,
    `- Projected monthly cost at 100 documents/day: ${usd(scores.projectedMonthlyUsd)}`,
    '',
  );
  return lines.join('\n');
}
