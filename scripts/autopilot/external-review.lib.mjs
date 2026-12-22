// Independent (external) review routing. Pure functions; gate.mjs supplies the live GitHub and git reads.
//
// An independent reviewer (role `gsx-review/<name>`) posts a GitHub review or PR comment that starts:
//   Independent review | gsx-review/<name> | exact head <sha> | BLOCK|APPROVE|PASS ...
//   Independent re-review | gsx-review/<name> | exact head <sha> | BLOCK maintained ...
// The runner's own `REVIEW-RECORD` is procedural and never matches. The reviewer's latest verdict outranks it:
//   - a BLOCK stays open until a later independent review of a head that is not BLOCK;
//   - a new head only counts as a correction when it contains authored changes (not a sync of main);
//   - anything the gate cannot read or parse blocks (fail closed).

export const MAX_CORRECTION_ATTEMPTS = 3;

const HEADER =
  /^\s*Independent\s+(?:re-)?review\s*\|\s*(gsx-review\/[\w.-]+)\s*\|\s*exact head\s+([0-9a-f]{7,40})\s*\|\s*([^\n]*)/i;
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
  if (/gsx-review\//i.test(top) && /independent/i.test(top))
    return { role: null, head: null, verdict: 'UNKNOWN' };
  return null;
}

/** items = [{id, at, body, url}] from PR reviews and PR comments. The latest independent review wins. */
export function latestExternalReview(items) {
  const found = [];
  for (const it of items ?? []) {
    const p = parseExternalReview(it.body);
    if (p) found.push({ ...p, id: it.id, at: it.at, url: it.url, body: String(it.body ?? '') });
  }
  found.sort(
    (a, b) => String(a.at).localeCompare(String(b.at)) || String(a.id).localeCompare(String(b.id)),
  );
  return found.at(-1) ?? null;
}

const sameHead = (a, b) => {
  const x = String(a ?? '').toLowerCase();
  const y = String(b ?? '').toLowerCase();
  return Boolean(x && y) && (x.startsWith(y) || y.startsWith(x));
};

/**
 * State of one PR against its independent review.
 *   none, clear                      the merge gate may proceed
 *   correction-needed                the runner must correct the PR (correction mode)
 *   awaiting-review                  corrected or unreviewed head: nothing to do until the reviewer answers
 *   correction-exhausted, unparseable, unreadable    owner attention; never merged, never retried blindly
 * `correctionFor(blockedHead, head)` -> {effective:boolean} | null is called only when the head moved past a BLOCK.
 * `attemptsFor(key)` -> number of correction attempts already made for that review.
 */
export function externalReviewState({ items, head, correctionFor, attemptsFor }) {
  const L = latestExternalReview(items);
  if (!L) return { state: 'none' };
  const base = {
    role: L.role,
    reviewHead: L.head,
    verdict: L.verdict,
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

export const exitCodeFor = (state) =>
  ({
    none: 0,
    clear: 0,
    'correction-needed': 10,
    'awaiting-review': 11,
    'correction-exhausted': 12,
    unparseable: 12,
    unreadable: 12,
  })[state] ?? 12;
