import { SourceUnavailableEvent } from '../../collection/events/collection-events';
import { CollectionAlertListener } from '../listeners/collection.listener';
import { FakeChannel, harness, NOON, sourceState } from './fakes';

const HOUR = 3_600_000;
const later = (hours: number) => new Date(NOON.getTime() + hours * HOUR);

describe('alerts and notifications (Feature007 §§3-5, 9)', () => {
  it('opens one source_failing alert for a source that failed 3 times and notifies once', async () => {
    const { monitoring, alerts, snapshots, channel, emitted } = harness();
    snapshots.sourceRows = [sourceState({ consecutiveFailures: 3 })];

    await monitoring.runChecks(NOON);
    await monitoring.runChecks(later(0.25));
    await monitoring.runChecks(later(7));

    expect(alerts.rows).toHaveLength(1);
    expect(alerts.rows[0]).toMatchObject({ kind: 'source_failing', occurrences: 3 });
    expect(channel.sent).toHaveLength(1);
    expect(channel.sent[0]!.text).toContain('kmc_tenders');
    expect(emitted).toEqual(['monitoring.alert.opened']);
  });

  it('resolves the alert when the condition clears and opens a new one if it returns', async () => {
    const { monitoring, alerts, snapshots, channel, emitted } = harness();
    snapshots.sourceRows = [sourceState({ consecutiveFailures: 3 })];
    await monitoring.runChecks(NOON);

    snapshots.sourceRows = [sourceState()];
    expect((await monitoring.runChecks(later(1))).resolved).toBe(1);
    expect(alerts.rows[0]).toMatchObject({ status: 'resolved', resolvedAt: later(1) });
    expect(emitted).toContain('monitoring.alert.resolved');

    snapshots.sourceRows = [sourceState({ consecutiveFailures: 4 })];
    await monitoring.runChecks(later(2));
    expect(alerts.rows).toHaveLength(2);
    expect(channel.sent).toHaveLength(2);
  });

  it('keeps an acknowledged alert acknowledged while the condition holds, then resolves it', async () => {
    const { monitoring, alerts, snapshots } = harness();
    snapshots.pending = 80;
    await monitoring.runChecks(NOON);
    alerts.rows[0]!.status = 'acknowledged';

    await monitoring.runChecks(later(1));
    expect(alerts.rows).toHaveLength(1);
    expect(alerts.rows[0]!.status).toBe('acknowledged');

    snapshots.pending = 0;
    await monitoring.runChecks(later(2));
    expect(alerts.rows[0]!.status).toBe('resolved');
  });

  it('sends an escalation only 6 hours after the last message about that alert', async () => {
    const { monitoring, alerts, snapshots, channel } = harness();
    snapshots.pending = 80;
    await monitoring.runChecks(NOON);
    alerts.rows[0]!.severity = 'critical';

    await monitoring.runChecks(later(5.9));
    expect(channel.sent).toHaveLength(1);
    await monitoring.runChecks(later(6));
    expect(channel.sent).toHaveLength(2);
    await monitoring.runChecks(later(13));
    expect(channel.sent).toHaveLength(2);
  });

  it('tries again at the next check when no channel accepted the message', async () => {
    const { monitoring, snapshots, channel } = harness();
    snapshots.pending = 80;
    channel.broken = true;
    expect((await monitoring.runChecks(NOON)).notified).toBe(0);
    channel.broken = false;
    expect((await monitoring.runChecks(later(0.25))).notified).toBe(1);
  });

  it('counts an alert as sent when one of two channels accepted it', async () => {
    const email = new FakeChannel('email');
    const telegram = new FakeChannel('telegram');
    email.broken = true;
    const { monitoring, snapshots } = harness([email, telegram]);
    snapshots.pending = 80;
    await monitoring.runChecks(NOON);
    await monitoring.runChecks(later(1));
    expect(telegram.sent).toHaveLength(1);
  });

  it('keeps alerts unsent while no channel is configured', async () => {
    const { monitoring, alerts, snapshots } = harness([]);
    snapshots.pending = 80;
    expect((await monitoring.runChecks(NOON)).notified).toBe(0);
    expect(alerts.rows[0]!.details).not.toHaveProperty('notification');
  });

  it('lists what is still open once a day', async () => {
    const { monitoring, notifications, snapshots, channel } = harness();
    snapshots.pending = 80;
    snapshots.review = { fastOverdue: 1, oldOverdue: 0, oldestFastAt: null };
    await monitoring.runChecks(NOON);
    channel.sent = [];

    expect(await notifications.dailySummary(later(20))).toBe(2);
    expect(await notifications.dailySummary(later(21))).toBe(0);
    expect(channel.sent).toHaveLength(1);
    expect(channel.sent[0]!.text.split('\n')).toHaveLength(3);
    expect(await notifications.dailySummary(later(44))).toBe(2);
  });

  it('fails the summary job when no channel accepts it', async () => {
    const { monitoring, notifications, snapshots, channel } = harness();
    snapshots.pending = 80;
    await monitoring.runChecks(NOON);
    channel.broken = true;
    await expect(notifications.dailySummary(later(20))).rejects.toThrow(/no channel/);
  });

  it('opens a critical alert from the source event, without waiting for a check', async () => {
    const { monitoring, alerts, snapshots, channel } = harness();
    snapshots.sourceRows = [
      sourceState({ status: 'unavailable', consecutiveFailures: 1, lastErrorKind: 'tls' }),
    ];
    const listener = new CollectionAlertListener(monitoring);
    const event = new SourceUnavailableEvent('s1', 'tls');

    await Promise.all([listener.onUnavailable(event), listener.onUnavailable(event)]);

    expect(alerts.rows).toHaveLength(1);
    expect(alerts.rows[0]).toMatchObject({ kind: 'source_tls', severity: 'critical' });
    expect(channel.sent).toHaveLength(1);
  });

  it('does not resolve an alert raised after the check read the system', async () => {
    const { monitoring, alerts, snapshots } = harness();
    snapshots.sourceRows = [sourceState({ lastErrorKind: 'tls' })];
    await monitoring.checkSource('s1', later(0.1));

    snapshots.sourceRows = [sourceState()];
    expect((await monitoring.runChecks(NOON)).resolved).toBe(0);
    expect((await monitoring.runChecks(later(1))).resolved).toBe(1);
    expect(alerts.rows).toHaveLength(1);
  });

  it('never lets a failing check break the fetch run that emitted the event', async () => {
    const { monitoring, snapshots } = harness();
    snapshots.sources = () => Promise.reject(new Error('database down'));
    const listener = new CollectionAlertListener(monitoring);
    await expect(
      listener.onUnavailable(new SourceUnavailableEvent('s1', 'network')),
    ).resolves.toBeUndefined();
  });
});
