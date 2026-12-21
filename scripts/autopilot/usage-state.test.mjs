import assert from 'node:assert/strict';
import test from 'node:test';
import {
  dayUsage,
  initialUsage,
  settleInterrupted,
  reportedCost,
  reserveUsage,
  settleUsage,
  verifyUsage,
} from './usage-state.mjs';

const auth = { id: 'synthetic', jira: { issue: 'GSX-1' }, limits: { maxBudgetUsd: 1 } };
const result = (cost) => JSON.stringify({ type: 'result', total_cost_usd: cost });

test('zero measured provider estimate is distinct from unknown, malformed, or negative output', () => {
  assert.equal(reportedCost(result(0)), 0);
  for (const raw of [
    '',
    'not JSON',
    result(null),
    result(-1),
    result('0'),
    result(undefined),
    '{}',
  ])
    assert.throws(() => reportedCost(raw));
});

test('run reservation survives interruption and settlement must match exact grant and run', () => {
  const st = initialUsage(auth);
  const pending = reserveUsage(st, auth, 'one');
  assert.throws(() => verifyUsage(pending, auth));
  assert.throws(() => reserveUsage(pending, auth, 'two'));
  assert.throws(() => settleUsage(pending, auth, 'two', 1, result(0)));
  assert.throws(() => settleUsage(pending, auth, 'one', 1, '{}'));
  const done = settleUsage(pending, auth, 'one', 1, result(0.2));
  assert.equal(done.pendingRun, null);
  assert.equal(done.usd, 0.2);
  assert.equal(done.minutes, 1);
  for (const damaged of [
    null,
    { ...done, usd: null },
    { ...done, minutes: -1 },
    { ...done, pendingRun: undefined },
  ])
    assert.throws(() => verifyUsage(damaged, auth));
  assert.throws(() => verifyUsage(done, { ...auth, limits: { maxBudgetUsd: 100 } }));
});

test('daily buckets renew by themselves while lifetime totals are preserved', () => {
  const a = auth;
  let st = initialUsage(a);
  const day1 = new Date('2026-12-17T10:00:00Z');
  const day2 = new Date('2026-12-18T00:00:01Z');
  const raw = JSON.stringify({ type: 'result', total_cost_usd: 2 });
  st = reserveUsage(st, a, 'r1');
  st = settleUsage(st, a, 'r1', 10, raw, day1);
  assert.deepEqual(dayUsage(st, day1), {
    minutes: 10,
    usd: 2,
    nextResetAt: '2026-12-18T00:00:00.000Z',
  });
  assert.equal(dayUsage(st, day2).usd, 0);
  st = reserveUsage(st, a, 'r2');
  st = settleUsage(st, a, 'r2', 5, raw, day2);
  assert.equal(st.usd, 4);
  assert.equal(st.minutes, 15);
  assert.equal(dayUsage(st, day2).usd, 2);
  assert.throws(() => verifyUsage({ ...st, days: { x: { minutes: -1, usd: 0 } } }, a));
});

test('an interrupted run is settled from measured time, capped, with no invented dollar figure', () => {
  const a = auth;
  const t0 = new Date('2026-12-17T10:00:00Z');
  let st = reserveUsage({ ...initialUsage(a), usd: 7 }, a, 'r1', t0);
  assert.equal(st.pendingSince, t0.toISOString());
  const r = settleInterrupted(st, a, 'r1', {
    now: new Date('2026-12-17T10:20:00Z'),
    maxMinutes: 60,
  });
  assert.equal(r.settled, true);
  assert.equal(r.state.pendingRun, null);
  assert.equal(r.state.minutes, 20);
  assert.equal(r.state.usd, 7);
  assert.deepEqual(
    r.state.interrupted.map((x) => [x.runId, x.minutes, x.usd]),
    [['r1', 20, null]],
  );
  const capped = settleInterrupted(st, a, 'r1', {
    now: new Date('2026-12-18T10:00:00Z'),
    maxMinutes: 60,
  });
  assert.equal(capped.state.minutes, 60);
  assert.equal(settleInterrupted(r.state, a, 'x').settled, false); // idempotent when nothing is pending
  assert.throws(() => settleInterrupted(st, a, 'other'));
  st = { ...st, pendingSince: undefined };
  assert.equal(settleInterrupted(st, a, 'r1').state.minutes, 0); // unknown start: never guessed upward
});
