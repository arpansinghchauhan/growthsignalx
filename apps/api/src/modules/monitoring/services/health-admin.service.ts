import { Inject, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../../core/auth/auth-user';
import { CITY_ACCESS, CityAccess } from '../../../core/auth/city-scope';
import { AppException } from '../../../core/exceptions/app.exception';
import { AuditService } from '../../audit/services/audit.service';
import { CitiesService } from '../../cities/services/cities.service';
import {
  AlertCountsDto,
  HealthAlertDto,
  HealthAlertPageDto,
  HealthCityDto,
  HealthSummaryDto,
  HealthSummaryQueryDto,
  ListAlertsQueryDto,
  TestNotificationDto,
} from '../dto/health.dto';
import { AlertWithSource, HealthAlertRepository } from '../repositories/health-alert.repository';
import { SnapshotRepository } from '../repositories/snapshot.repository';
import { modifyAlert } from './alert-details';
import { MONITORING_CONFIG, MonitoringConfig } from './monitoring-config';
import { NotificationService } from './notification.service';

const HOUR_MS = 3_600_000;

function toDto(alert: AlertWithSource): HealthAlertDto {
  return {
    id: alert.id,
    kind: alert.kind,
    severity: alert.severity,
    status: alert.status,
    sourceKey: alert.source?.key ?? null,
    message: alert.message,
    firstSeenAt: alert.firstSeenAt.toISOString(),
    lastSeenAt: alert.lastSeenAt.toISOString(),
    occurrences: alert.occurrences,
    acknowledgedAt: alert.acknowledgedAt?.toISOString() ?? null,
    resolvedAt: alert.resolvedAt?.toISOString() ?? null,
  };
}

/** The health dashboard (Feature007 §§6, 8). A user sees their cities plus state and national items. */
@Injectable()
export class HealthAdminService {
  constructor(
    private readonly alerts: HealthAlertRepository,
    private readonly snapshots: SnapshotRepository,
    private readonly notifications: NotificationService,
    private readonly cities: CitiesService,
    private readonly audit: AuditService,
    @Inject(CITY_ACCESS) private readonly access: CityAccess,
    @Inject(MONITORING_CONFIG) private readonly config: MonitoringConfig,
  ) {}

  async summary(
    user: AuthUser,
    query: HealthSummaryQueryDto,
    now = new Date(),
  ): Promise<HealthSummaryDto> {
    const visible = await this.access.visibleCityIds(user);
    const scope = query.city ? [query.city] : visible;
    const { fastHours, anyDays } = this.config.reviewBacklog;
    const [counts, sources, queueDepth, review, cities] = await Promise.all([
      this.alerts.counts({ visibleCityIds: visible, cityId: query.city }),
      this.snapshots.sources({ cityIds: scope }),
      this.snapshots.queueDepth(),
      this.snapshots.reviewBacklog(
        new Date(now.getTime() - fastHours * HOUR_MS),
        new Date(now.getTime() - anyDays * 24 * HOUR_MS),
        scope,
      ),
      this.cityOptions(visible),
    ]);

    const totals: AlertCountsDto = {
      open: 0,
      acknowledged: 0,
      resolved: 0,
      critical: 0,
      warning: 0,
    };
    for (const { status, severity, count } of counts) {
      totals[status] += count;
      if (status !== 'resolved') totals[severity] += count;
    }
    return {
      alerts: totals,
      sources: sources.map((source) => ({
        key: source.key,
        name: source.name,
        status: source.status,
        lastSuccessAt: source.lastSuccessAt?.toISOString() ?? null,
        lastNewItemAt: source.lastNewItemAt?.toISOString() ?? null,
        failures: source.consecutiveFailures,
      })),
      queueDepth,
      review: {
        fastOverdue: review.fastOverdue,
        oldOverdue: review.oldOverdue,
        fastWaitMinutes: review.oldestFastAt
          ? Math.max(0, Math.floor((now.getTime() - review.oldestFastAt.getTime()) / 60_000))
          : null,
      },
      cities,
    };
  }

  async list(user: AuthUser, query: ListAlertsQueryDto): Promise<HealthAlertPageDto> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const { items, total } = await this.alerts.list(
      {
        visibleCityIds: await this.access.visibleCityIds(user),
        cityId: query.city,
        status: query.status,
        kind: query.kind,
        sourceKey: query.source,
      },
      page,
      limit,
    );
    return { items: items.map(toDto), total, page, limit };
  }

  /** Marks an open alert as seen. Repeating it changes nothing. */
  async acknowledge(user: AuthUser, id: string, now = new Date()): Promise<HealthAlertDto> {
    const alert = await this.find(id);
    await this.access.assertAllowed(user, alert.source?.cityId ?? null);
    const written = await modifyAlert(this.alerts, id, (current) =>
      current.status === 'open'
        ? {
            status: 'acknowledged',
            acknowledgedBy: user.id,
            acknowledgedAt: now,
            updatedBy: user.id,
          }
        : null,
    );
    const stored = await this.find(id);
    if (!written && stored.status === 'resolved') {
      throw new AppException('ALERT_RESOLVED', 'The alert is already resolved', 409);
    }
    if (!written && stored.status === 'open') {
      throw new AppException('ALERT_CHANGED', 'The alert changed; try again', 409);
    }
    this.audit.capture({
      entityType: 'HealthAlert',
      entityId: id,
      before: { status: alert.status },
      after: { status: stored.status },
    });
    return toDto(stored);
  }

  async testNotification(): Promise<TestNotificationDto> {
    const channels = await this.notifications.test();
    if (channels.length === 0) {
      throw new AppException(
        'NOTIFICATIONS_NOT_CONFIGURED',
        'No notification channel is configured',
        409,
      );
    }
    return { channels };
  }

  private async find(id: string): Promise<AlertWithSource> {
    const alert = await this.alerts.findById(id);
    if (!alert) throw new AppException('ALERT_NOT_FOUND', 'Alert not found', 404);
    return alert;
  }

  private async cityOptions(visible: string[] | null): Promise<HealthCityDto[]> {
    const all = await this.cities.list();
    const ids = await this.cities.idsBySlugs(all.map((city) => city.slug));
    return all.flatMap(({ slug, nameHi, nameEn }) => {
      const id = ids.get(slug);
      return id && (!visible || visible.includes(id)) ? [{ id, nameHi, nameEn }] : [];
    });
  }
}
