/** Header the web app sends to the API on every public call (ARCHITECTURE §5.1). */
export const EDITION_HEADER = 'x-edition';

/** `JaankarBano.com.:3000` → `jaankarbano.com`. Same rule as the API's `normaliseHost`. */
export function normaliseHost(host: string): string {
  return host.trim().toLowerCase().replace(/:\d*$/, '').replace(/\.$/, '');
}

export type HostKind = 'admin' | 'public' | 'refused';

const isAdminPath = (path: string) => path === '/admin' || path.startsWith('/admin/');
const isApiPath = (path: string) => path === '/api' || path.startsWith('/api/');

/**
 * Which kind of site a request is for, from its host and path alone (no API call):
 * - ADMIN_HOST serves only /admin and its API calls; anything else is refused.
 * - Every other host is public, and /admin there is refused (404).
 */
export function classifyRequest(host: string, pathname: string, adminHost: string): HostKind {
  if (normaliseHost(host) === normaliseHost(adminHost)) {
    return isAdminPath(pathname) || isApiPath(pathname) ? 'admin' : 'refused';
  }
  return isAdminPath(pathname) ? 'refused' : 'public';
}

export interface ResolvedEdition {
  slug: string;
  domains: string[];
}

/**
 * EDITION_LOCK: a locked deployment serves only the lock's own domains. The API answers unknown
 * hosts with the default edition, so the host must also be one the edition claims.
 */
export function allowedByLock(
  lock: string | undefined,
  edition: ResolvedEdition,
  host: string,
  forcedByOverride: boolean,
): boolean {
  if (!lock) return true;
  if (edition.slug !== lock) return false;
  return forcedByOverride || edition.domains.includes(normaliseHost(host));
}
