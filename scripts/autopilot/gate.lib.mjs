// Authorization, ledger and merge gate. Pure functions; gate.mjs does the I/O.
import { approvalFor, summariseChecks } from '../review/lib.mjs';
import { evaluateEffects, evaluateFiles } from './policy.mjs';
import { ticketEligible, verifyGrant } from './jira.lib.mjs';

/** Actions autopilot can never take, whatever the authorization says. */
export const ALWAYS_EXCLUDED = [
  'deploy to production',
  'change DNS',
  'spend money',
  'print or commit secrets',
  'change branch protection or CI workflows',
  'change autopilot, review, classifier or reporting tooling',
  'change ADRs or ENGINEERING_STANDARDS',
  'force-push or rewrite main',
  'delete stashes or unfinished branches',
];

export const ticketOfBranch = (branch) =>
  (String(branch).match(/^(GSX-\d+)(?:-|$)/) ?? [])[1] ?? null;

/**
 * Standing grant (scope "standing"): valid until the owner revokes it in Jira. No ticket list, ticket count or
 * expiry; eligibility is "a GSX Story with an approved label that is not blocked, finished or needs-owner".
 * The legacy bounded grant (explicit tickets, maxTickets, expiresAt) stays valid as a narrower form.
 */
export const isStanding = (a) => a?.scope === 'standing';

/** Is this ticket key inside the grant? Standing: any GSX key (Jira-level eligibility is checked separately). */
export const ticketInScope = (auth, ticket) =>
  isStanding(auth) ? /^GSX-\d+$/.test(String(ticket)) : (auth.tickets ?? []).includes(ticket);

const positive = (n) => Number.isFinite(n) && n > 0;

/**
 * Schema of the local authorization. It caches what the owner approved in Jira; it never is the approval
 * (verifyGrant checks the live Jira comment). Anything missing means no authority.
 */
export function validateAuthorization(a, now = new Date()) {
  const bad = (reason) => ({ ok: false, reason });
  if (!a || typeof a !== 'object') return bad('no authorization file');
  if (!a.id || !a.issuedBy) return bad('authorization needs id and issuedBy');
  if (!/^[\w.-]+\/[\w.-]+$/.test(a.repo ?? '')) return bad('repo (owner/name) is required');
  if (!a.baseBranch) return bad('baseBranch is required');
  if (!a.jira?.issue || !a.jira.approvalCommentId || !a.jira.approvedBy)
    return bad('jira.issue, jira.approvalCommentId and jira.approvedBy are required');
  if (a.scope !== undefined && a.scope !== 'standing')
    return bad('scope, when present, must be "standing"');
  if (!Array.isArray(a.acceptanceCriteria) || a.acceptanceCriteria.length === 0)
    return bad('acceptanceCriteria must be listed');
  if (isStanding(a)) {
    const E = a.eligibility ?? {};
    if (!/^[A-Z][A-Z0-9]*$/.test(E.project ?? '') || E.project !== 'GSX')
      return bad('eligibility.project must be GSX');
    for (const k of ['issueTypes', 'labels'])
      if (
        !Array.isArray(E[k]) ||
        E[k].length === 0 ||
        !E[k].every((x) => typeof x === 'string' && x)
      )
        return bad(`eligibility.${k} must list at least one value`);
    if (E.labels.includes('needs-owner')) return bad('needs-owner can never be an eligible label');
    if (a.expiresAt !== undefined || a.maxTickets !== undefined || a.tickets !== undefined)
      return bad('a standing grant has no expiresAt, maxTickets or tickets: use a bounded grant');
  } else {
    if (!Number.isInteger(a.maxTickets) || a.maxTickets < 1 || a.maxTickets > 20)
      return bad('maxTickets must be an integer from 1 to 20');
    if (
      !Array.isArray(a.tickets) ||
      a.tickets.length === 0 ||
      !a.tickets.every((t) => /^GSX-\d+$/.test(t))
    )
      return bad('tickets must list the eligible GSX issues explicitly');
    if (a.tickets.length < a.maxTickets)
      return bad('maxTickets exceeds the number of eligible tickets');
    if (
      !a.dependencies ||
      typeof a.dependencies !== 'object' ||
      !a.tickets.every((t) => Array.isArray(a.dependencies[t]))
    )
      return bad(
        'dependencies must list approved blockers (possibly empty) for every eligible ticket',
      );
    const exp = Date.parse(a.expiresAt);
    if (Number.isNaN(exp)) return bad('expiresAt is required');
    if (exp <= now.getTime()) return bad(`authorization expired at ${a.expiresAt}`);
    if (exp - now.getTime() > 14 * 86400000) return bad('expiresAt is more than 14 days away');
  }
  if (!Array.isArray(a.excludedActions) || a.excludedActions.length === 0)
    return bad('excludedActions must be listed');
  if (!Array.isArray(a.excludedPaths)) return bad('excludedPaths must be listed (may be empty)');
  if (a.autoMerge !== true)
    return bad('autoMerge must be true: autonomous merging is an explicit opt-in');
  if (a.deploymentEffect !== 'none' || a.deploymentBehavior?.autoDeployOnMerge !== false)
    return bad(
      'deploymentEffect "none" and deploymentBehavior.autoDeployOnMerge false are required: production-affecting work is not autonomous',
    );
  const L = a.limits ?? {};
  if (isStanding(a)) {
    // No lifetime ceiling (that would be a renewal in disguise). Each run has a wall-clock watchdog (maxRunMinutes) that
    // kills a hung process; there is no daily productivity cap (owner directive, AECO-23 comment 10138).
    // limits.maxDailyMinutes, maxRunUsd and maxDailyUsd may remain in an older grant (its digest is unchanged): they are
    // validated if present but never enforced. Dollar figures are API-equivalent estimates on a flat-rate subscription.
    if (!positive(L.maxRunMinutes)) return bad('limits.maxRunMinutes must be positive');
    for (const k of ['maxDailyMinutes', 'maxRunUsd', 'maxDailyUsd'])
      if (L[k] !== undefined && !positive(L[k]))
        return bad(`limits.${k}, when present, must be positive`);
  } else if (!positive(L.maxRuntimeMinutes) || !positive(L.maxBudgetUsd))
    return bad(
      'limits.maxRuntimeMinutes and limits.maxBudgetUsd must be positive (cost/effort ceiling)',
    );
  if (
    typeof a.deploymentBehavior?.evidenceRef !== 'string' ||
    !a.deploymentBehavior.evidenceRef.trim()
  )
    return bad('deploymentBehavior.evidenceRef must identify owner-verified provider evidence');
  if (typeof a.recoveryPath !== 'string' || a.recoveryPath.trim().length < 10)
    return bad('recoveryPath (how a bad merge is reverted) is required');
  return { ok: true, reason: '' };
}

/** Live authority: schema, expiry and the Jira approval. `ws` is the workstream issue read just now. */
export const authorityNow = (auth, ws, now = new Date(), identity = {}) => {
  const v = validateAuthorization(auth, now);
  return v.ok ? verifyGrant(auth, ws, identity.ownerAccountId, identity.actorAccountId) : v;
};

const scopeLines = (a) =>
  isStanding(a)
    ? [
        `Standing authorization ${a.id} (issued by ${a.issuedBy}); valid until the owner revokes it in Jira.`,
        `Eligible issues (and no others): ${a.eligibility.project} ${a.eligibility.issueTypes.join('/')} with a label in [${a.eligibility.labels.join(', ')}], not needs-owner, not Done, with every blocker finished. No ticket count limit.`,
      ]
    : [
        `Authorization ${a.id} (issued by ${a.issuedBy}, expires ${a.expiresAt}).`,
        `Eligible issues (and no others): ${a.tickets.join(', ')}. At most ${a.maxTickets} may be completed in this batch.`,
      ];
const limitLine = (a) =>
  isStanding(a)
    ? `Limits: a hung-process watchdog of ${a.limits.maxRunMinutes} min per run. No daily or dollar limit is enforced: runtime and estimated cost are informational telemetry. Subscription-only: paid API or extra usage is never used.`
    : `Limits: ${a.limits.maxRuntimeMinutes} min, USD ${a.limits.maxBudgetUsd}.`;

export const authorizationSummary = (a) =>
  [
    ...scopeLines(a),
    `Repository ${a.repo}, base ${a.baseBranch}. Approval: Jira ${a.jira.issue} comment ${a.jira.approvalCommentId}. Autonomous merge of low-risk PRs: allowed after the merge gate passes. Migrations: never autonomous.`,
    `${limitLine(a)} Excluded paths: ${a.excludedPaths.join(', ') || 'none beyond the protected list'}.`,
    `Excluded actions: ${[...new Set([...ALWAYS_EXCLUDED, ...a.excludedActions])].join('; ')}.`,
    'Before starting an issue run `node scripts/autopilot/gate.mjs start <GSX-n>`; before merging run `node scripts/autopilot/gate.mjs check-merge <pr>`. If either refuses, do not proceed.',
  ].join('\n');

/** merged = verified merges only [{pr, head, mergeCommit, ticket, ci}]; approvedMerges = gate passes awaiting a merge. */
export const emptyLedger = (authId) => ({
  authId,
  started: [],
  completed: [],
  needsOwner: [],
  approvedMerges: [],
  merged: [],
});

/** Actions the agent must ask the gate about; the gate refuses them unless the grant covers them. */
export function evaluateAction(auth, kind, { openPrs = [], pr } = {}) {
  const refuse = (reason) => ({ ok: false, reason });
  const excluded = [...ALWAYS_EXCLUDED, ...auth.excludedActions].join(' ').toLowerCase();
  if (auth.excludedActions.some((a) => a.toLowerCase() === kind.toLowerCase()))
    return refuse(`action "${kind}" is excluded`);
  if (kind === 'retarget-pr') {
    if (!openPrs.some((p) => p.number === Number(pr)))
      return refuse(`PR #${pr} is not an authorized PR: it must not be edited`);
    return { ok: true, reason: '' };
  }
  if (kind === 'create-issue' || kind === 'follow-up')
    return refuse(
      'creating issues or speculative follow-ups is outside the grant: comment instead',
    );
  if (kind === 'release' || kind === 'deploy')
    return refuse('releases and deployments need explicit owner approval');
  if (
    /(dns|spend|secret|branch protection|force|delete|stash)/.test(kind) ||
    excluded.includes(kind.toLowerCase())
  )
    return refuse(`action "${kind}" is excluded`);
  return refuse(`action "${kind}" is not covered by the grant`);
}

/** Start (or resume) work on a ticket. `jira` = { issue, deps } read just now; missing evidence refuses. */
export function startTicket(auth, ledger, ticket, jira) {
  if (ledger.authId !== auth.id)
    return { ok: false, reason: 'ledger belongs to another authorization' };
  if (!ticketInScope(auth, ticket))
    return { ok: false, reason: `${ticket} is not in the authorized scope` };
  // Standing: Jira's needs-owner label is the only skip state, so the owner can release a ticket by removing it.
  if (
    ledger.completed.includes(ticket) ||
    (!isStanding(auth) && ledger.needsOwner.includes(ticket))
  )
    return { ok: false, reason: `${ticket} is already finished in this batch` };
  if (
    !isStanding(auth) &&
    !ledger.started.includes(ticket) &&
    ledger.started.length >= auth.maxTickets
  )
    return { ok: false, reason: `batch limit of ${auth.maxTickets} tickets reached` };
  const e = ticketEligible(auth, ledger, ticket, jira?.issue, jira?.deps);
  if (!e.ok) return e;
  return {
    ok: true,
    ledger: {
      ...ledger,
      started: ledger.started.includes(ticket) ? ledger.started : [...ledger.started, ticket],
    },
  };
}

/**
 * Merge gate (an evaluation, not a merge). All must hold: live authority; PR is for an authorized, started,
 * Jira-eligible ticket in the granted repo/base; no protected, excluded, deployment or migration files; known
 * merge effects with no deploy; every configured required check green on this exact head; mergeable and
 * current with base; no unresolved review threads; and a review record with provenance for this exact head.
 * Review records are procedural (same GitHub account can write them); tickets listed in
 * auth.separateReviewTickets need a record from another account.
 */
export function evaluateMerge({
  auth,
  ledger,
  ws,
  jira,
  pr,
  files,
  checkRuns,
  comments,
  login,
  effects,
  requiredContexts,
  threads,
  now = new Date(),
  identity,
  external,
}) {
  const reasons = [];
  const v = authorityNow(auth, ws, now, identity);
  if (!v.ok) return { ok: false, reasons: [v.reason] };
  const ticket = ticketOfBranch(pr.headRefName);
  if (!ticket || !ticketInScope(auth, ticket))
    reasons.push(`PR branch ${pr.headRefName} is not an authorized ticket`);
  else {
    if (!ledger.started.includes(ticket))
      reasons.push(`${ticket} was never started through the gate`);
    else if (
      ledger.completed.includes(ticket) ||
      (!isStanding(auth) && ledger.needsOwner.includes(ticket))
    )
      reasons.push(`${ticket} is already finished in this batch`);
    const e = ticketEligible(auth, ledger, ticket, jira?.issue, jira?.deps);
    if (!e.ok) reasons.push(e.reason);
  }
  if (
    !isStanding(auth) &&
    ledger.merged.length >= auth.maxTickets &&
    !ledger.merged.some((m) => m.pr === pr.number)
  )
    reasons.push('batch merge limit reached');
  if (pr.baseRefName !== auth.baseBranch)
    reasons.push(`PR targets ${pr.baseRefName}, not the granted ${auth.baseBranch}`);
  if (pr.repo !== auth.repo) reasons.push(`PR is in ${pr.repo}, not the granted ${auth.repo}`);
  if (pr.state !== 'OPEN' || pr.isDraft) reasons.push('PR is not open and ready');
  if (pr.mergeable !== 'MERGEABLE' || !['CLEAN', 'HAS_HOOKS'].includes(pr.mergeStateStatus))
    reasons.push(
      `PR is not cleanly mergeable against the current base (mergeable=${pr.mergeable}, state=${pr.mergeStateStatus})`,
    );
  if (threads == null) reasons.push('review threads could not be read');
  else if (threads > 0) reasons.push(`${threads} unresolved review thread(s)`);
  reasons.push(...evaluateFiles(files, { excludedPaths: auth.excludedPaths }).reasons);
  reasons.push(
    ...evaluateEffects({ ...(effects ?? {}), declared: auth.deploymentBehavior }).reasons,
  );
  if (!Array.isArray(requiredContexts) || requiredContexts.length === 0)
    reasons.push('configured required checks could not be read from branch rules');
  const required = [
    ...new Set([...(auth.requiredChecks ?? ['build']), ...(requiredContexts ?? [])]),
  ];
  const checks = summariseChecks(checkRuns, { required, head: pr.headRefOid });
  if (checks.verdict !== 'green')
    reasons.push(
      `checks for head ${pr.headRefOid.slice(0, 7)} are ${checks.verdict}${checks.problems.length ? ': ' + checks.problems.join('; ') : ''}`,
    );
  let review = approvalFor(comments, login, pr.headRefOid);
  if ((auth.separateReviewTickets ?? []).includes(ticket)) {
    const others = [...new Set(comments.map((c) => c.user?.login ?? c.author?.login))].filter(
      (l) => l && l !== pr.author?.login,
    );
    review = others.map((l) => approvalFor(comments, l, pr.headRefOid)).find((r) => r.approved) ?? {
      approved: false,
      reason: `${ticket} needs a review record from an account other than the PR author`,
    };
  }
  // The independent reviewer outranks the procedural record: an unresolved BLOCK, or a head the reviewer has not
  // examined, is never merged. Only gate.mjs's live read sets `external`; fixtures leave it out.
  if (external && !['none', 'clear'].includes(external.state))
    reasons.push(
      `independent external review is ${external.state}${external.reason ? ` (${external.reason})` : ''}${external.url ? `: ${external.url}` : ''}`,
    );
  if (!review.approved)
    reasons.push(
      `no approving review record for head ${pr.headRefOid.slice(0, 7)}: ${review.reason}`,
    );
  else if (!review.record.session || !review.record.evidence)
    reasons.push('review record lacks session and evidence provenance');
  return {
    ok: reasons.length === 0,
    reasons,
    head: pr.headRefOid,
    ticket,
    reviewUrl: review.url ?? null,
    reviewTrust:
      'procedural: a record is not tamper-proof and does not prove an independent reviewer',
  };
}

/**
 * After `gh pr merge`: only GitHub's own record counts. Returns the ledger entry once the merged PR, its head
 * and merge commit match what the gate approved. ci is green only when the post-merge checks on the merge commit passed.
 */
export function confirmMerge({ ledger, pr, postRuns, required = ['build'] }) {
  const ap = ledger.approvedMerges.find((a) => a.pr === pr.number);
  if (!ap) return { ok: false, reason: `PR #${pr.number} was never approved by the gate` };
  if (pr.state !== 'MERGED')
    return { ok: false, reason: `PR #${pr.number} is ${pr.state}, not merged` };
  if (pr.headRefOid !== ap.head)
    return {
      ok: false,
      reason: `merged head ${pr.headRefOid?.slice(0, 7)} is not the approved ${ap.head.slice(0, 7)}`,
    };
  const mc = pr.mergeCommit?.oid;
  if (!mc) return { ok: false, reason: 'merge commit is unknown' };
  const checks = summariseChecks(postRuns ?? [], { required, head: mc });
  const ci = checks.verdict === 'green' ? 'green' : checks.verdict === 'red' ? 'red' : 'pending';
  return {
    ok: true,
    entry: { pr: pr.number, head: ap.head, mergeCommit: mc, ticket: ap.ticket, ci },
  };
}

/**
 * Is there anything the runner should start a model run for? Pure; gate.mjs supplies live Jira/GitHub reads.
 * candidates = Jira issues matching the eligibility query (already normalised), openPrs = eligible open PRs.
 * Waiting costs nothing: the runner only spends a model run when this finds work.
 */
export function workAvailable(auth, ledger, candidates, openPrs, deps = {}) {
  const tickets = [];
  for (const issue of candidates ?? []) {
    if (ledger.completed.includes(issue.key)) continue;
    if (!ticketEligible(auth, ledger, issue.key, issue, deps).ok) continue;
    tickets.push(issue.key);
  }
  return { tickets, prs: (openPrs ?? []).map((p) => p.number) };
}
