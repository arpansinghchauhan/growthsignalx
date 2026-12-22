/**
 * The check rules of Feature007 §4 as pure functions: a snapshot of the system and the time go in,
 * the conditions that hold come out. Reconciling them with stored alerts is MonitoringService's job.
 */
import type {
  FetchErrorKind,
  HealthAlertKind,
  HealthAlertSeverity,
  SourceMethod,
  SourceStatus,
} from '../../../core/database/generated/client';
import { daysBetween, istDate, istHour } from '../../../shared/utils/dates';
import type { MonitoringConfig } from './monitoring-config';

export const SEVERITY_OF: Record<HealthAlertKind, HealthAlertSeverity> = {
  source_failing: 'warning',
  source_tls: 'critical',
  source_blocked: 'critical',
  source_stale: 'warning',
  expiring_source_missed: 'critical',
  queue_backlog: 'warning',
  ai_failures: 'warning',
  review_backlog: 'warning',
  checklist_missed: 'warning',
  deadline_soon_unpublished: 'warning',
};

export interface SourceState {
  id: string;
  key: string;
  name: string;
  cityId: string | null;
  status: SourceStatus;
  method: SourceMethod;
  consecutiveFailures: number;
  expectedMaxGapHours: number | null;
  lastSuccessAt: Date | null;
  lastNewItemAt: Date | null;
  createdAt: Date;
  /** `errorKind` of the newest fetch run; null when it succeeded or there is none. */
  lastErrorKind: FetchErrorKind | null;
}

export interface Snapshot {
  sources: SourceState[];
  /** Jobs that have been waiting longer than `queueBacklog.minutes`. */
  stalePendingJobs: number;
  ai: { total: number; failed: number };
  review: { fastOverdue: number; oldOverdue: number };
  /** Cities whose daily checklist lines are not all ticked today. */
  checklistMissing: { city: string; missing: number }[];
  /** Unpublished drafts with a `lastDate`. */
  draftDeadlines: { recordId: string; lastDate: string }[];
}

/** A condition that holds now. `params` fill the message in the text catalogue. */
export interface Finding {
  kind: HealthAlertKind;
  sourceId: string | null;
  severity: HealthAlertSeverity;
  params: Record<string, string | number>;
  details: Record<string, unknown>;
}

export interface Evaluation {
  findings: Finding[];
  /** Kinds that cannot be judged yet: their open alerts stay as they are. */
  held: HealthAlertKind[];
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const AUTOMATED: ReadonlySet<SourceMethod> = new Set(['html_list', 'html_js', 'rss', 'api']);

function finding(
  kind: HealthAlertKind,
  params: Finding['params'],
  details: Finding['details'] = {},
  sourceId: string | null = null,
): Finding {
  return { kind, sourceId, severity: SEVERITY_OF[kind], params, details };
}

/** The instant of `hour`:00 IST on the calendar day `date`. */
function istInstant(date: string, hour: number): Date {
  return new Date(Date.parse(`${date}T00:00:00+05:30`) + hour * HOUR_MS);
}

/** The rules about one source. A paused source was stopped on purpose and raises nothing. */
export function sourceFindings(
  source: SourceState,
  now: Date,
  config: MonitoringConfig,
): Finding[] {
  if (source.status === 'paused') return [];
  const found: Finding[] = [];
  const params = { key: source.key, name: source.name };
  const add = (kind: HealthAlertKind, extra: Finding['params'] = {}) =>
    found.push(finding(kind, { ...params, ...extra }, { sourceKey: source.key }, source.id));

  if (source.consecutiveFailures >= config.sourceFailures) {
    add('source_failing', { failures: source.consecutiveFailures });
  }
  if (source.lastErrorKind === 'tls') add('source_tls');
  if (source.lastErrorKind === 'blocked') add('source_blocked');

  if (source.expectedMaxGapHours && AUTOMATED.has(source.method)) {
    const since = source.lastNewItemAt ?? source.createdAt;
    if (now.getTime() - since.getTime() > source.expectedMaxGapHours * HOUR_MS) {
      add('source_stale', { hours: source.expectedMaxGapHours });
    }
  }

  if (config.expiringSources.includes(source.key)) {
    // Before today's deadline, the last day that can be judged is yesterday.
    const day =
      istHour(now) >= config.expiringDeadlineHourIst
        ? istDate(now)
        : istDate(new Date(now.getTime() - DAY_MS));
    const existedInTime = source.createdAt < istInstant(day, config.expiringDeadlineHourIst);
    const succeeded = source.lastSuccessAt && istDate(source.lastSuccessAt) >= day;
    if (existedInTime && !succeeded) add('expiring_source_missed', { date: day });
  }
  return found;
}

export function evaluate(snapshot: Snapshot, now: Date, config: MonitoringConfig): Evaluation {
  const findings = snapshot.sources.flatMap((source) => sourceFindings(source, now, config));
  const held: HealthAlertKind[] = [];

  const { stalePendingJobs, ai, review, checklistMissing } = snapshot;
  if (stalePendingJobs > config.queueBacklog.maxPending) {
    findings.push(
      finding(
        'queue_backlog',
        { count: stalePendingJobs, minutes: config.queueBacklog.minutes },
        { pending: stalePendingJobs },
      ),
    );
  }
  if (
    ai.total >= config.aiFailures.minSamples &&
    ai.failed / ai.total > config.aiFailures.maxRatio
  ) {
    findings.push(
      finding(
        'ai_failures',
        { failed: ai.failed, total: ai.total, hours: config.aiFailures.windowHours },
        { ...ai },
      ),
    );
  }
  if (review.fastOverdue + review.oldOverdue > 0) {
    findings.push(
      finding(
        'review_backlog',
        { fast: review.fastOverdue, old: review.oldOverdue },
        { ...review },
      ),
    );
  }

  if (checklistMissing.length > 0) {
    if (istHour(now) >= config.checklistDeadlineHourIst) {
      findings.push(
        finding(
          'checklist_missed',
          { cities: checklistMissing.map((c) => c.city).join(', ') },
          { cities: checklistMissing },
        ),
      );
    } else {
      held.push('checklist_missed');
    }
  }

  const today = istDate(now);
  const soon = snapshot.draftDeadlines.filter(({ lastDate }) => {
    const days = daysBetween(today, lastDate);
    return days >= 0 && days <= config.deadlineWithinDays;
  });
  if (soon.length > 0) {
    findings.push(
      finding(
        'deadline_soon_unpublished',
        { count: soon.length, days: config.deadlineWithinDays },
        { recordIds: soon.slice(0, 50).map((row) => row.recordId) },
      ),
    );
  }
  return { findings, held };
}
