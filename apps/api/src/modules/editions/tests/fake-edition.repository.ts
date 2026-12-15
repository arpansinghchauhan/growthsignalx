import type { Edition } from '../../../core/database/generated/client';
import type { EditionSyncPlan } from '../repositories/edition.repository';

/** The Edition table in memory. */
export class FakeEditionRepository {
  rows: Edition[] = [];
  syncs = 0;

  async findAll() {
    return this.rows.map((row) => ({ ...row }));
  }

  async applySync({ create, update }: EditionSyncPlan) {
    this.syncs++;
    const now = new Date();
    for (const edition of create) {
      this.rows.push({
        ...edition,
        id: edition.slug,
        createdAt: now,
        updatedAt: now,
        createdBy: null,
        updatedBy: null,
      });
    }
    for (const edition of update) {
      Object.assign(
        this.rows.find((row) => row.slug === edition.slug)!,
        edition,
      );
    }
  }
}
