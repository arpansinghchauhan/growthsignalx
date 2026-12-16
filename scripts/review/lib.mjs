// Deterministic evidence for an independent PR review: file inventory, diff statistics, changed
// exported interfaces, CI state. Pure functions here; the CLI (evidence.mjs) does the I/O.

const LOCKFILES = /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock)$/;

/** Split a unified diff into per-file chunks with added/removed counts. */
export function parseDiff(diff) {
  const files = [];
  let cur = null;
  for (const line of diff.split('\n')) {
    const h = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
    if (h) {
      cur = { path: h[2], oldPath: h[1], added: 0, removed: 0, status: 'modified', lines: [] };
      files.push(cur);
      continue;
    }
    if (!cur) continue;
    if (/^new file mode/.test(line)) cur.status = 'added';
    else if (/^deleted file mode/.test(line)) cur.status = 'deleted';
    else if (/^rename from/.test(line)) cur.status = 'renamed';
    else if (line.startsWith('+') && !line.startsWith('+++')) cur.added++;
    else if (line.startsWith('-') && !line.startsWith('---')) cur.removed++;
    cur.lines.push(line);
  }
  return files;
}

export function classify(p) {
  if (LOCKFILES.test(p)) return 'lockfile';
  if (/(^|\/)(test|tests|__tests__|e2e)\/|\.(spec|test)\.[cm]?[jt]sx?$/.test(p)) return 'test';
  if (/\/migrations\/|\.prisma$/.test(p)) return 'schema/migration';
  if (/^docs\/|^[^/]+\.md$/.test(p)) return 'docs';
  if (
    /^(\.github|config)\/|(^|\/)(package\.json|tsconfig[^/]*\.json|eslint\.config\.[cm]?js|\.env\.example)$/.test(
      p,
    )
  )
    return 'config/ci';
  if (/^scripts\//.test(p)) return 'scripts';
  return 'source';
}

const EXPORT_RE =
  /^[+-]\s*export\s+(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(class|function\*?|const|let|interface|type|enum|async function)\s+([A-Za-z_$][\w$]*)/;

/** Exported symbols added or removed in source files: the public interface surface touched by the change. */
export function exportChanges(files) {
  const out = [];
  for (const f of files) {
    if (classify(f.path) !== 'source') continue;
    for (const line of f.lines) {
      const m = line.match(EXPORT_RE);
      if (m)
        out.push({
          path: f.path,
          change: line[0] === '+' ? 'added' : 'removed',
          kind: m[1],
          name: m[2],
        });
    }
  }
  // A symbol both removed and added in one file is a modification, not an interface change.
  return out.filter(
    (e, _i, all) =>
      !all.some((o) => o.path === e.path && o.name === e.name && o.change !== e.change),
  );
}

/** Names of the source modules whose exports changed, for a "who imports these" lookup. */
export const changedModules = (changes) => [
  ...new Set(changes.map((c) => c.path.replace(/\.[cm]?[jt]sx?$/, ''))),
];

export const REQUIRED_CHECKS = ['build'];

const FAILED = ['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE'];
const up = (x) => (x == null ? '' : String(x).toUpperCase());

/** One check run or commit status → { name, kind, headSha } where kind is success|failed|pending|stale|ambiguous|skipped. */
export function normalizeCheck(c, head = null) {
  const name = c.name ?? c.context ?? 'check';
  const headSha = c.headSha ?? c.head_sha ?? null;
  let status = up(c.status);
  let conclusion = up(c.conclusion);
  if (c.state !== undefined && c.status === undefined) {
    // commit status: PENDING | SUCCESS | FAILURE | ERROR | EXPECTED
    status = ['PENDING', 'EXPECTED'].includes(up(c.state)) ? 'IN_PROGRESS' : 'COMPLETED';
    conclusion = ['PENDING', 'EXPECTED'].includes(up(c.state)) ? '' : up(c.state);
  }
  let kind;
  if (head && headSha !== head)
    kind = 'stale'; // not provably for this exact head
  else if (conclusion === 'STALE') kind = 'stale';
  else if (status !== 'COMPLETED') kind = 'pending';
  else if (!conclusion) kind = 'ambiguous';
  else if (conclusion === 'SUCCESS') kind = 'success';
  else if (FAILED.includes(conclusion)) kind = 'failed';
  else if (['NEUTRAL', 'SKIPPED'].includes(conclusion)) kind = 'skipped';
  else kind = 'ambiguous';
  return { name, kind, headSha, status, conclusion };
}

/**
 * green only when every required check exists, every run of it is a completed SUCCESS for the exact head,
 * and no other run is failed, pending, stale or ambiguous. Anything unclear is never green.
 */
export function summariseChecks(runs = [], { required = REQUIRED_CHECKS, head = null } = {}) {
  const rows = runs.map((c) => normalizeCheck(c, head));
  const problems = [];
  const missing = required.filter((r) => !rows.some((x) => x.name === r));
  for (const m of missing) problems.push(`required check "${m}" is missing`);
  for (const r of rows) {
    const needs = required.includes(r.name);
    if (r.kind === 'success') continue;
    if (r.kind === 'skipped' && !needs) continue;
    problems.push(
      `${r.name}: ${r.kind === 'skipped' ? 'required check was skipped' : r.kind}${r.conclusion ? ' (' + r.conclusion + ')' : ''}`,
    );
  }
  const has = (k) =>
    rows.some((r) => r.kind === k && (required.includes(r.name) || k !== 'skipped'));
  const verdict = has('failed')
    ? 'red'
    : missing.length || rows.length === 0
      ? 'missing'
      : has('stale')
        ? 'stale'
        : has('ambiguous') || rows.some((r) => r.kind === 'skipped' && required.includes(r.name))
          ? 'ambiguous'
          : has('pending')
            ? 'pending'
            : 'green';
  return {
    verdict,
    rows: rows.map((r) => ({
      name: r.name,
      state: r.conclusion || r.status || 'UNKNOWN',
      kind: r.kind,
    })),
    problems,
  };
}

// The PR review record is a PR comment, not a commit, so recording a verdict never changes the head it approves.
export const RECORD_RE =
  /^REVIEW-RECORD v1 head=([0-9a-f]{40}) verdict=(APPROVE|BLOCK) round=(\d+)(?: session=(\S+))?(?: evidence=(\S+))?(?: independence=(procedural))?\s*$/m;

export function parseReviewRecords(comments = [], login) {
  return comments
    .filter((c) => (c.user?.login ?? c.author?.login) === login)
    .map((c) => {
      const m = String(c.body ?? '').match(RECORD_RE);
      return m
        ? {
            head: m[1],
            verdict: m[2],
            round: Number(m[3]),
            session: m[4] ?? null,
            evidence: m[5] ?? null,
            independence: m[6] ?? null,
            url: c.html_url ?? c.url ?? null,
            at: Date.parse(c.created_at ?? c.createdAt ?? 0) || 0,
          }
        : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.at - b.at || a.round - b.round);
}

/** Approved only if the newest record by the authenticated reviewer-recorder is APPROVE for exactly this head. */
export function approvalFor(comments, login, head) {
  const recs = parseReviewRecords(comments, login);
  if (!recs.length) return { approved: false, reason: 'no REVIEW-RECORD comment' };
  const last = recs[recs.length - 1];
  if (last.head !== head)
    return {
      approved: false,
      reason: `latest record is for ${last.head.slice(0, 7)}`,
      url: last.url,
    };
  if (last.verdict !== 'APPROVE')
    return { approved: false, reason: 'latest record is BLOCK', url: last.url };
  return { approved: true, reason: '', url: last.url, record: last };
}

/**
 * Render the evidence file. `round > 1` means `files` is the diff since the previous review, and the
 * reviewer must also confirm the final head commit (head sha + CI) rather than re-review everything.
 */
export function renderEvidence({
  pr,
  files,
  fullStat,
  checks,
  exports,
  importers = {},
  round = 1,
  since = null,
  diffPath,
  specNote = '',
}) {
  const L = [];
  L.push(`# Review evidence — PR #${pr.number}: ${pr.title}`, '');
  L.push(`- Head: \`${pr.headRefOid}\` on \`${pr.headRefName}\` → \`${pr.baseRefName}\``);
  L.push(
    `- Review round: ${round}${since ? ` (diff is since \`${since}\`; read it as the correction under review)` : ' (full change)'}`,
  );
  L.push(
    `- CI on head: **${checks.verdict}**${checks.rows.length ? ' — ' + checks.rows.map((r) => `${r.name}:${r.state}`).join(', ') : ''}${checks.problems.length ? ' — problems: ' + checks.problems.join('; ') : ''}`,
  );
  L.push(`- Whole PR: ${fullStat.files} files, +${fullStat.added} −${fullStat.removed}`);
  L.push(`- Diff file (lockfiles excluded): \`${diffPath}\``, '');
  L.push('## Changed files', '', '| File | Kind | Status | + | − |', '|---|---|---|---:|---:|');
  for (const f of files)
    L.push(`| ${f.path} | ${classify(f.path)} | ${f.status} | ${f.added} | ${f.removed} |`);
  L.push('');
  L.push('## Exported interfaces added or removed', '');
  if (exports.length === 0) L.push('None detected.');
  else for (const e of exports) L.push(`- ${e.change} \`${e.kind} ${e.name}\` in ${e.path}`);
  L.push('');
  const mods = Object.keys(importers);
  if (mods.length) {
    L.push('## Files that import a changed module (surrounding code to read)', '');
    for (const m of mods)
      L.push(`- ${m}: ${importers[m].length ? importers[m].join(', ') : '(no importers found)'}`);
    L.push('');
  }
  L.push('## How to review', '');
  L.push('1. Read the diff file once; open surrounding code only for the files listed above.');
  L.push('2. Do not re-run `gh pr diff` or CI; the numbers above are final for this head commit.');
  if (round > 1)
    L.push(
      '3. Round 2+: confirm each earlier finding is fixed in this incremental diff, then confirm the head sha above is the final commit and CI is green.',
    );
  if (specNote) L.push('', specNote);
  L.push(
    '',
    'Verdict format: `APPROVE` or `BLOCK`, then findings as `[severity] file:line — problem — why`.',
  );
  return L.join('\n') + '\n';
}

export const stripLockfiles = (diff) => {
  const parts = diff.split(/^(?=diff --git )/m);
  return parts
    .filter(
      (p) =>
        !/^diff --git a\/(.+?) b\/(.+)\n/.test(p) ||
        !LOCKFILES.test(p.match(/^diff --git a\/.+? b\/(.+)/)[1]),
    )
    .join('');
};
