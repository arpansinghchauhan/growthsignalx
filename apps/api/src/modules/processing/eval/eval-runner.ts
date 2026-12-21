import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AiClient, AiImage } from '../ai/ai-client';
import { AiCallService, AiOutputInvalidError } from '../ai/ai-call.service';
import { isContentType } from '../ai/content-types';
import { extractPrompt, triagePrompt } from '../ai/prompt-loader';
import { cleanFields, extractSchema, triageSchema } from '../ai/schemas';
import { TRIAGE_PAGES } from '../services/triage.service';
import type { CaseResult, ExpectedCase } from './eval-types';

export function loadExpectedCases(evalDir: string): ExpectedCase[] {
  const dir = join(evalDir, 'expected');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => JSON.parse(readFileSync(join(dir, name), 'utf8')) as ExpectedCase);
}

/** Page images of one document: `eval/documents/<id>/*.png`, in file-name order (ADR-0005). */
export function loadPages(evalDir: string, id: string): AiImage[] {
  const dir = join(evalDir, 'documents', id);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => /\.(png|jpe?g|webp)$/i.test(name))
    .sort()
    .map((name) => ({
      mediaType: /\.png$/i.test(name)
        ? ('image/png' as const)
        : /\.webp$/i.test(name)
          ? ('image/webp' as const)
          : ('image/jpeg' as const),
      data: readFileSync(join(dir, name)).toString('base64'),
    }));
}

export interface RunOptions {
  evalDir: string;
  client: AiClient;
  models: { triage: string; extract: string };
  /** Pages rendered per document, as `RENDER_MAX_PAGES` in the pipeline (`loadProcessing` default 30). */
  renderMaxPages: number;
  /**
   * Reads the personal-data flag. The pipeline's PII stage (GSX-25) is not in this branch, so the default reports `null`
   * and PII recall stays "not measured". A flag alone would not prove redaction either: the real evaluation must
   * check that the stored fields are free of the named individuals.
   */
  readPiiFlag?: (expected: ExpectedCase, fields: Record<string, unknown>) => boolean | null;
}

/** Runs triage then extract for each case the way the pipeline does, with no database. */
export async function runEval(cases: ExpectedCase[], options: RunOptions): Promise<CaseResult[]> {
  const ai = new AiCallService(options.client);
  const results: CaseResult[] = [];
  for (const expected of cases) {
    const images = loadPages(options.evalDir, expected.id).slice(0, options.renderMaxPages);
    const result: CaseResult = {
      id: expected.id,
      status: 'not_run',
      fields: {},
      droppedUnquoted: 0,
      storedUnquoted: 0,
      piiFlagged: null,
      tokensIn: 0,
      tokensOut: 0,
    };
    results.push(result);
    if (images.length === 0) {
      // The pipeline fails an item without pages ('no_pages') before any model call; a case cannot be scored without them.
      result.status = 'invalid';
      result.reason = 'no_pages';
      continue;
    }
    const described = [
      `Title as listed: ${expected.titleRaw ?? 'unknown'}`,
      `Source: ${expected.sourceName ?? 'unknown'}`,
      `Pages available: ${images.length}`,
    ].join('\n');
    try {
      const triage = await ai.run(
        {
          task: 'triage',
          model: options.models.triage,
          system: triagePrompt(),
          text: described,
          images: images.slice(0, TRIAGE_PAGES),
          maxTokens: 400,
        },
        triageSchema,
      );
      result.tokensIn += triage.tokensIn;
      result.tokensOut += triage.tokensOut;
      const { label, localRelevance } = triage.data;
      result.triageLabel = label;
      // Same rule as TriageService.continueAfterTriage: no relevance counts as 'none', and 'none' is out.
      if (!isContentType(label) || (localRelevance ?? 'none') === 'none') {
        result.status = 'triaged_out';
        continue;
      }
      if (label !== expected.contentType) {
        // Triage disagrees with the label: extraction would answer for the wrong type, so the case fails here.
        result.status = 'wrong_type';
        result.reason = `expected ${expected.contentType}, triage said ${label}`;
        continue;
      }
      const extract = await ai.run(
        {
          task: 'extract',
          model: options.models.extract,
          system: extractPrompt(label),
          text: `${described}\nTriage reason: ${triage.data.reason}`,
          images,
          maxTokens: 4000,
        },
        extractSchema,
      );
      result.tokensIn += extract.tokensIn;
      result.tokensOut += extract.tokensOut;
      const cleaned = cleanFields(extract.data.fields, label, images.length);
      result.droppedUnquoted = cleaned.dropped.filter(
        (drop) => drop.reason === 'no_quote' || drop.reason === 'no_page',
      ).length;
      result.storedUnquoted = cleaned.kept.filter((field) => field.quote.trim() === '').length;
      result.fields = Object.fromEntries(
        cleaned.kept.map((field) => [field.fieldName, field.value]),
      );
      result.status = 'extracted';
    } catch (error) {
      if (error instanceof AiOutputInvalidError) {
        result.tokensIn += error.tokensIn;
        result.tokensOut += error.tokensOut;
        result.status = 'schema_failed';
        result.reason = error.code;
        continue;
      }
      throw error;
    }
    result.piiFlagged = options.readPiiFlag?.(expected, result.fields) ?? null;
  }
  return results;
}
