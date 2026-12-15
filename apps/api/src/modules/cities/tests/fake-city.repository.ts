import type { City } from '../../../core/database/generated/client';
import type { CitySyncPlan } from '../repositories/city.repository';

/** The City table in memory, with the behaviour of CityRepository. */
export class FakeCityRepository {
  rows: City[] = [];
  syncs = 0;

  async findAllForSync() {
    return this.rows.map((row) => ({ ...row }));
  }

  async findAllOrdered() {
    return this.rows
      .filter((row) => !row.deletedAt)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.slug.localeCompare(b.slug));
  }

  async applySync({ create, update, remove }: CitySyncPlan) {
    this.syncs++;
    const now = new Date();
    for (const city of create) {
      this.rows.push({
        ...city,
        id: city.slug,
        createdAt: now,
        updatedAt: now,
        createdBy: null,
        updatedBy: null,
        deletedAt: null,
      });
    }
    for (const city of update) {
      Object.assign(
        this.rows.find((row) => row.slug === city.slug)!,
        city,
        { deletedAt: null },
      );
    }
    for (const row of this.rows) if (remove.includes(row.slug)) row.deletedAt = now;
  }
}
