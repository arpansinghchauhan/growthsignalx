/** The content types a triaged document can become (Feature004 §3). */
export const CONTENT_TYPES = [
  'benefit',
  'opportunity',
  'deadline',
  'price_change',
  'alert',
  'land',
  'project_progress',
  'court_order',
  'civic_notice',
] as const;
export type ContentTypeName = (typeof CONTENT_TYPES)[number];

export const TRIAGE_LABELS = [...CONTENT_TYPES, 'internal_admin', 'irrelevant'] as const;
export type TriageLabel = (typeof TRIAGE_LABELS)[number];

export const LOCAL_RELEVANCES = ['city', 'city_area', 'up_state', 'national', 'none'] as const;

export function isContentType(label: string): label is ContentTypeName {
  return (CONTENT_TYPES as readonly string[]).includes(label);
}

export type FieldKind = 'text' | 'date' | 'amount' | 'url' | 'list' | 'json';

export interface FieldDefinition {
  kind: FieldKind;
  /** One line for the prompt. */
  hint: string;
}

const F = {
  officialLink: {
    kind: 'url',
    hint: 'the official page for this notice or scheme (a full https URL)',
  },
  benefitWhat: { kind: 'text', hint: "what the resident receives, in the document's words" },
  benefitAmount: { kind: 'amount', hint: 'amount in rupees, as a plain number' },
  eligibility: {
    kind: 'json',
    hint: 'object with any of ageMin, ageMax, incomeMax, categories[], gender, occupations[], residence, otherText: only what is written',
  },
  documentsRequired: { kind: 'list', hint: 'list of documents to bring or upload' },
  applyOnlineUrl: { kind: 'url', hint: 'where to apply online (a full https URL)' },
  applyOfflineWhere: { kind: 'text', hint: 'the office or counter to apply at' },
  fee: { kind: 'text', hint: 'application fee, as written' },
  opensOn: { kind: 'date', hint: 'date applications open, YYYY-MM-DD' },
  lastDate: { kind: 'date', hint: 'last date to apply or act, YYYY-MM-DD' },
  eventDate: { kind: 'date', hint: 'date of the event, exam or hearing, YYYY-MM-DD' },
  newValue: { kind: 'text', hint: 'the new rate, fee or price, as written' },
  effectiveDate: { kind: 'date', hint: 'date the change takes effect, YYYY-MM-DD' },
  timeWindow: { kind: 'text', hint: 'when the disruption happens, as written' },
  areas: { kind: 'list', hint: 'the wards, zones or localities affected, as written' },
} satisfies Record<string, FieldDefinition>;

const pick = <K extends keyof typeof F>(...names: K[]): Record<string, FieldDefinition> =>
  Object.fromEntries(names.map((name) => [name, F[name]]));

/** The fields each content type may carry; anything else the model returns is dropped. */
export const FIELDS_BY_TYPE: Record<ContentTypeName, Record<string, FieldDefinition>> = {
  benefit: pick(
    'benefitWhat',
    'benefitAmount',
    'eligibility',
    'documentsRequired',
    'applyOnlineUrl',
    'applyOfflineWhere',
    'fee',
    'opensOn',
    'lastDate',
    'officialLink',
  ),
  opportunity: pick(
    'benefitWhat',
    'eligibility',
    'documentsRequired',
    'applyOnlineUrl',
    'applyOfflineWhere',
    'fee',
    'opensOn',
    'lastDate',
    'eventDate',
    'officialLink',
  ),
  deadline: pick('lastDate', 'applyOnlineUrl', 'applyOfflineWhere', 'officialLink'),
  price_change: pick('newValue', 'effectiveDate', 'officialLink'),
  alert: pick('timeWindow', 'areas', 'officialLink'),
  land: pick('lastDate', 'eventDate', 'fee', 'applyOnlineUrl', 'applyOfflineWhere', 'officialLink'),
  project_progress: pick('eventDate', 'officialLink'),
  court_order: pick('eventDate', 'officialLink'),
  civic_notice: pick('eventDate', 'officialLink'),
};

export type PillarName = 'money_benefit' | 'opportunity' | 'civic';

/** Decision (GSX-24): the spec names the pillars but not their mapping. */
export const PILLAR_BY_TYPE: Record<ContentTypeName, PillarName> = {
  benefit: 'money_benefit',
  price_change: 'money_benefit',
  opportunity: 'opportunity',
  deadline: 'opportunity',
  alert: 'civic',
  land: 'civic',
  project_progress: 'civic',
  court_order: 'civic',
  civic_notice: 'civic',
};
