import { Injectable } from '@nestjs/common';
import type { Edition } from '../../../core/database/generated/client';
import { PrismaService } from '../../../core/database/prisma.service';
import type { EditionValues } from '../services/edition-config';

export interface EditionSyncPlan {
  create: EditionValues[];
  update: EditionValues[];
}

/** Editions are never deleted, so there is no soft delete to honour. */
@Injectable()
export class EditionRepository {
  constructor(private readonly prisma: PrismaService) {}

  findAll(): Promise<Edition[]> {
    return this.prisma.edition.findMany();
  }

  /** All or nothing. `skipDuplicates` lets a second booting process lose the race without failing. */
  async applySync({ create, update }: EditionSyncPlan): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.edition.createMany({ data: create, skipDuplicates: true }),
      ...update.map((edition) =>
        this.prisma.edition.update({ where: { slug: edition.slug }, data: edition }),
      ),
    ]);
  }
}
