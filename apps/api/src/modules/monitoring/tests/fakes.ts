import { EventEmitter2 } from '@nestjs/event-emitter';
import { randomUUID } from 'node:crypto';
import type {
  HealthAlert,
  HealthAlertKind,
  HealthAlertSeverity,
} from '../../../core/database/generated/client';
import { TranslationService } from '../../../core/i18n/translation.service';
import type {
  AlertChanges,
  AlertFilter,
  AlertWithSource,
  NewAlert,
} from '../repositories/health-alert.repository';
import type { NotificationChannel } from '../services/channels';
import type { SourceState } from '../services/checks';
import type { MonitoringConfig } from '../services/monitoring-config';
import { MonitoringService } from '../services/monitoring.service';
import { NotificationService } from '../services/notification.service';

export const CONFIG: MonitoringConfig = {
  sourceFailures: 3,
  expiringSources: ['upsssc_notices', 'uppsc_notices'],
  expiringDeadlineHourIst: 10,
  checklistDeadlineHourIst: 11,
  summaryHourIst: 8,
  queueBacklog: { maxPending: 50, minutes: 30 },
  aiFailures: { maxRatio: 0.2, windowHours: 6, minSamples: 5 },
  reviewBacklog: { fastHours: 2, anyDays: 3 },
  deadlineWithinDays: 3,
  notifyMinIntervalHours: 6,
};

/** 12:00 IST on 22 December 2026. */
export const NOON = new Date('2026-12-22T06:30:00Z');

export function sourceState(overrides: Partial<SourceState> = {}): SourceState {
  return {
    id: 's1',
    key: 'kmc_tenders',
    name: 'KMC tenders',
    cityId: null,
    status: 'active',
    method: 'html_list',
    consecutiveFailures: 0,
    expectedMaxGapHours: null,
    lastSuccessAt: NOON,
    lastNewItemAt: NOON,
    createdAt: new Date('2026-12-01T00:00:00Z'),
    lastErrorKind: null,
    ...overrides,
  };
}

/** Behaves like the table: one unresolved row per (kind, source), compare-and-set on updatedAt. */
export class FakeAlerts {
  rows: AlertWithSource[] = [];
  private clock = 0;

  private stamp() {
    return new Date(Date.UTC(2026, 0, 1) + ++this.clock);
  }

  private copy = (row: AlertWithSource): AlertWithSource => ({ ...row });

  async findUnresolved() {
    return this.rows.filter((r) => r.status !== 'resolved').map(this.copy);
  }

  async findUnresolvedFor(kind: HealthAlertKind, sourceId: string | null) {
    const row = this.rows.find(
      (r) => r.kind === kind && r.sourceId === sourceId && r.status !== 'resolved',
    );
    return row ? this.copy(row) : null;
  }

  async findById(id: string) {
    const row = this.rows.find((r) => r.id === id && !r.deletedAt);
    return row ? this.copy(row) : null;
  }

  async create({ at, ...alert }: NewAlert): Promise<HealthAlert | null> {
    // Checked and inserted without yielding, as the unique index does it.
    const taken = this.rows.some(
      (r) => r.kind === alert.kind && r.sourceId === alert.sourceId && r.status !== 'resolved',
    );
    if (taken) return null;
    const row: AlertWithSource = {
      ...alert,
      details: alert.details as HealthAlert['details'],
      id: randomUUID(),
      source: null,
      firstSeenAt: at,
      lastSeenAt: at,
      occurrences: 1,
      status: 'open',
      acknowledgedBy: null,
      acknowledgedAt: null,
      resolvedAt: null,
      createdAt: at,
      updatedAt: this.stamp(),
      createdBy: null,
      updatedBy: null,
      deletedAt: null,
    };
    this.rows.push(row);
    return this.copy(row);
  }

  async updateIfUnchanged(read: Pick<HealthAlert, 'id' | 'updatedAt'>, changes: AlertChanges) {
    const row = this.rows.find((r) => r.id === read.id);
    if (!row || row.updatedAt.getTime() !== read.updatedAt.getTime()) return false;
    const { occurrences, ...rest } = changes;
    const add = (occurrences as { increment?: number } | undefined)?.increment ?? 0;
    Object.assign(row, rest, {
      occurrences: row.occurrences + add,
      updatedAt: this.stamp(),
    });
    return true;
  }

  private visible(filter: AlertFilter) {
    return this.rows.filter((r) => {
      const cityId = r.source?.cityId ?? null;
      return (
        !r.deletedAt &&
        (!filter.visibleCityIds || !cityId || filter.visibleCityIds.includes(cityId)) &&
        (!filter.cityId || !cityId || cityId === filter.cityId) &&
        (!filter.status || r.status === filter.status) &&
        (!filter.kind || r.kind === filter.kind) &&
        (!filter.sourceKey || r.source?.key === filter.sourceKey)
      );
    });
  }

  async list(filter: AlertFilter, page: number, limit: number) {
    const all = this.visible(filter);
    return {
      items: all.slice((page - 1) * limit, page * limit).map(this.copy),
      total: all.length,
    };
  }

  async counts(filter: AlertFilter) {
    return this.visible(filter).map((r) => ({
      status: r.status,
      severity: r.severity as HealthAlertSeverity,
      count: 1,
    }));
  }
}

export class FakeSnapshots {
  sourceRows: SourceState[] = [];
  pending = 0;
  depth = 0;
  ai = { total: 0, failed: 0 };
  review = { fastOverdue: 0, oldOverdue: 0, oldestFastAt: null as Date | null };
  checklist: { city: string; missing: number }[] = [];
  deadlines: { recordId: string; lastDate: string }[] = [];
  /** City scope of the last dashboard reads. */
  askedCities: (string[] | null | undefined)[] = [];

  async sources(filter: { cityIds?: string[] | null; id?: string } = {}) {
    this.askedCities.push(filter.cityIds);
    return this.sourceRows.filter(
      (s) =>
        (!filter.id || s.id === filter.id) &&
        (!filter.cityIds || !s.cityId || filter.cityIds.includes(s.cityId)),
    );
  }
  async stalePendingJobs() {
    return this.pending;
  }
  async queueDepth() {
    return this.depth;
  }
  async aiOutcomes() {
    return this.ai;
  }
  async reviewBacklog() {
    return this.review;
  }
  async checklistMissing() {
    return this.checklist;
  }
  async draftDeadlines() {
    return this.deadlines;
  }
}

export class FakeChannel implements NotificationChannel {
  sent: { subject: string; text: string }[] = [];
  broken = false;
  constructor(readonly name: 'email' | 'telegram' = 'email') {}

  async send(subject: string, text: string): Promise<void> {
    if (this.broken) throw new Error('SMTP send failed (ECONNECTION)');
    this.sent.push({ subject, text });
  }
}

export function harness(channels: FakeChannel[] = [new FakeChannel()]) {
  const alerts = new FakeAlerts();
  const snapshots = new FakeSnapshots();
  const events = new EventEmitter2();
  const emitted: string[] = [];
  events.onAny((name) => void emitted.push(String(name)));
  const texts = new TranslationService({ warnOnMissing: false });
  const notifications = new NotificationService(alerts as never, texts, channels, CONFIG);
  const monitoring = new MonitoringService(
    snapshots as never,
    alerts as never,
    notifications,
    texts,
    events,
    CONFIG,
  );
  return { alerts, snapshots, channel: channels[0]!, emitted, notifications, monitoring };
}
