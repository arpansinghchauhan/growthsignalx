import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyAuthoredChanges,
  correctionRelease,
  exitCodeFor,
  externalReviewState as rawState,
  latestExternalReview,
  MAX_CORRECTION_ATTEMPTS,
  parseExternalReview,
} from './external-review.lib.mjs';

const H1 = 'e55617fab74c3eba5b451c8d784758395cccec19';
const H2 = 'f76207ab4aac1e7fbe410f4542f226d8b18c8e21';
const H3 = '1234567890abcdef1234567890abcdef12345678';
const OWNER = 'owner-acct';
const RUNNER = 'runner-acct';
const ids = new Map();
const rid = (id) => ids.get(id) ?? (ids.set(id, String(6000000 + ids.size)), ids.get(id));
// A genuine review: a submitted GitHub review whose id, commit and header agree.
const block = (head, at, id = at, verb = 'BLOCK — not yet eligible.') => ({
  id,
  kind: 'review',
  reviewId: rid(id),
  commitId: head,
  state: 'COMMENTED',
  at,
  url: `https://example.test/pull/42#pullrequestreview-${rid(id)}`,
  body: `Independent review | gsx-review/chatgpt | exact head ${head} | ${verb}\n\n1. fix it`,
});
// The owner's Jira attestation of a review: the review id and the full head, authored by the pinned owner identity.
const attestation = (i, author = OWNER) => ({
  id: `j-${i.reviewId}`,
  author: [author],
  created: '2026-12-22T00:00:00Z',
  body: `Independent review BLOCK at exact head ${i.commitId}. ${i.url}`,
});
const externalReviewState = (a) =>
  rawState({
    jiraComments: (a.items ?? []).filter((i) => i.kind === 'review').map((i) => attestation(i)),
    ownerAccountId: OWNER,
    ...a,
  });
const procedural = {
  id: 'p',
  at: '2026-12-22T01:00:00Z',
  body: `REVIEW-RECORD v1 head=${H2} verdict=APPROVE round=3 session=x evidence=y independence=procedural`,
};

test('parses the independent review header and verdict, ignores the runner record', () => {
  assert.deepEqual(parseExternalReview(block(H1, 't').body), {
    role: 'gsx-review/chatgpt',
    head: H1,
    verdict: 'BLOCK',
  });
  assert.equal(
    parseExternalReview(
      `Independent re-review | gsx-review/chatgpt | exact head ${H2} | BLOCK maintained. CI green`,
    ).verdict,
    'BLOCK',
  );
  assert.equal(parseExternalReview(block(H1, 't', 't', 'APPROVE — fine').body).verdict, 'APPROVE');
  assert.equal(parseExternalReview(block(H1, 't', 't', 'PASS').body).verdict, 'PASS');
  assert.equal(parseExternalReview(procedural.body), null);
  assert.equal(parseExternalReview('looks good to me'), null);
  assert.equal(parseExternalReview(null), null);
});

test('a claimed independent review without a readable verdict is UNKNOWN, never ignored', () => {
  assert.equal(
    parseExternalReview(`Independent review | gsx-review/chatgpt | exact head ${H1} | hmm, maybe`)
      .verdict,
    'UNKNOWN',
  );
  assert.equal(
    parseExternalReview('Independent review by gsx-review/chatgpt: see above').verdict,
    'UNKNOWN',
  );
});

test('the latest independent review wins regardless of input order', () => {
  const items = [
    block(H2, '2026-12-22T02:37:00Z', 'b'),
    block(H1, '2026-12-21T22:16:00Z', 'a'),
    procedural,
  ];
  assert.equal(latestExternalReview(items).id, 'b');
  assert.equal(latestExternalReview([procedural]), null);
});

test('no independent review: none (the existing gate is unchanged)', () => {
  assert.equal(externalReviewState({ items: [procedural], head: H2 }).state, 'none');
});

test('BLOCK on the current head needs correction; a procedural APPROVE does not outrank it', () => {
  const s = externalReviewState({
    items: [block(H2, '2026-12-22T02:37:00Z'), procedural],
    head: H2,
    attemptsFor: () => 0,
  });
  assert.equal(s.state, 'correction-needed');
  assert.equal(s.reviewHead, H2);
  assert.match(s.body, /fix it/);
});

test('a head that only syncs main is not a correction (the PR #42 failure)', () => {
  const s = externalReviewState({
    items: [block(H1, '2026-12-21T22:16:00Z')],
    head: H2,
    correctionFor: () => ({ effective: false }),
    attemptsFor: () => 0,
  });
  assert.equal(s.state, 'correction-needed');
  assert.match(s.reason, /synchronises main/);
});

test('an unverifiable change since the blocked head fails closed to correction', () => {
  const s = externalReviewState({
    items: [block(H1, 't')],
    head: H2,
    correctionFor: () => null,
    attemptsFor: () => 0,
  });
  assert.equal(s.state, 'correction-needed');
  assert.match(s.reason, /could not be verified/);
});

test('an authored change waits for the reviewer instead of asking the owner or the runner again', () => {
  const s = externalReviewState({
    items: [block(H1, 't')],
    head: H2,
    correctionFor: () => ({ effective: true, source: ['a.ts'] }),
    attemptsFor: () => 0,
  });
  assert.equal(s.state, 'awaiting-review');
  assert.deepEqual(s.authored, ['a.ts']);
});

test('APPROVE or PASS clears only the exact head', () => {
  assert.equal(
    externalReviewState({ items: [block(H2, 't', 't', 'APPROVE')], head: H2 }).state,
    'clear',
  );
  assert.equal(
    externalReviewState({ items: [block(H1, 't', 't', 'PASS')], head: H2 }).state,
    'awaiting-review',
  );
});

test('a later BLOCK after an APPROVE reopens the PR', () => {
  const items = [
    block(H1, '2026-12-21T01:00:00Z', 'a', 'APPROVE'),
    block(H3, '2026-12-22T01:00:00Z', 'b'),
  ];
  assert.equal(
    externalReviewState({ items, head: H3, attemptsFor: () => 0 }).state,
    'correction-needed',
  );
});

test('attempts are bounded per blocking review', () => {
  const s = externalReviewState({
    items: [block(H2, 't', 'rid')],
    head: H2,
    attemptsFor: (k) => (k === 'rid' ? MAX_CORRECTION_ATTEMPTS : 0),
  });
  assert.equal(s.state, 'correction-exhausted');
  assert.equal(exitCodeFor(s.state), 12);
});

test('an unreadable verdict is owner attention, not a silent pass', () => {
  const s = externalReviewState({ items: [block(H2, 't', 'x', 'unclear')], head: H2 });
  assert.equal(s.state, 'unparseable');
  assert.equal(exitCodeFor('anything-else'), 12);
});

test('content that came from main is a sync, not an authored change; docs do not correct code', () => {
  const r = classifyAuthoredChanges([
    { path: 'apps/api/a.ts', blocked: 'b1', head: 'b2', base: 'b2' }, // arrived from main
    { path: 'docs/status/status.md', blocked: 's1', head: 's2', base: 's3' },
    { path: 'apps/api/a.spec.ts', blocked: 't1', head: 't1', base: 't0' }, // unchanged
  ]);
  assert.equal(r.effective, false);
  assert.deepEqual(r.authored, ['docs/status/status.md']);
  const ok = classifyAuthoredChanges([
    { path: 'apps/api/copy-checks.ts', blocked: 'c1', head: 'c2', base: 'c0' },
    { path: 'apps/api/gone.ts', blocked: 'g1', head: null, base: 'g1' },
  ]);
  assert.equal(ok.effective, true);
  assert.deepEqual(ok.source, ['apps/api/copy-checks.ts', 'apps/api/gone.ts']);
});

test('exit codes: only none and clear let the merge gate proceed', () => {
  assert.deepEqual(
    ['none', 'clear', 'correction-needed', 'awaiting-review'].map(exitCodeFor),
    [0, 0, 10, 11],
  );
});

// ---- the awaiting-review claim must be verifiable, or a correction run would stop the runner as "unreconciled" -------
import { classifyRun } from './classify.lib.mjs';
import { reconcile } from './reconcile.lib.mjs';

const jiraIssue = (o = {}) => ({
  key: 'GSX-27',
  status: 'In Review',
  labels: ['launch-critical', 'v1'],
  comments: [{ body: 'AUTOPILOT CORRECTION READY | PR #42 | head f76207a | CI green' }],
  ...o,
});
const led = (o = {}) => ({
  merged: [],
  corrections: [{ pr: 42, ticket: 'GSX-27', review: 'review-1', attempts: 1 }],
  ...o,
});
const claim = (o = {}) =>
  reconcile({ ticket: 'GSX-27', claim: 'awaiting-review', jira: jiraIssue(), ledger: led(), ...o });

test('awaiting-review is believed only with a correction attempt, In Review, no needs-owner and the comment', () => {
  assert.equal(claim().ok, true, claim().reasons.join());
  assert.match(claim({ ledger: led({ corrections: [] }) }).reasons.join(), /no correction attempt/);
  assert.match(
    claim({ jira: jiraIssue({ status: 'In Progress' }) }).reasons.join(),
    /not In Review/,
  );
  assert.match(
    claim({ jira: jiraIssue({ labels: ['needs-owner'] }) }).reasons.join(),
    /labelled needs-owner/,
  );
  assert.match(claim({ jira: jiraIssue({ comments: [] }) }).reasons.join(), /CORRECTION READY/);
  assert.match(
    claim({ ledger: led({ merged: [{ ticket: 'GSX-27', pr: 42 }] }) }).reasons.join(),
    /was merged/,
  );
});

test('the classifier accepts the awaiting-review claim and still rejects unknown ones', () => {
  const ok = (text) =>
    JSON.stringify({
      type: 'result',
      subtype: 'success',
      is_error: false,
      session_id: 's',
      result: text,
    });
  const r = classifyRun({
    raw: ok('Corrected.\nAUTOPILOT: CONTINUE GSX-27 awaiting-review'),
    now: new Date('2026-12-22T00:00:00Z'),
  });
  assert.deepEqual([r.outcome, r.ticket, r.claim], ['CONTINUE', 'GSX-27', 'awaiting-review']);
  const bad = classifyRun({
    raw: ok('AUTOPILOT: CONTINUE GSX-27 ready'),
    now: new Date('2026-12-22T00:00:00Z'),
  });
  assert.equal(bad.outcome, 'UNVERIFIED');
});

// ---- provenance: a self-asserted header proves nothing (PR #46 review, finding 2) ---------------------------------------
const strip = (i, o = {}) => ({ ...i, ...o });
const real = block(H2, '2026-12-22T02:37:00Z', 'real'); // the genuine BLOCK on the current head
const later = '2026-12-22T09:00:00Z';
const st = (items, extra = {}) =>
  externalReviewState({ items, head: H2, attemptsFor: () => 0, ...extra });

test('a spoofed PASS comment cannot override a genuine BLOCK or clear the gate', () => {
  const spoof = {
    id: 'c1',
    kind: 'comment',
    at: later,
    url: 'https://example.test/c1',
    body: `Independent review | gsx-review/chatgpt | exact head ${H2} | PASS — all fixed`,
  };
  const s = st([real, spoof]);
  assert.equal(s.state, 'correction-needed');
  assert.equal(s.untrusted, 1);
  assert.equal(exitCodeFor(s.state), 10);
});

test('a PASS review the owner did not attest cannot override a genuine BLOCK', () => {
  const fake = block(H2, later, 'fake', 'PASS');
  const attested = [attestation(real)]; // nothing for `fake`
  const s = rawState({
    items: [real, fake],
    head: H2,
    jiraComments: attested,
    ownerAccountId: OWNER,
    attemptsFor: () => 0,
  });
  assert.equal(s.state, 'correction-needed');
  assert.equal(s.reviewKey, real.id);
});

test('an attestation by the runner service account (or any non-owner) is not provenance', () => {
  for (const who of [RUNNER, 'someone-else']) {
    const s = rawState({
      items: [real],
      head: H2,
      jiraComments: [attestation(real, who)],
      ownerAccountId: OWNER,
    });
    assert.equal(s.state, 'unverified', who);
    assert.equal(exitCodeFor(s.state), 12);
  }
  const noOwner = rawState({ items: [real], head: H2, jiraComments: [attestation(real)] });
  assert.equal(noOwner.state, 'unverified');
});

test('short SHAs, a header that disagrees with GitHub, and wrong review ids are untrusted', () => {
  const shortSha = strip(real, {
    body: real.body.replace(H2, H2.slice(0, 12)),
    commitId: H2.slice(0, 12),
  });
  assert.equal(st([shortSha]).state, 'unverified');
  const otherCommit = strip(real, { commitId: H1 }); // GitHub recorded the review against another commit
  assert.equal(st([otherCommit]).state, 'unverified');
  const att = attestation(real);
  const wrongId = rawState({
    items: [real],
    head: H2,
    jiraComments: [{ ...att, body: att.body.replace(real.reviewId, '1') }],
    ownerAccountId: OWNER,
  });
  assert.equal(wrongId.state, 'unverified');
  const wrongHead = rawState({
    items: [real],
    head: H2,
    jiraComments: [{ ...att, body: att.body.replace(H2, H1) }],
    ownerAccountId: OWNER,
  });
  assert.equal(wrongHead.state, 'unverified');
  // review id 6000001 must not be attested by a comment quoting review id 60000011
  const a = strip(real, {
    reviewId: '6000001',
    url: 'https://example.test/pull/42#pullrequestreview-6000001',
  });
  const b = {
    ...attestation(real),
    body: `BLOCK ${H2} https://example.test/pull/42#pullrequestreview-60000011`,
  };
  assert.equal(
    rawState({ items: [a], head: H2, jiraComments: [b], ownerAccountId: OWNER }).state,
    'unverified',
  );
});

test('pending and dismissed reviews are not in force', () => {
  for (const state of ['PENDING', 'DISMISSED'])
    assert.equal(st([strip(real, { state })]).state, 'unverified', state);
});

test('with no verified review nothing clears: unverified, exit 12, never "none"', () => {
  const spoof = { id: 'c1', kind: 'comment', at: later, body: real.body.replace('BLOCK', 'PASS') };
  const s = st([spoof]);
  assert.equal(s.state, 'unverified');
  assert.notEqual(exitCodeFor(s.state), 0);
});

test('an unverified claim of a block newer than a verified PASS holds the PR; an unverified PASS does not move it', () => {
  const pass = block(H2, '2026-12-22T05:00:00Z', 'pass', 'PASS');
  assert.equal(st([pass]).state, 'clear');
  const claim = { id: 'c2', kind: 'comment', at: later, body: real.body };
  assert.equal(st([pass, claim]).state, 'unverified');
  const fakePass = { id: 'c3', kind: 'comment', at: later, body: pass.body };
  assert.equal(st([pass, fakePass]).state, 'clear');
});

test('malformed or unreadable independent text never erases a verified BLOCK', () => {
  const junk = {
    id: 'c4',
    kind: 'comment',
    at: later,
    body: 'Independent review by gsx-review/chatgpt: all good now',
  };
  assert.equal(st([real, junk]).state, 'correction-needed');
});

test('the reviewer header is accepted with the operational qualifier and the autopilot role', () => {
  const p = parseExternalReview(
    `Independent operational review | autopilot/chatgpt | exact head ${H2} | BLOCK — build green`,
  );
  assert.deepEqual(p, { role: 'autopilot/chatgpt', head: H2, verdict: 'BLOCK' });
});

// ---- when a BLOCK may reopen a parked ticket (PR #46 review, finding 1) ----------------------------------------------------
const NOW = '2026-12-22T04:01:30.000+0530';
const holdIssue = (o = {}) => ({
  key: 'GSX-27',
  status: 'In Review',
  labels: ['v1', 'needs-owner'],
  ...o,
});
const handoff = (o = {}) => ({
  id: '10266',
  author: [RUNNER],
  created: NOW,
  body: 'Autopilot: PR #42 is ready but needs the owner to merge it.',
  ...o,
});
const ev = (o = {}) => ({
  at: '2026-12-22T04:01:12.000+0530',
  accountId: RUNNER,
  added: ['needs-owner'],
  removed: [],
  ...o,
});
const rel = (o = {}) =>
  correctionRelease({
    issue: holdIssue(),
    labelEvents: [ev()],
    comments: [handoff()],
    actorAccountId: RUNNER,
    ownerAccountId: OWNER,
    pr: 42,
    branch: 'GSX-27-editionize',
    ...o,
  });

test('the runner-generated handoff hold for this PR is released for correction', () => {
  const r = rel();
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.clearsHold, true);
  assert.equal(r.issue.status, 'In Progress');
  assert.deepEqual(r.issue.labels, ['v1']);
});

test('an In Review ticket without a hold is released without touching labels', () => {
  const r = rel({ issue: holdIssue({ labels: ['v1'] }), labelEvents: null });
  assert.equal(r.ok, true);
  assert.equal(r.clearsHold, false);
});

test('terminal, closed and unknown statuses are never reopened, with or without a hold', () => {
  for (const status of ['Done', 'Closed', 'Cancelled', 'Won\u2019t Do', 'On Hold', 'Blocked', ''])
    for (const labels of [['v1'], ['v1', 'needs-owner']])
      assert.equal(
        rel({ issue: holdIssue({ status, labels }) }).ok,
        false,
        `${status}/${labels.length}`,
      );
  for (const status of ['To Do', 'In Progress', 'In Review', 'in review'])
    assert.equal(rel({ issue: holdIssue({ status, labels: ['v1'] }) }).ok, true, status);
});

test('an owner-set, unknown-origin or unreadable needs-owner hold stays', () => {
  const stays = (o, re) => {
    const r = rel(o);
    assert.equal(r.ok, false);
    assert.match(r.reason, re);
  };
  stays({ labelEvents: [ev({ accountId: OWNER })] }, /owner/);
  stays({ labelEvents: [ev({ accountId: 'stranger' })] }, /another account/);
  stays({ labelEvents: [ev({ accountId: null })] }, /another account|unknown/);
  stays({ labelEvents: [] }, /origin of needs-owner is unknown/);
  stays({ labelEvents: [ev({ added: ['v1'] })] }, /origin of needs-owner is unknown/);
  stays({ labelEvents: null }, /history could not be read/);
  stays({ labelEvents: [ev({ at: 'garbage' })] }, /unknown/);
  stays({ actorAccountId: undefined }, /identity is unknown/);
  stays({ comments: null }, /comments could not be read/);
});

test('a later owner hold on the label wins over an earlier runner handoff', () => {
  const r = rel({
    labelEvents: [ev(), ev({ at: '2026-12-22T06:00:00.000+0530', accountId: OWNER })],
  });
  assert.equal(r.ok, false);
  assert.match(r.reason, /owner/);
  // owner removed it and the runner set it again: the runner's is the latest
  assert.equal(
    rel({
      labelEvents: [
        ev({ accountId: OWNER, at: '2026-12-22T03:00:00.000+0530' }),
        ev({
          accountId: OWNER,
          added: [],
          removed: ['needs-owner'],
          at: '2026-12-22T03:51:00.000+0530',
        }),
        ev(),
      ],
    }).ok,
    true,
  );
});

test("the runner handoff must be the runner's own comment about this PR next to the hold", () => {
  const no = (comments) => assert.equal(rel({ comments }).ok, false);
  no([]);
  no([handoff({ author: [OWNER] })]); // an owner comment cannot stand in for the runner's
  no([handoff({ body: 'Autopilot: PR #41 needs the owner.' })]);
  no([handoff({ body: 'Autopilot: PR #420 needs the owner.' })]);
  no([handoff({ created: '2026-12-22T01:00:00.000+0530' })]); // unrelated, older runner comment
  assert.equal(rel({ comments: [handoff({ body: 'see https://x/pull/42' })] }).ok, true);
});

test('an explicit owner hold after the handoff blocks; ordinary owner comments do not', () => {
  const owner = (body, created = '2026-12-22T08:00:00.000+0530') => ({
    id: '10300',
    author: [OWNER],
    created,
    body,
  });
  for (const body of [
    'HOLD: do not resume this until I say',
    'owner hold - waiting on legal',
    'Put on hold for the weekend',
    'Do not restart development on this',
    'stand down',
  ])
    assert.equal(rel({ comments: [handoff(), owner(body)] }).ok, false, body);
  assert.equal(
    rel({
      comments: [
        handoff(),
        owner('Independent BLOCK maintained. Do not merge or request protected-path approval yet.'),
      ],
    }).ok,
    true,
  );
  // a hold from before the handoff was already superseded by the runner's handoff
  assert.equal(
    rel({ comments: [owner('HOLD', '2026-12-22T01:00:00.000+0530'), handoff()] }).ok,
    true,
  );
});

test('an unreleased WRITER claim on the branch blocks; a released or other-branch claim does not', () => {
  const w = (body, id, created) => ({ id, author: [OWNER], created, body });
  const claim = w(
    'WRITER | gsx-development/x | growthsignalx/GSX-27-editionize @ abc | since 2026-12-22',
    'w1',
    '2026-12-22T05:00:00.000+0530',
  );
  const released = w(
    'RELEASED | abc | 2026-12-22 | releases growthsignalx/GSX-27-editionize',
    'w2',
    '2026-12-22T06:00:00.000+0530',
  );
  const r1 = rel({ comments: [handoff(), claim] });
  assert.equal(r1.ok, false);
  assert.match(r1.reason, /WRITER claim w1/);
  assert.equal(rel({ comments: [handoff(), claim, released] }).ok, true);
  const other = w(
    'WRITER | x | growthsignalx/GSX-27-additive-schema-migration @ abc',
    'w3',
    '2026-12-22T05:00:00.000+0530',
  );
  assert.equal(rel({ comments: [handoff(), other] }).ok, true);
  const unnamed = w('WRITER | x | some work', 'w4', '2026-12-22T05:00:00.000+0530');
  assert.equal(rel({ comments: [handoff(), unnamed] }).ok, false);
  // a claim on a ticket with no hold still blocks
  assert.equal(rel({ issue: holdIssue({ labels: ['v1'] }), comments: [claim] }).ok, false);
});
