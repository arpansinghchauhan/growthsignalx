#!/usr/bin/env node
// Authorization and merge gate for autopilot. State: <state-dir>/AUTHORIZATION.json (owner-written) and batch.json (ledger).
//   gate.mjs auth-check | summary | status
//   gate.mjs start <GSX-n>            refuse tickets outside the authorization or beyond the batch limit
//   gate.mjs complete <GSX-n> | needs-owner <GSX-n>     (called by the runner after reconciliation)
//   gate.mjs open-prs                 JSON list of open PRs autopilot may touch; every other PR is off limits
//   gate.mjs merge <pr> [--fixture f] exit 0 only if every merge condition holds; prints the sha to pin the merge to
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkRuns, login, prComments, prFiles, prView, repoSlug, run } from '../review/gh.mjs';
import {
  authorizationSummary,
  emptyLedger,
  evaluateMerge,
  startTicket,
  ticketOfBranch,
  validateAuthorization,
} from './gate.lib.mjs';

const args = process.argv.slice(2);
const [cmd, arg] = args;
const opt = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const dir =
  opt('--state-dir') ?? process.env.GSX_STATE_DIR ?? path.join(os.homedir(), '.gsx-autopilot');
const authFile = path.join(dir, 'AUTHORIZATION.json');
const ledgerFile = path.join(dir, 'batch.json');
const out = (o, code = 0) => (
  console.log(typeof o === 'string' ? o : JSON.stringify(o)),
  process.exit(code)
);

let auth = null;
try {
  auth = JSON.parse(fs.readFileSync(authFile, 'utf8').replace(/^\uFEFF/, ''));
} catch {
  /* reported by validateAuthorization */
}
const valid = validateAuthorization(auth);
if (cmd === 'auth-check')
  out(
    {
      ...valid,
      id: auth?.id ?? null,
      maxTickets: auth?.maxTickets ?? 0,
      tickets: auth?.tickets ?? [],
    },
    valid.ok ? 0 : 1,
  );
if (!valid.ok) out({ ok: false, reasons: [valid.reason] }, 1);

let ledger = fs.existsSync(ledgerFile)
  ? JSON.parse(fs.readFileSync(ledgerFile, 'utf8').replace(/^\uFEFF/, ''))
  : emptyLedger(auth.id);
if (ledger.authId !== auth.id) ledger = emptyLedger(auth.id); // a new authorization starts a new batch
const save = () => fs.writeFileSync(ledgerFile, JSON.stringify(ledger, null, 2));

switch (cmd) {
  case 'summary':
    out(authorizationSummary(auth));
    break;
  case 'status':
    out({
      id: auth.id,
      maxTickets: auth.maxTickets,
      ...ledger,
      remaining: auth.maxTickets - ledger.completed.length - ledger.needsOwner.length,
    });
    break;
  case 'start': {
    const r = startTicket(auth, ledger, arg);
    if (r.ok) {
      ledger = r.ledger;
      save();
    }
    out({ ok: r.ok, reason: r.reason ?? '' }, r.ok ? 0 : 1);
    break;
  }
  case 'complete':
  case 'needs-owner': {
    const key = cmd === 'complete' ? 'completed' : 'needsOwner';
    if (!ledger.started.includes(arg)) out({ ok: false, reason: `${arg} was never started` }, 1);
    if (!ledger[key].includes(arg)) ledger[key].push(arg);
    save();
    out({ ok: true });
    break;
  }
  case 'open-prs': {
    const prs = JSON.parse(
      run('gh', ['pr', 'list', '--state', 'open', '--json', 'number,headRefName,title']),
    );
    out(
      prs
        .map((p) => ({ ...p, ticket: ticketOfBranch(p.headRefName) }))
        .filter((p) => p.ticket && auth.tickets.includes(p.ticket)),
    );
    break;
  }
  case 'merge': {
    const fx = opt('--fixture') ? JSON.parse(fs.readFileSync(opt('--fixture'), 'utf8')) : null;
    let ctx = fx;
    if (!ctx) {
      const slug = repoSlug();
      const pr = prView(arg, 'number,headRefName,headRefOid,baseRefName,state,isDraft');
      ctx = {
        pr,
        files: prFiles(slug, arg),
        checkRuns: checkRuns(slug, pr.headRefOid),
        comments: prComments(slug, arg),
        login: login(),
      };
    }
    const r = evaluateMerge({ auth, ledger, ...ctx });
    if (r.ok) {
      if (!ledger.merged.includes(ctx.pr.number)) ledger.merged.push(ctx.pr.number);
      save();
    }
    out(
      r.ok
        ? `MERGE-OK ${r.head} review=${r.reviewUrl} (merge with: gh pr merge ${arg} --squash --delete-branch --match-head-commit ${r.head})`
        : {
            ok: false,
            reasons: r.reasons,
            action: 'leave the PR open, label the issue needs-owner',
          },
      r.ok ? 0 : 1,
    );
    break;
  }
  default:
    out(
      'usage: gate.mjs auth-check|summary|status|start <t>|complete <t>|needs-owner <t>|open-prs|merge <pr>',
      2,
    );
}
