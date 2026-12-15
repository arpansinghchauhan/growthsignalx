import { Injectable } from '@nestjs/common';
import { RequestContextService } from '../../../core/context/request-context.service';
import { BaseRepository } from '../../../core/database/base.repository';
import type { Source } from '../../../core/database/generated/client';
import { PrismaService } from '../../../core/database/prisma.service';
import type { SourceValues } from '../services/source-config';

/** A source as it is stored: the config values with the city slug turned into an id. */
export type SourceRowValues = Omit<SourceValues, 'citySlug'> & { cityId: string | null };

export interface SourceSyncPlan {
  create: SourceRowValues[];
  /** Changed sources. Only config fields are written: status and counters are never touched. */
  update: SourceRowValues[];
  /** Keys that are no longer in any config file. They are paused, never deleted. */
  pause: string[];
}

@Injectable()
export class SourceRepository extends BaseRepository<Source> {
  constructor(
    private readonly prisma: PrismaService,
    context: RequestContextService,
  ) {
    super(prisma.source, 'Source', context);
  }

  /** For the config sync only. */
  findAllForSync(): Promise<Source[]> {
    return this.prisma.source.findMany();
  }

  /** All or nothing. */
  async applySync({ create, update, pause }: SourceSyncPlan): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.source.createMany({ data: create }),
      ...update.map((source) =>
        this.prisma.source.update({ where: { key: source.key }, data: source }),
      ),
      this.prisma.source.updateMany({
        where: { key: { in: pause }, status: { not: 'paused' } },
        data: { status: 'paused' },
      }),
    ]);
  }
}
