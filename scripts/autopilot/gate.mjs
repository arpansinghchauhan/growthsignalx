#!/usr/bin/env node
// Authorization and merge gate for autopilot. State: <state-dir>/AUTHORIZATION.json (owner-written cache of the Jira
// approval) and batch.json (ledger). Every command except status/summary re-reads the live Jira approval and fails closed.
//   gate.mjs auth-check [--live] | summary | status
//   gate.mjs start <GSX-n>          live authority + Jira eligibility (needs-owner, dependencies) + batch limit
//   gate.mjs complete <GSX-n> | needs-owner <GSX-n>     (runner, after reconciliation)
//   gate.mjs work-available         no model: eligible Jira stories + open PRs, so the runner only spends a run on real work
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
  isStanding,
  startTicket,
  ticketInScope,
  ticketOfBranch,
  validateAuthorization,
  workAvailable,
} from './gate.lib.mjs';
import { grantDigest, grantLine, planJiraSync, ticketEligible } from './jira.lib.mjs';
import {
  applyActions,
  fixturesEnabled,
  getActorAccountId,
  getIssue,
  searchIssues,
} from './jira.mjs';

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
const fixturesAllowed = fixturesEnabled();

let auth = null;
try {
  auth = readJson(authFile);
} catch {
  /* reported by validateAuthorization */
}
const needLive =
  !['status', 'summary', 'grant-line'].includes(cmd) &&
  !(cmd === 'auth-check' && !args.includes('--live'));
let ws = null;
let wsError = '';
const identity = { ownerAccountId: process.env.GSX_OWNER_ACCOUNT_ID };
if (needLive && validateAuthorization(auth).ok) {
  try {
    if (!fixturesAllowed && gh.repoSlug() !== auth.repo)
      throw new Error('working repository does not match grant');
    identity.actorAccountId = await getActorAccountId();
    ws = await getIssue(auth.jira.issue);
  } catch (e) {
    wsError = String(e.message).slice(0, 160);
  }
}
const valid = needLive ? authorityNow(auth, ws, new Date(), identity) : validateAuthorization(auth);
if (!valid.ok && wsError) valid.reason += ` (${wsError})`;
if (cmd === 'auth-check')
  out(
    {
      ...valid,
      id: auth?.id ?? null,
      scope: auth?.scope ?? 'bounded',
      maxTickets: auth?.maxTickets ?? 0,
      tickets: auth?.tickets ?? [],
      limits: auth?.limits ?? null,
      grantDigest: valid.ok ? grantDigest(auth) : null,
    },
    valid.ok ? 0 : 1,
  );
if (!valid.ok) out({ ok: false, reasons: [valid.reason] }, 1);
if (cmd === 'grant-line') out(grantLine(auth));

let ledger;
try {
  ledger = fs.existsSync(ledgerFile)
    ? readJson(ledgerFile)
    : {
        ...emptyLedger(auth.id),
        grantDigest: grantDigest(auth),
        fixtureOnly: Boolean(fixturesAllowed),
      };
  if (
    ledger.authId !== auth.id ||
    ledger.grantDigest !== grantDigest(auth) ||
    ledger.fixtureOnly !== Boolean(fixturesAllowed) ||
    ['started', 'completed', 'needsOwner', 'merged', 'approvedMerges'].some(
      (k) => !Array.isArray(ledger[k]),
    )
  )
    throw new Error('batch ledger is damaged or does not match the grant; preserve it');
} catch (e) {
  out({ ok: false, reasons: [String(e.message)] }, 1);
}
ledger.approvedMerges ??= [];
const save = () => fs.writeFileSync(ledgerFile, JSON.stringify(ledger, null, 2));

/** Jira evidence for one ticket and its approved dependencies, read now. Throws if unreadable. */
async function jiraFor(ticket) {
  if (!ticketInScope(auth, ticket)) throw new Error('ticket is outside the authorized scope');
  const issue = await getIssue(ticket);
  const deps = {};
  for (const d of auth.dependencies?.[ticket] ?? []) deps[d] = await getIssue(d);
  return { issue, deps };
}

const openPrList = () =>
  JSON.parse(
    gh.run('gh', [
      'pr',
      'list',
      '--state',
      'open',
      '--json',
      'number,headRefName,title,baseRefName',
    ]),
  );

async function eligiblePrs() {
  if (fixturesAllowed) throw new Error('live PR reads disabled in fixture mode');
  const prs = openPrList();
  const mine = [];
  for (const p of prs.map((p) => ({ ...p, ticket: ticketOfBranch(p.headRefName) }))) {
    if (
      !p.ticket ||
      !ticketInScope(auth, p.ticket) ||
      ledger.completed.includes(p.ticket) ||
      (!isStanding(auth) && ledger.needsOwner.includes(p.ticket))
    )
      continue;
    const j = await jiraFor(p.ticket);
    if (
      ticketEligible(auth, ledger, p.ticket, j.issue, j.deps).ok &&
      (isStanding(auth) ||
        ledger.started.includes(p.ticket) ||
        ledger.started.length < auth.maxTickets)
    )
      mine.push(p);
  }
  return mine;
}

try {
  switch (cmd) {
    case 'summary':
      out(authorizationSummary(auth));
      break;
    case 'status':
      out({
        id: auth.id,
        scope: auth.scope ?? 'bounded',
        maxTickets: auth.maxTickets ?? null,
        ...ledger,
        remaining: isStanding(auth)
          ? null
          : auth.maxTickets - ledger.completed.length - ledger.needsOwner.length,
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
      if (!ticketInScope(auth, arg) || !ledger.started.includes(arg))
        out({ ok: false, reason: `${arg} was never started` }, 1);
      if (cmd === 'complete' && !ledger.merged.some((m) => m.ticket === arg && m.ci === 'green'))
        out({ ok: false, reason: `${arg} has no verified merge with green post-merge CI` }, 1);
      if (!ledger[key].includes(arg)) ledger[key].push(arg);
      save();
      out({ ok: true });
      break;
    }
    case 'work-available': {
      // Deterministic and read-only. Unreadable Jira/GitHub is an error (exit 1), never "no work".
      const E = auth.eligibility;
      const jql = isStanding(auth)
        ? `project = ${E.project} AND issuetype in (${E.issueTypes.map((t) => `"${t}"`).join(', ')}) AND (status = "To Do" OR status = "In Progress") AND labels in (${E.labels.map((l) => `"${l}"`).join(', ')}) AND (labels is EMPTY OR labels != needs-owner) ORDER BY rank ASC`
        : null;
      const cands = jql
        ? await searchIssues(jql)
        : auth.tickets.length
          ? await Promise.all(
              auth.tickets
                .filter((t) => !ledger.completed.includes(t) && !ledger.needsOwner.includes(t))
                .map((t) => getIssue(t)),
            )
          : [];
      const prs = fixturesAllowed ? [] : await eligiblePrs();
      const w = workAvailable(auth, ledger, cands, prs);
      out({ ok: true, count: w.tickets.length + w.prs.length, ...w });
      break;
    }
    case 'open-prs': {
      out(await eligiblePrs());
      break;
    }
    case 'action': {
      const prs = (await eligiblePrs()).filter((p) => ledger.started.includes(p.ticket));
      const r = evaluateAction(auth, String(arg), { openPrs: prs, pr: arg2 });
      out(r, r.ok ? 0 : 1);
      break;
    }
    case 'check-merge': {
      if (Boolean(opt('--fixture')) !== Boolean(fixturesAllowed))
        throw new Error('fixture mode requires both explicit test settings and a PR fixture');
      const fx = fixturesAllowed ? readJson(opt('--fixture')) : null;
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
      const jira = t && ticketInScope(auth, t) ? await jiraFor(t).catch(() => null) : null;
      const r = evaluateMerge({ ...ctx, auth, ledger, ws, jira, identity });
      if (r.ok) {
        ledger.approvedMerges = ledger.approvedMerges.filter((a) => a.pr !== ctx.pr.number);
        ledger.approvedMerges.push({
          pr: ctx.pr.number,
          head: r.head,
          ticket: r.ticket,
          base: auth.baseBranch,
          required: [...new Set([...(auth.requiredChecks ?? ['build']), ...ctx.requiredContexts])],
          at: new Date().toISOString(),
        });
        save();
      }
      out(
        r.ok
          ? fixturesAllowed
            ? 'FIXTURE-ONLY-GATE-PASSED (no live merge authorized)'
            : `MERGE-GATE-PASSED (nothing merged yet) ${r.head} review=${r.reviewUrl} trust="${r.reviewTrust}". Merge with: gh pr merge ${arg} --squash --delete-branch --match-head-commit ${r.head} ; then run: gate.mjs confirm-merge ${arg}`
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
      if (Boolean(opt('--fixture')) !== Boolean(fixturesAllowed))
        throw new Error('fixture mode requires both explicit test settings and a PR fixture');
      const fx = fixturesAllowed ? readJson(opt('--fixture')) : null;
      const slug = fx ? null : gh.repoSlug();
      const pr =
        fx?.pr ?? gh.prView(arg, 'number,state,headRefOid,headRefName,baseRefName,mergeCommit');
      let postRuns = fx?.postRuns;
      if (fx && !Array.isArray(postRuns)) throw new Error('fixture post-merge checks missing');
      if (!postRuns) postRuns = pr.mergeCommit?.oid ? gh.checkRuns(slug, pr.mergeCommit.oid) : [];
      const ap = ledger.approvedMerges.find((a) => a.pr === pr.number);
      if (
        !ap ||
        !ticketInScope(auth, ap.ticket) ||
        !ledger.started.includes(ap.ticket) ||
        ap.base !== auth.baseBranch ||
        pr.baseRefName !== auth.baseBranch ||
        ticketOfBranch(pr.headRefName) !== ap.ticket ||
        !Array.isArray(ap.required)
      )
        out(
          { ok: false, reason: 'merged PR does not match the grant and approved gate evidence' },
          1,
        );
      const current = fx ? ap.required : gh.requiredContexts(slug, auth.baseBranch);
      if (!Array.isArray(current) || !current.length)
        out({ ok: false, reason: 'current required checks are unknown' }, 1);
      const r = confirmMerge({
        ledger,
        pr,
        postRuns,
        required: [...new Set([...ap.required, ...current])],
      });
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
      if (!ticketInScope(auth, arg) || !ledger.started.includes(arg))
        out({ ok: false, reason: 'Jira sync is outside the authorized started tickets' }, 1);
      const m = ledger.merged.find((x) => x.ticket === arg && x.ci === 'green');
      if (!m)
        out({ ok: false, reason: `${arg} has no verified merge with green post-merge CI` }, 1);
      const issue = await getIssue(arg);
      if (/^done$/i.test(issue.status) || issue.labels.includes('needs-owner'))
        out({ ok: false, reason: 'owner changed the Jira workflow; do not overwrite it' }, 1);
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
        'usage: gate.mjs auth-check|summary|status|start <t>|complete <t>|needs-owner <t>|work-available|open-prs|action <kind>|check-merge <pr>|confirm-merge <pr>|jira-sync <t>',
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
