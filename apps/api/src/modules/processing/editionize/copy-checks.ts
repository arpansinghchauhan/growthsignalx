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

/** Numbers in a text: Devanagari digits read as ASCII, thousands separators and leading zeros gone. */
export function numbersIn(text: string): string[] {
  const plain = normalizeDigits(text).replace(/(?<=\d),(?=\d)/g, '');
  return (plain.match(/\d+/g) ?? []).map((n) => n.replace(/^0+(?=\d)/, ''));
}

/**
 * A sentence is kept only when it names at least one evidence field, every field it names exists,
 * every number in it is written in one of those fields (no new facts), and it carries no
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
  const known = new Set(cited.flatMap((f) => numbersIn(`${JSON.stringify(f.value)} ${f.quote}`)));
  return numbersIn(sentence.text).every((n) => known.has(n));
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
