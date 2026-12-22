import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../../core/database/generated/client';
import { PrismaService } from '../../../core/database/prisma.service';
import type { SourceState } from '../services/checks';

/** `IntakeItem.error` of an item whose model output never matched the schema (Feature004). */
const AI_FAILURE = 'AI_OUTPUT_INVALID';
const WAITING: Prisma.RecordWhereInput = {
  deletedAt: null,
  lifecycle: { in: ['draft', 'in_review'] },
};

/** A record's cities are its RecordCity rows, else its sources' cities; no city means everyone's. */
function recordsIn(cityIds: string[]): Prisma.RecordWhereInput {
  return {
    OR: [
      { scope: { in: ['up_state', 'national'] } },
      { cities: { some: { cityId: { in: cityIds }, deletedAt: null } } },
      {
        cities: { none: { deletedAt: null } },
        sources: { some: { source: { cityId: { in: cityIds } } } },
      },
    ],
  };
}

/** Read-only queries behind the checks and the dashboard. It writes nothing. */
@Injectable()
export class SnapshotRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Live sources with the error of their newest run. `cityIds` adds state and national ones. */
  async sources(filter: { cityIds?: string[] | null; id?: string } = {}): Promise<SourceState[]> {
    const rows = await this.prisma.source.findMany({
      where: {
        deletedAt: null,
        ...(filter.id ? { id: filter.id } : {}),
        ...(filter.cityIds ? { OR: [{ cityId: null }, { cityId: { in: filter.cityIds } }] } : {}),
      },
      include: {
        fetchRuns: { orderBy: { startedAt: 'desc' }, take: 1, select: { errorKind: true } },
      },
      orderBy: { key: 'asc' },
    });
    return rows.map(({ fetchRuns, ...source }) => ({
      ...source,
      lastErrorKind: fetchRuns[0]?.errorKind ?? null,
    }));
  }

  /** pg-boss creates its schema when a worker first starts; before that there is no queue. */
  private async hasQueue(): Promise<boolean> {
    const [row] = await this.prisma.$queryRaw<{ present: boolean }[]>`
      SELECT to_regclass('pgboss.job') IS NOT NULL AS present`;
    return row?.present === true;
  }

  /** Jobs due since `dueBefore` that no worker has taken. */
  async stalePendingJobs(dueBefore: Date): Promise<number> {
    if (!(await this.hasQueue())) return 0;
    const [row] = await this.prisma.$queryRaw<{ count: number }[]>`
      SELECT count(*)::int AS count FROM pgboss.job
      WHERE state IN ('created', 'retry') AND start_after <= ${dueBefore}`;
    return row?.count ?? 0;
  }

  async queueDepth(): Promise<number> {
    if (!(await this.hasQueue())) return 0;
    const [row] = await this.prisma.$queryRaw<{ count: number }[]>`
      SELECT count(*)::int AS count FROM pgboss.job WHERE state IN ('created', 'retry', 'active')`;
    return row?.count ?? 0;
  }

  /** AI-processed intake items touched since `since`, and how many the model failed. */
  async aiOutcomes(since: Date): Promise<{ total: number; failed: number }> {
    const failure = { status: 'failed' as const, error: AI_FAILURE };
    const [total, failed] = await Promise.all([
      this.prisma.intakeItem.count({
        where: { updatedAt: { gte: since }, OR: [{ promptVersion: { not: null } }, failure] },
      }),
      this.prisma.intakeItem.count({ where: { updatedAt: { gte: since }, ...failure } }),
    ]);
    return { total, failed };
  }

  /** Fast-lane records waiting since before `fastBefore`; any others waiting since before `anyBefore`. */
  async reviewBacklog(
    fastBefore: Date,
    anyBefore: Date,
    cityIds: string[] | null = null,
  ): Promise<{ fastOverdue: number; oldOverdue: number; oldestFastAt: Date | null }> {
    const scope: Prisma.RecordWhereInput = cityIds ? recordsIn(cityIds) : {};
    const [fastOverdue, oldOverdue, oldest] = await Promise.all([
      this.prisma.record.count({
        where: { AND: [WAITING, scope, { urgencyLane: 'fast', createdAt: { lt: fastBefore } }] },
      }),
      this.prisma.record.count({
        where: {
          AND: [
            WAITING,
            scope,
            { createdAt: { lt: anyBefore } },
            // A fast record past both limits is already counted above.
            { urgencyLane: { not: 'fast' } },
          ],
        },
      }),
      this.prisma.record.findFirst({
        where: { AND: [WAITING, scope, { urgencyLane: 'fast' }] },
        orderBy: { createdAt: 'asc' },
        select: { createdAt: true },
      }),
    ]);
    return { fastOverdue, oldOverdue, oldestFastAt: oldest?.createdAt ?? null };
  }

  /** Per city, the daily checklist lines with no tick on `date`. */
  async checklistMissing(date: string): Promise<{ city: string; missing: number }[]> {
    const day = new Date(`${date}T00:00:00Z`);
    const items = await this.prisma.checklistItem.findMany({
      where: {
        deletedAt: null,
        frequency: 'daily',
        city: { deletedAt: null, status: 'live' },
        ticks: { none: { date: day } },
      },
      select: { city: { select: { slug: true } } },
    });
    const counts = new Map<string, number>();
    for (const { city } of items) counts.set(city.slug, (counts.get(city.slug) ?? 0) + 1);
    return [...counts]
      .map(([city, missing]) => ({ city, missing }))
      .sort((a, b) => a.city.localeCompare(b.city));
  }

  /** Unpublished drafts with a `lastDate` evidence value. */
  async draftDeadlines(): Promise<{ recordId: string; lastDate: string }[]> {
    const rows = await this.prisma.recordFieldEvidence.findMany({
      where: { fieldName: 'lastDate', record: WAITING },
      select: { recordId: true, value: true },
    });
    return rows.flatMap(({ recordId, value }) =>
      typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
        ? [{ recordId, lastDate: value }]
        : [],
    );
  }
}
