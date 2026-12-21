import { Injectable } from '@nestjs/common';
import type {
  Availability,
  Prisma,
  RecordScope,
  UrgencyLane,
} from '../../../core/database/generated/client';
import { PrismaService } from '../../../core/database/prisma.service';

/** A record with the evidence values the pipeline steps read. */
export interface PipelineRecord {
  id: string;
  contentType: string;
  scope: RecordScope;
  issuingBody: string | null;
  titleHi: string;
  summaryHi: string | null;
  visualPotential: boolean;
  lifecycle: string;
  availability: Availability;
  /** Optimistic-lock counter; every change to the record moves it (a merge, a personal-data write). */
  version: number;
  /** Set only by a COMPLETE personal-data check, at the `version` it read (Feature004 §4 step 4). */
  piiCheckedAt: Date | null;
  piiCheckedVersion: number | null;
  hasPersonalDataRisk: boolean;
  evidence: { fieldName: string; value: Prisma.JsonValue }[];
  sources: { source: { cityId: string | null } }[];
}

const PIPELINE_SELECT = {
  id: true,
  contentType: true,
  scope: true,
  issuingBody: true,
  titleHi: true,
  summaryHi: true,
  visualPotential: true,
  lifecycle: true,
  availability: true,
  version: true,
  piiCheckedAt: true,
  piiCheckedVersion: true,
  hasPersonalDataRisk: true,
  evidence: { select: { fieldName: true, value: true } },
  sources: { select: { source: { select: { cityId: true } } } },
} satisfies Prisma.RecordSelect;

/** Most candidates one dedupe check compares; a body rarely has more live notices than this. */
const CANDIDATE_LIMIT = 300;

/** A record may advance only on a complete personal-data check made at its CURRENT version. */
export function isPiiCertified(record: {
  version: number;
  piiCheckedAt: Date | null;
  piiCheckedVersion: number | null;
}): boolean {
  return record.piiCheckedAt !== null && record.piiCheckedVersion === record.version;
}

export interface Score {
  attentionScore: number;
  urgencyLane: UrgencyLane;
  availability: Availability;
}

/** Reads and writes the dedupe, score and availability steps need (Feature004 §4 steps 5–7). */
@Injectable()
export class RecordPipelineRepository {
  constructor(private readonly prisma: PrismaService) {}

  find(id: string): Promise<PipelineRecord | null> {
    return this.prisma.record.findFirst({
      where: { id, deletedAt: null },
      select: PIPELINE_SELECT,
    });
  }

  /** Live records of the same body, or with the same official link written the same way. */
  findCandidates(
    excludeId: string,
    issuingBody: string | null,
    officialLink: string | null,
  ): Promise<PipelineRecord[]> {
    const or: Prisma.RecordWhereInput[] = [];
    if (issuingBody) or.push({ issuingBody: { equals: issuingBody, mode: 'insensitive' } });
    if (officialLink) {
      or.push({
        evidence: { some: { fieldName: 'officialLink', value: { equals: officialLink } } },
      });
    }
    if (or.length === 0) return Promise.resolve([]);
    return this.prisma.record.findMany({
      where: { id: { not: excludeId }, deletedAt: null, lifecycle: { not: 'rejected' }, OR: or },
      select: PIPELINE_SELECT,
      // Newest first: when a body has more live records than the cap, the recent ones are the
      // likeliest twins of a new notice.
      orderBy: { createdAt: 'desc' },
      take: CANDIDATE_LIMIT,
    });
  }

  /**
   * Folds `duplicateId` into `targetId` in one transaction: its sources become supporting sources
   * of the target, its intake items point at the target, and the duplicate is soft-deleted. When
   * `updateEvidence` is set (a corrigendum or extension) the target takes the duplicate's evidence
   * for every field the duplicate carries, unverified, so an editor checks the change.
   */
  async mergeDuplicate(
    targetId: string,
    duplicateId: string,
    updateEvidence: boolean,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const sources = await tx.recordSource.findMany({ where: { recordId: duplicateId } });
      if (sources.length > 0) {
        await tx.recordSource.createMany({
          data: sources.map((source) => ({
            recordId: targetId,
            sourceId: source.sourceId,
            documentId: source.documentId,
            tier: source.tier,
            role: 'supporting' as const,
          })),
          skipDuplicates: true,
        });
      }
      if (updateEvidence) {
        const incoming = await tx.recordFieldEvidence.findMany({
          where: { recordId: duplicateId },
        });
        for (const row of incoming) {
          const fields = {
            value: row.value as Prisma.InputJsonValue,
            documentId: row.documentId,
            pageNumber: row.pageNumber,
            quote: row.quote,
            extractedBy: row.extractedBy,
            verified: false,
            verifiedBy: null,
            verifiedAt: null,
          };
          await tx.recordFieldEvidence.upsert({
            where: { recordId_fieldName: { recordId: targetId, fieldName: row.fieldName } },
            create: { recordId: targetId, fieldName: row.fieldName, ...fields },
            update: fields,
          });
        }
      }
      await tx.intakeItem.updateMany({
        where: { recordId: duplicateId },
        data: { recordId: targetId },
      });
      // The target now holds more evidence and more source documents than its personal-data check
      // read: move its version (the old certificate goes stale), clear the certificate, and carry the
      // duplicate's risk across (risk only ever goes up). The caller queues a check of the whole target.
      const duplicate = await tx.record.findUnique({
        where: { id: duplicateId },
        select: { hasPersonalDataRisk: true },
      });
      await tx.record.update({
        where: { id: targetId },
        data: {
          version: { increment: 1 },
          piiCheckedAt: null,
          piiCheckedVersion: null,
          ...(duplicate?.hasPersonalDataRisk ? { hasPersonalDataRisk: true } : {}),
        },
      });
      await tx.record.update({ where: { id: duplicateId }, data: { deletedAt: new Date() } });
    });
  }

  async saveScore(id: string, score: Score): Promise<void> {
    await this.prisma.record.update({ where: { id }, data: score });
  }

  /** Ids of records whose availability can still change with the date. */
  async findDatedIds(): Promise<string[]> {
    const rows = await this.prisma.record.findMany({
      where: {
        deletedAt: null,
        lifecycle: { notIn: ['rejected', 'unpublished'] },
        availability: { not: 'closed' },
      },
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }
}
