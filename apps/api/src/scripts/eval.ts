import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadProcessing } from '../core/config/app-config';
import { findRepoRoot, readEnv } from '../core/config/env';
import { AnthropicAiClient } from '../modules/processing/ai/anthropic-ai-client';
import { MockAiClient } from '../modules/processing/ai/mock-ai-client';
import { renderEvalReport } from '../modules/processing/eval/eval-report';
import { loadExpectedCases, runEval } from '../modules/processing/eval/eval-runner';
import { scoreEval } from '../modules/processing/eval/eval-score';

/**
 * `pnpm eval` (Feature004 §8): runs the labelled set through triage and extraction and writes
 * `EVAL_REPORT.md`. Without ANTHROPIC_API_KEY the mock answers and the report says so.
 * Prices (USD per million tokens) come from EVAL_PRICE_IN_PER_MTOK and EVAL_PRICE_OUT_PER_MTOK.
 */
async function main(): Promise<void> {
  const env = readEnv();
  const root = findRepoRoot();
  const evalDir = join(root, 'eval');
  const cases = loadExpectedCases(evalDir);
  if (cases.length === 0) throw new Error(`no labelled documents in ${join(evalDir, 'expected')}`);
  // The pipeline's own defaults and limits (model names, RENDER_MAX_PAGES), not a second copy of them.
  const processing = loadProcessing(env);
  const apiKey = processing.anthropicApiKey;
  const models = { triage: processing.modelTriage, extract: processing.modelExtract };
  const client = apiKey ? new AnthropicAiClient(apiKey) : new MockAiClient();
  const results = await runEval(cases, {
    evalDir,
    client,
    models,
    renderMaxPages: processing.renderMaxPages,
  });
  const priceIn = Number(env.EVAL_PRICE_IN_PER_MTOK);
  const priceOut = Number(env.EVAL_PRICE_OUT_PER_MTOK);
  const prices =
    env.EVAL_PRICE_IN_PER_MTOK && env.EVAL_PRICE_OUT_PER_MTOK && priceIn >= 0 && priceOut >= 0
      ? { inPerMTok: priceIn, outPerMTok: priceOut }
      : undefined;
  const mode = apiKey ? 'real' : 'mock';
  const scores = scoreEval(cases, results, prices, mode);
  const text = renderEvalReport(scores, {
    date: new Date().toISOString().slice(0, 10),
    mode,
    models,
  });
  const target = join(root, 'EVAL_REPORT.md');
  writeFileSync(target, text, 'utf8');
  process.stdout.write(`Wrote ${target} (${cases.length} documents)\n`);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
  process.exit(1);
});
