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

/**
 * How one document ended, in the pipeline's own terms:
 * - `extracted`: triage passed and extraction produced an answer that passed the schema;
 * - `triaged_out`: not a content type, or `localRelevance` is `none` (the pipeline stops there too);
 * - `invalid`: the case could not be run (no page images, like the pipeline's `no_pages`);
 * - `schema_failed`: the model's answer did not pass the output schema (the pipeline's `fail`, not a triage decision);
 * - `wrong_type`: triage chose a content type other than the labelled one (extraction is not run: its answer would be for the wrong type);
 * - `not_run`: no result exists for the case.
 */
export type CaseStatus =
  'extracted' | 'triaged_out' | 'invalid' | 'schema_failed' | 'wrong_type' | 'not_run';

/** What the pipeline produced for one document. */
export interface CaseResult {
  id: string;
  status: CaseStatus;
  /** Why a case is `invalid` or `schema_failed` (the pipeline's error code). */
  reason?: string;
  /** What triage decided (`null` when triage did not run or did not answer). Compared with the labelled `contentType`. */
  triageLabel?: string | null;
  /** Fields that survived `cleanFields`: name to value. */
  fields: Record<string, unknown>;
  /** Candidates the model returned without a quote or page. `cleanFields` drops them before storage, so this is informational. */
  droppedUnquoted: number;
  /** Fields that would be STORED without a quote. The spec target is 0; `cleanFields` should make that impossible. */
  storedUnquoted: number;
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
