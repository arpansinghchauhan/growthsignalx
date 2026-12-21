import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../../core/database/generated/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { PipelineStaleError } from './record-pipeline.repository';

export interface EditionizeRecord {
  id: string;
  contentType: string;
  scope: string;
  issuingBody: string | null;
  suggestedAudiences: string[];
  lifecycle: string;
  version: number;
  piiCheckedAt: Date | null;
  piiCheckedVersion: number | null;
  evidence: { fieldName: string; value: Prisma.JsonValue; quote: string }[];
  editionCopies: ExistingCopy[];
}

export interface ExistingCopy {
  editionId: string;
  status: string;
  updatedBy: string | null;
}

export interface DraftCopy {
  editionId: string;
  fits: boolean;
  fitReason: string;
  title: string | null;
  summary: string | null;
  whyItMatters: string | null;
  whatToDo: string | null;
  language: string;
}

/** The pipeline may only replace its own untouched draft: never an approved, published or editor-changed copy. */
export function isReplaceable(copy: ExistingCopy): boolean {
  return copy.status === 'draft' && copy.updatedBy === null;
}

@Injectable()
export class EditionCopyRepository {
  constructor(private readonly prisma: PrismaService) {}

  findRecord(id: string): Promise<EditionizeRecord | null> {
    return this.prisma.record.findFirst({
      where: { id, deletedAt: null },
      select: {
        id: true,
        contentType: true,
        scope: true,
        issuingBody: true,
        suggestedAudiences: true,
        lifecycle: true,
        version: true,
        piiCheckedAt: true,
        piiCheckedVersion: true,
        evidence: {
          select: { fieldName: true, value: true, quote: true },
          orderBy: { fieldName: 'asc' },
        },
        // Soft-deleted rows still hold their (recordId, editionId) pair, so they are read too.
        editionCopies: { select: { editionId: true, status: true, updatedBy: true } },
      },
    });
  }

  /**
   * Writes one draft copy, only while the record is still certified at the version it was drafted
   * from (throws `PipelineStaleError` otherwise). The record row is locked, so a merge or a
   * personal-data write cannot slip in between the check and the write. Returns false when the
   * existing copy is no longer the pipeline's to replace.
   */
  async saveDraft(recordId: string, expectedVersion: number, draft: DraftCopy): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "Record"
        WHERE "id" = ${recordId}::uuid AND "deletedAt" IS NULL AND "version" = ${expectedVersion}
          AND "piiCheckedVersion" = ${expectedVersion} AND "piiCheckedAt" IS NOT NULL
        FOR UPDATE`;
      if (locked.length !== 1) throw new PipelineStaleError('edition copy');
      const where = { recordId_editionId: { recordId, editionId: draft.editionId } };
      const existing = await tx.recordEditionCopy.findUnique({ where });
      if (!existing) {
        await tx.recordEditionCopy.create({ data: { recordId, ...draft } });
        return true;
      }
      if (!isReplaceable(existing)) return false;
      // The guard is part of the write: an editor's save between the read and here wins.
      const written = await tx.recordEditionCopy.updateMany({
        where: { recordId, editionId: draft.editionId, status: 'draft', updatedBy: null },
        data: { ...draft, deletedAt: null, version: { increment: 1 } },
      });
      return written.count === 1;
    });
  }
}
