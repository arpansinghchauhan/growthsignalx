// Unattended recovery (GSX-88): LOCK liveness by held handle and the watchdog's restart decision. Windows PowerShell 5.1.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '..', '..');
const service = path.join(root, 'scripts', 'autopilot-service.ps1');
const opts = { skip: process.platform !== 'win32' && 'needs Windows PowerShell' };
const ps = (command) =>
  spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', command], {
    encoding: 'utf8',
  });
const decide = (f) => {
  const hash = Object.entries({
    stopExists: false,
    lockHeld: false,
    taskState: 'Ready',
    status: 'running',
    terminal: '',
    recentRestarts: 0,
    maxRestarts: 4,
    ...f,
  })
    .map(([k, v]) => `${k}=${typeof v === 'boolean' ? (v ? '$true' : '$false') : `'${v}'`}`)
    .join(';');
  const r = ps(
    `. '${service}' -DotSource; $d = Get-WatchdogDecision @{${hash}}; "$($d.action)|$($d.reason)"`,
  );
  assert.equal(r.status, 0, r.stderr);
  const [action, ...reason] = r.stdout.trim().split('|');
  return { action, reason: reason.join('|') };
};

test('both scripts parse', opts, () => {
  for (const f of ['autopilot-service.ps1', 'autopilot.ps1']) {
    const r = ps(
      `$e = $null; [void][System.Management.Automation.Language.Parser]::ParseFile('${path.join(root, 'scripts', f)}', [ref]$null, [ref]$e); $e.Count`,
    );
    assert.equal(r.stdout.trim(), '0', `${f}: ${r.stdout}${r.stderr}`);
  }
});

test('watchdog restarts only an unclean death', opts, () => {
  const start = decide({ status: 'running' });
  assert.equal(start.action, 'start');
  assert.match(start.reason, /without a clean finish/);
  for (const status of ['idle-waiting', 'waiting-memory', 'waiting-limit', 'waiting-crash'])
    assert.equal(decide({ status }).action, 'start', status);
});

test(
  'watchdog never restarts over STOP, a live runner, a running task, a clean finish or no state',
  opts,
  () => {
    assert.equal(decide({ stopExists: true }).action, 'none');
    assert.equal(decide({ lockHeld: true }).action, 'none');
    assert.equal(decide({ taskState: 'Running' }).action, 'none');
    assert.equal(decide({ status: '' }).action, 'none');
    for (const terminal of [
      'stopped',
      'unreconciled',
      'recovery-restored',
      'authority-lost',
      'paid-api-configured',
    ]) {
      const d = decide({ status: 'finished', terminal });
      assert.equal(d.action, 'none', terminal);
      assert.match(d.reason, /needs the owner/);
    }
  },
);

test('watchdog is rate limited and then asks for the owner instead of looping', opts, () => {
  assert.equal(decide({ recentRestarts: 3 }).action, 'start');
  const held = decide({ recentRestarts: 4 });
  assert.equal(held.action, 'hold');
  assert.match(held.reason, /owner must look/);
});

test('LOCK liveness follows the open handle, not the PID', opts, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsx-lock-'));
  const lock = path.join(dir, 'LOCK');
  const probe = () => ps(`. '${service}' -DotSource; Test-LockHeld '${lock}'`).stdout.trim();
  try {
    assert.equal(probe(), 'False', 'no file');
    // A live PID that does not hold the file: exactly what a PID reused after a reboot looks like.
    fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, started: 'old' }));
    assert.equal(probe(), 'False', 'live PID, nobody holds the LOCK');
    const fd = fs.openSync(lock, 'r+');
    try {
      assert.equal(probe(), 'True', 'held open by a running process');
    } finally {
      fs.closeSync(fd);
    }
    assert.equal(probe(), 'False', 'released when the process ends');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ensure binds its parameters and does nothing when the task is not registered', opts, () => {
  // A variable named like a script parameter ($Now) once made every scheduled invocation fail at its first line.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsx-ensure-'));
  try {
    fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ status: 'running' }));
    const r = spawnSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        service,
        'ensure',
        '-StateDir',
        dir,
        '-TaskName',
        'GSX-Not-Registered-Selftest',
        '-LogDir',
        dir,
      ],
      { encoding: 'utf8' },
    );
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(r.stderr.trim(), '');
    assert.equal(
      fs.existsSync(path.join(dir, 'autopilot.log')),
      false,
      'it must not log or start anything',
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---- the watchdog fails closed on damaged evidence and reconciles an abandoned child (PR #46 review, finding 3) ----------
const NOW = '2026-12-22T10:00:00';
const harness = (dir, input) => {
  const script = path.join(dir, 'plan.ps1');
  fs.writeFileSync(
    script,
    [
      `. '${service}' -DotSource`,
      `$in = [Environment]::GetEnvironmentVariable('PLAN_INPUT') | ConvertFrom-Json`,
      `$script:procs = @($in.procs)`,
      `$plan = Get-EnsurePlan '${dir}' "$($in.taskState)" ([datetime]::ParseExact($in.now, 's', $null)) ([int]$in.max) { $script:procs } 4242`,
      `[pscustomobject]@{ action = $plan.decision.action; reason = $plan.decision.reason; kill = @($plan.kill); persist = $plan.persist } | ConvertTo-Json -Depth 5 -Compress`,
    ].join('\n'),
  );
  const r = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        PLAN_INPUT: JSON.stringify({ taskState: 'Ready', now: NOW, max: 4, procs: [], ...input }),
      },
    },
  );
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const j = JSON.parse(r.stdout.trim());
  return { ...j, kill: [j.kill].flat().filter((x) => x != null) };
};
const withDir = (files, f) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsx-plan-'));
  try {
    for (const [name, content] of Object.entries(files))
      fs.writeFileSync(path.join(dir, name), content);
    return f(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};
const state = (o = {}) => JSON.stringify({ status: 'running', ...o });

test('an unreadable or unknown state.json is ambiguous: hold, never a restart', opts, () => {
  for (const [label, content] of [
    ['garbage', '{not json'],
    ['empty file', ''],
    ['whitespace', '   \n'],
    ['array root', '[1,2]'],
    ['no status', '{"authId":"x"}'],
    ['unknown status', '{"status":"exploded"}'],
  ])
    withDir({ 'state.json': content }, (dir) => {
      const p = harness(dir, {});
      assert.equal(p.action, 'hold', label);
      assert.match(p.reason, /ambiguous/, label);
      assert.deepEqual(p.kill, [], label);
    });
  // no state at all is the owner's first start, and a clean finish is the owner's: neither is a restart
  withDir({}, (dir) => assert.equal(harness(dir, {}).action, 'none'));
  withDir({ 'state.json': state({ status: 'finished', terminal: 'stopped' }) }, (dir) =>
    assert.equal(harness(dir, {}).action, 'none'),
  );
  // STOP outranks everything, damaged state included
  withDir({ 'state.json': '{oops', STOP: '' }, (dir) =>
    assert.equal(harness(dir, {}).action, 'none'),
  );
});

test(
  'a corrupt watchdog.json holds and is never rewritten; a missing one is just no history',
  opts,
  () => {
    const stamp = (m) => new Date(Date.parse(NOW + 'Z') - m * 60000).toISOString().slice(0, 19);
    for (const [label, content] of [
      ['garbage', '{nope'],
      ['empty (a write that died halfway)', ''],
      ['array root', '[]'],
      ['bad timestamp', JSON.stringify({ restarts: ['yesterday-ish'] })],
      ['future entry', JSON.stringify({ restarts: ['2026-12-23T10:00:00'] })],
      ['wrong type', JSON.stringify({ restarts: [12345] })],
    ])
      withDir(
        { 'state.json': state({ status: 'waiting-crash' }), 'watchdog.json': content },
        (dir) => {
          const p = harness(dir, {});
          assert.equal(p.action, 'hold', label);
          assert.match(p.reason, /history is unreliable/, label);
          assert.equal(p.persist, null, `${label}: nothing may be written over the evidence`);
          assert.equal(fs.readFileSync(path.join(dir, 'watchdog.json'), 'utf8'), content, label);
        },
      );
    withDir({ 'state.json': state({ status: 'waiting-crash' }) }, (dir) => {
      const p = harness(dir, {});
      assert.equal(p.action, 'start');
      assert.deepEqual([p.persist.restarts].flat().filter(Boolean), []);
    });
    // history is kept (24 h), counted (1 h) and bounds the restarts
    withDir(
      {
        'state.json': state({ status: 'waiting-crash' }),
        'watchdog.json': JSON.stringify({
          restarts: [stamp(10), stamp(20), stamp(90), stamp(3000)],
        }),
      },
      (dir) => {
        const p = harness(dir, {});
        assert.equal(p.action, 'start', 'two inside the hour');
        assert.deepEqual(
          [p.persist.restarts].flat().length,
          3,
          'the 50 h old entry is pruned, the rest kept',
        );
      },
    );
    withDir(
      {
        'state.json': state({ status: 'waiting-crash' }),
        'watchdog.json': JSON.stringify({ restarts: [stamp(5), stamp(10), stamp(20), stamp(30)] }),
      },
      (dir) => {
        const p = harness(dir, {});
        assert.equal(p.action, 'hold');
        assert.match(p.reason, /owner must look/);
      },
    );
  },
);

const claudeProc = (o = {}) => ({
  ProcessId: 7001,
  ParentProcessId: 6000,
  Name: 'node.exe',
  CommandLine:
    'node claude -p "Follow the autopilot instructions provided on stdin. They are docs/AUTOPILOT.md" --session-id 11111111-2222-3333-4444-555555555555',
  CreationDate: '2026-12-22T09:30:30',
  ...o,
});
const running = {
  'state.json': state({
    sessionId: '11111111-2222-3333-4444-555555555555',
    startedAt: '2026-12-22T09:30:00',
  }),
};

test(
  'an abandoned claude child of the dead runner is positively identified before the restart',
  opts,
  () => {
    withDir(running, (dir) => {
      const p = harness(dir, {
        procs: [claudeProc(), { ProcessId: 9, Name: 'chrome.exe', CommandLine: 'chrome' }],
      });
      assert.equal(p.action, 'start');
      assert.deepEqual(p.kill, [7001]);
    });
    withDir(running, (dir) => {
      const p = harness(dir, { procs: [] });
      assert.equal(p.action, 'start');
      assert.deepEqual(p.kill, []);
    });
    // a stale session id from a finished run with nothing alive is not an orphan
    withDir(
      {
        'state.json': state({
          status: 'waiting-limit',
          sessionId: 'aaaaaaaa-0000-0000-0000-000000000000',
          startedAt: '2026-12-22T01:00:00',
        }),
      },
      (dir) => assert.equal(harness(dir, {}).action, 'start'),
    );
  },
);

test(
  'a process that only looks like the child is never closed, and blocks the restart',
  opts,
  () => {
    const ambiguous = [
      // someone resumed the autopilot session by hand
      claudeProc({ CommandLine: 'node claude --resume 11111111-2222-3333-4444-555555555555' }),
      // an editor that merely has the id in its arguments
      claudeProc({ Name: 'code.exe' }),
      // created long before the recorded run: not that run's child
      claudeProc({ CreationDate: '2026-12-22T08:00:00' }),
    ];
    for (const proc of ambiguous)
      withDir(running, (dir) => {
        const p = harness(dir, { procs: [proc, claudeProc({ ProcessId: 7002 })] });
        assert.equal(p.action, 'hold', JSON.stringify(proc));
        assert.match(p.reason, /second writer/);
        assert.deepEqual(p.kill, [], 'one doubtful process means none are closed');
      });
    // a run was in progress but the state records no session: the child cannot be identified
    withDir({ 'state.json': state() }, (dir) => {
      const p = harness(dir, {});
      assert.equal(p.action, 'hold');
      assert.match(p.reason, /second writer/);
    });
    // the watchdog's own process is never a candidate
    withDir(running, (dir) =>
      assert.equal(harness(dir, { procs: [claudeProc({ ProcessId: 4242 })] }).kill.length, 0),
    );
  },
);

test('orphans are not even looked for when the restart is not due', opts, () => {
  withDir({ ...running, STOP: '' }, (dir) => {
    const p = harness(dir, { procs: [claudeProc({ Name: 'code.exe' })] });
    assert.equal(p.action, 'none');
  });
  withDir(running, (dir) => {
    const p = harness(dir, { taskState: 'Running', procs: [claudeProc({ Name: 'code.exe' })] });
    assert.equal(p.action, 'none');
  });
});

test('the history file is replaced atomically and leaves no temporary file', opts, () => {
  withDir({ 'watchdog.json': '{"restarts":[]}' }, (dir) => {
    const target = path.join(dir, 'watchdog.json');
    const r = ps(
      `. '${service}' -DotSource; Write-FileAtomic '${target}' '{"restarts":["2026-12-22T09:00:00"]}'`,
    );
    assert.equal(r.status, 0, r.stderr);
    assert.match(fs.readFileSync(target, 'utf8'), /09:00:00/);
    assert.deepEqual(fs.readdirSync(dir), ['watchdog.json']);
  });
});
