import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

export function findRepoRoot(from: string = __dirname): string {
  let dir = from;
  while (!existsSync(join(dir, 'pnpm-workspace.yaml'))) {
    const parent = dirname(dir);
    if (parent === dir) throw new Error(`Repository root not found above ${from}`);
    dir = parent;
  }
  return dir;
}

/** The only reader of process.env. Loads the root .env; real environment variables win. */
export function readEnv(): Record<string, string | undefined> {
  const file = join(findRepoRoot(), '.env');
  if (existsSync(file)) process.loadEnvFile(file);
  return process.env;
}
