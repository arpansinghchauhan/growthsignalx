// Orchestration tests: scripts/autopilot.ps1 against a mock CLI. Windows PowerShell 5.1 only.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '..', '..');
const mock = path.join(import.meta.dirname, 'fixtures', 'mock-claude.ps1');
const ps = process.platform === 'win32';

const result = (text, extra = {}) =>
  JSON.stringify({
    type: 'result',
    subtype: 'success',
    is_error: false,
    session_id: 'sess-1',
    num_turns: 3,
    result: text,
    usage: {
      input_tokens: 1,
      output_tokens: 2,
      cache_creation_input_tokens: 3,
      cache_read_input_tokens: 4,
    },
    ...extra,
  });

function scenario(outputs, { exits = {}, flags = [], prepare } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsx-ap-'));
  const state = path.join(dir, 'state');
  fs.mkdirSync(state);
  outputs.forEach((o, i) => fs.writeFileSync(path.join(dir, `out${i + 1}.json`), o));
  for (const [i, code] of Object.entries(exits))
    fs.writeFileSync(path.join(dir, `exit${i}`), String(code));
  prepare?.(state);
  const r = spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      path.join(root, 'scripts', 'autopilot.ps1'),
      '-ClaudeExe',
      mock,
      '-StateDir',
      state,
      '-SleepScale',
      '0.0001',
      ...flags,
    ],
    {
      encoding: 'utf8',
      env: { ...process.env, GSX_MOCK_DIR: dir },
    },
  );
  const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '') : '');
  return {
    r,
    calls: read(path.join(dir, 'calls.log')).trim().split('\n').filter(Boolean),
    final: JSON.parse(read(path.join(state, 'state.json')) || '{}'),
    runs: read(path.join(state, 'telemetry', 'runs.jsonl'))
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l)),
    lockLeft: fs.existsSync(path.join(state, 'LOCK')),
  };
}
const opts = { skip: !ps && 'needs Windows PowerShell' };

test('two tickets then idle: one outcome per run, lock released, flags validated', opts, () => {
  const s = scenario([
    result('AUTOPILOT: CONTINUE GSX-1 merged'),
    result('AUTOPILOT: CONTINUE GSX-2 merged'),
    result('AUTOPILOT: IDLE nothing'),
  ]);
  assert.equal(s.final.terminal, 'idle');
  assert.equal(s.final.ticketsDone, 2);
  assert.deepEqual(
    s.runs.map((x) => x.outcome),
    ['CONTINUE', 'CONTINUE', 'IDLE'],
  );
  assert.match(s.calls[0], /--output-format json/);
  assert.match(s.calls[0], /--session-id [0-9a-f-]{36}/);
  assert.match(s.calls[0], /--disable-slash-commands/);
  assert.equal(s.lockLeft, false);
});

test('batch is bounded by -MaxTickets', opts, () => {
  const s = scenario(
    Array.from({ length: 5 }, (_, i) => result(`AUTOPILOT: CONTINUE GSX-${i} merged`)),
    { flags: ['-MaxTickets', '2'] },
  );
  assert.equal(s.final.terminal, 'batch-complete');
  assert.equal(s.calls.length, 2);
});

test('usage limit resumes the same session instead of starting over', opts, () => {
  const limit = JSON.stringify({
    type: 'result',
    subtype: 'success',
    is_error: true,
    session_id: 'sess-limit',
    result: "You've hit your limit",
  });
  const s = scenario(
    [limit, result('AUTOPILOT: CONTINUE GSX-3 merged'), result('AUTOPILOT: IDLE x')],
    { exits: { 1: 1 } },
  );
  assert.deepEqual(
    s.runs.map((x) => x.outcome),
    ['LIMIT', 'CONTINUE', 'IDLE'],
  );
  assert.match(s.calls[1], /--resume sess-limit/);
  assert.match(s.calls[1], /interrupted by a usage limit/);
  assert.doesNotMatch(s.calls[1], /--session-id/);
});

test('a finished run that mentions a limit is not treated as a limit', opts, () => {
  const s = scenario([
    result('Fixed the usage limit page.\nAUTOPILOT: CONTINUE GSX-4 merged'),
    result('AUTOPILOT: IDLE x'),
  ]);
  assert.deepEqual(
    s.runs.map((x) => x.outcome),
    ['CONTINUE', 'IDLE'],
  );
});

test('existing STOP file blocks start and is not deleted; -ClearStop overrides', opts, () => {
  const stop = (st) => fs.writeFileSync(path.join(st, 'STOP'), '');
  const blocked = scenario([result('AUTOPILOT: IDLE x')], { prepare: stop });
  assert.equal(blocked.r.status, 3);
  assert.equal(blocked.calls.length, 0);
  const cleared = scenario([result('AUTOPILOT: IDLE x')], { prepare: stop, flags: ['-ClearStop'] });
  assert.equal(cleared.final.terminal, 'idle');
});

test('a live LOCK prevents a second instance; a stale one is replaced', opts, () => {
  const live = scenario([result('AUTOPILOT: IDLE x')], {
    prepare: (st) =>
      fs.writeFileSync(path.join(st, 'LOCK'), JSON.stringify({ pid: process.pid, started: 'now' })),
  });
  assert.equal(live.r.status, 4);
  assert.equal(live.calls.length, 0);
  const stale = scenario([result('AUTOPILOT: IDLE x')], {
    prepare: (st) =>
      fs.writeFileSync(path.join(st, 'LOCK'), JSON.stringify({ pid: 999999, started: 'old' })),
  });
  assert.equal(stale.final.terminal, 'idle');
});

test('three crashes in a row end the batch; nothing is retried forever', opts, () => {
  const s = scenario(['oops', 'oops', 'oops', 'oops'], {
    exits: { 1: 1, 2: 1, 3: 1, 4: 1 },
    flags: ['-MaxCrashes', '3'],
  });
  assert.equal(s.final.terminal, 'crashed');
  assert.equal(s.calls.length, 4);
  assert.ok(s.runs.every((x) => x.outcome === 'CRASH'));
});

test('STOP from the autopilot itself ends the batch', opts, () => {
  const s = scenario([result('AUTOPILOT: STOP main is red')]);
  assert.equal(s.final.terminal, 'stopped-by-autopilot');
});
