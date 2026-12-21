import { Injectable } from '@nestjs/common';
import { RequestContextService } from '../../../core/context/request-context.service';
import { BaseRepository, Page } from '../../../core/database/base.repository';
import type { FetchRun, Source, SourceStatus } from '../../../core/database/generated/client';
import { PrismaService } from '../../../core/database/prisma.service';
import type { SourceValues } from '../services/source-config';
import type { NewFetchRun } from './fetch-run.repository';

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
  /** The failure ends the run at once and marks the source unavailable (TLS, captcha, login). */
  stopsRun: boolean;
  /** Consecutive failed runs after which the source becomes `unavailable`. */
  failureLimit: number;
}

export interface RecordedRun {
  run: FetchRun;
  /** True when this run moved the source to `unavailable` (so the caller announces it once). */
  becameUnavailable: boolean;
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

  /** Sources the scheduler may enqueue: active, with a schedule, run by a program. */
  findSchedulable(): Promise<Source[]> {
    return this.prisma.source.findMany({
      where: {
        deletedAt: null,
        status: 'active',
        schedule: { not: null },
        method: { in: ['html_list', 'html_js', 'rss', 'api'] },
      },
      orderBy: { key: 'asc' },
    });
  }

  /**
   * A page of sources for the admin list. `cityIds` limits the result to those cities plus state and
   * national sources (`null` = no limit); `cityId` narrows to one city.
   */
  listForAdmin(query: {
    cityIds: string[] | null;
    cityId?: string;
    status?: SourceStatus;
    page?: number;
    limit?: number;
  }): Promise<Page<Source>> {
    const filters: object[] = [];
    if (query.cityIds) filters.push({ OR: [{ cityId: null }, { cityId: { in: query.cityIds } }] });
    if (query.cityId) filters.push({ cityId: query.cityId });
    if (query.status) filters.push({ status: query.status });
    return this.findMany({
      where: { AND: filters },
      orderBy: [{ priority: 'asc' }, { key: 'asc' }],
      page: query.page,
      limit: query.limit,
    });
  }

  /** The admin's two edits: pause or resume, and notes. Config fields are never written here. */
  async updateByAdmin(
    id: string,
    changes: { status?: 'active' | 'paused'; notes?: string | null },
    updatedBy: string,
  ): Promise<Source> {
    return this.prisma.source.update({
      where: { id },
      data: {
        ...changes,
        // A resumed source starts again with a clean failure count.
        ...(changes.status === 'active' ? { consecutiveFailures: 0 } : {}),
        updatedBy,
      },
    });
  }

  findByKey(key: string): Promise<Source | null> {
    return this.prisma.source.findFirst({ where: { key, deletedAt: null } });
  }

  /**
   * Writes the FetchRun and the source's counters and status in one transaction, so a crash cannot
   * leave a run without its counters or the other way round. The failure count is incremented in
   * SQL and the decision uses the value the database returns, so two runs of one source cannot
   * both read the same old count. A manual pause is never overwritten.
   */
  async recordRun(outcome: RunOutcome, run: NewFetchRun): Promise<RecordedRun> {
    const { sourceId, at, succeeded, newItems } = outcome;
    return this.prisma.$transaction(async (tx) => {
      const created = await tx.fetchRun.create({ data: run });
      const updated = await tx.source.update({
        where: { id: sourceId },
        data: succeeded
          ? {
              consecutiveFailures: 0,
              lastSuccessAt: at,
              ...(newItems > 0 ? { lastNewItemAt: at } : {}),
            }
          : { consecutiveFailures: { increment: 1 } },
        select: { consecutiveFailures: true, status: true },
      });
      const unavailable =
        !succeeded && (outcome.stopsRun || updated.consecutiveFailures >= outcome.failureLimit);
      const status = unavailable
        ? 'unavailable'
        : succeeded && updated.status === 'unavailable'
          ? 'active'
          : null;
      if (status) {
        await tx.source.updateMany({
          where: { id: sourceId, status: { not: 'paused' } },
          data: { status },
        });
      }
      return {
        run: created,
        becameUnavailable:
          unavailable && updated.status !== 'unavailable' && updated.status !== 'paused',
      };
    });
  }
}
