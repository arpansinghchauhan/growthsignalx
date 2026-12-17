// Orchestration tests: scripts/autopilot.ps1 against a mock CLI. Windows PowerShell 5.1 only.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { grantDigest, grantLine, mergeMarker } from './jira.lib.mjs';
import { initialUsage } from './usage-state.mjs';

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
    total_cost_usd: 0,
    result: text,
    usage: {
      input_tokens: 1,
      output_tokens: 2,
      cache_creation_input_tokens: 3,
      cache_read_input_tokens: 4,
    },
    ...extra,
  });
const head = (i) => 'a'.repeat(39) + i;
const mergeCommit = (i) => 'c'.repeat(39) + i;
const entryFor = (i, h = head(i)) => ({
  pr: 100 + i,
  head: h,
  mergeCommit: mergeCommit(i),
  ticket: `GSX-${i}`,
  ci: 'green',
});
const ghMerged = (...n) =>
  n.map((i) => ({
    number: 100 + i,
    headRefName: `GSX-${i}-x`,
    state: 'MERGED',
    headRefOid: head(i),
    mergeCommit: { oid: mergeCommit(i) },
  }));
const AUTH = {
  id: 't1',
  issuedBy: 'owner',
  repo: 'o/r',
  baseBranch: 'main',
  jira: { issue: 'GSX-100', approvalCommentId: '9', approvedBy: 'owner-acct' },
  maxTickets: 5,
  tickets: ['GSX-1', 'GSX-2', 'GSX-3', 'GSX-4', 'GSX-5', 'GSX-7'],
  acceptanceCriteria: ['tests pass'],
  dependencies: Object.fromEntries(
    ['GSX-1', 'GSX-2', 'GSX-3', 'GSX-4', 'GSX-5', 'GSX-7'].map((t) => [t, []]),
  ),
  expiresAt: new Date(Date.now() + 86400000).toISOString(),
  excludedActions: ['deploy to production'],
  excludedPaths: [],
  autoMerge: true,
  deploymentEffect: 'none',
  deploymentBehavior: { autoDeployOnMerge: false, evidenceRef: 'synthetic-owner-check' },
  limits: { maxRuntimeMinutes: 120, maxBudgetUsd: 20 },
  recoveryPath: 'revert the merge commit through a new PR',
};
const workstream = (a, extra = []) => ({
  key: 'GSX-100',
  commentsComplete: true,
  status: 'In Progress',
  labels: [],
  blockedBy: [],
  comments: [
    { id: '9', author: ['owner-acct'], created: '2026-12-15T10:00:00Z', body: grantLine(a) },
    ...extra,
  ],
});
const reviewed = (i, o = {}) => ({
  key: `GSX-${i}`,
  status: 'In Review',
  labels: ['auto-merged'],
  blockedBy: [],
  comments: [{ id: '1', author: [], created: 't', body: mergeMarker(entryFor(i)) }],
  ...o,
});

function scenario(
  outputs,
  {
    exits = {},
    flags = [],
    auth = AUTH,
    started = ['GSX-1', 'GSX-2', 'GSX-3', 'GSX-7'],
    completed = [],
    mergedTickets = [1, 2, 3],
    heads = {},
    github = ghMerged(1, 2, 3),
    jiraOverride = {},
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
    fs.writeFileSync(path.join(state, 'usage.json'), JSON.stringify(initialUsage(auth)));
    fs.writeFileSync(
      path.join(state, 'batch.json'),
      JSON.stringify({
        authId: auth.id,
        grantDigest: grantDigest(auth),
        fixtureOnly: true,
        started,
        completed,
        needsOwner: [],
        approvedMerges: [],
        merged: mergedTickets.map((i) => entryFor(i, heads[i])),
      }),
    );
  }
  const fx = { 'GSX-100': workstream(auth ?? AUTH) };
  for (const i of mergedTickets) fx[`GSX-${i}`] = reviewed(i);
  Object.assign(fx, jiraOverride);
  fs.writeFileSync(path.join(dir, 'jira.json'), JSON.stringify(fx));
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
      ...(flags.includes('-MinFreeMemoryMB') ? [] : ['-MinFreeMemoryMB', '0']),
      ...(workDir ? ['-WorkDir', workDir] : []),
      ...flags,
    ],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        GSX_MOCK_DIR: dir,
        GSX_RECONCILE_GITHUB_FIXTURE: path.join(dir, 'github.json'),
        GSX_ALLOW_FIXTURES: '1',
        GSX_OWNER_ACCOUNT_ID: 'owner-acct',
        GSX_JIRA_FIXTURE: path.join(dir, 'jira.json'),
        GSX_MOCK_JIRA_AFTER_FIRST: path.join(dir, 'jira-after.json'),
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
    dir,
    state,
  };
}

test(
  'two tickets then idle: each claim reconciled, one outcome per run, lock released',
  opts,
  () => {
    const s = scenario([
      result('AUTOPILOT: CONTINUE GSX-1 merged'),
      result('AUTOPILOT: CONTINUE GSX-2 merged'),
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
    for (const i of [1, 2, 3]) outs.push(result(`AUTOPILOT: CONTINUE GSX-${i} merged`));
    const s = scenario(outs, { auth: { ...AUTH, maxTickets: 2 } });
    assert.equal(s.final.terminal, 'batch-complete');
    assert.equal(s.final.ticketsDone, 2);
    assert.equal(s.calls.length, 2); // 2 runs; reconciliation is deterministic (no model turn); the third ticket is never started
  },
);

test('batch overrun by claim: a ticket the gate never started is not counted', opts, () => {
  const s = scenario([result('AUTOPILOT: CONTINUE GSX-4 merged')], { github: ghMerged(4) });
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

test(
  'claim contradicted by Jira, GitHub or the ledger stops the batch and does not count',
  opts,
  () => {
    const bad = (opts2, claim = 'merged') =>
      scenario([result(`AUTOPILOT: CONTINUE GSX-1 ${claim}`)], opts2).final.terminal;
    assert.equal(
      bad({ jiraOverride: { 'GSX-1': reviewed(1, { status: 'In Progress', labels: [] }) } }),
      'unreconciled',
    );
    assert.equal(bad({ github: [] }), 'unreconciled');
    assert.equal(
      bad({ github: [{ ...ghMerged(1)[0], headRefOid: 'b'.repeat(40) }] }),
      'unreconciled',
    );
    // a merged PR on GitHub for the branch prefix that the gate never approved is not enough
    assert.equal(
      bad({ mergedTickets: [], github: ghMerged(1), jiraOverride: { 'GSX-1': reviewed(1) } }),
      'unreconciled',
    );
    assert.equal(
      bad({ jiraOverride: { 'GSX-1': { ...reviewed(1), key: undefined } } }),
      'unreconciled',
    ); // missing ticket id
    assert.equal(
      bad({ jiraOverride: { 'GSX-1': reviewed(1, { status: 'Done' }) } }),
      'unreconciled',
    ); // agents never mark Done
    assert.equal(bad({ jiraOverride: { 'GSX-1': undefined } }), 'unreconciled'); // Jira unreadable: unverified
    assert.equal(
      bad(
        {
          jiraOverride: {
            'GSX-1': reviewed(1, { status: 'In Progress', labels: ['needs-owner'] }),
          },
        },
        'needs-owner',
      ),
      'unreconciled',
    ); // claimed needs-owner but the gate verified a merge
  },
);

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
    total_cost_usd: 0,
    result: "You've hit your limit",
  });
  const s = scenario(
    [limit, result('AUTOPILOT: CONTINUE GSX-3 merged'), result('AUTOPILOT: IDLE x')],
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

// ---- Regressions for the source-acceptance blockers: authority, resource limits, recovery ----
const gitRepo = () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'gsx-repo-'));
  const git = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 't@example.com');
  git('config', 'user.name', 't');
  fs.writeFileSync(path.join(repo, 'a.txt'), '1');
  git('add', '.');
  git('commit', '-qm', 'init');
  return { repo, git };
};
const branchWithCommit = ({ repo, git }, name) => {
  git('checkout', '-q', '-b', name);
  fs.writeFileSync(path.join(repo, 'b.txt'), name);
  git('add', '.');
  git('commit', '-qm', name);
  const sha = git('rev-parse', 'HEAD').trim();
  git('checkout', '-q', 'main');
  return sha;
};

test('no live Jira approval, a revoked one, or an unreadable Jira means no run', opts, () => {
  const none = scenario([result('AUTOPILOT: IDLE x')], {
    jiraOverride: { 'GSX-100': { ...workstream(AUTH), comments: [] } },
  });
  assert.equal(none.r.status, 5);
  assert.equal(none.calls.length, 0);
  const revoked = scenario([result('AUTOPILOT: IDLE x')], {
    jiraOverride: {
      'GSX-100': workstream(AUTH, [
        {
          id: '10',
          author: ['owner-acct'],
          created: '2026-12-16T00:00:00Z',
          body: 'AUTOPILOT-REVOKE t1',
        },
      ]),
    },
  });
  assert.equal(revoked.r.status, 5);
  const noJira = scenario([result('AUTOPILOT: IDLE x')], {
    jiraOverride: { 'GSX-100': undefined },
  });
  assert.equal(noJira.r.status, 5);
  assert.equal(noJira.calls.length, 0);
});

test('autoMerge omitted, or no cost ceiling, is not an authorization', opts, () => {
  const noOptIn = { ...AUTH };
  delete noOptIn.autoMerge;
  assert.equal(scenario([result('AUTOPILOT: IDLE x')], { auth: noOptIn }).r.status, 5);
  assert.equal(
    scenario([result('AUTOPILOT: IDLE x')], {
      auth: { ...AUTH, limits: { maxRuntimeMinutes: 60 } },
    }).r.status,
    5,
  );
});

test(
  'authority revoked in Jira after a run is re-checked before the next claim/resume',
  opts,
  () => {
    const s = scenario([result('AUTOPILOT: RETRY github down'), result('AUTOPILOT: IDLE x')], {
      prepare: (_st, dir) =>
        fs.writeFileSync(
          path.join(dir, 'jira-after.json'),
          JSON.stringify({ 'GSX-100': { ...workstream(AUTH), comments: [] } }),
        ),
      env: { GSX_MOCK_JIRA_SWAP: '1' },
    });
    assert.equal(s.final.terminal, 'authority-lost');
    assert.equal(s.calls.length, 1);
  },
);

test('expired authorization on a persisted checkpoint is not resumed', opts, () => {
  const s = scenario([result('AUTOPILOT: IDLE x')], {
    auth: { ...AUTH, expiresAt: new Date(Date.now() - 1000).toISOString() },
    prepare: (st) =>
      fs.writeFileSync(
        path.join(st, 'state.json'),
        JSON.stringify({
          authId: 't1',
          status: 'waiting-limit',
          sessionId: 'sess-saved',
          resumeAt: new Date(0).toISOString(),
        }),
      ),
  });
  assert.equal(s.r.status, 5);
  assert.equal(s.calls.length, 0);
});

test('restart does not reset the batch: ticket, runtime and cost bounds carry over', opts, () => {
  const tickets = scenario([result('AUTOPILOT: IDLE x')], {
    auth: { ...AUTH, maxTickets: 2 },
    completed: ['GSX-1', 'GSX-2'],
  });
  assert.equal(tickets.final.terminal, 'batch-complete');
  assert.equal(tickets.calls.length, 0);
  const time = scenario([result('AUTOPILOT: IDLE x')], {
    prepare: (st) =>
      fs.writeFileSync(
        path.join(st, 'usage.json'),
        JSON.stringify({
          ...initialUsage(AUTH),
          grantDigest: grantDigest(AUTH),
          minutes: 500,
          usd: 0,
        }),
      ),
  });
  assert.equal(time.final.terminal, 'runtime-limit');
  assert.equal(time.calls.length, 0);
  const cost = scenario([result('AUTOPILOT: IDLE x')], {
    prepare: (st) =>
      fs.writeFileSync(
        path.join(st, 'usage.json'),
        JSON.stringify({ ...initialUsage(AUTH), minutes: 1, usd: 25 }),
      ),
  });
  assert.equal(cost.final.terminal, 'budget-limit');
});

test(
  'every run carries the remaining budget cap, and a foreground run is killed at its time cap',
  opts,
  () => {
    const s = scenario([result('AUTOPILOT: IDLE x')]);
    assert.match(s.calls[0], /--max-budget-usd 20/);
    const slow = scenario([result('AUTOPILOT: IDLE x')], {
      flags: ['-MaxRunSeconds', '3'],
      env: { GSX_MOCK_SLEEP: '40' },
    });
    assert.equal(slow.final.terminal, 'run-timeout');
  },
);

test('a branch or stash that cannot be restored stops the batch as a failure', opts, () => {
  const g = gitRepo();
  branchWithCommit(g, 'GSX-9-wip');
  const s = scenario([result('AUTOPILOT: IDLE x')], {
    workDir: g.repo,
    env: { GSX_MOCK_LOSE_BRANCH: 'GSX-9-wip' }, // deletes the branch and prunes its commit
  });
  assert.equal(s.final.terminal, 'recovery-failed');
});

test(
  'an apparent CONTINUE does not excuse a deleted branch unless its exact head is the verified merge',
  opts,
  () => {
    const g = gitRepo();
    const sha = branchWithCommit(g, 'GSX-1-x');
    const unverified = scenario([result('AUTOPILOT: CONTINUE GSX-1 merged')], {
      workDir: g.repo,
      env: { GSX_MOCK_DELETE_BRANCH: 'GSX-1-x' },
    });
    assert.equal(unverified.final.terminal, 'recovery-restored'); // head differs from the merged head: work preserved
    assert.match(g.git('branch', '--list', 'GSX-1-x'), /GSX-1-x/);
    const g2 = gitRepo();
    const sha2 = branchWithCommit(g2, 'GSX-1-x');
    const verified = scenario(
      [result('AUTOPILOT: CONTINUE GSX-1 merged'), result('AUTOPILOT: IDLE x')],
      {
        workDir: g2.repo,
        heads: { 1: sha2 },
        github: [{ ...ghMerged(1)[0], headRefOid: sha2 }],
        jiraOverride: {
          'GSX-1': reviewed(1, {
            comments: [{ id: '1', author: [], created: 't', body: mergeMarker(entryFor(1, sha2)) }],
          }),
        },
        env: { GSX_MOCK_DELETE_BRANCH: 'GSX-1-x' },
      },
    );
    assert.equal(verified.final.terminal, 'idle');
    assert.doesNotMatch(g2.git('branch', '--list', 'GSX-1-x'), /GSX-1-x/);
    assert.ok(sha && sha2);
  },
);

test('work lost by a run that was killed mid-flight is checked on the next start', opts, () => {
  const g = gitRepo();
  const sha = branchWithCommit(g, 'GSX-9-wip');
  g.git('branch', '-D', 'GSX-9-wip'); // lost while the previous runner was dead
  const s = scenario([result('AUTOPILOT: IDLE x')], {
    workDir: g.repo,
    prepare: (st) =>
      fs.writeFileSync(
        path.join(st, 'recovery.json'),
        JSON.stringify({
          status: 'in-run',
          stashes: [],
          branches: [{ Name: 'GSX-9-wip', Sha: sha }],
        }),
      ),
  });
  assert.equal(s.final.terminal, 'recovery-restored');
  assert.match(g.git('branch', '--list', 'GSX-9-wip'), /GSX-9-wip/);
});

test('missing cost or damaged usage state cannot reset the batch', opts, () => {
  const unknown = scenario([result('AUTOPILOT: IDLE x', { total_cost_usd: null })]);
  assert.equal(unknown.final.terminal, 'usage-unknown');
  assert.equal(unknown.calls.length, 1);
  const damaged = scenario([result('AUTOPILOT: IDLE x')], {
    prepare: (st) => fs.writeFileSync(path.join(st, 'usage.json'), '{broken'),
  });
  assert.equal(damaged.final.terminal, 'usage-unknown');
  assert.equal(damaged.calls.length, 0);
});

// ---- Standing authorization: valid until revoked, no ticket count, no expiry -------------------------------
const STANDING = {
  id: 's1',
  issuedBy: 'owner',
  scope: 'standing',
  repo: 'o/r',
  baseBranch: 'main',
  jira: { issue: 'GSX-100', approvalCommentId: '9', approvedBy: 'owner-acct' },
  eligibility: { project: 'GSX', issueTypes: ['Story'], labels: ['v1'] },
  acceptanceCriteria: ['tests pass'],
  excludedActions: ['deploy to production'],
  excludedPaths: [],
  autoMerge: true,
  deploymentEffect: 'none',
  deploymentBehavior: { autoDeployOnMerge: false, evidenceRef: 'synthetic-owner-check' },
  limits: { maxRunMinutes: 60, maxDailyMinutes: 240 },
  recoveryPath: 'revert the merge commit through a new PR',
};
const story = (i, o = {}) => ({
  key: `GSX-${i}`,
  type: 'Story',
  status: 'To Do',
  labels: ['v1'],
  blockedBy: [],
  comments: [],
  ...o,
});
const standing = (outputs, o = {}) =>
  scenario(outputs, {
    auth: STANDING,
    flags: ['-MaxIdleChecks', '1', ...(o.flags ?? [])],
    ...o,
    jiraOverride: { __candidates: ['GSX-8'], 'GSX-8': story(8), ...o.jiraOverride },
  });

test('standing grant: no ticket count limit, runs past the old batch size until idle', opts, () => {
  const six = [1, 2, 3, 4, 5, 7];
  const s = standing(
    [...six.map((i) => result(`AUTOPILOT: CONTINUE GSX-${i} merged`)), result('AUTOPILOT: IDLE x')],
    { started: six.map((i) => `GSX-${i}`), mergedTickets: six, github: ghMerged(...six) },
  );
  assert.equal(s.final.terminal, 'idle');
  assert.equal(s.final.ticketsDone, 6);
  assert.equal(s.ledger.completed.length, 6);
});

test('standing grant: nothing eligible means no model run, only a free backlog check', opts, () => {
  const s = standing([result('AUTOPILOT: IDLE x')], {
    flags: ['-MaxIdleChecks', '2'],
    jiraOverride: { __candidates: [], 'GSX-8': undefined },
  });
  assert.equal(s.final.terminal, 'idle');
  assert.equal(s.calls.length, 0);
});

test('standing grant: a blocked or needs-owner story is skipped without a run', opts, () => {
  const blocked = standing([result('AUTOPILOT: IDLE x')], {
    jiraOverride: {
      'GSX-8': story(8, { blockedBy: [{ key: 'GSX-9', status: 'To Do' }] }),
    },
  });
  assert.equal(blocked.calls.length, 0);
  const owner = standing([result('AUTOPILOT: IDLE x')], {
    jiraOverride: { 'GSX-8': story(8, { labels: ['v1', 'needs-owner'] }) },
  });
  assert.equal(owner.calls.length, 0);
});

test(
  'standing grant: the daily time cap waits for the next UTC day instead of stopping',
  opts,
  () => {
    const today = new Date().toISOString().slice(0, 10);
    const s = standing([result('AUTOPILOT: IDLE x')], {
      flags: ['-MaxIdleChecks', '2'],
      prepare: (st) =>
        fs.writeFileSync(
          path.join(st, 'usage.json'),
          JSON.stringify({
            ...initialUsage(STANDING),
            minutes: 250,
            usd: 0,
            days: { [today]: { minutes: 250, usd: 0 } },
          }),
        ),
    });
    assert.equal(s.final.terminal, 'daily-cap');
    assert.equal(s.calls.length, 0);
  },
);

test('standing grant: a persistent usage limit is waited out, never given up on', opts, () => {
  const limit = JSON.stringify({
    type: 'result',
    subtype: 'success',
    is_error: true,
    session_id: 'sess-limit',
    total_cost_usd: 0,
    result: "You've hit your limit",
  });
  const s = standing([limit, limit, result('AUTOPILOT: CONTINUE GSX-3 merged')], {
    exits: { 1: 1, 2: 1 },
    flags: ['-MaxLimitWaits', '1', '-MaxIdleChecks', '1'],
  });
  assert.notEqual(s.final.terminal, 'limit-exhausted');
  assert.equal(s.final.ticketsDone, 1);
  assert.deepEqual(s.runs.filter((x) => x.outcome === 'LIMIT').length, 2);
});

test(
  'standing grant: revocation, a missing approval or a stale expiry field is no authority',
  opts,
  () => {
    const revoked = standing([result('AUTOPILOT: IDLE x')], {
      jiraOverride: {
        'GSX-100': workstream(STANDING, [
          {
            id: '10',
            author: ['owner-acct'],
            created: '2026-12-16T00:00:00Z',
            body: 'AUTOPILOT-REVOKE s1',
          },
        ]),
      },
    });
    assert.equal(revoked.r.status, 5);
    assert.equal(revoked.calls.length, 0);
    const mixed = standing([result('AUTOPILOT: IDLE x')], {
      auth: { ...STANDING, expiresAt: new Date(Date.now() + 1e9).toISOString() },
    });
    assert.equal(mixed.r.status, 5);
  },
);

test(
  'subscription mode: a huge estimated dollar cost never blocks work and no budget flag is passed',
  opts,
  () => {
    const today = new Date().toISOString().slice(0, 10);
    const s = standing([result('AUTOPILOT: CONTINUE GSX-1 merged'), result('AUTOPILOT: IDLE x')], {
      prepare: (st) =>
        fs.writeFileSync(
          path.join(st, 'usage.json'),
          JSON.stringify({
            ...initialUsage(STANDING),
            minutes: 10,
            usd: 5000,
            days: { [today]: { minutes: 10, usd: 5000 } },
          }),
        ),
    });
    assert.equal(s.final.terminal, 'idle');
    assert.equal(s.final.ticketsDone, 1);
    assert.ok(s.calls.length >= 1);
    assert.ok(s.calls.every((c) => !/--max-budget-usd/.test(c)));
  },
);

test(
  'subscription mode: an old grant that still lists dollar limits keeps working, ignoring them',
  opts,
  () => {
    const old = { ...STANDING, limits: { ...STANDING.limits, maxRunUsd: 1, maxDailyUsd: 1 } };
    const today = new Date().toISOString().slice(0, 10);
    const s = standing([result('AUTOPILOT: CONTINUE GSX-1 merged'), result('AUTOPILOT: IDLE x')], {
      auth: old,
      prepare: (st) =>
        fs.writeFileSync(
          path.join(st, 'usage.json'),
          JSON.stringify({
            ...initialUsage(old),
            usd: 99,
            days: { [today]: { minutes: 1, usd: 99 } },
          }),
        ),
    });
    assert.equal(s.final.ticketsDone, 1);
    assert.equal(s.final.terminal, 'idle');
  },
);

test(
  'interrupted run: settled from measured time at restart, no dollar settlement needed',
  opts,
  () => {
    const since = new Date(Date.now() - 20 * 60000).toISOString();
    const s = standing([result('AUTOPILOT: IDLE x')], {
      prepare: (st) =>
        fs.writeFileSync(
          path.join(st, 'usage.json'),
          JSON.stringify({
            ...initialUsage(STANDING),
            usd: 3,
            pendingRun: 'run-cut-off',
            pendingSince: since,
          }),
        ),
    });
    assert.equal(s.final.terminal, 'idle');
    const u = JSON.parse(fs.readFileSync(path.join(s.state, 'usage.json'), 'utf8'));
    assert.equal(u.pendingRun, null);
    assert.equal(u.interrupted.length, 1);
    assert.equal(u.interrupted[0].runId, 'run-cut-off');
    assert.equal(u.interrupted[0].usd, null);
    assert.ok(u.minutes >= 19.9 && u.minutes <= 61, String(u.minutes)); // capped by maxRunMinutes (60)
    assert.equal(u.usd, 3); // estimate untouched: unknown is never invented
  },
);

test('subscription mode: a configured API key or cloud route is refused', opts, () => {
  const s = standing([result('AUTOPILOT: IDLE x')], {
    env: { ANTHROPIC_API_KEY: 'test-not-real' },
  });
  assert.equal(s.final.terminal, 'paid-api-configured');
  assert.equal(s.calls.length, 0);
});

test('memory gate: the runner waits for free memory instead of starting a run', opts, () => {
  const s = standing([result('AUTOPILOT: IDLE x')], {
    flags: ['-MinFreeMemoryMB', '99999999', '-MaxIdleChecks', '1'],
  });
  assert.equal(s.calls.length, 0);
  assert.equal(s.final.terminal, 'memory-wait'); // in production it waits until memory is free or STOP
});
