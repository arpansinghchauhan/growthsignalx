import type { Source } from '../../../core/database/generated/client';
import type { SourceSyncPlan } from '../repositories/source.repository';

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
        createdBy: null,
        updatedBy: null,
        deletedAt: null,
      });
    }
    for (const source of update) {
      Object.assign(
        this.rows.find((row) => row.key === source.key)!,
        source,
      );
    }
    for (const row of this.rows) {
      if (pause.includes(row.key) && row.status !== 'paused') row.status = 'paused';
    }
  }
}
