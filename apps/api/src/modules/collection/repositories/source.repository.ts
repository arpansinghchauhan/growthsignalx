import { Injectable } from '@nestjs/common';
import { RequestContextService } from '../../../core/context/request-context.service';
import { BaseRepository } from '../../../core/database/base.repository';
import type { Source } from '../../../core/database/generated/client';
import { PrismaService } from '../../../core/database/prisma.service';
import type { SourceValues } from '../services/source-config';

/** A source as it is stored: the config values with the city slug turned into an id. */
export type SourceRowValues = Omit<SourceValues, 'citySlug'> & { cityId: string | null };

/** Recorded as createdBy/updatedBy on rows the config sync writes. */
export const SOURCE_SYNC_ACTOR = 'system:source-sync';

export interface SourceSyncPlan {
  create: SourceRowValues[];
  /** Changed sources. Only config fields are written: status and counters are never touched. */
  update: SourceRowValues[];
  /** Keys that are no longer in any config file. They are paused, never deleted. */
  pause: string[];
}

export interface RunOutcome {
  sourceId: string;
  at: Date;
  succeeded: boolean;
  newItems: number;
  /** Sets the status to `unavailable` (never over a manual pause). */
  markUnavailable: boolean;
  /** Sets the status back to `active` (never over a manual pause). */
  reactivate: boolean;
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

  /**
   * All or nothing. `skipDuplicates` lets a second booting process (api and scheduler start together)
   * lose the create race without a unique violation.
   */
  async applySync({ create, update, pause }: SourceSyncPlan): Promise<void> {
    const actor = SOURCE_SYNC_ACTOR;
    await this.prisma.$transaction([
      this.prisma.source.createMany({
        data: create.map((source) => ({ ...source, createdBy: actor, updatedBy: actor })),
        skipDuplicates: true,
      }),
      ...update.map((source) =>
        this.prisma.source.update({
          where: { key: source.key },
          data: { ...source, updatedBy: actor },
        }),
      ),
      this.prisma.source.updateMany({
        where: { key: { in: pause }, status: { not: 'paused' } },
        data: { status: 'paused', updatedBy: actor },
      }),
    ]);
  }

  findByKey(key: string): Promise<Source | null> {
    return this.prisma.source.findFirst({ where: { key, deletedAt: null } });
  }

  /** Counters and status after a fetch run. A manual pause is never overwritten. */
  async recordRun(outcome: RunOutcome): Promise<void> {
    const { sourceId, at, succeeded, newItems } = outcome;
    const counters = succeeded
      ? {
          consecutiveFailures: 0,
          lastSuccessAt: at,
          ...(newItems > 0 ? { lastNewItemAt: at } : {}),
        }
      : { consecutiveFailures: { increment: 1 } };
    const status = outcome.markUnavailable ? 'unavailable' : outcome.reactivate ? 'active' : null;
    await this.prisma.$transaction([
      this.prisma.source.update({ where: { id: sourceId }, data: counters }),
      ...(status
        ? [
            this.prisma.source.updateMany({
              where: { id: sourceId, status: { not: 'paused' } },
              data: { status },
            }),
          ]
        : []),
    ]);
  }
}
