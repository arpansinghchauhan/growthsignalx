import type { FetchRun, Source } from '../../../core/database/generated/client';
import {
  SOURCE_SYNC_ACTOR,
  type RecordedRun,
  type RunOutcome,
  type SourceSyncPlan,
} from '../repositories/source.repository';
import type { NewFetchRun } from '../repositories/fetch-run.repository';

/** The Source table in memory, with the behaviour of SourceRepository. */
export class FakeSourceRepository {
  rows: Source[] = [];
  syncs = 0;

  async findAllForSync() {
    return this.rows.map((row) => ({ ...row }));
  }

  async applySync({ create, update, pause }: SourceSyncPlan) {
    this.syncs++;
    const now = new Date();
    for (const source of create) {
      this.rows.push({
        ...source,
        id: source.key,
        status: 'active',
        consecutiveFailures: 0,
        lastSuccessAt: null,
        lastNewItemAt: null,
        createdAt: now,
        updatedAt: now,
        createdBy: SOURCE_SYNC_ACTOR,
        updatedBy: SOURCE_SYNC_ACTOR,
        deletedAt: null,
      });
    }
    for (const source of update) {
      Object.assign(
        this.rows.find((row) => row.key === source.key)!,
        source,
        {
          updatedBy: SOURCE_SYNC_ACTOR,
        },
      );
    }
    for (const row of this.rows) {
      if (pause.includes(row.key) && row.status !== 'paused') {
        row.status = 'paused';
        row.updatedBy = SOURCE_SYNC_ACTOR;
      }
    }
  }

  async findByKey(key: string) {
    const row = this.rows.find((r) => r.key === key && r.deletedAt === null);
    return row ? { ...row } : null;
  }

  /** Set by the harness so a recorded run lands in the same place as in the real transaction. */
  runs: { create(data: NewFetchRun): Promise<FetchRun> } | undefined;

  async recordRun(outcome: RunOutcome, run: NewFetchRun): Promise<RecordedRun> {
    const { sourceId, at, succeeded, newItems } = outcome;
    const created = await this.runs!.create(run);
    const row = this.rows.find((r) => r.id === sourceId)!;
    if (succeeded) {
      row.consecutiveFailures = 0;
      row.lastSuccessAt = at;
      if (newItems > 0) row.lastNewItemAt = at;
    } else {
      row.consecutiveFailures += 1;
    }
    const wasStatus = row.status;
    const unavailable =
      !succeeded && (outcome.stopsRun || row.consecutiveFailures >= outcome.failureLimit);
    if (row.status !== 'paused') {
      if (unavailable) row.status = 'unavailable';
      else if (succeeded && row.status === 'unavailable') row.status = 'active';
    }
    return {
      run: created,
      becameUnavailable: unavailable && wasStatus !== 'unavailable' && wasStatus !== 'paused',
    };
  }
}
