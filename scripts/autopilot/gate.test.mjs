import assert from 'node:assert/strict';
import test from 'node:test';
import {
  authorityNow,
  authorizationSummary,
  confirmMerge,
  emptyLedger,
  evaluateAction,
  evaluateMerge,
  startTicket,
  ticketOfBranch,
  validateAuthorization,
  workAvailable,
} from './gate.lib.mjs';
import {
  allComments,
  grantDigest,
  grantLine,
  mergeMarker,
  normaliseIssue,
  planJiraSync,
  ticketEligible,
} from './jira.lib.mjs';
import { evaluateEffects, evaluateFiles } from './policy.mjs';
import { reconcile } from './reconcile.lib.mjs';

const identity = { ownerAccountId: 'owner-acct', actorAccountId: 'executor-acct' };
const authority = (a, ws, now) => authorityNow(a, ws, now, identity);
const NOW = new Date('2026-12-16T10:00:00Z');
const H = 'a'.repeat(40);
const M = 'c'.repeat(40);
const auth = (o = {}) => ({
  id: 'a1',
  issuedBy: 'owner',
  repo: 'o/r',
  baseBranch: 'main',
  jira: { issue: 'GSX-100', approvalCommentId: '9', approvedBy: 'owner-acct' },
  maxTickets: 2,
  tickets: ['GSX-30', 'GSX-31', 'GSX-32'],
  acceptanceCriteria: ['tests pass'],
  dependencies: { 'GSX-30': [], 'GSX-31': ['GSX-30'], 'GSX-32': [] },
  expiresAt: '2026-12-18T10:00:00Z',
  excludedActions: ['deploy'],
  excludedPaths: ['apps/web/secret/**'],
  autoMerge: true,
  deploymentEffect: 'none',
  deploymentBehavior: { autoDeployOnMerge: false, evidenceRef: 'synthetic-owner-check' },
  limits: { maxRuntimeMinutes: 120, maxBudgetUsd: 20 },
  recoveryPath: 'revert the merge commit through a new PR',
  ...o,
});
const ws = (a = auth(), o = {}) => ({
  key: 'GSX-100',
  commentsComplete: true,
  status: 'In Progress',
  labels: [],
  blockedBy: [],
  comments: [
    {
      id: '9',
      author: ['owner-acct'],
      created: '2026-12-15T10:00:00Z',
      body: `ok\n${grantLine(a)}`,
    },
  ],
  ...o,
});
const issue = (key, o = {}) => ({
  key,
  status: 'In Progress',
  labels: [],
  comments: [],
  blockedBy: [],
  ...o,
});
const ledger = (o = {}) => ({
  authId: 'a1',
  started: ['GSX-30'],
  completed: [],
  needsOwner: [],
  approvedMerges: [],
  merged: [],
  ...o,
});
const pr = (o = {}) => ({
  number: 40,
  repo: 'o/r',
  headRefName: 'GSX-30-thing',
  headRefOid: H,
  baseRefName: 'main',
  state: 'OPEN',
  isDraft: false,
  mergeable: 'MERGEABLE',
  mergeStateStatus: 'CLEAN',
  author: { login: 'me' },
  ...o,
});
const rec = (login = 'me', h = H, extra = ' session=s1 evidence=' + 'e'.repeat(64)) => ({
  user: { login },
  created_at: '2026-12-16T09:00:00Z',
  body: `REVIEW-RECORD v1 head=${h} verdict=APPROVE round=1${extra} independence=procedural`,
});
const ctx = (o = {}) => ({
  auth: auth(),
  ledger: ledger(),
  ws: ws(),
  jira: { issue: issue('GSX-30'), deps: {} },
  pr: pr(),
  files: ['apps/api/src/a.ts'],
  checkRuns: [{ name: 'build', status: 'COMPLETED', conclusion: 'SUCCESS', head_sha: H }],
  comments: [rec()],
  login: 'me',
  effects: {
    hooks: [],
    workflows: [{ path: '.github/workflows/ci.yml', content: 'run: pnpm test' }],
    deployments: [],
  },
  requiredContexts: ['build'],
  threads: 0,
  now: NOW,
  identity,
  ...o,
});
const why = (o) => evaluateMerge(ctx(o)).reasons.join(' | ');

test('authorization is explicit opt-in, bound to repo/branch/Jira, bounded and expiring', () => {
  assert.equal(validateAuthorization(auth(), NOW).ok, true);
  for (const [bad, re] of [
    [null, /no authorization/],
    [auth({ expiresAt: '2026-12-16T09:00:00Z' }), /expired/],
    [auth({ expiresAt: undefined }), /expiresAt/],
    [auth({ expiresAt: '2027-03-01T00:00:00Z' }), /14 days/],
    [auth({ maxTickets: 0 }), /maxTickets/],
    [auth({ tickets: [] }), /eligible/],
    [auth({ tickets: ['GSX-30'], maxTickets: 2 }), /exceeds/],
    [auth({ excludedActions: [] }), /excludedActions/],
    [auth({ excludedPaths: undefined }), /excludedPaths/],
    [auth({ autoMerge: undefined }), /autoMerge must be true/],
    [auth({ autoMerge: false }), /autoMerge must be true/],
    [auth({ repo: undefined }), /repo/],
    [auth({ baseBranch: undefined }), /baseBranch/],
    [auth({ jira: { issue: 'GSX-100' } }), /jira\./],
    [auth({ acceptanceCriteria: [] }), /acceptanceCriteria/],
    [auth({ dependencies: { 'GSX-30': [] } }), /dependencies/],
    [auth({ deploymentEffect: 'production' }), /deploymentEffect/],
    [auth({ deploymentBehavior: undefined }), /autoDeployOnMerge/],
    [auth({ limits: { maxRuntimeMinutes: 60 } }), /maxBudgetUsd/],
    [auth({ limits: undefined }), /limits/],
    [auth({ recoveryPath: '' }), /recoveryPath/],
  ])
    assert.match(validateAuthorization(bad, NOW).reason, re);
});

test('live authority: the local file is only a cache of the Jira approval', () => {
  assert.equal(authority(auth(), ws(), NOW).ok, true);
  assert.match(authority(auth(), null, NOW).reason, /no direct evidence/);
  assert.match(authority(auth(), ws(auth(), { key: 'GSX-1' }), NOW).reason, /not GSX-100/);
  assert.match(authority(auth(), ws(auth(), { comments: [] }), NOW).reason, /not found/);
  const other = ws(auth(), { comments: [{ ...ws().comments[0], author: ['intruder'] }] });
  assert.match(authority(auth(), other, NOW).reason, /named approver/);
  // the owner approved fewer tickets than the local file claims: no grant for the extra scope
  const narrow = ws(auth({ tickets: ['GSX-30', 'GSX-31'] }));
  assert.match(authority(auth(), narrow, NOW).reason, /does not match/);
  const revoked = ws(auth(), {
    comments: [
      ...ws().comments,
      {
        id: '10',
        author: ['owner-acct'],
        created: '2026-12-16T09:30:00Z',
        body: 'AUTOPILOT-REVOKE a1',
      },
    ],
  });
  assert.match(authority(auth(), revoked, NOW).reason, /revoked/);
  // a revoke by somebody else does not count
  const rogue = ws(auth(), {
    comments: [
      ...ws().comments,
      {
        id: '11',
        author: ['intruder'],
        created: '2026-12-16T09:30:00Z',
        body: 'AUTOPILOT-REVOKE a1',
      },
    ],
  });
  assert.equal(authority(auth(), rogue, NOW).ok, true);
});

test('start: no grant, wrong ticket, needs-owner, undeclared or unfinished dependency are refused', () => {
  const ok = (t, o = {}) => ({ issue: issue(t, o), deps: {} });
  assert.equal(startTicket(auth(), ledger({ started: [] }), 'GSX-30', ok('GSX-30')).ok, true);
  assert.equal(startTicket(auth(), ledger({ started: [] }), 'GSX-99', ok('GSX-99')).ok, false);
  assert.match(
    startTicket(auth(), ledger({ started: [] }), 'GSX-30', null).reason,
    /could not be read/,
  );
  assert.match(
    startTicket(
      auth(),
      ledger({ started: [] }),
      'GSX-30',
      ok('GSX-30', { labels: ['needs-owner'] }),
    ).reason,
    /needs-owner/,
  );
  assert.match(
    startTicket(
      auth(),
      ledger({ started: [] }),
      'GSX-30',
      ok('GSX-30', { blockedBy: [{ key: 'GSX-77', status: 'To Do' }] }),
    ).reason,
    /does not declare/,
  );
  assert.match(
    startTicket(auth(), ledger({ started: [] }), 'GSX-31', {
      issue: issue('GSX-31'),
      deps: { 'GSX-30': issue('GSX-30') },
    }).reason,
    /not finished/,
  );
  assert.equal(
    startTicket(auth(), ledger({ started: [] }), 'GSX-31', {
      issue: issue('GSX-31'),
      deps: { 'GSX-30': issue('GSX-30', { status: 'Done' }) },
    }).ok,
    true,
  );
  assert.equal(
    startTicket(auth(), ledger({ started: ['GSX-30', 'GSX-31'] }), 'GSX-32', ok('GSX-32')).ok,
    false,
  );
  assert.equal(
    startTicket(auth(), ledger({ started: ['GSX-30', 'GSX-31'] }), 'GSX-31', {
      issue: issue('GSX-31'),
      deps: { 'GSX-30': issue('GSX-30', { status: 'Done' }) },
    }).ok,
    true,
  );
  assert.equal(
    startTicket(auth(), ledger({ completed: ['GSX-30'] }), 'GSX-30', ok('GSX-30')).ok,
    false,
  );
  assert.equal(startTicket(auth(), ledger({ authId: 'old' }), 'GSX-30', ok('GSX-30')).ok, false);
});

test('merge gate passes when every condition holds, pins the reviewed head and never merges', () => {
  const r = evaluateMerge(ctx());
  assert.equal(r.ok, true, r.reasons.join());
  assert.equal(r.head, H);
  assert.match(r.reviewTrust, /procedural/);
});

test('merge gate: autoMerge omitted or false, no live grant, expired, wrong repo/base/ticket', () => {
  assert.match(why({ auth: auth({ autoMerge: undefined }) }), /autoMerge/);
  assert.match(why({ auth: auth({ autoMerge: false }) }), /autoMerge/);
  assert.match(why({ ws: null }), /no direct evidence/);
  assert.match(why({ ws: ws(auth(), { comments: [] }) }), /not found/);
  assert.match(why({ now: new Date('2027-01-30T00:00:00Z') }), /expired/);
  assert.match(why({ pr: pr({ repo: 'x/y' }) }), /not the granted o\/r/);
  assert.match(why({ pr: pr({ baseRefName: 'dev' }) }), /not the granted main/);
  assert.match(why({ pr: pr({ headRefName: 'GSX-99-x' }) }), /not an authorized ticket/);
  assert.match(why({ pr: pr({ headRefName: 'feature/random' }) }), /not an authorized ticket/);
  assert.match(
    why({ pr: pr({ headRefName: 'GSX-31-x' }), jira: { issue: issue('GSX-31'), deps: {} } }),
    /never started/,
  );
  assert.match(why({ ledger: ledger({ merged: [{ pr: 1 }, { pr: 2 }] }) }), /merge limit/);
});

test('merge gate: Jira eligibility - needs-owner, Done, unresolved dependency, no jira evidence', () => {
  assert.match(
    why({ jira: { issue: issue('GSX-30', { labels: ['needs-owner'] }), deps: {} } }),
    /needs-owner/,
  );
  assert.match(
    why({ jira: { issue: issue('GSX-30', { status: 'Done' }), deps: {} } }),
    /already Done/,
  );
  assert.match(why({ jira: null }), /could not be read/);
  const c = {
    pr: pr({ headRefName: 'GSX-31-x' }),
    ledger: ledger({ started: ['GSX-31'] }),
    jira: { issue: issue('GSX-31'), deps: { 'GSX-30': issue('GSX-30') } },
  };
  assert.match(why(c), /not finished/);
});

test('merge gate: unknown or present deployment effects block, even for ordinary source changes', () => {
  const eff = (o) => ({ hooks: [], workflows: [], deployments: [], ...o });
  assert.match(why({ effects: eff({ hooks: null }) }), /webhooks could not be read/);
  assert.match(why({ effects: eff({ workflows: null }) }), /workflow files could not be read/);
  assert.match(
    why({ effects: eff({ deployments: null }) }),
    /deployment history could not be read/,
  );
  assert.match(why({ effects: eff({ hooks: [{ id: 1 }] }) }), /webhook/);
  assert.match(why({ effects: eff({ deployments: [{ id: 1 }] }) }), /already has deployments/);
  assert.match(
    why({
      effects: eff({
        workflows: [{ path: '.github/workflows/d.yml', content: 'run: vercel deploy --prod' }],
      }),
    }),
    /looks like a deploy/,
  );
  assert.match(why({ auth: auth({ deploymentBehavior: {} }) }), /autoDeployOnMerge/); // validate catches it earlier in practice
  assert.equal(
    evaluateEffects({
      hooks: [],
      workflows: [],
      deployments: [],
      declared: { autoDeployOnMerge: false },
    }).ok,
    true,
  );
});

test('merge gate: required checks come from branch rules; unreadable rules, stale, pending or missing block', () => {
  assert.match(why({ requiredContexts: null }), /required checks could not be read/);
  assert.match(why({ requiredContexts: ['build', 'lint'] }), /"lint" is missing/);
  assert.match(why({ checkRuns: [] }), /missing/);
  assert.match(
    why({ checkRuns: [{ name: 'build', status: 'COMPLETED', conclusion: 'STALE', head_sha: H }] }),
    /stale/,
  );
  assert.match(
    why({ checkRuns: [{ name: 'build', status: 'COMPLETED', conclusion: null, head_sha: H }] }),
    /ambiguous/,
  );
  const b = 'b'.repeat(40);
  assert.match(
    why({
      pr: pr({ headRefOid: b }),
      checkRuns: [{ name: 'build', status: 'COMPLETED', conclusion: 'SUCCESS', head_sha: b }],
    }),
    /no approving review record/,
  );
});

test('merge gate: mergeability, current base and unresolved review threads', () => {
  assert.match(why({ pr: pr({ mergeStateStatus: 'BEHIND' }) }), /not cleanly mergeable/);
  assert.match(
    why({ pr: pr({ mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' }) }),
    /not cleanly mergeable/,
  );
  assert.match(
    why({ pr: pr({ mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' }) }),
    /not cleanly mergeable/,
  );
  assert.match(why({ threads: 2 }), /2 unresolved review thread/);
  assert.match(why({ threads: null }), /review threads could not be read/);
});

test('merge gate: protected, deployment, migration and grant-excluded paths; allowMigrations authorizes nothing', () => {
  for (const f of [
    'scripts/review/lib.mjs',
    'scripts/autopilot/classify.lib.mjs',
    'scripts/autopilot.ps1',
    'docs/AUTOPILOT.md',
    '.github/workflows/ci.yml',
    'docs/ADR/0003-publish-gate.md',
  ])
    assert.equal(evaluateMerge(ctx({ files: ['apps/api/src/a.ts', f] })).ok, false, f);
  assert.match(why({ files: ['render.yaml'] }), /deployment-affecting/);
  assert.match(why({ files: ['apps/web/secret/x.ts'] }), /excluded by the authorization/);
  const mig = ['apps/api/prisma/migrations/1_x/migration.sql'];
  assert.match(why({ files: mig }), /never autonomous/);
  const a = auth({ allowMigrations: true });
  assert.match(why({ auth: a, ws: ws(a), files: mig }), /never autonomous/);
  assert.equal(evaluateFiles(['apps/web/app/page.tsx', 'docs/features/Feature005.md']).ok, true);
});

test('merge gate: review provenance is required; trial/high-risk tickets need another account', () => {
  assert.match(why({ comments: [rec('me', H, '')] }), /lacks session and evidence/);
  assert.match(
    why({ comments: [{ ...rec(), user: { login: 'someone' } }] }),
    /no approving review record/,
  );
  const a = auth({ separateReviewTickets: ['GSX-30'] });
  const sep = { auth: a, ws: ws(a) };
  assert.match(why(sep), /other than the PR author/);
  assert.equal(evaluateMerge(ctx({ ...sep, comments: [rec('reviewer2')] })).ok, true);
});

test('actions: only authorized PRs may be edited; issues, releases and excluded actions are refused', () => {
  const a = auth();
  assert.equal(evaluateAction(a, 'retarget-pr', { openPrs: [{ number: 5 }], pr: '5' }).ok, true);
  assert.equal(evaluateAction(a, 'retarget-pr', { openPrs: [{ number: 5 }], pr: '6' }).ok, false);
  for (const k of [
    'create-issue',
    'follow-up',
    'release',
    'deploy',
    'dns',
    'force-push',
    'anything-else',
  ])
    assert.equal(evaluateAction(a, k).ok, false, k);
});

test('confirm-merge: only GitHub facts count - state, approved head, merge commit, post-merge CI', () => {
  const l = ledger({ approvedMerges: [{ pr: 40, head: H, ticket: 'GSX-30' }] });
  const merged = { number: 40, state: 'MERGED', headRefOid: H, mergeCommit: { oid: M } };
  const green = [{ name: 'build', status: 'COMPLETED', conclusion: 'SUCCESS', head_sha: M }];
  assert.deepEqual(confirmMerge({ ledger: l, pr: merged, postRuns: green }).entry, {
    pr: 40,
    head: H,
    mergeCommit: M,
    ticket: 'GSX-30',
    ci: 'green',
  });
  assert.equal(confirmMerge({ ledger: l, pr: merged, postRuns: [] }).entry.ci, 'pending');
  assert.equal(
    confirmMerge({ ledger: l, pr: merged, postRuns: [{ ...green[0], conclusion: 'FAILURE' }] })
      .entry.ci,
    'red',
  );
  assert.match(confirmMerge({ ledger: l, pr: { ...merged, state: 'OPEN' } }).reason, /not merged/);
  assert.match(
    confirmMerge({ ledger: l, pr: { ...merged, headRefOid: 'b'.repeat(40) } }).reason,
    /not the approved/,
  );
  assert.match(
    confirmMerge({ ledger: l, pr: { ...merged, mergeCommit: null } }).reason,
    /merge commit is unknown/,
  );
  assert.match(confirmMerge({ ledger: ledger(), pr: merged }).reason, /never approved/);
});

test('ticketOfBranch', () => {
  assert.equal(ticketOfBranch('GSX-24-triage'), 'GSX-24');
  assert.equal(ticketOfBranch('xGSX-24'), null);
});

const entry = { pr: 40, head: H, mergeCommit: M, ticket: 'GSX-30', ci: 'green' };
const ghPr = {
  number: 40,
  state: 'MERGED',
  headRefName: 'GSX-30-x',
  headRefOid: H,
  mergeCommit: { oid: M },
};
const done = issue('GSX-30', {
  status: 'In Review',
  labels: ['auto-merged'],
  comments: [{ id: '1', author: [], body: mergeMarker(entry) }],
});
const rc = (o = {}) =>
  reconcile({
    ticket: 'GSX-30',
    claim: 'merged',
    jira: done,
    ledger: ledger({ merged: [entry] }),
    ghPr,
    ...o,
  });

test('reconcile: merged needs the exact approved PR/head/merge commit, green CI, In Review, label and marker', () => {
  assert.equal(rc().ok, true);
  assert.equal(rc().mergedHead, H);
  assert.match(rc({ jira: { ...done, key: undefined } }).reasons.join(), /not GSX-30/); // missing ticket id
  assert.match(rc({ jira: { ...done, key: 'GSX-31' } }).reasons.join(), /GSX-31/);
  assert.match(rc({ jira: null }).reasons.join(), /could not be read/);
  assert.match(rc({ ledger: ledger() }).reasons.join(), /no verified merge/); // historical merge by branch prefix is not enough
  assert.match(rc({ ghPr: { ...ghPr, number: 7 } }).reasons.join(), /not merged/);
  assert.match(
    rc({ ghPr: { ...ghPr, headRefOid: 'b'.repeat(40) } }).reasons.join(),
    /head differs/,
  );
  assert.match(
    rc({ ghPr: { ...ghPr, mergeCommit: { oid: 'd'.repeat(40) } } }).reasons.join(),
    /merge commit differs/,
  );
  assert.match(rc({ ghPr: null }).reasons.join(), /could not be read/);
  assert.match(
    rc({ ledger: ledger({ merged: [{ ...entry, ci: 'pending' }] }) }).reasons.join(),
    /post-merge CI/,
  );
  assert.match(rc({ jira: { ...done, status: 'Done' } }).reasons.join(), /Done/);
  assert.match(rc({ jira: { ...done, status: 'In Progress' } }).reasons.join(), /not In Review/);
  assert.match(rc({ jira: { ...done, labels: [] } }).reasons.join(), /auto-merged/);
  assert.match(rc({ jira: { ...done, comments: [] } }).reasons.join(), /no comment naming/);
});

test('reconcile: needs-owner needs the label and no verified merge', () => {
  const j = issue('GSX-30', { labels: ['needs-owner'] });
  assert.equal(
    reconcile({ ticket: 'GSX-30', claim: 'needs-owner', jira: j, ledger: ledger() }).ok,
    true,
  );
  assert.equal(
    reconcile({
      ticket: 'GSX-30',
      claim: 'needs-owner',
      jira: j,
      ledger: ledger({ merged: [entry] }),
    }).ok,
    false,
  );
  assert.equal(
    reconcile({ ticket: 'GSX-30', claim: 'needs-owner', jira: issue('GSX-30'), ledger: ledger() })
      .ok,
    false,
  );
  assert.equal(
    reconcile({ ticket: 'GSX-30', claim: 'bogus', jira: j, ledger: ledger() }).ok,
    false,
  );
});

test('Jira sync is idempotent and never moves an issue to Done', () => {
  const fresh = issue('GSX-30');
  const acts = planJiraSync(fresh, entry, 'x');
  assert.deepEqual(
    acts.map((a) => a.type),
    ['comment', 'label', 'transition'],
  );
  assert.equal(acts.find((a) => a.type === 'transition').to, 'In Review');
  assert.deepEqual(planJiraSync(done, entry, 'x'), []);
});

test('normaliseIssue reads status, labels, ADF comments and blocking links', () => {
  const n = normaliseIssue({
    key: 'GSX-30',
    fields: {
      status: { name: 'To Do' },
      labels: ['v1'],
      comment: {
        comments: [
          {
            id: 5,
            author: { accountId: 'acc' },
            created: 't',
            body: {
              type: 'doc',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'hi' }] }],
            },
          },
        ],
      },
      issuelinks: [
        {
          type: { inward: 'is blocked by' },
          inwardIssue: { key: 'GSX-1', fields: { status: { name: 'Done' } } },
        },
      ],
    },
  });
  assert.equal(n.status, 'To Do');
  assert.match(n.comments[0].body, /hi/);
  assert.deepEqual(n.blockedBy, [{ key: 'GSX-1', status: 'Done' }]);
  assert.equal(normaliseIssue(null), null);
});

test('full grant digest binds every material scope field and the owner identity', () => {
  const a = auth();
  const variants = [
    { limits: { maxRuntimeMinutes: 480, maxBudgetUsd: 100 } },
    { excludedPaths: [] },
    { excludedActions: ['something else'] },
    { separateReviewTickets: ['GSX-30'] },
    { requiredChecks: ['other'] },
    { acceptanceCriteria: ['different'] },
    { dependencies: { ...a.dependencies, 'GSX-31': [] } },
    { recoveryPath: 'different recovery path' },
    { deploymentBehavior: { autoDeployOnMerge: false, evidenceRef: 'different' } },
    { jira: { ...a.jira, issue: 'GSX-101' } },
  ];
  for (const fields of variants) {
    const changed = { ...a, ...fields };
    assert.notEqual(grantDigest(changed), grantDigest(a));
    assert.equal(authority(changed, ws(a), NOW).ok, false);
  }
  assert.equal(
    grantDigest({ ...a, jira: { ...a.jira, approvalCommentId: 'pending' } }),
    grantDigest(a),
  );
  assert.equal(grantDigest(Object.fromEntries(Object.entries(a).reverse())), grantDigest(a));
  assert.equal(
    authorityNow(a, ws(a), NOW, { ...identity, actorAccountId: 'owner-acct' }).ok,
    false,
  );
  assert.equal(authorityNow(a, ws(a), NOW, { ...identity, ownerAccountId: 'another' }).ok, false);
  assert.equal(authority(a, { ...ws(a), commentsComplete: false }, NOW).ok, false);
  assert.equal(
    authority(
      a,
      ws(a, { comments: [{ ...ws(a).comments[0], body: 'quoted ' + grantLine(a) }] }),
      NOW,
    ).ok,
    false,
  );
});

test('Jira comment pagination reads revocations beyond the first page and refuses incomplete pages', async () => {
  const all = await allComments(async (startAt) => ({
    startAt,
    total: 2,
    comments: [{ id: String(startAt + 1) }],
  }));
  assert.deepEqual(
    all.map((c) => c.id),
    ['1', '2'],
  );
  await assert.rejects(allComments(async (startAt) => ({ startAt, total: 2, comments: [] })));
  await assert.rejects(
    allComments(async (startAt) => ({ startAt, total: 2, comments: [{ id: '1' }] })),
  );
});

// ---- Standing authorization ---------------------------------------------------------------------------
const standingAuth = (o = {}) => {
  const rest = auth();
  for (const k of ['tickets', 'maxTickets', 'expiresAt', 'dependencies']) delete rest[k];
  return {
    ...rest,
    id: 's1',
    scope: 'standing',
    eligibility: { project: 'GSX', issueTypes: ['Story'], labels: ['v1', 'v1.1'] },
    limits: { maxRunMinutes: 60, maxDailyMinutes: 240 },
    ...o,
  };
};
test('standing grant: only the per-run watchdog is required; a daily limit is optional and never enforced', () => {
  const only = standingAuth({ limits: { maxRunMinutes: 60 } });
  assert.equal(validateAuthorization(only, NOW).ok, true);
  const old = standingAuth(); // an existing grant that still names maxDailyMinutes keeps its digest and stays valid
  assert.equal(validateAuthorization(old, NOW).ok, true);
  assert.doesNotMatch(authorizationSummary(old), /per UTC day|waits for the next day/);
  assert.match(authorizationSummary(old), /watchdog of 60 min per run/);
});

const sIssue = (key, o = {}) => ({
  key,
  type: 'Story',
  status: 'To Do',
  labels: ['v1'],
  blockedBy: [],
  comments: [],
  ...o,
});

test('standing grant: valid far in the future, no expiry, ticket list or count', () => {
  const a = standingAuth();
  assert.equal(validateAuthorization(a, new Date('2031-01-01T00:00:00Z')).ok, true);
  assert.match(grantLine(a), /^AUTOPILOT-AUTH v3 s1 sha256=[0-9a-f]{64}$/);
  assert.match(grantLine(auth()), /^AUTOPILOT-AUTH v2 /);
});

test('standing grant: mixing in bounded fields or weakening safety terms is rejected', () => {
  for (const o of [
    { expiresAt: '2027-01-01T00:00:00Z' },
    { maxTickets: 5 },
    { tickets: ['GSX-1'] },
    { eligibility: { project: 'GSX', issueTypes: [], labels: ['v1'] } },
    { eligibility: { project: 'GSX', issueTypes: ['Story'], labels: ['needs-owner'] } },
    { eligibility: { project: 'ABC', issueTypes: ['Story'], labels: ['v1'] } },
    { limits: { maxDailyMinutes: 240 } },
    { limits: { maxRunMinutes: 60, maxDailyMinutes: -5 } },
    { limits: { maxRunMinutes: 60, maxDailyMinutes: 240, maxRunUsd: -1 } },
    { autoMerge: false },
    { deploymentEffect: 'maybe' },
    { scope: 'forever' },
  ])
    assert.equal(validateAuthorization(standingAuth(o), NOW).ok, false, JSON.stringify(o));
});

test('standing grant: authority ends only by revocation', () => {
  const a = standingAuth();
  const w = (extra = []) => ({
    ...ws(a),
    comments: [
      { id: '9', author: ['owner-acct'], created: '2026-12-16T09:00:00Z', body: grantLine(a) },
      ...extra,
    ],
  });
  const later = new Date('2027-06-01T00:00:00Z');
  assert.equal(authorityNow(a, w(), later, identity).ok, true);
  const revoke = {
    id: '10',
    author: ['owner-acct'],
    created: '2027-01-01T00:00:00Z',
    body: 'AUTOPILOT-REVOKE s1',
  };
  assert.equal(authorityNow(a, w([revoke]), later, identity).ok, false);
});

test('standing grant: a story is eligible by type, label and status; blockers must be finished', () => {
  const a = standingAuth();
  const led = emptyLedger(a.id);
  assert.equal(ticketEligible(a, led, 'GSX-9', sIssue('GSX-9')).ok, true);
  const no = (o) => ticketEligible(a, led, 'GSX-9', sIssue('GSX-9', o)).ok;
  assert.equal(no({ type: 'Task' }), false);
  assert.equal(no({ labels: ['v2'] }), false);
  assert.equal(no({ labels: ['v1', 'needs-owner'] }), false);
  assert.equal(no({ status: 'In Review' }), false);
  assert.equal(no({ status: 'Done' }), false);
  assert.equal(no({ blockedBy: [{ key: 'GSX-1', status: 'To Do' }] }), false);
  assert.equal(no({ blockedBy: [{ key: 'GSX-1', status: 'Done' }] }), true);
  const merged = {
    ...led,
    merged: [{ pr: 1, head: H, mergeCommit: M, ticket: 'GSX-1', ci: 'green' }],
  };
  assert.equal(
    ticketEligible(
      a,
      merged,
      'GSX-9',
      sIssue('GSX-9', { blockedBy: [{ key: 'GSX-1', status: 'In Review' }] }),
    ).ok,
    true,
  );
});

test('standing grant: no batch limit, needs-owner is Jira-only, completed stays finished', () => {
  const a = standingAuth();
  let led = emptyLedger(a.id);
  for (let i = 1; i <= 30; i++) {
    const r = startTicket(a, led, `GSX-${i}`, { issue: sIssue(`GSX-${i}`), deps: {} });
    assert.equal(r.ok, true, `ticket ${i}`);
    led = r.ledger;
  }
  led = { ...led, needsOwner: ['GSX-1'], completed: ['GSX-2'] };
  assert.equal(startTicket(a, led, 'GSX-1', { issue: sIssue('GSX-1'), deps: {} }).ok, true);
  assert.equal(startTicket(a, led, 'GSX-2', { issue: sIssue('GSX-2'), deps: {} }).ok, false);
  assert.equal(startTicket(a, led, 'ABC-3', { issue: sIssue('ABC-3'), deps: {} }).ok, false);
});

test('standing grant: work-available lists only eligible, unfinished stories and open PRs', () => {
  const a = standingAuth();
  const led = { ...emptyLedger(a.id), completed: ['GSX-3'] };
  const w = workAvailable(
    a,
    led,
    [sIssue('GSX-3'), sIssue('GSX-4'), sIssue('GSX-5', { labels: ['needs-owner', 'v1'] })],
    [{ number: 12 }],
  );
  assert.deepEqual(w, { tickets: ['GSX-4'], prs: [12] });
  assert.deepEqual(workAvailable(a, led, [], []), { tickets: [], prs: [] });
});

test('subscription mode: dollar limits are optional and never required', () => {
  assert.equal(validateAuthorization(standingAuth(), NOW).ok, true);
  const withUsd = standingAuth({
    limits: { maxRunMinutes: 60, maxDailyMinutes: 240, maxRunUsd: 5, maxDailyUsd: 20 },
  });
  assert.equal(validateAuthorization(withUsd, NOW).ok, true);
});

// ---- independent external review outranks the procedural record (GSX-88) ---------------------------------------------
test('merge gate: an unresolved independent BLOCK or an unexamined head is never merged', () => {
  assert.equal(evaluateMerge(ctx()).ok, true, 'baseline: no external review, unchanged behaviour');
  for (const state of ['none', 'clear'])
    assert.equal(evaluateMerge(ctx({ external: { state } })).ok, true, state);
  for (const state of [
    'correction-needed',
    'awaiting-review',
    'correction-exhausted',
    'unparseable',
    'unverified',
    'unreadable',
  ]) {
    const r = evaluateMerge(ctx({ external: { state, reason: 'why', url: 'https://x.test/r' } }));
    assert.equal(r.ok, false, state);
    assert.match(r.reasons.join(' | '), new RegExp(`independent external review is ${state}`));
  }
});

test('normaliseIssue keeps the URLs of links and smart cards (owner attestations quote review URLs)', () => {
  const body = {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: 'Exact-head independent review',
            marks: [
              { type: 'link', attrs: { href: 'https://x.test/pull/42#pullrequestreview-77' } },
            ],
          },
          { type: 'inlineCard', attrs: { url: 'https://x.test/pull/42#pullrequestreview-88' } },
        ],
      },
      { type: 'paragraph', content: [{ type: 'text', text: 'second line' }] },
    ],
  };
  const n = normaliseIssue({
    key: 'GSX-27',
    fields: { comment: { comments: [{ id: 1, author: { accountId: 'a' }, created: 't', body }] } },
  });
  assert.match(n.comments[0].body, /pullrequestreview-77/);
  assert.match(n.comments[0].body, /pullrequestreview-88/);
});
