import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyAuthoredChanges,
  exitCodeFor,
  externalReviewState,
  latestExternalReview,
  MAX_CORRECTION_ATTEMPTS,
  parseExternalReview,
} from './external-review.lib.mjs';

const H1 = 'e55617fab74c3eba5b451c8d784758395cccec19';
const H2 = 'f76207ab4aac1e7fbe410f4542f226d8b18c8e21';
const H3 = '1234567890abcdef1234567890abcdef12345678';
const block = (head, at, id = at, verb = 'BLOCK — not yet eligible.') => ({
  id,
  at,
  url: `https://example.test/r/${id}`,
  body: `Independent review | gsx-review/chatgpt | exact head ${head} | ${verb}\n\n1. fix it`,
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
  const s = externalReviewState({
    items: [
      {
        id: 'x',
        at: 't',
        body: `Independent review | gsx-review/chatgpt | exact head ${H2} | unclear`,
      },
    ],
    head: H2,
  });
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
