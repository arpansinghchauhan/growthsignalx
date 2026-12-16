import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildIndex,
  buildSummary,
  parseLegacyLog,
  parseSliceHeader,
  prsFromGit,
  renderSlice,
} from './lib.mjs';

const LOG = `# Log\r
\r
### GSX-5 — A title  (2026-12-15, PR #99, merged)\r
- **Built:** thing one\r
  continued line\r
- **Tests:** 3 unit\r
- **Independent review:** APPROVE\r
- **Follow-ups created:** GSX-60\r
\r
### GSX-6 — Other  (2026-12-16, PR pending, merged)\r
- **Built:** x\r
stray note\r
`;

test('parseLegacyLog reads CRLF entries, multi-line fields and keeps unknown text', () => {
  const [a, b] = parseLegacyLog(LOG);
  assert.equal(a.ticket, 'GSX-5');
  assert.equal(a.recordedPr, '#99');
  assert.match(a.fields.built, /thing one\n\s+continued line/);
  assert.equal(a.fields.followUps, 'GSX-60');
  assert.equal(b.recordedPr, 'PR pending'.replace(/^PR /, ''));
  assert.deepEqual(b.other, ['stray note']);
});

test('prsFromGit takes the PR number from squash subjects', () => {
  assert.deepEqual(prsFromGit(['GSX-5: thing (#12)', 'chore: x (#3)', 'GSX-5: again (#13)']), {
    'GSX-5': 12,
  });
});

test('renderSlice never invents missing fields, prefers the git PR number and round-trips through the header parser', () => {
  const [a, b] = parseLegacyLog(LOG);
  const md = renderSlice(b, { feature: 'Feature001', gitPr: 7, metrics: null });
  assert.match(md, /## Verification and tests\n\nNot recorded\./);
  assert.match(md, /Not recorded: no session ran on this ticket/);
  const h = parseSliceHeader(md);
  assert.deepEqual([h.ticket, h.feature, h.pr, h.status], ['GSX-6', 'Feature001', '#7', 'merged']);
  assert.match(renderSlice(a, { feature: 'Feature001', gitPr: 12 }), /the log recorded "#99"/);
});

test('summary and index are generated from headers, listing follow-ups only when present', () => {
  const [a, b] = parseLegacyLog(LOG).map((e) =>
    parseSliceHeader(renderSlice(e, { feature: 'Feature001', gitPr: null })),
  );
  const s = buildSummary('Feature001', [a, b]);
  assert.match(s, /\| \[GSX-5\]\(GSX-5\.md\)/);
  assert.match(s, /- GSX-5: GSX-60/);
  assert.doesNotMatch(s, /- GSX-6:/);
  assert.match(buildIndex({ Feature001: [a, b] }), /Feature001.*\| 2 \| GSX-6 \|/);
});

import { enrichSlice } from './lib.mjs';

test('enrichSlice writes measured metrics, keeps ambiguous attribution unknown, and is idempotent', () => {
  const [e] = parseLegacyLog(LOG);
  const md = renderSlice(e, { feature: 'Feature001', gitPr: 1, metrics: null });
  const m = {
    sessions: 1,
    completed: 1,
    interrupted: 0,
    turns: 9,
    reviews: 1,
    output: 1500,
    cacheCreate: 2000,
    cacheRead: 3000000,
    subCacheRead: 5000,
  };
  const once = enrichSlice(md, m, 2);
  assert.match(once, /\| 1 \| 1 \| 0 \| 9 \| 1 \| 2k \| 2k \| 3\.0M \| 5k \|/);
  assert.match(once, /Unknown attribution: 2 other session/);
  assert.equal(enrichSlice(once, m, 2), once);
  assert.match(enrichSlice(md, null, 0), /no session ran on this ticket's branch/);
  assert.match(once, /_Migrated from the former/);
});
