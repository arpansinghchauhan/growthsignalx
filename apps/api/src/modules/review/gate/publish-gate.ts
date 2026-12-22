import {
  hasPersonalData,
  jsonHasPersonalData,
  normalizeDigits,
} from '../../processing/pii/personal-data';
import { requiredFor, type RequiredFields } from './required-fields';

/** The eight rules of Feature005 §6, in the spec's order. */
export const GATE_RULES = [
  'required_evidence',
  'source_tier',
  'pii_check',
  'election_silence',
  'no_personal_data',
  'copy_approved',
  'banned_words',
  'edition_live',
] as const;
export type GateRuleKey = (typeof GATE_RULES)[number];

export interface GateEvidence {
  fieldName: string;
  value: unknown;
  quote: string;
  verified: boolean;
}

export interface GateCopy {
  status: string;
  fits: boolean;
  title: string | null;
  summary: string | null;
  whyItMatters: string | null;
  whatToDo: string | null;
}

export interface GateInput {
  record: {
    contentType: string;
    tags: string[];
    version: number;
    hasPersonalDataRisk: boolean;
    piiCheckedAt: Date | null;
    piiCheckedVersion: number | null;
    titleHi: string;
    summaryHi: string | null;
    whatToDoHi: string | null;
  };
  evidence: GateEvidence[];
  sourceTiers: string[];
  copy: GateCopy | null;
  edition: { status: string; bannedWords: string[] };
  electionSilence: boolean;
  requiredFields: RequiredFields;
}

export interface GateOptions {
  /**
   * Approving a copy is what makes rule 6 true, and a planned edition may have copies approved ahead
   * of its launch: rule 6 then asks for a fitting copy whose facts are supported, and rule 8 is not
   * asked. Publishing never sets this.
   */
  copyApproval?: boolean;
}

export interface GateRuleResult {
  rule: number;
  key: GateRuleKey;
  passed: boolean;
  /** Field names, counts and reason codes only: never a value, which can quote a private person. */
  details: Record<string, unknown>;
}

export interface GateResult {
  passed: boolean;
  rules: GateRuleResult[];
}

const COPY_TEXTS = ['title', 'summary', 'whyItMatters', 'whatToDo'] as const;

export const copyTexts = (copy: GateCopy): string[] =>
  COPY_TEXTS.flatMap((name) => (copy[name] ? [copy[name] as string] : []));

const plainNumber = (n: string): string =>
  n
    .replace(/^0+(?=\d)/, '')
    .replace(/(\.\d*?)0+$/, '$1')
    .replace(/\.$/, '');

/** The figures a text states, Devanagari digits read as ASCII and thousands separators removed. */
export function figuresIn(text: string): string[] {
  const plain = normalizeDigits(text).replace(/(?<=\d),(?=\d)/g, '');
  return (plain.match(/\d+(?:\.\d+)?/g) ?? []).map(plainNumber);
}

/** Figures in the copy that no evidence row states. A fact the record does not hold is a new fact. */
export function unsupportedFigures(copy: GateCopy, evidence: GateEvidence[]): string[] {
  const known = new Set(
    evidence.flatMap((row) => [
      ...figuresIn(row.quote),
      ...figuresIn(typeof row.value === 'string' ? row.value : JSON.stringify(row.value)),
    ]),
  );
  return [...new Set(copyTexts(copy).flatMap(figuresIn))].filter((figure) => !known.has(figure));
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A Latin word matches as a whole word; a Devanagari word matches anywhere, so an ending cannot hide it. */
export function bannedWordsIn(texts: string[], bannedWords: string[]): string[] {
  return bannedWords.filter((word) => {
    const latin = /^\p{ASCII}+$/u.test(word);
    const pattern = latin
      ? new RegExp(`(?<![\\p{L}\\p{N}])${escape(word)}(?![\\p{L}\\p{N}])`, 'iu')
      : new RegExp(escape(word), 'iu');
    return texts.some((text) => pattern.test(text));
  });
}

const rule = (
  index: number,
  key: GateRuleKey,
  passed: boolean,
  details: Record<string, unknown> = {},
): GateRuleResult => ({ rule: index + 1, key, passed, details });

/** Pure: every rule from the data it is given, so each is tested without a database. */
export function evaluateGate(input: GateInput, options: GateOptions = {}): GateResult {
  const { record, evidence, copy, edition } = input;
  const verified = new Map(
    evidence.filter((row) => row.verified).map((row) => [row.fieldName, row]),
  );
  const missing = requiredFor(input.requiredFields, record.contentType).flatMap((entry) => {
    const names = Array.isArray(entry) ? entry : [entry];
    return names.some((name) => verified.has(name)) ? [] : [names.join('|')];
  });

  const certified = record.piiCheckedAt !== null && record.piiCheckedVersion === record.version;
  const publicTexts = [
    record.titleHi,
    record.summaryHi,
    record.whatToDoHi,
    ...evidence.map((row) => row.quote),
    ...(copy ? copyTexts(copy) : []),
  ].filter((text): text is string => Boolean(text));
  const personal =
    publicTexts.some((text) => hasPersonalData(text)) ||
    evidence.some((row) => jsonHasPersonalData(row.value));

  const unsupported = copy
    ? unsupportedFigures(
        copy,
        evidence.filter((row) => row.verified),
      )
    : [];
  const copyReady =
    copy !== null &&
    copy.fits &&
    (options.copyApproval
      ? copy.status === 'draft' || copy.status === 'approved'
      : copy.status === 'approved' || copy.status === 'published') &&
    unsupported.length === 0;
  const banned = copy ? bannedWordsIn(copyTexts(copy), edition.bannedWords) : [];

  const rules = [
    rule(0, 'required_evidence', missing.length === 0, { missing }),
    rule(
      1,
      'source_tier',
      input.sourceTiers.some((tier) => tier === 'A' || tier === 'B'),
      {
        tiers: [...new Set(input.sourceTiers)].sort(),
      },
    ),
    rule(2, 'pii_check', certified && !record.hasPersonalDataRisk, {
      reason: !certified
        ? 'check_not_completed'
        : record.hasPersonalDataRisk
          ? 'personal_data_found'
          : null,
    }),
    rule(3, 'election_silence', !(input.electionSilence && record.tags.includes('election'))),
    rule(4, 'no_personal_data', !personal),
    rule(5, 'copy_approved', copyReady, {
      reason:
        copy === null
          ? 'no_copy'
          : !copy.fits
            ? 'does_not_fit_edition'
            : unsupported.length > 0
              ? 'unsupported_figures'
              : copyReady
                ? null
                : `status_${copy.status}`,
      unsupportedFigures: unsupported,
    }),
    rule(6, 'banned_words', banned.length === 0, { words: banned }),
    rule(7, 'edition_live', options.copyApproval ? true : edition.status === 'live', {
      status: edition.status,
    }),
  ];
  return { passed: rules.every((entry) => entry.passed), rules };
}
