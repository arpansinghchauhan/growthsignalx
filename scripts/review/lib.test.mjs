import assert from 'node:assert/strict';
import test from 'node:test';
import {
  changedModules,
  classify,
  exportChanges,
  parseDiff,
  renderEvidence,
  stripLockfiles,
  summariseChecks,
} from './lib.mjs';

const DIFF = `diff --git a/apps/api/src/a.service.ts b/apps/api/src/a.service.ts
index 1..2 100644
--- a/apps/api/src/a.service.ts
+++ b/apps/api/src/a.service.ts
@@ -1,3 +1,4 @@
+export class AService {}
-export function oldThing() {}
+export function newThing() {}
 keep
-export const same = 1;
+export const same = 2;
diff --git a/pnpm-lock.yaml b/pnpm-lock.yaml
--- a/pnpm-lock.yaml
+++ b/pnpm-lock.yaml
@@ -1 +1 @@
-a
+b
diff --git a/apps/api/src/a.service.spec.ts b/apps/api/src/a.service.spec.ts
new file mode 100644
--- /dev/null
+++ b/apps/api/src/a.service.spec.ts
@@ -0,0 +1 @@
+export const t = 1;
`;

test('parseDiff counts lines and statuses per file', () => {
  const files = parseDiff(DIFF);
  assert.equal(files.length, 3);
  assert.deepEqual([files[0].added, files[0].removed], [3, 2]);
  assert.equal(files[2].status, 'added');
});

test('classify separates tests, lockfiles, migrations, docs', () => {
  assert.equal(classify('apps/api/src/a.spec.ts'), 'test');
  assert.equal(classify('pnpm-lock.yaml'), 'lockfile');
  assert.equal(classify('apps/api/prisma/migrations/1/migration.sql'), 'schema/migration');
  assert.equal(classify('docs/ADR/0001.md'), 'docs');
  assert.equal(classify('apps/api/prompts/extract_v1.md'), 'source');
  assert.equal(classify('apps/api/src/a.ts'), 'source');
});

test('exportChanges ignores modified symbols and test files', () => {
  const ex = exportChanges(parseDiff(DIFF));
  assert.deepEqual(ex.map((e) => `${e.change}:${e.name}`).sort(), [
    'added:AService',
    'added:newThing',
    'removed:oldThing',
  ]);
  assert.deepEqual(changedModules(ex), ['apps/api/src/a.service']);
});

test('stripLockfiles drops lockfile chunks only', () => {
  const out = stripLockfiles(DIFF);
  assert.ok(!out.includes('pnpm-lock.yaml'));
  assert.ok(out.includes('a.service.spec.ts'));
});

test('renderEvidence states round, head and CI so round 2 can validate the final commit', () => {
  const files = parseDiff(DIFF);
  const md = renderEvidence({
    pr: {
      number: 9,
      title: 'T',
      headRefOid: 'abcdef1234',
      headRefName: 'GSX-1-x',
      baseRefName: 'main',
    },
    files,
    fullStat: { files: 3, added: 5, removed: 3 },
    checks: summariseChecks(
      [{ name: 'build', status: 'COMPLETED', conclusion: 'SUCCESS', head_sha: 'abcdef1234' }],
      { head: 'abcdef1234' },
    ),
    exports: exportChanges(files),
    round: 2,
    since: 'deadbee',
    diffPath: '/x/round2.diff',
  });
  assert.match(md, /Review round: 2 \(diff is since `deadbee`/);
  assert.match(md, /CI on head: \*\*green\*\*/);
  assert.match(md, /confirm the head sha above is the final commit/);
});

import { approvalFor, parseReviewRecords } from './lib.mjs';

const H = 'a'.repeat(40);
const run = (o = {}) => ({
  name: 'build',
  status: 'COMPLETED',
  conclusion: 'SUCCESS',
  head_sha: H,
  ...o,
});

test('checks: green needs the required build, completed SUCCESS, for the exact head', () => {
  assert.equal(summariseChecks([run()], { head: H }).verdict, 'green');
  assert.equal(summariseChecks([run(), run()], { head: H }).verdict, 'green');
});

test('checks: a missing required build check is never green', () => {
  assert.equal(summariseChecks([], { head: H }).verdict, 'missing');
  const other = summariseChecks([run({ name: 'lint' })], { head: H });
  assert.equal(other.verdict, 'missing');
  assert.match(other.problems.join(), /required check "build" is missing/);
});

test('checks: STALE, COMPLETED without a conclusion, other-head and unknown conclusions are never green', () => {
  assert.equal(summariseChecks([run({ conclusion: 'STALE' })], { head: H }).verdict, 'stale');
  assert.equal(summariseChecks([run({ conclusion: null })], { head: H }).verdict, 'ambiguous');
  assert.equal(summariseChecks([run({ conclusion: 'SKIPPED' })], { head: H }).verdict, 'ambiguous');
  assert.equal(summariseChecks([run({ conclusion: 'WEIRD' })], { head: H }).verdict, 'ambiguous');
  assert.equal(summariseChecks([run({ head_sha: 'b'.repeat(40) })], { head: H }).verdict, 'stale');
  assert.equal(
    summariseChecks([{ name: 'build', status: 'COMPLETED', conclusion: 'SUCCESS' }], { head: H })
      .verdict,
    'stale',
  ); // cannot prove the head
});

test('checks: one pending or failed run among successes blocks, failure outranks everything', () => {
  assert.equal(
    summariseChecks([run(), run({ status: 'IN_PROGRESS', conclusion: null })], { head: H }).verdict,
    'pending',
  );
  assert.equal(
    summariseChecks([run(), run({ conclusion: 'FAILURE' })], { head: H }).verdict,
    'red',
  );
  assert.equal(
    summariseChecks([run({ conclusion: 'FAILURE' }), run({ conclusion: 'STALE' })], { head: H })
      .verdict,
    'red',
  );
  assert.equal(
    summariseChecks([run(), run({ name: 'extra', status: 'QUEUED', conclusion: null })], {
      head: H,
    }).verdict,
    'pending',
  );
});

const rec = (head, verdict, at, login = 'owner', round = 1) => ({
  user: { login },
  created_at: at,
  html_url: `https://x/${at}`,
  body: `REVIEW-RECORD v1 head=${head} verdict=${verdict} round=${round}\n\nnotes`,
});

test('review record: approval binds to the exact head; a new commit invalidates it', () => {
  const c = [rec(H, 'APPROVE', '2026-12-16T10:00:00Z')];
  assert.equal(approvalFor(c, 'owner', H).approved, true);
  const other = approvalFor(c, 'owner', 'c'.repeat(40));
  assert.equal(other.approved, false);
  assert.match(other.reason, /latest record is for aaaaaaa/);
});

test('review record: newest record wins, other authors and malformed comments are ignored', () => {
  const c = [
    rec(H, 'APPROVE', '2026-12-16T10:00:00Z'),
    rec(H, 'BLOCK', '2026-12-16T11:00:00Z'),
    rec(H, 'APPROVE', '2026-12-16T12:00:00Z', 'intruder'),
    {
      user: { login: 'owner' },
      created_at: '2026-12-16T13:00:00Z',
      body: 'REVIEW-RECORD v1 head=short verdict=APPROVE round=1',
    },
  ];
  assert.equal(parseReviewRecords(c, 'owner').length, 2);
  assert.equal(approvalFor(c, 'owner', H).approved, false);
  assert.equal(approvalFor([], 'owner', H).approved, false);
});
