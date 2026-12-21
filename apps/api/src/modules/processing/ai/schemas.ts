import { z } from 'zod';
import {
  FIELDS_BY_TYPE,
  LOCAL_RELEVANCES,
  TRIAGE_LABELS,
  type ContentTypeName,
} from './content-types';

export const triageSchema = z.object({
  label: z.enum(TRIAGE_LABELS),
  localRelevance: z.enum(LOCAL_RELEVANCES),
  reason: z.string().trim().min(1).max(500),
});
export type TriageOutput = z.infer<typeof triageSchema>;

/** What the pii step asks the model: does the document list private people, and which values. */
export const piiSchema = z.object({
  containsPersonalData: z.boolean(),
  personalValues: z.array(z.string().trim().min(1).max(200)).max(1000),
});
export type PiiOutput = z.infer<typeof piiSchema>;

const optionalText = z
  .string()
  .trim()
  .nullish()
  .transform((value) => (value ? value : null));

/** The whole answer must have this shape; the individual fields are checked one by one later. */
export const extractSchema = z.object({
  titleHi: z.string().trim().min(1).max(90),
  summaryHi: optionalText,
  whatToDoHi: optionalText,
  issuingBody: optionalText,
  tags: z.array(z.string().trim().min(1)).default([]),
  audiences: z.array(z.string().trim().min(1)).default([]),
  areas: z.array(z.string().trim().min(1)).default([]),
  visualPotential: z.boolean().default(false),
  fields: z.record(z.string(), z.unknown()),
});
export type ExtractOutput = z.infer<typeof extractSchema>;

export interface EvidencedField {
  fieldName: string;
  value: unknown;
  pageNumber: number;
  quote: string;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function isRealDate(text: string): boolean {
  if (!ISO_DATE.test(text)) return false;
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text);
}

function validValue(kind: string, value: unknown): boolean {
  switch (kind) {
    case 'text':
      return typeof value === 'string' && value.trim() !== '';
    case 'date':
      return typeof value === 'string' && isRealDate(value);
    case 'amount':
      return typeof value === 'number' && Number.isFinite(value) && value > 0;
    case 'url':
      return typeof value === 'string' && /^https?:\/\/\S+$/i.test(value);
    case 'list':
      return (
        Array.isArray(value) &&
        value.length > 0 &&
        value.every((entry) => typeof entry === 'string' && entry.trim() !== '')
      );
    default:
      return typeof value === 'object' && value !== null && !Array.isArray(value);
  }
}

export interface CleanedFields {
  kept: EvidencedField[];
  /** Field names thrown away, with the reason. Logged, never stored. */
  dropped: { fieldName: string; reason: string }[];
}

/** Collapses whitespace so a quote matches text laid out differently. */
export function normalizeForQuote(text: string): string {
  return text.normalize('NFC').replace(/\s+/g, ' ').trim();
}

/**
 * ADR-0007: keeps a field only when it has a value, a page inside the document and a quote. A
 * field the content type does not know, or with a wrongly shaped value, is dropped too. When the
 * document has text (HTML), the quote must also appear in it.
 */
export function cleanFields(
  raw: Record<string, unknown>,
  contentType: ContentTypeName,
  pageCount: number,
  documentText?: string | null,
): CleanedFields {
  const allowed = FIELDS_BY_TYPE[contentType];
  const haystack = documentText ? normalizeForQuote(documentText) : null;
  const kept: EvidencedField[] = [];
  const dropped: CleanedFields['dropped'] = [];
  for (const [fieldName, entry] of Object.entries(raw)) {
    const definition = allowed[fieldName];
    const drop = (reason: string): void => void dropped.push({ fieldName, reason });
    if (!definition) {
      drop('unknown_field');
      continue;
    }
    if (typeof entry !== 'object' || entry === null) {
      drop('not_an_object');
      continue;
    }
    const { value, pageNumber, quote } = entry as Record<string, unknown>;
    if (typeof quote !== 'string' || quote.trim() === '') {
      drop('no_quote');
    } else if (!Number.isInteger(pageNumber) || (pageNumber as number) < 1) {
      drop('no_page');
    } else if ((pageNumber as number) > pageCount) {
      drop('page_out_of_range');
    } else if (!validValue(definition.kind, value)) {
      drop('bad_value');
    } else if (haystack !== null && !haystack.includes(normalizeForQuote(quote))) {
      drop('quote_not_in_text');
    } else {
      kept.push({
        fieldName,
        value,
        pageNumber: pageNumber as number,
        quote: quote.trim(),
      });
    }
  }
  return { kept, dropped };
}

/** Pulls the JSON object out of an answer that may be wrapped in a code fence or prose. */
export function parseJsonAnswer(text: string): unknown {
  const trimmed = text.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  const body = fenced?.[1] ?? trimmed;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('no JSON object in the answer');
  return JSON.parse(body.slice(start, end + 1));
}

const copySentence = z.object({
  text: z.string().max(1000),
  evidence: z.array(z.string()).default([]),
});

export const editionizeSchema = z
  .object({
    fits: z.boolean(),
    fitReason: z.string().trim().min(1).max(500),
    copy: z
      .object({
        title: copySentence.nullable().default(null),
        summary: z.array(copySentence).max(20).default([]),
        whyItMatters: z.array(copySentence).max(20).default([]),
        whatToDo: z.array(copySentence).max(20).default([]),
      })
      .nullable()
      .default(null),
  })
  .refine((answer) => !answer.fits || answer.copy !== null, {
    message: 'copy is required when fits is true',
    path: ['copy'],
  });

export type EditionizeAnswer = z.infer<typeof editionizeSchema>;
