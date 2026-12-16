#!/usr/bin/env node
// One-off, idempotent migration of docs/reports/AUTOPILOT_LOG.md into per-slice reports.
//   node scripts/reports/migrate-log.mjs [--metrics usage.json]
// The original file is moved (git mv) to docs/reports/archive/ unchanged. Nothing is invented: a field the
// log did not record is written as "Not recorded". PR numbers come from the git history when it differs.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { FEATURE_OF, parseLegacyLog, prsFromGit, renderSlice } from './lib.mjs';

const repo = path.resolve(import.meta.dirname, '..', '..');
const reports = path.join(repo, 'docs', 'reports');
const legacy = path.join(reports, 'AUTOPILOT_LOG.md');
const archived = path.join(reports, 'archive', 'AUTOPILOT_LOG.md');
const src = fs.existsSync(legacy) ? legacy : archived;
const metricsArg = process.argv.indexOf('--metrics');
const metrics =
  metricsArg > 0 ? JSON.parse(fs.readFileSync(process.argv[metricsArg + 1], 'utf8')).byTicket : {};
const entries = parseLegacyLog(fs.readFileSync(src, 'utf8'));
const prs = prsFromGit(
  execFileSync('git', ['log', 'origin/main', '--format=%s'], { cwd: repo, encoding: 'utf8' }).split(
    '\n',
  ),
);

// If a ticket ever appears twice, the later entry wins; the archive keeps both.
const byTicket = new Map(entries.map((e) => [e.ticket, e]));
for (const e of byTicket.values()) {
  const feature = FEATURE_OF[e.ticket];
  if (!feature) throw new Error(`No feature assigned for ${e.ticket}; add it to FEATURE_OF.`);
  const dir = path.join(reports, feature);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, `${e.ticket}.md`),
    renderSlice(e, { feature, gitPr: prs[e.ticket], metrics: metrics[e.ticket] }),
  );
}
if (src === legacy) {
  fs.mkdirSync(path.dirname(archived), { recursive: true });
  execFileSync('git', ['mv', legacy, archived], { cwd: repo });
}
console.log(`${byTicket.size} slice reports written from ${entries.length} log entries.`);
