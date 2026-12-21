import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FIELDS_BY_TYPE, type ContentTypeName } from './content-types';

export const TRIAGE_PROMPT_VERSION = 'triage_v1';
export const EXTRACT_PROMPT_VERSION = 'extract_v1';
export const PII_PROMPT_VERSION = 'pii_v1';
export const EDITIONIZE_PROMPT_VERSION = 'editionize_v1';

/** `apps/api/prompts`, found from both `src/` and the compiled `dist/`. */
const PROMPT_DIR = join(__dirname, '..', '..', '..', '..', 'prompts');

const cache = new Map<string, string>();

export function loadPrompt(version: string): string {
  let text = cache.get(version);
  if (text === undefined) {
    text = readFileSync(join(PROMPT_DIR, `${version}.md`), 'utf8');
    cache.set(version, text);
  }
  return text;
}

export function triagePrompt(): string {
  return loadPrompt(TRIAGE_PROMPT_VERSION);
}

export function extractPrompt(contentType: ContentTypeName): string {
  const fields = Object.entries(FIELDS_BY_TYPE[contentType])
    .map(([name, definition]) => `- ${name}: ${definition.hint}`)
    .join('\n');
  return loadPrompt(EXTRACT_PROMPT_VERSION)
    .replace('{{CONTENT_TYPE}}', contentType)
    .replace('{{FIELD_LIST}}', fields);
}

export function piiPrompt(): string {
  return loadPrompt(PII_PROMPT_VERSION);
}

export function editionizePrompt(): string {
  return loadPrompt(EDITIONIZE_PROMPT_VERSION);
}
