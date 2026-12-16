#!/usr/bin/env node
// The PR review record is a PR comment (never a commit), so a verdict cannot change the head it approves.
//   record.mjs post <pr> --verdict APPROVE|BLOCK --head <sha> --round <n> [--notes <text>]
//   record.mjs verify <pr>        exit 0 only if the newest record approves the PR's current head; prints its URL
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { approvalFor } from './lib.mjs';
import { login, prComments, prView, repoSlug, run } from './gh.mjs';

const [cmd, prArg, ...rest] = process.argv.slice(2);
const pr = Number(prArg);
const opt = (n) => (rest.includes(n) ? rest[rest.indexOf(n) + 1] : undefined);
if (!['post', 'verify'].includes(cmd) || !Number.isInteger(pr)) {
  console.error(
    'usage: record.mjs post|verify <pr> [--verdict V --head sha --round n --session id --evidence-file path --notes text]',
  );
  process.exit(2);
}
if (cmd === 'post') {
  const [verdict, head, round] = [opt('--verdict'), opt('--head'), opt('--round') ?? '1'];
  if (!['APPROVE', 'BLOCK'].includes(verdict) || !/^[0-9a-f]{40}$/.test(head ?? '')) {
    console.error('post needs --verdict APPROVE|BLOCK and a full 40-character --head sha');
    process.exit(2);
  }
  // Provenance: which reviewer session produced the verdict and which evidence file (sha256 of it) it read.
  // The record is written by the same GitHub account as the PR, so it is procedural independence only.
  const session = opt('--session');
  const file = opt('--evidence-file');
  if (!/^[\w.:-]+$/.test(session ?? '') || !file || !fs.existsSync(file)) {
    console.error(
      'post needs --session <reviewer session id> and --evidence-file <the evidence file the reviewer read>',
    );
    process.exit(2);
  }
  const evidence = createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const body =
    `REVIEW-RECORD v1 head=${head} verdict=${verdict} round=${round} session=${session} evidence=${evidence} independence=procedural\n\n${opt('--notes') ?? ''}`.trim();
  run('gh', ['pr', 'comment', String(pr), '--body-file', '-'], body);
  console.log(`recorded ${verdict} for ${head.slice(0, 7)}`);
} else {
  const head = prView(pr, 'headRefOid').headRefOid;
  const r = approvalFor(prComments(repoSlug(), pr), login(), head);
  console.log(r.approved ? `approved ${head} ${r.url}` : `not approved: ${r.reason}`);
  process.exit(r.approved ? 0 : 1);
}
