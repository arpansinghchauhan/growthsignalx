import { Inject, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../../core/auth/auth-user';
import { CITY_ACCESS, type CityAccess } from '../../../core/auth/city-scope';
import { AppException } from '../../../core/exceptions/app.exception';
import {
  REVIEWABLE,
  ReviewRepository,
  type LockRequest,
  type ReviewRecord,
  type WriteResult,
} from '../repositories/review.repository';

export const LOCK_MINUTES = 30;

/**
 * What every review write needs before it touches a record: the city rule, the lock request and the
 * reason a lock was refused. Shared by the field edits and the edition copies.
 */
@Injectable()
export class RecordAccess {
  constructor(
    private readonly records: ReviewRepository,
    @Inject(CITY_ACCESS) private readonly cities: CityAccess,
  ) {}

  async load(id: string): Promise<ReviewRecord> {
    const record = await this.records.find(id);
    if (!record) throw new AppException('NOT_FOUND', 'Record not found', 404, { id });
    return record;
  }

  /** Loads the record and applies the city rule (state and national records are open to all). */
  async allowed(user: AuthUser, id: string): Promise<ReviewRecord> {
    const record = await this.load(id);
    if (record.scope === 'up_state' || record.scope === 'national') return record;
    const visible = await this.cities.visibleCityIds(user);
    if (visible === null) return record;
    const own = record.cities.length
      ? record.cities.map((row) => row.cityId)
      : record.sources.flatMap((row) => (row.source.cityId ? [row.source.cityId] : []));
    if (!own.some((cityId) => visible.includes(cityId))) {
      throw new AppException('CITY_FORBIDDEN', 'This record belongs to another city', 403);
    }
    return record;
  }

  lockRequest(user: AuthUser, recordId: string, revision?: string): LockRequest {
    const now = new Date();
    return {
      recordId,
      userId: user.id,
      now,
      until: new Date(now.getTime() + LOCK_MINUTES * 60_000),
      seen: revision ? new Date(revision) : undefined,
    };
  }

  async check(request: LockRequest, result: WriteResult): Promise<void> {
    if (result === 'refused') await this.refuse(request);
    if (result === 'no_evidence') {
      throw new AppException('EVIDENCE_REQUIRED', 'This field has no evidence to verify', 400);
    }
  }

  /** Says why the lock could not be taken. */
  async refuse({ recordId, userId, now }: LockRequest): Promise<never> {
    const record = await this.load(recordId);
    if (!(REVIEWABLE as readonly string[]).includes(record.lifecycle)) {
      throw new AppException('RECORD_INVALID_TRANSITION', 'This record is not in review', 409, {
        lifecycle: record.lifecycle,
      });
    }
    const held = record.lockedBy && record.lockedUntil && record.lockedUntil > now;
    if (!held || record.lockedBy === userId) {
      throw new AppException('RECORD_CHANGED', 'The record changed since it was loaded', 409);
    }
    const names = await this.records.userNames(record.lockedBy ? [record.lockedBy] : []);
    throw new AppException('RECORD_LOCKED', 'Another editor is working on this record', 409, {
      lockedBy: record.lockedBy ? (names.get(record.lockedBy) ?? null) : null,
      lockedUntil: record.lockedUntil?.toISOString() ?? null,
    });
  }
}
