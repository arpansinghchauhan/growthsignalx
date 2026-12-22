import { Inject, Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type {
  HealthAlert,
  HealthAlertKind,
  HealthAlertSeverity,
} from '../../../core/database/generated/client';
import { TranslationService } from '../../../core/i18n/translation.service';
import { istDate } from '../../../shared/utils/dates';
import { AlertOpenedEvent, AlertResolvedEvent } from '../events/monitoring-events';
import { HealthAlertRepository } from '../repositories/health-alert.repository';
import { SnapshotRepository } from '../repositories/snapshot.repository';
import { asJson, detailsOf, modifyAlert } from './alert-details';
import { evaluate, Finding, Snapshot, sourceFindings } from './checks';
import { MONITORING_CONFIG, MonitoringConfig } from './monitoring-config';
import { NotificationService } from './notification.service';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** What a failed fetch can raise at once; the other rules wait for the next check. */
const FAST_KINDS: ReadonlySet<HealthAlertKind> = new Set([
  'source_failing',
  'source_tls',
  'source_blocked',
]);
const keyOf = (kind: HealthAlertKind, sourceId: string | null) => `${kind}:${sourceId ?? ''}`;
const worse = (a: HealthAlertSeverity, b: HealthAlertSeverity) =>
  a === 'critical' || b === 'critical' ? 'critical' : 'warning';

export interface CheckResult {
  opened: number;
  repeated: number;
  resolved: number;
  notified: number;
}

/** Keeps the stored alerts in step with the conditions that hold (Feature007 §§3-4). */
@Injectable()
export class MonitoringService {
  private readonly logger = new Logger(MonitoringService.name);

  constructor(
    private readonly snapshots: SnapshotRepository,
    private readonly alerts: HealthAlertRepository,
    private readonly notifications: NotificationService,
    private readonly texts: TranslationService,
    private readonly events: EventEmitter2,
    @Inject(MONITORING_CONFIG) private readonly config: MonitoringConfig,
  ) {}

  /** The `monitoring.check` pass: raise what holds, resolve what cleared, notify. */
  async runChecks(now = new Date()): Promise<CheckResult> {
    const { findings, held } = evaluate(await this.snapshot(now), now, this.config);
    const result: CheckResult = { opened: 0, repeated: 0, resolved: 0, notified: 0 };
    for (const finding of findings) result[await this.raise(finding, now)]++;

    const holding = new Set(findings.map((f) => keyOf(f.kind, f.sourceId)));
    for (const alert of await this.alerts.findUnresolved()) {
      if (holding.has(keyOf(alert.kind, alert.sourceId)) || held.includes(alert.kind)) continue;
      // Seen after this pass read the system (a fetch failed meanwhile): the next pass judges it.
      if (alert.lastSeenAt > now) continue;
      if (await this.resolve(alert.id, now)) result.resolved++;
    }
    result.notified = await this.notifications.dispatch(now);
    this.logger.log({ message: 'health check done', ...result });
    return result;
  }

  /** The fast path: a fetch failed, so look at that source without waiting for the next check. */
  async checkSource(sourceId: string, now = new Date()): Promise<void> {
    const [source] = await this.snapshots.sources({ id: sourceId });
    if (!source) return;
    const urgent = sourceFindings(source, now, this.config).filter((f) => FAST_KINDS.has(f.kind));
    if (urgent.length === 0) return;
    for (const finding of urgent) await this.raise(finding, now);
    await this.notifications.dispatch(now);
  }

  private async snapshot(now: Date): Promise<Snapshot> {
    const ago = (ms: number) => new Date(now.getTime() - ms);
    const { queueBacklog, aiFailures, reviewBacklog } = this.config;
    const [sources, stalePendingJobs, ai, review, checklistMissing, draftDeadlines] =
      await Promise.all([
        this.snapshots.sources(),
        this.snapshots.stalePendingJobs(ago(queueBacklog.minutes * 60_000)),
        this.snapshots.aiOutcomes(ago(aiFailures.windowHours * HOUR_MS)),
        this.snapshots.reviewBacklog(
          ago(reviewBacklog.fastHours * HOUR_MS),
          ago(reviewBacklog.anyDays * DAY_MS),
        ),
        this.snapshots.checklistMissing(istDate(now)),
        this.snapshots.draftDeadlines(),
      ]);
    return { sources, stalePendingJobs, ai, review, checklistMissing, draftDeadlines };
  }

  /** Opens the alert, or counts another occurrence on the unresolved one. */
  private async raise(finding: Finding, now: Date): Promise<'opened' | 'repeated'> {
    const message = this.texts.t(`alerts.${finding.kind}`, { params: finding.params });
    let existing: HealthAlert | null = await this.alerts.findUnresolvedFor(
      finding.kind,
      finding.sourceId,
    );
    if (!existing) {
      const created = await this.alerts.create({
        kind: finding.kind,
        sourceId: finding.sourceId,
        severity: finding.severity,
        message,
        details: asJson(finding.details),
        at: now,
      });
      if (created) {
        const event = new AlertOpenedEvent(created.id);
        this.events.emit(event.name, event);
        return 'opened';
      }
      // Another run opened it between the read and the write.
      existing = await this.alerts.findUnresolvedFor(finding.kind, finding.sourceId);
      if (!existing) return 'repeated';
    }
    await modifyAlert(this.alerts, existing.id, (current) => ({
      occurrences: { increment: 1 },
      lastSeenAt: now,
      severity: worse(current.severity, finding.severity),
      message,
      details: asJson({ ...detailsOf(current), ...finding.details }),
    }));
    return 'repeated';
  }

  private async resolve(id: string, now: Date): Promise<boolean> {
    const done = await modifyAlert(this.alerts, id, (current) =>
      current.status === 'resolved' ? null : { status: 'resolved', resolvedAt: now },
    );
    if (!done) return false;
    const event = new AlertResolvedEvent(id);
    this.events.emit(event.name, event);
    return true;
  }
}
