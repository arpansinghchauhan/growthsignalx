#!/usr/bin/env node
// node scripts/autopilot/classify.mjs <stdout-file> [--exit <code>] [--run <id>] [--ticket GSX-n] [--append] [--out-dir <dir>] [--wait <minutes>]
// Prints one JSON object (the terminal outcome). --append also adds it to ~/.gsx-autopilot/telemetry/runs.jsonl.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { classifyRun } from './classify.lib.mjs';

const args = process.argv.slice(2);
const opt = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const file = args[0];
if (!file || !fs.existsSync(file)) {
  console.error(
    'usage: classify.mjs <stdout-file> [--exit <code>] [--run <id>] [--ticket GSX-n] [--append] [--wait <minutes>]',
  );
  process.exit(2);
}
const buf = fs.readFileSync(file);
// Windows PowerShell 5.1 may have written UTF-16; accept both.
const raw = buf[0] === 0xff && buf[1] === 0xfe ? buf.toString('utf16le') : buf.toString('utf8');
const result = {
  at: new Date().toISOString(),
  run: opt('--run') ?? null,
  ticket: opt('--ticket') ?? null,
  ...classifyRun({
    raw,
    exitCode: Number(opt('--exit') ?? 0),
    defaultWaitMinutes: Number(opt('--wait') ?? 30),
  }),
};
if (args.includes('--append')) {
  const dir = opt('--out-dir') ?? path.join(os.homedir(), '.gsx-autopilot', 'telemetry');
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(path.join(dir, 'runs.jsonl'), JSON.stringify(result) + '\n');
}
console.log(JSON.stringify(result));
