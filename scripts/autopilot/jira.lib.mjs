// Direct Jira evidence. Pure normalisation and planning here; jira.mjs does the I/O.
// A local file can cache what Jira said, never create approval: every authority check re-reads Jira.

import { createHash } from 'node:crypto';

// Link targets are part of the evidence: the owner's attestation of an independent review quotes its URL, which Jira stores
// as a link mark or a smart card, not as text.
const hrefOf = (n) =>
  [
    ...(n.marks ?? []).filter((m) => m.type === 'link').map((m) => m.attrs?.href),
    ...(/card$/i.test(n.type ?? '') ? [n.attrs?.url] : []),
  ].filter((h) => typeof h === 'string');
const flatten = (n) =>
  typeof n === 'string'
    ? n
    : !n
      ? ''
      : [[n.text ?? '', ...hrefOf(n)].join(' '), ...(n.content ?? []).map(flatten)]
          .filter(Boolean)
          .join(n.type === 'paragraph' ? '\n' : ' ');

/** Jira REST issue -> { key, status, labels, comments[], blockedBy[] }. */
export function normaliseIssue(j) {
  if (!j || !j.key) return null;
  const f = j.fields ?? {};
  return {
    key: j.key,
    type: f.issuetype?.name ?? '',
    status: f.status?.name ?? '',
    labels: (f.labels ?? []).map(String),
    comments: (f.comment?.comments ?? []).map((c) => ({
      id: String(c.id),
      author: [c.author?.accountId].filter(Boolean),
      created: c.created,
      body: flatten(c.body),
    })),
    blockedBy: (f.issuelinks ?? [])
      .filter((l) => /blocked by/i.test(l.type?.inward ?? '') && l.inwardIssue)
      .map((l) => ({ key: l.inwardIssue.key, status: l.inwardIssue.fields?.status?.name ?? '' })),
  };
}

// Canonicalize every grant field, including future fields. Only the Jira comment ID is assigned
// after approval and therefore excluded. Object key order is irrelevant; array order is binding.
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, canonical(value[k])]),
    );
  return value;
}

export function grantDigest(a) {
  const jira = { ...a.jira };
  delete jira.approvalCommentId;
  return createHash('sha256')
    .update(JSON.stringify(canonical({ ...a, jira })))
    .digest('hex');
}

export const grantLine = (a) =>
  `AUTOPILOT-AUTH ${a.scope === 'standing' ? 'v3' : 'v2'} ${a.id} sha256=${grantDigest(a)}`;

const exactLine = (body, line) =>
  String(body ?? '')
    .split(/\r?\n/)
    .some((s) => s.trim() === line);

/** The owner identity is pinned outside the editable cache; the Jira actor must not be that owner. */
export function verifyGrant(auth, ws, ownerAccountId, actorAccountId) {
  const bad = (reason) => ({ ok: false, reason });
  if (!ownerAccountId || auth.jira?.approvedBy !== ownerAccountId)
    return bad('named approver does not match the separately configured owner account ID');
  if (!actorAccountId || actorAccountId === ownerAccountId)
    return bad('Jira execution identity is unknown or is the owner; separate credentials required');
  if (!ws) return bad('workstream issue could not be read from Jira (no direct evidence)');
  if (ws.key !== auth.jira?.issue) return bad(`Jira returned ${ws.key}, not ${auth.jira?.issue}`);
  if (!ws.status || !Array.isArray(ws.comments))
    return bad('Jira workstream status or comments unavailable');
  if (!ws.commentsComplete) return bad('Jira approval and revocation comments are incomplete');
  if (/^(done|closed|cancel+ed)$/i.test(ws.status)) return bad(`workstream issue is ${ws.status}`);
  const c = ws.comments.find((x) => x.id === String(auth.jira.approvalCommentId));
  if (!c) return bad(`approval comment ${auth.jira.approvalCommentId} not found on ${ws.key}`);
  if (!c.author.includes(ownerAccountId))
    return bad('approval comment was not written by the named approver');
  if (!exactLine(c.body, grantLine(auth)))
    return bad('approval comment does not match the complete authorization digest');
  if (!Number.isFinite(Date.parse(c.created))) return bad('approval comment time is unknown');
  const revoked = ws.comments.find(
    (x) =>
      x.author.includes(ownerAccountId) &&
      exactLine(x.body, `AUTOPILOT-REVOKE ${auth.id}`) &&
      (!Number.isFinite(Date.parse(x.created)) || Date.parse(x.created) >= Date.parse(c.created)),
  );
  if (revoked) return bad('the owner revoked this authorization in Jira');
  return { ok: true, reason: '' };
}

/** Read every comment page; partial, inconsistent or repeating pages never give authority. */
export async function allComments(readPage) {
  const comments = [];
  const ids = new Set();
  let total = null;
  do {
    const page = await readPage(comments.length);
    if (
      !Number.isSafeInteger(page?.total) ||
      page.total < 0 ||
      page.startAt !== comments.length ||
      !Array.isArray(page.comments) ||
      (total !== null && page.total !== total)
    )
      throw new Error('incomplete or inconsistent Jira comment pagination');
    total = page.total;
    if (!page.comments.length && comments.length < total)
      throw new Error('incomplete Jira comment pagination');
    for (const c of page.comments) {
      if (!c.id || ids.has(String(c.id))) throw new Error('duplicate or missing Jira comment ID');
      ids.add(String(c.id));
      comments.push(c);
    }
    if (comments.length > total) throw new Error('Jira comment count changed');
  } while (comments.length < total);
  return comments;
}

/** May this ticket be worked or merged now? needs-owner, finished or unresolved/undeclared blockers say no. */
export function ticketEligible(auth, ledger, ticket, issue, depIssues = {}) {
  const bad = (reason) => ({ ok: false, reason });
  if (!issue || issue.key !== ticket) return bad(`${ticket} could not be read from Jira`);
  if (issue.labels.includes('needs-owner')) return bad(`${ticket} is labelled needs-owner`);
  if (!issue.status || !Array.isArray(issue.labels) || !Array.isArray(issue.blockedBy))
    return bad('Jira task evidence incomplete');
  if (/^(done|closed|cancel+ed)$/i.test(issue.status)) return bad(`${ticket} is already Done`);
  if (auth.scope === 'standing') return standingEligible(auth, ledger, ticket, issue);
  const declared = auth.dependencies?.[ticket];
  if (!Array.isArray(declared)) return bad(`no approved dependency list for ${ticket}`);
  for (const b of issue.blockedBy)
    if (!declared.includes(b.key))
      return bad(`${ticket} is blocked by ${b.key}, which the grant does not declare`);
  for (const d of declared) {
    const finished = ledger.merged.some((m) => m.ticket === d && m.ci === 'green');
    const jiraDone = /^done$/i.test(depIssues[d]?.status ?? '');
    if (!finished && !jiraDone) return bad(`dependency ${d} of ${ticket} is not finished`);
  }
  return { ok: true, reason: '' };
}

/**
 * Standing grant: a workable GSX Story with an approved label. Every Jira "is blocked by" link must point at a
 * finished issue (Done, or merged with green post-merge CI in the ledger); otherwise the ticket is skipped, not
 * waited for, and picked up again once the blocker finishes. No per-ticket dependency list to maintain.
 */
function standingEligible(auth, ledger, ticket, issue) {
  const bad = (reason) => ({ ok: false, reason });
  const E = auth.eligibility;
  if (!issue.type || !E.issueTypes.includes(issue.type))
    return bad(
      `${ticket} is a ${issue.type || 'unknown type'}, not one of ${E.issueTypes.join('/')}`,
    );
  if (!issue.labels.some((l) => E.labels.includes(l)))
    return bad(`${ticket} has none of the approved labels (${E.labels.join(', ')})`);
  if (!/^(to do|in progress)$/i.test(issue.status))
    return bad(`${ticket} is ${issue.status}, not To Do or In Progress`);
  for (const b of issue.blockedBy) {
    const finished = ledger.merged.some((m) => m.ticket === b.key && m.ci === 'green');
    if (!finished && !/^done$/i.test(b.status ?? ''))
      return bad(`${ticket} is blocked by unfinished ${b.key}`);
  }
  return { ok: true, reason: '' };
}

export const mergeMarker = (m) =>
  `AUTOPILOT-MERGED pr=${m.pr} head=${m.head} merge=${m.mergeCommit}`;

/**
 * Idempotent Jira updates after a verified merge: a comment (once), the auto-merged label (once) and the
 * transition to In Review. Agents never move an issue to Done (CLAUDE.md).
 */
export function planJiraSync(issue, m, summary = '') {
  const acts = [];
  if (!issue.comments.some((c) => c.body.includes(mergeMarker(m))))
    acts.push({ type: 'comment', body: `${mergeMarker(m)}\n${summary}`.trim() });
  if (!issue.labels.includes('auto-merged')) acts.push({ type: 'label', label: 'auto-merged' });
  if (!/^in review$/i.test(issue.status)) acts.push({ type: 'transition', to: 'In Review' });
  return acts;
}
