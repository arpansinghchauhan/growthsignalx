import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AiClient, AiImage } from '../ai/ai-client';
import { AiCallService, AiOutputInvalidError } from '../ai/ai-call.service';
import { isContentType } from '../ai/content-types';
import { extractPrompt, triagePrompt } from '../ai/prompt-loader';
import { cleanFields, extractSchema, triageSchema } from '../ai/schemas';
import type { CaseResult, ExpectedCase } from './eval-types';

const TRIAGE_PAGES = 3;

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
  /** Reads the personal-data flag; the pipeline has none yet, so the default reports `null`. */
  readPiiFlag?: (expected: ExpectedCase, fields: Record<string, unknown>) => boolean | null;
}

/** Runs triage then extract for each case the way the pipeline does, with no database. */
export async function runEval(cases: ExpectedCase[], options: RunOptions): Promise<CaseResult[]> {
  const ai = new AiCallService(options.client);
  const results: CaseResult[] = [];
  for (const expected of cases) {
    const images = loadPages(options.evalDir, expected.id);
    const result: CaseResult = {
      id: expected.id,
      triagedOut: false,
      fields: {},
      fieldsWithoutQuote: 0,
      piiFlagged: null,
      tokensIn: 0,
      tokensOut: 0,
    };
    results.push(result);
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
      const label = triage.data.label;
      if (!isContentType(label)) {
        result.triagedOut = true;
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
      const cleaned = cleanFields(extract.data.fields, label, Math.max(images.length, 1));
      result.fieldsWithoutQuote = cleaned.dropped.filter(
        (drop) => drop.reason === 'no_quote' || drop.reason === 'no_page',
      ).length;
      result.fields = Object.fromEntries(
        cleaned.kept.map((field) => [field.fieldName, field.value]),
      );
    } catch (error) {
      if (error instanceof AiOutputInvalidError) {
        result.tokensIn += error.tokensIn;
        result.tokensOut += error.tokensOut;
        result.triagedOut = true;
        continue;
      }
      throw error;
    }
    result.piiFlagged = options.readPiiFlag?.(expected, result.fields) ?? null;
  }
  return results;
}
