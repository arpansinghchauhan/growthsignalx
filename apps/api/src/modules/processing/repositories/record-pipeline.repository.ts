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
  publishedAt: Date | null;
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
  publishedAt: true,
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

/** The state a write was decided on; if the record has moved since, the write is refused and the job retries on fresh data. */
export class PipelineStaleError extends Error {
  constructor(what: string) {
    super(`record changed since it was read: ${what}`);
    this.name = 'PipelineStaleError';
  }
}

export interface RecordSnapshot {
  id: string;
  version: number;
  lifecycle: string;
  publishedAt: Date | null;
}

export interface MergeOutcome {
  /** The target's `version` after the merge (its old certificate is now stale). */
  targetVersion: number;
  /** The duplicate's evidence replaced the target's. Never for a published target. */
  evidenceApplied: boolean;
  /** A correction that was NOT applied because the target is published: it waits, unapplied, for Feature005's editor flow. */
  pendingCorrection: boolean;
}

/** A record may advance only on a complete personal-data check made at its CURRENT version. */
export function isPiiCertified(record: {
  version: number;
  piiCheckedAt: Date | null;
  piiCheckedVersion: number | null;
}): boolean {
  return record.piiCheckedAt !== null && record.piiCheckedVersion === record.version;
}

/** Attempts at one record version before the check is terminal there (queue retries and sweeper passes share this bound). */
export const PII_MAX_ATTEMPTS = 3;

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
   * Folds `duplicate` into `target` in ONE transaction that first re-checks what the decision was based on: the
   * duplicate must still be live and certified at the version dedupe read, and the target must still be at the
   * version, lifecycle and publication state it was read at. Anything else throws `PipelineStaleError` and nothing is
   * written. The duplicate's sources become supporting sources of the target, its intake items point at the target,
   * and the duplicate is soft-deleted.
   *
   * `updateEvidence` (a corrigendum or extension) replaces the target's evidence with the duplicate's, unverified,
   * so an editor checks the change, but NEVER for a published target: published evidence and its snapshot stay as
   * they are. The duplicate keeps its own evidence rows (soft-deleted, not copied) and the outcome says a correction
   * is pending, for Feature005's editor flow (there is no pending-edit table yet; see the GSX-25 report).
   *
   * The target's version moves and its certificate is cleared (it now holds more documents than its personal-data
   * check read), and the duplicate's risk carries across: risk only goes up.
   */
  async mergeDuplicate(
    target: RecordSnapshot,
    duplicate: Pick<RecordSnapshot, 'id' | 'version'>,
    updateEvidence: boolean,
  ): Promise<MergeOutcome> {
    const published = target.publishedAt !== null || target.lifecycle === 'published';
    return this.prisma.$transaction(async (tx) => {
      const incomingRisk = await tx.record.findFirst({
        where: { id: duplicate.id, deletedAt: null },
        select: { hasPersonalDataRisk: true },
      });
      const claimedDuplicate = await tx.record.updateMany({
        where: {
          id: duplicate.id,
          deletedAt: null,
          version: duplicate.version,
          // Not while an editor has it open: that moves it out of draft.
          lifecycle: 'draft',
          piiCheckedVersion: duplicate.version,
          piiCheckedAt: { not: null },
        },
        data: { deletedAt: new Date() },
      });
      if (!incomingRisk || claimedDuplicate.count !== 1) {
        throw new PipelineStaleError('the duplicate is gone, changed or no longer certified');
      }
      const claimedTarget = await tx.record.updateMany({
        where: {
          id: target.id,
          deletedAt: null,
          version: target.version,
          lifecycle: target.lifecycle as never,
          publishedAt: target.publishedAt,
        },
        data: {
          version: { increment: 1 },
          piiCheckedAt: null,
          piiCheckedVersion: null,
          ...(incomingRisk.hasPersonalDataRisk ? { hasPersonalDataRisk: true } : {}),
        },
      });
      if (claimedTarget.count !== 1) throw new PipelineStaleError('the target moved');

      const sources = await tx.recordSource.findMany({ where: { recordId: duplicate.id } });
      if (sources.length > 0) {
        await tx.recordSource.createMany({
          data: sources.map((source) => ({
            recordId: target.id,
            sourceId: source.sourceId,
            documentId: source.documentId,
            tier: source.tier,
            role: 'supporting' as const,
          })),
          skipDuplicates: true,
        });
      }
      const evidenceApplied = updateEvidence && !published;
      if (evidenceApplied) {
        const incoming = await tx.recordFieldEvidence.findMany({
          where: { recordId: duplicate.id },
        });
        // A value an editor typed is never overwritten; it loses its verified mark so it is looked at again.
        const edited = await tx.recordFieldEvidence.findMany({
          where: { recordId: target.id, extractedBy: 'editor' },
          select: { fieldName: true },
        });
        const kept = new Set(edited.map((row) => row.fieldName));
        await tx.recordFieldEvidence.updateMany({
          where: { recordId: target.id, fieldName: { in: incoming.map((row) => row.fieldName) } },
          data: { verified: false, verifiedBy: null, verifiedAt: null },
        });
        for (const row of incoming) {
          if (kept.has(row.fieldName)) continue;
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
            where: { recordId_fieldName: { recordId: target.id, fieldName: row.fieldName } },
            create: { recordId: target.id, fieldName: row.fieldName, ...fields },
            update: fields,
          });
        }
      }
      await tx.intakeItem.updateMany({
        where: { recordId: duplicate.id },
        data: { recordId: target.id },
      });
      if (published) {
        // Durable association of the superseded record with the published target (an event alone is transient). GSX-31 /
        // Feature005's editor flow reads these rows to find the incoming sources and, for a correction, the evidence that
        // was NOT applied. An existing table; no schema change.
        await tx.auditLog.create({
          data: {
            action: updateEvidence
              ? 'record.merge.pending_correction'
              : 'record.merge.into_published',
            entityType: 'Record',
            entityId: target.id,
            before: { version: target.version },
            after: {
              supersededRecordId: duplicate.id,
              targetVersion: target.version + 1,
              correctionNotApplied: updateEvidence,
            },
            requestId: `pipeline:dedupe:${duplicate.id}`,
          },
        });
      }
      return {
        targetVersion: target.version + 1,
        evidenceApplied,
        pendingCorrection: updateEvidence && published,
      };
    });
  }

  /**
   * Writes the score only if the record is still live and certified at the version it was scored at. Returns false when it
   * is not (a merge or a personal-data write moved it): the caller then emits nothing.
   */
  async saveScore(id: string, score: Score, expectedVersion: number): Promise<boolean> {
    const written = await this.prisma.record.updateMany({
      where: {
        id,
        deletedAt: null,
        version: expectedVersion,
        piiCheckedVersion: expectedVersion,
        piiCheckedAt: { not: null },
      },
      data: score,
    });
    return written.count === 1;
  }

  /** Availability follows the calendar, not the content: it needs no privacy certificate and touches nothing else. */
  async saveAvailability(id: string, availability: Availability): Promise<void> {
    await this.prisma.record.updateMany({ where: { id, deletedAt: null }, data: { availability } });
  }

  /**
   * Live records with no current personal-data certificate that nothing is working on: the check was never queued
   * (a lost event, a failed enqueue after a merge) or its jobs gave up. Bounded and fair:
   *  - an outcome marker (`pii_attempt|pii_incomplete|pii_failed:<reason>#<attempts>@v<version>`, kept on the intake item) only counts
   *    at the record's CURRENT version, so history from an earlier version never blocks recovery;
   *  - at `maxAttempts` the record is terminal for that version (an editor or a new version moves it on);
   *  - a record attempted within the grace period is left alone, and the oldest attempt goes first, so a record that keeps
   *    failing cannot starve the others.
   */
  async findUncertified(
    olderThan: Date,
    limit: number,
    maxAttempts: number = PII_MAX_ATTEMPTS,
  ): Promise<{ recordId: string; version: number; intakeItemId: string }[]> {
    return this.prisma.$queryRaw<{ recordId: string; version: number; intakeItemId: string }[]>`
      SELECT r."id" AS "recordId", r."version" AS "version", i."id" AS "intakeItemId"
      FROM "Record" r
      JOIN LATERAL (
        SELECT "id" FROM "IntakeItem"
        WHERE "recordId" = r."id" AND "documentId" IS NOT NULL
        ORDER BY "createdAt" ASC LIMIT 1
      ) i ON true
      LEFT JOIN LATERAL (
        SELECT max(x."updatedAt") AS "at",
               coalesce(max((regexp_match(x."error", '^pii_(?:attempt|incomplete|failed):[^#]*#([0-9]+)@v([0-9]+)$'))[1]::int), 0) AS "attempts"
        FROM "IntakeItem" x
        WHERE x."recordId" = r."id"
          AND (regexp_match(x."error", '^pii_(?:attempt|incomplete|failed):[^#]*#([0-9]+)@v([0-9]+)$'))[2]::int = r."version"
      ) att ON true
      WHERE r."deletedAt" IS NULL
        AND r."lifecycle" <> 'rejected'
        AND (r."piiCheckedAt" IS NULL OR r."piiCheckedVersion" IS DISTINCT FROM r."version")
        AND r."updatedAt" < ${olderThan}
        AND att."attempts" < ${maxAttempts}
        AND (att."at" IS NULL OR att."at" < ${olderThan})
      ORDER BY coalesce(att."at", r."updatedAt") ASC
      LIMIT ${limit}`;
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
