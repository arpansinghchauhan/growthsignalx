import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateMerge, startTicket, ticketOfBranch, validateAuthorization } from './gate.lib.mjs';
import { evaluateFiles } from './policy.mjs';
import { parseJiraAnswer, reconcile } from './reconcile.lib.mjs';

const NOW = new Date('2026-12-16T10:00:00Z');
const H = 'a'.repeat(40);
const auth = (o = {}) => ({
  id: 'a1',
  issuedBy: 'owner',
  maxTickets: 2,
  tickets: ['GSX-30', 'GSX-31', 'GSX-32'],
  expiresAt: '2026-12-18T10:00:00Z',
  excludedActions: ['deploy'],
  deploymentEffect: 'none',
  ...o,
});
const ledger = (o = {}) => ({
  authId: 'a1',
  started: ['GSX-30'],
  completed: [],
  needsOwner: [],
  merged: [],
  ...o,
});
const pr = (o = {}) => ({
  number: 40,
  headRefName: 'GSX-30-thing',
  headRefOid: H,
  baseRefName: 'main',
  state: 'OPEN',
  isDraft: false,
  ...o,
});
const ctx = (o = {}) => ({
  auth: auth(),
  ledger: ledger(),
  pr: pr(),
  files: ['apps/api/src/a.ts'],
  checkRuns: [{ name: 'build', status: 'COMPLETED', conclusion: 'SUCCESS', head_sha: H }],
  comments: [
    {
      user: { login: 'me' },
      created_at: '2026-12-16T09:00:00Z',
      body: `REVIEW-RECORD v1 head=${H} verdict=APPROVE round=1`,
    },
  ],
  login: 'me',
  now: NOW,
  ...o,
});

test('authorization must be explicit, bounded, expiring and exclude actions', () => {
  assert.equal(validateAuthorization(auth(), NOW).ok, true);
  for (const [bad, why] of [
    [null, /no authorization/],
    [auth({ expiresAt: '2026-12-16T09:00:00Z' }), /expired/],
    [auth({ expiresAt: undefined }), /expiresAt/],
    [auth({ expiresAt: '2027-03-01T00:00:00Z' }), /14 days/],
    [auth({ maxTickets: 0 }), /maxTickets/],
    [auth({ tickets: [] }), /eligible/],
    [auth({ tickets: ['GSX-30'], maxTickets: 2 }), /exceeds/],
    [auth({ excludedActions: [] }), /excludedActions/],
    [auth({ deploymentEffect: 'production' }), /deploymentEffect/],
  ])
    assert.match(validateAuthorization(bad, NOW).reason, why);
});

test('batch limit: tickets outside scope or beyond maxTickets cannot be started; resuming is allowed', () => {
  assert.equal(startTicket(auth(), ledger({ started: [] }), 'GSX-99').ok, false);
  assert.equal(startTicket(auth(), ledger({ started: ['GSX-30', 'GSX-31'] }), 'GSX-32').ok, false);
  assert.equal(startTicket(auth(), ledger({ started: ['GSX-30', 'GSX-31'] }), 'GSX-31').ok, true);
  assert.equal(startTicket(auth(), ledger({ completed: ['GSX-30'] }), 'GSX-30').ok, false);
  assert.equal(startTicket(auth(), ledger({ authId: 'old' }), 'GSX-30').ok, false);
});

test('merge gate passes only when every condition holds, and pins the reviewed head', () => {
  const r = evaluateMerge(ctx());
  assert.equal(r.ok, true);
  assert.equal(r.head, H);
});

test('merge gate: unauthorized or unstarted PRs are refused', () => {
  assert.match(
    evaluateMerge(ctx({ pr: pr({ headRefName: 'GSX-99-x' }) })).reasons.join(),
    /not an authorized ticket/,
  );
  assert.match(
    evaluateMerge(ctx({ pr: pr({ headRefName: 'feature/random' }) })).reasons.join(),
    /not an authorized ticket/,
  );
  assert.match(
    evaluateMerge(ctx({ pr: pr({ headRefName: 'GSX-31-x' }) })).reasons.join(),
    /never started/,
  );
  assert.match(
    evaluateMerge(ctx({ ledger: ledger({ merged: [1, 2] }) })).reasons.join(),
    /merge limit/,
  );
});

test('merge gate: missing, stale or ambiguous checks and a stale review block the merge', () => {
  assert.match(evaluateMerge(ctx({ checkRuns: [] })).reasons.join(), /missing/);
  assert.match(
    evaluateMerge(
      ctx({
        checkRuns: [{ name: 'build', status: 'COMPLETED', conclusion: 'STALE', head_sha: H }],
      }),
    ).reasons.join(),
    /stale/,
  );
  assert.match(
    evaluateMerge(
      ctx({ checkRuns: [{ name: 'build', status: 'COMPLETED', conclusion: null, head_sha: H }] }),
    ).reasons.join(),
    /ambiguous/,
  );
  const newer = ctx({
    pr: pr({ headRefOid: 'b'.repeat(40) }),
    checkRuns: [
      { name: 'build', status: 'COMPLETED', conclusion: 'SUCCESS', head_sha: 'b'.repeat(40) },
    ],
  });
  assert.match(evaluateMerge(newer).reasons.join(), /no approving review record/);
});

test('merge gate: autopilot infrastructure, deployment files and migrations are left for the owner', () => {
  for (const f of [
    'scripts/review/lib.mjs',
    'scripts/autopilot/classify.lib.mjs',
    'scripts/reports/lib.mjs',
    'scripts/usage/lib.mjs',
    'scripts/autopilot.ps1',
    'docs/AUTOPILOT.md',
    '.github/workflows/ci.yml',
    'docs/ADR/0003-publish-gate.md',
  ]) {
    assert.equal(evaluateMerge(ctx({ files: ['apps/api/src/a.ts', f] })).ok, false, f);
  }
  assert.match(
    evaluateMerge(ctx({ files: ['render.yaml'] })).reasons.join(),
    /deployment-affecting/,
  );
  assert.match(
    evaluateMerge(ctx({ files: ['apps/api/prisma/migrations/1_x/migration.sql'] })).reasons.join(),
    /migration/,
  );
  assert.equal(
    evaluateMerge(
      ctx({
        auth: auth({ allowMigrations: true }),
        files: ['apps/api/prisma/migrations/1_x/migration.sql'],
      }),
    ).ok,
    true,
  );
  assert.equal(evaluateFiles(['apps/web/app/page.tsx', 'docs/features/Feature005.md']).ok, true);
});

test('merge gate: owner-approved low-risk autonomous merging stays possible; autoMerge:false disables it', () => {
  assert.equal(evaluateMerge(ctx()).ok, true);
  assert.match(
    evaluateMerge(ctx({ auth: auth({ autoMerge: false }) })).reasons.join(),
    /autonomous merging/,
  );
});

test('ticketOfBranch', () => {
  assert.equal(ticketOfBranch('GSX-24-triage'), 'GSX-24');
  assert.equal(ticketOfBranch('xGSX-24'), null);
});

test('reconcile: merged needs a merged PR plus Jira Done and auto-merged', () => {
  const prs = [{ number: 5, headRefName: 'GSX-30-x', state: 'MERGED' }];
  assert.equal(
    reconcile({
      ticket: 'GSX-30',
      claim: 'merged',
      jira: { ticket: 'GSX-30', status: 'Done', labels: ['auto-merged'] },
      prs,
    }).ok,
    true,
  );
  assert.equal(
    reconcile({ ticket: 'GSX-30', claim: 'merged', jira: { status: 'In Review', labels: [] }, prs })
      .ok,
    false,
  );
  assert.equal(
    reconcile({
      ticket: 'GSX-30',
      claim: 'merged',
      jira: { status: 'Done', labels: ['auto-merged'] },
      prs: [],
    }).ok,
    false,
  );
  assert.equal(reconcile({ ticket: 'GSX-30', claim: 'merged', jira: null, prs }).ok, false);
});

test('reconcile: needs-owner contradicted by a merged PR', () => {
  const prs = [{ number: 5, headRefName: 'GSX-30-x', state: 'MERGED' }];
  assert.equal(
    reconcile({
      ticket: 'GSX-30',
      claim: 'needs-owner',
      jira: { status: 'In Progress', labels: ['needs-owner'] },
      prs: [],
    }).ok,
    true,
  );
  assert.equal(
    reconcile({
      ticket: 'GSX-30',
      claim: 'needs-owner',
      jira: { status: 'In Progress', labels: ['needs-owner'] },
      prs,
    }).ok,
    false,
  );
});

test('parseJiraAnswer finds the JSON object inside a Claude result', () => {
  const raw = JSON.stringify({
    result: 'Here: {"ticket":"GSX-30","status":"Done","labels":["auto-merged"]}',
  });
  assert.deepEqual(parseJiraAnswer(raw), {
    ticket: 'GSX-30',
    status: 'Done',
    labels: ['auto-merged'],
  });
  assert.equal(parseJiraAnswer('no json'), null);
});
