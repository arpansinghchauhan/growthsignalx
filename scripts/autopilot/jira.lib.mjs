// Direct Jira evidence. Pure normalisation and planning here; jira.mjs does the I/O.
// A local file can cache what Jira said, never create approval: every authority check re-reads Jira.

const flatten = (n) =>
  typeof n === 'string'
    ? n
    : !n
      ? ''
      : [n.text ?? '', ...(n.content ?? []).map(flatten)].join(n.type === 'paragraph' ? '\n' : ' ');

/** Jira REST issue -> { key, status, labels, comments[], blockedBy[] }. */
export function normaliseIssue(j) {
  if (!j || !j.key) return null;
  const f = j.fields ?? {};
  return {
    key: j.key,
    status: f.status?.name ?? '',
    labels: (f.labels ?? []).map(String),
    comments: (f.comment?.comments ?? []).map((c) => ({
      id: String(c.id),
      author: [c.author?.accountId, c.author?.emailAddress, c.author?.displayName].filter(Boolean),
      created: c.created,
      body: flatten(c.body),
    })),
    blockedBy: (f.issuelinks ?? [])
      .filter((l) => /blocked by/i.test(l.type?.inward ?? '') && l.inwardIssue)
      .map((l) => ({ key: l.inwardIssue.key, status: l.inwardIssue.fields?.status?.name ?? '' })),
  };
}

/** The exact text the owner posts on the workstream issue to grant authority. */
export const grantLine = (a) =>
  `AUTOPILOT-AUTH ${a.id} repo=${a.repo} base=${a.baseBranch} max=${a.maxTickets} tickets=${[...a.tickets].sort().join(',')} expires=${a.expiresAt}`;

/**
 * Is the local authorization still backed by a live, unrevoked owner approval on the workstream issue?
 * Any mismatch between the cached file and Jira means no authority.
 */
export function verifyGrant(auth, ws) {
  const bad = (reason) => ({ ok: false, reason });
  if (!ws) return bad('workstream issue could not be read from Jira (no direct evidence)');
  if (ws.key !== auth.jira?.issue) return bad(`Jira returned ${ws.key}, not ${auth.jira?.issue}`);
  if (/^(done|closed|cancel+ed)$/i.test(ws.status)) return bad(`workstream issue is ${ws.status}`);
  const c = ws.comments.find((x) => x.id === String(auth.jira.approvalCommentId));
  if (!c) return bad(`approval comment ${auth.jira.approvalCommentId} not found on ${ws.key}`);
  if (!c.author.includes(auth.jira.approvedBy))
    return bad('approval comment was not written by the named approver');
  if (!c.body.includes(grantLine(auth)))
    return bad(
      'approval comment text does not match the local authorization (repo, branch, tickets, limit or expiry differ)',
    );
  const revoked = ws.comments.find(
    (x) =>
      x.author.includes(auth.jira.approvedBy) &&
      Date.parse(x.created) >= Date.parse(c.created) &&
      x.body.includes(`AUTOPILOT-REVOKE ${auth.id}`),
  );
  if (revoked) return bad('the owner revoked this authorization in Jira');
  return { ok: true, reason: '' };
}

/** May this ticket be worked or merged now? needs-owner, finished or unresolved/undeclared blockers say no. */
export function ticketEligible(auth, ledger, ticket, issue, depIssues = {}) {
  const bad = (reason) => ({ ok: false, reason });
  if (!issue || issue.key !== ticket) return bad(`${ticket} could not be read from Jira`);
  if (issue.labels.includes('needs-owner')) return bad(`${ticket} is labelled needs-owner`);
  if (/^done$/i.test(issue.status)) return bad(`${ticket} is already Done`);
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
