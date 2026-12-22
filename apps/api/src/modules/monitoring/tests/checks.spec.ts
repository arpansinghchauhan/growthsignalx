import { resolve } from 'node:path';
import { evaluate, Snapshot, sourceFindings, SourceState } from '../services/checks';
import { loadMonitoringConfig } from '../services/monitoring-config';
import { CONFIG, NOON, sourceState } from './fakes';

const HOUR = 3_600_000;
const ago = (hours: number) => new Date(NOON.getTime() - hours * HOUR);
const kinds = (source: SourceState, now = NOON) =>
  sourceFindings(source, now, CONFIG).map((f) => f.kind);

const quiet: Snapshot = {
  sources: [],
  stalePendingJobs: 0,
  ai: { total: 0, failed: 0 },
  review: { fastOverdue: 0, oldOverdue: 0 },
  checklistMissing: [],
  draftDeadlines: [],
};

describe('source rules (Feature007 §4)', () => {
  it.each([
    ['a healthy source', {}, []],
    ['two failures', { consecutiveFailures: 2 }, []],
    ['three failures', { consecutiveFailures: 3 }, ['source_failing']],
    ['a TLS error', { lastErrorKind: 'tls' as const }, ['source_tls']],
    ['a captcha or login', { lastErrorKind: 'blocked' as const }, ['source_blocked']],
    ['a paused source', { status: 'paused' as const, consecutiveFailures: 9 }, []],
    ['nothing new too long', { expectedMaxGapHours: 48, lastNewItemAt: ago(49) }, ['source_stale']],
    ['a gap inside the limit', { expectedMaxGapHours: 48, lastNewItemAt: ago(47) }, []],
    [
      'never any item since it was added',
      { expectedMaxGapHours: 48, lastNewItemAt: null },
      ['source_stale'],
    ],
    [
      'a manual source',
      { method: 'manual' as const, expectedMaxGapHours: 48, lastNewItemAt: null },
      [],
    ],
  ])('%s', (_case, overrides, expected) => {
    expect(kinds(sourceState(overrides))).toEqual(expected);
  });

  it('marks TLS and blocked critical, failing and stale warning', () => {
    const found = sourceFindings(
      sourceState({ consecutiveFailures: 3, lastErrorKind: 'tls' }),
      NOON,
      CONFIG,
    );
    expect(found.map((f) => f.severity)).toEqual(['warning', 'critical']);
  });

  // IST times: 09:00 = 03:30Z, 10:30 = 05:00Z on 22 December.
  const nine = new Date('2026-12-22T03:30:00Z');
  const halfPastTen = new Date('2026-12-22T05:00:00Z');
  const yesterday = new Date('2026-12-21T05:00:00Z');
  const twoDaysAgo = new Date('2026-12-20T05:00:00Z');
  it.each([
    ['no success today by 10:00', yesterday, halfPastTen, ['expiring_source_missed']],
    ['success today', new Date('2026-12-22T02:00:00Z'), halfPastTen, []],
    ['before 10:00, yesterday succeeded', yesterday, nine, []],
    ['before 10:00, yesterday was missed', twoDaysAgo, nine, ['expiring_source_missed']],
  ])('expiring source: %s', (_case, lastSuccessAt, now, expected) => {
    const source = sourceState({ key: 'upsssc_notices', lastSuccessAt });
    expect(kinds(source, now)).toEqual(expected);
  });

  it('does not blame a source added after the deadline', () => {
    const source = sourceState({
      key: 'uppsc_notices',
      lastSuccessAt: null,
      createdAt: new Date('2026-12-22T05:00:00Z'),
    });
    expect(kinds(source)).toEqual([]);
  });
});

describe('system rules (Feature007 §4)', () => {
  const run = (change: Partial<Snapshot>, now = NOON) =>
    evaluate({ ...quiet, ...change }, now, CONFIG);

  it.each([
    ['a quiet system', {}, []],
    ['queue at the threshold', { stalePendingJobs: 50 }, []],
    ['queue over the threshold', { stalePendingJobs: 51 }, ['queue_backlog']],
    ['AI failures at 20%', { ai: { total: 10, failed: 2 } }, []],
    ['AI failures over 20%', { ai: { total: 10, failed: 3 } }, ['ai_failures']],
    ['too few AI samples', { ai: { total: 4, failed: 4 } }, []],
    ['fast records waiting', { review: { fastOverdue: 1, oldOverdue: 0 } }, ['review_backlog']],
    ['old records waiting', { review: { fastOverdue: 0, oldOverdue: 1 } }, ['review_backlog']],
    [
      'a draft closing in 3 days',
      { draftDeadlines: [{ recordId: 'r', lastDate: '2026-12-25' }] },
      ['deadline_soon_unpublished'],
    ],
    [
      'a draft closing in 4 days',
      { draftDeadlines: [{ recordId: 'r', lastDate: '2026-12-26' }] },
      [],
    ],
    ['a draft already closed', { draftDeadlines: [{ recordId: 'r', lastDate: '2026-12-21' }] }, []],
  ])('%s', (_case, change, expected) => {
    expect(run(change).findings.map((f) => f.kind)).toEqual(expected);
  });

  it('raises a missed checklist from 11:00 IST and holds it before', () => {
    const checklistMissing = [{ city: 'kanpur', missing: 2 }];
    expect(run({ checklistMissing }).findings.map((f) => f.kind)).toEqual(['checklist_missed']);
    const early = run({ checklistMissing }, new Date('2026-12-22T05:29:00Z'));
    expect(early.findings).toEqual([]);
    expect(early.held).toEqual(['checklist_missed']);
    expect(run({}, new Date('2026-12-22T05:29:00Z')).held).toEqual([]);
  });

  it('reads the shipped config', () => {
    const dir = resolve(__dirname, '../../../../../../config');
    expect(loadMonitoringConfig(dir)).toEqual(CONFIG);
  });
});
