/** Duplicate detection for Feature004 §4 step 5. Pure: no database, no clock. */

/** Letter trigrams of a title, lower-cased, punctuation removed, padded like pg_trgm. */
export function trigrams(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .normalize('NFC')
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean);
  const set = new Set<string>();
  for (const word of words) {
    const padded = `  ${word} `;
    for (let i = 0; i + 3 <= padded.length; i += 1) set.add(padded.slice(i, i + 3));
  }
  return set;
}

/** Share of trigrams two titles have in common (Jaccard), 0..1. */
export function titleSimilarity(a: string, b: string): number {
  const left = trigrams(a);
  const right = trigrams(b);
  if (left.size === 0 || right.size === 0) return 0;
  let common = 0;
  for (const gram of left) if (right.has(gram)) common += 1;
  return common / (left.size + right.size - common);
}

export interface DedupeFacts {
  issuingBody: string | null;
  titleHi: string;
  officialLink: string | null;
  lastDate: string | null;
  opensOn: string | null;
  eventDate: string | null;
}

export const TITLE_SIMILARITY_MIN = 0.6;

function normalizeBody(value: string | null): string | null {
  const text = value?.trim().replace(/\s+/g, ' ').toLowerCase();
  return text ? text : null;
}

function normalizeLink(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    url.hash = '';
    return `${url.host.toLowerCase()}${url.pathname.replace(/\/+$/, '')}${url.search}`;
  } catch {
    return null;
  }
}

/**
 * "Overlapping dates": the two records share any one of their dates, or at least one of them has
 * no dates at all (a corrigendum often drops the old ones). Two records that both carry dates and
 * share none are different notices of the same body.
 */
export function datesOverlap(a: DedupeFacts, b: DedupeFacts): boolean {
  const left = [a.lastDate, a.opensOn, a.eventDate].filter((d): d is string => !!d);
  const right = [b.lastDate, b.opensOn, b.eventDate].filter((d): d is string => !!d);
  if (left.length === 0 || right.length === 0) return true;
  return left.some((d) => right.includes(d));
}

export type MatchReason = 'official_link' | 'title_and_dates';

/**
 * The same `officialLink`, or the same `issuingBody` with title similarity ≥ 0.6 and overlapping
 * dates. Returns why, or null when the two are different records.
 */
export function matchReason(candidate: DedupeFacts, incoming: DedupeFacts): MatchReason | null {
  const link = normalizeLink(incoming.officialLink);
  if (link && link === normalizeLink(candidate.officialLink)) return 'official_link';
  const body = normalizeBody(incoming.issuingBody);
  if (
    body &&
    body === normalizeBody(candidate.issuingBody) &&
    titleSimilarity(candidate.titleHi, incoming.titleHi) >= TITLE_SIMILARITY_MIN &&
    datesOverlap(candidate, incoming)
  ) {
    return 'title_and_dates';
  }
  return null;
}

/** Words that announce a corrected or extended notice ("last date extended", corrigendum). */
const CORRIGENDUM = [
  'अंतिम तिथि बढ़ाई',
  'तिथि बढ़ा',
  'तिथि में वृद्धि',
  'तिथि विस्तार',
  'शुद्धिपत्र',
  'संशोधन',
  'corrigendum',
  'extended',
  'extension',
  'revised',
];

export function isCorrigendum(titleHi: string, summaryHi: string | null): boolean {
  const text = `${titleHi} ${summaryHi ?? ''}`.toLowerCase();
  return CORRIGENDUM.some((word) => text.includes(word.toLowerCase()));
}
