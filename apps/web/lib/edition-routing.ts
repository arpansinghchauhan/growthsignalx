/** Header the web app sends to the API on every public call (ARCHITECTURE §5.1). */
export const EDITION_HEADER = 'x-edition';

/** `JaankarBano.com.:3000` → `jaankarbano.com`. Same rule as the API's `normaliseHost`. */
export function normaliseHost(host: string): string {
  return host.trim().toLowerCase().replace(/:\d*$/, '').replace(/\.$/, '');
}

const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Whether a normalised host is a valid DNS name (or an IPv4 address): 1 to 63 characters of
 * letters, digits and hyphens per label, no leading or trailing hyphen, 253 characters in all.
 * The Host header is client-controlled, so anything else is refused before the API is asked.
 */
export function isValidHostname(host: string): boolean {
  return host.length > 0 && host.length <= 253 && host.split('.').every((l) => DNS_LABEL.test(l));
}

/** Whether the request's Host is the admin host (same rule as `classifyRequest`). */
export function isAdminHost(host: string, adminHost: string): boolean {
  return normaliseHost(host) === normaliseHost(adminHost);
}

export type HostKind = 'admin' | 'public' | 'refused';

/**
 * The path as the router will read it: percent-decoded (so `/%61dmin` is `/admin`), repeated
 * slashes collapsed, dot segments resolved and lower-cased. An undecodable path is returned as is,
 * and then fails every `/admin` test, which is fine: the router cannot match it either.
 */
export function canonicalPath(pathname: string): string {
  // Decode until stable (bounded) so `/%2561dmin` cannot hide an `/admin`; drop `;params`.
  let decoded = pathname;
  for (let i = 0; i < 3; i++) {
    try {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
    } catch {
      break;
    }
  }
  decoded = decoded.replace(/\0/g, '').replace(/;[^/]*/g, '');
  const parts: string[] = [];
  for (const part of decoded.toLowerCase().split(/[/\\]+/)) {
    if (part === '' || part === '.') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return '/' + parts.join('/');
}

const isAdminPath = (path: string) => path === '/admin' || path.startsWith('/admin/');
const isApiPath = (path: string) => path === '/api' || path.startsWith('/api/');

/**
 * Which kind of site a request is for, from its host and path alone (no API call):
 * - ADMIN_HOST serves only /admin and its API calls; anything else is refused.
 * - Every other host is public, and /admin there is refused (404).
 */
export function classifyRequest(host: string, rawPathname: string, adminHost: string): HostKind {
  const pathname = canonicalPath(rawPathname);
  if (isAdminHost(host, adminHost)) {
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
