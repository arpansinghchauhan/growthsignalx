#!/usr/bin/env node
// Usage analyzer CLI.
//   node scripts/usage/analyze.mjs [--project <dir>] [--json] [--md <file>]
// Per-session detail goes to ~/.gsx-autopilot/telemetry/sessions.jsonl (local only; it holds counts and
// sizes, never prompts or tool output). --md writes the aggregate-only report that is safe to commit.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { aggregate, summariseProject, summariseRuns } from './lib.mjs';
import { renderMarkdown } from './render.mjs';

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const repo = path.resolve(import.meta.dirname, '..', '..');
const slug = repo
  .replace(/[:\\/]/g, '-')
  .replace(/^-+/, '')
  .toLowerCase();
const projectsRoot = path.join(os.homedir(), '.claude', 'projects');
const dir =
  opt('--project') ??
  (fs.existsSync(projectsRoot)
    ? fs
        .readdirSync(projectsRoot)
        .map((d) => path.join(projectsRoot, d))
        .find((d) => path.basename(d).toLowerCase() === slug)
    : undefined);
if (!dir || !fs.existsSync(dir)) {
  console.error(
    `No Claude Code project directory found (looked for ${slug}). Pass --project <dir>.`,
  );
  process.exit(2);
}

const sessions = summariseProject(dir);
const agg = aggregate(sessions);
const runsFile = path.join(os.homedir(), '.gsx-autopilot', 'telemetry', 'runs.jsonl');
agg.runs = fs.existsSync(runsFile)
  ? summariseRuns(
      fs
        .readFileSync(runsFile, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l)),
    )
  : null;

const telemetryDir = path.join(os.homedir(), '.gsx-autopilot', 'telemetry');
fs.mkdirSync(telemetryDir, { recursive: true });
fs.writeFileSync(
  path.join(telemetryDir, 'sessions.jsonl'),
  sessions.map((s) => JSON.stringify(s)).join('\n') + '\n',
);

if (args.includes('--json')) {
  console.log(JSON.stringify(agg, null, 2));
} else {
  const md = renderMarkdown(agg);
  const out = opt('--md');
  if (out) fs.writeFileSync(out, md);
  else console.log(md);
}
