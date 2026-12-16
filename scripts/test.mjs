// `pnpm test -- --coverage` (Feature001 §4): pnpm forwards the "--" itself, and Jest would then
// read "--coverage" as a file name. Drop it and pass the flags to every package.
import { spawnSync } from 'node:child_process';

// Tooling tests (usage analyzer, review evidence, reports, autopilot runner) run first and need no database.
const tooling = spawnSync('node --test "scripts/**/*.test.mjs"', { stdio: 'inherit', shell: true });
if ((tooling.status ?? 1) !== 0) process.exit(tooling.status ?? 1);

const flags = process.argv.slice(2).filter((arg) => arg !== '--');
const result = spawnSync(['pnpm -r run test', ...flags].join(' '), {
  stdio: 'inherit',
  shell: true,
});
process.exit(result.status ?? 1);
