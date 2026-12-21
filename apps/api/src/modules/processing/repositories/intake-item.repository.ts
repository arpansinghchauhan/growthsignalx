import { Injectable } from '@nestjs/common';
import type {
  IntakeItem,
  IntakeRoute,
  IntakeStatus,
  LocalRelevance,
} from '../../../core/database/generated/client';
import { PrismaService } from '../../../core/database/prisma.service';

export interface NewDocumentIntake {
  id: string;
  route: IntakeRoute;
  sourceId: string;
  documentId: string;
}

/** An item an editor submits (Feature005 §4). A link without a screenshot has no document yet. */
export interface NewSubmittedIntake {
  id: string;
  route: IntakeRoute;
  sourceId: string;
  documentId?: string;
  screenshotKey?: string;
  submittedBy: string;
  createdBy: string;
}

/** IntakeItem has no soft delete: a triaged-out or failed item stays listed (Feature004 §4). */
@Injectable()
export class IntakeItemRepository {
  constructor(private readonly prisma: PrismaService) {}

  findById(id: string): Promise<IntakeItem | null> {
    return this.prisma.intakeItem.findUnique({ where: { id } });
  }

  /** Every intake item that points at a record, with the source document of each (a merge repoints more in). */
  findByRecordId(recordId: string): Promise<IntakeItem[]> {
    return this.prisma.intakeItem.findMany({ where: { recordId }, orderBy: { createdAt: 'asc' } });
  }

  findByDocumentId(documentId: string): Promise<IntakeItem | null> {
    return this.prisma.intakeItem.findUnique({ where: { documentId } });
  }

  /** Items still `new` since before `olderThan`: their render job was lost (oldest first). */
  findStaleNew(olderThan: Date, limit: number): Promise<IntakeItem[]> {
    return this.prisma.intakeItem.findMany({
      // An item without a document is waiting for `intake.snapshot`, not for rendering.
      where: { status: 'new', documentId: { not: null }, createdAt: { lt: olderThan } },
      orderBy: { createdAt: 'asc' },
      take: limit,
    });
  }

  /** One item per document: a second call for the same document adds nothing. */
  async createForDocumentIfNew(data: NewDocumentIntake): Promise<boolean> {
    const { count } = await this.prisma.intakeItem.createMany({
      data: [data],
      skipDuplicates: true,
    });
    return count === 1;
  }

  /** Adds nothing when the document already has an item; returns whether this one was stored. */
  async createSubmitted(data: NewSubmittedIntake): Promise<boolean> {
    const { count } = await this.prisma.intakeItem.createMany({
      data: [data],
      skipDuplicates: true,
    });
    return count === 1;
  }

  async update(
    id: string,
    data: {
      documentId?: string;
      status?: IntakeStatus;
      rawText?: string | null;
      screenshotKey?: string | null;
      error?: string | null;
      triageLabel?: string | null;
      triageReason?: string | null;
      localRelevance?: LocalRelevance | null;
      promptVersion?: string | null;
      model?: string | null;
      tokensIn?: number | null;
      tokensOut?: number | null;
    },
  ): Promise<void> {
    await this.prisma.intakeItem.update({ where: { id }, data });
  }
}
