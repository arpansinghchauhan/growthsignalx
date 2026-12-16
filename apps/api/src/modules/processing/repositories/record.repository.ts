import { Injectable } from '@nestjs/common';
import type {
  ContentType,
  Pillar,
  Prisma,
  RecordScope,
  SourceTier,
} from '../../../core/database/generated/client';
import { PrismaService } from '../../../core/database/prisma.service';

export interface NewDraftRecord {
  id: string;
  slug: string;
  contentType: ContentType;
  pillar: Pillar;
  scope: RecordScope;
  issuingBody: string | null;
  tags: string[];
  titleHi: string;
  summaryHi: string | null;
  whatToDoHi: string | null;
  suggestedAudiences: string[];
  suggestedAreas: string[];
  visualPotential: boolean;
}

export interface NewEvidence {
  fieldName: string;
  value: Prisma.InputJsonValue;
  pageNumber: number;
  quote: string;
}

export interface DraftLink {
  intakeItemId: string;
  documentId: string;
  sourceId: string | null;
  tier: SourceTier | null;
  intakeUpdate: {
    tokensIn: number;
    tokensOut: number;
    promptVersion: string;
    model: string;
  };
}

export interface RecordForPii {
  id: string;
  slug: string;
  lifecycle: string;
  publishedAt: Date | null;
  version: number;
  titleHi: string;
  summaryHi: string | null;
  whatToDoHi: string | null;
  issuingBody: string | null;
  tags: string[];
  suggestedAudiences: string[];
  suggestedAreas: string[];
  hasPersonalDataRisk: boolean;
  evidence: { id: string; fieldName: string; value: Prisma.JsonValue; quote: string }[];
}

/** The scrubbed text of a record and what happens to each evidence row (Feature004 §4 step 4). */
export interface PiiUpdate {
  /** A new readable slug, only ever for a draft that has never been published. */
  slug?: string;
  titleHi: string;
  summaryHi: string | null;
  whatToDoHi: string | null;
  issuingBody: string | null;
  tags: string[];
  suggestedAudiences: string[];
  suggestedAreas: string[];
  hasPersonalDataRisk: boolean;
  /** Rows whose quote held personal data: the quote is replaced. */
  evidenceQuotes: { id: string; quote: string }[];
  /** Rows whose value held personal data: the row is removed, so no field carries the value. */
  evidenceDeleteIds: string[];
}

/** The snapshot the model analysed; the write is refused if the record has moved on since. */
export class PiiStaleSnapshotError extends Error {
  constructor() {
    super('pii: record changed since it was analysed');
  }
}

export interface PiiSideEffects {
  /** What the analysis was based on: version and publication state at read time. */
  expected: { version: number; lifecycle: string; publishedAt: Date | null };
  documentId: string;
  flagDocument: boolean;
  intakeItemId: string;
  intakeUpdate: {
    rawText: string | null;
    promptVersion: string;
    model: string;
    tokensIn: number;
    tokensOut: number;
    error: string | null;
  };
  complete: boolean;
}

/** Writes a draft record, its evidence and links, and closes the intake item, in one transaction. */
@Injectable()
export class RecordRepository {
  constructor(private readonly prisma: PrismaService) {}

  async createDraft(
    record: NewDraftRecord,
    evidence: NewEvidence[],
    link: DraftLink,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.record.create({ data: record });
      if (evidence.length > 0) {
        await tx.recordFieldEvidence.createMany({
          data: evidence.map((entry) => ({
            recordId: record.id,
            fieldName: entry.fieldName,
            value: entry.value,
            documentId: link.documentId,
            pageNumber: entry.pageNumber,
            quote: entry.quote,
            extractedBy: 'model' as const,
          })),
        });
      }
      if (link.sourceId && link.tier) {
        await tx.recordSource.create({
          data: {
            recordId: record.id,
            sourceId: link.sourceId,
            documentId: link.documentId,
            tier: link.tier,
            role: 'primary',
          },
        });
      }
      await tx.intakeItem.update({
        where: { id: link.intakeItemId },
        data: { recordId: record.id, status: 'linked', error: null, ...link.intakeUpdate },
      });
    });
  }

  async findForPii(id: string): Promise<RecordForPii | null> {
    return this.prisma.record.findFirst({
      where: { id, deletedAt: null },
      select: {
        id: true,
        slug: true,
        lifecycle: true,
        publishedAt: true,
        version: true,
        titleHi: true,
        summaryHi: true,
        whatToDoHi: true,
        issuingBody: true,
        tags: true,
        suggestedAudiences: true,
        suggestedAreas: true,
        hasPersonalDataRisk: true,
        evidence: { select: { id: true, fieldName: true, value: true, quote: true } },
      },
    });
  }

  /**
   * One transaction: the record text, its evidence, the document flag and the intake item change
   * together or not at all. Risk only goes up. `complete` marks the check finished at the
   * record's current version; an incomplete run saves the stripped text and the flags, but leaves
   * the record unchecked.
   */
  async applyPii(id: string, update: PiiUpdate, side: PiiSideEffects): Promise<void> {
    const { evidenceQuotes, evidenceDeleteIds, hasPersonalDataRisk, ...text } = update;
    await this.prisma.$transaction(async (tx) => {
      // Optimistic concurrency, before any other row is touched: the model ran outside this
      // transaction, so only the snapshot it read may be written or certified.
      const { version, lifecycle, publishedAt } = side.expected;
      const moved = await tx.record.updateMany({
        where: { id, version, lifecycle: lifecycle as never, publishedAt, deletedAt: null },
        data: { ...text, ...(hasPersonalDataRisk ? { hasPersonalDataRisk: true } : {}) },
      });
      if (moved.count !== 1) throw new PiiStaleSnapshotError();
      if (evidenceDeleteIds.length > 0) {
        await tx.recordFieldEvidence.deleteMany({
          where: { recordId: id, id: { in: evidenceDeleteIds } },
        });
      }
      for (const row of evidenceQuotes) {
        await tx.recordFieldEvidence.update({
          where: { id: row.id },
          data: { quote: row.quote },
        });
      }
      if (side.flagDocument) {
        await tx.document.update({
          where: { id: side.documentId },
          data: { containsPersonalData: true },
        });
      }
      await tx.intakeItem.update({ where: { id: side.intakeItemId }, data: side.intakeUpdate });
      await tx.record.update({
        where: { id },
        data: side.complete
          ? { piiCheckedAt: new Date(), piiCheckedVersion: version }
          : { piiCheckedAt: null, piiCheckedVersion: null },
      });
    });
  }
}
