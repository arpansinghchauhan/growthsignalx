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

test('summariseChecks: red beats pending beats green; none when empty', () => {
  assert.equal(summariseChecks([]).verdict, 'none');
  assert.equal(summariseChecks([{ name: 'a', conclusion: 'SUCCESS' }]).verdict, 'green');
  assert.equal(
    summariseChecks([
      { name: 'a', conclusion: 'SUCCESS' },
      { name: 'b', status: 'IN_PROGRESS' },
    ]).verdict,
    'pending',
  );
  assert.equal(
    summariseChecks([
      { name: 'a', conclusion: 'FAILURE' },
      { name: 'b', status: 'IN_PROGRESS' },
    ]).verdict,
    'red',
  );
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
    checks: summariseChecks([{ name: 'ci', conclusion: 'SUCCESS' }]),
    exports: exportChanges(files),
    round: 2,
    since: 'deadbee',
    diffPath: '/x/round2.diff',
  });
  assert.match(md, /Review round: 2 \(diff is since `deadbee`/);
  assert.match(md, /CI on head: \*\*green\*\*/);
  assert.match(md, /confirm the head sha above is the final commit/);
});
