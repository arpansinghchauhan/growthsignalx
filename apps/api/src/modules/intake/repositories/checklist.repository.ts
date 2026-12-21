import { Injectable } from '@nestjs/common';
import type { ChecklistItem, ChecklistTick } from '../../../core/database/generated/client';
import { PrismaService } from '../../../core/database/prisma.service';
import type { ChecklistValues } from '../services/checklist-config';

/** Recorded as createdBy/updatedBy on rows the config sync writes. */
export const CHECKLIST_SYNC_ACTOR = 'system:checklist-sync';

export type ChecklistRowValues = Omit<ChecklistValues, 'citySlug'> & { cityId: string };

export interface ChecklistSyncPlan {
  create: ChecklistRowValues[];
  /** Changed lines, and removed lines that came back. */
  update: ChecklistRowValues[];
  /** Ids of lines that left the config: hidden, never dropped, because ticks reference them. */
  remove: string[];
}

@Injectable()
export class ChecklistRepository {
  constructor(private readonly prisma: PrismaService) {}

  findAllForSync(): Promise<ChecklistItem[]> {
    return this.prisma.checklistItem.findMany();
  }

  /** `skipDuplicates` lets a second booting process lose the create race without an error. */
  async applySync({ create, update, remove }: ChecklistSyncPlan): Promise<void> {
    const actor = CHECKLIST_SYNC_ACTOR;
    await this.prisma.$transaction([
      this.prisma.checklistItem.createMany({
        data: create.map((row) => ({ ...row, createdBy: actor, updatedBy: actor })),
        skipDuplicates: true,
      }),
      ...update.map(({ cityId, key, ...values }) =>
        this.prisma.checklistItem.update({
          where: { cityId_key: { cityId, key } },
          data: { ...values, deletedAt: null, updatedBy: actor },
        }),
      ),
      this.prisma.checklistItem.updateMany({
        where: { id: { in: remove } },
        data: { deletedAt: new Date(), updatedBy: actor },
      }),
    ]);
  }

  /** Live lines of the given cities (`null` = every city). */
  findLive(cityIds: string[] | null): Promise<ChecklistItem[]> {
    return this.prisma.checklistItem.findMany({
      where: { deletedAt: null, ...(cityIds ? { cityId: { in: cityIds } } : {}) },
      orderBy: [{ cityId: 'asc' }, { sortOrder: 'asc' }],
    });
  }

  findById(id: string): Promise<ChecklistItem | null> {
    return this.prisma.checklistItem.findFirst({ where: { id, deletedAt: null } });
  }

  /** The newest tick of each given line. */
  latestTicks(itemIds: string[]): Promise<ChecklistTick[]> {
    return this.prisma.checklistTick.findMany({
      where: { itemId: { in: itemIds } },
      orderBy: [{ itemId: 'asc' }, { date: 'desc' }],
      distinct: ['itemId'],
    });
  }

  /** One tick per line and day; the first one stays. Returns the stored tick. */
  async tick(data: {
    itemId: string;
    date: Date;
    tickedBy: string;
    note: string | null;
  }): Promise<{ tick: ChecklistTick; created: boolean }> {
    const { count } = await this.prisma.checklistTick.createMany({
      data: [data],
      skipDuplicates: true,
    });
    const tick = await this.prisma.checklistTick.findUniqueOrThrow({
      where: { itemId_date: { itemId: data.itemId, date: data.date } },
    });
    return { tick, created: count === 1 };
  }
}
