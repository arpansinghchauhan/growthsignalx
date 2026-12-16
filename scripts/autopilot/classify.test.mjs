import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyRun, parseOutput, parseReset } from './classify.lib.mjs';

const NOW = new Date(2026, 11, 16, 9, 0, 0); // 16 Dec 2026 09:00 local
const ok = (result, extra = {}) =>
  JSON.stringify({
    type: 'result',
    subtype: 'success',
    is_error: false,
    session_id: 's1',
    num_turns: 4,
    result,
    usage: {
      input_tokens: 2,
      output_tokens: 9,
      cache_creation_input_tokens: 5,
      cache_read_input_tokens: 7,
    },
    total_cost_usd: 0.5,
    ...extra,
  });

test('result line wins even when the report mentions a rate limit', () => {
  const r = classifyRun({
    raw: ok('Fixed the rate limit handling.\nAUTOPILOT: CONTINUE GSX-9 merged'),
    now: NOW,
  });
  assert.equal(r.outcome, 'CONTINUE');
  assert.equal(r.detail, 'GSX-9 merged');
  assert.deepEqual(r.usage, { input: 2, output: 9, cacheCreate: 5, cacheRead: 7 });
  assert.equal(r.sessionId, 's1');
});

test('duplicate identical result lines still give one outcome', () => {
  const r = classifyRun({
    raw: ok('AUTOPILOT: CONTINUE GSX-23 merged\n\nAUTOPILOT: CONTINUE GSX-23 merged'),
    now: NOW,
  });
  assert.equal(r.outcome, 'CONTINUE');
  assert.equal(r.resultLines, 2);
  assert.equal(r.conflict, false);
});

test('conflicting result lines resolve to the safest outcome and are flagged', () => {
  const r = classifyRun({
    raw: ok('AUTOPILOT: CONTINUE GSX-1 merged\nAUTOPILOT: STOP main is red'),
    now: NOW,
  });
  assert.equal(r.outcome, 'STOP');
  assert.equal(r.conflict, true);
});

test('quota exhaustion with a clock time waits until five minutes after it', () => {
  const raw = JSON.stringify({
    type: 'result',
    subtype: 'success',
    is_error: true,
    result: "You've hit your limit · resets 10:40am",
  });
  const r = classifyRun({ raw, exitCode: 1, now: NOW });
  assert.equal(r.outcome, 'LIMIT');
  assert.equal(r.sleepSeconds, (100 + 5) * 60);
});

test('weekly limit with a date', () => {
  const d = parseReset('Usage limit reached, resets Dec 18, 10am', NOW);
  assert.equal(`${d.getMonth()}-${d.getDate()}-${d.getHours()}`, '11-18-10');
});

test('plain-text limit without a reset time uses the default wait', () => {
  const r = classifyRun({
    raw: 'Claude usage limit reached.',
    exitCode: 1,
    now: NOW,
    defaultWaitMinutes: 20,
  });
  assert.equal(r.outcome, 'LIMIT');
  assert.equal(r.sleepSeconds, 1200);
  assert.equal(r.resetAt, null);
});

test('reset time already past today rolls to tomorrow', () => {
  const d = parseReset('continue automatically at 5:40am', NOW);
  assert.equal(d.getDate(), 17);
});

test('HTTP 429 is a limit only when the text says so', () => {
  const raw = JSON.stringify({
    is_error: true,
    api_error_status: 429,
    result: 'rate limit exceeded',
  });
  assert.equal(classifyRun({ raw, exitCode: 1, now: NOW }).outcome, 'LIMIT');
});

test('no result line and no limit is a crash, never a silent success', () => {
  assert.equal(classifyRun({ raw: ok('I got partway and stopped.'), now: NOW }).outcome, 'CRASH');
  assert.equal(classifyRun({ raw: '', exitCode: 1, now: NOW }).outcome, 'CRASH');
});

test('parseOutput accepts BOM, event arrays and plain text', () => {
  assert.equal(parseOutput('\uFEFF' + ok('x')).body, 'x');
  assert.equal(
    parseOutput(JSON.stringify([{ type: 'system' }, { type: 'result', result: 'y' }])).body,
    'y',
  );
  assert.equal(parseOutput('plain').json, null);
});

test('IDLE, RETRY and STOP map straight through', () => {
  for (const k of ['IDLE', 'RETRY', 'STOP'])
    assert.equal(classifyRun({ raw: ok(`AUTOPILOT: ${k} why`), now: NOW }).outcome, k);
});

test('a failed execution with a completion marker is never CONTINUE', () => {
  const failed = classifyRun({
    raw: ok('AUTOPILOT: CONTINUE GSX-9 merged', {
      is_error: true,
      subtype: 'error_during_execution',
    }),
    exitCode: 1,
    now: NOW,
  });
  assert.equal(failed.outcome, 'CRASH');
  assert.equal(failed.failedWithMarker, true);
  const nonzero = classifyRun({
    raw: ok('AUTOPILOT: CONTINUE GSX-9 merged'),
    exitCode: 1,
    now: NOW,
  });
  assert.equal(nonzero.outcome, 'CRASH');
  assert.equal(
    classifyRun({ raw: ok('AUTOPILOT: IDLE x', { is_error: true }), exitCode: 0, now: NOW })
      .outcome,
    'CRASH',
  );
});

test('a failed execution that mentions a limit is a LIMIT, not a completion', () => {
  const r = classifyRun({
    raw: ok("You've hit your limit\nAUTOPILOT: CONTINUE GSX-9 merged", { is_error: true }),
    exitCode: 1,
    now: NOW,
  });
  assert.equal(r.outcome, 'LIMIT');
});

test('STOP and RETRY markers are honoured even on a failed execution', () => {
  assert.equal(
    classifyRun({ raw: ok('AUTOPILOT: STOP main red', { is_error: true }), exitCode: 1, now: NOW })
      .outcome,
    'STOP',
  );
  assert.equal(
    classifyRun({ raw: ok('AUTOPILOT: RETRY network', { is_error: true }), exitCode: 1, now: NOW })
      .outcome,
    'RETRY',
  );
});

test('conflicting completion details of the same type are a CONFLICT', () => {
  const r = classifyRun({
    raw: ok('AUTOPILOT: CONTINUE GSX-24 needs-owner\nAUTOPILOT: CONTINUE GSX-24 merged'),
    now: NOW,
  });
  assert.equal(r.outcome, 'CONFLICT');
  assert.equal(r.conflict, true);
  assert.equal(
    classifyRun({
      raw: ok('AUTOPILOT: CONTINUE GSX-1 merged\nAUTOPILOT: CONTINUE GSX-2 merged'),
      now: NOW,
    }).outcome,
    'CONFLICT',
  );
});

test('a CONTINUE without a ticket and claim is UNVERIFIED; a valid one carries ticket and claim', () => {
  assert.equal(
    classifyRun({ raw: ok('AUTOPILOT: CONTINUE all done'), now: NOW }).outcome,
    'UNVERIFIED',
  );
  const r = classifyRun({ raw: ok('AUTOPILOT: CONTINUE GSX-9 needs-owner'), now: NOW });
  assert.deepEqual([r.outcome, r.ticket, r.claim], ['CONTINUE', 'GSX-9', 'needs-owner']);
});
