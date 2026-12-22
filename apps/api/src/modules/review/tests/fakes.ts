import type { CopyPatch, CopyWrite } from '../repositories/edition-review.repository';
import type {
  FieldEdit,
  LockRequest,
  QueueFilter,
  ReviewRecord,
  WriteResult,
} from '../repositories/review.repository';

export const DOC_ID = '66666666-6666-4666-8666-666666666666';

const document = {
  id: DOC_ID,
  titleRaw: 'विज्ञप्ति',
  pageImageKeys: [`pages/${DOC_ID}/001.png`, `pages/${DOC_ID}/002.png`],
  source: { name: 'Notice board' },
};

export function reviewRecord(options: {
  id: string;
  cityId?: string;
  scope?: string;
}): ReviewRecord {
  return {
    id: options.id,
    contentType: 'benefit',
    scope: options.scope ?? 'city',
    lifecycle: 'draft',
    tags: [] as string[],
    version: 1,
    piiCheckedAt: new Date(),
    piiCheckedVersion: 1,
    hasPersonalDataRisk: false,
    titleHi: 'शीर्षक',
    summaryHi: null,
    whatToDoHi: null,
    lockedBy: null,
    lockedUntil: null,
    updatedAt: new Date('2026-12-22T00:00:00.000Z'),
    cities: options.cityId ? [{ cityId: options.cityId }] : [],
    sources: [{ document, tier: 'A', source: { cityId: options.cityId ?? null } }],
    evidence: [
      {
        fieldName: 'lastDate',
        value: '2027-01-15',
        documentId: DOC_ID,
        document,
        pageNumber: 1,
        quote: 'अंतिम तिथि',
        bbox: null,
        extractedBy: 'model',
        verified: false,
      },
    ],
  } as unknown as ReviewRecord;
}

/** The repository in memory, with the same lock rule as its conditional UPDATE. */
export class FakeReview {
  records: ReviewRecord[] = [];
  names = new Map<string, string>();
  lastFilter: QueueFilter | null = null;

  async queue(filter: QueueFilter) {
    this.lastFilter = filter;
    return { items: [], total: 0 };
  }

  async find(id: string) {
    return this.records.find((row) => row.id === id) ?? null;
  }

  async userNames(ids: string[]) {
    return new Map(ids.map((id) => [id, this.names.get(id) ?? '']));
  }

  async lock({ recordId, userId, now, until, seen }: LockRequest) {
    const record = await this.find(recordId);
    if (!record || !['draft', 'in_review'].includes(record.lifecycle)) return false;
    if (record.lockedBy && record.lockedBy !== userId && record.lockedUntil! > now) return false;
    if (seen && seen.getTime() !== record.updatedAt.getTime()) return false;
    const updatedAt = new Date(record.updatedAt.getTime() + 1);
    Object.assign(record, {
      lifecycle: 'in_review',
      lockedBy: userId,
      lockedUntil: until,
      updatedAt,
    });
    return true;
  }

  async edit(request: LockRequest, edit: FieldEdit): Promise<WriteResult> {
    if (!(await this.lock(request))) return 'refused';
    const record = (await this.find(request.recordId))!;
    const { column, ...evidence } = edit;
    const row = { ...evidence, bbox: null, extractedBy: 'editor', verified: false, document };
    const at = record.evidence.findIndex((entry) => entry.fieldName === edit.fieldName);
    if (at < 0) record.evidence.push(row as never);
    else record.evidence[at] = row as never;
    if (column) Object.assign(record, { [column]: edit.value });
    Object.assign(record, {
      version: record.version + 1,
      piiCheckedAt: null,
      piiCheckedVersion: null,
    });
    return 'ok';
  }

  async verify(request: LockRequest, fieldName: string, verified: boolean): Promise<WriteResult> {
    if (!(await this.lock(request))) return 'refused';
    const record = (await this.find(request.recordId))!;
    const row = record.evidence.find((entry) => entry.fieldName === fieldName);
    if (!row) return 'no_evidence';
    row.verified = verified;
    return 'ok';
  }
}

export const EDITION_JB = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const EDITION_GSX = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

export interface FakeCopy {
  recordId: string;
  editionId: string;
  fits: boolean;
  fitReason: string | null;
  title: string | null;
  summary: string | null;
  whyItMatters: string | null;
  whatToDo: string | null;
  language: string;
  status: string;
  version: number;
}

/** The edition repository in memory, on the same records and the same lock rule as `FakeReview`. */
export class FakeEditionReview {
  editionRows = [
    {
      id: EDITION_JB,
      slug: 'jaankar-bano',
      name: 'जानकार बनो',
      status: 'live',
      defaultLanguage: 'hi',
      bannedWords: [] as string[],
    },
    {
      id: EDITION_GSX,
      slug: 'growthsignalx',
      name: 'GrowthSignal X',
      status: 'planned',
      defaultLanguage: 'en',
      bannedWords: ['guaranteed', 'मुनाफा'],
    },
  ];
  rows: FakeCopy[] = [];

  constructor(private readonly review: FakeReview) {}

  async gateRecord(id: string) {
    const record = await this.review.find(id);
    return record
      ? {
          ...record,
          sources: record.sources.map((row) => ({ tier: (row as { tier: string }).tier })),
        }
      : null;
  }

  async listEditions() {
    return this.editionRows;
  }

  async copies(recordId: string) {
    return this.rows.filter((row) => row.recordId === recordId);
  }

  async saveCopy(
    request: LockRequest,
    editionId: string,
    language: string,
    patch: CopyPatch,
  ): Promise<CopyWrite> {
    if (!(await this.review.lock(request))) return 'refused';
    const found = this.rows.find(
      (row) => row.recordId === request.recordId && row.editionId === editionId,
    );
    if (found?.status === 'published') return 'published';
    const set = Object.fromEntries(
      Object.entries(patch).filter(([, value]) => value !== undefined),
    );
    if (found) Object.assign(found, set, { status: 'draft', version: found.version + 1 });
    else {
      this.rows.push({
        recordId: request.recordId,
        editionId,
        fits: true,
        fitReason: null,
        title: null,
        summary: null,
        whyItMatters: null,
        whatToDo: null,
        language,
        status: 'draft',
        version: 1,
        ...set,
      });
    }
    return 'ok';
  }

  async setCopyStatus(
    request: LockRequest,
    editionId: string,
    seen: { recordVersion: number; copyVersion: number },
    from: string,
    to: string,
  ): Promise<CopyWrite> {
    if (!(await this.review.lock(request))) return 'refused';
    const record = await this.review.find(request.recordId);
    const copy = this.rows.find(
      (row) => row.recordId === request.recordId && row.editionId === editionId,
    );
    if (record?.version !== seen.recordVersion) return 'stale';
    if (!copy || copy.status !== from || copy.version !== seen.copyVersion) return 'stale';
    copy.status = to;
    return 'ok';
  }

  async clearPersonalDataRisk(request: LockRequest, version: number): Promise<CopyWrite> {
    if (!(await this.review.lock(request))) return 'refused';
    const record = (await this.review.find(request.recordId))!;
    if (
      record.version !== version ||
      record.piiCheckedVersion !== version ||
      !record.piiCheckedAt ||
      !record.hasPersonalDataRisk
    ) {
      return 'stale';
    }
    record.hasPersonalDataRisk = false;
    return 'ok';
  }
}
