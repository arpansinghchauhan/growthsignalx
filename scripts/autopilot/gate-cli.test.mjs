import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { grantLine } from './jira.lib.mjs';

const auth = () => ({
  id: 'cli-synthetic',
  issuedBy: 'owner',
  repo: 'synthetic/repo',
  baseBranch: 'main',
  jira: { issue: 'GSX-100', approvalCommentId: '1', approvedBy: 'owner-acct' },
  maxTickets: 1,
  tickets: ['GSX-1'],
  acceptanceCriteria: ['tests pass'],
  dependencies: { 'GSX-1': [] },
  expiresAt: new Date(Date.now() + 86400000).toISOString(),
  excludedActions: ['deploy'],
  excludedPaths: ['secret/**'],
  autoMerge: true,
  deploymentEffect: 'none',
  deploymentBehavior: { autoDeployOnMerge: false, evidenceRef: 'synthetic-only' },
  limits: { maxRuntimeMinutes: 15, maxBudgetUsd: 1 },
  recoveryPath: 'owner reverts using a checked PR',
});
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'gsx-cli-'));
const write = (dir, file, value) => fs.writeFileSync(path.join(dir, file), JSON.stringify(value));
const run = (script, args, env = {}) =>
  spawnSync(process.execPath, [path.join(import.meta.dirname, script), ...args], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });

test('live gate in fixture mode rejects altered local terms and unpinned owner', () => {
  const dir = temp();
  try {
    const a = auth();
    write(dir, 'AUTHORIZATION.json', a);
    write(dir, 'jira.json', {
      'GSX-100': {
        key: 'GSX-100',
        status: 'In Progress',
        commentsComplete: true,
        comments: [
          { id: '1', author: ['owner-acct'], created: '2026-12-16T00:00:00Z', body: grantLine(a) },
        ],
        labels: [],
        blockedBy: [],
      },
    });
    const env = {
      GSX_ALLOW_FIXTURES: '1',
      GSX_JIRA_FIXTURE: path.join(dir, 'jira.json'),
      GSX_OWNER_ACCOUNT_ID: 'owner-acct',
    };
    const check = (more = {}) =>
      run('gate.mjs', ['auth-check', '--live', '--state-dir', dir], { ...env, ...more });
    assert.equal(check().status, 0);
    assert.notEqual(check({ GSX_OWNER_ACCOUNT_ID: 'other-acct' }).status, 0);
    write(dir, 'AUTHORIZATION.json', {
      ...a,
      limits: { maxRuntimeMinutes: 480, maxBudgetUsd: 100 },
      excludedPaths: [],
    });
    assert.notEqual(check().status, 0);
    write(dir, 'AUTHORIZATION.json', a);
    // Fixture mode may not fall through to actual GitHub commands.
    assert.notEqual(run('gate.mjs', ['open-prs', '--state-dir', dir], env).status, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('accounting CLI requires explicit one-time init; unknown usage remains reserved', () => {
  const dir = temp();
  try {
    write(dir, 'AUTHORIZATION.json', auth());
    const usage = (cmd, ...args) => run('usage.mjs', [cmd, dir, ...args]);
    assert.notEqual(usage('get').status, 0);
    assert.equal(usage('init').status, 0);
    assert.notEqual(usage('init').status, 0);
    assert.equal(usage('reserve', 'first').status, 0);
    write(dir, 'result.json', { type: 'result' });
    assert.notEqual(usage('settle', 'first', '1', path.join(dir, 'result.json')).status, 0);
    assert.notEqual(usage('get').status, 0);
    assert.notEqual(usage('reserve', 'second').status, 0);
    assert.notEqual(usage('init').status, 0);
    assert.equal(
      JSON.parse(fs.readFileSync(path.join(dir, 'usage.json'), 'utf8')).pendingRun,
      'first',
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
