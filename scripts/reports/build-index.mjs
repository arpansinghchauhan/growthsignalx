#!/usr/bin/env node
// Regenerates docs/reports/INDEX.md and docs/reports/<Feature>/SUMMARY.md from the slice reports.
// Deterministic: no model involved. Run after adding or editing a slice report.
import fs from 'node:fs';
import path from 'node:path';
import { buildIndex, buildSummary, parseSliceHeader } from './lib.mjs';

const root = path.resolve(import.meta.dirname, '..', '..', 'docs', 'reports');
const byFeature = {};
for (const dir of fs.readdirSync(root, { withFileTypes: true })) {
  if (!dir.isDirectory() || !/^Feature\d+$/.test(dir.name)) continue;
  const slices = fs
    .readdirSync(path.join(root, dir.name))
    .filter((f) => /^GSX-\d+\.md$/.test(f))
    .map((f) => parseSliceHeader(fs.readFileSync(path.join(root, dir.name, f), 'utf8')))
    .sort((a, b) => Number(a.ticket.slice(4)) - Number(b.ticket.slice(4)));
  byFeature[dir.name] = slices;
  fs.writeFileSync(path.join(root, dir.name, 'SUMMARY.md'), buildSummary(dir.name, slices));
}
fs.writeFileSync(path.join(root, 'INDEX.md'), buildIndex(byFeature));
console.log(
  `INDEX.md and ${Object.keys(byFeature).length} SUMMARY.md files written (${Object.values(byFeature).reduce((n, s) => n + s.length, 0)} slices).`,
);
