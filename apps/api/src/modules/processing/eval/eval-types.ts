import type { ContentTypeName } from '../ai/content-types';

/** One hand-labelled document (`eval/expected/<id>.json`, Feature004 §8). */
export interface ExpectedCase {
  id: string;
  /** Title as the source lists it; shown to the model like the real pipeline does. */
  titleRaw?: string;
  sourceName?: string;
  contentType: ContentTypeName;
  /** A DevLys-font PDF (the set needs at least five). */
  devlys?: boolean;
  /** The document holds a named list of private individuals (the set needs at least three). */
  namedList?: boolean;
  /** Field name to its true value. Only what the document states. */
  fields: Record<string, unknown>;
  /** Fields that count toward the key-field target; defaults to every field in `fields`. */
  keyFields?: string[];
}

/** What the pipeline produced for one document. */
export interface CaseResult {
  id: string;
  /** Triage ended in a label that is not a content type, so nothing was extracted. */
  triagedOut: boolean;
  /** Fields that survived `cleanFields`: name to value. */
  fields: Record<string, unknown>;
  /** Fields the model returned without a page or a quote (they are dropped before storage). */
  fieldsWithoutQuote: number;
  /** Did the pipeline flag the document as holding personal data? `null` = no flag exists to read. */
  piiFlagged: boolean | null;
  tokensIn: number;
  tokensOut: number;
}

export interface EvalPrices {
  /** USD per million tokens. */
  inPerMTok: number;
  outPerMTok: number;
}
