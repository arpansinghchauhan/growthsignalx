// Slice reports: one file per logical implementation slice, docs/reports/<FeatureNNN>/GSX-<n>.md.
// INDEX.md and each SUMMARY.md are generated from the slice headers, never written by hand or by a model.

/** Ticket → feature for the slices migrated from AUTOPILOT_LOG.md. GSX-15 and GSX-17 are assigned by title (Identity, access and audit). */
export const FEATURE_OF = {
  'GSX-10': 'Feature001',
  'GSX-11': 'Feature001',
  'GSX-12': 'Feature001',
  'GSX-13': 'Feature001',
  'GSX-14': 'Feature001',
  'GSX-56': 'Feature001',
  'GSX-57': 'Feature001',
  'GSX-58': 'Feature001',
  'GSX-59': 'Feature001',
  'GSX-15': 'Feature002',
  'GSX-16': 'Feature002',
  'GSX-17': 'Feature002',
  'GSX-18': 'Feature003',
  'GSX-19': 'Feature003',
  'GSX-20': 'Feature003',
  'GSX-21': 'Feature003',
  'GSX-22': 'Feature003',
  'GSX-23': 'Feature004',
  'GSX-24': 'Feature004',
};

export const FEATURE_TITLES = {
  Feature001: 'Project foundation',
  Feature002: 'Identity, access and audit',
  Feature003: 'Source registry and collection',
  Feature004: 'Document processing and AI extraction',
};

const LABELS = {
  Built: 'built',
  'Spec coverage': 'coverage',
  'Decisions I made': 'decisions',
  'Deviations from the spec or ADRs': 'deviations',
  Tests: 'tests',
  'Independent review': 'review',
  'Owner to check': 'ownerCheck',
  'Follow-ups created': 'followUps',
};

/** Parse the legacy `### GSX-n — title  (date, PR #x, status)` entries. Unknown text is kept, never dropped. */
export function parseLegacyLog(text) {
  const entries = [];
  for (const part of text
    .replace(/\r\n/g, '\n')
    .split(/^(?=### GSX-)/m)
    .slice(1)) {
    const lines = part.split('\n');
    const h = lines[0].match(/^### (GSX-\d+) — (.+?)\s+\(([^)]*)\)\s*$/);
    if (!h) continue;
    const meta = h[3].split(',').map((s) => s.trim());
    const fields = {};
    const other = [];
    let key = null;
    for (const line of lines.slice(1)) {
      const m = line.match(/^- \*\*([^:*]+):\*\*\s*(.*)$/);
      if (m && LABELS[m[1]]) {
        key = LABELS[m[1]];
        fields[key] = m[2];
      } else if (line.trim() && key && /^\s+/.test(line)) fields[key] += '\n' + line;
      else if (line.trim()) other.push(line);
    }
    entries.push({
      ticket: h[1],
      title: h[2],
      date: meta[0] ?? '',
      recordedPr: (meta.find((x) => /^PR /.test(x)) ?? '').replace(/^PR /, ''),
      status: meta[meta.length - 1] ?? '',
      fields,
      other,
    });
  }
  return entries;
}

/** `GSX-n: … (#pr)` squash-merge subjects → { 'GSX-n': pr } */
export function prsFromGit(subjects) {
  const out = {};
  for (const s of subjects) {
    const m = s.match(/^(GSX-\d+):.*\(#(\d+)\)\s*$/);
    if (m && !out[m[1]]) out[m[1]] = Number(m[2]);
  }
  return out;
}

const kfmt = (n) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n);
const nr = 'Not recorded.';

export function renderMetrics(m, mentionOnly = 0) {
  const unknown = mentionOnly
    ? `\n\nUnknown attribution: ${mentionOnly} other session(s) mention this ticket without having run on its branch. They are not included above and are not guessed.`
    : '';
  if (!m)
    return `Not recorded: no session ran on this ticket's branch, so nothing is attributed to it.${unknown}`;
  return (
    [
      "Measured from local Claude Code transcripts. Only sessions that ran on exactly this ticket's git branch are attributed:",
      '',
      '| Sessions | Completed | Cut off by a limit | Main turns | Reviews | Output tokens | Cache write | Cache read | Subagent cache read |',
      '|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
      `| ${m.sessions} | ${m.completed} | ${m.interrupted} | ${m.turns} | ${m.reviews} | ${kfmt(m.output)} | ${kfmt(m.cacheCreate)} | ${kfmt(m.cacheRead)} | ${kfmt(m.subCacheRead)} |`,
      '',
      'Token counts are measured. They are not charges and not subscription quota.',
    ].join('\n') + unknown
  );
}

/** Replace the "Execution metrics" section of a slice with measured, reliably attributed numbers. Idempotent. */
export function enrichSlice(md, metrics, mentionOnly = 0) {
  const re = /(## Execution metrics\n\n)([\s\S]*?)(?=\n## |\n_Migrated|$)/;
  if (!re.test(md)) return md;
  return md.replace(re, (_m, head) => head + renderMetrics(metrics, mentionOnly) + '\n');
}

export function renderSlice(e, { feature, gitPr, metrics }) {
  const f = e.fields;
  const pr = gitPr ? `#${gitPr}` : e.recordedPr || 'none';
  const prNote =
    gitPr && e.recordedPr && e.recordedPr !== `#${gitPr}`
      ? ` (the log recorded "${e.recordedPr}"; the PR number above comes from the git history)`
      : '';
  const L = [
    `# ${e.ticket} — ${e.title}`,
    '',
    `- Feature: ${feature}`,
    `- Jira: ${e.ticket}`,
    `- PR: ${pr}${prNote}`,
    `- Status: ${e.status}`,
    `- Date: ${e.date}`,
    '',
    '## Implementation summary',
    '',
    f.built ?? nr,
    '',
    `Spec coverage: ${f.coverage ?? nr}`,
    '',
    '## Verification and tests',
    '',
    f.tests ?? nr,
    '',
    '## Independent review',
    '',
    f.review ?? nr,
    '',
    '## Decisions and deviations',
    '',
    `Decisions: ${f.decisions ?? nr}`,
    '',
    `Deviations: ${f.deviations ?? nr}`,
    '',
    '## Unresolved findings',
    '',
    f.ownerCheck ?? nr,
    '',
    '## Dependencies and follow-ups',
    '',
    f.followUps ?? nr,
    '',
    '## Execution metrics',
    '',
    renderMetrics(metrics),
    '',
  ];
  if (e.other.length) L.push('## Other recorded notes', '', ...e.other, '');
  L.push(
    '_Migrated from the former AUTOPILOT_LOG.md (kept in `archive/`). Wording is the original; only the layout changed._',
    '',
  );
  return L.join('\n');
}

/** Read the machine-readable header of a slice file. */
export function parseSliceHeader(md) {
  const title = md.match(/^# (GSX-\d+) — (.+)$/m) ?? [];
  const get = (k) => (md.match(new RegExp(`^- ${k}: (.+)$`, 'm')) ?? [])[1] ?? '';
  const section = (name) => {
    const m = md.match(new RegExp(`^## ${name}\\n\\n([\\s\\S]*?)(?=\\n## |\\n_Migrated|$)`, 'm'));
    return m ? m[1].trim() : '';
  };
  return {
    ticket: title[1],
    title: title[2],
    feature: get('Feature'),
    pr: get('PR').replace(/\s*\(.*$/, ''),
    status: get('Status'),
    date: get('Date'),
    followUps: section('Dependencies and follow-ups'),
    unresolved: section('Unresolved findings'),
  };
}

const isNone = (s) => !s || /^(none\b|not recorded)/i.test(s.replace(/^\W+/, ''));

export function buildSummary(feature, slices) {
  const L = [
    `# ${feature} — ${FEATURE_TITLES[feature] ?? ''}`.trim(),
    '',
    `Spec: [../../features/${feature}.md](../../features/${feature}.md). Slices: ${slices.length}. Generated by \`node scripts/reports/build-index.mjs\`; edit the slice reports, not this file.`,
    '',
    '| Ticket | Title | PR | Status | Date |',
    '|---|---|---|---|---|',
  ];
  for (const s of slices)
    L.push(`| [${s.ticket}](${s.ticket}.md) | ${s.title} | ${s.pr} | ${s.status} | ${s.date} |`);
  const open = slices.filter((s) => !isNone(s.followUps));
  L.push('', '## Follow-ups', '');
  if (!open.length) L.push('None recorded.');
  for (const s of open) L.push(`- ${s.ticket}: ${s.followUps.split('\n')[0].slice(0, 160)}`);
  return L.join('\n') + '\n';
}

export function buildIndex(byFeature) {
  const L = [
    '# Reports index',
    '',
    'One report per implementation slice, grouped by feature. Open a feature summary first, a slice only when you need its detail. Generated by `node scripts/reports/build-index.mjs`.',
    '',
    '| Feature | Slices | Latest slice |',
    '|---|---:|---|',
  ];
  for (const [feature, slices] of Object.entries(byFeature)) {
    const last = slices[slices.length - 1];
    L.push(
      `| [${feature} — ${FEATURE_TITLES[feature] ?? ''}](${feature}/SUMMARY.md) | ${slices.length} | ${last ? last.ticket : ''} |`,
    );
  }
  L.push(
    '',
    '- Usage and bottleneck data: [USAGE.md](USAGE.md) (aggregate, regenerate with `node scripts/usage/analyze.mjs --md docs/reports/USAGE.md`)',
    '- Former running log, kept verbatim: [archive/AUTOPILOT_LOG.md](archive/AUTOPILOT_LOG.md)',
    '- New slice template: [_TEMPLATE.md](_TEMPLATE.md)',
    '',
  );
  return L.join('\n');
}
