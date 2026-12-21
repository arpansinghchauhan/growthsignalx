import { Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import type { AuthUser } from '../../../core/auth/auth-user';
import { CITY_ACCESS, CityAccess } from '../../../core/auth/city-scope';
import { AppConfig } from '../../../core/config/app-config';
import { APP_CONFIG } from '../../../core/config/config.module';
import type { ChecklistItem, ChecklistTick } from '../../../core/database/generated/client';
import { AppException } from '../../../core/exceptions/app.exception';
import { matchesConfig } from '../../../shared/utils/config-sync';
import { daysBetween, istDate } from '../../../shared/utils/dates';
import { AuditService } from '../../audit/services/audit.service';
import { CitiesService } from '../../cities/services/cities.service';
import { ChecklistItemDto, ChecklistTodayDto, TickStateDto } from '../dto/checklist.dto';
import { ChecklistRepository, ChecklistSyncPlan } from '../repositories/checklist.repository';
import { loadChecklistConfigs } from './checklist-config';

export const WEEKLY_OVERDUE_DAYS = 7;

/** `Date` columns come back as UTC midnight of the stored calendar day. */
const calendarDay = (date: Date): string => date.toISOString().slice(0, 10);

function toTickState(tick: ChecklistTick): TickStateDto {
  return {
    date: calendarDay(tick.date),
    tickedBy: tick.tickedBy,
    note: tick.note,
    tickedAt: tick.createdAt.toISOString(),
  };
}

/** A weekly line is overdue 7 days after its last tick, or after it was added if never ticked. */
function isOverdue(item: ChecklistItem, last: ChecklistTick | undefined, today: string): boolean {
  if (item.frequency !== 'weekly') return false;
  const since = last ? calendarDay(last.date) : istDate(item.createdAt);
  return daysBetween(since, today) >= WEEKLY_OVERDUE_DAYS;
}

/** The editor's morning checklist (Feature005 §§3, 8). Every day is a calendar day in IST. */
@Injectable()
export class ChecklistService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ChecklistService.name);

  constructor(
    private readonly repository: ChecklistRepository,
    private readonly cities: CitiesService,
    private readonly audit: AuditService,
    @Inject(CITY_ACCESS) private readonly access: CityAccess,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.syncFromConfig();
  }

  /** Makes ChecklistItem match the checklist.yaml files. All files are read before any write. */
  async syncFromConfig(): Promise<void> {
    const configured = loadChecklistConfigs(this.config.configDir);
    const slugs = [...new Set(configured.map((line) => line.citySlug))];
    const cityIds = await this.cities.idsBySlugs(slugs);
    const missing = slugs.filter((slug) => !cityIds.has(slug));
    if (missing.length > 0) {
      throw new Error(`Checklists refer to cities that are not synced: ${missing.join(', ')}`);
    }

    const rows = await this.repository.findAllForSync();
    const byKey = new Map(rows.map((row) => [`${row.cityId}:${row.key}`, row]));
    const plan: ChecklistSyncPlan = { create: [], update: [], remove: [] };
    const wantedKeys = new Set<string>();
    for (const { citySlug, ...values } of configured) {
      const line = { ...values, cityId: cityIds.get(citySlug)! };
      const id = `${line.cityId}:${line.key}`;
      wantedKeys.add(id);
      const row = byKey.get(id);
      if (!row) plan.create.push(line);
      else if (row.deletedAt || !matchesConfig(row, line)) plan.update.push(line);
    }
    plan.remove = rows
      .filter((row) => !row.deletedAt && !wantedKeys.has(`${row.cityId}:${row.key}`))
      .map((row) => row.id);

    if (plan.create.length || plan.update.length || plan.remove.length) {
      await this.repository.applySync(plan);
    }
    this.logger.log(
      `Checklist synced: ${configured.length} in config, ${plan.create.length} added, ` +
        `${plan.update.length} updated, ${plan.remove.length} removed`,
    );
  }

  async today(user: AuthUser, now = new Date()): Promise<ChecklistTodayDto> {
    const date = istDate(now);
    const items = await this.repository.findLive(await this.access.visibleCityIds(user));
    const ticks = await this.repository.latestTicks(items.map((item) => item.id));
    const latest = new Map(ticks.map((tick) => [tick.itemId, tick]));
    return { date, items: items.map((item) => this.toDto(item, latest.get(item.id), date)) };
  }

  /** Ticks today. A second tick the same day changes nothing and returns the first. */
  async tick(
    user: AuthUser,
    itemId: string,
    note: string | undefined,
    now = new Date(),
  ): Promise<ChecklistItemDto> {
    const item = await this.repository.findById(itemId);
    if (!item) {
      throw new AppException('CHECKLIST_ITEM_NOT_FOUND', 'Checklist item not found', 404);
    }
    await this.access.assertAllowed(user, item.cityId);
    const date = istDate(now);
    const { tick, created } = await this.repository.tick({
      itemId,
      date: new Date(`${date}T00:00:00Z`),
      tickedBy: user.id,
      note: note ?? null,
    });
    if (created) {
      this.audit.capture({
        entityType: 'ChecklistItem',
        entityId: itemId,
        after: toTickState(tick),
      });
    }
    return this.toDto(item, tick, date);
  }

  private toDto(item: ChecklistItem, last: ChecklistTick | undefined, today: string) {
    return {
      id: item.id,
      cityId: item.cityId,
      key: item.key,
      labelHi: item.labelHi,
      labelEn: item.labelEn,
      url: item.url,
      sourceKey: item.sourceKey,
      frequency: item.frequency,
      today: last && calendarDay(last.date) === today ? toTickState(last) : null,
      lastTickedOn: last ? calendarDay(last.date) : null,
      overdue: isOverdue(item, last, today),
    };
  }
}
