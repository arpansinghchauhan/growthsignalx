#!/usr/bin/env node
// Builds the evidence file an independent reviewer reads instead of fetching the diff itself.
//   node scripts/review/evidence.mjs <pr> [--since <sha>] [--round <n>] [--ci-only] [--spec "<note>"]
// Writes to ~/.gsx-autopilot/review/PR<n>/ (outside the repo) and prints only the path and a one-line summary.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { checkRuns, repoSlug } from './gh.mjs';
import os from 'node:os';
import path from 'node:path';
import {
  changedModules,
  exportChanges,
  parseDiff,
  renderEvidence,
  stripLockfiles,
  summariseChecks,
} from './lib.mjs';

const args = process.argv.slice(2);
const pr = Number(args[0]);
const opt = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
if (!Number.isInteger(pr) || pr <= 0) {
  console.error(
    'usage: evidence.mjs <pr> [--since <sha>] [--round <n>] [--ci-only] [--spec "<note>"]',
  );
  process.exit(2);
}
const run = (cmd, a) => {
  const r = spawnSync(cmd, a, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0)
    throw new Error(`${cmd} ${a.join(' ')} failed: ${(r.stderr || '').slice(0, 300)}`);
  return r.stdout;
};

const view = JSON.parse(
  run('gh', [
    'pr',
    'view',
    String(pr),
    '--json',
    'number,title,headRefName,headRefOid,baseRefName,additions,deletions,changedFiles',
  ]),
);
const slug = repoSlug();
const checks = summariseChecks(checkRuns(slug, view.headRefOid), { head: view.headRefOid });
const expect = opt('--expect-head');
if (expect && expect !== view.headRefOid) {
  console.log(`stale-head expected=${expect.slice(0, 7)} actual=${view.headRefOid.slice(0, 7)}`);
  process.exit(1);
}
if (args.includes('--ci-only')) {
  console.log(
    `${checks.verdict} ${view.headRefOid}${checks.problems.length ? ' ' + checks.problems.join('; ') : ''}`,
  );
  process.exit(checks.verdict === 'green' ? 0 : 1);
}

const since = opt('--since');
const round = Number(opt('--round') ?? (since ? 2 : 1));
const diff = stripLockfiles(
  since
    ? (run('git', ['fetch', 'origin', `pull/${pr}/head`, '--quiet']),
      run('git', ['diff', since, view.headRefOid]))
    : run('gh', ['pr', 'diff', String(pr)]),
);
const files = parseDiff(diff);
const exports = exportChanges(files);
const importers = {};
for (const mod of changedModules(exports).slice(0, 12)) {
  const base = path.basename(mod);
  const r = spawnSync('git', ['grep', '-l', '-F', `/${base}'`, '--', '*.ts', '*.tsx', '*.mjs'], {
    encoding: 'utf8',
  });
  importers[mod] = r.stdout
    .split('\n')
    .filter((f) => f && !f.startsWith(mod))
    .slice(0, 8);
}

const dir = path.join(os.homedir(), '.gsx-autopilot', 'review', `PR${pr}`);
fs.mkdirSync(dir, { recursive: true });
const diffPath = path.join(dir, `round${round}-${view.headRefOid.slice(0, 7)}.diff`);
fs.writeFileSync(diffPath, diff);
const evidencePath = path.join(dir, `round${round}-EVIDENCE.md`);
fs.writeFileSync(
  evidencePath,
  renderEvidence({
    pr: view,
    files,
    fullStat: { files: view.changedFiles, added: view.additions, removed: view.deletions },
    checks,
    exports,
    importers,
    round,
    since,
    diffPath,
    specNote: opt('--spec') ?? '',
  }),
);
console.log(
  `${evidencePath}\nci=${checks.verdict} head=${view.headRefOid.slice(0, 7)} files=${files.length} exports=${exports.length} round=${round}`,
);
