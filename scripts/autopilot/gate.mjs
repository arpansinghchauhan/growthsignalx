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
//   gate.mjs external-review <pr>   state of the PR against its independent review (exit 0 none/clear, 10 correction-needed,
//                                   11 awaiting-review, 12 owner attention); read-only
//   gate.mjs begin-correction <pr>  correction mode: release the ticket from needs-owner/In Review, claim it, print the findings
//   gate.mjs correction-ready <pr>  after pushing real corrections: verify, hand the head back to the independent reviewer
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as gh from '../review/gh.mjs';
import { summariseChecks } from '../review/lib.mjs';
import {
  classifyAuthoredChanges,
  correctionRelease,
  exitCodeFor,
  externalReviewState,
  MAX_CORRECTION_ATTEMPTS,
} from './external-review.lib.mjs';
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
  getLabelEvents,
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
      'number,headRefName,headRefOid,title,baseRefName',
    ]),
  );

// ---- independent (external) review routing -------------------------------------------------------------------------
ledger.corrections ??= [];
const git = (...a) => gh.run('git', a).trim();
const blobOf = (rev, file) => {
  try {
    return git('rev-parse', `${rev}:${file}`);
  } catch {
    return null;
  }
};

/** What the PR author changed since the blocked head, leaving out content that merely arrived from the base branch. */
function correctionEvidence(prNumber, blocked, head) {
  try {
    git('fetch', '--quiet', 'origin', auth.baseBranch);
    git('fetch', '--quiet', 'origin', `refs/pull/${prNumber}/head`);
    git('cat-file', '-e', `${blocked}^{commit}`);
    git('cat-file', '-e', `${head}^{commit}`);
    // Compare with the base-branch commit already merged into the head, not today's tip: main moves on, and a clean
    // sync of main must keep looking like a sync.
    const base = git('merge-base', `origin/${auth.baseBranch}`, head);
    const files = gh
      .run('git', ['diff', '--name-only', '-z', blocked, head])
      .split('\0')
      .filter(Boolean);
    return classifyAuthoredChanges(
      files.map((f) => ({
        path: f,
        blocked: blobOf(blocked, f),
        head: blobOf(head, f),
        base: blobOf(base, f),
      })),
    );
  } catch {
    return null; // unverifiable: the state machine treats it as "not a correction"
  }
}

const attemptsFor = (pr) => (key) =>
  ledger.corrections.find((c) => c.pr === pr && c.review === key)?.attempts ?? 0;

/** The PR against its independent review. Anything unreadable is `unreadable`, which no gate treats as clear. */
// Verdicts count only with provenance (external-review.lib trustedItem): the GitHub review id, commit and header agree on the
// full SHA and the owner attested the review on the ticket. Both come from here, never from the comment text alone.
async function externalState(prNumber, headSha, ticket, issue) {
  try {
    const slug = gh.repoSlug();
    const items = [
      ...gh.prReviews(slug, prNumber).map((r) => ({
        id: `review-${r.id}`,
        kind: 'review',
        reviewId: r.id,
        commitId: r.commit_id,
        state: r.state,
        at: r.submitted_at,
        body: r.body,
        url: r.html_url,
      })),
      ...gh.prComments(slug, prNumber).map((c) => ({
        id: c.html_url,
        kind: 'comment',
        at: c.created_at,
        body: c.body,
        url: c.html_url,
      })),
    ];
    const jiraIssue = issue ?? (ticket ? await getIssue(ticket) : null);
    return externalReviewState({
      items,
      head: headSha,
      jiraComments: jiraIssue?.comments ?? [],
      ownerAccountId: identity.ownerAccountId,
      correctionFor: (blocked, head) => correctionEvidence(prNumber, blocked, head),
      attemptsFor: attemptsFor(prNumber),
    });
  } catch (e) {
    return {
      state: 'unreadable',
      reason: `GitHub could not be read: ${String(e.message).slice(0, 120)}`,
    };
  }
}
const brief = ({ state, url, reviewHead, at, attempts }) => ({
  state,
  url,
  reviewHead,
  at,
  attempts,
});

/**
 * May an independent BLOCK return this ticket to development? Only from To Do / In Progress / In Review, and a needs-owner
 * label is cleared only when the runner itself set it as this PR's handoff (correctionRelease). Never throws: unreadable
 * evidence keeps the ticket where it is.
 */
async function releaseFor(pr, j) {
  try {
    const labelEvents = j.issue.labels.includes('needs-owner')
      ? await getLabelEvents(j.issue.key)
      : null;
    return correctionRelease({
      issue: j.issue,
      labelEvents,
      comments: j.issue.comments,
      actorAccountId: identity.actorAccountId,
      ownerAccountId: identity.ownerAccountId,
      pr: pr.number,
      branch: pr.headRefName,
    });
  } catch (e) {
    return { ok: false, reason: `ticket evidence unreadable: ${String(e.message).slice(0, 100)}` };
  }
}

// After correction-ready the ticket sits In Review awaiting the reviewer. Once the reviewer passes the exact head, that
// status must not stop the standing merge path for a PR the runner itself took through correction. Only the status is
// relaxed: needs-owner still wins, so a protected-file refusal can never loop.
const viaCorrection = (pr) => ledger.corrections.some((c) => c.pr === pr);
const reviewedInReview = (issue) =>
  /^in review$/i.test(issue.status) ? { ...issue, status: 'In Progress' } : issue;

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
    const inGrant =
      isStanding(auth) ||
      ledger.started.includes(p.ticket) ||
      ledger.started.length < auth.maxTickets;
    const ext = await externalState(p.number, p.headRefOid, p.ticket, j.issue);
    if (ext.state === 'correction-needed') {
      // A verified independent BLOCK returns the PR to development from In Review (and from a needs-owner hold the runner
      // itself set for this PR) without an owner prompt. Owner holds, terminal statuses and open WRITER claims stay put.
      // Dependencies, scope and the ledger are still checked exactly as for any other ticket.
      const rel = await releaseFor(p, j);
      if (inGrant && rel.ok && ticketEligible(auth, ledger, p.ticket, rel.issue, j.deps).ok)
        mine.push({ ...p, mode: 'correction', external: brief(ext) });
      continue;
    }
    // Waiting for the reviewer, exhausted, unverified, unreadable: nothing the runner may usefully do; never spin on it.
    if (
      [
        'awaiting-review',
        'correction-exhausted',
        'unparseable',
        'unverified',
        'unreadable',
      ].includes(ext.state)
    )
      continue;
    const issue =
      ext.state === 'clear' && viaCorrection(p.number) ? reviewedInReview(j.issue) : j.issue;
    if (ticketEligible(auth, ledger, p.ticket, issue, j.deps).ok && inGrant) mine.push(p);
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
    case 'awaiting-review': {
      // Ledger-neutral: the ticket is neither finished nor an owner problem. Only a ticket that went through
      // correction mode may claim it (the reconciler also checks Jira).
      if (!ticketInScope(auth, arg) || !ledger.corrections.some((c) => c.ticket === arg))
        out({ ok: false, reason: `${arg} has no correction attempt` }, 1);
      out({ ok: true });
      break;
    }
    case 'external-review': {
      const pr = gh.prView(arg, 'number,headRefName,headRefOid');
      const ext = await externalState(pr.number, pr.headRefOid, ticketOfBranch(pr.headRefName));
      // The review text is only printed by begin-correction, where the runner needs it.
      out({ pr: pr.number, head: pr.headRefOid, ...ext, body: undefined }, exitCodeFor(ext.state));
      break;
    }
    case 'begin-correction': {
      const pr = gh.prView(arg, 'number,headRefName,headRefOid,baseRefName,state');
      const t = ticketOfBranch(pr.headRefName);
      if (
        pr.state !== 'OPEN' ||
        pr.baseRefName !== auth.baseBranch ||
        !t ||
        !ticketInScope(auth, t)
      )
        out({ ok: false, reason: 'PR is not an open, authorized PR on the granted base' }, 1);
      let j = await jiraFor(t);
      const ext = await externalState(pr.number, pr.headRefOid, t, j.issue);
      if (ext.state !== 'correction-needed')
        out(
          {
            ok: false,
            state: ext.state,
            reason: `independent review is ${ext.state}: nothing to correct`,
          },
          1,
        );
      const rel = await releaseFor(pr, j);
      if (!rel.ok) out({ ok: false, reason: `not released for correction: ${rel.reason}` }, 1);
      const e = ticketEligible(auth, ledger, t, rel.issue, j.deps);
      if (!e.ok) out({ ok: false, reason: e.reason }, 1);
      // Count the attempt first: a run that dies half way still counts, so the loop is bounded.
      const entry = ledger.corrections.find(
        (c) => c.pr === pr.number && c.review === ext.reviewKey,
      ) ?? {
        pr: pr.number,
        ticket: t,
        review: ext.reviewKey,
        attempts: 0,
      };
      entry.attempts += 1;
      ledger.corrections = [...ledger.corrections.filter((c) => c !== entry), entry];
      save();
      const acts = [];
      if (rel.clearsHold) acts.push({ type: 'unlabel', label: 'needs-owner' });
      if (!/^in progress$/i.test(j.issue.status))
        acts.push({ type: 'transition', to: 'In Progress' });
      acts.push({
        type: 'comment',
        body: `AUTOPILOT CORRECTION MODE (attempt ${entry.attempts} of ${MAX_CORRECTION_ATTEMPTS}) | PR #${pr.number} | branch ${pr.headRefName} | independent review ${ext.url} | blocked head ${ext.reviewHead.slice(0, 7)}. The independent BLOCK returned this ticket to development; the runner is the single writer on the existing branch and PR (no new PR). Unchanged: independent re-review of the corrected exact head, gate.mjs check-merge, owner-gated protected files. No migration, deployment, real-model call or spend.`,
      });
      await applyActions(t, acts);
      j = await jiraFor(t);
      const r = startTicket(auth, ledger, t, j);
      if (!r.ok) out({ ok: false, reason: r.reason }, 1);
      ledger = r.ledger;
      save();
      out({
        ok: true,
        pr: pr.number,
        ticket: t,
        branch: pr.headRefName,
        head: pr.headRefOid,
        attempt: entry.attempts,
        maxAttempts: MAX_CORRECTION_ATTEMPTS,
        review: { url: ext.url, head: ext.reviewHead, at: ext.at, verdict: ext.verdict },
        why: ext.reason,
        findings: ext.body.slice(0, 12000),
      });
      break;
    }
    case 'correction-ready': {
      const slug = gh.repoSlug();
      const pr = gh.prView(arg, 'number,headRefName,headRefOid,baseRefName,state');
      const t = ticketOfBranch(pr.headRefName);
      if (
        pr.state !== 'OPEN' ||
        pr.baseRefName !== auth.baseBranch ||
        !t ||
        !ticketInScope(auth, t)
      )
        out({ ok: false, reason: 'PR is not an open, authorized PR on the granted base' }, 1);
      const ext = await externalState(pr.number, pr.headRefOid, t);
      if (!(ext.state === 'awaiting-review' && ext.verdict === 'BLOCK'))
        out(
          {
            ok: false,
            state: ext.state,
            reason:
              ext.state === 'correction-needed'
                ? `not a correction (${ext.reason}). Change the code and tests the review names, push, then run this again.`
                : `independent review is ${ext.state}`,
          },
          1,
        );
      const required = [
        ...new Set([
          ...(auth.requiredChecks ?? ['build']),
          ...(gh.requiredContexts(slug, auth.baseBranch) ?? []),
        ]),
      ];
      const checks = summariseChecks(gh.checkRuns(slug, pr.headRefOid), {
        required,
        head: pr.headRefOid,
      });
      if (checks.verdict !== 'green')
        out(
          { ok: false, reason: `checks for the corrected head are ${checks.verdict}` },
          checks.verdict === 'pending' ? 3 : 1,
        );
      const files = (ext.authored ?? []).slice(0, 30).join(', ');
      gh.run(
        'gh',
        ['pr', 'comment', String(pr.number), '--body-file', '-'],
        `CORRECTION-READY v1 pr=${pr.number} blocked=${ext.reviewHead} head=${pr.headRefOid}\n\nCorrections for the independent review ${ext.url} are pushed to this PR; CI is green for this exact head. Authored changes since the blocked head (${(ext.authored ?? []).length} source files): ${files}.\n\nWaiting for the independent reviewer to examine this exact head. No owner action and no merge is requested until it passes.`,
      );
      await applyActions(t, [
        {
          type: 'comment',
          body: `AUTOPILOT CORRECTION READY | PR #${pr.number} | head ${pr.headRefOid.slice(0, 7)} | CI green | corrections for ${ext.url}. Waiting for the independent re-review of this exact head. No owner action requested and nothing merged. A further independent BLOCK returns this ticket to development automatically.`,
        },
        { type: 'transition', to: 'In Review' },
      ]);
      out({ ok: true, pr: pr.number, head: pr.headRefOid, awaiting: 'independent re-review' });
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
      let jira = t && ticketInScope(auth, t) ? await jiraFor(t).catch(() => null) : null;
      const external = fx
        ? undefined
        : await externalState(ctx.pr.number, ctx.pr.headRefOid, t, jira?.issue);
      if (jira && external?.state === 'clear' && viaCorrection(ctx.pr.number))
        jira = { ...jira, issue: reviewedInReview(jira.issue) };
      const r = evaluateMerge({ ...ctx, auth, ledger, ws, jira, identity, external });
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
