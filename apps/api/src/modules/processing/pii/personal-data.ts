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

/** Zero-width and soft-hyphen marks that change how a name is typed, never what it says. */
const INVISIBLE = /[\u00ad\u200b-\u200f\u2060\ufeff]/u;
const SEPARATOR = /[^\p{L}\p{M}\p{N}]/u;

interface Folded {
  text: string;
  /** For each folded character, the [start, end) of the original characters it came from. */
  starts: number[];
  ends: number[];
}

/**
 * Folds text for matching only: compatibility-decomposed (so canonically equivalent Devanagari
 * and Latin spellings agree), lower-cased, Devanagari digits as ASCII, invisible marks dropped,
 * and every run of punctuation or whitespace collapsed to one space. Offsets map back to the
 * original text, so redaction still cuts the right stretch.
 */
function fold(text: string): Folded {
  const out: string[] = [];
  const starts: number[] = [];
  const ends: number[] = [];
  let index = 0;
  for (const char of text) {
    const start = index;
    index += char.length;
    if (INVISIBLE.test(char)) continue;
    const pieces = normalizeDigits(char).normalize('NFKD').toLowerCase();
    for (const piece of pieces) {
      if (SEPARATOR.test(piece)) {
        if (out.length > 0 && out[out.length - 1] === ' ') {
          ends[ends.length - 1] = index;
          continue;
        }
        out.push(' ');
      } else {
        out.push(piece);
      }
      starts.push(start);
      ends.push(index);
    }
  }
  return { text: out.join(''), starts, ends };
}

/** Longest tokens of a multi-word value that are matched on their own (a name listed in part). */
const PART_MIN_LENGTH = 4;

/**
 * Patterns for a value the model read off the page: the whole value, with any punctuation or
 * spacing between its words, and (for a multi-word value) each word of four letters or more on
 * its own, so a name printed in part or in another order is still found.
 */
function literalPatterns(value: string): RegExp[] {
  const folded = fold(value).text.trim();
  const words = folded.split(' ').filter(Boolean);
  if (words.join('').length < 2) return [];
  const patterns = [new RegExp(words.map(escapeRegExp).join(' '), 'gu')];
  if (words.length > 1) {
    for (const word of words) {
      if (word.length >= PART_MIN_LENGTH && !/^\p{N}+$/u.test(word)) {
        patterns.push(
          new RegExp(
            `(?<![\\p{L}\\p{M}\\p{N}])${escapeRegExp(word)}(?![\\p{L}\\p{M}\\p{N}])`,
            'gu',
          ),
        );
      }
    }
  }
  return patterns;
}

/** All personal-data matches in `text`, not merged. `listedValues` come from the model. */
export function findPersonalData(
  text: string,
  listedValues: readonly string[] = [],
): PersonalMatch[] {
  const folded = fold(text);
  const found: PersonalMatch[] = [];
  const add = (pattern: RegExp, kind: PersonalDataKind): void => {
    for (const match of folded.text.matchAll(pattern)) {
      const first = match.index ?? 0;
      const last = first + match[0].length - 1;
      found.push({ kind, start: folded.starts[first] ?? 0, end: folded.ends[last] ?? text.length });
    }
  };
  // Digit patterns run on the digit-normalised text, where spacing is kept as typed.
  const digits = normalizeDigits(text);
  found.push(
    ...collect(digits, AADHAAR, 'aadhaar'),
    ...collect(digits, MOBILE, 'mobile'),
    ...collect(digits, ADDRESS, 'address'),
  );
  for (const value of listedValues) {
    for (const pattern of literalPatterns(value)) add(pattern, 'listed_value');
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
  // A number is read as the digits it prints: an identifier returned as a number is still one.
  if (typeof value === 'number' || typeof value === 'bigint') {
    return hasPersonalData(
      Number.isInteger(value) ? BigInt(value).toString() : String(value),
      listedValues,
    );
  }
  if (Array.isArray(value)) return value.some((entry) => jsonHasPersonalData(entry, listedValues));
  if (value && typeof value === 'object') {
    return Object.entries(value).some(
      ([key, entry]) =>
        hasPersonalData(key, listedValues) || jsonHasPersonalData(entry, listedValues),
    );
  }
  return false;
}
