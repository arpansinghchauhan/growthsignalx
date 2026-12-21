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
  /** A complete check's certificate: valid only while `piiCheckedVersion` equals `version`. */
  piiCheckedAt: Date | null;
  piiCheckedVersion: number | null;
  titleHi: string;
  summaryHi: string | null;
  whatToDoHi: string | null;
  issuingBody: string | null;
  tags: string[];
  suggestedAudiences: string[];
  suggestedAreas: string[];
  hasPersonalDataRisk: boolean;
  evidence: { id: string; fieldName: string; value: Prisma.JsonValue; quote: string }[];
  /** Every source document the record rests on, through its sources AND its evidence (not only through intake links). */
  sourceDocumentIds: string[];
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
  /** Every source document the check read (a merged record has several); flagged together. */
  documentIds: string[];
  flagDocuments: boolean;
  /** One update per intake item that points at the record. */
  intakeUpdates: {
    intakeItemId: string;
    data: {
      rawText: string | null;
      promptVersion: string;
      model: string;
      tokensIn: number;
      tokensOut: number;
      error: string | null;
    };
  }[];
  /** True only when EVERY source document was read completely and nothing contradicted. */
  complete: boolean;
  /**
   * A published or ever-published record: its public text, evidence and slug are NOT written (they change only through
   * Feature005's editor flow). Only private effects (flags, risk, intake text) are saved.
   */
  contentFrozen: boolean;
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
    const found = await this.prisma.record.findFirst({
      where: { id, deletedAt: null },
      select: {
        id: true,
        slug: true,
        lifecycle: true,
        publishedAt: true,
        version: true,
        piiCheckedAt: true,
        piiCheckedVersion: true,
        titleHi: true,
        summaryHi: true,
        whatToDoHi: true,
        issuingBody: true,
        tags: true,
        suggestedAudiences: true,
        suggestedAreas: true,
        hasPersonalDataRisk: true,
        evidence: {
          select: { id: true, fieldName: true, value: true, quote: true, documentId: true },
        },
        sources: { select: { documentId: true } },
      },
    });
    if (!found) return null;
    const { sources, ...rest } = found;
    const documentIds = new Set<string>();
    for (const row of sources) if (row.documentId) documentIds.add(row.documentId);
    for (const row of found.evidence) documentIds.add(row.documentId);
    return {
      ...rest,
      evidence: found.evidence.map(({ id, fieldName, value, quote }) => ({
        id,
        fieldName,
        value,
        quote,
      })),
      sourceDocumentIds: [...documentIds],
    };
  }

  /**
   * One transaction: the record text, its evidence, the document flag and the intake item change
   * together or not at all. Risk only goes up. `complete` marks the check finished at the
   * record's current version; an incomplete run saves the stripped text and the flags, but leaves
   * the record unchecked.
   */
  async applyPii(id: string, update: PiiUpdate, side: PiiSideEffects): Promise<void> {
    const { evidenceQuotes, evidenceDeleteIds, hasPersonalDataRisk, ...stripped } = update;
    const text = side.contentFrozen ? {} : stripped;
    await this.prisma.$transaction(async (tx) => {
      // Compare-and-set, before any other row is touched. The model ran outside this transaction, so
      // only the snapshot it read may be written or certified. The write advances `version`: two checks
      // that read the same version cannot both win, and any later change to the record (a merge, an
      // edit) moves the version past the one this check certifies, so the certificate goes stale.
      const { version, lifecycle, publishedAt } = side.expected;
      const moved = await tx.record.updateMany({
        where: { id, version, lifecycle: lifecycle as never, publishedAt, deletedAt: null },
        data: {
          ...text,
          ...(hasPersonalDataRisk ? { hasPersonalDataRisk: true } : {}),
          // Only a COMPLETE check moves the version (it certifies the new one). An incomplete one leaves it, so attempts
          // at one version can be counted and a later change (a merge) makes the history stale.
          ...(side.complete ? { version: { increment: 1 } } : {}),
        },
      });
      if (moved.count !== 1) throw new PiiStaleSnapshotError();
      if (!side.contentFrozen && evidenceDeleteIds.length > 0) {
        await tx.recordFieldEvidence.deleteMany({
          where: { recordId: id, id: { in: evidenceDeleteIds } },
        });
      }
      for (const row of side.contentFrozen ? [] : evidenceQuotes) {
        await tx.recordFieldEvidence.update({
          where: { id: row.id },
          data: { quote: row.quote },
        });
      }
      if (side.flagDocuments) {
        await tx.document.updateMany({
          where: { id: { in: side.documentIds } },
          data: { containsPersonalData: true },
        });
      }
      for (const row of side.intakeUpdates) {
        await tx.intakeItem.update({ where: { id: row.intakeItemId }, data: row.data });
      }
      await tx.record.update({
        where: { id },
        data: side.complete
          ? { piiCheckedAt: new Date(), piiCheckedVersion: version + 1 }
          : { piiCheckedAt: null, piiCheckedVersion: null },
      });
    });
  }
}
