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

  /** One transaction: the record text, its flag and its evidence change together or not at all. */
  async applyPii(id: string, update: PiiUpdate): Promise<void> {
    const { evidenceQuotes, evidenceDeleteIds, ...record } = update;
    await this.prisma.$transaction(async (tx) => {
      await tx.record.update({ where: { id }, data: record });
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
    });
  }
}
