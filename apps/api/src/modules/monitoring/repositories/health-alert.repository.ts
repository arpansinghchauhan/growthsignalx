import { Injectable } from '@nestjs/common';
import type {
  HealthAlert,
  HealthAlertKind,
  HealthAlertSeverity,
  HealthAlertStatus,
  Prisma,
} from '../../../core/database/generated/client';
import { PrismaService } from '../../../core/database/prisma.service';

/** Recorded as createdBy/updatedBy on rows the checks write. */
export const MONITORING_ACTOR = 'system:monitoring';

export type AlertWithSource = HealthAlert & {
  source: { key: string; name: string; cityId: string | null } | null;
};

export interface NewAlert {
  kind: HealthAlertKind;
  sourceId: string | null;
  severity: HealthAlertSeverity;
  message: string;
  details: Prisma.InputJsonValue;
  at: Date;
}

export type AlertChanges = Prisma.HealthAlertUpdateManyMutationInput;

export interface AlertFilter {
  /** Cities whose source alerts are visible; `null` = all. Alerts without a city are always visible. */
  visibleCityIds: string[] | null;
  cityId?: string;
  status?: HealthAlertStatus;
  kind?: HealthAlertKind;
  sourceKey?: string;
}

const withSource = { source: { select: { key: true, name: true, cityId: true } } } as const;

function inCities(cityIds: string[]): Prisma.HealthAlertWhereInput {
  return {
    OR: [{ sourceId: null }, { source: { OR: [{ cityId: null }, { cityId: { in: cityIds } }] } }],
  };
}

function whereOf(filter: AlertFilter): Prisma.HealthAlertWhereInput {
  const and: Prisma.HealthAlertWhereInput[] = [{ deletedAt: null }];
  if (filter.visibleCityIds) and.push(inCities(filter.visibleCityIds));
  if (filter.cityId) and.push(inCities([filter.cityId]));
  if (filter.status) and.push({ status: filter.status });
  if (filter.kind) and.push({ kind: filter.kind });
  if (filter.sourceKey) and.push({ source: { key: filter.sourceKey } });
  return { AND: and };
}

@Injectable()
export class HealthAlertRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Every unresolved alert, deleted ones included: they still hold the unique slot. */
  findUnresolved(): Promise<AlertWithSource[]> {
    return this.prisma.healthAlert.findMany({
      where: { status: { not: 'resolved' } },
      include: withSource,
      orderBy: [{ severity: 'desc' }, { firstSeenAt: 'asc' }],
    });
  }

  findUnresolvedFor(kind: HealthAlertKind, sourceId: string | null): Promise<HealthAlert | null> {
    return this.prisma.healthAlert.findFirst({
      where: { kind, sourceId, status: { not: 'resolved' } },
    });
  }

  findById(id: string): Promise<AlertWithSource | null> {
    return this.prisma.healthAlert.findFirst({
      where: { id, deletedAt: null },
      include: withSource,
    });
  }

  /** Returns null when an unresolved alert for this (kind, source) already exists. */
  async create({ at, ...alert }: NewAlert): Promise<HealthAlert | null> {
    try {
      return await this.prisma.healthAlert.create({
        data: {
          ...alert,
          firstSeenAt: at,
          lastSeenAt: at,
          createdBy: MONITORING_ACTOR,
          updatedBy: MONITORING_ACTOR,
        },
      });
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') return null;
      throw error;
    }
  }

  /** Writes only if the row is as it was read. False means someone else changed it first. */
  async updateIfUnchanged(
    row: Pick<HealthAlert, 'id' | 'updatedAt'>,
    changes: AlertChanges,
  ): Promise<boolean> {
    const { count } = await this.prisma.healthAlert.updateMany({
      where: { id: row.id, updatedAt: row.updatedAt },
      data: { updatedBy: MONITORING_ACTOR, ...changes },
    });
    return count === 1;
  }

  async list(
    filter: AlertFilter,
    page: number,
    limit: number,
  ): Promise<{ items: AlertWithSource[]; total: number }> {
    const where = whereOf(filter);
    const [items, total] = await Promise.all([
      this.prisma.healthAlert.findMany({
        where,
        include: withSource,
        orderBy: [{ lastSeenAt: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.healthAlert.count({ where }),
    ]);
    return { items, total };
  }

  async counts(
    filter: AlertFilter,
  ): Promise<{ status: HealthAlertStatus; severity: HealthAlertSeverity; count: number }[]> {
    const rows = await this.prisma.healthAlert.groupBy({
      by: ['status', 'severity'],
      where: whereOf(filter),
      _count: { _all: true },
    });
    return rows.map((row) => ({
      status: row.status,
      severity: row.severity,
      count: row._count._all,
    }));
  }
}
