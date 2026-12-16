// Authorization, ledger and merge gate. Pure functions; gate.mjs does the I/O.
import { approvalFor, summariseChecks } from '../review/lib.mjs';
import { evaluateFiles } from './policy.mjs';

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

/** An authorization is explicit, bounded and expiring: the owner writes it; autopilot only reads it. */
export function validateAuthorization(a, now = new Date()) {
  const bad = (reason) => ({ ok: false, reason });
  if (!a || typeof a !== 'object') return bad('no authorization file');
  if (!a.id || !a.issuedBy) return bad('authorization needs id and issuedBy');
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
  const exp = Date.parse(a.expiresAt);
  if (Number.isNaN(exp)) return bad('expiresAt is required');
  if (exp <= now.getTime()) return bad(`authorization expired at ${a.expiresAt}`);
  if (exp - now.getTime() > 14 * 86400000) return bad('expiresAt is more than 14 days away');
  if (!Array.isArray(a.excludedActions) || a.excludedActions.length === 0)
    return bad('excludedActions must be listed');
  if (a.deploymentEffect !== 'none')
    return bad('deploymentEffect must be "none": production-affecting work is not autonomous');
  return { ok: true, reason: '' };
}

export const authorizationSummary = (a) =>
  [
    `Authorization ${a.id} (issued by ${a.issuedBy}, expires ${a.expiresAt}).`,
    `Eligible issues (and no others): ${a.tickets.join(', ')}. At most ${a.maxTickets} may be completed in this batch.`,
    `Autonomous merge of low-risk PRs: ${a.autoMerge === false ? 'NOT allowed (open PRs for owner review)' : 'allowed after the merge gate passes'}. Migrations allowed: ${a.allowMigrations ? 'yes' : 'no'}.`,
    `Excluded actions: ${[...new Set([...ALWAYS_EXCLUDED, ...a.excludedActions])].join('; ')}.`,
    'Before starting an issue run `node scripts/autopilot/gate.mjs start <GSX-n>`; before merging run `node scripts/autopilot/gate.mjs merge <pr>`. If either refuses, do not proceed.',
  ].join('\n');

export const emptyLedger = (authId) => ({
  authId,
  started: [],
  completed: [],
  needsOwner: [],
  merged: [],
});

/** Start (or resume) work on a ticket. */
export function startTicket(auth, ledger, ticket) {
  if (ledger.authId !== auth.id)
    return { ok: false, reason: 'ledger belongs to another authorization' };
  if (!auth.tickets.includes(ticket))
    return { ok: false, reason: `${ticket} is not in the authorized scope` };
  if (ledger.completed.includes(ticket) || ledger.needsOwner.includes(ticket))
    return { ok: false, reason: `${ticket} is already finished in this batch` };
  if (!ledger.started.includes(ticket) && ledger.started.length >= auth.maxTickets)
    return { ok: false, reason: `batch limit of ${auth.maxTickets} tickets reached` };
  return {
    ok: true,
    ledger: {
      ...ledger,
      started: ledger.started.includes(ticket) ? ledger.started : [...ledger.started, ticket],
    },
  };
}

/**
 * Merge gate. All of these must hold: authorization valid, PR belongs to an authorized and started ticket,
 * no protected or deployment-affecting files, required checks green on this exact head, and the latest
 * PR review record approves this exact head. The merge must then be pinned to the returned sha.
 */
export function evaluateMerge({
  auth,
  ledger,
  pr,
  files,
  checkRuns,
  comments,
  login,
  now = new Date(),
}) {
  const reasons = [];
  const v = validateAuthorization(auth, now);
  if (!v.ok) return { ok: false, reasons: [v.reason] };
  if (auth.autoMerge === false)
    reasons.push('this authorization does not allow autonomous merging');
  const ticket = ticketOfBranch(pr.headRefName);
  if (!ticket || !auth.tickets.includes(ticket))
    reasons.push(`PR branch ${pr.headRefName} is not an authorized ticket`);
  else if (!ledger.started.includes(ticket))
    reasons.push(`${ticket} was never started through the gate`);
  else if (ledger.completed.includes(ticket)) reasons.push(`${ticket} is already completed`);
  if (ledger.merged.length >= auth.maxTickets && !ledger.merged.includes(pr.number))
    reasons.push('batch merge limit reached');
  if (pr.baseRefName !== 'main') reasons.push(`PR targets ${pr.baseRefName}, not main`);
  if (pr.state !== 'OPEN' || pr.isDraft) reasons.push('PR is not open and ready');
  const policy = evaluateFiles(files, { allowMigrations: auth.allowMigrations === true });
  reasons.push(...policy.reasons);
  const checks = summariseChecks(checkRuns, { head: pr.headRefOid });
  if (checks.verdict !== 'green')
    reasons.push(
      `checks for head ${pr.headRefOid.slice(0, 7)} are ${checks.verdict}${checks.problems.length ? ': ' + checks.problems.join('; ') : ''}`,
    );
  const review = approvalFor(comments, login, pr.headRefOid);
  if (!review.approved)
    reasons.push(
      `no approving review record for head ${pr.headRefOid.slice(0, 7)}: ${review.reason}`,
    );
  return {
    ok: reasons.length === 0,
    reasons,
    head: pr.headRefOid,
    ticket,
    reviewUrl: review.url ?? null,
  };
}
