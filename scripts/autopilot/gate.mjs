#!/usr/bin/env node
// Authorization and merge gate for autopilot. State: <state-dir>/AUTHORIZATION.json (owner-written cache of the Jira
// approval) and batch.json (ledger). Every command except status/summary re-reads the live Jira approval and fails closed.
//   gate.mjs auth-check [--live] | summary | status
//   gate.mjs start <GSX-n>          live authority + Jira eligibility (needs-owner, dependencies) + batch limit
//   gate.mjs complete <GSX-n> | needs-owner <GSX-n>     (runner, after reconciliation)
//   gate.mjs open-prs               authorized, eligible open PRs; every other PR is off limits
//   gate.mjs action <kind> [<pr>]   ask before retargeting a PR, creating issues, releasing ...: refused unless granted
//   gate.mjs check-merge <pr>       EVALUATES the merge conditions (does not merge); prints the sha to pin the merge to
//   gate.mjs confirm-merge <pr>     after `gh pr merge`: verify merged PR/head/merge commit and post-merge CI, then record it
//   gate.mjs jira-sync <GSX-n>      idempotent Jira comment + auto-merged label + In Review (never Done)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as gh from '../review/gh.mjs';
import {
  authorityNow,
  authorizationSummary,
  confirmMerge,
  emptyLedger,
  evaluateAction,
  evaluateMerge,
  startTicket,
  ticketOfBranch,
  validateAuthorization,
} from './gate.lib.mjs';
import { planJiraSync } from './jira.lib.mjs';
import { applyActions, getIssue } from './jira.mjs';

const args = process.argv.slice(2);
const [cmd, arg, arg2] = args;
const opt = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const dir =
  opt('--state-dir') ?? process.env.GSX_STATE_DIR ?? path.join(os.homedir(), '.gsx-autopilot');
const authFile = path.join(dir, 'AUTHORIZATION.json');
const ledgerFile = path.join(dir, 'batch.json');
const out = (o, code = 0) => (
  console.log(typeof o === 'string' ? o : JSON.stringify(o)),
  process.exit(code)
);
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
const fixturesAllowed = process.env.GSX_ALLOW_FIXTURES === '1';

let auth = null;
try {
  auth = readJson(authFile);
} catch {
  /* reported by validateAuthorization */
}
const needLive =
  !['status', 'summary'].includes(cmd) && !(cmd === 'auth-check' && !args.includes('--live'));
let ws = null;
let wsError = '';
if (needLive && validateAuthorization(auth).ok) {
  try {
    ws = await getIssue(auth.jira.issue);
  } catch (e) {
    wsError = String(e.message).slice(0, 160);
  }
}
const valid = needLive ? authorityNow(auth, ws) : validateAuthorization(auth);
if (!valid.ok && wsError) valid.reason += ` (${wsError})`;
if (cmd === 'auth-check')
  out(
    {
      ...valid,
      id: auth?.id ?? null,
      maxTickets: auth?.maxTickets ?? 0,
      tickets: auth?.tickets ?? [],
      limits: auth?.limits ?? null,
    },
    valid.ok ? 0 : 1,
  );
if (!valid.ok) out({ ok: false, reasons: [valid.reason] }, 1);

let ledger = fs.existsSync(ledgerFile) ? readJson(ledgerFile) : emptyLedger(auth.id);
if (ledger.authId !== auth.id) ledger = emptyLedger(auth.id); // a new authorization starts a new batch
ledger.approvedMerges ??= [];
const save = () => fs.writeFileSync(ledgerFile, JSON.stringify(ledger, null, 2));

/** Jira evidence for one ticket and its approved dependencies, read now. Throws if unreadable. */
async function jiraFor(ticket) {
  const issue = await getIssue(ticket);
  const deps = {};
  for (const d of auth.dependencies[ticket] ?? []) deps[d] = await getIssue(d);
  return { issue, deps };
}

try {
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
      const r = startTicket(auth, ledger, arg, await jiraFor(arg).catch(() => null));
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
      if (cmd === 'complete' && !ledger.merged.some((m) => m.ticket === arg && m.ci === 'green'))
        out({ ok: false, reason: `${arg} has no verified merge with green post-merge CI` }, 1);
      if (!ledger[key].includes(arg)) ledger[key].push(arg);
      save();
      out({ ok: true });
      break;
    }
    case 'open-prs': {
      const prs = JSON.parse(
        gh.run('gh', ['pr', 'list', '--state', 'open', '--json', 'number,headRefName,title']),
      );
      const mine = [];
      for (const p of prs.map((p) => ({ ...p, ticket: ticketOfBranch(p.headRefName) }))) {
        if (!p.ticket || !auth.tickets.includes(p.ticket)) continue;
        const issue = await getIssue(p.ticket);
        if (!issue.labels.includes('needs-owner')) mine.push(p);
      }
      out(mine);
      break;
    }
    case 'action': {
      const prs = JSON.parse(
        gh.run('gh', ['pr', 'list', '--state', 'open', '--json', 'number,headRefName']),
      ).filter((p) => auth.tickets.includes(ticketOfBranch(p.headRefName)));
      const r = evaluateAction(auth, String(arg), { openPrs: prs, pr: arg2 });
      out(r, r.ok ? 0 : 1);
      break;
    }
    case 'check-merge': {
      const fx = fixturesAllowed && opt('--fixture') ? readJson(opt('--fixture')) : null;
      let ctx = fx;
      if (!ctx) {
        const slug = gh.repoSlug();
        const pr = gh.prView(
          arg,
          'number,headRefName,headRefOid,baseRefName,state,isDraft,mergeable,mergeStateStatus,author',
        );
        pr.repo = slug;
        const base = auth.baseBranch;
        ctx = {
          pr,
          files: gh.prFiles(slug, arg),
          checkRuns: gh.checkRuns(slug, pr.headRefOid),
          comments: gh.prComments(slug, arg),
          login: gh.login(),
          effects: {
            hooks: gh.hooks(slug),
            workflows: gh.workflows(slug, base),
            deployments: gh.deployments(slug, base),
          },
          requiredContexts: gh.requiredContexts(slug, base),
          threads: gh.unresolvedThreads(slug, arg),
        };
      }
      const t = ticketOfBranch(ctx.pr.headRefName);
      const jira = t && auth.tickets.includes(t) ? await jiraFor(t).catch(() => null) : null;
      const r = evaluateMerge({ auth, ledger, ws, jira, ...ctx });
      if (r.ok) {
        ledger.approvedMerges = ledger.approvedMerges.filter((a) => a.pr !== ctx.pr.number);
        ledger.approvedMerges.push({
          pr: ctx.pr.number,
          head: r.head,
          ticket: r.ticket,
          at: new Date().toISOString(),
        });
        save();
      }
      out(
        r.ok
          ? `MERGE-GATE-PASSED (nothing merged yet) ${r.head} review=${r.reviewUrl} trust="${r.reviewTrust}". Merge with: gh pr merge ${arg} --squash --delete-branch --match-head-commit ${r.head} ; then run: gate.mjs confirm-merge ${arg}`
          : {
              ok: false,
              reasons: r.reasons,
              action: 'leave the PR open, label the issue needs-owner',
            },
        r.ok ? 0 : 1,
      );
      break;
    }
    case 'confirm-merge': {
      const fx = fixturesAllowed && opt('--fixture') ? readJson(opt('--fixture')) : null;
      const slug = fx ? null : gh.repoSlug();
      const pr = fx?.pr ?? gh.prView(arg, 'number,state,headRefOid,mergeCommit');
      let postRuns = fx?.postRuns;
      if (!postRuns) postRuns = pr.mergeCommit?.oid ? gh.checkRuns(slug, pr.mergeCommit.oid) : [];
      const r = confirmMerge({ ledger, pr, postRuns, required: auth.requiredChecks ?? ['build'] });
      if (!r.ok) out({ ok: false, reason: r.reason }, 1);
      ledger.merged = ledger.merged.filter((m) => m.pr !== r.entry.pr);
      ledger.merged.push(r.entry);
      save();
      out(
        {
          ok: r.entry.ci === 'green',
          entry: r.entry,
          reason:
            r.entry.ci === 'green'
              ? ''
              : `post-merge CI is ${r.entry.ci}: re-run confirm-merge when it finishes; red means stop and tell the owner`,
        },
        r.entry.ci === 'green' ? 0 : 3,
      );
      break;
    }
    case 'jira-sync': {
      const m = ledger.merged.find((x) => x.ticket === arg && x.ci === 'green');
      if (!m)
        out({ ok: false, reason: `${arg} has no verified merge with green post-merge CI` }, 1);
      const issue = await getIssue(arg);
      const acts = planJiraSync(
        issue,
        m,
        `Merged PR #${m.pr} (${m.mergeCommit.slice(0, 7)}); post-merge CI green. Left In Review for the owner.`,
      );
      await applyActions(arg, acts);
      out({ ok: true, applied: acts.map((a) => a.type) });
      break;
    }
    default:
      out(
        'usage: gate.mjs auth-check|summary|status|start <t>|complete <t>|needs-owner <t>|open-prs|action <kind>|check-merge <pr>|confirm-merge <pr>|jira-sync <t>',
        2,
      );
  }
} catch (e) {
  out(
    {
      ok: false,
      reasons: [`evidence unavailable, failing closed: ${String(e.message).slice(0, 200)}`],
    },
    1,
  );
}
