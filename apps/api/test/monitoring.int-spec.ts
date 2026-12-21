import { execFileSync, execSync } from 'node:child_process';
import { apiDir, testEnv as baseEnv } from './test-env';

const testEnv = () => baseEnv({ SESSION_SECRET: 'a'.repeat(40) });

/**
 * Runs the monitoring repositories and an event-driven alert on the real database, in a child
 * process: Jest cannot load Prisma's engine (docs/ARCHITECTURE.md gotchas). The notification
 * channel is a fake, so nothing is sent.
 */
const SCRIPT = `
const { EventEmitter2 } = require('@nestjs/event-emitter');
const { PrismaService } = require('./dist/core/database/prisma.service');
const { TranslationService } = require('./dist/core/i18n/translation.service');
const { HealthAlertRepository } = require('./dist/modules/monitoring/repositories/health-alert.repository');
const { SnapshotRepository } = require('./dist/modules/monitoring/repositories/snapshot.repository');
const { NotificationService } = require('./dist/modules/monitoring/services/notification.service');
const { MonitoringService } = require('./dist/modules/monitoring/services/monitoring.service');
const { loadMonitoringConfig } = require('./dist/modules/monitoring/services/monitoring-config');
const { CollectionAlertListener } = require('./dist/modules/monitoring/listeners/collection.listener');

const KEY = 'int_monitoring_probe';
(async () => {
  const prisma = new PrismaService({ databaseUrl: process.env.DATABASE_URL });
  const data = { name: 'Probe', category: 'test', tier: 'D', priority: 'later', method: 'html_list',
    url: 'https://example.invalid/', status: 'unavailable', consecutiveFailures: 1, deletedAt: null };
  const source = await prisma.source.upsert({ where: { key: KEY }, create: { key: KEY, ...data }, update: data });
  await prisma.healthAlert.deleteMany({ where: { sourceId: source.id } });
  const now = new Date();
  await prisma.fetchRun.create({ data: { sourceId: source.id, startedAt: now, finishedAt: now,
    itemsSeen: 0, itemsNew: 0, errorKind: 'tls', error: 'x', jobId: 'int' } });

  const alerts = new HealthAlertRepository(prisma);
  const snapshots = new SnapshotRepository(prisma);
  const texts = new TranslationService({ warnOnMissing: false });
  const config = loadMonitoringConfig(require('node:path').resolve('../../config'));
  const sent = [];
  const channel = { name: 'email', send: async (subject, text) => void sent.push(text) };
  // Only this probe's alerts are dispatched: other tests share the database.
  const scoped = Object.create(alerts);
  scoped.findUnresolved = async () => (await alerts.findUnresolved()).filter((a) => a.sourceId === source.id);
  const notifications = new NotificationService(scoped, texts, [channel], config);
  const service = new MonitoringService(snapshots, alerts, notifications, texts, new EventEmitter2(), config);
  const listener = new CollectionAlertListener(service);

  await Promise.all([listener.onRunFailed({ sourceId: source.id }), listener.onUnavailable({ sourceId: source.id })]);
  await listener.onRunFailed({ sourceId: source.id });
  const rows = await prisma.healthAlert.findMany({ where: { sourceId: source.id } });

  const duplicate = await alerts.create({ kind: 'source_tls', sourceId: source.id, severity: 'critical',
    message: 'again', details: {}, at: now });
  const stale = await alerts.updateIfUnchanged({ id: rows[0].id, updatedAt: new Date(0) }, { message: 'no' });
  const filter = { visibleCityIds: [], sourceKey: KEY };
  const list = await alerts.list(filter, 1, 10);
  const counts = await alerts.counts(filter);

  const ago = new Date(Date.now() - 60000);
  const reads = await Promise.all([
    snapshots.sources({ cityIds: [] }),
    snapshots.stalePendingJobs(ago),
    snapshots.queueDepth(),
    snapshots.aiOutcomes(ago),
    snapshots.reviewBacklog(ago, ago, [source.id]),
    snapshots.reviewBacklog(ago, ago),
    snapshots.checklistMissing('2026-12-22'),
    snapshots.draftDeadlines(),
  ]);
  const probe = reads[0].find((s) => s.key === KEY);

  await prisma.healthAlert.deleteMany({ where: { sourceId: source.id } });
  await prisma.source.update({ where: { id: source.id }, data: { status: 'paused', consecutiveFailures: 0 } });
  await prisma.$disconnect();
  process.stdout.write('RESULT' + JSON.stringify({
    rows: rows.map((r) => ({ kind: r.kind, severity: r.severity, occurrences: r.occurrences })),
    sent: sent.length, duplicate, stale, total: list.total, counts,
    lastErrorKind: probe.lastErrorKind, queueDepth: reads[2],
  }));
})().catch((error) => { console.error(error); process.exit(1); });
`;

describe('monitoring on the real database', () => {
  beforeAll(() => {
    execSync('pnpm exec prisma migrate deploy', { cwd: apiDir, env: testEnv(), stdio: 'ignore' });
  });

  it('raises one critical alert from the source events and counts the repeats', () => {
    const out = execFileSync('node', ['-e', SCRIPT], {
      cwd: apiDir,
      env: testEnv(),
      encoding: 'utf8',
    });
    const result = JSON.parse(out.slice(out.lastIndexOf('RESULT') + 6));

    expect(result.rows).toEqual([{ kind: 'source_tls', severity: 'critical', occurrences: 3 }]);
    expect(result.sent).toBe(1);
    expect(result.duplicate).toBeNull();
    expect(result.stale).toBe(false);
    expect(result.total).toBe(1);
    expect(result.counts).toEqual([{ status: 'open', severity: 'critical', count: 1 }]);
    expect(result.lastErrorKind).toBe('tls');
    expect(result.queueDepth).toBeGreaterThanOrEqual(0);
  });
});
