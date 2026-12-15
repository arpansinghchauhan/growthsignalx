import { resolve } from 'node:path';
import { assertSafeTestDatabase } from '../src/core/config/app-config';
import { readEnv } from '../src/core/config/env';

export const apiDir = resolve(__dirname, '..');

/** Every child process is pointed at the test database, never at DATABASE_URL. */
export function testEnv(extra: Record<string, string> = {}) {
  const env = readEnv();
  const url = assertSafeTestDatabase(env);
  return { ...env, DATABASE_URL: url, DATABASE_URL_UNPOOLED: url, ...extra };
}
