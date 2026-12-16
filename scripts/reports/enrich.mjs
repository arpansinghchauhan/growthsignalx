#!/usr/bin/env node
// Fills "Execution metrics" in slice reports from the usage analyzer, only where a session is reliably tied to the
// ticket (it ran on exactly that GSX branch). Everything else stays explicitly unknown. Idempotent.
//   node scripts/usage/analyze.mjs --json > usage.json && node scripts/reports/enrich.mjs usage.json
import fs from 'node:fs';
import path from 'node:path';
import { enrichSlice } from './lib.mjs';

const usage = JSON.parse(fs.readFileSync(process.argv[2] ?? '', 'utf8'));
const root = path.resolve(import.meta.dirname, '..', '..', 'docs', 'reports');
let changed = 0;
for (const dir of fs.readdirSync(root, { withFileTypes: true })) {
  if (!dir.isDirectory() || !/^Feature\d+$/.test(dir.name)) continue;
  for (const f of fs
    .readdirSync(path.join(root, dir.name))
    .filter((x) => /^GSX-\d+\.md$/.test(x))) {
    const file = path.join(root, dir.name, f);
    const before = fs.readFileSync(file, 'utf8');
    const ticket = f.replace('.md', '');
    const after = enrichSlice(
      before,
      usage.byTicket[ticket] ?? null,
      usage.mentionOnly?.[ticket] ?? 0,
    );
    if (after !== before) {
      fs.writeFileSync(file, after);
      changed++;
    }
  }
}
console.log(`${changed} slice report(s) updated.`);
