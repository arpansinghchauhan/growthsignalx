import { resolve } from 'node:path';

export type StorageConfig =
  | {
      driver: 'local';
      localDir: string;
      /** Base of signed links to the dev file route. */
      publicUrl: string;
      /** The dev file route is off in production. */
      serveFiles: boolean;
    }
  | {
      driver: 's3';
      region: string;
      bucket: string;
      accessKey: string;
      secretKey: string;
      endpoint: string | undefined;
    };

export interface AppConfig {
  port: number;
  databaseUrl: string;
  storage: StorageConfig;
}

type Env = Record<string, string | undefined>;

export function requireVar(env: Env, name: string): string {
  const value = env[name];
  if (!value) throw new Error(`Missing required environment variable ${name}`);
  return value;
}

function loadStorage(env: Env, rootDir: string, port: number): StorageConfig {
  const driver = env.STORAGE_DRIVER || 'local';
  if (driver === 'local') {
    return {
      driver,
      localDir: resolve(rootDir, env.STORAGE_LOCAL_DIR || '.data/storage'),
      publicUrl: `http://localhost:${port}/api/v1/dev/files`,
      serveFiles: env.NODE_ENV !== 'production',
    };
  }
  if (driver !== 's3') throw new Error('STORAGE_DRIVER must be "local" or "s3"');
  return {
    driver,
    region: requireVar(env, 'S3_REGION'),
    bucket: requireVar(env, 'S3_BUCKET'),
    accessKey: requireVar(env, 'S3_ACCESS_KEY'),
    secretKey: requireVar(env, 'S3_SECRET_KEY'),
    endpoint: env.S3_ENDPOINT || undefined,
  };
}

export function loadConfig(env: Env, rootDir: string): AppConfig {
  const port = Number(env.PORT || 3001);
  if (!Number.isInteger(port) || port <= 0) throw new Error('PORT must be a positive integer');
  return {
    port,
    databaseUrl: requireVar(env, 'DATABASE_URL'),
    storage: loadStorage(env, rootDir, port),
  };
}

/** Neon's pooled and direct hosts reach the same database. */
function databaseIdentity(url: string): string {
  const { hostname, port, pathname } = new URL(url);
  return `${hostname.replace('-pooler.', '.')}:${port || '5432'}${pathname}`;
}

/** Tests may change only the test database, never the one in DATABASE_URL (ADR-0011). */
export function assertSafeTestDatabase(env: Env): string {
  const testUrl = requireVar(env, 'TEST_DATABASE_URL');
  if (env.DATABASE_URL && databaseIdentity(env.DATABASE_URL) === databaseIdentity(testUrl)) {
    throw new Error('TEST_DATABASE_URL points to the same database as DATABASE_URL');
  }
  return testUrl;
}

/**
 * Migrations need a direct connection. Neon provides one in DATABASE_URL_UNPOOLED; it is used
 * only when it reaches the same database as DATABASE_URL.
 */
export function migrationUrl(env: Env): string {
  const url = env.DATABASE_URL ?? '';
  const direct = env.DATABASE_URL_UNPOOLED;
  return url && direct && databaseIdentity(direct) === databaseIdentity(url) ? direct : url;
}
