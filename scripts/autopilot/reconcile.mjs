#!/usr/bin/env node
// reconcile.mjs --ticket GSX-n --claim merged|needs-owner --jira-output <claude json file> [--append --out-dir dir]
// GitHub state comes from `gh pr list` (or $GSX_RECONCILE_GITHUB_FIXTURE, a JSON array, in tests).
import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run } from '../review/gh.mjs';
import { parseJiraAnswer, reconcile } from './reconcile.lib.mjs';

const args = process.argv.slice(2);
const opt = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const ticket = opt('--ticket');
const claim = opt('--claim');
const jiraFile = opt('--jira-output');
if (!ticket || !claim || !jiraFile) {
  console.error(
    'usage: reconcile.mjs --ticket GSX-n --claim merged|needs-owner --jira-output <file>',
  );
  process.exit(2);
}
const buf = fs.existsSync(jiraFile) ? fs.readFileSync(jiraFile) : Buffer.alloc(0);
const raw = buf[0] === 0xff && buf[1] === 0xfe ? buf.toString('utf16le') : buf.toString('utf8');
let prs;
try {
  prs = process.env.GSX_RECONCILE_GITHUB_FIXTURE
    ? JSON.parse(fs.readFileSync(process.env.GSX_RECONCILE_GITHUB_FIXTURE, 'utf8'))
    : JSON.parse(
        run('gh', [
          'pr',
          'list',
          '--state',
          'all',
          '--limit',
          '200',
          '--json',
          'number,headRefName,state',
        ]),
      );
} catch (e) {
  prs = null;
  console.error(String(e.message).slice(0, 200));
}
const result = prs
  ? reconcile({ ticket, claim, jira: parseJiraAnswer(raw), prs })
  : { ok: false, reasons: ['GitHub state could not be read'] };
if (args.includes('--append')) {
  const dir = opt('--out-dir') ?? path.join(os.homedir(), '.gsx-autopilot', 'telemetry');
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(
    path.join(dir, 'runs.jsonl'),
    JSON.stringify({
      at: new Date().toISOString(),
      outcome: 'RECONCILE',
      ticket,
      claim,
      ok: result.ok,
      reasons: result.reasons,
    }) + '\n',
  );
}
console.log(JSON.stringify(result));
