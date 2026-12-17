/**
 * Hindi → Latin slugs, spelled the way people type Hindi in Latin letters ("kanpur", "bharti"),
 * not a scholarly transliteration. Deterministic: published URLs depend on it, so changing a rule
 * changes the slug of titles that have not been saved yet. Store slugs; never recompute them.
 */
import { toNfc } from './hindi';
import { COMPOUND_ENDINGS, SPELLINGS } from './spellings';

const VOWELS: Record<string, string> = {
  अ: 'a',
  आ: 'a',
  इ: 'i',
  ई: 'i',
  उ: 'u',
  ऊ: 'u',
  ऋ: 'ri',
  ए: 'e',
  ऐ: 'ai',
  ओ: 'o',
  औ: 'au',
  ऍ: 'e',
  ऑ: 'o',
  ॐ: 'om',
};

const MATRAS: Record<string, string> = {
  'ा': 'a',
  'ि': 'i',
  'ी': 'i',
  'ु': 'u',
  'ू': 'u',
  'ृ': 'ri',
  'े': 'e',
  'ै': 'ai',
  'ो': 'o',
  'ौ': 'au',
  'ॅ': 'e',
  'ॉ': 'o',
};

const CONSONANTS: Record<string, string> = {
  क: 'k',
  ख: 'kh',
  ग: 'g',
  घ: 'gh',
  ङ: 'n',
  च: 'ch',
  छ: 'chh',
  ज: 'j',
  झ: 'jh',
  ञ: 'n',
  ट: 't',
  ठ: 'th',
  ड: 'd',
  ढ: 'dh',
  ण: 'n',
  त: 't',
  थ: 'th',
  द: 'd',
  ध: 'dh',
  न: 'n',
  प: 'p',
  फ: 'f',
  ब: 'b',
  भ: 'bh',
  म: 'm',
  य: 'y',
  र: 'r',
  ऱ: 'r',
  ऩ: 'n',
  ऴ: 'l',
  ल: 'l',
  ळ: 'l',
  व: 'v',
  श: 'sh',
  ष: 'sh',
  स: 's',
  ह: 'h',
};

/** Consonants that sound different with a dot below (nukta). */
const DOTTED: Record<string, string> = {
  क: 'q',
  ख: 'kh',
  ग: 'g',
  ज: 'z',
  ड: 'd',
  ढ: 'dh',
  फ: 'f',
  य: 'y',
};

const NUKTA = '़';
const VIRAMA = '्';
const ANUSVARA = 'ं';
const CANDRABINDU = 'ँ';
const VISARGA = 'ः';

/** One written syllable: consonant, vowel and what closes it. */
interface Syllable {
  consonant: string;
  vowel: string;
  /** The vowel is the unwritten "a", which speech often drops. */
  inherent: boolean;
  nasal: boolean;
  visarga: boolean;
}

function syllables(word: string): Syllable[] {
  const result: Syllable[] = [];
  const add = (consonant: string, vowel: string, inherent: boolean) =>
    result.push({ consonant, vowel, inherent, nasal: false, visarga: false });
  const chars = [...word];

  for (let i = 0; i < chars.length; i++) {
    const char = chars[i]!;
    const last = result.at(-1);
    if (char === 'ज' && chars[i + 1] === VIRAMA && chars[i + 2] === 'ञ') {
      add('gy', 'a', true);
      i += 2;
    } else if (CONSONANTS[char]) {
      const dotted = chars[i + 1] === NUKTA;
      add((dotted && DOTTED[char]) || CONSONANTS[char], 'a', true);
    } else if (VOWELS[char]) {
      add('', VOWELS[char], false);
    } else if (last && (MATRAS[char] || char === VIRAMA)) {
      last.vowel = MATRAS[char] ?? '';
      last.inherent = false;
    } else if (last && (char === ANUSVARA || char === CANDRABINDU)) {
      last.nasal = true;
    } else if (last && char === VISARGA) {
      last.visarga = true;
    }
  }
  return result;
}

function isBare(syllable: Syllable): boolean {
  return syllable.inherent && !syllable.nasal && !syllable.visarga;
}

/** Drops the inherent vowels that Hindi speech drops ("सरकारी" is "sarkari", not "sarakari"). */
function dropSilentVowels(word: Syllable[]): void {
  const last = word.at(-1);
  if (last && word.length > 1 && isBare(last)) {
    // After a joined consonant, y, r and v keep their vowel: "mitra", "rajya".
    const joined = word.at(-2)!.vowel === '';
    // So does the "iya" ending: "rashtriya".
    const keeps =
      (joined && ['y', 'r', 'v'].includes(last.consonant)) ||
      (last.consonant === 'y' && word.at(-2)!.vowel === 'i');
    if (!keeps) last.vowel = '';
  }
  // Inside a word: between a vowel and a consonant that carries a written vowel or a nasal.
  for (let i = word.length - 2; i > 0; i--) {
    const next = word[i + 1]!;
    if (
      isBare(word[i]!) &&
      word[i - 1]!.vowel !== '' &&
      next.consonant !== '' &&
      next.vowel !== '' &&
      (!next.inherent || next.nasal)
    ) {
      word[i]!.vowel = '';
    }
  }
}

/** The key a word is looked up under in `SPELLINGS`: no nukta, anusvara for chandrabindu. */
function spellingKey(word: string): string {
  return word.replace(/़/g, '').replace(/ँ/g, 'ं');
}

/** Shorter heads are not words: "रिकार्ड" (record) is not "रि" + "कार्ड". */
const MIN_HEAD = 2;

function transliterate(word: string): string {
  const spelled = SPELLINGS[spellingKey(word)];
  if (spelled) return spelled;

  const ending = COMPOUND_ENDINGS.find((candidate) => word.endsWith(candidate));
  if (ending) {
    const head = word.slice(0, -ending.length);
    if (syllables(head).length >= MIN_HEAD && !head.endsWith(VIRAMA)) {
      return transliterate(head) + transliterate(ending);
    }
  }

  const parts = syllables(word);
  dropSilentVowels(parts);
  return parts
    .map((part, i) => {
      const next = parts[i + 1]?.consonant ?? '';
      const nasal = part.nasal ? (/^[pbmf]/.test(next) ? 'm' : 'n') : '';
      return part.consonant + part.vowel + nasal + (part.visarga ? 'h' : '');
    })
    .join('');
}

const DEVANAGARI_WORD = /^[ऀ-ॿ]/;

/**
 * An ASCII slug of at most `maxLength` characters, cut between words. Empty when the title has
 * nothing to transliterate; the caller chooses the fallback and keeps slugs unique.
 */
export function slugify(title: string, maxLength = 80): string {
  if (!Number.isInteger(maxLength) || maxLength < 1) {
    throw new RangeError('maxLength must be a positive integer');
  }
  const text = toNfc(title)
    .replace(/[‌‍]/g, '')
    .replace(/[०-९]/g, (digit) => String(digit.charCodeAt(0) - 0x0966))
    // Only digit grouping ("1,20,000"); "12,13" stays two numbers.
    .replace(/(?<=\d),(?=(?:\d\d,)*\d{3}(?!\d))/g, '')
    // Ordinals stay with their number: "10वीं" is "10vi".
    .replace(/(\d)व([ीेा])ं?/g, (_, digit, vowel) => `${digit}v${MATRAS[vowel]}`)
    .replace(/[^ऀ-ॿ]+/g, (other) => other.normalize('NFKD').replace(/\p{M}/gu, ''))
    .toLowerCase();
  // The letter ranges leave out the danda (।, ॥) and the abbreviation sign (॰).
  const words = (text.match(/[ऀ-ॣॱ-ॿ]+|[a-z0-9]+/g) ?? [])
    .map((word) => (DEVANAGARI_WORD.test(word) ? transliterate(word) : word))
    .filter(Boolean);

  let slug = '';
  for (const word of words) {
    const longer = slug ? `${slug}-${word}` : word;
    if (longer.length > maxLength) return slug || word.slice(0, maxLength);
    slug = longer;
  }
  return slug;
}
