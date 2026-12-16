/**
 * Personal-data detection and stripping (Feature004 §4 step 4, ADR-0005, ENGINEERING_STANDARDS
 * "no personal data of private individuals in public output"). Pure functions: no I/O, and no
 * function here logs or throws a matched value.
 */

export const REDACTED = '[हटाया गया]';

export type PersonalDataKind = 'mobile' | 'aadhaar' | 'address' | 'listed_value';

export interface PersonalMatch {
  kind: PersonalDataKind;
  start: number;
  end: number;
}

const DEVANAGARI_ZERO = 0x0966;

/** Devanagari digits to ASCII, one character for one, so match offsets stay valid. */
export function normalizeDigits(text: string): string {
  let out = '';
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    out +=
      code >= DEVANAGARI_ZERO && code <= DEVANAGARI_ZERO + 9
        ? String(code - DEVANAGARI_ZERO)
        : char;
  }
  return out;
}

// Twelve digits, optionally in groups of four (Aadhaar-like; any twelve-digit run is treated so).
const AADHAAR = /(?<!\d)\d{4}[ \t-]?\d{4}[ \t-]?\d{4}(?!\d)/g;
// Indian mobile: starts 6-9, ten digits, optional +91 / 91 / 0 prefix, optional one gap.
const MOBILE = /(?<!\d)(?:(?:\+|00)?91[ \t-]?|0)?[6-9]\d{4}[ \t-]?\d{5}(?!\d)/g;
// "House No. 12/3, Block C, Govind Nagar": a marker word plus a number, then up to three parts.
const ADDRESS =
  /(?<![\p{L}\p{M}\p{N}])(?:(?:house|plot|flat|मकान|प्लॉट|फ्लैट|भवन)\s*(?:no\b\.?|number|नं(?:बर)?\.?|संख्या|क्रमांक|#)|h\.?\s?no\b\.?)\s*[:-]?\s*[\p{L}\p{N}/-]*\p{N}[\p{L}\p{N}/-]*(?:\s*,\s*[^,\n;|।]{1,40}){0,3}/giu;

function collect(text: string, pattern: RegExp, kind: PersonalDataKind): PersonalMatch[] {
  const found: PersonalMatch[] = [];
  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0;
    found.push({ kind, start, end: start + match[0].length });
  }
  return found;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** A value the model read off the page, matched case-insensitively and across any whitespace. */
function literalPattern(value: string): RegExp | null {
  const parts = normalizeDigits(value).trim().split(/\s+/).filter(Boolean);
  const joined = parts.map(escapeRegExp).join('\\s+');
  return parts.join('').length >= 2 ? new RegExp(joined, 'giu') : null;
}

/** All personal-data matches in `text`, not merged. `listedValues` come from the model. */
export function findPersonalData(
  text: string,
  listedValues: readonly string[] = [],
): PersonalMatch[] {
  const normalized = normalizeDigits(text);
  const found = [
    ...collect(normalized, AADHAAR, 'aadhaar'),
    ...collect(normalized, MOBILE, 'mobile'),
    ...collect(normalized, ADDRESS, 'address'),
  ];
  for (const value of listedValues) {
    const pattern = literalPattern(value);
    if (pattern) found.push(...collect(normalized, pattern, 'listed_value'));
  }
  return found.sort((a, b) => a.start - b.start || b.end - a.end);
}

export interface RedactResult {
  text: string;
  /** Distinct stretches replaced, after overlapping matches are merged. */
  count: number;
  kinds: PersonalDataKind[];
}

/** Replaces every match with one marker. Running it on its own output changes nothing. */
export function redactText(text: string, listedValues: readonly string[] = []): RedactResult {
  const matches = findPersonalData(text, listedValues);
  if (matches.length === 0) return { text, count: 0, kinds: [] };
  let out = '';
  let cursor = 0;
  let count = 0;
  const kinds = new Set<PersonalDataKind>();
  for (const match of matches) {
    kinds.add(match.kind);
    if (match.start < cursor) {
      // Overlaps the stretch already replaced: extend it, never print the tail.
      cursor = Math.max(cursor, match.end);
      continue;
    }
    out += text.slice(cursor, match.start) + REDACTED;
    cursor = match.end;
    count += 1;
  }
  return { text: out + text.slice(cursor), count, kinds: [...kinds] };
}

export function hasPersonalData(text: string, listedValues: readonly string[] = []): boolean {
  return findPersonalData(text, listedValues).length > 0;
}

/** True when any string inside a JSON value holds personal data. */
export function jsonHasPersonalData(value: unknown, listedValues: readonly string[] = []): boolean {
  if (typeof value === 'string') return hasPersonalData(value, listedValues);
  if (Array.isArray(value)) return value.some((entry) => jsonHasPersonalData(entry, listedValues));
  if (value && typeof value === 'object') {
    return Object.entries(value).some(
      ([key, entry]) =>
        hasPersonalData(key, listedValues) || jsonHasPersonalData(entry, listedValues),
    );
  }
  return false;
}
