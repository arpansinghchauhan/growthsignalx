import { Inject, Injectable } from '@nestjs/common';
import { CITY_ACCESS, type CityAccess } from '../../../core/auth/city-scope';
import type { AuthUser } from '../../../core/auth/auth-user';
import type { Prisma } from '../../../core/database/generated/client';
import { AppException } from '../../../core/exceptions/app.exception';
import { StorageService } from '../../../core/storage/storage.service';
import { AuditService } from '../../audit/services/audit.service';
import {
  FIELDS_BY_TYPE,
  type ContentTypeName,
  type FieldKind,
} from '../../processing/ai/content-types';
import { validValue } from '../../processing/ai/schemas';
import { hasPersonalData, jsonHasPersonalData } from '../../processing/pii/personal-data';
import {
  EditFieldDto,
  LockDto,
  QueuePageDto,
  QueueQueryDto,
  ReviewDocumentDto,
  ReviewRecordDto,
  VerifyFieldDto,
} from '../dto/review.dto';
import {
  REVIEWABLE,
  ReviewRepository,
  type LockRequest,
  type ReviewRecord,
  type WriteResult,
} from '../repositories/review.repository';

export const LOCK_MINUTES = 30;
const PAGE_URL_SECONDS = 30 * 60;
const TEXT_COLUMNS = ['titleHi', 'summaryHi', 'whatToDoHi'] as const;
type TextColumn = (typeof TEXT_COLUMNS)[number];

const isTextColumn = (name: string): name is TextColumn =>
  (TEXT_COLUMNS as readonly string[]).includes(name);

/** The fields an editor can see and correct for a content type, in screen order. */
export function reviewFields(contentType: string): { name: string; kind: FieldKind }[] {
  const typed = FIELDS_BY_TYPE[contentType as ContentTypeName] ?? {};
  return [
    ...TEXT_COLUMNS.map((name) => ({ name, kind: 'text' as const })),
    ...Object.entries(typed).map(([name, definition]) => ({ name, kind: definition.kind })),
  ];
}

/** The audit log is append-only, so a value that looks personal is never written to it. */
const forAudit = (value: unknown) => (jsonHasPersonalData(value) ? '[redacted]' : value);

/** The review queue and the two-pane screen (Feature005 §5). */
@Injectable()
export class ReviewService {
  constructor(
    private readonly records: ReviewRepository,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    @Inject(CITY_ACCESS) private readonly cities: CityAccess,
  ) {}

  async queue(user: AuthUser, query: QueueQueryDto): Promise<QueuePageDto> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const now = new Date();
    const { items, total } = await this.records.queue({
      visibleCityIds: await this.cities.visibleCityIds(user),
      cityId: query.cityId,
      contentType: query.contentType,
      sourceId: query.sourceId,
      area: query.area,
      hasPersonalDataRisk: query.hasPersonalDataRisk,
      lockedBy: query.mine ? user.id : undefined,
      now,
      skip: (page - 1) * limit,
      take: limit,
    });
    const names = await this.records.userNames(
      items.flatMap((row) => (row.lockedBy ? [row.lockedBy] : [])),
    );
    return {
      items: items.map((row) => ({
        id: row.id,
        contentType: row.contentType,
        titleHi: row.titleHi,
        scope: row.scope,
        lifecycle: row.lifecycle,
        urgencyLane: row.urgencyLane,
        attentionScore: row.attentionScore,
        hasPersonalDataRisk: row.hasPersonalDataRisk,
        sourceName: row.sources[0]?.source.name ?? null,
        createdAt: row.createdAt.toISOString(),
        lock: lockOf(row, names, user, now),
      })),
      total,
      page,
      limit,
    };
  }

  async open(user: AuthUser, id: string): Promise<ReviewRecordDto> {
    await this.allowed(user, id);
    const request = this.lockRequest(user, id);
    if (!(await this.records.lock(request))) await this.refuse(request);
    this.audit.capture({ entityType: 'Record', entityId: id });
    return this.view(user, id);
  }

  async editField(
    user: AuthUser,
    id: string,
    fieldName: string,
    dto: EditFieldDto,
  ): Promise<ReviewRecordDto> {
    const record = await this.allowed(user, id);
    const field = reviewFields(record.contentType).find((entry) => entry.name === fieldName);
    if (!field) throw new AppException('NOT_FOUND', 'Field not found', 404, { field: fieldName });
    const quote = dto.quote?.trim();
    if (!dto.documentId || !dto.pageNumber || !quote) {
      throw new AppException('EVIDENCE_REQUIRED', 'Choose a document, page and quote', 400);
    }
    const document = documentsOf(record).get(dto.documentId);
    if (!document || dto.pageNumber > document.pageImageKeys.length) {
      throw new AppException('EVIDENCE_REQUIRED', 'That page is not part of this record', 400);
    }
    const value = typeof dto.value === 'string' ? dto.value.trim() : dto.value;
    if (!validValue(field.kind, value)) {
      throw new AppException('VALIDATION_FAILED', 'Validation failed', 400, {
        errors: [`value is not a valid ${field.kind}`],
      });
    }
    if (jsonHasPersonalData(value) || hasPersonalData(quote)) {
      throw new AppException(
        'PERSONAL_DATA_NOT_ALLOWED',
        'Phone numbers, Aadhaar numbers and private addresses cannot be saved',
        400,
      );
    }
    const before = valueOf(record, fieldName);
    const replaced = record.evidence.find((row) => row.fieldName === fieldName);
    const request = this.lockRequest(user, id, dto.revision);
    const result = await this.records.edit(request, {
      fieldName,
      value: value as Prisma.InputJsonValue,
      documentId: dto.documentId,
      pageNumber: dto.pageNumber,
      quote,
      column: isTextColumn(fieldName) ? fieldName : undefined,
    });
    await this.check(request, result);
    this.audit.capture({
      entityType: 'Record',
      entityId: id,
      before: {
        field: fieldName,
        value: forAudit(before),
        ...(replaced && {
          documentId: replaced.documentId,
          pageNumber: replaced.pageNumber,
          quote: forAudit(replaced.quote),
          extractedBy: replaced.extractedBy,
          verified: replaced.verified,
        }),
      },
      after: {
        field: fieldName,
        value: forAudit(value),
        documentId: dto.documentId,
        pageNumber: dto.pageNumber,
      },
    });
    return this.view(user, id);
  }

  async verifyField(
    user: AuthUser,
    id: string,
    fieldName: string,
    { verified, revision }: VerifyFieldDto,
  ): Promise<ReviewRecordDto> {
    await this.allowed(user, id);
    const request = this.lockRequest(user, id, revision);
    await this.check(request, await this.records.verify(request, fieldName, verified));
    this.audit.capture({
      entityType: 'Record',
      entityId: id,
      after: { field: fieldName, verified },
    });
    return this.view(user, id);
  }

  /** Loads the record and applies the city rule (state and national records are open to all). */
  private async allowed(user: AuthUser, id: string): Promise<ReviewRecord> {
    const record = await this.load(id);
    if (record.scope === 'up_state' || record.scope === 'national') return record;
    const visible = await this.cities.visibleCityIds(user);
    if (visible === null) return record;
    const own = record.cities.length
      ? record.cities.map((row) => row.cityId)
      : record.sources.flatMap((row) => (row.source.cityId ? [row.source.cityId] : []));
    if (!own.some((cityId) => visible.includes(cityId))) {
      throw new AppException('CITY_FORBIDDEN', 'This record belongs to another city', 403);
    }
    return record;
  }

  private async load(id: string): Promise<ReviewRecord> {
    const record = await this.records.find(id);
    if (!record) throw new AppException('NOT_FOUND', 'Record not found', 404, { id });
    return record;
  }

  private lockRequest(user: AuthUser, recordId: string, revision?: string): LockRequest {
    const now = new Date();
    return {
      recordId,
      userId: user.id,
      now,
      until: new Date(now.getTime() + LOCK_MINUTES * 60_000),
      seen: revision ? new Date(revision) : undefined,
    };
  }

  private async check(request: LockRequest, result: WriteResult): Promise<void> {
    if (result === 'refused') await this.refuse(request);
    if (result === 'no_evidence') {
      throw new AppException('EVIDENCE_REQUIRED', 'This field has no evidence to verify', 400);
    }
  }

  /** Says why the lock could not be taken. */
  private async refuse({ recordId, userId, now }: LockRequest): Promise<never> {
    const record = await this.load(recordId);
    if (!(REVIEWABLE as readonly string[]).includes(record.lifecycle)) {
      throw new AppException('RECORD_INVALID_TRANSITION', 'This record is not in review', 409, {
        lifecycle: record.lifecycle,
      });
    }
    const held = record.lockedBy && record.lockedUntil && record.lockedUntil > now;
    if (!held || record.lockedBy === userId) {
      throw new AppException('RECORD_CHANGED', 'The record changed since it was loaded', 409);
    }
    const names = await this.records.userNames(record.lockedBy ? [record.lockedBy] : []);
    throw new AppException('RECORD_LOCKED', 'Another editor is working on this record', 409, {
      lockedBy: record.lockedBy ? (names.get(record.lockedBy) ?? null) : null,
      lockedUntil: record.lockedUntil?.toISOString() ?? null,
    });
  }

  private async view(user: AuthUser, id: string): Promise<ReviewRecordDto> {
    const record = await this.load(id);
    const names = await this.records.userNames(record.lockedBy ? [record.lockedBy] : []);
    const documents: ReviewDocumentDto[] = await Promise.all(
      [...documentsOf(record).values()].map(async (document) => ({
        id: document.id,
        title: document.titleRaw,
        sourceName: document.source.name,
        pages: await Promise.all(
          document.pageImageKeys.map(async (key, index) => ({
            pageNumber: index + 1,
            url: await this.storage.signedUrl(key, PAGE_URL_SECONDS),
          })),
        ),
      })),
    );
    return {
      id: record.id,
      contentType: record.contentType,
      scope: record.scope,
      lifecycle: record.lifecycle,
      version: record.version,
      revision: record.updatedAt.toISOString(),
      hasPersonalDataRisk: record.hasPersonalDataRisk,
      piiChecked: record.piiCheckedAt !== null && record.piiCheckedVersion === record.version,
      lock: lockOf(record, names, user, new Date()),
      fields: reviewFields(record.contentType).map((field) => {
        const row = record.evidence.find((entry) => entry.fieldName === field.name);
        return {
          ...field,
          value: valueOf(record, field.name),
          evidence: row
            ? {
                documentId: row.documentId,
                pageNumber: row.pageNumber,
                quote: row.quote,
                bbox: row.bbox,
                extractedBy: row.extractedBy,
                verified: row.verified,
              }
            : null,
        };
      }),
      documents,
    };
  }
}

function valueOf(record: ReviewRecord, fieldName: string): unknown {
  if (isTextColumn(fieldName)) return record[fieldName];
  return record.evidence.find((row) => row.fieldName === fieldName)?.value ?? null;
}

/** Every document the record rests on, through its sources and its evidence. */
function documentsOf(record: ReviewRecord) {
  const found = new Map<string, ReviewRecord['evidence'][number]['document']>();
  for (const row of record.sources) if (row.document) found.set(row.document.id, row.document);
  for (const row of record.evidence) found.set(row.document.id, row.document);
  return found;
}

function lockOf(
  record: { lockedBy: string | null; lockedUntil: Date | null },
  names: Map<string, string>,
  user: AuthUser,
  now: Date,
): LockDto | null {
  if (!record.lockedBy || !record.lockedUntil || record.lockedUntil <= now) return null;
  return {
    name: names.get(record.lockedBy) ?? '',
    until: record.lockedUntil.toISOString(),
    mine: record.lockedBy === user.id,
  };
}
