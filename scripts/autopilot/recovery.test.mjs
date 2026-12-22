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
