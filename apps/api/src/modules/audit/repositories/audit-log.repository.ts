import { Injectable } from '@nestjs/common';
import type { AuditLog, Prisma } from '../../../core/database/generated/client';
import type { Page } from '../../../core/database/base.repository';
import { PrismaService } from '../../../core/database/prisma.service';

export interface NewAuditEntry {
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  before: Prisma.InputJsonValue | null;
  after: Prisma.InputJsonValue | null;
  requestId: string;
  ip: string | null;
}

export interface AuditFilter {
  entityType?: string;
  entityId?: string;
  actorId?: string;
  from?: Date;
  to?: Date;
  page: number;
  limit: number;
}

/** The audit log has no update and no delete, here or in the database (it is append-only). */
@Injectable()
export class AuditLogRepository {
  constructor(private readonly prisma: PrismaService) {}

  async create(entry: NewAuditEntry): Promise<AuditLog> {
    return this.prisma.auditLog.create({
      data: {
        ...entry,
        // A JSON column stores SQL NULL through `Prisma.DbNull`, not through a JS null.
        before: entry.before ?? undefined,
        after: entry.after ?? undefined,
      },
    });
  }

  /** Newest first. */
  async search(filter: AuditFilter): Promise<Page<AuditLog>> {
    const where: Prisma.AuditLogWhereInput = {
      entityType: filter.entityType,
      entityId: filter.entityId,
      actorId: filter.actorId,
      createdAt: filter.from || filter.to ? { gte: filter.from, lte: filter.to } : undefined,
    };
    const [items, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (filter.page - 1) * filter.limit,
        take: filter.limit,
      }),
      this.prisma.auditLog.count({ where }),
    ]);
    return { items, total, page: filter.page, limit: filter.limit };
  }
}
