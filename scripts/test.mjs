// `pnpm test -- --coverage` (Feature001 §4): pnpm forwards the "--" itself, and Jest would then
// read "--coverage" as a file name. Drop it and pass the flags to every package.
import { spawnSync } from 'node:child_process';

const flags = process.argv.slice(2).filter((arg) => arg !== '--');
const result = spawnSync(['pnpm -r run test', ...flags].join(' '), {
  stdio: 'inherit',
  shell: true,
});
process.exit(result.status ?? 1);
