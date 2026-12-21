import type {
  ChecklistItem,
  ChecklistTick,
  Document,
  IntakeItem,
} from '../../../core/database/generated/client';
import type { NewDocument } from '../../collection/repositories/document.repository';
import type { NewSubmittedIntake } from '../../processing/repositories/intake-item.repository';
import type { ChecklistSyncPlan } from '../repositories/checklist.repository';

export class FakeDocuments {
  rows: Document[] = [];
  marked: string[] = [];
  async createIfNew(data: NewDocument) {
    if (await this.findByOriginAndSha(data.originUrl, data.sha256)) return false;
    this.rows.push({ ...data } as unknown as Document);
    return true;
  }
  async findByOriginAndSha(originUrl: string, sha256: string) {
    return this.rows.find((r) => r.originUrl === originUrl && r.sha256 === sha256) ?? null;
  }
  async markContainsPersonalData(id: string) {
    this.marked.push(id);
  }
}

export class FakeIntake {
  rows: IntakeItem[] = [];
  async createSubmitted(data: NewSubmittedIntake) {
    if (data.documentId && (await this.findByDocumentId(data.documentId))) return false;
    this.rows.push({
      documentId: null,
      screenshotKey: null,
      status: 'new',
      error: null,
      ...data,
    } as unknown as IntakeItem);
    return true;
  }
  async findById(id: string) {
    return this.rows.find((r) => r.id === id) ?? null;
  }
  async findByDocumentId(documentId: string) {
    return this.rows.find((r) => r.documentId === documentId) ?? null;
  }
  async update(id: string, data: Partial<IntakeItem>) {
    Object.assign(
      this.rows.find((r) => r.id === id)!,
      data,
    );
  }
}

export class FakeChecklist {
  items: ChecklistItem[] = [];
  ticks: ChecklistTick[] = [];
  plans: ChecklistSyncPlan[] = [];
  async findAllForSync() {
    return this.items;
  }
  async applySync(plan: ChecklistSyncPlan) {
    this.plans.push(plan);
  }
  async findLive(cityIds: string[] | null) {
    return this.items.filter((i) => !i.deletedAt && (!cityIds || cityIds.includes(i.cityId)));
  }
  async findById(id: string) {
    return this.items.find((i) => i.id === id && !i.deletedAt) ?? null;
  }
  async latestTicks(itemIds: string[]) {
    const newest = [...this.ticks].sort((a, b) => b.date.getTime() - a.date.getTime());
    return itemIds.flatMap((id) => newest.find((t) => t.itemId === id) ?? []);
  }
  async tick(data: { itemId: string; date: Date; tickedBy: string; note: string | null }) {
    const found = this.ticks.find(
      (t) => t.itemId === data.itemId && t.date.getTime() === data.date.getTime(),
    );
    if (found) return { tick: found, created: false };
    const tick = { id: `t${this.ticks.length}`, createdAt: new Date(), ...data };
    this.ticks.push(tick);
    return { tick, created: true };
  }
}

export function checklistItem(overrides: Partial<ChecklistItem>): ChecklistItem {
  return {
    id: '33333333-3333-4333-8333-333333333333',
    cityId: 'city-1',
    key: 'line',
    labelHi: 'पंक्ति',
    labelEn: 'Line',
    url: null,
    sourceKey: null,
    frequency: 'daily',
    sortOrder: 0,
    createdAt: new Date('2026-12-01T00:00:00Z'),
    updatedAt: new Date('2026-12-01T00:00:00Z'),
    createdBy: null,
    updatedBy: null,
    deletedAt: null,
    ...overrides,
  };
}
