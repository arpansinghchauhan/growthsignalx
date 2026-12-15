import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { RequestContextService } from '../../../core/context/request-context.service';
import type { AuditCapture } from '../../../core/context/request-context.service';
import type { Page } from '../../../core/database/base.repository';
import type { Prisma } from '../../../core/database/generated/client';
import { AuditEntryDto, AuditQueryDto, toAuditEntryDto } from '../dto/audit.dto';
import { AuditLogRepository } from '../repositories/audit-log.repository';

export interface AuditRecord {
  /** null for the system or a job */
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
  ip?: string | null;
}

const REDACTED = '[redacted]';
/** Keys that can hold a credential. A before/after snapshot never stores their values. */
const SECRET_KEY = /secret|token|hash|^(current|new)?password$/i;
const MAX_DEPTH = 8;

/** A JSON-safe copy of a snapshot with credential-like values replaced. */
export function sanitizeSnapshot(value: unknown, depth = 0): Prisma.InputJsonValue | null {
  if (value === undefined || value === null) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (depth >= MAX_DEPTH) return REDACTED;
  if (Array.isArray(value)) return value.map((item) => sanitizeSnapshot(item, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, Prisma.InputJsonValue | null> = {};
    for (const [key, item] of Object.entries(value)) {
      if (item === undefined) continue;
      out[key] = SECRET_KEY.test(key) ? REDACTED : sanitizeSnapshot(item, depth + 1);
    }
    return out;
  }
  return null;
}

@Injectable()
export class AuditService {
  constructor(
    private readonly logs: AuditLogRepository,
    private readonly context: RequestContextService,
  ) {}

  /**
   * Writes one entry now. For changes the interceptor cannot see, such as a job moving state; the
   * interceptor itself covers every mutation under `/admin/*`, so do not also call this for those.
   */
  async record(entry: AuditRecord): Promise<void> {
    await this.logs.create({
      actorId: entry.actorId,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      before: sanitizeSnapshot(entry.before),
      after: sanitizeSnapshot(entry.after),
      requestId: this.context.get()?.requestId ?? randomUUID(),
      ip: entry.ip ?? null,
    });
  }

  /**
   * Tells the interceptor what the running request changed. A service calls it once the change is
   * made; the interceptor writes the entry when the request succeeds. Later calls add to earlier ones.
   */
  capture(details: AuditCapture): void {
    const current = this.context.get();
    if (!current) return;
    current.audit = { ...current.audit, ...details };
  }

  async search(query: AuditQueryDto): Promise<Page<AuditEntryDto>> {
    const page = await this.logs.search({
      entityType: query.entityType,
      entityId: query.entityId,
      actorId: query.actorId,
      from: query.from,
      to: query.to,
      page: query.page ?? 1,
      limit: query.limit ?? 20,
    });
    return { ...page, items: page.items.map(toAuditEntryDto) };
  }
}
