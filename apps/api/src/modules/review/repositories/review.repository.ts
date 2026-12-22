import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../core/database/generated/client';
import { PrismaService } from '../../../core/database/prisma.service';

export const REVIEWABLE = ['draft', 'in_review'] as const;
/** Records that belong to no single city: every editor sees them. */
const SHARED_SCOPES = ['up_state', 'national'] as const;

export interface QueueFilter {
  /** `null` = the user is not limited to cities (admin). */
  visibleCityIds: string[] | null;
  cityId?: string;
  contentType?: string;
  sourceId?: string;
  area?: string;
  hasPersonalDataRisk?: boolean;
  lockedBy?: string;
  now: Date;
  skip: number;
  take: number;
}

/**
 * A record's cities are its `RecordCity` rows; while it has none, the cities of its sources. A city
 * record with neither is visible to admins only.
 */
function inCities(cityIds: string[]): Prisma.RecordWhereInput {
  return {
    OR: [
      { scope: { in: [...SHARED_SCOPES] } },
      { cities: { some: { cityId: { in: cityIds }, deletedAt: null } } },
      {
        cities: { none: { deletedAt: null } },
        sources: { some: { source: { cityId: { in: cityIds } } } },
      },
    ],
  };
}

export function queueWhere(filter: QueueFilter): Prisma.RecordWhereInput {
  const and: Prisma.RecordWhereInput[] = [];
  if (filter.visibleCityIds) and.push(inCities(filter.visibleCityIds));
  if (filter.cityId) and.push(inCities([filter.cityId]));
  if (filter.contentType) and.push({ contentType: filter.contentType as never });
  if (filter.sourceId) and.push({ sources: { some: { sourceId: filter.sourceId } } });
  if (filter.area) and.push({ suggestedAreas: { has: filter.area } });
  if (filter.hasPersonalDataRisk !== undefined) {
    and.push({ hasPersonalDataRisk: filter.hasPersonalDataRisk });
  }
  if (filter.lockedBy) and.push({ lockedBy: filter.lockedBy, lockedUntil: { gt: filter.now } });
  return { deletedAt: null, lifecycle: { in: [...REVIEWABLE] }, AND: and };
}

const detail = {
  sources: {
    orderBy: { createdAt: 'asc' },
    include: { source: true, document: { include: { source: true } } },
  },
  cities: { where: { deletedAt: null } },
  evidence: { include: { document: { include: { source: true } } } },
} satisfies Prisma.RecordInclude;

export type ReviewRecord = Prisma.RecordGetPayload<{ include: typeof detail }>;

export interface LockRequest {
  recordId: string;
  userId: string;
  now: Date;
  until: Date;
  /** When set, the claim only succeeds if the record has not been written since. */
  seen?: Date;
}

export interface FieldEdit {
  fieldName: string;
  value: Prisma.InputJsonValue;
  documentId: string;
  pageNumber: number;
  quote: string;
  /** Set for a field that is also a column of the record. */
  column?: 'titleHi' | 'summaryHi' | 'whatToDoHi';
}

export type WriteResult = 'ok' | 'refused' | 'no_evidence';

/** Takes or refreshes the soft lock. One conditional UPDATE, so two editors cannot both win. */
export async function claim(tx: Prisma.TransactionClient, lock: LockRequest): Promise<boolean> {
  const { count } = await tx.record.updateMany({
    where: {
      id: lock.recordId,
      deletedAt: null,
      lifecycle: { in: [...REVIEWABLE] },
      ...(lock.seen ? { updatedAt: lock.seen } : {}),
      OR: [
        { lockedBy: null },
        { lockedBy: lock.userId },
        { lockedUntil: null },
        { lockedUntil: { lte: lock.now } },
      ],
    },
    data: {
      lifecycle: 'in_review',
      lockedBy: lock.userId,
      lockedUntil: lock.until,
      updatedBy: lock.userId,
    },
  });
  return count === 1;
}

@Injectable()
export class ReviewRepository {
  constructor(private readonly prisma: PrismaService) {}

  async queue(filter: QueueFilter) {
    const where = queueWhere(filter);
    const [items, total] = await Promise.all([
      this.prisma.record.findMany({
        where,
        // The enum is declared fast, normal, deep, which is the queue order.
        orderBy: [
          { urgencyLane: 'asc' },
          { attentionScore: 'desc' },
          { createdAt: 'asc' },
          { id: 'asc' },
        ],
        skip: filter.skip,
        take: filter.take,
        include: {
          sources: { orderBy: { createdAt: 'asc' }, take: 1, include: { source: true } },
        },
      }),
      this.prisma.record.count({ where }),
    ]);
    return { items, total };
  }

  find(id: string): Promise<ReviewRecord | null> {
    return this.prisma.record.findFirst({ where: { id, deletedAt: null }, include: detail });
  }

  async userNames(ids: string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const users = await this.prisma.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true },
    });
    return new Map(users.map((user) => [user.id, user.name]));
  }

  lock(request: LockRequest): Promise<boolean> {
    return this.prisma.$transaction((tx) => claim(tx, request));
  }

  /**
   * Replaces a field's evidence and, in the same transaction, moves the version and clears the
   * personal-data certificate (Feature005 §6 rule 3).
   */
  edit(request: LockRequest, edit: FieldEdit): Promise<WriteResult> {
    const { fieldName, column, ...evidence } = edit;
    const row = {
      ...evidence,
      extractedBy: 'editor' as const,
      verified: false,
      verifiedBy: null,
      verifiedAt: null,
      updatedBy: request.userId,
    };
    return this.prisma.$transaction(async (tx) => {
      if (!(await claim(tx, request))) return 'refused';
      await tx.recordFieldEvidence.upsert({
        where: { recordId_fieldName: { recordId: request.recordId, fieldName } },
        create: { recordId: request.recordId, fieldName, ...row, createdBy: request.userId },
        update: { ...row, bbox: Prisma.DbNull },
      });
      await tx.record.update({
        where: { id: request.recordId },
        data: {
          version: { increment: 1 },
          piiCheckedAt: null,
          piiCheckedVersion: null,
          ...(column ? { [column]: evidence.value as string } : {}),
        },
      });
      return 'ok';
    });
  }

  /** Verification is not a change of content, so the version and certificate stay. */
  verify(request: LockRequest, fieldName: string, verified: boolean): Promise<WriteResult> {
    return this.prisma.$transaction(async (tx) => {
      if (!(await claim(tx, request))) return 'refused';
      const { count } = await tx.recordFieldEvidence.updateMany({
        where: { recordId: request.recordId, fieldName },
        data: {
          verified,
          verifiedBy: verified ? request.userId : null,
          verifiedAt: verified ? request.now : null,
          updatedBy: request.userId,
        },
      });
      return count === 1 ? 'ok' : 'no_evidence';
    });
  }
}
