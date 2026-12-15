/** The only place the web app reads the environment (mirrors apps/api/src/core/config). */
export interface WebConfig {
  /** The one host that serves /admin. */
  adminHost: string;
  /** Serve only this edition; any other host gets 404. Empty means no lock. */
  editionLock?: string;
  /** Development only: force an edition whatever the host. Ignored in production. */
  editionOverride?: string;
  /** Base URL of the API, without the /api/v1 prefix. */
  apiBaseUrl: string;
}

const DEFAULT_ADMIN_HOST = 'ops.xfoundry.co.in';
const DEFAULT_API_BASE_URL = 'http://localhost:3001';

function clean(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

export function readWebConfig(env: Record<string, string | undefined> = process.env): WebConfig {
  const production = env.NODE_ENV === 'production';
  return {
    adminHost: (clean(env.ADMIN_HOST) ?? DEFAULT_ADMIN_HOST).toLowerCase(),
    editionLock: clean(env.EDITION_LOCK),
    editionOverride: production ? undefined : clean(env.EDITION_OVERRIDE),
    apiBaseUrl: (clean(env.API_BASE_URL) ?? DEFAULT_API_BASE_URL).replace(/\/+$/, ''),
  };
}
