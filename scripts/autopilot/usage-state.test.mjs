import assert from 'node:assert/strict';
import test from 'node:test';
import {
  initialUsage,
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
