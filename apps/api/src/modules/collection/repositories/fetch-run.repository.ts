import { Injectable } from '@nestjs/common';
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
}
