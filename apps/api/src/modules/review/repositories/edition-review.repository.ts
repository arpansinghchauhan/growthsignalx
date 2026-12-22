import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { claim, type LockRequest } from './review.repository';

export interface CopyPatch {
  fits?: boolean;
  fitReason?: string | null;
  title?: string | null;
  summary?: string | null;
  whyItMatters?: string | null;
  whatToDo?: string | null;
}

export type CopyWrite = 'ok' | 'refused' | 'published' | 'stale';

/** Reads for the publish gate and the edition copies tab, and the writes of the copies (Feature005 §5). */
@Injectable()
export class EditionReviewRepository {
  constructor(private readonly prisma: PrismaService) {}

  gateRecord(id: string) {
    return this.prisma.record.findFirst({
      where: { id, deletedAt: null },
      select: {
        contentType: true,
        tags: true,
        version: true,
        hasPersonalDataRisk: true,
        piiCheckedAt: true,
        piiCheckedVersion: true,
        titleHi: true,
        summaryHi: true,
        whatToDoHi: true,
        evidence: { select: { fieldName: true, value: true, quote: true, verified: true } },
        sources: { select: { tier: true } },
      },
    });
  }

  listEditions() {
    return this.prisma.edition.findMany({ orderBy: { slug: 'asc' } });
  }

  copies(recordId: string) {
    return this.prisma.recordEditionCopy.findMany({ where: { recordId, deletedAt: null } });
  }

  /**
   * Saves an editor's change to one copy. The copy goes back to `draft` (a changed text needs its
   * own approval) and its version moves. A published copy is not edited here: that is a correction.
   */
  saveCopy(
    request: LockRequest,
    editionId: string,
    language: string,
    patch: CopyPatch,
  ): Promise<CopyWrite> {
    const data = { ...patch, updatedBy: request.userId };
    return this.prisma.$transaction(async (tx) => {
      if (!(await claim(tx, request))) return 'refused';
      const where = { recordId_editionId: { recordId: request.recordId, editionId } };
      const existing = await tx.recordEditionCopy.findUnique({ where });
      if (existing?.status === 'published') return 'published';
      if (existing) {
        await tx.recordEditionCopy.update({
          where,
          data: { ...data, status: 'draft', deletedAt: null, version: { increment: 1 } },
        });
      } else {
        await tx.recordEditionCopy.create({
          data: {
            recordId: request.recordId,
            editionId,
            language,
            fits: patch.fits ?? true,
            ...data,
            createdBy: request.userId,
          },
        });
      }
      return 'ok';
    });
  }

  /**
   * Moves a copy between `draft` and `approved`. It only applies if the copy and the record are
   * still at the versions the gate was checked against, so an edit cannot slip in after the check.
   */
  setCopyStatus(
    request: LockRequest,
    editionId: string,
    seen: { recordVersion: number; copyVersion: number },
    from: 'draft' | 'approved',
    to: 'draft' | 'approved',
  ): Promise<CopyWrite> {
    return this.prisma.$transaction(async (tx) => {
      if (!(await claim(tx, request))) return 'refused';
      const record = await tx.record.count({
        where: { id: request.recordId, version: seen.recordVersion },
      });
      if (record !== 1) return 'stale';
      const { count } = await tx.recordEditionCopy.updateMany({
        where: {
          recordId: request.recordId,
          editionId,
          deletedAt: null,
          status: from,
          version: seen.copyVersion,
        },
        data: { status: to, updatedBy: request.userId },
      });
      return count === 1 ? 'ok' : 'stale';
    });
  }

  /**
   * Clears the personal-data flag of a check that finished and found something. Applies only at the
   * version that was certified, so a later edit (which voids the check) cannot be cleared by it.
   */
  clearPersonalDataRisk(request: LockRequest, version: number): Promise<CopyWrite> {
    return this.prisma.$transaction(async (tx) => {
      if (!(await claim(tx, request))) return 'refused';
      const { count } = await tx.record.updateMany({
        where: {
          id: request.recordId,
          version,
          piiCheckedVersion: version,
          piiCheckedAt: { not: null },
          hasPersonalDataRisk: true,
        },
        data: { hasPersonalDataRisk: false, updatedBy: request.userId },
      });
      return count === 1 ? 'ok' : 'stale';
    });
  }
}
