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
    sources: [{ document, source: { cityId: options.cityId ?? null } }],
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
