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

/** IntakeItem has no soft delete: a triaged-out or failed item stays listed (Feature004 §4). */
@Injectable()
export class IntakeItemRepository {
  constructor(private readonly prisma: PrismaService) {}

  findById(id: string): Promise<IntakeItem | null> {
    return this.prisma.intakeItem.findUnique({ where: { id } });
  }

  findByDocumentId(documentId: string): Promise<IntakeItem | null> {
    return this.prisma.intakeItem.findUnique({ where: { documentId } });
  }

  /** Items still `new` since before `olderThan`: their render job was lost (oldest first). */
  findStaleNew(olderThan: Date, limit: number): Promise<IntakeItem[]> {
    return this.prisma.intakeItem.findMany({
      where: { status: 'new', createdAt: { lt: olderThan } },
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

  async update(
    id: string,
    data: {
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
