// Orchestration tests: scripts/autopilot.ps1 against a mock CLI. Windows PowerShell 5.1 only.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '..', '..');
const mock = path.join(import.meta.dirname, 'fixtures', 'mock-claude.ps1');
const ps = process.platform === 'win32';
const opts = { skip: !ps && 'needs Windows PowerShell' };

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
const jira = (ticket, status, labels) => result(JSON.stringify({ ticket, status, labels }));
const merged = (...n) =>
  n.map((i) => ({ number: 100 + i, headRefName: `GSX-${i}-x`, state: 'MERGED' }));
const AUTH = {
  id: 't1',
  issuedBy: 'owner',
  maxTickets: 5,
  tickets: ['GSX-1', 'GSX-2', 'GSX-3', 'GSX-4', 'GSX-5', 'GSX-7'],
  expiresAt: new Date(Date.now() + 86400000).toISOString(),
  excludedActions: ['deploy to production'],
  deploymentEffect: 'none',
};

function scenario(
  outputs,
  {
    exits = {},
    flags = [],
    auth = AUTH,
    started = ['GSX-1', 'GSX-2', 'GSX-3', 'GSX-7'],
    github = merged(1, 2, 3),
    prepare,
    env = {},
    workDir,
  } = {},
) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsx-ap-'));
  const state = path.join(dir, 'state');
  fs.mkdirSync(state);
  outputs.forEach((o, i) => fs.writeFileSync(path.join(dir, `out${i + 1}.json`), o));
  for (const [i, code] of Object.entries(exits))
    fs.writeFileSync(path.join(dir, `exit${i}`), String(code));
  if (auth) {
    fs.writeFileSync(path.join(state, 'AUTHORIZATION.json'), JSON.stringify(auth));
    fs.writeFileSync(
      path.join(state, 'batch.json'),
      JSON.stringify({ authId: auth.id, started, completed: [], needsOwner: [], merged: [] }),
    );
  }
  fs.writeFileSync(path.join(dir, 'github.json'), JSON.stringify(github));
  prepare?.(state, dir);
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
      ...(workDir ? ['-WorkDir', workDir] : []),
      ...flags,
    ],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        GSX_MOCK_DIR: dir,
        GSX_RECONCILE_GITHUB_FIXTURE: path.join(dir, 'github.json'),
        ...env,
      },
    },
  );
  const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '') : '');
  const jsonl = (f) =>
    read(f)
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l));
  return {
    r,
    calls: read(path.join(dir, 'calls.log')).trim().split('\n').filter(Boolean),
    final: JSON.parse(read(path.join(state, 'state.json')) || '{}'),
    runs: jsonl(path.join(state, 'telemetry', 'runs.jsonl')),
    ledger: JSON.parse(read(path.join(state, 'batch.json')) || '{}'),
    lockLeft: fs.existsSync(path.join(state, 'LOCK')),
  };
}

test(
  'two tickets then idle: each claim reconciled, one outcome per run, lock released',
  opts,
  () => {
    const s = scenario([
      result('AUTOPILOT: CONTINUE GSX-1 merged'),
      jira('GSX-1', 'Done', ['auto-merged']),
      result('AUTOPILOT: CONTINUE GSX-2 merged'),
      jira('GSX-2', 'Done', ['auto-merged']),
      result('AUTOPILOT: IDLE nothing'),
    ]);
    assert.equal(s.final.terminal, 'idle');
    assert.equal(s.final.ticketsDone, 2);
    assert.deepEqual(s.ledger.completed, ['GSX-1', 'GSX-2']);
    assert.deepEqual(
      s.runs.filter((x) => x.outcome !== 'RECONCILE').map((x) => x.outcome),
      ['CONTINUE', 'CONTINUE', 'IDLE'],
    );
    assert.match(s.calls[0], /--output-format json/);
    assert.match(s.calls[0], /--session-id [0-9a-f-]{36}/);
    assert.match(s.calls[0], /--disable-slash-commands/);
    assert.equal(s.lockLeft, false);
  },
);

test(
  'batch limit counts reconciled tickets, not executions, and caps at the authorization',
  opts,
  () => {
    const outs = [];
    for (const i of [1, 2, 3])
      outs.push(
        result(`AUTOPILOT: CONTINUE GSX-${i} merged`),
        jira(`GSX-${i}`, 'Done', ['auto-merged']),
      );
    const s = scenario(outs, { auth: { ...AUTH, maxTickets: 2 } });
    assert.equal(s.final.terminal, 'batch-complete');
    assert.equal(s.final.ticketsDone, 2);
    assert.equal(s.calls.length, 4); // 2 runs + 2 Jira lookups; the third ticket is never started
  },
);

test('batch overrun by claim: a ticket the gate never started is not counted', opts, () => {
  const s = scenario(
    [result('AUTOPILOT: CONTINUE GSX-4 merged'), jira('GSX-4', 'Done', ['auto-merged'])],
    { github: merged(4) },
  );
  assert.equal(s.final.terminal, 'unreconciled');
  assert.equal(s.final.ticketsDone, 0);
  assert.deepEqual(s.ledger.completed, []);
});

test('no authorization, or an expired one, means no run at all', opts, () => {
  assert.equal(scenario([result('AUTOPILOT: IDLE x')], { auth: null }).r.status, 5);
  const expired = scenario([result('AUTOPILOT: IDLE x')], {
    auth: { ...AUTH, expiresAt: new Date(Date.now() - 1000).toISOString() },
  });
  assert.equal(expired.r.status, 5);
  assert.equal(expired.calls.length, 0);
});

test('claim contradicted by Jira or GitHub stops the batch and does not count', opts, () => {
  const jiraWrong = scenario([
    result('AUTOPILOT: CONTINUE GSX-1 merged'),
    jira('GSX-1', 'In Progress', []),
  ]);
  assert.equal(jiraWrong.final.terminal, 'unreconciled');
  const noPr = scenario(
    [result('AUTOPILOT: CONTINUE GSX-1 merged'), jira('GSX-1', 'Done', ['auto-merged'])],
    { github: [] },
  );
  assert.equal(noPr.final.terminal, 'unreconciled');
  const ownerButMerged = scenario([
    result('AUTOPILOT: CONTINUE GSX-1 needs-owner'),
    jira('GSX-1', 'In Progress', ['needs-owner']),
  ]);
  assert.equal(ownerButMerged.final.terminal, 'unreconciled');
});

test('conflicting completion markers are never counted', opts, () => {
  const s = scenario([
    result('AUTOPILOT: CONTINUE GSX-1 needs-owner\nAUTOPILOT: CONTINUE GSX-1 merged'),
  ]);
  assert.equal(s.final.terminal, 'unreconciled');
  assert.equal(s.calls.length, 1);
  assert.equal(s.final.ticketsDone, 0);
});

test(
  'a failed execution with a completion marker is a crash, never a completed ticket',
  opts,
  () => {
    const s = scenario(
      Array(4).fill(
        result('AUTOPILOT: CONTINUE GSX-1 merged', {
          is_error: true,
          subtype: 'error_during_execution',
        }),
      ),
      { exits: { 1: 1, 2: 1, 3: 1, 4: 1 }, flags: ['-MaxCrashes', '3'] },
    );
    assert.equal(s.final.terminal, 'crashed');
    assert.equal(s.final.ticketsDone, 0);
    assert.ok(s.runs.every((x) => x.outcome === 'CRASH'));
  },
);

test('usage limit resumes the same session instead of starting over', opts, () => {
  const limit = JSON.stringify({
    type: 'result',
    subtype: 'success',
    is_error: true,
    session_id: 'sess-limit',
    result: "You've hit your limit",
  });
  const s = scenario(
    [
      limit,
      result('AUTOPILOT: CONTINUE GSX-3 merged'),
      jira('GSX-3', 'Done', ['auto-merged']),
      result('AUTOPILOT: IDLE x'),
    ],
    { exits: { 1: 1 } },
  );
  assert.deepEqual(
    s.runs.filter((x) => x.outcome !== 'RECONCILE').map((x) => x.outcome),
    ['LIMIT', 'CONTINUE', 'IDLE'],
  );
  assert.match(s.calls[1], /--resume sess-limit/);
  assert.match(s.calls[1], /interrupted by a usage limit/);
  assert.doesNotMatch(s.calls[1], /--session-id/);
});

test('a persisted checkpoint is resumed after the runner itself restarts', opts, () => {
  const s = scenario([result('AUTOPILOT: IDLE x')], {
    prepare: (st) =>
      fs.writeFileSync(
        path.join(st, 'state.json'),
        JSON.stringify({
          authId: 't1',
          status: 'waiting-limit',
          sessionId: 'sess-saved',
          resumeAt: new Date(Date.now() - 1000).toISOString(),
          waits: 1,
          resumes: 0,
          ticketsDone: 0,
        }),
      ),
  });
  assert.match(s.calls[0], /--resume sess-saved/);
  assert.equal(s.final.terminal, 'idle');
  const other = scenario([result('AUTOPILOT: IDLE x')], {
    prepare: (st) =>
      fs.writeFileSync(
        path.join(st, 'state.json'),
        JSON.stringify({ authId: 'someone-else', status: 'waiting-limit', sessionId: 'sess-old' }),
      ),
  });
  assert.doesNotMatch(other.calls[0], /--resume/);
});

test('a finished run that mentions a limit is not treated as a limit', opts, () => {
  const s = scenario([result('Fixed the usage limit page.\nAUTOPILOT: IDLE x')]);
  assert.deepEqual(
    s.runs.map((x) => x.outcome),
    ['IDLE'],
  );
});

test('existing STOP file blocks start and is not deleted; -ClearStop overrides', opts, () => {
  const stop = (st) => fs.writeFileSync(path.join(st, 'STOP'), '');
  const blocked = scenario([result('AUTOPILOT: IDLE x')], { prepare: stop });
  assert.equal(blocked.r.status, 3);
  assert.equal(blocked.calls.length, 0);
  assert.equal(
    scenario([result('AUTOPILOT: IDLE x')], { prepare: stop, flags: ['-ClearStop'] }).final
      .terminal,
    'idle',
  );
});

test('a live LOCK prevents a second instance; a stale one is replaced', opts, () => {
  const live = scenario([result('AUTOPILOT: IDLE x')], {
    prepare: (st) =>
      fs.writeFileSync(path.join(st, 'LOCK'), JSON.stringify({ pid: process.pid, started: 'now' })),
  });
  assert.equal(live.r.status, 4);
  assert.equal(live.calls.length, 0);
  assert.equal(
    scenario([result('AUTOPILOT: IDLE x')], {
      prepare: (st) =>
        fs.writeFileSync(path.join(st, 'LOCK'), JSON.stringify({ pid: 999999, started: 'old' })),
    }).final.terminal,
    'idle',
  );
});

test('STOP from the autopilot itself ends the batch', opts, () => {
  assert.equal(
    scenario([result('AUTOPILOT: STOP main is red')]).final.terminal,
    'stopped-by-autopilot',
  );
});

test('a stash dropped by a run is restored and the batch stops', opts, () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'gsx-repo-'));
  const git = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8' });
  git('init', '-q');
  git('config', 'user.email', 't@example.com');
  git('config', 'user.name', 't');
  fs.writeFileSync(path.join(repo, 'a.txt'), '1');
  git('add', '.');
  git('commit', '-qm', 'init');
  fs.writeFileSync(path.join(repo, 'a.txt'), '2');
  git('stash', 'push', '-m', 'autopilot-wip GSX-20');
  const s = scenario([result('AUTOPILOT: IDLE x')], {
    workDir: repo,
    env: { GSX_MOCK_DROP_STASH: '1' },
  });
  assert.equal(s.final.terminal, 'recovery-restored');
  assert.match(git('stash', 'list'), /autopilot-wip GSX-20/);
});
