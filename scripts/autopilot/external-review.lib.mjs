// Independent (external) review routing. Pure functions; gate.mjs supplies the live GitHub and git reads.
//
// An independent reviewer (role `gsx-review/<name>`) posts a GitHub review or PR comment that starts:
//   Independent review | gsx-review/<name> | exact head <sha> | BLOCK|APPROVE|PASS ...
//   Independent re-review | gsx-review/<name> | exact head <sha> | BLOCK maintained ...
// The runner's own `REVIEW-RECORD` is procedural and never matches. The reviewer's latest verdict outranks it:
//   - a BLOCK stays open until a later independent review of a head that is not BLOCK;
//   - a new head only counts as a correction when it contains authored changes (not a sync of main);
//   - anything the gate cannot read or parse blocks (fail closed).
// A verdict counts only when it is PROVENANCE-VERIFIED (see trustedItem): a submitted GitHub review whose id, commit and
// header carry the same full SHA, and which the owner (a Jira identity the runner's service account is not) attested on the
// ticket by quoting the review id and the full SHA. The header text alone is self-asserted and proves nothing: the runner
// and the reviewer share one GitHub account. Untrusted text can add caution, never remove it.

export const MAX_CORRECTION_ATTEMPTS = 3;

const HEADER =
  /^\s*Independent\s+(?:[a-z]+\s+)?(?:re-)?review\s*\|\s*((?:gsx-review|autopilot)\/[\w.-]+)\s*\|\s*exact head\s+([0-9a-f]{7,40})\s*\|\s*([^\n]*)/i;
const FULL_SHA = /^[0-9a-f]{40}$/;
const VERDICT = /^(BLOCK|APPROVE|PASS)\b/i;

/** null when the text is not an independent review at all; verdict UNKNOWN when it claims to be but cannot be read. */
export function parseExternalReview(body) {
  const text = String(body ?? '');
  const m = HEADER.exec(text);
  if (m) {
    const v = VERDICT.exec(m[3].trim());
    return { role: m[1], head: m[2].toLowerCase(), verdict: v ? v[1].toUpperCase() : 'UNKNOWN' };
  }
  const top = text.slice(0, 240);
  if (/(?:gsx-review|autopilot)\//i.test(top) && /independent/i.test(top))
    return { role: null, head: null, verdict: 'UNKNOWN' };
  return null;
}

const byTime = (a, b) =>
  String(a.at).localeCompare(String(b.at)) || String(a.id).localeCompare(String(b.id));

/**
 * items = [{id, at, body, url, kind: 'review'|'comment', reviewId, commitId, state}] from PR reviews and PR comments.
 * Every item that presents itself as an independent review, trusted or not, oldest first.
 */
export function independentItems(items) {
  const found = [];
  for (const it of items ?? []) {
    const p = parseExternalReview(it.body);
    if (p)
      found.push({
        ...p,
        id: it.id,
        at: it.at,
        url: it.url,
        kind: it.kind,
        reviewId: it.reviewId,
        commitId: it.commitId,
        state: it.state,
        body: String(it.body ?? ''),
      });
  }
  return found.sort(byTime);
}

/** The latest of the given independent items (callers pass only the trusted ones when deciding). */
export function latestExternalReview(items) {
  return independentItems(items).at(-1) ?? null;
}

/**
 * Provenance of one independent-looking item. Trusted only when ALL hold:
 *  - it is a submitted GitHub review (not a PR comment), not pending or dismissed, with a numeric review id;
 *  - its header names a full 40-character head, and GitHub recorded the review against that same commit;
 *  - the owner attested it on the ticket: a Jira comment by the pinned owner identity quoting `pullrequestreview-<id>`
 *    and the full head. The runner's service account is a different Jira identity and cannot produce that comment.
 * Returns {trusted, why}.
 */
export function trustedItem(item, { jiraComments, ownerAccountId }) {
  const no = (why) => ({ trusted: false, why });
  if (item.kind !== 'review') return no('not a submitted GitHub review');
  if (!/^\d+$/.test(String(item.reviewId ?? ''))) return no('no GitHub review id');
  if (/^(PENDING|DISMISSED)$/i.test(String(item.state ?? ''))) return no('review is not in force');
  if (!FULL_SHA.test(String(item.head ?? '')))
    return no('header does not name a full 40-character head');
  if (String(item.commitId ?? '').toLowerCase() !== item.head)
    return no('header head differs from the commit GitHub recorded for the review');
  if (!ownerAccountId) return no('owner identity is not pinned');
  const idRe = new RegExp(`pullrequestreview-${item.reviewId}(?!\\d)`);
  const attested = (jiraComments ?? []).some(
    (c) =>
      Array.isArray(c.author) &&
      c.author.includes(ownerAccountId) &&
      idRe.test(String(c.body ?? '')) &&
      String(c.body ?? '')
        .toLowerCase()
        .includes(item.head),
  );
  return attested
    ? { trusted: true }
    : no('no owner attestation on the ticket for this review and head');
}

const sameHead = (a, b) => {
  const x = String(a ?? '').toLowerCase();
  const y = String(b ?? '').toLowerCase();
  return FULL_SHA.test(x) && x === y;
};
const claimsCaution = (i) => i.verdict === 'BLOCK' || i.verdict === 'UNKNOWN';

/**
 * State of one PR against its independent review.
 *   none, clear                      the merge gate may proceed
 *   correction-needed                the runner must correct the PR (correction mode)
 *   awaiting-review                  corrected or unreviewed head: nothing to do until the reviewer answers
 *   correction-exhausted, unparseable, unverified, unreadable    owner attention; never merged, never retried blindly
 * `correctionFor(blockedHead, head)` -> {effective:boolean} | null is called only when the head moved past a BLOCK.
 * `attemptsFor(key)` -> number of correction attempts already made for that review.
 */
export function externalReviewState({
  items,
  head,
  jiraComments,
  ownerAccountId,
  correctionFor,
  attemptsFor,
}) {
  const all = independentItems(items).map((i) => ({
    ...i,
    ...trustedItem(i, { jiraComments, ownerAccountId }),
  }));
  if (!all.length) return { state: 'none' };
  const trusted = all.filter((i) => i.trusted);
  const L = trusted.at(-1);
  const ignored = all.length - trusted.length;
  // Untrusted text can only add caution. With no verified review nothing clears; an unverified claim of a BLOCK (or an
  // unreadable verdict) that is newer than the last verified non-BLOCK review holds the PR too.
  if (!L)
    return {
      state: 'unverified',
      untrusted: ignored,
      url: all.at(-1).url,
      reason: `${ignored} independent-looking review(s) without verified provenance: ${all.at(-1).why}`,
    };
  const newerClaim = all.find(
    (i) => !i.trusted && claimsCaution(i) && byTime(i, L) > 0 && L.verdict !== 'BLOCK',
  );
  if (newerClaim)
    return {
      state: 'unverified',
      untrusted: ignored,
      url: newerClaim.url,
      reason: `a newer unverified review claims a block (${newerClaim.why}); the owner must attest or dismiss it`,
    };
  const base = {
    role: L.role,
    reviewHead: L.head,
    verdict: L.verdict,
    untrusted: ignored,
    reviewKey: String(L.id ?? L.at),
    url: L.url,
    at: L.at,
    body: L.body,
  };
  if (L.verdict === 'UNKNOWN')
    return {
      ...base,
      state: 'unparseable',
      reason: 'an independent review has no readable verdict',
    };
  const onHead = sameHead(L.head, head);
  if (L.verdict !== 'BLOCK')
    return onHead
      ? { ...base, state: 'clear' }
      : {
          ...base,
          state: 'awaiting-review',
          reason: `the independent review covers ${L.head.slice(0, 7)}, not the current head ${String(head).slice(0, 7)}`,
        };
  let why = 'the head is the one the reviewer blocked';
  if (!onHead) {
    const c = correctionFor ? correctionFor(L.head, head) : null;
    if (c?.effective === true)
      return {
        ...base,
        state: 'awaiting-review',
        reason: 'a corrected head was pushed; the independent reviewer must examine it',
        authored: c.source ?? [],
      };
    why = c
      ? 'the new head only synchronises main or changes documentation: no correction'
      : 'the change since the blocked head could not be verified';
  }
  const attempts = attemptsFor ? attemptsFor(base.reviewKey) : 0;
  if (attempts >= MAX_CORRECTION_ATTEMPTS)
    return {
      ...base,
      state: 'correction-exhausted',
      attempts,
      reason: `${attempts} correction attempts did not satisfy the gate: ${why}`,
    };
  return { ...base, state: 'correction-needed', attempts, reason: why };
}

/**
 * entries = [{path, blocked, head, base}] blob ids (null = absent); base = the base-branch commit already merged into the head.
 * A file counts as authored when its content at the
 * new head differs from both the blocked head and the base branch: content that merely arrived from main is a sync.
 * Documentation does not correct code: effective needs at least one authored non-docs, non-markdown file.
 */
export function classifyAuthoredChanges(entries) {
  const authored = entries.filter((e) => e.head !== e.blocked && e.head !== e.base);
  const source = authored.filter((e) => !/^docs\//.test(e.path) && !/\.md$/i.test(e.path));
  return {
    effective: source.length > 0,
    authored: authored.map((e) => e.path),
    source: source.map((e) => e.path),
  };
}

// ---- when may an independent BLOCK reopen a ticket the owner or the runner parked? ------------------------------------
// Only a ticket in To Do / In Progress / In Review, and only a needs-owner hold that the RUNNER set as the review/merge
// handoff of this very PR, with no later owner hold and no unreleased WRITER claim on the branch. Anything else (Closed,
// Cancelled, Done, unknown statuses, a label the owner or an unknown account set or whose origin cannot be read) stays
// blocked until the owner releases it explicitly.
const REOPENABLE = /^(to do|in progress|in review)$/i;
const OWNER_HOLD =
  /(?:^|\n)\s*(?:owner[- ])?hold\b|\b(?:owner[- ]hold|put on hold|on hold|stand down|do not (?:resume|restart|start|release|route|correct|touch|work))\b/i;
const HANDOFF_WINDOW_MS = 15 * 60 * 1000;

/** Jira stamps like 2026-12-22T04:01:12.123+0530 -> epoch ms (NaN if unreadable). */
export const stamp = (s) => Date.parse(String(s ?? '').replace(/([+-]\d\d)(\d\d)$/, '$1:$2'));

/** A WRITER claim on this branch that nobody released. Claims that name no branch are treated as naming every branch. */
function unreleasedWriter(comments, branch) {
  let active = null;
  const ordered = [...comments].sort((a, b) => stamp(a.created) - stamp(b.created));
  for (const c of ordered) {
    const m = /^\s*(WRITER|RELEASED)\s*\|/i.exec(String(c.body ?? ''));
    if (!m) continue;
    const body = String(c.body);
    const names = body.match(/GSX-\d+-[\w.-]+/g) ?? [];
    if (names.length && !names.some((n) => branch && n === branch)) continue;
    active = m[1].toUpperCase() === 'WRITER' ? c : null;
  }
  return active;
}

/**
 * Jira view of a ticket whose PR an independent BLOCK returns to development, or the reason it must not be.
 * labelEvents = [{at, accountId, added:[], removed:[]}] (null when the label history could not be read).
 */
export function correctionRelease({
  issue,
  labelEvents,
  comments,
  actorAccountId,
  ownerAccountId,
  pr,
  branch,
}) {
  const no = (reason) => ({ ok: false, reason });
  if (!REOPENABLE.test(String(issue?.status ?? '').trim()))
    return no(`status "${issue?.status}" cannot be reopened by a review correction`);
  const cs = Array.isArray(comments) ? comments : null;
  if (!cs) return no('ticket comments could not be read');
  const w = unreleasedWriter(cs, branch);
  if (w) return no(`WRITER claim ${w.id} on ${branch ?? 'the branch'} has not been released`);
  const virtual = {
    ...issue,
    status: 'In Progress',
    labels: issue.labels.filter((l) => l !== 'needs-owner'),
  };
  if (!issue.labels.includes('needs-owner')) return { ok: true, issue: virtual, clearsHold: false };

  if (!actorAccountId || !ownerAccountId) return no('runner or owner identity is unknown');
  if (!Array.isArray(labelEvents)) return no('the needs-owner label history could not be read');
  const adds = labelEvents
    .filter((e) => (e.added ?? []).includes('needs-owner'))
    .sort((a, b) => stamp(a.at) - stamp(b.at));
  const last = adds.at(-1);
  if (!last || !Number.isFinite(stamp(last.at))) return no('the origin of needs-owner is unknown');
  if (last.accountId !== actorAccountId)
    return no(
      `needs-owner was last set by ${last.accountId === ownerAccountId ? 'the owner' : 'another account'}: explicit owner release required`,
    );
  const prRe = new RegExp(`(?:#|/pull/)${pr}(?!\\d)`);
  const handoff = cs.find(
    (c) =>
      Array.isArray(c.author) &&
      c.author.includes(actorAccountId) &&
      prRe.test(String(c.body ?? '')) &&
      Math.abs(stamp(c.created) - stamp(last.at)) <= HANDOFF_WINDOW_MS,
  );
  if (!handoff) return no(`no runner handoff comment for PR #${pr} accompanies the hold`);
  const hold = cs.find(
    (c) =>
      Array.isArray(c.author) &&
      c.author.includes(ownerAccountId) &&
      stamp(c.created) > stamp(handoff.created) &&
      OWNER_HOLD.test(String(c.body ?? '')),
  );
  if (hold) return no(`owner comment ${hold.id} after the handoff holds the ticket`);
  return { ok: true, issue: virtual, clearsHold: true, handoff: handoff.id };
}

export const exitCodeFor = (state) =>
  ({
    none: 0,
    clear: 0,
    'correction-needed': 10,
    'awaiting-review': 11,
    'correction-exhausted': 12,
    unparseable: 12,
    unverified: 12,
    unreadable: 12,
  })[state] ?? 12;
