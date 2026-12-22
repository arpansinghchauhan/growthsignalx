#!/usr/bin/env node
// reconcile.mjs --ticket GSX-n --claim merged|needs-owner|awaiting-review [--state-dir d] [--append --out-dir d]
// Deterministic and read-only: Jira REST (jira.mjs), the gate ledger, and `gh pr view` for the approved PR.
// If any source is unavailable the claim stays unverified (exit 1). Tests: GSX_JIRA_FIXTURE (+ GSX_ALLOW_FIXTURES=1),
// GSX_RECONCILE_GITHUB_FIXTURE (a JSON array of PR objects).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run } from '../review/gh.mjs';
import { ticketInScope } from './gate.lib.mjs';
import { grantDigest } from './jira.lib.mjs';
import { fixturesEnabled, getIssue } from './jira.mjs';
import { reconcile } from './reconcile.lib.mjs';

const args = process.argv.slice(2);
const opt = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const ticket = opt('--ticket');
const claim = opt('--claim');
if (!ticket || !claim) {
  console.error(
    'usage: reconcile.mjs --ticket GSX-n --claim merged|needs-owner|awaiting-review [--state-dir d]',
  );
  process.exit(2);
}
const dir =
  opt('--state-dir') ?? process.env.GSX_STATE_DIR ?? path.join(os.homedir(), '.gsx-autopilot');
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
let result;
try {
  const ledger = read(path.join(dir, 'batch.json'));
  const auth = read(path.join(dir, 'AUTHORIZATION.json'));
  if (
    !ticketInScope(auth, ticket) ||
    ledger.authId !== auth.id ||
    ledger.grantDigest !== grantDigest(auth) ||
    ledger.fixtureOnly !== Boolean(fixturesEnabled())
  )
    throw new Error('claim is outside batch');
  if (
    !fixturesEnabled() &&
    JSON.parse(run('gh', ['repo', 'view', '--json', 'nameWithOwner'])).nameWithOwner !== auth.repo
  )
    throw new Error('working repository does not match grant');
  const entry = ledger.merged.find((m) => m.ticket === ticket);
  const jira = await getIssue(ticket);
  let ghPr = null;
  if (entry) {
    if (fixturesEnabled() && !process.env.GSX_RECONCILE_GITHUB_FIXTURE)
      throw new Error('GitHub fixture unavailable; no mixed live reads');
    ghPr =
      fixturesEnabled() && process.env.GSX_RECONCILE_GITHUB_FIXTURE
        ? (read(process.env.GSX_RECONCILE_GITHUB_FIXTURE).find((p) => p.number === entry.pr) ??
          null)
        : JSON.parse(
            run('gh', [
              'pr',
              'view',
              String(entry.pr),
              '--json',
              'number,state,headRefName,headRefOid,mergeCommit',
            ]),
          );
  }
  result = reconcile({ ticket, claim, jira, ledger, ghPr });
} catch (e) {
  result = {
    ok: false,
    reasons: [`unverified, evidence unavailable: ${String(e.message).slice(0, 160)}`],
    mergedHead: null,
  };
}
if (args.includes('--append')) {
  const out = opt('--out-dir') ?? path.join(dir, 'telemetry');
  fs.mkdirSync(out, { recursive: true });
  fs.appendFileSync(
    path.join(out, 'runs.jsonl'),
    JSON.stringify({
      at: new Date().toISOString(),
      outcome: 'RECONCILE',
      ticket,
      claim,
      ok: result.ok,
      reasons: result.reasons,
    }) + '\n',
  );
}
console.log(JSON.stringify(result));
process.exit(result.ok ? 0 : 1);
