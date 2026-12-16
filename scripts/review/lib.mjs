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

export function summariseChecks(rollup = []) {
  const rows = rollup.map((c) => ({
    name: c.name ?? c.context ?? 'check',
    state: String(c.conclusion || c.state || c.status || 'UNKNOWN').toUpperCase(),
  }));
  const bad = rows.filter((r) =>
    ['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED'].includes(r.state),
  );
  const pending = rows.filter((r) =>
    ['PENDING', 'IN_PROGRESS', 'QUEUED', 'WAITING', 'EXPECTED', 'UNKNOWN'].includes(r.state),
  );
  const verdict =
    rows.length === 0 ? 'none' : bad.length ? 'red' : pending.length ? 'pending' : 'green';
  return { verdict, rows };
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
    `- CI on head: **${checks.verdict}**${checks.rows.length ? ' — ' + checks.rows.map((r) => `${r.name}:${r.state}`).join(', ') : ''}`,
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
