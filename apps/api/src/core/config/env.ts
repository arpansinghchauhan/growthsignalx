import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseEnv } from 'node:util';

export function findRepoRoot(from: string = __dirname): string {
  let dir = from;
  while (!existsSync(join(dir, 'pnpm-workspace.yaml'))) {
    const parent = dirname(dir);
    if (parent === dir) throw new Error(`Repository root not found above ${from}`);
    dir = parent;
  }
  return dir;
}

/** The only reader of process.env. Merges the root .env; real environment variables win. */
export function readEnv(): Record<string, string | undefined> {
  const file = join(findRepoRoot(), '.env');
  const fromFile = existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {};
  return { ...fromFile, ...process.env };
}
