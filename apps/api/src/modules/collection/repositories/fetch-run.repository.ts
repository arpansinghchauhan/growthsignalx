import { Injectable } from '@nestjs/common';
import type { Page } from '../../../core/database/base.repository';
import type { FetchErrorKind, FetchRun } from '../../../core/database/generated/client';
import { PrismaService } from '../../../core/database/prisma.service';

export interface NewFetchRun {
  sourceId: string;
  startedAt: Date;
  finishedAt: Date;
  httpStatus: number | null;
  itemsSeen: number;
  itemsNew: number;
  errorKind: FetchErrorKind | null;
  error: string | null;
  jobId: string;
}

/** Append-only: there is no update and no delete (a database trigger refuses them too). */
@Injectable()
export class FetchRunRepository {
  constructor(private readonly prisma: PrismaService) {}

  create(data: NewFetchRun): Promise<FetchRun> {
    return this.prisma.fetchRun.create({ data });
  }

  /** Newest first. */
  async pageForSource(sourceId: string, page = 1, limit = 20): Promise<Page<FetchRun>> {
    const where = { sourceId };
    const [items, total] = await Promise.all([
      this.prisma.fetchRun.findMany({
        where,
        orderBy: { startedAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.fetchRun.count({ where }),
    ]);
    return { items, total, page, limit };
  }

  latestForSource(sourceId: string): Promise<FetchRun | null> {
    return this.prisma.fetchRun.findFirst({ where: { sourceId }, orderBy: { startedAt: 'desc' } });
  }
}
