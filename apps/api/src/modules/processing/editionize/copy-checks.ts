import { hasPersonalData, normalizeDigits } from '../pii/personal-data';

export interface CopySentence {
  text: string;
  evidence: string[];
}

export interface EvidenceFact {
  fieldName: string;
  value: unknown;
  quote: string;
}

const MONTHS: readonly RegExp[] = [
  ['january', 'jan', 'जनवरी'],
  ['february', 'feb', 'फरवरी|फ़रवरी'],
  ['march', 'mar', 'मार्च'],
  ['april', 'apr', 'अप्रैल'],
  ['may', 'may', 'मई'],
  ['june', 'jun', 'जून'],
  ['july', 'jul', 'जुलाई'],
  ['august', 'aug', 'अगस्त'],
  ['september', 'sept?', 'सितंबर|सितम्बर'],
  ['october', 'oct', 'अक्टूबर|अक्तूबर'],
  ['november', 'nov', 'नवंबर|नवम्बर'],
  ['december', 'dec', 'दिसंबर|दिसम्बर'],
].map(([full, short, hindi]) => {
  // "may", "march" and the short forms are ordinary words too: they count only beside a number.
  const alone = full === 'may' || full === 'march' ? '' : `|\\b${full}\\b`;
  return new RegExp(
    `\\d(?:st|nd|rd|th)?[\\s-]*(?:${full}|${short})\\b|\\b(?:${full}|${short})\\.?[\\s-]*\\d${alone}|${hindi}`,
    'i',
  );
});

export interface Figures {
  numbers: string[];
  /** 1-12, from a month name or from the middle of a full date. */
  months: number[];
}

// yyyy-mm-dd, or dd.mm.yyyy with dots, slashes or hyphens.
const FULL_DATE =
  /(?<!\d)(?:(\d{4})-(\d{1,2})-(\d{1,2})|(\d{1,2})([./-])(\d{1,2})\5(\d{4}))(?!\d)/g;

const plainNumber = (n: string): string =>
  n
    .replace(/^0+(?=\d)/, '')
    .replace(/(\.\d*?)0+$/, '$1')
    .replace(/\.$/, '');

/**
 * The figures a text states, with Devanagari digits read as ASCII and thousands separators gone.
 * A decimal is one number; a full date gives its day, year and month, so that no part of it can
 * stand in for an unrelated figure.
 */
export function figuresIn(text: string): Figures {
  const numbers: string[] = [];
  const months: number[] = [];
  const plain = normalizeDigits(text).replace(/(?<=\d),(?=\d)/g, '');
  MONTHS.forEach((pattern, index) => {
    if (pattern.test(plain)) months.push(index + 1);
  });
  const rest = plain.replace(FULL_DATE, (...m: string[]) => {
    numbers.push(plainNumber((m[3] ?? m[4]) as string), (m[1] ?? m[7]) as string);
    months.push(Number(m[2] ?? m[6]));
    return ' ';
  });
  numbers.push(...(rest.match(/\d+(?:\.\d+)?/g) ?? []).map(plainNumber));
  return { numbers, months };
}

/**
 * A sentence is kept only when it names at least one evidence field, every field it names exists,
 * every number and month in it is written in one of those fields (no new facts), and it carries no
 * personal data (Feature004 §4 step 6a).
 */
export function isSupported(
  sentence: CopySentence,
  facts: ReadonlyMap<string, EvidenceFact>,
): boolean {
  if (!sentence.text.trim() || sentence.evidence.length === 0) return false;
  const cited: EvidenceFact[] = [];
  for (const name of sentence.evidence) {
    const fact = facts.get(name);
    if (!fact) return false;
    cited.push(fact);
  }
  if (hasPersonalData(sentence.text)) return false;
  const known = cited.map((f) => figuresIn(`${JSON.stringify(f.value)} ${f.quote}`));
  const numbers = new Set(known.flatMap((f) => f.numbers));
  const months = new Set(known.flatMap((f) => f.months));
  const said = figuresIn(sentence.text);
  return said.numbers.every((n) => numbers.has(n)) && said.months.every((m) => months.has(m));
}

const WORD_CHAR = '[\\p{L}\\p{M}\\p{N}]';

/** The banned words or phrases that appear as whole words, ignoring case. */
export function bannedWordsIn(texts: readonly string[], bannedWords: readonly string[]): string[] {
  const all = texts.join('\n').normalize('NFC');
  return bannedWords.filter((word) => {
    const parts = word.normalize('NFC').trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return false;
    const body = parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+');
    return new RegExp(`(?<!${WORD_CHAR})${body}(?!${WORD_CHAR})`, 'iu').test(all);
  });
}
