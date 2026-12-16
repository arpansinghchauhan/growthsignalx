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
  assert.match(md, /Not recorded \(this slice ran before runner telemetry/);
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
