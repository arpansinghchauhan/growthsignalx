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
}
